// Waiting Room - Pre-game lobby showing players
import { TOKENS } from '../utils/Constants.js';
import { 
  getRoomDetails,
  leaveRoom, 
  addAIPlayer, 
  removeAIPlayer,
  updateRoomStatus,
  getPlayerId,
  supabase
} from '../network/index.js';
import { RealtimeSync } from '../network/RealtimeSync.js';
import EventBus from '../utils/EventBus.js';

export class WaitingRoom {
  constructor() {
    this.container = document.getElementById('waiting-room-screen');
    
    // Elements
    this.roomCodeDisplay = document.getElementById('display-room-code');
    this.roomStatus = document.getElementById('room-status');
    this.playersList = document.getElementById('waiting-players-list');
    this.hostControls = document.getElementById('host-controls');
    this.aiDifficultySelect = document.getElementById('ai-difficulty');
    this.addAIButton = document.getElementById('add-ai-btn');
    this.startGameButton = document.getElementById('start-multiplayer-game-btn');
    this.leaveButton = document.getElementById('leave-room-btn');
    this.copyCodeButton = document.getElementById('copy-code-btn');
    
    // State
    this.room = null;
    this.players = [];
    this.isHost = false;
    this.realtimeSync = null;
    this.playerId = getPlayerId();
    this.dbSubscription = null;
    
    this.init();
  }

  init() {
    // Copy room code
    this.copyCodeButton.addEventListener('click', () => this.copyRoomCode());
    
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
  }

  async enterRoom({ room, player, players, isHost }) {
    this.room = room;
    this.isHost = isHost;
    this.players = players || [player];
    
    // Hide other screens, show waiting room
    document.getElementById('setup-screen').classList.remove('active');
    document.getElementById('multiplayer-screen').classList.remove('active');
    this.show();
    
    // Update display
    this.roomCodeDisplay.textContent = room.code;
    this.updatePlayersList();
    this.updateHostControls();
    
    // Set up realtime connection
    this.realtimeSync = new RealtimeSync(room.id, room.code);
    
    this.realtimeSync.onGameStarted = (payload) => {
      this.onGameStarted(payload);
    };
    
    await this.realtimeSync.connect(isHost);
    
    // Subscribe to room_players table changes (for host to see joins)
    this.subscribeToPlayerChanges();
    
    // If not host, fetch current players
    if (!isHost) {
      await this.refreshPlayers();
    }
    
    // Broadcast player list update if host
    if (isHost) {
      this.broadcastPlayers();
    }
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
    const { eventType, new: newRecord, old: oldRecord } = payload;
    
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
        this.players = this.players.filter(p => p.id !== oldRecord.id);
        this.updatePlayersList();
        this.updateHostControls();
        if (this.isHost) {
          this.broadcastPlayers();
        }
      }
    } else if (eventType === 'UPDATE') {
      // Player data updated - refresh the player
      if (newRecord) {
        const index = this.players.findIndex(p => p.id === newRecord.id);
        if (index >= 0) {
          this.players[index] = newRecord;
        } else {
          this.players.push(newRecord);
        }
        this.updatePlayersList();
        this.updateHostControls();
      }
    }
  }

  async refreshPlayers() {
    try {
      const { room, players } = await getRoomDetails(this.room.id);
      this.room = room;
      this.players = players;
      this.updatePlayersList();
      this.updateHostControls();
    } catch (error) {
      console.error('Failed to refresh players:', error);
    }
  }

  onPlayersUpdated(data) {
    if (data.players) {
      this.players = data.players;
      this.updatePlayersList();
      this.updateHostControls();
    }
  }

  updatePlayersList() {
    const maxPlayers = this.room?.max_players || 4;
    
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
    
    // Update status text
    this.roomStatus.textContent = `${this.players.length}/${maxPlayers} players`;
  }

  updateHostControls() {
    if (this.isHost) {
      this.hostControls.classList.remove('hidden');
      
      // Can only start with 2+ players
      const canStart = this.players.length >= 2;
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
    if (!this.isHost || this.players.length < 2) return;
    
    this.startGameButton.disabled = true;
    this.startGameButton.innerHTML = '<span class="spinner"></span> Starting...';
    
    try {
      // Update room status to 'playing'
      await updateRoomStatus(this.room.id, 'playing');
      
      // Emit event to start the game
      EventBus.emit('multiplayer:startGame', {
        room: this.room,
        players: this.players,
        isHost: this.isHost,
        realtimeSync: this.realtimeSync
      });
      
    } catch (error) {
      console.error('Failed to start game:', error);
      alert(error.message);
      this.startGameButton.disabled = false;
      this.startGameButton.textContent = '🎮 Start Game';
    }
  }

  onGameStarted(payload) {
    // Non-host clients receive this event
    if (!this.isHost) {
      EventBus.emit('multiplayer:startGame', {
        room: this.room,
        players: this.players,
        isHost: false,
        realtimeSync: this.realtimeSync,
        initialState: payload.state
      });
    }
  }

  async handleLeaveRoom() {
    if (!this.room) return;
    
    try {
      // Disconnect realtime
      if (this.realtimeSync) {
        await this.realtimeSync.disconnect();
        this.realtimeSync = null;
      }
      
      // Unsubscribe from database changes
      if (this.dbSubscription) {
        supabase.removeChannel(this.dbSubscription);
        this.dbSubscription = null;
      }
      
      // Leave the room
      await leaveRoom(this.room.id);
      
      // Go back to setup screen
      this.hide();
      document.getElementById('setup-screen').classList.add('active');
      
      this.room = null;
      this.players = [];
      this.isHost = false;
      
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

  show() {
    this.container.classList.add('active');
  }

  hide() {
    this.container.classList.remove('active');
  }

  destroy() {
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
