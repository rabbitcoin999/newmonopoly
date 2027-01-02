// Waiting Room - Pre-game lobby showing players
import {
  TOKENS,
  DISCONNECT_GRACE_PERIOD,
  LOBBY_GHOST_GRACE_MS,
  LOBBY_SEAT_RESTORE_ATTEMPTS,
  LOBBY_SEAT_RESTORE_RETRY_MS
} from '../utils/Constants.js';
import {
  getRoomDetails,
  getRoomRecoveryState,
  leaveRoom,
  addAIPlayer,
  removeAIPlayer,
  updateRoomStatus,
  syncRoomRosterForStart,
  removeDisconnectedLobbyPlayer,
  joinRoom,
  getPlayerName,
  getPreferredToken,
  getPlayerId,
  supabase
} from '../network/index.js';
import { RealtimeSync } from '../network/RealtimeSync.js';
import { HostWatcher } from '../network/HostWatcher.js';
import { showHostDisconnectedAndExit } from '../network/hostDisconnect.js';
import { clearLastRoomCode } from '../network/LastRoom.js';
import {
  applyLobbyPresence,
  partitionLobbyPlayers,
  prepareLobbyStart,
  selectLobbyGhostsToRemove
} from '../network/lobbyState.js';
import { delay } from '../utils/Helpers.js';
import { copyInviteUrl, shareInvite } from '../network/inviteLink.js';
import { normalizeTurnTimerSeconds } from '../core/turnTimer.js';
import EventBus from '../utils/EventBus.js';

export class WaitingRoom {
  constructor() {
    this.container = document.getElementById('waiting-room-screen');
    
    // Elements
    this.roomCodeDisplay = document.getElementById('display-room-code');
    this.roomStatus = document.getElementById('room-status');
    this.fastModeDisplay = document.getElementById('room-fast-mode');
    this.randomEventsDisplay = document.getElementById('room-random-events');
    this.turnTimerDisplay = document.getElementById('room-turn-timer');
    this.playersList = document.getElementById('waiting-players-list');
    this.hostControls = document.getElementById('host-controls');
    this.aiDifficultySelect = document.getElementById('ai-difficulty');
    this.addAIButton = document.getElementById('add-ai-btn');
    this.startGameButton = document.getElementById('start-multiplayer-game-btn');
    this.leaveButton = document.getElementById('leave-room-btn');
    this.copyCodeButton = document.getElementById('copy-code-btn');
    this.inviteButton = document.getElementById('invite-link-btn');

    // Invite-link seams (tests stub these instead of the browser APIs)
    this.shareInviteFn = shareInvite;
    this.copyInviteFn = copyInviteUrl;
    this.inviteFeedbackMs = 2000;

    // State
    this.room = null;
    this.players = [];
    this.isHost = false;
    this.realtimeSync = null;
    this.playerId = getPlayerId();
    this.dbSubscription = null;

    // Presence-driven lobby state
    this.active = false;          // true while this screen owns the lobby
    this.presenceReady = false;
    this.onlineIds = [];
    this.hostRefreshTimer = null;

    // Pending lobby-seat frees (host only): player_id -> timeout handle
    this.lobbyGhostTimers = new Map();

    // Seat-restore state (guest whose row was freed while their page stayed
    // open): last seat we held + guard against concurrent restore attempts.
    // joinRoomFn is an injectable seam so tests can stub the rejoin.
    this.myLastSeat = null;
    this.seatRestorePending = false;
    this.joinRoomFn = joinRoom;

    // Post-reconnect recovery (messages sent while offline are not replayed):
    // guards concurrent recovery reads; recoveryStateFn is an injectable seam.
    this.lobbyRecoveryPending = false;
    this.recoveryStateFn = getRoomRecoveryState;

    // Host-loss watcher (clients only; no host migration)
    this.hostWatcher = null;
    this._hostPresenceUnsub = null;

    // Rejoin-in-progress state
    this.rejoinPending = false;
    this.rejoinRetryTimer = null;
    this.rejoinTimeoutTimer = null;
    this.rejoinReceived = false;
    
    this.init();
  }

