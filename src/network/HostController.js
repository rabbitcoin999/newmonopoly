// Host Controller - Authoritative game state management for multiplayer host
import { getPlayerId } from './SupabaseClient.js';
import { saveGameState } from './RoomManager.js';
import { PLAYER_TYPES, CONNECTION_STATUS } from '../utils/Constants.js';
import EventBus from '../utils/EventBus.js';

/**
 * HostController runs on the host's browser and manages:
 * - Authoritative game state
 * - Validating and executing player actions
 * - Broadcasting state updates to clients
 * - Running AI for disconnected players
 */
export class HostController {
  constructor(roomId, realtimeSync, presenceManager) {
    this.roomId = roomId;
    this.realtimeSync = realtimeSync;
    this.presenceManager = presenceManager;
    this.playerId = getPlayerId();
    this.gameController = null;
    this.gameState = null;
    this.playerIdToIndex = new Map(); // Map network player IDs to game player indices
    this.aiPlayers = new Map(); // Map player indices to AI instances for takeover
    this.pendingActions = [];
    this.isProcessingAction = false;
  }

  /**
   * Initialize the host controller with game instances
   * @param {GameController} gameController - The game controller instance
   * @param {Object[]} roomPlayers - Room player records from database
   */
  initialize(gameController, roomPlayers) {
    this.gameController = gameController;
    this.gameState = gameController.gameState;
    
    // Build player ID mapping
    roomPlayers.forEach(player => {
      this.playerIdToIndex.set(player.player_id, player.player_index);
    });
    
    // Set up action listener
    this.realtimeSync.onPlayerAction = (action) => {
      this._handlePlayerAction(action);
    };
    
    // Set up AI takeover listener
    this.presenceManager.onAITakeover = (playerId, playerInfo) => {
      this._setupAITakeover(playerId, playerInfo);
    };
    
    this.presenceManager.onPlayerReconnected = (playerId) => {
      this._removeAITakeover(playerId);
    };
    
    // Listen to game events to broadcast state
    this._setupGameEventListeners();
    
    console.log('HostController initialized');
  }

  /**
   * Set up listeners for game events that should trigger state broadcasts
   */
  _setupGameEventListeners() {
    // Key game events that change state (using colon notation like the game uses)
    const broadcastEvents = [
      'turn:started',
      'turn:ended',
      'dice:rolled',
      'player:moved',
      'player:landed',
      'player:sentToJail',
      'player:leftJail',
      'player:passedGo',
      'player:moneyChanged',
      'player:bankrupt',
      'property:purchased',
      'property:unowned',
      'auction:started',
      'auction:bid',
      'auction:pass',
      'auction:ended',
      'house:purchased',
      'house:sold',
      'property:mortgaged',
      'property:unmortgaged',
      'card:drawn',
      'game:over'
    ];
    
    broadcastEvents.forEach(event => {
      EventBus.on(event, () => {
        this._broadcastStateUpdate();
      });
    });
  }

  /**
   * Handle incoming player action from network
   */
  async _handlePlayerAction(action) {
    const { type, playerId, data, timestamp } = action;
    
    console.log('Host received action:', type, 'from:', playerId);
    
    // Queue action if currently processing
    if (this.isProcessingAction) {
      this.pendingActions.push(action);
      return;
    }
    
    this.isProcessingAction = true;
    
    try {
      // Validate the action
      const playerIndex = this.playerIdToIndex.get(playerId);
      if (playerIndex === undefined) {
        console.warn('Unknown player ID:', playerId);
        return;
      }
      
      // Check if it's this player's turn (for turn-based actions)
      const currentPlayerIndex = this.gameState.currentPlayerIndex;
      const isTurnAction = ['ROLL_DICE', 'END_TURN', 'BUY_PROPERTY', 'AUCTION', 
                           'PAY_JAIL_FINE', 'USE_JAIL_CARD', 'ROLL_FOR_JAIL'].includes(type);
      
      if (isTurnAction && playerIndex !== currentPlayerIndex) {
        console.warn('Not player\'s turn:', playerIndex, 'current:', currentPlayerIndex);
        return;
      }
      
      // Execute the action
      await this._executeAction(type, playerIndex, data);
      
    } finally {
      this.isProcessingAction = false;
      
      // Process any queued actions
      if (this.pendingActions.length > 0) {
        const nextAction = this.pendingActions.shift();
        this._handlePlayerAction(nextAction);
      }
    }
  }

