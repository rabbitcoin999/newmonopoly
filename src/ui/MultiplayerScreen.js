// Multiplayer Screen - Lobby UI for creating/joining rooms
import { TOKENS } from '../utils/Constants.js';
import {
  createRoom,
  joinRoom,
  getPublicRooms,
  getRoomStatusByCode,
  getPlayerName,
  setPlayerName,
  getPreferredToken,
  setPreferredToken
} from '../network/index.js';
import { describeInviteRoomStatus, normalizeRoomCode } from '../network/inviteLink.js';
import { normalizeTurnTimerSeconds } from '../core/turnTimer.js';
import { getLastRoomCode, setLastRoomCode, clearLastRoomCode } from '../network/LastRoom.js';
import EventBus from '../utils/EventBus.js';

export class MultiplayerScreen {
  constructor() {
    this.container = document.getElementById('multiplayer-screen');
    this.currentTab = 'create';
    
    // Tab elements
    this.tabCreate = document.getElementById('tab-create');
    this.tabJoin = document.getElementById('tab-join');
    this.tabBrowse = document.getElementById('tab-browse');
    
    // Panel elements
    this.createPanel = document.getElementById('create-room-panel');
    this.joinPanel = document.getElementById('join-room-panel');
    this.browsePanel = document.getElementById('browse-rooms-panel');
    
    // Form elements - Create
    this.createNameInput = document.getElementById('mp-player-name');
    this.createTokenSelect = document.getElementById('mp-player-token');
    this.maxPlayersSelect = document.getElementById('mp-max-players');
    this.privateCheckbox = document.getElementById('mp-private-room');
    this.fastModeCheckbox = document.getElementById('mp-fast-mode');
    this.randomEventsCheckbox = document.getElementById('mp-random-events');
    this.turnTimerSelect = document.getElementById('mp-turn-timer');
    this.createButton = document.getElementById('create-room-btn');
    
    // Form elements - Join
    this.joinNameInput = document.getElementById('join-player-name');
    this.joinTokenSelect = document.getElementById('join-player-token');
    this.roomCodeInput = document.getElementById('room-code-input');
    this.joinButton = document.getElementById('join-room-btn');
    
    // Form elements - Browse
    this.browseNameInput = document.getElementById('browse-player-name');
    this.roomsList = document.getElementById('public-rooms-list');
    this.refreshButton = document.getElementById('refresh-rooms-btn');
    
    // Back button
    this.backButton = document.getElementById('back-to-setup');

    // Rejoin last game button (on the setup screen, survives a refresh)
    this.rejoinButton = document.getElementById('rejoin-last-game-btn');

    // Persistent notice under the Join button (invite-link room status)
    this.joinNotice = null;

    this.init();
  }

  init() {
    // Load saved preferences
    const savedName = getPlayerName();
    const savedToken = getPreferredToken();
    
    this.createNameInput.value = savedName;
    this.joinNameInput.value = savedName;
    this.browseNameInput.value = savedName;
    
    this.createTokenSelect.value = savedToken;
    this.joinTokenSelect.value = savedToken;
    
    // Tab switching
    this.tabCreate.addEventListener('click', () => this.switchTab('create'));
    this.tabJoin.addEventListener('click', () => this.switchTab('join'));
    this.tabBrowse.addEventListener('click', () => this.switchTab('browse'));
    
    // Create room
    this.createButton.addEventListener('click', () => this.handleCreateRoom());
    
    // Join room
    this.joinButton.addEventListener('click', () => this.handleJoinRoom());
    
    // Refresh rooms
    this.refreshButton.addEventListener('click', () => this.loadPublicRooms());
    
    // Back button
    this.backButton.addEventListener('click', () => this.goBack());

    // Rejoin last game button
    if (this.rejoinButton) {
      this.rejoinButton.addEventListener('click', () => this.handleRejoinLastGame());
    }
    EventBus.on('multiplayer:lastRoomChanged', () => this.refreshRejoinButton());
    this.refreshRejoinButton();
    
    // Room code input - auto uppercase; drop a stale invite notice when the
    // user edits the code (it described the previous code)
    this.roomCodeInput.addEventListener('input', (e) => {
      e.target.value = e.target.value.toUpperCase();
      this.clearJoinNotice();
    });
    
    // Sync name inputs
    [this.createNameInput, this.joinNameInput, this.browseNameInput].forEach(input => {
      input.addEventListener('blur', () => {
        const name = input.value.trim();
        if (name) {
          setPlayerName(name);
          this.createNameInput.value = name;
          this.joinNameInput.value = name;
          this.browseNameInput.value = name;
        }
      });
    });
    
    // Sync token selects
    [this.createTokenSelect, this.joinTokenSelect].forEach(select => {
      select.addEventListener('change', () => {
        setPreferredToken(select.value);
        this.createTokenSelect.value = select.value;
        this.joinTokenSelect.value = select.value;
      });
    });
  }