  init() {
    // Copy room code
    this.copyCodeButton.addEventListener('click', () => this.copyRoomCode());

    // Copy / share the invite link (?room=CODE)
    this.inviteButton?.addEventListener('click', () => this.copyInviteLink());

    // Add AI player
    this.addAIButton.addEventListener('click', () => this.handleAddAI());
    
    // Start game
    this.startGameButton.addEventListener('click', () => this.handleStartGame());
    
    // Leave room
    this.leaveButton.addEventListener('click', () => this.handleLeaveRoom());
    
    // Listen for multiplayer events
    EventBus.on('multiplayer:roomCreated', (data) => this.enterRoom(data));
    EventBus.on('multiplayer:roomJoined', (data) => this.enterRoom(data));
    EventBus.on('multiplayer:playersUpdated', (data) => this.onPlayersUpdated(data));

    // Presence updates (lobby online/offline status + host refresh)
    EventBus.on('multiplayer:presenceSync', (data) => this.onPresenceSync(data));
    EventBus.on('multiplayer:presenceJoin', () => this.handlePresenceEdge());
    EventBus.on('multiplayer:presenceLeave', () => this.handlePresenceEdge());
  }

  async enterRoom({ room, player, players, isHost, isRejoin = false }) {
    // Clean up any previous lobby session/watchers (also drops a stale
    // realtime channel after a seat-restore rejoin)
    await this.disconnectLobbySession();

    this.room = room;
    this.isHost = isHost;
    this.players = players || [player];
    this.active = true;
    this.presenceReady = false;
    this.onlineIds = [];
    this.rejoinPending = room.status === 'playing';
    this.rejoinReceived = false;
    this.rejoinReady = false;
    this.earlyRejoinState = null;
    
    // Hide other screens, show waiting room
    document.getElementById('setup-screen').classList.remove('active');
    document.getElementById('multiplayer-screen').classList.remove('active');
    this.show();
    
    // Update display
    this.roomCodeDisplay.textContent = room.code;
    this.roomStatus.textContent = room.status === 'playing'
      ? 'Rejoining game...'
      : 'Waiting for players...';
    // Show the host's match preset so joining players know what they play
    if (this.fastModeDisplay) {
      this.fastModeDisplay.classList.toggle('hidden', !room.settings?.fastMode);
    }
    // Random round events are a Fast Mode-only option
    if (this.randomEventsDisplay) {
      const on = !!room.settings?.fastMode && !!room.settings?.randomEvents;
      this.randomEventsDisplay.classList.toggle('hidden', !on);
    }
    // Same for the optional turn timer
    if (this.turnTimerDisplay) {
      const seconds = normalizeTurnTimerSeconds(room.settings?.turnTimerSeconds);
      this.turnTimerDisplay.textContent = `⏱ ${seconds}s turn timer`;
      this.turnTimerDisplay.classList.toggle('hidden', !seconds);
    }
    this.updatePlayersList();
    this.updateHostControls();
    
    // Set up realtime connection
    this.realtimeSync = new RealtimeSync(room.id, room.code);
    
    this.realtimeSync.onGameStarted = (payload) => {
      this.onGameStarted(payload);
    };

    // A reconnected channel does not replay missed messages: re-check the
    // room state from the database (the game may have started or our seat
    // may have been freed while we were offline).
    this.realtimeSync.onReconnect = () => this.recoverLobbyAfterReconnect();

    // A rejoin into a room that is already playing must fetch the host's
    // current snapshot and enter the game screen directly (not the lobby).
    // Attach the state listener before connecting so a snapshot broadcast
    // triggered by our own presence join is not lost.
    if (room.status === 'playing') {
      this.realtimeSync.onStateUpdate = (payload) => {
        if (!payload?.state) return;
        if (this.rejoinReady) {
          this.onRejoinStateUpdate(payload);
        } else {
          this.earlyRejoinState = payload;
        }
      };
    }
    
    await this.realtimeSync.connect(isHost);

    if (room.status === 'playing') {
      this.setupRejoin();
      return;
    }
    
    // Subscribe to room_players table changes (kept as a fallback; lobby
    // roster now refreshes from presence join/leave as well)
    this.subscribeToPlayerChanges();

    // Clients watch the host's presence; no host migration
    if (!isHost) {
      const hostId = room.host_id || this.players.find(p => p.is_host)?.player_id || null;
      this.startHostWatcher(hostId);
    }
    
    // Fetch current roster from DB (host then broadcasts it merged with presence)
    await this.refreshPlayers();
    if (this.isHost) {
      this.broadcastPlayers();
    }
  }

  // === Presence-driven lobby updates ===

