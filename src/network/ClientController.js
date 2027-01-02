// Client Controller - Non-host client game state synchronization
import { getPlayerId } from './SupabaseClient.js';
import EventBus from '../utils/EventBus.js';
import { TURN_PHASES, GAME_PHASES } from '../utils/Constants.js';
import { BOARD_SPACES } from '../core/Board.js';
import {
  getPendingDecisionForLocal,
  collectNewSnapshotEvents,
  resolveSnapshotEvent
} from './multiplayerState.js';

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
    // Which prompt this browser has already shown, so re-applying a snapshot
    // does not reopen a dialog the player has answered
    this.unownedPromptKey = null;
    this.auctionKey = null;
    // Highest snapshot event id (cards/rent/tax/bankruptcy) already displayed
    this.lastEventId = null;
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

    // A reconnected channel does not replay missed messages: ask the host
    // for a fresh snapshot so this browser catches up (e.g. the turn passed
    // to us while we were offline and the host is now waiting). Replaces the
    // waiting room's lobby-recovery handler on the same channel.
    this.realtimeSync.onReconnect = () => {
      // An answer sent while offline never reached the host, and the snapshot
      // that still shows the pending decision must reopen the prompt (Roll
      // Dice stays gated on it): clear the once-per-landing guards first.
      this.unownedPromptKey = null;
      this.auctionKey = null;
      this.realtimeSync.requestState();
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
    this._loadState(state);
  }

  /**
   * Handle game started event
   */
  _handleGameStarted(payload) {
    const { state, timestamp } = payload;
    
    console.log('Client received game start');
    
    // Load initial state
    this._loadState(state);
    
    // Trigger game start
    EventBus.emit('gameStarted', { isMultiplayer: true });
  }

  /**
   * Replace the local state with a snapshot from the host, then make this
   * browser's own seat human again and redraw the parts of the UI that depend
   * on who is on turn.
   * @param {Object} state serialised GameState from the host
   */
  _loadState(state) {
    this.gameState.fromJSON(state);

    // The snapshot describes the host's screen (only the host's own seat is
    // 'human'), so re-mark ours or this browser would render itself idle.
    this.gameState.applyLocalSeat(this.localPlayerIndex);

    // Records that are new in THIS snapshot drive the visual catch-up:
    // dice rolls and token walks, matching what the host's screen shows live.
    const { events, lastEventId } = collectNewSnapshotEvents(
      this.gameState.recentEvents, this.lastEventId
    );
    this.lastEventId = lastEventId;
    const movingPlayerIds = new Set(
      events
        .filter(record => record.event === 'player:moved')
        .map(record => record.data?.playerId)
        .filter(id => Number.isInteger(id))
    );

    // Sync visuals (tokens, houses, HUD). Tokens that are about to be
    // animated are skipped so they are not teleported before their walk.
    if (this.gameController) {
      this.gameController.syncLoadedVisuals(movingPlayerIds);
    }

    // Rebuild the action panel for whoever is on turn now
    this._updateUI();

    // Mirror the host's dice and movement animations, then replay the
    // cards / rent / tax / bankruptcy / board notifications this client
    // hasn't shown yet (display only; never mutates game state)
    this._replayAnimations(events);
    this._replaySnapshotEvents(events);

    // Re-open any dialog that is waiting for an answer from this player
    this._syncPendingPrompts();

    // Turn timer: resync the local countdown base to this snapshot, then
    // refresh the display right away. Between snapshots the client counts
    // down locally (monotonic clock) instead of waiting for the next
    // broadcast - a frozen countdown would never reach zero on screen.
    this.gameController.noteTurnTimerSnapshot?.(this.gameState.turnTimerSnapshot);
    this.gameController.syncTurnTimerDisplay?.();

    // Game log: rebuild from this snapshot's event log, so all players in an
    // online game see the same entries
    this.gameController.refreshGameLog?.();

    // Active random round event badge (state-derived from the snapshot)
    this.gameController.syncRoundEventDisplay?.();

    // The host shows the win screen from its own game:over event; a client
    // only learns about the end of the game from the snapshot's phase.
    // Fast Mode round-limit games record the winner on the snapshot (the
    // richest player, not simply the first non-bankrupt seat) - fall back to
    // the old guess only when no winner was recorded.
    if (this.gameState.phase === GAME_PHASES.GAME_OVER && this.gameController) {
      const winner = this.gameState.winner ||
        this.gameState.players.find(p => !p.isBankrupt) ||
        this.gameState.players[0];
      if (winner) this.gameController.showWinScreen(winner);
    }
  }

  /**
   * First snapshot after entering/rejoining a game: mark all existing snapshot
   * history as already seen (do not pop up old cards from before the client
   * connected), then refresh HUD and pending prompts.
   */
  syncInitialState() {
    const { lastEventId } = collectNewSnapshotEvents(this.gameState.recentEvents, null);
    this.lastEventId = lastEventId;
    this._updateUI();
    this._syncPendingPrompts();
  }

  /**
   * Show unseen snapshot notifications once. The event log is carried in full
   * in every snapshot, so later snapshots don't re-show an already-seen card
   * or message. `_loadState` passes the precomputed unseen events.
   */
  _replaySnapshotEvents(events) {
    for (const record of events) {
      const resolved = resolveSnapshotEvent(this.gameState, record);
      if (resolved) {
        EventBus.emit(resolved.event, resolved.data);
      }
    }
  }

  /**
   * Mirror the host's animations for records that are new in this snapshot:
   * the 3D dice roll and the token walk. The host fires these live from its
   * own game loop; a client rebuilds them from the snapshot event log so the
   * join side sees the same movement instead of a teleport. Purely visual -
   * the snapshot's state is already authoritative.
   */
  _replayAnimations(events) {
    if (!this.gameController) return;
    for (const record of events) {
      if (record.event === 'dice:rolled') {
        this._replayDiceRoll(record.data);
      } else if (record.event === 'player:moved') {
        this._replayTokenWalk(record.data);
      }
    }
  }

  // Roll the 3D dice like the host's screen does (fire and forget - the
  // callback settles the HUD display when the tumbling stops)
  _replayDiceRoll(data) {
    const diceRenderer = this.gameController?.diceRenderer;
    if (!diceRenderer || !data) return;
    const hud = this.gameController.hud;
    try {
      hud?.startDiceRollAnimation?.();
      diceRenderer.roll(data.die1, data.die2, () => {
        hud?.stopDiceRollAnimation?.();
        hud?.updateDiceDisplay?.(data.die1, data.die2);
      });
    } catch (error) {
      console.warn('Client dice replay failed:', error);
      hud?.stopDiceRollAnimation?.();
      hud?.updateDiceDisplay?.(data.die1, data.die2);
    }
  }

  // Walk the token through the same spaces the host's token walked
  _replayTokenWalk(data) {
    const tokenRenderer = this.gameController?.tokenRenderer;
    const player = this.gameState.players.find(p => p.id === data?.playerId);
    if (!tokenRenderer || !player) return;
    try {
      // Start from the space the walk began on (also corrects a walk that is
      // still in flight from a previous snapshot - doubles roll again)
      tokenRenderer.setTokenPosition(player.id, data.from);
      tokenRenderer.animateMove({
        player, from: data.from, to: data.to, spaces: data.spaces
      });
    } catch (error) {
      console.warn('Client move replay failed:', error);
      tokenRenderer.setTokenPosition?.(player.id, data.to);
    }
  }

  /**
   * Update UI elements based on current state
   */
  _updateUI() {
    const gc = this.gameController;
    const hud = gc?.hud;
    if (!hud) return;
    
    const player = this.gameState.getCurrentPlayer();
    hud.currentPlayer = player;
    // While a buy/auction/debt/jail decision for the local human is still
    // waiting, Roll Dice (and End Turn) must look disabled.
    const pendingDecision = getPendingDecisionForLocal(this.gameState, this.localPlayerIndex);
    // HUD.renderTurnPanel decides whose turn it is: local human gets working
    // buttons, an AI or a remote human gets a disabled "X's Turn" notice.
    hud.renderTurnPanel(player, this.gameState.turnPhase, { pendingDecision });

    // Property panel: only this browser's own seat, and only on its turn
    // (the host only accepts property management from the current player)
    const panel = gc.propertyPanel;
    const local = this.localPlayerIndex === null ? null : this.gameState.players[this.localPlayerIndex];
    const myTurn = !!local && this.gameState.currentPlayerIndex === this.localPlayerIndex && !local.isBankrupt;
    if (panel) {
      panel.currentPlayer = local;
      if (panel.openBtn) panel.openBtn.disabled = !myTurn;
      if (!myTurn) panel.hide?.();
      panel.update?.();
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
   * Check if the client can send a particular action. This is only a cheap
   * local guard against obvious nonsense - the host validates everything
   * again before executing it.
   */
  _canSendAction(actionType) {
    if (!this.gameState) return false;
    
    // Turn-based actions require it to be our turn
    const turnActions = ['ROLL_DICE', 'END_TURN', 'BUY_PROPERTY', 'AUCTION',
                         'PAY_JAIL_FINE', 'USE_JAIL_CARD', 'ROLL_FOR_JAIL'];

    if (turnActions.includes(actionType)) {
      // While this player's own trade offer waits for an answer they cannot
      // roll or end the turn (the host blocks both actions too)
      if ((actionType === 'ROLL_DICE' || actionType === 'END_TURN') &&
          this.gameState.pendingTrade) {
        return false;
      }
      return this.isLocalPlayerTurn();
    }
    
    // Auction: only the bidder whose turn it is may bid or pass
    if (actionType === 'BID' || actionType === 'PASS_AUCTION') {
      const auction = this.gameState.auction;
      return auction?.isActive === true &&
             auction.getNextBidder()?.id === this.localPlayerIndex;
    }

    // Debt modal choices: only the player who owes the front debt
    if (['PAY_DEBT', 'AUTO_SELL_ASSETS', 'MORTGAGE_FOR_DEBT', 'SELL_HOUSE_FOR_DEBT'].includes(actionType)) {
      const debt = this.gameState.pendingDebts?.[0];
      return !!debt && debt.player.id === this.localPlayerIndex;
    }
    
    // Surrendering is always allowed while you are still in the game
    if (actionType === 'DECLARE_BANKRUPTCY') {
      return this.isLocalPlayerActive();
    }
    
    // Property management: the host validates ownership, houses, even build, etc.
    if (['BUILD_HOUSE', 'SELL_HOUSE', 'MORTGAGE', 'UNMORTGAGE'].includes(actionType)) {
      return true;
    }
    
    // Trade actions: cheap local guards - the host re-validates everything
    if (actionType === 'TRADE_PROPOSE') {
      if (!this.isLocalPlayerTurn()) return false;
      if (this.gameState.pendingTrade) return false; // one trade at a time
      if (this.gameState.auction?.isActive) return false;
      if (this.gameState.awaitingDebt) return false;
      // An unanswered buy prompt owns the ACTION phase
      if (this.gameState.turnPhase === TURN_PHASES.ACTION) {
        const local = this.gameState.players[this.localPlayerIndex];
        if (local) {
          const property = this.gameState.propertyManager?.getProperty(local.position);
          const space = BOARD_SPACES[local.position];
          if (property && property.owner == null && space?.price) return false;
        }
      }
      return true;
    }
    if (actionType === 'TRADE_ACCEPT' || actionType === 'TRADE_REJECT') {
      return this.gameState.pendingTrade?.toPlayer === this.localPlayerIndex;
    }
    if (actionType === 'TRADE_CANCEL') {
      return this.gameState.pendingTrade?.fromPlayer === this.localPlayerIndex;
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

  /**
   * Send a trade offer to the host. `offer` is plain data
   * ({ toPlayerIndex, offering, requesting }) - never Player objects. The
   * host takes the proposer's seat from this browser's player ID.
   * @param {Object} offer
   */
  proposeTrade(offer) {
    this.sendAction('TRADE_PROPOSE', offer);
  }

  /**
   * Accept the pending trade; carries its id so a stale reply is ignored.
   * @param {string} id
   */
  acceptTrade(id) {
    this.sendAction('TRADE_ACCEPT', { id });
  }

  /**
   * Reject the pending trade; carries its id so a stale reply is ignored.
   * @param {string} id
   */
  rejectTrade(id) {
    this.sendAction('TRADE_REJECT', { id });
  }

  /**
   * Cancel the pending trade the local player proposed.
   * @param {string} id
   */
  cancelTrade(id) {
    this.sendAction('TRADE_CANCEL', { id });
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
    return !!player && !player.isBankrupt;
  }

  /**
   * Cleanup
   */
  /**
   * The host runs the game logic, so the events that normally open a dialog
   * ("buy this property?", "you owe $X", "your bid please") only fire in its
   * browser. On a client we have to notice from the incoming snapshot that a
   * decision is waiting for THIS player and open the same dialog locally.
   */
  _syncPendingPrompts() {
    const gs = this.gameState;
    const gc = this.gameController;
    if (!gs || !gc) return;
    
    const local = this.localPlayerIndex === null ? null : gs.players[this.localPlayerIndex];
    const current = gs.getCurrentPlayer();
    const myTurn = !!local && !!current && current.id === local.id && !local.isBankrupt;
    
    // --- jail: pay the fine, use the card or roll ---
    if (myTurn && local.inJail && gs.turnPhase === TURN_PHASES.PRE_ROLL) {
      gc.jailModal?.show(local);
    } else {
      gc.jailModal?.hide?.();
    }
    
    // --- property we landed on and are being offered ---
    // turnPhase ACTION means "the player who just landed still has to decide".
    let offered = false;
    if (myTurn && gs.turnPhase === TURN_PHASES.ACTION) {
      const property = gs.propertyManager.getProperty(local.position);
      const space = BOARD_SPACES[local.position];
      offered = !!property && property.owner == null && !!space?.price;
      
      // once per landing: re-offering on every state update would flash the card
      const key = `${gs.turnNumber}:${local.position}`;
      if (offered && local.isHuman() && this.unownedPromptKey !== key) {
        this.unownedPromptKey = key;
        EventBus.emit('property:unowned', { player: local, space, price: space.price });
      }
    }
    if (!offered && !gc.propertyPopup?.popup?.classList.contains('hidden')) {
      // decided elsewhere (the host bought it as a taken-over AI, for instance)
      gc.propertyPopup?.hide?.();
    }
    // Reset the once-per-landing guard as soon as the decision is over, so a
    // second landing on the same square later in the same turn can prompt again
    if (this.unownedPromptKey !== null && !offered) {
      this.unownedPromptKey = null;
    }
    
    // --- debt: raise the money or go bankrupt ---
    const debt = gs.pendingDebts[0] || null;
    if (debt && local && debt.player.id === local.id) {
      EventBus.emit('player:debt', {
        player: debt.player,
        amount: debt.amount,
        creditor: debt.creditor,
        reason: debt.reason
      });
    } else if (gc.debtModal?.isActive) {
      // somebody else settled it (an AI takeover pays automatically)
      gc.debtModal.hide();
    }
    
    this._syncAuctionPrompts();

    // Rebuild the trade modal from the snapshot's pendingTrade (responder
    // gets Accept/Reject, proposer gets waiting + Cancel, others get a short
    // notice via the snapshot event replay). Runs on every snapshot and after
    // a reconnect, so a lost propose or reply can never leave anyone stuck.
    this.gameController.syncTradeModalFromState?.();
  }
  
  /**
   * Mirror an auction the host is running: open the bid dialog, follow the
   * current bidder, and close the dialog when the auction ends.
   */
  _syncAuctionPrompts() {
    const auction = this.gameState?.auction;
    const gc = this.gameController;
    if (!gc || !auction) return;
    
    if (!auction.isActive) {
      if (this.auctionKey !== null) {
        this.auctionKey = null;
        // Closing quietly: the snapshot no longer says who won, and the board
        // and player list already show the result.
        gc.auctionModal?.hide?.();
      }
      return;
    }
    
    const bidder = auction.getNextBidder();
    if (!bidder) return;
    
    if (this.auctionKey === null) {
      EventBus.emit('auction:started', {
        position: auction.propertyPosition,
        participants: auction.participants.map(p => p.id)
      });
    }
    
    // Include seat kind so a stale AI-takeover snapshot (before the host has
    // handed the seat back) is refreshed once the local seat is human again.
    const seatKind = bidder.isHuman() ? 'human' : bidder.type;
    const key = `${auction.propertyPosition}:${bidder.id}:${auction.currentBid}:${seatKind}`;
    if (key !== this.auctionKey) {
      this.auctionKey = key;
      EventBus.emit('auction:turn', {
        player: bidder,
        currentBid: auction.currentBid,
        position: auction.propertyPosition
      });
    }
  }

  destroy() {
    this.realtimeSync.onStateUpdate = null;
    this.realtimeSync.onGameStarted = null;
    this.realtimeSync.onReconnect = null;
  }
}

export default ClientController;
