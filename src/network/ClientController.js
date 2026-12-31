// Client Controller - Non-host client game state synchronization
import { getPlayerId } from './SupabaseClient.js';
import { PLAYER_TYPES } from '../utils/Constants.js';
import EventBus from '../utils/EventBus.js';

/**
 * ClientController runs on non-host clients and handles:
 * - Receiving state updates from host
 * - Sending action requests to host
 * - Local state rendering (read-only)
 */
export class ClientController {
  constructor(roomId, realtimeSync) {
    this.roomId = roomId;
    this.realtimeSync = realtimeSync;
    this.playerId = getPlayerId();
    this.gameState = null;
    this.gameController = null;
    this.renderer = null;
    this.localPlayerIndex = null;
  }

  /**
   * Initialize the client controller
   * @param {GameController} gameController - Local game controller (for rendering)
   * @param {Object[]} roomPlayers - Room player records
   */
  initialize(gameController, roomPlayers) {
    this.gameController = gameController;
    this.gameState = gameController.gameState;
    
    // Find local player's index
    const localPlayer = roomPlayers.find(p => p.player_id === this.playerId);
    if (localPlayer) {
      this.localPlayerIndex = localPlayer.player_index;
    }
    
    // Set up state update listener
    this.realtimeSync.onStateUpdate = (payload) => {
      this._handleStateUpdate(payload);
    };
    
    this.realtimeSync.onGameStarted = (payload) => {
      this._handleGameStarted(payload);
    };
    
    console.log('ClientController initialized, local player index:', this.localPlayerIndex);
  }

  /**
   * Handle state update from host
   */
  _handleStateUpdate(payload) {
    const { state, timestamp } = payload;
    
    console.log('Client received state update');
    
    // Update local game state
    this.gameState.fromJSON(state);
    
    // Sync visuals (tokens, houses, HUD)
    if (this.gameController) {
      this.gameController.syncLoadedVisuals();
    }
    
    // Update action panel based on turn state
    this._updateUI();
  }

  /**
   * Handle game started event
   */
  _handleGameStarted(payload) {
    const { state, timestamp } = payload;
    
    console.log('Client received game start');
    
    // Load initial state
    this.gameState.fromJSON(state);
    
    // Sync visuals (tokens, houses, HUD)
    if (this.gameController) {
      this.gameController.syncLoadedVisuals();
    }
    
    // Trigger game start
    EventBus.emit('gameStarted', { isMultiplayer: true });
    
    // Update UI
    this._updateUI();
  }

  /**
   * Update UI elements based on current state
   */
  _updateUI() {
    const currentPlayer = this.gameState.currentPlayerIndex;
    const isMyTurn = currentPlayer === this.localPlayerIndex;
    
    // Update action panel buttons based on turn state
    if (this.gameController && this.gameController.hud) {
      const hud = this.gameController.hud;
      
      // Show appropriate action panel state
      if (isMyTurn) {
        hud.actionTitle.textContent = 'Your Turn';
      } else {
        const player = this.gameState.players[currentPlayer];
        hud.actionTitle.textContent = player ? `${player.name}'s Turn` : 'Waiting...';
      }
      
      // Enable/disable buttons based on turn ownership
      const rollBtn = document.getElementById('roll-btn');
      const endTurnBtn = document.getElementById('end-turn-btn');
      
      if (rollBtn) {
        rollBtn.disabled = !isMyTurn || this.gameState.turnPhase !== 'PRE_ROLL';
      }
      if (endTurnBtn) {
        endTurnBtn.disabled = !isMyTurn || this.gameState.turnPhase !== 'POST_ROLL';
      }
    }
  }

  /**
   * Send an action to the host
   * @param {string} actionType - Action type
   * @param {Object} data - Action data
   */
  sendAction(actionType, data = {}) {
    // Validate it's appropriate to send this action
    if (!this._canSendAction(actionType)) {
      console.warn('Cannot send action:', actionType);
      return;
    }
    
    this.realtimeSync.sendAction(actionType, data);
  }

  /**
   * Check if the client can send a particular action
   */
  _canSendAction(actionType) {
    // Turn-based actions require it to be our turn
    const turnActions = ['ROLL_DICE', 'END_TURN', 'BUY_PROPERTY', 'AUCTION',
                         'PAY_JAIL_FINE', 'USE_JAIL_CARD', 'ROLL_FOR_JAIL'];
    
    if (turnActions.includes(actionType)) {
      return this.localPlayerIndex === this.gameState.currentPlayerIndex;
    }
    
    // Auction bids can be sent by any player during auction
    if (actionType === 'BID' || actionType === 'PASS_AUCTION') {
      return this.gameState.auctionState !== null;
    }
    
    // Property management actions require owning the property
    if (['BUILD_HOUSE', 'SELL_HOUSE', 'MORTGAGE', 'UNMORTGAGE'].includes(actionType)) {
      // Will be validated by host, but basic check here
      return true;
    }
    
    // Trade actions
    if (actionType.startsWith('TRADE_')) {
      return true;
    }
    
    return false;
  }

  /**
   * Convenience methods that map to sendAction
   */
  rollDice() {
    this.sendAction('ROLL_DICE');
  }

  endTurn() {
    this.sendAction('END_TURN');
  }

  buyProperty() {
    this.sendAction('BUY_PROPERTY');
  }

  startAuction() {
    this.sendAction('AUCTION');
  }

  placeBid(amount) {
    this.sendAction('BID', { amount });
  }

  passAuction() {
    this.sendAction('PASS_AUCTION');
  }

  payJailFine() {
    this.sendAction('PAY_JAIL_FINE');
  }

  useJailCard() {
    this.sendAction('USE_JAIL_CARD');
  }

  rollForJail() {
    this.sendAction('ROLL_FOR_JAIL');
  }

  buildHouse(position) {
    this.sendAction('BUILD_HOUSE', { position });
  }

  sellHouse(position) {
    this.sendAction('SELL_HOUSE', { position });
  }

  mortgage(position) {
    this.sendAction('MORTGAGE', { position });
  }

  unmortgage(position) {
    this.sendAction('UNMORTGAGE', { position });
  }

  proposeTrade(trade) {
    this.sendAction('TRADE_PROPOSE', { trade });
  }

  acceptTrade() {
    this.sendAction('TRADE_ACCEPT');
  }

  rejectTrade() {
    this.sendAction('TRADE_REJECT');
  }

  declareBankruptcy() {
    this.sendAction('DECLARE_BANKRUPTCY');
  }

  /**
   * Check if it's local player's turn
   */
  isLocalPlayerTurn() {
    return this.localPlayerIndex === this.gameState?.currentPlayerIndex;
  }

  /**
   * Get local player's index
   */
  getLocalPlayerIndex() {
    return this.localPlayerIndex;
  }

  /**
   * Check if local player is in the game
   */
  isLocalPlayerActive() {
    if (this.localPlayerIndex === null) return false;
    const player = this.gameState?.players[this.localPlayerIndex];
    return player && !player.bankrupt;
  }

  /**
   * Cleanup
   */
  destroy() {
    this.realtimeSync.onStateUpdate = null;
    this.realtimeSync.onGameStarted = null;
  }
}

export default ClientController;