  onPresenceSync(data = {}) {
    if (!this.active || !this.room || this.rejoinPending) return;
    const presenceState = data.presenceState || {};
    const onlinePlayers = Array.isArray(data.onlinePlayers)
      ? data.onlinePlayers
      : Object.keys(presenceState);
    this.presenceReady = true;
    this.onlineIds = onlinePlayers;
    this.players = applyLobbyPresence(this.players, {
      onlineIds: this.onlineIds,
      presenceReady: true,
      selfId: this.playerId
    });
    this.updatePlayersList();
    this.updateHostControls();
    if (this.isHost) {
      this.scheduleHostRefresh();
      this.scheduleLobbyGhostRemoval();
    }
  }

  handlePresenceEdge() {
    if (!this.active || !this.room || this.rejoinPending) return;
    // On presence join/leave the host always reloads room_players from the
    // database and broadcasts it (the presence sync that follows updates the
    // online flags). Clients also get the broadcast; their own presenceSync
    // updates the local flags immediately.
    if (this.isHost) {
      this.scheduleHostRefresh();
      this.scheduleLobbyGhostRemoval();
    }
  }

  scheduleHostRefresh() {
    if (!this.isHost || !this.active) return;
    clearTimeout(this.hostRefreshTimer);
    this.hostRefreshTimer = setTimeout(() => {
      this.hostRefreshTimer = null;
      this.refreshPlayersAndBroadcast();
    }, 120);
  }

  /**
   * Host reloads room_players from the database whenever lobby presence
   * changes (join/leave/sync) and broadcasts the merged list to clients.
   * postgres_changes alone is not reliable enough.
   */
  async refreshPlayersAndBroadcast() {
    if (!this.isHost || !this.active || !this.room || this.rejoinPending) return;
    const roomId = this.room.id;
    try {
      const { room, players } = await getRoomDetails(roomId);
      if (!this.isHost || !this.active || !this.room || this.room.id !== roomId) return;
      this.room = room;
      this.players = applyLobbyPresence(players, {
        onlineIds: this.onlineIds,
        presenceReady: this.presenceReady,
        selfId: this.playerId
      });
      this.updatePlayersList();
      this.updateHostControls();
      this.broadcastPlayers();
    } catch (error) {
      console.warn('Failed to refresh lobby players:', error);
    }
  }

  // === Lobby seat freeing (host only) ===

  /**
   * Free the seats of lobby players whose tab is gone. Without this the ghost
   * rows keep the room "full" and new players see "Room is full" until the
   * game starts. A short grace period first, so a player who is merely
   * refreshing the page keeps their seat.
   */
  scheduleLobbyGhostRemoval() {
    if (!this.isHost || !this.active || !this.room || this.room.status !== 'waiting') return;

    const { toRemove, toCancel } = selectLobbyGhostsToRemove(this.players, {
      onlineIds: this.onlineIds,
      presenceReady: this.presenceReady,
      selfId: this.playerId,
      pendingIds: [...this.lobbyGhostTimers.keys()]
    });

    // Player came back before the grace period elapsed - keep their seat.
    toCancel.forEach(playerId => {
      clearTimeout(this.lobbyGhostTimers.get(playerId));
      this.lobbyGhostTimers.delete(playerId);
    });

    toRemove.forEach(player => {
      const timer = setTimeout(() => {
        this.lobbyGhostTimers.delete(player.player_id);
        this.removeLobbyGhost(player);
      }, LOBBY_GHOST_GRACE_MS);
      this.lobbyGhostTimers.set(player.player_id, timer);
    });
  }

  async removeLobbyGhost(player) {
    if (!this.isHost || !this.active || !this.room || !player) return;
    const playerId = player.player_id;

    // The player may have reconnected while the grace timer was pending.
    const backOnline = this.onlineIds.includes(playerId) ||
      (this.realtimeSync && this.realtimeSync.isPlayerOnline(playerId));
    if (backOnline) return;

    try {
      await removeDisconnectedLobbyPlayer(this.room.id, playerId);
      // Update the local list right away; the postgres DELETE event refreshes
      // the clients (and is a harmless no-op here if it arrives first).
      this.players = this.players.filter(p => p.player_id !== playerId);
      this.updatePlayersList();
      this.updateHostControls();
      this.broadcastPlayers();
    } catch (error) {
      console.warn('Failed to free a disconnected lobby seat:', error);
    }
  }

