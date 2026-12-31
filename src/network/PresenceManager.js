// Presence Manager - Track player connections and handle AI takeover
import { supabase, getPlayerId } from './SupabaseClient.js';
import { DISCONNECT_GRACE_PERIOD, CONNECTION_STATUS } from '../utils/Constants.js';
import EventBus from '../utils/EventBus.js';

/**
 * PresenceManager handles:
 * - Tracking player online/offline status
 * - Managing disconnect grace periods
 * - Triggering AI takeover for disconnected players
 * - Host migration when host disconnects
 */
export class PresenceManager {
  constructor(roomId, realtimeSync) {
    this.roomId = roomId;
    this.realtimeSync = realtimeSync;
    this.playerId = getPlayerId();
    this.playerStatuses = new Map(); // playerId -> { status, disconnectedAt, graceTimer }
    this.onAITakeover = null;
    this.onPlayerReconnected = null;
    this.onHostMigration = null;
    this.isHost = false;
    this.hostPlayerId = null;
  }

  /**
   * Initialize presence tracking
   * @param {Object[]} players - Initial player list
   * @param {boolean} isHost - Whether local player is host
   * @param {string} hostPlayerId - Current host's player ID
   */
  initialize(players, isHost, hostPlayerId) {
    this.isHost = isHost;
    this.hostPlayerId = hostPlayerId;
    
    // Initialize all players as connected
    players.forEach(player => {
      this.playerStatuses.set(player.player_id, {
        status: player.is_connected ? CONNECTION_STATUS.CONNECTED : CONNECTION_STATUS.DISCONNECTED,
        disconnectedAt: null,
        graceTimer: null,
        playerInfo: player
      });
    });

    // Listen to presence changes from RealtimeSync
    this.realtimeSync.onPresenceChange = (presenceState, onlinePlayers) => {
      this._handlePresenceChange(presenceState, onlinePlayers);
    };

    this.realtimeSync.onPlayerLeft = (playerId, presence) => {
      this._handlePlayerDisconnect(playerId);
    };

    this.realtimeSync.onPlayerJoined = (playerId, presence) => {
      this._handlePlayerReconnect(playerId);
    };
  }

  /**
   * Handle presence state changes
   */
  _handlePresenceChange(presenceState, onlinePlayers) {
    // Check each tracked player
    this.playerStatuses.forEach((status, playerId) => {
      const isOnline = onlinePlayers.includes(playerId);
      
      if (isOnline && status.status !== CONNECTION_STATUS.CONNECTED) {
        this._handlePlayerReconnect(playerId);
      } else if (!isOnline && status.status === CONNECTION_STATUS.CONNECTED) {
        this._handlePlayerDisconnect(playerId);
      }
    });
  }

  /**
   * Handle player disconnect - start grace period
   */
  _handlePlayerDisconnect(playerId) {
    const status = this.playerStatuses.get(playerId);
    if (!status || status.playerInfo.is_ai) return; // AI doesn't disconnect
    
    console.log(`Player ${playerId} disconnected, starting grace period`);
    
    status.status = CONNECTION_STATUS.DISCONNECTED;
    status.disconnectedAt = Date.now();
    
    // Start grace period timer
    status.graceTimer = setTimeout(() => {
      this._triggerAITakeover(playerId);
    }, DISCONNECT_GRACE_PERIOD);
    
    // Update database
    this._updatePlayerConnection(playerId, false);
    
    // Emit event
    EventBus.emit('multiplayer:playerDisconnected', { playerId });
    
    // Check if host disconnected
    if (playerId === this.hostPlayerId) {
      this._scheduleHostMigration();
    }
  }

  /**
   * Handle player reconnect - cancel grace period
   */
  _handlePlayerReconnect(playerId) {
    const status = this.playerStatuses.get(playerId);
    if (!status) {
      // New player joined
      return;
    }
    
    console.log(`Player ${playerId} reconnected`);
    
    // Clear grace timer
    if (status.graceTimer) {
      clearTimeout(status.graceTimer);
      status.graceTimer = null;
    }
    
    const wasAITakeover = status.status === CONNECTION_STATUS.AI_TAKEOVER;
    status.status = CONNECTION_STATUS.CONNECTED;
    status.disconnectedAt = null;
    
    // Update database
    this._updatePlayerConnection(playerId, true);
    
    // If AI was playing, restore human control
    if (wasAITakeover && this.onPlayerReconnected) {
      this.onPlayerReconnected(playerId);
    }
    
    // Emit event
    EventBus.emit('multiplayer:playerReconnected', { playerId, wasAITakeover });
  }

