// Host Controller - Authoritative game state management for multiplayer host
import { getPlayerId } from './SupabaseClient.js';
import { saveGameState } from './RoomManager.js';
import { PLAYER_TYPES, CONNECTION_STATUS, TURN_PHASES, GAME_PHASES } from '../utils/Constants.js';
import { BOARD_SPACES } from '../core/Board.js';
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
    this.roomPlayers = []; // Active roster (normalized player_index) sent into the game
    this.playerIdToIndex = new Map(); // Map network player IDs to game player indices
    this.aiPlayers = new Map(); // Map player indices to AI instances for takeover
    this.pendingActions = [];
    this.isProcessingAction = false;
    this.saveTimer = null; // throttles the crash-recovery database writes
  }

  // How often the host may write a snapshot to the database
  static SAVE_THROTTLE_MS = 5000;

  /**
   * Initialize the host controller with game instances
   * @param {GameController} gameController - The game controller instance
   * @param {Object[]} roomPlayers - Room player records from database
   */
  initialize(gameController, roomPlayers) {
    this.gameController = gameController;
    this.gameState = gameController.gameState;
    this.roomPlayers = (roomPlayers || []).map(player => ({ ...player }));
    
    // Build player ID mapping
    roomPlayers.forEach(player => {
      this.playerIdToIndex.set(player.player_id, player.player_index);
    });
    
    // Set up action listener
    this.realtimeSync.onPlayerAction = (action) => {
      this._handlePlayerAction(action);
    };

    // A rejoining client asks for the current authoritative snapshot
    this.realtimeSync.onStateRequest = (payload) => {
      this._handleStateRequest(payload);
    };

    // Missed messages are not replayed: when the host's own channel comes
    // back it re-broadcasts the current state so clients that lost updates
    // while the host was offline catch up. Replaces the waiting room's
    // lobby-recovery handler on the same channel.
    this.realtimeSync.onReconnect = () => {
      this._broadcastStateUpdate();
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
    // Events that change the snapshot or open a dialog a client has to mirror.
    // Names must match what GameState/Auction actually emit.
    const broadcastEvents = [
      'turn:started', 'turn:ended', 'turn:extraRoll',
      'dice:rolled', 'player:moved', 'player:landed',
      'player:sentToJail', 'player:leftJail', 'player:stayInJail', 'player:threeDoubles',
      'player:passedGo', 'player:moneyChanged', 'player:bankrupt',
      'player:debt', 'debt:resolved',
      'property:unowned', 'property:bought', 'property:declined',
      'property:mortgaged', 'property:unmortgaged', 'house:built', 'house:sold',
      'auction:started', 'auction:turn', 'auction:bid', 'auction:pass', 'auction:ended',
      'rent:paid', 'tax:paid', 'card:drawn',
      'trade:created', 'trade:submitted', 'trade:accepted', 'trade:rejected',
      'trade:executed', 'trade:cancelled',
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
      // Identify the sender and check the action is legal right now
      const playerIndex = this.playerIdToIndex.get(playerId);
      if (playerIndex === undefined) {
        console.warn('Unknown player ID:', playerId);
        return;
      }
      
      // Execute the action (validates again inside)
      await this._executeAction(type, playerIndex, data ?? {});
      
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
   * Check whether a network action is legal right now for the seat that sent
   * it. The host is the referee: clients only do a cheap local check, so every
   * rule that matters (whose turn, can they afford it, is it their debt or
   * their bid) is enforced here.
   */
  _validateAction(type, playerIndex, data = {}) {
    const gs = this.gameState;
    const gc = this.gameController;
    if (!gs || !gc) return false;

    const player = gs.players[playerIndex];
    if (!player || player.isBankrupt) return false;

    const isTurn = playerIndex === gs.currentPlayerIndex;
    const debt = gs.pendingDebt;
    const isDebtor = !!debt && debt.player.id === playerIndex;
    const auction = gs.auction;
    const isAuctionBidder = auction?.isActive === true &&
      auction.getNextBidder()?.id === playerIndex;
    const position = data.position;

    switch (type) {
      case 'ROLL_DICE':
        return isTurn && gs.turnPhase === TURN_PHASES.PRE_ROLL &&
               !player.inJail && !gs.awaitingDebt && !gc.isAnimating;

      case 'END_TURN':
        return isTurn && gs.turnPhase === TURN_PHASES.POST_ROLL &&
               !gs.awaitingDebt;

      case 'BUY_PROPERTY':
      case 'AUCTION': {
        if (!isTurn || gs.turnPhase !== TURN_PHASES.ACTION) return false;
        const prop = gs.propertyManager.getProperty(player.position);
        const space = BOARD_SPACES[player.position];
        return !!prop && prop.owner == null && !!space?.price;
      }

      case 'BID': {
        const amount = Number(data.amount);
        return isAuctionBidder && Number.isInteger(amount) &&
               amount > auction.currentBid && player.canAfford(amount);
      }

      case 'PASS_AUCTION':
        return isAuctionBidder;

      case 'PAY_JAIL_FINE':
      case 'USE_JAIL_CARD':
      case 'ROLL_FOR_JAIL':
        return isTurn && player.inJail && gs.turnPhase === TURN_PHASES.PRE_ROLL &&
               !gs.awaitingDebt;

      // Debt modal choices: only the player who owes the front debt may answer
      case 'PAY_DEBT':
        return isDebtor && player.canAfford(debt.amount);

      case 'AUTO_SELL_ASSETS':
        return isDebtor;

      case 'MORTGAGE_FOR_DEBT':
      case 'SELL_HOUSE_FOR_DEBT':
        return isDebtor && Number.isInteger(position) &&
               gs.propertyManager.getProperty(position)?.owner === playerIndex;

      case 'DECLARE_BANKRUPTCY':
        return true; // an active player may always surrender

      // Property management only on your own turn (the GameState helpers act
      // on the current player, who is the sender because of this check)
      case 'BUILD_HOUSE':
      case 'SELL_HOUSE':
      case 'MORTGAGE':
      case 'UNMORTGAGE':
        return isTurn && !gs.awaitingDebt && Number.isInteger(position);

      case 'TRADE_PROPOSE':
      case 'TRADE_ACCEPT':
      case 'TRADE_REJECT':
        return true;

      default:
        return false;
    }
  }

  /**
   * Execute a validated game action
   */
  async _executeAction(type, playerIndex, data = {}) {
    const player = this.gameState?.players[playerIndex];
    if (!player) return;
    if (!this._validateAction(type, playerIndex, data)) {
      console.warn('Host rejected invalid action:', type, 'from seat', playerIndex);
      return;
    }
    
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
        this.gameController.handleAuctionBid(playerIndex, Number(data.amount));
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

      case 'PAY_DEBT':
        this.gameController.handlePayDebt();
        break;

      case 'AUTO_SELL_ASSETS':
        this.gameController.handleAutoSellDebt();
        break;

      case 'MORTGAGE_FOR_DEBT':
        this.gameController.handleMortgageForDebt(data.position);
        break;

      case 'SELL_HOUSE_FOR_DEBT':
        this.gameController.handleSellHouseForDebt(data.position);
        break;
        
      case 'BUILD_HOUSE':
        this.gameController.handleBuildHouse(data.position);
        break;
        
      case 'SELL_HOUSE':
        this.gameController.handleSellHouse(data.position);
        break;
        
      case 'MORTGAGE':
        this.gameController.handleMortgage(data.position);
        break;
        
      case 'UNMORTGAGE':
        this.gameController.handleUnmortgage(data.position);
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
        
      case 'DECLARE_BANKRUPTCY': {
        const gs = this.gameState;
        const debt = gs.pendingDebt;
        if (debt && debt.player.id === playerIndex) {
          // Surrender from the debt modal: settles the debt queue properly
          this.gameController.handleDebtBankruptcy();
        } else {
          // Voluntary surrender: hand everything to the bank and move on if
          // it was this player's turn
          gs.declareBankruptcy(player, null);
          if (gs.currentPlayerIndex === playerIndex && gs.phase === GAME_PHASES.PLAYING) {
            gs.turnPhase = TURN_PHASES.POST_ROLL;
            this.gameController.handleEndTurn();
          }
        }
        break;
      }
        
      default:
        console.warn('Unknown action type:', type);
    }
  }

  /**
   * Broadcast current game state to all clients and keep a copy in the
   * database for crash recovery. Realtime is what clients actually play from,
   * so it goes out immediately; the database write is throttled because a
   * single turn produces many of these events.
   */
  _broadcastStateUpdate() {
    if (!this.gameState) return;
    
    const serializedState = this.gameState.toJSON();
    this.realtimeSync.broadcastState(serializedState);
    
    if (this.saveTimer) return; // a newer snapshot will be saved shortly
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (!this.gameState) return;
      saveGameState(this.roomId, this.gameState.toJSON()).catch(err => {
        console.warn('Failed to save game state:', err);
      });
    }, HostController.SAVE_THROTTLE_MS);
  }

  /**
   * AI takes over a disconnected player's seat after the grace period.
   * The GameController turns the seat into an AI player and resumes its turn.
   */
  _setupAITakeover(playerId, playerInfo) {
    const playerIndex = this.playerIdToIndex.get(playerId);
    if (playerIndex === undefined) return;
    if (!this.gameState) return;

    console.log(`AI takeover for player ${playerIndex}`);
    this.gameController.takeOverSeat(playerIndex);
  }

  /**
   * Give the seat back to its human when they reconnect
   */
  _removeAITakeover(playerId) {
    const playerIndex = this.playerIdToIndex.get(playerId);
    if (playerIndex === undefined) return;
    if (!this.gameState) return;

    // restoreSeat is a no-op unless the AI actually took this seat over
    console.log(`Removing AI takeover for player ${playerIndex}`);
    this.gameController.restoreSeat(playerIndex);
  }

  /**
   * Reply to a rejoin snapshot request with the live state. Also make sure a
   * seat that an AI took over is handed back before the snapshot goes out so
   * the returning player immediately gets their pending prompt.
   * @param {{playerId?: string}} payload
   */
  _handleStateRequest(payload = {}) {
    if (!this.gameState) return;
    if (payload.playerId) {
      this._removeAITakeover(payload.playerId);
    }
    this._broadcastStateUpdate();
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
    
    // Broadcast initial state to clients together with the active roster so
    // clients seat themselves with the same normalized player_index values.
    const initialState = this.gameState.toJSON();
    this.realtimeSync.broadcastGameStarted(initialState, this.roomPlayers);
  }

  /**
   * Cleanup
   */
  destroy() {
    this.aiPlayers.clear();
    this.pendingActions = [];
    if (this.realtimeSync) {
      this.realtimeSync.onStateRequest = null;
      this.realtimeSync.onPlayerAction = null;
      this.realtimeSync.onReconnect = null;
    }
  }
}

export default HostController;