  clearLobbyGhostTimers() {
    for (const timer of this.lobbyGhostTimers.values()) {
      clearTimeout(timer);
    }
    this.lobbyGhostTimers.clear();
  }

  // === Seat restore (guest whose seat was freed) ===

  /**
   * Tear down the current lobby session's channels, watchers and timers
   * without navigating anywhere.
   */
  async disconnectLobbySession() {
    this.stopHostWatcher();
    this.cleanupRejoinWaiters();
    this.clearLobbyGhostTimers();
    clearTimeout(this.hostRefreshTimer);
    this.hostRefreshTimer = null;
    if (this.realtimeSync) {
      try { await this.realtimeSync.disconnect(); } catch { /* already gone */ }
      this.realtimeSync = null;
    }
    if (this.dbSubscription) {
      supabase.removeChannel(this.dbSubscription);
      this.dbSubscription = null;
    }
  }

  /**
   * Clean up and return to the main menu with an explanation. Used when the
   * lobby cannot go on for this browser: our seat was freed and cannot be
   * restored, or the host is gone.
   */
  async exitLobbyToMenu(message, { clearLastRoom = false } = {}) {
    this.active = false;
    this.rejoinPending = false;
    await this.disconnectLobbySession();
    if (clearLastRoom) clearLastRoomCode();
    this.hide();
    document.getElementById('setup-screen').classList.add('active');
    this.room = null;
    this.players = [];
    this.isHost = false;
    this.presenceReady = false;
    this.onlineIds = [];
    this.myLastSeat = null;
    if (message) alert(message);
  }

  /**
   * The host freed our lobby seat because our connection was gone longer than
   * the grace period, but this page is still open. While the room is still
   * waiting, join again automatically with the same name (joinRoom picks
   * another token if ours was taken). If that is impossible - room full,
   * game already started, room gone - explain and return to the main menu
   * instead of lingering in a lobby without a seat.
   */
  async handleOwnSeatRemoved() {
    if (!this.active || this.isHost || !this.room || this.rejoinPending) return;
    if (this.seatRestorePending) return;
    this.seatRestorePending = true;

    try {
      if (this.room.status !== 'waiting') {
        await this.exitLobbyToMenu(
          'The game has already started without you. Returning to the main menu.',
          { clearLastRoom: true }
        );
        return;
      }

      const name = this.myLastSeat?.player_name || getPlayerName();
      const token = this.myLastSeat?.token || getPreferredToken();

      let joined = null;
      let lastError = null;
      for (let attempt = 0; attempt < LOBBY_SEAT_RESTORE_ATTEMPTS && !joined; attempt++) {
        if (attempt > 0) {
          await delay(LOBBY_SEAT_RESTORE_RETRY_MS);
          if (!this.active || !this.room) return; // lobby was left meanwhile
        }
        try {
          joined = await this.joinRoomFn(this.room.code, { playerName: name, token });
        } catch (error) {
          lastError = error;
          if (/full|already started|not found/i.test(error?.message || '')) break;
        }
      }

      if (!joined) {
        const raw = lastError?.message || '';
        const message = /full/i.test(raw)
          ? 'Room is full'
          : (raw || 'You are no longer in this room.');
        await this.exitLobbyToMenu(message, {
          clearLastRoom: /not found|already started/i.test(raw)
        });
        return;
      }

      // Swap to the fresh seat: re-entering the lobby tears down the stale
      // session (channels, watchers, timers) and reconnects with the new row.
      await this.enterRoom({
        room: joined.room,
        player: joined.player,
        players: joined.players,
        isHost: false,
        isRejoin: false
      });
    } finally {
      this.seatRestorePending = false;
    }
  }

  // === Recovery after a realtime reconnect ===

