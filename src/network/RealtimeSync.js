// Realtime Synchronization - Supabase Realtime channels for game sync
import { supabase, getPlayerId } from './SupabaseClient.js';
import EventBus from '../utils/EventBus.js';
import { isPresenceOnline, getOnlinePresenceIds } from './multiplayerState.js';
import { isValidReaction } from '../utils/Reactions.js';

/**
 * RealtimeSync manages the Supabase Realtime channel for a game room.
 * Handles:
 * - Presence tracking (who's online)
 * - Game action broadcasts (player actions)
 * - State updates (from host to clients)
 */
export class RealtimeSync {
  constructor(roomId, roomCode, deps = {}) {
    this.roomId = roomId;
    this.roomCode = roomCode;
    this.playerId = getPlayerId();
    this.client = deps.client || supabase;
    this.channel = null;
    this.presenceState = {};
    this.isHost = false;
    this.onStateUpdate = null;
    this.onPlayerAction = null;
    this.onPresenceChange = null;
    this.onPlayerJoined = null;
    this.onPlayerLeft = null;
    this.onGameStarted = null;
    this.onHostChanged = null;
    this.onStateRequest = null;
    // Fired when the channel re-subscribes after a drop (never on the first
    // subscribe). Missed messages are not replayed, so listeners use this to
    // re-check authoritative state.
    this.onReconnect = null;
    this._everSubscribed = false;
  }