  switchTab(tab) {
    this.currentTab = tab;
    
    // Update tab buttons
    [this.tabCreate, this.tabJoin, this.tabBrowse].forEach(btn => {
      btn.classList.remove('active');
    });
    
    // Update panels
    [this.createPanel, this.joinPanel, this.browsePanel].forEach(panel => {
      panel.classList.remove('active');
    });
    
    switch (tab) {
      case 'create':
        this.tabCreate.classList.add('active');
        this.createPanel.classList.add('active');
        break;
      case 'join':
        this.tabJoin.classList.add('active');
        this.joinPanel.classList.add('active');
        break;
      case 'browse':
        this.tabBrowse.classList.add('active');
        this.browsePanel.classList.add('active');
        this.loadPublicRooms();
        break;
    }
  }

  async handleCreateRoom() {
    const playerName = this.createNameInput.value.trim();
    if (!playerName) {
      this.showError(this.createButton, 'Please enter your name');
      return;
    }
    
    const token = this.createTokenSelect.value;
    const maxPlayers = parseInt(this.maxPlayersSelect.value);
    const isPrivate = this.privateCheckbox.checked;
    const fastMode = !!this.fastModeCheckbox?.checked;
    const randomEvents = !!this.randomEventsCheckbox?.checked;
    const turnTimerSeconds = normalizeTurnTimerSeconds(this.turnTimerSelect?.value ?? 0);

    // Save preferences
    setPlayerName(playerName);
    setPreferredToken(token);

    // Show loading state
    this.createButton.disabled = true;
    this.createButton.innerHTML = '<span class="spinner"></span> Creating...';

    try {
      const { room, player } = await createRoom({
        playerName,
        token,
        maxPlayers,
        isPrivate,
        fastMode,
        randomEvents,
        turnTimerSeconds
      });
      
      console.log('Room created:', room);
      setLastRoomCode(room.code);
      
      // Emit event to transition to waiting room
      EventBus.emit('multiplayer:roomCreated', {
        room,
        player,
        isHost: true
      });
      
    } catch (error) {
      console.error('Failed to create room:', error);
      this.showError(this.createButton, error.message);
    } finally {
      this.createButton.disabled = false;
      this.createButton.textContent = 'Create Room';
    }
  }

  async handleJoinRoom() {
    this.clearJoinNotice();
    const playerName = this.joinNameInput.value.trim();
    if (!playerName) {
      this.showError(this.joinButton, 'Please enter your name');
      return;
    }
    
    const roomCode = this.roomCodeInput.value.trim().toUpperCase();
    if (!roomCode || roomCode.length !== 6) {
      this.showError(this.joinButton, 'Please enter a valid 6-character room code');
      return;
    }
    
    const token = this.joinTokenSelect.value;
    
    // Save preferences
    setPlayerName(playerName);
    setPreferredToken(token);
    
    // Show loading state
    this.joinButton.disabled = true;
    this.joinButton.innerHTML = '<span class="spinner"></span> Joining...';
    
    try {
      const result = await joinRoom(roomCode, {
        playerName,
        token
      });
      console.log('Joined room:', result.room);
      this.handleJoinSuccess(result);
      
    } catch (error) {
      console.error('Failed to join room:', error);
      this.showError(this.joinButton, error.message);
    } finally {
      this.joinButton.disabled = false;
      this.joinButton.textContent = 'Join Room';
    }
  }