  /**
   * Realtime messages sent while this tab was offline are not replayed, so a
   * reconnecting guest can have missed the game start (or their seat being
   * freed). Re-read the room and roster from the database and route to the
   * right flow:
   * - waiting + seated: refresh the stale lobby list
   * - waiting + seat freed: seat-restore flow
   * - playing + seated: existing snapshot-rejoin flow
   * - playing + seat freed, or room gone: message + main menu
   */
  async recoverLobbyAfterReconnect() {
    if (!this.active || this.isHost || !this.room || this.rejoinPending) return;
    if (this.seatRestorePending || this.lobbyRecoveryPending) return;
    this.lobbyRecoveryPending = true;

    try {
      const roomId = this.room.id;
      const { room, players } = await this.recoveryStateFn(roomId);

      // The lobby may have been left (or another recovery/restore may have
      // taken over) while the database read was in flight.
      if (!this.active || !this.room || this.room.id !== roomId) return;
      if (this.rejoinPending || this.seatRestorePending) return;

      if (!room) {
        await this.exitLobbyToMenu(
          'This room no longer exists. Returning to the main menu.',
          { clearLastRoom: true }
        );
        return;
      }

      const myRow = players.find(p => p.player_id === this.playerId);

      if (room.status === 'waiting') {
        if (myRow) {
          // Still seated: refresh the list (events missed while offline).
          this.room = room;
          this.players = applyLobbyPresence(players, {
            onlineIds: this.onlineIds,
            presenceReady: this.presenceReady,
            selfId: this.playerId
          });
          this.updatePlayersList();
          this.updateHostControls();
          return;
        }
        // Seat was freed while we were offline.
        this.room = room;
        await this.handleOwnSeatRemoved();
        return;
      }

      // The game started while we were offline.
      if (myRow) {
        // Existing rejoin flow: enterRoom arms the snapshot machinery.
        await this.enterRoom({
          room,
          player: myRow,
          players,
          isHost: false,
          isRejoin: true
        });
        return;
      }

      await this.exitLobbyToMenu(
        'The game has started without you - your seat was freed after the connection dropped.',
        { clearLastRoom: true }
      );
    } catch (error) {
      // Could not reach the database (probably still offline): stay in the
      // lobby; the next reconnect retries the recovery.
      console.warn('Lobby recovery check failed:', error);
    } finally {
      this.lobbyRecoveryPending = false;
    }
  }

  // === Host watcher (clients only) ===

  startHostWatcher(hostId) {
    this.stopHostWatcher();
    if (this.isHost || !hostId || hostId === this.playerId) return;
    this.hostWatcher = new HostWatcher({
      hostId,
      gracePeriod: DISCONNECT_GRACE_PERIOD,
      onHostLost: () => {
        if (!this.active) return;
        this.active = false;
        this.stopHostWatcher();
        showHostDisconnectedAndExit();
      }
    });
    this._hostPresenceUnsub = EventBus.on('multiplayer:presenceSync', ({ presenceState }) => {
      this.hostWatcher?.update(presenceState || {});
    });
    this.hostWatcher.start(this.realtimeSync?.presenceState || null);
  }

  stopHostWatcher() {
    if (this.hostWatcher) {
      this.hostWatcher.stop();
      this.hostWatcher = null;
    }
    if (this._hostPresenceUnsub) {
      this._hostPresenceUnsub();
      this._hostPresenceUnsub = null;
    }
  }

  // === Rejoin an in-progress game ===

  setupRejoin() {
    this.rejoinPending = true;
    this.rejoinReceived = false;
    this.rejoinReady = true;
    this.roomStatus.textContent = 'Rejoining game...';

    // Register the snapshot request machinery first: a watcher failure must
    // never prevent the rejoin from asking the host for state.
    if (this.earlyRejoinState) {
      const early = this.earlyRejoinState;
      this.earlyRejoinState = null;
      this.onRejoinStateUpdate(early);
      return;
    }

    this.realtimeSync.onStateUpdate = (payload) => this.onRejoinStateUpdate(payload);
    const request = () => {
      if (this.rejoinReceived || !this.active || !this.realtimeSync) return;
      this.realtimeSync.requestState();
    };
    request();
    this.rejoinRetryTimer = setInterval(request, 1000);
    this.rejoinTimeoutTimer = setTimeout(() => {
      if (this.rejoinReceived) return;
      this.cleanupRejoinWaiters();
      this.failRejoin('Could not rejoin the game. The host may be offline.');
    }, 15000);

    this.startHostWatcher(this.room.host_id || this.players.find(p => p.is_host)?.player_id || null);
  }

  onRejoinStateUpdate(payload) {
    if (!this.active || this.rejoinReceived || !payload?.state) return;
    this.rejoinReceived = true;
    this.active = false;
    this.rejoinPending = false;
    this.cleanupRejoinWaiters();
    this.stopHostWatcher();
    if (this.realtimeSync) {
      this.realtimeSync.onStateUpdate = null;
    }
    EventBus.emit('multiplayer:startGame', {
      room: this.room,
      players: this.players,
      isHost: false,
      realtimeSync: this.realtimeSync,
      initialState: payload.state,
      isRejoin: true
    });
  }