  /**
   * Connect to the room's realtime channel
   * @param {boolean} isHost - Whether this client is the host
   */
  async connect(isHost = false) {
    this.isHost = isHost;
    
    // Create channel for this room
    this.channel = this.client.channel(`room:${this.roomCode}`, {
      config: {
        presence: {
          key: this.playerId
        }
      }
    });

    // Set up presence tracking
    this.channel.on('presence', { event: 'sync' }, () => {
      this.presenceState = this.channel.presenceState();
      this._handlePresenceSync();
    });

    this.channel.on('presence', { event: 'join' }, ({ key, newPresences }) => {
      console.log('Player joined presence:', key, newPresences);
      EventBus.emit('multiplayer:presenceJoin', { playerId: key, presence: newPresences?.[0] || null });
      if (this.onPlayerJoined) {
        this.onPlayerJoined(key, newPresences?.[0]);
      }
    });

    this.channel.on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
      console.log('Player left presence:', key, leftPresences);
      EventBus.emit('multiplayer:presenceLeave', { playerId: key, presence: leftPresences?.[0] || null });
      if (this.onPlayerLeft) {
        this.onPlayerLeft(key, leftPresences?.[0]);
      }
    });

    // Set up broadcast listeners
    
    // Game actions (from players to host)
    this.channel.on('broadcast', { event: 'action' }, ({ payload }) => {
      if (this.isHost && this.onPlayerAction) {
        this.onPlayerAction(payload);
      }
    });

    // State updates (from host to all clients)
    this.channel.on('broadcast', { event: 'state_update' }, ({ payload }) => {
      if (!this.isHost && this.onStateUpdate) {
        this.onStateUpdate(payload);
      }
    });

    // A reconnecting client asks the host for a fresh snapshot (the DB copy
    // is throttled and can be several seconds stale, so realtime is the
    // source of truth).
    this.channel.on('broadcast', { event: 'state_request' }, ({ payload }) => {
      if (this.isHost && this.onStateRequest) {
        this.onStateRequest(payload || {});
      }
    });

    // Game started event
    this.channel.on('broadcast', { event: 'game_started' }, ({ payload }) => {
      if (this.onGameStarted) {
        this.onGameStarted(payload);
      }
    });

    // Host changed event
    this.channel.on('broadcast', { event: 'host_changed' }, ({ payload }) => {
      if (this.onHostChanged) {
        this.onHostChanged(payload);
      }
    });

    // Player list updates (for waiting room)
    this.channel.on('broadcast', { event: 'players_updated' }, ({ payload }) => {
      EventBus.emit('multiplayer:playersUpdated', payload);
    });

    // Quick reactions (display-only bursts, no database writes). Every
    // screen receives every other player's reaction; the sender shows its
    // own locally (Supabase does not echo broadcasts back by default).
    this.channel.on('broadcast', { event: 'reaction' }, ({ payload }) => {
      EventBus.emit('multiplayer:reaction', payload || {});
    });

    // Subscribe to channel
    await this.channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        const isReconnect = this._everSubscribed;
        this._everSubscribed = true;
        // Track presence
        await this.channel.track({
          playerId: this.playerId,
          isHost: this.isHost,
          online_at: new Date().toISOString()
        });
        console.log('Realtime connected to room:', this.roomCode);
        if (isReconnect && this.onReconnect) {
          try {
            this.onReconnect();
          } catch (error) {
            console.warn('Realtime reconnect handler failed:', error);
          }
        }
      }
    });
  }

  /**
   * Handle presence sync - update player online status
   */
  _handlePresenceSync() {
    const onlinePlayers = getOnlinePresenceIds(this.presenceState);
    if (this.onPresenceChange) {
      this.onPresenceChange(this.presenceState, onlinePlayers);
    }
    EventBus.emit('multiplayer:presenceSync', {
      presenceState: this.presenceState,
      onlinePlayers
    });
  }

  /**
   * Send a game action to the host
   * @param {string} actionType - Type of action (ROLL_DICE, BUY, BID, END_TURN, etc.)
   * @param {Object} data - Action data
   */
  sendAction(actionType, data = {}) {
    if (!this.channel) return;
    
    this.channel.send({
      type: 'broadcast',
      event: 'action',
      payload: {
        type: actionType,
        playerId: this.playerId,
        data,
        timestamp: Date.now()
      }
    });
  }

  /**
   * Broadcast state update to all clients (host only)
   * @param {Object} gameState - Serialized game state
   */
  broadcastState(gameState) {
    if (!this.channel || !this.isHost) return;
    
    this.channel.send({
      type: 'broadcast',
      event: 'state_update',
      payload: {
        state: gameState,
        timestamp: Date.now()
      }
    });
  }

  /**
   * Ask the host to broadcast the current authoritative snapshot (client only)
   */
  requestState() {
    if (!this.channel || this.isHost) return;
    this.channel.send({
      type: 'broadcast',
      event: 'state_request',
      payload: {
        playerId: this.playerId,
        timestamp: Date.now()
      }
    });
  }

  /**
   * Broadcast game started event (host only)
   * @param {Object} initialState - Initial game state
   * @param {Object[]} [players] - Active roster sent into the game
   */
  broadcastGameStarted(initialState, players = null) {
    if (!this.channel || !this.isHost) return;
    
    this.channel.send({
      type: 'broadcast',
      event: 'game_started',
      payload: {
        state: initialState,
        players,
        timestamp: Date.now()
      }
    });
  }

  /**
   * Broadcast host change event
   * @param {string} newHostId - New host's player ID
   */
  broadcastHostChange(newHostId) {
    if (!this.channel) return;
    
    this.channel.send({
      type: 'broadcast',
      event: 'host_changed',
      payload: {
        newHostId,
        timestamp: Date.now()
      }
    });
  }

  /**
   * Broadcast player list update (for waiting room)
   * @param {Object[]} players - Current player list
   */
  broadcastPlayersUpdated(players) {
    if (!this.channel) return;

    this.channel.send({
      type: 'broadcast',
      event: 'players_updated',
      payload: {
        players,
        timestamp: Date.now()
      }
    });
  }

  /**
   * Send a quick reaction (fixed emoji set) to the room channel. Pure
   * broadcast: nothing is written to the database, and only emojis from the
   * fixed REACTION_EMOJIS list ever go over the wire (no free text).
   * @param {string} emoji one of REACTION_EMOJIS
   * @returns {boolean} true when the reaction was sent
   */
  sendReaction(emoji) {
    if (!this.channel) return false;
    if (!isValidReaction(emoji)) return false;

    this.channel.send({
      type: 'broadcast',
      event: 'reaction',
      payload: {
        playerId: this.playerId,
        emoji,
        timestamp: Date.now()
      }
    });
    return true;
  }

  /**
   * Check if a player is online
   * @param {string} playerId - Player ID to check
   * @returns {boolean}
   */
  isPlayerOnline(playerId) {
    return isPresenceOnline(this.presenceState, playerId);
  }

  /**
   * Get all online player IDs
   * @returns {string[]}
   */
  getOnlinePlayers() {
    return getOnlinePresenceIds(this.presenceState);
  }

  /**
   * Disconnect from the channel
   */
  async disconnect() {
    if (this.channel) {
      await this.channel.untrack();
      await this.client.removeChannel(this.channel);
      this.channel = null;
    }
  }
}

export default RealtimeSync;