  async loadPublicRooms() {
    this.roomsList.innerHTML = '<div class="loading"><span class="spinner"></span> Loading rooms...</div>';
    
    try {
      const rooms = await getPublicRooms();
      
      if (rooms.length === 0) {
        this.roomsList.innerHTML = '<div class="no-rooms">No public rooms available. Create one!</div>';
        return;
      }
      
      this.roomsList.innerHTML = rooms.map(room => {
        const playerCount = room.room_players?.[0]?.count || 1;
        return `
          <div class="room-item" data-room-code="${room.code}">
            <div class="room-item-info">
              <span class="room-item-code">${room.code}</span>
              <span class="room-item-players">${playerCount}/${room.max_players} players</span>
            </div>
            <button class="join-public-room-btn">Join</button>
          </div>
        `;
      }).join('');
      
      // Add click handlers
      this.roomsList.querySelectorAll('.join-public-room-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const roomItem = e.target.closest('.room-item');
          const roomCode = roomItem.dataset.roomCode;
          this.joinPublicRoom(roomCode);
        });
      });
      
    } catch (error) {
      console.error('Failed to load rooms:', error);
      this.roomsList.innerHTML = `<div class="no-rooms">Failed to load rooms: ${error.message}</div>`;
    }
  }

  async joinPublicRoom(roomCode) {
    const playerName = this.browseNameInput.value.trim();
    if (!playerName) {
      alert('Please enter your name first');
      return;
    }
    
    setPlayerName(playerName);
    
    try {
      const result = await joinRoom(roomCode, {
        playerName,
        token: getPreferredToken()
      });
      this.handleJoinSuccess(result);
      
    } catch (error) {
      console.error('Failed to join room:', error);
      alert(error.message);
    }
  }

  /**
   * Route a successful join: waiting rooms go to the lobby, while an existing
   * player rejoining a room that is already playing goes straight to the game
   * (the waiting room connects realtime, requests a fresh snapshot and starts).
   * @param {Object} result join result
   * @param {Object} [options]
   * @param {HTMLElement} [options.errorTarget] element to show join errors
   *   next to; defaults to the Join Room button so the message is visible on
   *   the screen the user is actually looking at.
   */
  handleJoinSuccess({ room, player, players, isRejoin = false }, { errorTarget = null } = {}) {
    setLastRoomCode(room.code);

    if (isRejoin && room.status === 'playing') {
      if (player.is_host) {
        clearLastRoomCode();
        this.refreshRejoinButton();
        // Show the explanation next to the button the user clicked. Parking
        // it on the (hidden) setup screen made the Join button look broken.
        const target = errorTarget || this.joinButton;
        if (!errorTarget && this.currentTab !== 'join') {
          this.switchTab('join');
        }
        this.showError(
          target,
          'The host cannot rejoin an in-progress game after refreshing. Please start a new game.'
        );
        return;
      }
      EventBus.emit('multiplayer:roomJoined', {
        room,
        player,
        players,
        isHost: false,
        isRejoin: true
      });
      return;
    }

    EventBus.emit('multiplayer:roomJoined', {
      room,
      player,
      players,
      isHost: player.is_host,
      isRejoin: !!isRejoin
    });
  }

  /**
   * Invite links (?room=CODE): open this screen straight on the Join Room tab
   * with the code filled in. A read-only status check up front tells the
   * recipient immediately when the room is missing, full or already started;
   * the Join button still performs the authoritative checks, so a returning
   * player can always rejoin from here.
   * @param {string} code raw room code from the invite URL
   * @param {Object} [options]
   * @param {Function} [options.statusChecker] test seam (getRoomStatusByCode)
   * @returns {Promise<boolean>} true when a valid code was pre-filled
   */
  async openWithInviteCode(code, { statusChecker } = {}) {
    const normalized = normalizeRoomCode(code);
    if (!normalized) return false;

    this.show();
    this.switchTab('join');
    this.roomCodeInput.value = normalized;
    this.clearJoinNotice();

    const checker = statusChecker || getRoomStatusByCode;
    try {
      const state = await checker(normalized);
      const notice = describeInviteRoomStatus(state);
      if (notice) this.showJoinNotice(notice.message, notice.kind);
    } catch {
      // Offline / transient errors stay silent: the Join button reports them
      // when the user actually tries to join.
    }
    return true;
  }

  /**
   * Persistent status message under the Join button (unlike showError it does
   * not vanish after 5 seconds - an invitee may take a while to read it).
   */
  showJoinNotice(message, kind = 'error') {
    this.clearJoinNotice();
    const notice = document.createElement('div');
    notice.className = kind === 'info' ? 'form-success invite-notice' : 'form-error invite-notice';
    notice.textContent = message;
    this.joinButton.parentNode.appendChild(notice);
    this.joinNotice = notice;
  }

  clearJoinNotice() {
    if (this.joinNotice) {
      this.joinNotice.remove();
      this.joinNotice = null;
    }
    // showError() removes .form-error nodes behind our back - sweep the panel
    // too so a stale notice can never outlive the code it described.
    const stale = this.joinButton?.parentNode?.querySelector('.invite-notice');
    if (stale) stale.remove();
  }

  /**
   * Button on the setup screen after a page refresh: try to rejoin the last
   * room this browser joined. Same player ID + no live presence = real rejoin.
   */
  async handleRejoinLastGame() {
    const roomCode = getLastRoomCode();
    if (!roomCode) {
      this.refreshRejoinButton();
      return;
    }

    const btn = this.rejoinButton;
    const originalLabel = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Rejoining...';
    }

    try {
      const result = await joinRoom(roomCode, {
        playerName: getPlayerName(),
        token: getPreferredToken()
      });
      // Errors must land next to this (visible) rejoin button, not on the
      // multiplayer screen that is hidden behind the setup screen.
      this.handleJoinSuccess(result, { errorTarget: btn || this.rejoinButton });
    } catch (error) {
      console.error('Failed to rejoin room:', error);
      const message = error.message || 'Failed to rejoin game';
      if (/Room not found|Game has already started/i.test(message)) {
        clearLastRoomCode();
      }
      this.showError(btn || document.getElementById('setup-screen'), message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = originalLabel;
      }
      this.refreshRejoinButton();
    }
  }

  refreshRejoinButton() {
    if (!this.rejoinButton) return;
    const code = getLastRoomCode();
    this.rejoinButton.classList.toggle('hidden', !code);
    this.rejoinButton.textContent = '🔄 Rejoin last game';
    this.rejoinButton.title = code ? `Rejoin room ${code}` : '';
  }

  showError(nearElement, message) {
    // Remove existing error
    const existing = nearElement.parentNode.querySelector('.form-error');
    if (existing) existing.remove();
    
    const errorDiv = document.createElement('div');
    errorDiv.className = 'form-error';
    errorDiv.textContent = message;
    nearElement.parentNode.appendChild(errorDiv);
    
    // Remove after 5 seconds
    setTimeout(() => errorDiv.remove(), 5000);
  }

  goBack() {
    this.hide();
    document.getElementById('setup-screen').classList.add('active');
  }

  show() {
    this.container.classList.add('active');
    // Reset to create tab
    this.switchTab('create');
  }

  hide() {
    this.container.classList.remove('active');
  }
}

export default MultiplayerScreen;