  /**
   * Trigger AI takeover for a disconnected player
   */
  _triggerAITakeover(playerId) {
    const status = this.playerStatuses.get(playerId);
    if (!status || status.status === CONNECTION_STATUS.CONNECTED) return;
    
    console.log(`AI taking over for player ${playerId}`);
    
    status.status = CONNECTION_STATUS.AI_TAKEOVER;
    
    // Update database
    supabase
      .from('room_players')
      .update({ ai_takeover: true })
      .eq('room_id', this.roomId)
      .eq('player_id', playerId)
      .then();
    
    // Notify host to run AI for this player
    if (this.isHost && this.onAITakeover) {
      this.onAITakeover(playerId, status.playerInfo);
    }
    
    // Emit event
    EventBus.emit('multiplayer:aiTakeover', { playerId });
  }

  /**
   * Schedule host migration if host disconnects
   */
  _scheduleHostMigration() {
    // Give host a bit more time to reconnect
    setTimeout(async () => {
      const hostStatus = this.playerStatuses.get(this.hostPlayerId);
      if (hostStatus && hostStatus.status !== CONNECTION_STATUS.CONNECTED) {
        await this._migrateHost();
      }
    }, DISCONNECT_GRACE_PERIOD + 5000); // 5 extra seconds for host
  }

  /**
   * Migrate host to next connected player
   */
  async _migrateHost() {
    // Find next connected human player
    let newHost = null;
    this.playerStatuses.forEach((status, playerId) => {
      if (!newHost && 
          status.status === CONNECTION_STATUS.CONNECTED && 
          !status.playerInfo.is_ai &&
          playerId !== this.hostPlayerId) {
        newHost = { playerId, playerInfo: status.playerInfo };
      }
    });
    
    if (!newHost) {
      console.log('No connected players to migrate host to');
      EventBus.emit('multiplayer:noHost');
      return;
    }
    
    console.log(`Migrating host to ${newHost.playerId}`);
    
    // Update database
    await supabase
      .from('rooms')
      .update({ host_id: newHost.playerId })
      .eq('id', this.roomId);
    
    await supabase
      .from('room_players')
      .update({ is_host: false })
      .eq('room_id', this.roomId)
      .eq('player_id', this.hostPlayerId);
    
    await supabase
      .from('room_players')
      .update({ is_host: true })
      .eq('room_id', this.roomId)
      .eq('player_id', newHost.playerId);
    
    // Broadcast host change
    this.realtimeSync.broadcastHostChange(newHost.playerId);
    
    this.hostPlayerId = newHost.playerId;
    
    // Check if we're the new host
    if (newHost.playerId === this.playerId) {
      this.isHost = true;
      if (this.onHostMigration) {
        this.onHostMigration(true); // We became host
      }
    }
    
    EventBus.emit('multiplayer:hostMigrated', { newHostId: newHost.playerId });
  }

  /**
   * Update player connection status in database
   */
  async _updatePlayerConnection(playerId, isConnected) {
    await supabase
      .from('room_players')
      .update({ 
        is_connected: isConnected,
        ai_takeover: !isConnected ? undefined : false
      })
      .eq('room_id', this.roomId)
      .eq('player_id', playerId);
  }

  /**
   * Add a new player to tracking
   */
  addPlayer(player) {
    this.playerStatuses.set(player.player_id, {
      status: CONNECTION_STATUS.CONNECTED,
      disconnectedAt: null,
      graceTimer: null,
      playerInfo: player
    });
  }

  /**
   * Remove a player from tracking
   */
  removePlayer(playerId) {
    const status = this.playerStatuses.get(playerId);
    if (status && status.graceTimer) {
      clearTimeout(status.graceTimer);
    }
    this.playerStatuses.delete(playerId);
  }

  /**
   * Get player connection status
   */
  getPlayerStatus(playerId) {
    const status = this.playerStatuses.get(playerId);
    return status ? status.status : null;
  }

  /**
   * Get all player statuses
   */
  getAllStatuses() {
    const result = {};
    this.playerStatuses.forEach((status, playerId) => {
      result[playerId] = {
        status: status.status,
        isAITakeover: status.status === CONNECTION_STATUS.AI_TAKEOVER
      };
    });
    return result;
  }

  /**
   * Cleanup
   */
  destroy() {
    this.playerStatuses.forEach((status) => {
      if (status.graceTimer) {
        clearTimeout(status.graceTimer);
      }
    });
    this.playerStatuses.clear();
  }
}

export default PresenceManager;