  /**
   * Execute a validated game action
   */
  async _executeAction(type, playerIndex, data) {
    const player = this.gameState.players[playerIndex];
    if (!player) return;
    
    switch (type) {
      case 'ROLL_DICE':
        this.gameController.handleRollDice();
        break;
        
      case 'END_TURN':
        this.gameController.handleEndTurn();
        break;
        
      case 'BUY_PROPERTY':
        this.gameController.handleBuyProperty(player.position);
        break;
        
      case 'AUCTION':
        this.gameController.handleAuction(player.position);
        break;
        
      case 'BID':
        if (data.amount !== undefined) {
          this.gameController.handleAuctionBid(playerIndex, data.amount);
        }
        break;
        
      case 'PASS_AUCTION':
        this.gameController.handleAuctionPass(playerIndex);
        break;
        
      case 'PAY_JAIL_FINE':
        this.gameController.handleJailDecision({ action: 'pay' });
        break;
        
      case 'USE_JAIL_CARD':
        this.gameController.handleJailDecision({ action: 'use_card' });
        break;
        
      case 'ROLL_FOR_JAIL':
        this.gameController.handleJailDecision({ action: 'roll' });
        break;
        
      case 'BUILD_HOUSE':
        if (data.position !== undefined) {
          this.gameController.handleBuildHouse(data.position);
        }
        break;
        
      case 'SELL_HOUSE':
        if (data.position !== undefined) {
          this.gameController.handleSellHouse(data.position);
        }
        break;
        
      case 'MORTGAGE':
        if (data.position !== undefined) {
          this.gameController.handleMortgage(data.position);
        }
        break;
        
      case 'UNMORTGAGE':
        if (data.position !== undefined) {
          this.gameController.handleUnmortgage(data.position);
        }
        break;
        
      case 'TRADE_PROPOSE':
        // Handle trade proposals - data.trade contains { fromPlayer, toPlayer, ... }
        if (data.trade && data.trade.fromPlayer !== undefined && data.trade.toPlayer !== undefined) {
          this.gameController.startTrade(data.trade.fromPlayer, data.trade.toPlayer);
        }
        break;
        
      case 'TRADE_ACCEPT':
        if (this.gameController.tradeManager) {
          this.gameController.tradeManager.acceptTrade();
        }
        break;
        
      case 'TRADE_REJECT':
        if (this.gameController.tradeManager) {
          this.gameController.tradeManager.rejectTrade();
        }
        break;
        
      case 'DECLARE_BANKRUPTCY':
        // Bankruptcy is handled automatically by game state when player can't pay
        // This is a voluntary surrender action
        if (this.gameState && playerIndex !== undefined) {
          const player = this.gameState.players[playerIndex];
          if (player && !player.isBankrupt) {
            this.gameState.handleBankruptcy(player, null);
          }
        }
        break;
        
      default:
        console.warn('Unknown action type:', type);
    }
  }

  /**
   * Broadcast current game state to all clients
   */
  _broadcastStateUpdate() {
    if (!this.gameState) return;
    
    const serializedState = this.gameState.toJSON();
    
    // Broadcast to clients
    this.realtimeSync.broadcastState(serializedState);
    
    // Also save to database periodically (every turn end)
    // This provides crash recovery
    saveGameState(this.roomId, serializedState).catch(err => {
      console.warn('Failed to save game state:', err);
    });
  }

  /**
   * Set up AI to play for a disconnected player
   */
  _setupAITakeover(playerId, playerInfo) {
    const playerIndex = this.playerIdToIndex.get(playerId);
    if (playerIndex === undefined) return;
    
    console.log(`Setting up AI takeover for player ${playerIndex}`);
    
    // Import and create AI player dynamically
    import('../ai/AIPlayer.js').then(({ AIPlayer }) => {
      const player = this.gameState.players[playerIndex];
      const ai = new AIPlayer(player, this.gameState);
      this.aiPlayers.set(playerIndex, ai);
      
      // If it's this player's turn, have AI play
      if (this.gameState.currentPlayerIndex === playerIndex) {
        this._runAITurn(playerIndex);
      }
    });
  }

  /**
   * Remove AI takeover when player reconnects
   */
  _removeAITakeover(playerId) {
    const playerIndex = this.playerIdToIndex.get(playerId);
    if (playerIndex === undefined) return;
    
    console.log(`Removing AI takeover for player ${playerIndex}`);
    this.aiPlayers.delete(playerIndex);
  }

  /**
   * Run AI turn for a taken-over player
   * Uses the same AI decision flow as regular AI turns
   */
  async _runAITurn(playerIndex) {
    const ai = this.aiPlayers.get(playerIndex);
    if (!ai) return;
    
    // The AI decisions are made via event-driven flow
    // The GameController's AIController handles turn execution
    // We just need to signal that the AI should take over for this turn
    // The existing event-driven AI system will handle it
    console.log(`AI takeover running turn for player ${playerIndex}`);
    
    // The turn will progress via normal game events
    // AI decisions are made when the UI would normally prompt for action
  }

  /**
   * Handle local (host) player actions
   */
  executeLocalAction(type, data = {}) {
    const playerIndex = this.playerIdToIndex.get(this.playerId);
    if (playerIndex !== undefined) {
      this._executeAction(type, playerIndex, data);
    }
  }

  /**
   * Check if it's the local player's turn
   */
  isLocalPlayerTurn() {
    const playerIndex = this.playerIdToIndex.get(this.playerId);
    return playerIndex === this.gameState?.currentPlayerIndex;
  }

  /**
   * Get local player's index
   */
  getLocalPlayerIndex() {
    return this.playerIdToIndex.get(this.playerId);
  }

  /**
   * Start the game - broadcasts initial state to clients
   * Note: The game is already initialized by GameController.startMultiplayerGame
   */
  startGame() {
    if (!this.gameController || !this.gameState) return;
    
    // Broadcast initial state to clients
    const initialState = this.gameState.toJSON();
    this.realtimeSync.broadcastGameStarted(initialState);
  }

  /**
   * Cleanup
   */
  destroy() {
    this.aiPlayers.clear();
    this.pendingActions = [];
  }
}

export default HostController;
