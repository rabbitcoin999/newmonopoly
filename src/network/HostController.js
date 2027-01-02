// Host Controller - Authoritative game state management for multiplayer host
import { getPlayerId } from './SupabaseClient.js';
import { saveGameState } from './RoomManager.js';
import { PLAYER_TYPES, CONNECTION_STATUS, TURN_PHASES, GAME_PHASES } from '../utils/Constants.js';
import { BOARD_SPACES } from '../core/Board.js';
import { tradeOfferFromPayload } from '../core/Trade.js';
import { AIPlayer } from '../ai/AIPlayer.js';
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
    this.tradeTimeout = null; // 60s pending-trade expiry
    this._eventUnsubs = []; // event bus subscriptions removed on destroy
  }

  // How often the host may write a snapshot to the database
  static SAVE_THROTTLE_MS = 5000;

  // How long a pending trade may sit unanswered before the host cancels it
  static TRADE_TIMEOUT_MS = 60000;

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

    // A snapshot restored from the database may still hold a pending trade
    // (host crash recovery) - re-arm its expiry timer.
    if (this.gameState.pendingTrade) {
      this._armTradeTimeout(this.gameState.pendingTrade.id);
    }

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

    // A pending trade dies with either side: responder disconnects (no AI
    // takeover grace period for trades - nobody could accept it) or either
    // participant going bankrupt.
    this._eventUnsubs.push(EventBus.on('multiplayer:playerDisconnected', ({ playerId }) => {
      this._cancelTradeForParticipant(playerId);
    }));
    this._eventUnsubs.push(EventBus.on('player:bankrupt', ({ player }) => {
      this._cancelTradeForParticipant(player?.id);
    }));
  }

  /**
   * Cancel the pending trade when the given network player id / seat index is
   * one of its two participants.
   * @param {number|string} participantId seat index or network player id
   */
  _cancelTradeForParticipant(participantId) {
    const trade = this.gameState?.pendingTrade;
    if (!trade || participantId == null) return;
    const seat = this.playerIdToIndex.get(participantId) ?? participantId;
    if (seat === trade.fromPlayer || seat === trade.toPlayer) {
      this._resolvePendingTrade('cancelled');
    }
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
               !player.inJail && !gs.awaitingDebt && !gc.isAnimating &&
               !gs.pendingTrade; // their own trade must be answered first

      case 'END_TURN':
        return isTurn && gs.turnPhase === TURN_PHASES.POST_ROLL &&
               !gs.awaitingDebt && !gs.pendingTrade;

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

      case 'TRADE_PROPOSE': {
        // Only the current player may propose, and only when nothing else is
        // asking them for a decision
        if (!isTurn) return false;
        if (gs.auction?.isActive) return false;
        if (gs.awaitingDebt) return false;
        if (gs.pendingTrade) return false; // one trade at a time
        // An unanswered buy prompt owns the ACTION phase
        if (gs.turnPhase === TURN_PHASES.ACTION) {
          const landed = gs.propertyManager.getProperty(player.position);
          const space = BOARD_SPACES[player.position];
          if (landed && landed.owner == null && space?.price) return false;
        }
        // The responder comes from the payload, but must be a real, active,
        // different seat
        const toIndex = Number(data.toPlayerIndex);
        if (!Number.isInteger(toIndex) || toIndex === playerIndex) return false;
        const responder = gs.players[toIndex];
        if (!responder || responder.isBankrupt) return false;
        // Offer contents (amounts, duplicates, ownership, buildings, funds)
        // are validated in _executeAction with the same TradeOffer rules the
        // single-player game uses.
        return true;
      }

      // Accept/reject: only the responder, and only for the current trade id
      case 'TRADE_ACCEPT':
      case 'TRADE_REJECT':
        return !!gs.pendingTrade &&
               data.id === gs.pendingTrade.id &&
               playerIndex === gs.pendingTrade.toPlayer;

      // Cancel: only the proposer, and only for the current trade id
      case 'TRADE_CANCEL':
        return !!gs.pendingTrade &&
               data.id === gs.pendingTrade.id &&
               playerIndex === gs.pendingTrade.fromPlayer;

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
        
      case 'TRADE_PROPOSE': {
        // The proposer's seat came from the sender's player ID (playerIndex),
        // never from the payload. Re-validate the offer contents here, where
        // the same TradeOffer rules as single-player apply.
        const responder = this.gameState.players[Number(data.toPlayerIndex)];
        const offer = tradeOfferFromPayload(player, responder, data);
        const validation = offer.isValid(this.gameState.propertyManager);
        if (!validation.valid) {
          console.warn('Host rejected trade offer:', validation.reason);
          return;
        }
        this._createPendingTrade(playerIndex, Number(data.toPlayerIndex), offer);
        break;
      }

      case 'TRADE_ACCEPT': {
        // Re-validate before executing: ownership, funds or buildings may
        // have changed since the offer was made
        const trade = this.gameState.pendingTrade;
        const from = this.gameState.players[trade.fromPlayer];
        const to = this.gameState.players[trade.toPlayer];
        const offer = tradeOfferFromPayload(from, to, {
          offering: trade.offering,
          requesting: trade.requesting
        });
        const validation = offer.isValid(this.gameState.propertyManager);
        if (!validation.valid) {
          console.warn('Host: trade no longer valid on accept:', validation.reason);
          this._resolvePendingTrade('rejected', validation.reason);
          return;
        }
        this._executePendingTrade(offer);
        break;
      }

      case 'TRADE_REJECT':
        this._resolvePendingTrade('rejected');
        break;

      case 'TRADE_CANCEL':
        this._resolvePendingTrade('cancelled');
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

  // === PENDING TRADE (host-authoritative) ===

  _generateTradeId() {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch (error) {
      // non-secure context - fall through to the manual id
    }
    return `trade-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  /**
   * Put a validated offer on the table as the single pendingTrade.
   * @param {number} fromIndex proposer seat (from the sender's player ID)
   * @param {number} toIndex responder seat
   * @param {TradeOffer} offer validated offer
   */
  _createPendingTrade(fromIndex, toIndex, offer) {
    const gs = this.gameState;
    const trade = {
      id: this._generateTradeId(),
      fromPlayer: fromIndex,
      toPlayer: toIndex,
      offering: {
        properties: [...offer.offering.properties],
        money: offer.offering.money,
        jailCards: offer.offering.jailCards
      },
      requesting: {
        properties: [...offer.requesting.properties],
        money: offer.requesting.money,
        jailCards: offer.requesting.jailCards
      },
      createdAt: Date.now(),
      status: 'pending'
    };
    gs.pendingTrade = trade;

    // Display-only notice for every screen (the actionable UI rebuilds from
    // the snapshot's pendingTrade)
    gs.recordSnapshotEvent('trade:proposed', {
      id: trade.id, from: fromIndex, to: toIndex
    });
    EventBus.emit('trade:proposed', {
      fromName: gs.players[fromIndex].name,
      toName: gs.players[toIndex].name
    });

    this._armTradeTimeout(trade.id);
    this.gameController.syncTradeModalFromState();

    // The host answers for an AI responder (lobby AI or a taken-over seat)
    this._maybeAnswerForAI();

    this._broadcastStateUpdate();
  }

  /**
   * Swap the pending trade's assets over. Only called after a fresh
   * validation, with the pendingTrade already cleared.
   * @param {TradeOffer} offer
   */
  _executePendingTrade(offer) {
    const gs = this.gameState;
    const trade = gs.pendingTrade;
    if (!trade) return;
    gs.pendingTrade = null;
    this._clearTradeTimeout();

    this.gameController.tradeManager?.executeTradeOffer(offer);

    gs.recordSnapshotEvent('trade:resolved', {
      id: trade.id, from: trade.fromPlayer, to: trade.toPlayer, result: 'accepted'
    });
    EventBus.emit('trade:resolved', {
      fromName: gs.players[trade.fromPlayer].name,
      toName: gs.players[trade.toPlayer].name,
      result: 'accepted'
    });

    this.gameController.syncTradeModalFromState();
  }

  /**
   * Take a pending trade off the table without executing it.
   * @param {'rejected'|'cancelled'|'expired'} result
   * @param {string} [reason] why the trade fell through (shown to the host)
   */
  _resolvePendingTrade(result, reason) {
    const gs = this.gameState;
    const trade = gs.pendingTrade;
    if (!trade) return;
    gs.pendingTrade = null;
    this._clearTradeTimeout();

    if (reason) console.warn('Trade resolved:', result, '-', reason);

    gs.recordSnapshotEvent('trade:resolved', {
      id: trade.id, from: trade.fromPlayer, to: trade.toPlayer, result
    });
    EventBus.emit('trade:resolved', {
      fromName: gs.players[trade.fromPlayer].name,
      toName: gs.players[trade.toPlayer].name,
      result
    });

    this.gameController.syncTradeModalFromState();
    this._broadcastStateUpdate();
  }

  /** Start (or restart) the 60s expiry timer for the current pending trade. */
  _armTradeTimeout(id) {
    this._clearTradeTimeout();
    this.tradeTimeout = setTimeout(() => {
      const trade = this.gameState?.pendingTrade;
      if (!trade || trade.id !== id) return;
      this._resolvePendingTrade('expired');
    }, HostController.TRADE_TIMEOUT_MS);
  }

  _clearTradeTimeout() {
    if (this.tradeTimeout) {
      clearTimeout(this.tradeTimeout);
      this.tradeTimeout = null;
    }
  }

  /**
   * The host answers trade offers addressed to AI seats (lobby AI players and
   * seats an AI took over during a disconnect) with evaluateTrade.
   */
  _maybeAnswerForAI() {
    const gs = this.gameState;
    const trade = gs.pendingTrade;
    if (!trade) return;
    const responder = gs.players[trade.toPlayer];
    if (!responder?.isAI()) return; // a human answers on their own screen

    const proposer = gs.players[trade.fromPlayer];
    let ai = this.gameController.aiPlayers.get(responder.id);
    if (!ai) {
      ai = new AIPlayer(responder, gs);
      this.gameController.aiPlayers.set(responder.id, ai);
    }

    const decision = ai.evaluateTrade({
      from: proposer.id,
      to: responder.id,
      give: trade.requesting, // what the AI would give up
      want: trade.offering    // what the AI would receive
    });

    setTimeout(() => {
      // The trade may have been cancelled/expired/replaced while the AI
      // "thought", or the seat may have been handed back to its human
      if (gs.pendingTrade?.id !== trade.id) return;
      if (!responder.isAI()) return;
      this._executeAction(
        decision.accept ? 'TRADE_ACCEPT' : 'TRADE_REJECT',
        trade.toPlayer,
        { id: trade.id }
      );
    }, 1500);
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

    // The snapshot event log just changed - keep the host's game log in sync
    this.gameController?.refreshGameLog?.();
    // ...and the active random round event badge (state-derived, so it also
    // corrects itself after a reconnect)
    this.gameController?.syncRoundEventDisplay?.();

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
    this._clearTradeTimeout();
    this._eventUnsubs.forEach(unsub => unsub());
    this._eventUnsubs = [];
    if (this.realtimeSync) {
      this.realtimeSync.onStateRequest = null;
      this.realtimeSync.onPlayerAction = null;
      this.realtimeSync.onReconnect = null;
    }
  }
}

export default HostController;