  cleanupRejoinWaiters() {
    if (this.rejoinRetryTimer) {
      clearInterval(this.rejoinRetryTimer);
      this.rejoinRetryTimer = null;
    }
    if (this.rejoinTimeoutTimer) {
      clearTimeout(this.rejoinTimeoutTimer);
      this.rejoinTimeoutTimer = null;
    }
  }

  async failRejoin(message) {
    await this.exitLobbyToMenu(message);
  }
  
  /**
   * Subscribe to database changes on room_players table
   * This ensures host sees when players join/leave
   */
  subscribeToPlayerChanges() {
    if (!this.room) return;
    
    // Clean up existing subscription
    if (this.dbSubscription) {
      supabase.removeChannel(this.dbSubscription);
    }
    
    this.dbSubscription = supabase
      .channel(`room_players:${this.room.id}`)
      .on(
        'postgres_changes',
        {
          event: '*', // Listen to INSERT, UPDATE, DELETE
          schema: 'public',
          table: 'room_players',
          filter: `room_id=eq.${this.room.id}`
        },
        (payload) => {
          console.log('Room players changed:', payload);
          this.handlePlayerDbChange(payload);
        }
      )
      .subscribe();
  }
  
  /**
   * Handle database change on room_players
   */
  async handlePlayerDbChange(payload) {
    if (!this.active) return;
    const { eventType, new: newRecord, old: oldRecord } = payload;
    const mergePresence = (players) => applyLobbyPresence(players, {
      onlineIds: this.onlineIds,
      presenceReady: this.presenceReady,
      selfId: this.playerId
    });
    
    if (eventType === 'INSERT') {
      // A new player joined - add to list if not already there
      if (newRecord && !this.players.find(p => p.id === newRecord.id)) {
        this.players.push(newRecord);
        this.updatePlayersList();
        this.updateHostControls();
        // Broadcast to sync all clients
        if (this.isHost) {
          this.broadcastPlayers();
        }
      }
    } else if (eventType === 'DELETE') {
      // A player left - remove from list
      if (oldRecord) {
        const wasMe = oldRecord.player_id === this.playerId;
        this.players = mergePresence(this.players.filter(p => p.id !== oldRecord.id));
        this.updatePlayersList();
        this.updateHostControls();
        if (this.isHost) {
          this.broadcastPlayers();
        } else if (wasMe) {
          // The host freed our seat (our connection was gone longer than the
          // lobby grace period) - get a seat back or leave with a message.
          this.handleOwnSeatRemoved();
        }
      }
    } else if (eventType === 'UPDATE') {
      // Player data updated - refresh the player, keeping live presence flags
      if (newRecord) {
        const index = this.players.findIndex(p => p.id === newRecord.id);
        if (index >= 0) {
          this.players[index] = newRecord;
        } else {
          this.players.push(newRecord);
        }
        this.players = mergePresence(this.players);
        this.updatePlayersList();
        this.updateHostControls();
      }
    }
  }

  async refreshPlayers() {
    try {
      const { room, players } = await getRoomDetails(this.room.id);
      this.room = room;
      this.players = applyLobbyPresence(players, {
        onlineIds: this.onlineIds,
        presenceReady: this.presenceReady,
        selfId: this.playerId
      });
      this.updatePlayersList();
      this.updateHostControls();
    } catch (error) {
      console.error('Failed to refresh players:', error);
    }
  }

  onPlayersUpdated(data) {
    if (!this.active || !data?.players) return;
    // The host signs the payload with is_connected already merged from
    // presence; keep our own seat online and AI seats connected.
    const connectedIds = data.players
      .filter(p => p.is_connected !== false && !p.is_ai)
      .map(p => p.player_id);
    this.players = applyLobbyPresence(data.players, {
      onlineIds: connectedIds,
      presenceReady: true,
      selfId: this.playerId
    });
    this.updatePlayersList();
    this.updateHostControls();
    // A host roster without us means our row was freed (the DELETE event may
    // have been missed while the connection was down) - restore or exit.
    if (!this.isHost && !data.players.some(p => p.player_id === this.playerId)) {
      this.handleOwnSeatRemoved();
    }
  }

  updatePlayersList() {
    const maxPlayers = this.room?.max_players || 4;

    // Remember the seat we currently hold so a seat-restore rejoin can ask
    // for the same name/token (joinRoom swaps the token if it was taken).
    const mine = this.players.find(p => p.player_id === this.playerId);
    if (mine) {
      this.myLastSeat = { player_name: mine.player_name, token: mine.token };
    }

    let html = '';
    
    // Render existing players
    this.players.forEach(player => {
      const token = TOKENS[player.token] || TOKENS.car;
      const isMe = player.player_id === this.playerId;
      const statusClass = player.is_connected ? 'connected' : 'disconnected';
      
      html += `
        <div class="waiting-player-slot ${isMe ? 'is-me' : ''}">
          <div class="player-status-indicator ${statusClass}"></div>
          <span class="waiting-player-token">${token.emoji}</span>
          <span class="waiting-player-name">
            ${player.player_name}
            ${player.is_host ? '<span class="host-badge">HOST</span>' : ''}
            ${player.is_ai ? '<span class="ai-badge">AI</span>' : ''}
            ${isMe && !player.is_host ? '<span class="host-badge" style="background:#666">YOU</span>' : ''}
          </span>
          ${this.isHost && player.is_ai ? `<button class="remove-ai-btn" data-player-id="${player.id}">✕</button>` : ''}
        </div>
      `;
    });
    
    // Render empty slots
    for (let i = this.players.length; i < maxPlayers; i++) {
      html += `
        <div class="waiting-player-slot empty">
          <div class="player-status-indicator empty"></div>
          <span class="waiting-player-token">❓</span>
          <span class="waiting-player-name">Waiting for player...</span>
        </div>
      `;
    }
    
    this.playersList.innerHTML = html;
    
    // Add remove AI handlers
    if (this.isHost) {
      this.playersList.querySelectorAll('.remove-ai-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const playerId = e.target.dataset.playerId;
          this.handleRemoveAI(playerId);
        });
      });
    }
    
    // Update status text (keep the rejoin notice visible while reconnecting)
    if (!this.rejoinPending) {
      this.roomStatus.textContent = `${this.players.length}/${maxPlayers} players`;
    }
  }

  updateHostControls() {
    if (this.isHost) {
      this.hostControls.classList.remove('hidden');
      
      // Only connected players (and AI) count - offline lobby ghosts can't
      // be started as players
      const { active } = partitionLobbyPlayers(this.players);
      const canStart = active.length >= 2;
      this.startGameButton.disabled = !canStart;
      
      // Can only add AI if not full
      const canAddAI = this.players.length < (this.room?.max_players || 4);
      this.addAIButton.disabled = !canAddAI;
    } else {
      this.hostControls.classList.add('hidden');
    }
  }

  async handleAddAI() {
    if (!this.isHost || !this.room) return;
    
    const difficulty = this.aiDifficultySelect.value;
    
    this.addAIButton.disabled = true;
    
    try {
      const aiPlayer = await addAIPlayer(this.room.id, difficulty);
      this.players.push(aiPlayer);
      this.updatePlayersList();
      this.updateHostControls();
      this.broadcastPlayers();
    } catch (error) {
      console.error('Failed to add AI:', error);
      alert(error.message);
    } finally {
      this.addAIButton.disabled = this.players.length >= (this.room?.max_players || 4);
    }
  }

  async handleRemoveAI(playerId) {
    if (!this.isHost || !this.room) return;
    
    try {
      await removeAIPlayer(this.room.id, playerId);
      this.players = this.players.filter(p => p.id !== playerId);
      this.updatePlayersList();
      this.updateHostControls();
      this.broadcastPlayers();
    } catch (error) {
      console.error('Failed to remove AI:', error);
      alert(error.message);
    }
  }

  broadcastPlayers() {
    if (this.realtimeSync) {
      this.realtimeSync.broadcastPlayersUpdated(this.players);
    }
  }

  async handleStartGame() {
    if (!this.isHost) return;

    // Exclude disconnected lobby ghosts and reseat the active roster so DB
    // player_index matches the seats in the host's GameState (rejoin lookup).
    const { active, ghosts } = prepareLobbyStart(this.players);
    if (active.length < 2) {
      this.updateHostControls();
      return;
    }
    
    this.startGameButton.disabled = true;
    this.startGameButton.innerHTML = '<span class="spinner"></span> Starting...';
    
    try {
      await syncRoomRosterForStart(this.room.id, active, ghosts);

      // Update room status to 'playing'
      await updateRoomStatus(this.room.id, 'playing');

      this.active = false;
      this.clearLobbyGhostTimers();
      this.stopHostWatcher();
      // The host cannot resume an in-progress game after a page refresh (no
      // host migration), so don't offer "Rejoin last game" on the host.
      clearLastRoomCode();
      
      // Emit event to start the game
      EventBus.emit('multiplayer:startGame', {
        room: this.room,
        players: active,
        isHost: this.isHost,
        realtimeSync: this.realtimeSync,
        fastMode: !!this.room.settings?.fastMode
      });
      
    } catch (error) {
      console.error('Failed to start game:', error);
      this.active = true;
      alert(error.message);
      this.startGameButton.disabled = false;
      this.startGameButton.textContent = '🎮 Start Game';
    }
  }

  onGameStarted(payload) {
    // Non-host clients receive this event
    if (!this.isHost) {
      const roster = Array.isArray(payload?.players) && payload.players.length > 0
        ? payload.players
        : this.players;
      // The host starts the game with the active roster only. If we are not
      // in it, our seat was freed after our connection dropped - entering the
      // game would leave this browser without a seat (localPlayerIndex null).
      if (!roster.some(p => p?.player_id === this.playerId)) {
        this.exitLobbyToMenu(
          'The game has started without you - your seat was freed after the connection dropped.',
          { clearLastRoom: true }
        );
        return;
      }

      this.active = false;
      this.stopHostWatcher();
      this.cleanupRejoinWaiters();
      EventBus.emit('multiplayer:startGame', {
        room: this.room,
        players: roster,
        isHost: false,
        realtimeSync: this.realtimeSync,
        initialState: payload.state
      });
    }
  }

  async handleLeaveRoom() {
    if (!this.room) return;

    this.active = false;
    this.rejoinPending = false;
    clearLastRoomCode();

    try {
      // Disconnect realtime + database channels and stop watchers
      await this.disconnectLobbySession();

      // Leave the room
      await leaveRoom(this.room.id);

      // Go back to setup screen
      this.hide();
      document.getElementById('setup-screen').classList.add('active');

      this.room = null;
      this.players = [];
      this.isHost = false;
      this.presenceReady = false;
      this.onlineIds = [];

    } catch (error) {
      console.error('Failed to leave room:', error);
    }
  }

  copyRoomCode() {
    if (!this.room) return;

    navigator.clipboard.writeText(this.room.code).then(() => {
      this.copyCodeButton.textContent = '✓';
      setTimeout(() => {
        this.copyCodeButton.textContent = '📋';
      }, 2000);
    }).catch(err => {
      console.error('Failed to copy:', err);
    });
  }

  /**
   * Share the invite link (?room=CODE). Phones open the native share sheet
   * when one is available; everywhere else the link is copied to the
   * clipboard (with a legacy fallback), mirroring the copy-code feedback.
   */
  async copyInviteLink() {
    if (!this.room || !this.inviteButton) return;

    const originalLabel = this.inviteButton.textContent;

    // Native share sheet first (phones); a dismissed sheet is not an error.
    if (await this.shareInviteFn(this.room.code)) return;

    const copied = await this.copyInviteFn(this.room.code);
    if (copied) {
      this.inviteButton.textContent = '✓';
      setTimeout(() => {
        if (this.inviteButton) this.inviteButton.textContent = originalLabel;
      }, this.inviteFeedbackMs);
    } else {
      console.error('Failed to copy the invite link');
    }
  }

  show() {
    this.container.classList.add('active');
  }

  hide() {
    this.container.classList.remove('active');
  }

  destroy() {
    this.active = false;
    this.stopHostWatcher();
    this.cleanupRejoinWaiters();
    this.clearLobbyGhostTimers();
    clearTimeout(this.hostRefreshTimer);
    this.hostRefreshTimer = null;
    if (this.realtimeSync) {
      this.realtimeSync.disconnect();
      this.realtimeSync = null;
    }
    if (this.dbSubscription) {
      supabase.removeChannel(this.dbSubscription);
      this.dbSubscription = null;
    }
  }
}

export default WaitingRoom;
