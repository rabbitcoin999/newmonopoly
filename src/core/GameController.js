// Main Game Controller - Orchestrates game flow

import { GameState } from './GameState.js';
import { BOARD_SPACES } from './Board.js';
import { TradeManager } from './Trade.js';
import { SaveManager } from './SaveManager.js';
import { SceneManager } from '../3d/SceneManager.js';
import { Room } from '../3d/Room.js';
import { BoardRenderer } from '../3d/BoardRenderer.js';
import { TokenRenderer } from '../3d/TokenRenderer.js';
import { DiceRenderer } from '../3d/DiceRenderer.js';
import { PropertyRenderer } from '../3d/PropertyRenderer.js';
import { SetupScreen } from '../ui/SetupScreen.js';
import { HUD } from '../ui/HUD.js';
import { PropertyPopup } from '../ui/PropertyPopup.js';
import { AuctionModal } from '../ui/AuctionModal.js';
import { CardPopup } from '../ui/CardPopup.js';
import { TradeModal } from '../ui/TradeModal.js';
import { PlayerSelectModal } from '../ui/PlayerSelectModal.js';
import { PropertyPanel } from '../ui/PropertyPanel.js';
import { JailModal } from '../ui/JailModal.js';
import { DebtModal } from '../ui/DebtModal.js';
import { GameLog } from '../ui/GameLog.js';
import { SaveModal } from '../ui/SaveModal.js';
import { SoundSettings } from '../ui/SoundSettings.js';
import { GraphicsSettings } from '../ui/GraphicsSettings.js';
import { CameraSettings } from '../ui/CameraSettings.js';
import { audioManager } from '../audio/AudioManager.js';
import { AIPlayer } from '../ai/AIPlayer.js';
import { TURN_PHASES, PLAYER_TYPES, GAME_PHASES, DISCONNECT_GRACE_PERIOD, GO_SALARY, FAST_MODE } from '../utils/Constants.js';
import {
  normalizeTurnTimerSeconds,
  evaluateTurnTimerTick,
  resolveTurnTimerAction,
  countDownTurnTimerSnapshot,
  closeTimerAnsweredDialogs,
  shouldArmTurnTimer
} from './turnTimer.js';
import { isValidReaction, canSendReaction } from '../utils/Reactions.js';
import { buildWinStatsHtml } from './playerStats.js';
import { roundEventAnnouncement } from './roundEvents.js';
import eventBus from '../utils/EventBus.js';
import { delay, formatMoney } from '../utils/Helpers.js';
import { HostWatcher } from '../network/HostWatcher.js';
import { showHostDisconnectedAndExit } from '../network/hostDisconnect.js';
import { clearLastRoomCode } from '../network/LastRoom.js';
import { shouldProcessCardAcknowledgment, getPendingDecisionForLocal } from '../network/multiplayerState.js';

export class GameController {
  constructor() {
    this.gameState = null;
    this.sceneManager = null;
    this.room = null;
    this.boardRenderer = null;
    this.tokenRenderer = null;
    this.diceRenderer = null;
    this.propertyRenderer = null;
    this.graphicsSettings = null;
    this.setupScreen = null;
    this.hud = null;
    this.propertyPopup = null;
    this.auctionModal = null;
    this.cardPopup = null;
    this.tradeModal = null;
    this.playerSelectModal = null;
    this.propertyPanel = null;
    this.jailModal = null;
    this.tradeManager = null;
    this.aiPlayers = new Map();
    this.saveManager = new SaveManager();
    this.saveModal = new SaveModal();
    
    this.isAnimating = false;

    // Popups held back while the dice/token animation plays (display only -
    // game state updates immediately)
    this.pendingPopups = [];
    this.popupFlushTimer = null;
    
    // Multiplayer properties
    this.isMultiplayer = false;
    this.isHost = false;
    this.realtimeSync = null;
    this.hostController = null;
    this.clientController = null;
    this.presenceManager = null;
    this.roomId = null;
    this.localPlayerIndex = null; // seat this browser controls (null = all seats)
    this.takenOverSeats = new Set(); // seats an AI took over after a disconnect
    this.pendingEndTurn = false;
    this.winScreenShown = false;

    // Turn timer (online games): the host enforces the countdown, every
    // screen renders it from the snapshots
    this.turnTimerDriver = null;      // host: 500ms pause/resume/fire loop
    this.turnTimerDisplayTimer = null; // everyone: 1s countdown refresh
    // Clients: last received timer snapshot + when it arrived (monotonic
    // performance.now()), so the countdown can tick locally between snapshots
    this.turnTimerReceived = null;
    // Quick reactions: monotonic timestamp of this browser's last send
    this.lastReactionSentAt = null;

    // Client-side watch for the host disappearing (no host migration)
    this.hostWatcher = null;
    this._hostPresenceUnsub = null;
    this.hostDisconnectHandled = false;
    
    this.init();
  }

  async init() {
    // Initialize UI
    this.setupScreen = new SetupScreen();
    this.createUI();
    
    // Listen for setup completion
    eventBus.on('setup:complete', (data) =>
      this.startGame(data.players, data.fastMode, data.randomEvents));

    // Random round events (Fast Mode): announce the event loudly and keep
    // the HUD badge in sync (display only - state lives in GameState)
    eventBus.on('roundEvent:started', (data) => {
      this.hud?.showMessage(roundEventAnnouncement(data?.type), 4000);
      this.syncRoundEventDisplay();
    });
    // The badge must disappear as soon as the event's round is over - re-sync
    // on every turn start (covers local games, which have no snapshot hooks)
    eventBus.on('turn:started', () => this.syncRoundEventDisplay());
    
    // Listen for UI actions
    eventBus.on('ui:buyProperty', (data) => this.handleBuyProperty(data.position));
    eventBus.on('ui:auctionProperty', (data) => this.handleAuction(data.position));
    // Note: ui:endTurn is NOT needed - button click is handled by HUD.bindActions()
    
    // Listen for auction actions
    eventBus.on('ui:auctionBid', (data) => this.handleAuctionBid(data.playerId, data.amount));
    eventBus.on('ui:auctionPass', (data) => this.handleAuctionPass(data.playerId));
    
    // Listen for card acknowledgement
    eventBus.on('card:acknowledged', () => this.onCardAcknowledged());
    
    // Listen for jail decisions (only when the local human is the one in jail;
    // AI jail decisions call handleJailDecision directly)
    eventBus.on('ui:jailDecision', (data) => {
      const player = this.gameState?.getCurrentPlayer();
      if (!player || !player.isHuman()) return;
      this.handleJailDecision(data);
    });
    
    // Resume the turn after a human settles a debt (the current player may
    // be an AI whose end-turn was blocked, or the debtor themselves)
    eventBus.on('debt:resolved', (data) => this.onDebtResolved(data));

    // The debtor's own choices inside the debt modal. They go through here (not
    // straight to GameState) so a multiplayer client sends them to the host.
    eventBus.on('ui:payDebt', () => this.handlePayDebt());
    eventBus.on('ui:autoSellDebt', () => this.handleAutoSellDebt());
    eventBus.on('ui:debtBankruptcy', () => this.handleDebtBankruptcy());
    eventBus.on('ui:mortgageForDebt', (data) => this.handleMortgageForDebt(data.position));
    eventBus.on('ui:sellHouseForDebt', (data) => this.handleSellHouseForDebt(data.position));

    // Show the win screen when the game ends mid-turn (e.g. a bankruptcy
    // leaves one active player) - GameState emits this from checkWinCondition
    eventBus.on('game:over', (data) => this.showWinScreen(data.winner));
    
    // Listen for property management actions
    eventBus.on('ui:buildHouse', (data) => this.handleBuildHouse(data.position));
    eventBus.on('ui:sellHouse', (data) => this.handleSellHouse(data.position));
    eventBus.on('ui:mortgage', (data) => this.handleMortgage(data.position));
    eventBus.on('ui:unmortgage', (data) => this.handleUnmortgage(data.position));

    // Popups open only after the dice/token animation is visible (game state
    // itself is never delayed)
    eventBus.on('property:unowned', (data) => this.deferredPopup(
      () => {
        // Only the human at this browser buys for themselves; a remote
        // player's decision happens on their own screen
        if (data.player.isHuman()) {
          // The card must show the amounts actually charged (rent event
          // multiplier and the half-price purchase price)
          this.propertyPopup.setRentMultiplier(this.gameState.rentMultiplier);
          this.propertyPopup.show(data.space.position, data.player);
        }
      },
      () => {
        // Stale by flush time? An AI (or a bought-out decision) may have
        // resolved the property while the animation played.
        const prop = this.gameState?.propertyManager.getProperty(data.space.position);
        return !prop || prop.owner == null;
      }
    ));
    eventBus.on('card:drawn', (data) => this.deferredPopup(() => {
      this.cardPopup.showCard(data);
    }));

    // Rent/tax notices fire mid-walk too - hold them so they are still on
    // screen when the token lands
    eventBus.on('rent:paid', (data) => this.deferredPopup(() => {
      this.hud.showMessage(
        `${data.payer.name} paid ${formatMoney(data.amount)} rent to ${data.owner.name}`
      );
    }));
    eventBus.on('tax:paid', (data) => this.deferredPopup(() => {
      // When the tax turned into an unresolved debt the modal is the
      // feedback - the "paid" toast would be wrong
      const stillOwed = this.gameState?.pendingDebts?.some(d =>
        d.player.id === data.player.id && d.reason === data.space.name);
      if (stillOwed) return;
      this.hud.showMessage(
        `${data.player.name} paid ${formatMoney(data.amount)} in taxes`
      );
    }));

    // A finished dice toss also releases held popups (jail rolls move no
    // token, so there is no move-complete to flush with)
    eventBus.on('dice:animationComplete', () => this.flushPendingPopups());

    // Listen for trade actions
    eventBus.on('ui:startTrade', (data) => this.startTrade(data.fromPlayer, data.toPlayer));
    eventBus.on('ui:tradeSubmit', () => this.submitTrade());
    eventBus.on('ui:tradeCancel', () => this.cancelTrade());
    eventBus.on('ui:tradeAccept', () => this.acceptTrade());
    eventBus.on('ui:tradeReject', () => this.rejectTrade());
    
    // Lets handleRollDice know whether a token animation is on its way
    eventBus.on('player:moved', () => { this.tokenMoving = true; });
    
    // Listen for animation completion
    eventBus.on('token:moveComplete', () => this.onMoveAnimationComplete());
    eventBus.on('dice:animationComplete', () => this.onDiceAnimationComplete());
    
    // Listen for jail stay (player rolled but didn't get doubles)
    eventBus.on('player:stayInJail', () => this.onStayInJail());
    
    // Listen for scene updates
    eventBus.on('scene:update', (data) => this.update(data.delta));

    // Turn timer (host): a human's debt surfaces mid-turn (e.g. an AI's
    // Collect-All card) - the debtor is on the clock whoever is on turn,
    // because their answer blocks the whole game.
    eventBus.on('player:debt', () => this.armTurnTimerForTurn());

    // Turn timer (host): a fresh buy prompt late in the turn must not run out
    // of time - top the shared countdown up to the decision minimum.
    eventBus.on('property:unowned', (data) => {
      if (!data?.player?.isAI()) this.ensureTurnTimerMinimum();
    });

    // Quick reactions (online games): the local picker asks to send a fixed
    // emoji; incoming reactions from any player are display-only bursts.
    eventBus.on('ui:reaction', (data) => this.handleUIReaction(data?.emoji));
    eventBus.on('multiplayer:reaction', (data) => this.showIncomingReaction(data));
    
    // Save / load
    eventBus.on('ui:showLoadModal', () => this.openLoadModal());
  }

  // Build the 3D world (shared by new game and load game).
  // `fastMode` bakes the lower GO salary into the printed board texture.
  // UI modals/panels are created once in createUI() - rebuilding them here
  // would duplicate DOM elements and event listeners.
  buildGameWorld({ fastMode = false } = {}) {
    // Tear down any previous 3D world (restart or in-game load).
    // Dispose event-listening renderers first so stale world objects don't
    // linger in the event bus or GPU memory.
    if (this.sceneManager) {
      if (this.propertyRenderer) { this.propertyRenderer.dispose(); this.propertyRenderer = null; }
      if (this.tokenRenderer) { this.tokenRenderer.dispose(); this.tokenRenderer = null; }
      if (this.diceRenderer) { this.diceRenderer.dispose(); this.diceRenderer = null; }
      if (this.boardRenderer) { this.boardRenderer.dispose(); this.boardRenderer = null; }
      if (this.room) { this.room.dispose(); this.room = null; }
      this.sceneManager.dispose();
      this.sceneManager = null;
    }

    const canvas = document.getElementById('game-canvas');
    this.sceneManager = new SceneManager(canvas);
    
    this.room = new Room(this.sceneManager.scene);
    this.boardRenderer = new BoardRenderer(this.sceneManager.scene, {
      goSalary: fastMode ? FAST_MODE.GO_SALARY : GO_SALARY
    });
    this.diceRenderer = new DiceRenderer(this.sceneManager.scene);
    this.tokenRenderer = new TokenRenderer(this.sceneManager.scene, this.boardRenderer);
    this.propertyRenderer = new PropertyRenderer(
      this.sceneManager.scene,
      this.boardRenderer,
      () => this.gameState
    );

    // The chase cam follows the current player's token (free cam stays
    // available via the HUD popover or the C key), and cuts to the dice
    // while they are rolling
    this.sceneManager.setChaseTargetProvider(() => {
      const player = this.gameState?.getCurrentPlayer?.();
      if (!player || player.isBankrupt) return null;
      return this.tokenRenderer?.tokens.get(player.id) || null;
    });
    this.sceneManager.setDiceFocusProvider(() => {
      return this.diceRenderer?.getDiceFocus?.() || null;
    });

    // A fresh world must not flush popups queued for the previous game
    if (this.popupFlushTimer) {
      clearTimeout(this.popupFlushTimer);
      this.popupFlushTimer = null;
    }
    this.pendingPopups = [];
    
    // Show game screen
    document.getElementById('game-screen').classList.add('active');
  }

  // Create all UI panels and modals (called once from init())
  createUI() {
    // Initialize HUD and UI panels
    this.hud = new HUD();
    this.hud.bindActions(
      () => this.handleUIDiceRoll(),
      () => this.handleUIEndTurn(),
      () => this.openSaveModal()
    );
    
    this.propertyPopup = new PropertyPopup();
    this.auctionModal = new AuctionModal();
    this.cardPopup = new CardPopup();
    this.tradeModal = new TradeModal();
    this.playerSelectModal = new PlayerSelectModal();
    this.propertyPanel = new PropertyPanel();
    this.jailModal = new JailModal();
    this.debtModal = new DebtModal(() => this.gameState);
    this.gameLog = new GameLog(() => this.gameState);
    // The property popup always advertises the price actually charged
    // (list price, or 50% off during the half-price round event)
    this.propertyPopup.setPurchasePriceProvider(() => this.gameState);
    this.soundSettings = new SoundSettings();
    this.graphicsSettings = new GraphicsSettings();
    this.cameraSettings = new CameraSettings();
  }

  // Create tokens, AI controllers, and managers for the current game state
  setupGameEntities() {
    this.aiPlayers.clear();
    this.gameState.players.forEach(player => {
      this.tokenRenderer.createToken(player);
      
      if (player.isAI()) {
        this.aiPlayers.set(player.id, new AIPlayer(player, this.gameState));
      }
    });
    
    this.tradeManager = new TradeManager(this.gameState);
    this.propertyPanel.setGameState(this.gameState);
  }

  startGame(playerConfigs, fastMode = false, randomEvents = false) {
    this.buildGameWorld({ fastMode });

    // Hide setup screen
    this.setupScreen.hide();

    // Initialize game state
    this.gameState = new GameState();
    this.hud.setFastMode(!!fastMode);
    this.propertyPopup.setFastMode(!!fastMode);

    // Initialize game state with players FIRST, so tokens are created
    this.gameState.initGame(playerConfigs, { fastMode, randomEvents });
    
    // Now create tokens, AI controllers, and managers
    this.setupGameEntities();
    
    // Start first turn (game:started is emitted by GameState.initGame)
    this.startTurn();
  }

  /**
   * Start a multiplayer game
   * @param {Object} data - Multiplayer game data
   * @param {Object} data.room - Room object from database
   * @param {Object[]} data.players - Array of room players
   * @param {boolean} data.isHost - Whether local player is the host
   * @param {RealtimeSync} data.realtimeSync - Realtime sync instance
   * @param {Object} data.initialState - Initial game state (for non-hosts)
   */
  async startMultiplayerGame(data) {
    const { room, players, isHost, realtimeSync, initialState } = data;
    // The host decides the match preset (stored on the room at creation)
    const fastMode = !!(data.fastMode ?? room.settings?.fastMode);
    // Optional per-turn countdown, also a host decision made at room creation
    const turnTimerSeconds = normalizeTurnTimerSeconds(room.settings?.turnTimerSeconds);
    // Random round events are a Fast Mode-only room option
    const randomEvents = fastMode && !!room.settings?.randomEvents;

    this.isMultiplayer = true;
    this.isHost = isHost;
    this.realtimeSync = realtimeSync;
    this.roomId = room.id;
    this._stopHostWatcher();
    this.hostDisconnectHandled = false;
    this.winScreenShown = false;
    this.takenOverSeats?.clear();

    // Only the host runs AI logic. On a client the auction dialog must not
    // run its AI timers (it only mirrors the host's auction).
    this.auctionModal.disableAILogic = !isHost;

    // Trading IS available online: the host is authoritative (see
    // HostController) and the trade UI rebuilds from every snapshot.
    if (this.propertyPanel?.tradeBtn) {
      this.propertyPanel.tradeBtn.disabled = false;
      this.propertyPanel.tradeBtn.title = '';
    }

    // Import network controllers
    const { HostController } = await import('../network/HostController.js');
    const { ClientController } = await import('../network/ClientController.js');
    const { PresenceManager } = await import('../network/PresenceManager.js');
    const { getPlayerId } = await import('../network/SupabaseClient.js');
    
    // The seat this browser drives. Every screen promotes its own seat to
    // HUMAN and leaves the others REMOTE, so player.isHuman() consistently
    // means "this screen makes this player's decisions".
    const localRoomPlayer = players.find(p => p.player_id === getPlayerId());
    this.localPlayerIndex = localRoomPlayer ? localRoomPlayer.player_index : null;
    
    // Build the 3D world
    this.buildGameWorld({ fastMode });

    // Convert room players to game player configs
    const playerConfigs = players
      .sort((a, b) => a.player_index - b.player_index)
      .map(p => ({
        name: p.player_name,
        token: p.token,
        type: p.is_ai ? PLAYER_TYPES.AI_MEDIUM : PLAYER_TYPES.REMOTE,
        networkPlayerId: p.player_id
      }));

    // Initialize game state
    this.gameState = new GameState();

    if (isHost) {
      // Host initializes the game
      this.hud.setFastMode(fastMode);
      this.propertyPopup.setFastMode(fastMode);
      this.gameState.initGame(playerConfigs, { fastMode, randomEvents });
      this.gameState.setTurnTimerConfig(turnTimerSeconds);
      this.gameState.applyLocalSeat(this.localPlayerIndex);
      
      // Set up presence manager
      this.presenceManager = new PresenceManager(room.id, realtimeSync);
      this.presenceManager.initialize(players, true, room.host_id);
      
      // Set up host controller
      this.hostController = new HostController(room.id, realtimeSync, this.presenceManager);
      this.hostController.initialize(this, players);
      
      // Create tokens, AI controllers, and managers
      this.setupGameEntities();
      
      // Set HUD to multiplayer mode with network player IDs
      this.hud.setMultiplayerMode(true, this.gameState.players);
      
      // Broadcast initial state to clients
      this.hostController.startGame();

      // initGame emitted turn:started before applyLocalSeat marked this
      // browser's own seat HUMAN, so the HUD drew a disabled "X's Turn" panel.
      // Re-emit now that the seat types are settled.
      eventBus.emit('turn:started', {
        player: this.gameState.getCurrentPlayer(),
        turnNumber: this.gameState.turnNumber
      });
      
      // Start first turn (arms the turn timer for seat 0 when configured)
      this.setupTurnTimerDriver();
      this.setupTurnTimerDisplay();
      this.startTurn();

    } else {
      // Client receives initial state from host
      if (initialState) {
        this.gameState.fromJSON(initialState);
      } else {
        // Wait for initial state if not provided
        this.gameState.initGame(playerConfigs);
      }
      // The state was serialised by the host, so its `type` fields describe the
      // host's screen. Re-mark this browser's own seat as the local human.
      this.gameState.applyLocalSeat(this.localPlayerIndex);
      
      // Set up client controller
      this.clientController = new ClientController(room.id, realtimeSync);
      this.clientController.initialize(this, players);
      
      // Create tokens and managers (no AI - host runs AI)
      this.setupMultiplayerClientEntities();
      
      // Set HUD to multiplayer mode
      this.hud.setMultiplayerMode(true, this.gameState.players);
      
      // Sync visuals
      this.syncLoadedVisuals();
      
      // Show current turn
      eventBus.emit('turn:started', { 
        player: this.gameState.getCurrentPlayer(), 
        turnNumber: this.gameState.turnNumber 
      });

      // Re-sync pending prompts / HUD after the initial snapshot (a rejoin can
      // land mid-turn with a buy/debt/auction/jail decision waiting).
      this.clientController.syncInitialState();

      // Render the host's turn timer (config + countdown arrive in snapshots)
      this.setupTurnTimerDisplay();

      // Ask the host for a fresh snapshot in case an update was broadcast
      // while this client was still building the game screen (e.g. seat
      // restoration right after rejoining).
      if (typeof realtimeSync.requestState === 'function') {
        realtimeSync.requestState();
      }

      // Clients watch the host's presence; if the host disappears for the
      // grace period show "Host disconnected" and return to the main menu.
      const hostId = room.host_id || players.find(p => p.is_host)?.player_id || null;
      const localNetworkId = getPlayerId();
      if (hostId && hostId !== localNetworkId) {
        this.hostWatcher = new HostWatcher({
          hostId,
          gracePeriod: DISCONNECT_GRACE_PERIOD,
          onHostLost: () => this.handleHostLost()
        });
        this._hostPresenceUnsub = eventBus.on('multiplayer:presenceSync', ({ presenceState }) => {
          this.hostWatcher?.update(presenceState || {});
        });
        this.hostWatcher.start(realtimeSync.presenceState || null);
      }
    }
    
    console.log(`Multiplayer game started as ${isHost ? 'HOST' : 'CLIENT'}`);
  }

  _stopHostWatcher() {
    if (this.hostWatcher) {
      this.hostWatcher.stop();
      this.hostWatcher = null;
    }
    if (this._hostPresenceUnsub) {
      this._hostPresenceUnsub();
      this._hostPresenceUnsub = null;
    }
  }

  handleHostLost() {
    if (this.isHost || this.hostDisconnectHandled) return;
    this.hostDisconnectHandled = true;
    this._stopHostWatcher();
    showHostDisconnectedAndExit();
  }

  /**
   * Push the current state to clients right now (host only, multiplayer only).
   * GameState events already carry most snapshots, but a few decisions change
   * the turn phase without emitting anything - call this after those.
   */
  broadcastStateIfHost() {
    if (this.isMultiplayer && this.isHost && this.hostController) {
      this.hostController._broadcastStateUpdate();
    }
  }

  /**
   * Re-render the game log from the snapshot event log. Called by the host
   * controller after every broadcast and by clients after every incoming
   * snapshot, so all players in an online game see the same log.
   */
  refreshGameLog() {
    this.gameLog?.refresh();
  }

  /**
   * Announce the active random round event in the HUD (or hide the badge
   * when none is running). Derived from state with the SAME gate the effects
   * use (Fast Mode on, option on, event's round === current round), so the
   * badge can never outlive its round.
   */
  syncRoundEventDisplay() {
    const gs = this.gameState;
    if (!gs) return;
    const event = gs.activeRoundEvent;
    const active = event && gs.isRoundEventActive(event.type) ? event : null;
    eventBus.emit('roundEvent:update', active ? { type: active.type } : null);
  }

  /**
   * Host: hand a disconnected human's seat to an AI brain after the grace
   * period. The seat becomes a real AI player (so every rule that checks
   * isAI() - buying, jail, debt, auctions - starts working for it), and if it
   * was mid-turn the AI picks the turn up from wherever it stopped.
   * @param {number} playerIndex seat index
   */
  takeOverSeat(playerIndex) {
    const gs = this.gameState;
    const player = gs?.players[playerIndex];
    if (!player || player.isBankrupt || player.isAI()) return;
    if (gs.phase === GAME_PHASES.GAME_OVER) return;

    console.log(`AI taking over seat ${playerIndex} (${player.name})`);
    player.type = PLAYER_TYPES.AI_MEDIUM;
    this.takenOverSeats.add(playerIndex);
    if (!this.aiPlayers.has(player.id)) {
      this.aiPlayers.set(player.id, new AIPlayer(player, gs));
    }
    this.hud?.renderAllPlayers?.();

    // Settle any debt this seat still owes (the modal was theirs, and they
    // are gone). A human's debt may sit in front of it; leave that alone.
    let guard = 0;
    while (guard++ < 20 && gs.phase === GAME_PHASES.PLAYING) {
      const debt = gs.pendingDebt;
      if (!debt || debt.player.id !== player.id || !player.isAI()) break;
      if (gs.canPlayerAfford(player, debt.amount)) {
        gs.liquidateAssets(player, debt.amount);
      }
      if (player.money >= debt.amount) {
        gs.resolveDebt();
      } else {
        gs.resolveDebtBankruptcy();
      }
    }

    // Resume the turn if the game is still waiting on this seat
    if (gs.phase === GAME_PHASES.PLAYING && gs.currentPlayerIndex === playerIndex &&
        !player.isBankrupt) {
      const debt = gs.pendingDebt;
      const blockedByOwnDebt = debt && debt.player.id === player.id;
      if (!blockedByOwnDebt) {
        if (gs.turnPhase === TURN_PHASES.PRE_ROLL) {
          if (player.inJail) this.handleJailTurn(player);
          else this.playAITurn();
        } else if (gs.turnPhase === TURN_PHASES.ACTION) {
          this.handleAIDecision();
        } else if (gs.turnPhase === TURN_PHASES.POST_ROLL) {
          this.checkTurnComplete();
        } else if (gs.turnPhase === TURN_PHASES.AUCTION && gs.auction?.isActive) {
          const bidder = gs.auction.getNextBidder();
          if (bidder && bidder.id === playerIndex) {
            // Re-broadcast the turn so the host's auction dialog runs its AI
            // timer for the seat that just became AI
            eventBus.emit('auction:turn', {
              player: bidder,
              currentBid: gs.auction.currentBid,
              position: gs.auction.propertyPosition
            });
          }
        }
      }
    }

    // The seat is AI now: AI players are never timed - drop any countdown
    // left over from the human's turn
    this.armTurnTimerForTurn();

    this.broadcastStateIfHost();
  }

  /**
   * Host: give a seat back to its human after they reconnect. Only seats that
   * were actually taken over are restored - AI players created in the lobby
   * stay AI.
   * @param {number} playerIndex seat index
   */
  restoreSeat(playerIndex) {
    const gs = this.gameState;
    const player = gs?.players[playerIndex];
    if (!player || !this.takenOverSeats.has(playerIndex)) return;

    console.log(`Returning seat ${playerIndex} (${player.name}) to its human`);
    this.takenOverSeats.delete(playerIndex);
    player.type = playerIndex === this.localPlayerIndex
      ? PLAYER_TYPES.HUMAN
      : PLAYER_TYPES.REMOTE;
    this.aiPlayers.delete(player.id);
    this.hud?.renderAllPlayers?.();

    // If an auction was waiting on the AI that just got replaced, refresh the
    // host's auction dialog so it shows the returning human instead of an AI
    // timer (and so stale AI timers are cleared).
    const auction = gs.auction;
    if (auction?.isActive) {
      const bidder = auction.getNextBidder();
      if (bidder && bidder.id === playerIndex) {
        eventBus.emit('auction:turn', {
          player: bidder,
          currentBid: auction.currentBid,
          position: auction.propertyPosition
        });
      }
    }

    // The seat is human again: it plays against the countdown from now on
    this.armTurnTimerForTurn();

    this.broadcastStateIfHost();
  }

  /**
   * Set up entities for multiplayer client (no AI controllers)
   */
  setupMultiplayerClientEntities() {
    this.gameState.players.forEach(player => {
      this.tokenRenderer.createToken(player);
    });
    
    this.tradeManager = new TradeManager(this.gameState);
    this.propertyPanel.setGameState(this.gameState);
  }

  // Load a saved game from a slot
  loadGame(slot) {
    const save = this.saveManager.load(slot);
    if (!save) return;

    // Build a fresh 3D world (also hides the setup screen); the saved game's
    // mode decides the printed GO salary on the board
    this.buildGameWorld({ fastMode: !!save.state?.fastMode });
    this.setupScreen.hide();

    // Restore the saved state
    this.gameState = new GameState();
    this.gameState.fromJSON(save.state);
    
    // Always resume at a clean, stable point: before the current player rolls
    this.gameState.phase = GAME_PHASES.PLAYING;
    this.gameState.turnPhase = TURN_PHASES.PRE_ROLL;
    
    // Recreate tokens, AI controllers, managers
    this.setupGameEntities();
    
    // Re-open the debt modal if the save was paused on an unpaid debt
    if (this.gameState.pendingDebt) {
      this.debtModal.show(this.gameState.pendingDebt);
    }
    
    // Sync visuals with the restored state
    this.syncLoadedVisuals();
    
    this.hud.showMessage(`Loaded: "${save.title}"`, 2500);
    
    // Notify UI of the restored turn (shows the action panel)
    eventBus.emit('turn:started', { 
      player: this.gameState.getCurrentPlayer(), 
      turnNumber: this.gameState.turnNumber 
    });
    
    // Resume the turn
    this.startTurn();
  }

  // Sync 3D tokens, houses, and HUD with the loaded game state.
  // `skipPlayerIds` excludes tokens from the position teleport - used by
  // clients whose snapshot carries new movement records: those tokens are
  // animated instead of jumped.
  syncLoadedVisuals(skipPlayerIds = null) {
    // Round display / GO toast / popup rents follow the loaded game's mode
    // (clients and loaded saves restore it from the snapshot)
    this.hud.setFastMode(!!this.gameState.fastMode);
    this.propertyPopup.setFastMode(!!this.gameState.fastMode);

    // Place tokens at their saved positions
    this.gameState.players.forEach(player => {
      if (skipPlayerIds && skipPlayerIds.has(player.id)) return;
      this.tokenRenderer.setTokenPosition(player.id, player.position);
    });
    
    // Rebuild houses/hotels and ownership signs from property data
    if (this.propertyRenderer) this.propertyRenderer.syncAll();
    
    // HUD
    this.hud.players = this.gameState.players;
    this.hud.renderAllPlayers();
    this.hud.currentPlayer = this.gameState.getCurrentPlayer();
    this.hud.updateCurrentPlayerDisplay();
    this.hud.updateTurnInfo(this.gameState.turnNumber);
    
    if (this.gameState.lastDiceRoll) {
      this.hud.updateDiceDisplay(
        this.gameState.lastDiceRoll.die1,
        this.gameState.lastDiceRoll.die2
      );
    }
  }

  // === SAVE / LOAD ===

  // Open the save modal (in-game Save button)
  openSaveModal() {
    if (!this.gameState || !this.saveModal) return;
    
    // Only save at a stable point: nothing in flight, awaiting a roll
    if (this.gameState.turnPhase !== TURN_PHASES.PRE_ROLL || this.isAnimating) {
      this.hud.showMessage('Finish the current action before saving');
      return;
    }
    
    const preview = this.buildSavePreview();
    const defaultTitle = this.saveManager.generateDefaultTitle(
      this.gameState.toJSON(), preview
    );
    
    this.saveModal.showSave(
      this.saveManager.listSaves(),
      defaultTitle,
      (slot, title) => this.saveToSlot(slot, title),
      (slot) => this.saveManager.deleteSave(slot),
      () => this.openLoadModal()
    );
  }

  // Open the load modal (setup screen Continue button, or in-game switch)
  openLoadModal() {
    if (!this.saveModal) return;
    
    // Show all saves; empty slots are disabled for loading
    const saves = this.saveManager.listSaves();
    // Allow switching back to save mode only while a game is running
    const canSave = !!this.gameState;
    this.saveModal.showLoad(
      saves,
      (slot) => this.loadGame(slot),
      canSave ? () => this.openSaveModal() : null
    );
  }

  buildSavePreview() {
    return this.gameState.players.map(p => ({
      token: p.token,
      name: p.name,
      money: p.money,
      isAI: p.isAI()
    }));
  }

  saveToSlot(slot, title) {
    const ok = this.saveManager.save(
      slot, title, this.gameState.toJSON(), this.buildSavePreview()
    );
    this.hud.showMessage(ok ? `Game saved: "${title}"` : 'Save failed!');
  }

  // Silent autosave at the start of a human player's turn
  autoSave() {
    if (!this.gameState) return;
    if (this.gameState.turnPhase !== TURN_PHASES.PRE_ROLL || this.isAnimating) return;
    
    this.saveManager.save(
      'auto',
      `Auto - Turn ${this.gameState.turnNumber}`,
      this.gameState.toJSON(),
      this.buildSavePreview()
    );
  }

  // === Deferred popups ===

  // True while a dice toss or token walk is on screen
  animationRunning() {
    return !!this.isAnimating ||
           !!this.diceRenderer?.isRolling ||
           (this.tokenRenderer?.hasActiveAnimations?.() ?? false);
  }

  /**
   * Hold a popup display until the dice/token animation is visible, so the
   * popups never cover the roll. Game state is NOT delayed - only what
   * covers the screen. `isValidFn` runs at flush time so a popup that has
   * become stale (e.g. an AI bought the property meanwhile) is dropped.
   */
  deferredPopup(showFn, isValidFn = null) {
    if (!this.animationRunning()) {
      showFn();
      return;
    }
    this.pendingPopups.push({ showFn, isValidFn });
    // Watchdog: a stalled animation must never eat a popup
    if (!this.popupFlushTimer) {
      this.popupFlushTimer = setTimeout(() => {
        this.popupFlushTimer = null;
        this.flushPendingPopups(true);
      }, 8000);
    }
  }

  /**
   * Release held popups. Called when a token walk or dice roll completes;
   * `force` bypasses the still-animating check (watchdog path).
   */
  flushPendingPopups(force = false) {
    if (!this.pendingPopups.length) return;
    if (!force && this.animationRunning()) return; // more steps still coming

    if (this.popupFlushTimer) {
      clearTimeout(this.popupFlushTimer);
      this.popupFlushTimer = null;
    }
    const queue = this.pendingPopups;
    this.pendingPopups = [];
    queue.forEach(({ showFn, isValidFn }) => {
      if (!isValidFn || isValidFn()) showFn();
    });
  }

  update(delta) {
    // Update animations
    if (this.tokenRenderer) {
      this.tokenRenderer.update(delta);
    }
    if (this.diceRenderer) {
      this.diceRenderer.update(delta);
    }
  }

  startTurn() {
    const player = this.gameState.getCurrentPlayer();

    // Check if game is over
    if (this.checkGameOver()) {
      return;
    }

    // Turn timer: fresh countdown for the new turn (host only; AI seats and
    // games with the timer off get no countdown)
    this.armTurnTimerForTurn();

    // Autosave at the start of a human player's turn
    if (!player.isAI()) {
      this.autoSave();
    }
    
    // Check if player is in jail
    if (player.inJail) {
      this.handleJailTurn(player);
      return;
    }
    
    // If AI player, auto-play after delay and show AI turn state in HUD
    if (player.isAI()) {
      this.hud.showAITurn(player);
      this.playAITurn();
    }
  }

  // === TURN TIMER (online games, host-authoritative) ===

  /**
   * Host: put a fresh countdown on the clock. The timed player is the
   * non-AI player on turn - or, during an AI player's turn, a human who owes
   * a pending debt (their answer blocks the game). AI seats are never timed.
   */
  armTurnTimerForTurn() {
    const gs = this.gameState;
    if (!this.isMultiplayer || !this.isHost || !gs) return;
    if (!gs.turnTimerSeconds || gs.phase === GAME_PHASES.GAME_OVER) {
      gs.stopTurnTimer();
      return;
    }
    if (!shouldArmTurnTimer(gs)) {
      gs.stopTurnTimer();
      this.broadcastStateIfHost();
      return;
    }
    gs.startTurnTimer(Date.now());
    this.broadcastStateIfHost();
  }

  /** Host: the 500ms loop that pauses/resumes/fires the countdown. */
  setupTurnTimerDriver() {
    this.stopTurnTimerDriver();
    if (!this.isMultiplayer || !this.isHost || !this.gameState?.turnTimerSeconds) return;
    this.turnTimerDriver = setInterval(() => this.tickTurnTimer(), 500);
  }

  stopTurnTimerDriver() {
    if (this.turnTimerDriver) {
      clearInterval(this.turnTimerDriver);
      this.turnTimerDriver = null;
    }
  }

  tickTurnTimer() {
    if (!this.isMultiplayer || !this.isHost || !this.gameState) return;
    const gs = this.gameState;
    if (!gs.turnTimerSeconds || gs.phase === GAME_PHASES.GAME_OVER) {
      this.stopTurnTimerDriver();
      return;
    }
    const now = Date.now();
    const decision = evaluateTurnTimerTick(gs, {
      now,
      animating: this.animationRunning(),
      auctionActive: !!gs.auction?.isActive
    });

    if (decision === 'pause') {
      // Dice toss / token walk / auction on screen: freeze the countdown.
      gs.pauseTurnTimer(now);
      this.broadcastStateIfHost();
    } else if (decision === 'resume') {
      gs.resumeTurnTimer(now);
      this.broadcastStateIfHost();
    } else if (decision === 'fire') {
      gs.stopTurnTimer();
      this.runTurnTimerDefault();
    }
  }

  /**
   * The countdown ran out: take the safest default for whatever is stalling
   * the game, close the dialog it just answered (the host's UI is
   * event-driven - clients rebuild theirs from the snapshot), tell everyone,
   * and start a fresh countdown for the next decision.
   */
  runTurnTimerDefault() {
    const gs = this.gameState;
    if (!gs || gs.phase === GAME_PHASES.GAME_OVER) return;

    const current = gs.getCurrentPlayer?.();
    const debtor = gs.pendingDebt?.player || null;
    // The timeout belongs to a human: the non-AI player on turn, or a human
    // debtor whose answer blocks the game during an AI player's turn.
    const currentIsHuman = !!current && !current.isAI();
    const debtorIsHuman = !!debtor && !debtor.isAI();
    if (!currentIsHuman && !debtorIsHuman) return;

    const action = resolveTurnTimerAction(gs);
    if (action) {
      this.executeTurnTimerAction(action, currentIsHuman ? current : debtor);
      closeTimerAnsweredDialogs(this, action, { awaitingDebt: gs.awaitingDebt });
    }
    this.broadcastStateIfHost();
    this.armTurnTimerForTurn();
  }

  /**
   * Apply a timer default. Runs on the host only - every change flows to the
   * clients through the normal snapshot broadcast.
   * @param {'resolve_debt'|'reject_trade'|'decline_buy'|'pay_jail'|'roll'|'end_turn'} action
   * @param {Player} player the timed-out (non-AI) player
   */
  executeTurnTimerAction(action, player) {
    const gs = this.gameState;
    switch (action) {
      case 'resolve_debt': {
        // Unpaid debt must never deadlock the game: liquidate what can cover
        // it, pay, and otherwise hand the estate over (bankruptcy).
        const debt = gs.pendingDebt;
        if (!debt) break;
        const debtor = debt.player;
        if (gs.canPlayerAfford(debtor, debt.amount)) {
          gs.liquidateAssets(debtor, debt.amount);
        }
        if (debtor.money >= debt.amount) {
          gs.resolveDebt();
        } else {
          gs.resolveDebtBankruptcy();
        }
        break;
      }

      case 'reject_trade':
        // Take the offer off the table (expired). The proposer may re-propose.
        this.hostController?._resolvePendingTrade('expired');
        break;

      case 'decline_buy':
        // Safest property decision: the auction decides (it has its own
        // per-bidder auto-pass countdown)
        this.handleAuction(player.position);
        break;

      case 'pay_jail':
        // Forced bail (last jail turn, affordable) - pay it for them
        this.handleJailDecision({ action: 'pay' });
        break;

      case 'roll':
        // An owed extra roll lives in POST_ROLL; move it to PRE_ROLL first
        if (gs.turnPhase === TURN_PHASES.POST_ROLL) {
          gs.turnPhase = TURN_PHASES.PRE_ROLL;
        }
        if (player.inJail) {
          this.handleJailDecision({ action: 'roll' });
        } else {
          this.handleRollDice();
        }
        break;

      case 'end_turn':
        this.handleEndTurn();
        break;
    }
  }

  /** Everyone: 1s refresh of the visible countdown. */
  setupTurnTimerDisplay() {
    this.stopTurnTimerDisplay();
    this.turnTimerDisplayTimer = setInterval(() => this.syncTurnTimerDisplay(), 1000);
  }

  stopTurnTimerDisplay() {
    if (this.turnTimerDisplayTimer) {
      clearInterval(this.turnTimerDisplayTimer);
      this.turnTimerDisplayTimer = null;
    }
  }

  /**
   * Host: guarantee the decision minimum (>= 15s) for a prompt that just
   * appeared, without restarting a countdown that already has plenty left.
   */
  ensureTurnTimerMinimum() {
    const gs = this.gameState;
    if (!this.isMultiplayer || !this.isHost || !gs) return;
    gs.ensureTurnTimerMinimum();
    // The prompts that call this already broadcast a snapshot themselves;
    // that snapshot now also carries the topped-up countdown.
  }

  /**
   * Clients: remember the latest timer snapshot together with the monotonic
   * time it arrived, so the countdown can tick locally between snapshots and
   * resyncs on every new one. Never device wall clocks.
   * @param {{seconds: number, running: boolean, secondsLeft: number|null}} snapshot
   */
  noteTurnTimerSnapshot(snapshot) {
    this.turnTimerReceived = {
      snapshot: snapshot ? { ...snapshot } : null,
      receivedAt: performance.now()
    };
  }

  /**
   * Emit the current timer snapshot for the HUD. The host reads its live
   * clock; clients count the last received snapshot down locally (and
   * resync whenever the host broadcasts a new one).
   */
  syncTurnTimerDisplay() {
    if (!this.isMultiplayer || !this.gameState) return;
    let snapshot;
    if (this.isHost) {
      snapshot = this.gameState.getTurnTimerSnapshot(Date.now());
    } else if (this.turnTimerReceived?.snapshot) {
      snapshot = countDownTurnTimerSnapshot(
        this.turnTimerReceived.snapshot,
        this.turnTimerReceived.receivedAt,
        performance.now()
      );
    } else {
      snapshot = { seconds: 0, running: false, secondsLeft: null };
    }
    eventBus.emit('turnTimer:tick', snapshot);
  }

  // === Quick reactions (online games, broadcast-only) ===

  /**
   * The local player picked an emoji: send it over the realtime channel
   * (no database writes) and echo it on this screen immediately - Supabase
   * does not deliver the sender's own broadcast back. Rate limited to one
   * reaction every 3 seconds.
   * @param {string} emoji one of REACTION_EMOJIS
   */
  handleUIReaction(emoji) {
    if (!this.isMultiplayer || !this.realtimeSync) return;
    if (!isValidReaction(emoji)) return; // no free text, ever
    const now = performance.now();
    if (!canSendReaction(now, this.lastReactionSentAt)) return;
    this.lastReactionSentAt = now;

    if (this.realtimeSync.sendReaction(emoji)) {
      const me = this.localPlayerIndex == null
        ? null
        : this.gameState?.players[this.localPlayerIndex];
      if (me) this.hud.showReaction(me.id, emoji);
    }
  }

  /**
   * Another player's reaction arrived on the channel: resolve their seat
   * from the network player id and show the bubble for 3 seconds. Anything
   * that is not one of the six fixed emojis is dropped.
   * @param {{playerId?: string, emoji?: string}} payload
   */
  showIncomingReaction(payload) {
    if (!this.isMultiplayer || !this.gameState) return;
    const emoji = payload?.emoji;
    if (!isValidReaction(emoji)) return;
    const player = this.gameState.players.find(p => p.networkPlayerId === payload.playerId);
    if (!player) return;
    this.hud.showReaction(player.id, emoji);
  }

  handleJailTurn(player) {
    // The jail decision is a fresh prompt on a shared turn countdown: make
    // sure the player still has the decision minimum left.
    if (!player.isAI()) {
      this.ensureTurnTimerMinimum();
    }
    if (player.isAI()) {
      // Show AI turn state in HUD
      this.hud.showAITurn(player);
      // AI makes jail decision
      const ai = this.aiPlayers.get(player.id);
      if (ai) {
        setTimeout(() => {
          // Seat may have been restored to its human while we waited
          if (!player.isAI() || this.gameState.getCurrentPlayer() !== player) return;
          const decision = ai.makeDecision('jail');
          this.handleJailDecision(decision);
        }, 1000);
      }
    } else if (player.isHuman()) {
      // Show jail modal for the human at this browser
      this.jailModal.show(player);
    } else {
      // Remote human decides on their own screen
      this.jailModal.hide?.();
    }
  }

  async playAITurn() {
    const player = this.gameState.getCurrentPlayer();
    if (!player.isAI()) return;
    
    // Wait a moment for visual feedback
    await delay(1000);

    // Let any move animation on this screen finish first (max ~7.5s; the
    // animation watchdog force-finishes it at 6s)
    let guard = 0;
    while (this.isAnimating && guard++ < 30) {
      await delay(250);
    }
    
    // Never roll on a human's behalf if the turn changed while waiting
    if (this.gameState.getCurrentPlayer() !== player || !player.isAI()) return;
    // Never roll while an unresolved debt modal is open
    if (this.gameState.awaitingDebt) return;
    // Another path may already have rolled (or the turn moved on)
    if (this.gameState.turnPhase !== TURN_PHASES.PRE_ROLL) return;
    
    // AI rolls dice
    this.handleRollDice();
  }

  // UI-triggered roll: only the current human player at THIS browser may roll
  handleUIDiceRoll() {
    const player = this.gameState.getCurrentPlayer();
    if (!player.isHuman()) return;
    
    // In multiplayer as a client, send action to host instead of executing locally
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.rollDice();
      }
      return;
    }
    
    this.handleRollDice();
  }

  handleRollDice() {
    if (this.isAnimating) return;
    if (this.gameState.turnPhase !== TURN_PHASES.PRE_ROLL) return;
    if (this.gameState.awaitingDebt) return; // debt modal must be resolved first
    if (this.gameState.pendingTrade) return; // waiting on a trade answer
    
    const player = this.gameState.getCurrentPlayer();
    
    // Roll dice in game state
    const wasInJail = player.inJail;
    this.tokenMoving = false;
    const roll = this.gameState.rollDice();
    if (!roll) return;
    
    // No token movement (stayed in jail, or three doubles): there is no
    // move-complete event to wait for, so don't lock the game
    if (!this.tokenMoving) {
      this.hud.startDiceRollAnimation();
      this.diceRenderer.roll(roll.die1, roll.die2, () => {
        this.hud.stopDiceRollAnimation();
        this.hud.updateDiceDisplay(roll.die1, roll.die2);
      });
      // Staying in jail is already handled by onStayInJail(). A player who
      // went bankrupt in jail gets no such event - close out their turn here
      if (!wasInJail || player.isBankrupt) this.checkTurnComplete();
      return;
    }
    
    this.isAnimating = true;
    
    // Watchdog: if the move animation never completes (e.g. GPU stalls,
    // WebGL out-of-memory), force-continue the turn after 6 seconds so
    // the game cannot freeze permanently.
    clearTimeout(this.animWatchdog);
    this.animWatchdog = setTimeout(() => {
      if (this.isAnimating) {
        console.warn('[WATCHDOG] Move animation stalled, force-completing');
        this.tokenRenderer.finishAllAnimations();
        this.onMoveAnimationComplete();
      }
    }, 6000);
    
    // Animate dice in 3D
    this.hud.startDiceRollAnimation();
    this.diceRenderer.roll(roll.die1, roll.die2, () => {
      this.hud.stopDiceRollAnimation();
      this.hud.updateDiceDisplay(roll.die1, roll.die2);
    });
  }

  onDiceAnimationComplete() {
    // Dice animation is complete, token will start moving
    // The token move is triggered by the game state which emits player:moved
  }

  onMoveAnimationComplete() {
    this.isAnimating = false;
    clearTimeout(this.animWatchdog);

    // The walk is on screen - any popup held for it can open now (clients
    // too: their replayed walks emit the same completion event)
    this.flushPendingPopups();

    // A client mirrors the host's token walks purely as visuals: the
    // snapshot already describes the settled turn, so there is no turn
    // logic to continue here.
    if (this.isMultiplayer && !this.isHost) return;

    const player = this.gameState.getCurrentPlayer();
    
    // Check turn phase to determine next action
    if (this.gameState.turnPhase === TURN_PHASES.POST_ROLL) {
      // Check if rolled doubles (can roll again) - never for a bankrupt player
      if (this.gameState.lastDiceRoll?.isDoubles && !player.inJail && !player.isBankrupt) {
        this.hud.showMessage('Doubles! Roll again!');
        this.gameState.turnPhase = TURN_PHASES.PRE_ROLL;
        // Phase changes normally emit no event; tell the host to broadcast
        // this one so the remote player over there gets a Roll Dice button
        eventBus.emit('turn:extraRoll', { player });
        
        if (player.isAI()) {
          this.playAITurn();
        } else {
          this.hud.showActionPanel('Roll Again!', this.hud.getPreRollButtons());
        }
      } else {
        // Turn is complete
        if (player.isAI()) {
          // AI ends its own turn; do NOT enable the End Turn panel (a human
          // clicking it during the AI's turn would skip the next player)
          this.scheduleAIEndTurn();
        } else {
          this.hud.enableEndTurn();
        }
      }
    } else if (this.gameState.turnPhase === TURN_PHASES.ACTION) {
      // Player needs to make a decision (buy property, etc.)
      if (player.isAI()) {
        this.handleAIDecision();
      }
      // For human players, UI events will handle it
    }

    // A remote player may have clicked End Turn while this screen was still
    // animating the move; honour that request now that the move is done
    if (this.pendingEndTurn) {
      this.pendingEndTurn = false;
      if (this.gameState.turnPhase === TURN_PHASES.POST_ROLL &&
          !this.gameState.awaitingDebt && !player.isAI() && !player.isBankrupt) {
        this.handleEndTurn();
      }
    }

    // The landing events were emitted before the token finished walking, so
    // the snapshot the clients got may still be mid-turn. Send the settled one.
    this.broadcastStateIfHost();
  }

  async handleAIDecision() {
    const player = this.gameState.getCurrentPlayer();
    if (!player.isAI()) return;
    const space = this.gameState.propertyManager.getSpaceData(player.position);
    
    await delay(500);

    // Turn may have moved on, the seat may have been restored, or the
    // decision may already be settled
    if (this.gameState.getCurrentPlayer() !== player || !player.isAI()) return;
    if (this.gameState.turnPhase !== TURN_PHASES.ACTION) return;
    
    // Simple AI: buy if can afford
    if (space.price && player.canAfford(space.price)) {
      // AI difficulty affects purchase decisions
      const buyChance = this.getAIBuyChance(player.type, space);
      
      if (Math.random() < buyChance) {
        this.handleBuyProperty(player.position);
      } else {
        this.handleAuction(player.position);
      }
    } else {
      // Cannot afford - auction
      this.handleAuction(player.position);
    }
  }

  getAIBuyChance(aiType, space) {
    // Different AI difficulties have different buying strategies
    switch (aiType) {
      case PLAYER_TYPES.AI_EASY:
        return 0.5; // 50% chance to buy
      case PLAYER_TYPES.AI_MEDIUM:
        return 0.7; // 70% chance
      case PLAYER_TYPES.AI_HARD:
        return 0.85; // 85% chance - more aggressive
      case PLAYER_TYPES.AI_EXPERT:
        // Expert considers property value
        return space.price < 200 ? 0.95 : 0.75;
      default:
        return 0.5;
    }
  }

  handleBuyProperty(position) {
    // In multiplayer as a client, send action to host
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.buyProperty();
      }
      return;
    }
    
    const success = this.gameState.buyProperty(position);
    
    if (success) {
      const player = this.gameState.getCurrentPlayer();
      const space = this.gameState.propertyManager.getSpaceData(position);
      this.hud.showMessage(`${player.name} bought ${space.name}!`);
    }
    
    this.checkTurnComplete();
  }

  handleAuction(position) {
    // In multiplayer as a client, send action to host
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.startAuction();
      }
      return;
    }
    
    // Start proper auction
    this.gameState.declineToBuy();
  }

  handleAuctionBid(playerId, amount) {
    // In multiplayer as a client, send action to host
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.placeBid(amount);
      }
      return;
    }
    
    this.gameState.handleAuctionBid(playerId, amount);
    this.checkAuctionComplete();
  }

  handleAuctionPass(playerId) {
    // In multiplayer as a client, send action to host
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.passAuction();
      }
      return;
    }
    
    this.gameState.handleAuctionPass(playerId);
    this.checkAuctionComplete();
  }

  checkAuctionComplete() {
    if (this.gameState.turnPhase !== TURN_PHASES.AUCTION) {
      this.checkTurnComplete();
    }
  }

  onCardAcknowledged() {
    // Clients only mirror the host's card popup: closing it must never mutate
    // local state or advance the turn (the host is authoritative).
    if (!shouldProcessCardAcknowledgment({
      isMultiplayer: this.isMultiplayer,
      isHost: this.isHost
    })) {
      return;
    }
    // Card popup closed, continue turn
    this.checkTurnComplete();
  }

  checkTurnComplete() {
    // A card can be closed while the token is still moving. Wait:
    // onMoveAnimationComplete() continues the turn, otherwise the next roll
    // is rejected as "still animating" and the game freezes.
    if (this.isAnimating) return;
    
    const player = this.gameState.getCurrentPlayer();

    // A bankrupt player can't take actions - move on immediately
    if (player.isBankrupt) {
      this.handleEndTurn();
      return;
    }
    
    if (this.gameState.turnPhase === TURN_PHASES.POST_ROLL) {
      if (this.gameState.lastDiceRoll?.isDoubles && !player.inJail && !player.isBankrupt) {
        this.gameState.turnPhase = TURN_PHASES.PRE_ROLL;
        eventBus.emit('turn:extraRoll', { player });

        if (player.isAI()) {
          this.playAITurn();
        } else {
          this.hud.showActionPanel('Roll Again!', this.hud.getPreRollButtons());
        }
      } else {
        // Turn is complete
        if (!player.isAI()) {
          this.hud.enableEndTurn();
        }
        
        if (player.isAI()) {
          this.scheduleAIEndTurn();
        }
      }
    }

    // Always leave the clients with the settled snapshot (phase included)
    this.broadcastStateIfHost();
  }

  scheduleAIEndTurn() {
    const { currentPlayerIndex, turnNumber } = this.gameState;
    clearTimeout(this.aiEndTurnTimer);
    this.aiEndTurnTimer = setTimeout(async () => {
      if (this.gameState.currentPlayerIndex !== currentPlayerIndex ||
          this.gameState.turnNumber !== turnNumber) return;
      const current = this.gameState.getCurrentPlayer();
      if (!current || !current.isAI()) return; // seat was handed back to its human
      // AI builds houses on monopolies before ending its turn
      await this.runAIBuildPhase();
      if (this.gameState.currentPlayerIndex !== currentPlayerIndex ||
          this.gameState.turnNumber !== turnNumber) return;
      if (!current.isAI()) return;
      this.handleEndTurn();
    }, 1000);
  }

  // AI builds houses per its difficulty strategy (buyHouse enforces the
  // even-build rule and affordability, so invalid picks are safely rejected)
  async runAIBuildPhase() {
    const player = this.gameState.getCurrentPlayer();
    if (!player.isAI()) return;
    const ai = this.aiPlayers.get(player.id);
    if (!ai) return;

    const decision = ai.decideBuild();
    if (decision.action !== 'build' || !Array.isArray(decision.positions)) return;

    for (const position of decision.positions) {
      await delay(400);
      if (this.gameState.getCurrentPlayer() !== player || !player.isAI()) return;

      const space = this.gameState.propertyManager.getSpaceData(position);
      if (this.gameState.buyHouse(position)) {
        this.hud.showMessage(`${player.name} built on ${space.name}`, 2000);
      }
    }
  }

  /**
   * Settle a debt with cash. The client asks the host; playing solo the local
   * state is the real one, so it resolves immediately.
   */
  handlePayDebt() {
    if (this.isMultiplayer && !this.isHost) {
      this.clientController?.sendAction('PAY_DEBT');
      return;
    }
    this.gameState?.resolveDebt();
  }

  // Sell houses / mortgage just enough to cover the debt
  handleAutoSellDebt() {
    const debt = this.gameState?.pendingDebt;
    if (!debt) return;
    if (this.isMultiplayer && !this.isHost) {
      this.clientController?.sendAction('AUTO_SELL_ASSETS');
      return;
    }
    this.gameState.liquidateAssets(debt.player, debt.amount);
  }

  // Give up the game: GameState hands everything over and eliminates the player
  handleDebtBankruptcy() {
    if (this.isMultiplayer && !this.isHost) {
      this.clientController?.sendAction('DECLARE_BANKRUPTCY');
      return;
    }
    this.gameState?.resolveDebtBankruptcy();
  }

  // Raise cash from one property while the debt modal is open
  handleMortgageForDebt(position) {
    if (this.isMultiplayer && !this.isHost) {
      this.clientController?.sendAction('MORTGAGE_FOR_DEBT', { position });
      return;
    }
    const debt = this.gameState?.pendingDebt;
    if (!debt) return;
    this.gameState.mortgageProperty(position, debt.player);
  }

  handleSellHouseForDebt(position) {
    if (this.isMultiplayer && !this.isHost) {
      this.clientController?.sendAction('SELL_HOUSE_FOR_DEBT', { position });
      return;
    }
    const debt = this.gameState?.pendingDebt;
    if (!debt) return;
    this.gameState.sellHouse(position, debt.player);
  }

  // HUD "End Turn" button: only the human whose turn it is at this browser
  handleUIEndTurn() {
    const player = this.gameState?.getCurrentPlayer();
    if (!player || !player.isHuman()) return;
    this.handleEndTurn();
  }

  handleEndTurn() {
    if (this.isAnimating) {
      // While this screen still animates a move, remember the request (a
      // remote player has no way to see our animation) and apply it on
      // completion. onMoveAnimationComplete() clears it either way.
      if (this.isMultiplayer && this.isHost) this.pendingEndTurn = true;
      return;
    }
    // Guard: only end the turn from POST_ROLL. Prevents duplicate triggers
    // (e.g., AI timeout + UI click) from skipping the next player's turn.
    if (this.gameState.turnPhase !== TURN_PHASES.POST_ROLL) return;
    if (this.gameState.awaitingDebt) return; // debt modal must be resolved
    if (this.gameState.pendingTrade) return; // waiting on a trade answer
    
    // In multiplayer as a client, send action to host instead of executing locally
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.endTurn();
      }
      return;
    }
    
    this.gameState.endTurn();
    // The round limit (or a win) may have ended the game - the game:over
    // event already showed the final screen
    if (this.gameState.phase === GAME_PHASES.GAME_OVER) return;
    this.startTurn();
  }

  // Jail decision handling
  onStayInJail() {
    const player = this.gameState.getCurrentPlayer();
    
    if (player.isAI()) {
      // AI ends its own turn after staying in jail
      this.scheduleAIEndTurn();
    } else {
      // Show End Turn for the human player (remote seats get the notice panel)
      this.hud.enableEndTurn();
    }
    this.broadcastStateIfHost();
  }
  
  handleJailDecision(data) {
    // In multiplayer as a client, send action to host
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        switch (data.action) {
          case 'roll':
            this.clientController.rollForJail();
            break;
          case 'pay':
            this.clientController.payJailFine();
            break;
          case 'use_card':
            this.clientController.useJailCard();
            break;
        }
      }
      return;
    }
    
    const player = this.gameState.getCurrentPlayer();
    
    switch (data.action) {
      case 'roll':
        // Roll for doubles
        if (!player.inJail) break;
        this.gameState.turnPhase = TURN_PHASES.PRE_ROLL;
        this.handleRollDice();
        break;
        
      case 'pay':
        // Pay $50 bail through GameState so its events fire (and the host
        // broadcasts the new state to every client)
        if (this.gameState.payJailBail()) {
          this.hud.showMessage(`${player.name} paid $50 bail`);
          this.hud.updateCurrentPlayerDisplay();
          this.hud.renderAllPlayers();
          this.gameState.turnPhase = TURN_PHASES.PRE_ROLL;
          
          if (player.isAI()) {
            this.playAITurn();
          } else {
            // Show roll button for the local human (remote seats get a notice)
            this.hud.showActionPanel('Your Turn', this.hud.getPreRollButtons());
          }
        } else if (player.isHuman()) {
          this.hud.showMessage('Not enough money to pay bail');
        }
        break;
        
      case 'use_card':
        // Use Get Out of Jail card (also emits player:leftJail)
        if (this.gameState.useJailCard()) {
          this.hud.showMessage(`${player.name} used a Get Out of Jail card`);
          this.hud.updateCurrentPlayerDisplay();
          this.hud.renderAllPlayers();
          this.gameState.turnPhase = TURN_PHASES.PRE_ROLL;
          
          if (player.isAI()) {
            this.playAITurn();
          } else {
            // Show roll button for human player
            this.hud.showActionPanel('Your Turn', this.hud.getPreRollButtons());
          }
        }
        break;
    }

    // The bail events already broadcast, but the HUD/phase settle just after
    // them - send one final snapshot
    this.broadcastStateIfHost();
  }

  // Property management (GameState returns true/false)
  onDebtResolved(data) {
    if (!this.gameState || this.gameState.phase === GAME_PHASES.GAME_OVER) {
      // game:over listener handles showing the win screen
      if (this.gameState?.phase === GAME_PHASES.GAME_OVER) {
        this.hud.hideActionPanel();
      }
      return;
    }
    // More debts may still be queued - the modal handles them; nothing to resume yet
    if (this.gameState.awaitingDebt) return;
    const player = this.gameState.getCurrentPlayer();
    // If the debtor went bankrupt, they can't take any more actions - advance
    // the turn for them, but ONLY if they were the current player. A bankrupt
    // non-current player (e.g. they owed rent from a card) must not skip
    // whoever is actually playing.
    if (data && data.bankrupt) {
      if (data.player && data.player.id === player.id) {
        this.handleEndTurn();
      } else {
        // Non-current player went bankrupt - resume the current turn
        this.resumeAfterDebt(player);
      }
      return;
    }
    // Otherwise the current player may be an AI whose turn was blocked by
    // the debt - resume it
    this.resumeAfterDebt(player);
  }

  // Continue the current player's turn after a human settled a debt
  resumeAfterDebt(player) {
    if (player.isAI() && !player.isBankrupt) {
      // An AI that rolled doubles and had to wait for the human's debt still
      // gets its extra roll - ending the turn here would skip it
      // Decide from the dice, not the phase: resolveDebt() leaves the phase
      // at POST_ROLL even when the extra roll is still owed
      if (this.gameState.lastDiceRoll?.isDoubles && !player.inJail) {
        this.gameState.turnPhase = TURN_PHASES.PRE_ROLL;
        this.playAITurn();
      } else {
        this.scheduleAIEndTurn();
      }
    } else {
      this.checkTurnComplete();
    }
  }

  handleBuildHouse(position) {
    // In multiplayer as a client, send action to host
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.buildHouse(position);
      }
      return;
    }
    
    const { name } = BOARD_SPACES[position];
    const ok = this.gameState.buyHouse(position);
    this.hud.showMessage(ok ? `Built on ${name}!` : `Can't build on ${name} right now`);
  }

  handleSellHouse(position) {
    // In multiplayer as a client, send action to host
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.sellHouse(position);
      }
      return;
    }
    
    const { name } = BOARD_SPACES[position];
    const groupSale = this.gameState.propertyManager.needsGroupSale(position);
    const ok = this.gameState.sellHouse(position);
    const done = groupSale
      ? `Bank is short of houses - sold every building in ${name}'s color group`
      : `Sold a building from ${name}`;
    this.hud.showMessage(ok ? done : `Can't sell from ${name} (sell evenly)`);
  }

  handleMortgage(position) {
    // In multiplayer as a client, send action to host
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.mortgage(position);
      }
      return;
    }
    
    const { name, mortgage } = BOARD_SPACES[position];
    const ok = this.gameState.mortgageProperty(position);
    this.hud.showMessage(ok ? `Mortgaged ${name} for $${mortgage}` : `Can't mortgage ${name}`);
  }

  handleUnmortgage(position) {
    // In multiplayer as a client, send action to host
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.unmortgage(position);
      }
      return;
    }
    
    const { name, mortgage } = BOARD_SPACES[position];
    const ok = this.gameState.unmortgageProperty(position);
    this.hud.showMessage(ok ? `Unmortgaged ${name} for $${Math.floor(mortgage * 1.1)}` : `Can't unmortgage ${name}`);
  }

  // Trading
  startTrade(fromPlayer, toPlayer) {
    this.tradeManager.createTrade(fromPlayer, toPlayer);
  }

  submitTrade() {
    // Online: send plain offer data to the host, which owns the pendingTrade
    if (this.isMultiplayer) {
      this.submitTradeOnline();
      return;
    }

    const result = this.tradeManager.submitTrade();
    if (!result.success) {
      this.hud.showMessage(result.reason);
      return;
    }

    const trade = result.trade;
    const toPlayer = trade.toPlayer;

    // If trading with AI, let AI decide
    if (toPlayer.isAI()) {
      const ai = this.aiPlayers.get(toPlayer.id);
      if (ai) {
        const decision = ai.evaluateTrade({
          from: trade.fromPlayer.id,
          to: toPlayer.id,
          give: trade.requesting, // What AI would give
          want: trade.offering    // What AI would receive
        });

        setTimeout(() => {
          // The trade may have been cancelled or replaced while waiting -
          // never apply a stale decision
          if (this.tradeManager.currentTrade !== trade) return;
          if (decision.accept) {
            this.acceptTrade(true);
          } else {
            this.rejectTrade(true);
            this.hud.showMessage(`${toPlayer.name} rejected the trade`);
          }
        }, 1500);
      }
    }
    // For human players, the TradeModal will show the review UI
  }

  /**
   * Online submit: build the plain offer payload ({ toPlayerIndex,
   * offering, requesting } - never Player objects) and hand it to the host.
   * The host takes the proposer's seat from the sender's player ID, so no
   * "from" field is sent.
   */
  submitTradeOnline() {
    const trade = this.tradeModal?.trade;
    if (!trade || !this.gameState) return;

    // Cheap local pre-check so obviously invalid offers never reach the host
    const validation = trade.isValid(this.gameState.propertyManager);
    if (!validation.valid) {
      this.hud.showMessage(validation.reason);
      return;
    }

    const payload = {
      toPlayerIndex: trade.toPlayer.id,
      offering: {
        properties: [...trade.offering.properties],
        money: trade.offering.money,
        jailCards: trade.offering.jailCards
      },
      requesting: {
        properties: [...trade.requesting.properties],
        money: trade.requesting.money,
        jailCards: trade.requesting.jailCards
      }
    };

    // The modal stays open until the next snapshot swaps it for the
    // "waiting" view - if the propose is lost the offer can simply be
    // submitted again.
    if (this.isHost) {
      this.hostController?.executeLocalAction('TRADE_PROPOSE', payload);
    } else {
      this.clientController?.proposeTrade(payload);
    }
  }

  cancelTrade() {
    if (this.isMultiplayer) {
      this.cancelTradeOnline();
      return;
    }
    this.tradeManager.cancelTrade();
  }

  cancelTradeOnline() {
    const pending = this.gameState?.pendingTrade;
    const isWaiting = this.tradeModal?.mode === 'pending' &&
                      pending &&
                      pending.fromPlayer === this.localPlayerIndex;
    if (isWaiting) {
      // Cancel an offer that is already on the table (carries its id)
      const id = pending.id;
      if (this.isHost) {
        this.hostController?.executeLocalAction('TRADE_CANCEL', { id });
      } else {
        this.clientController?.cancelTrade(id);
      }
      // Hide the waiting view; if the network cancel was lost the next
      // snapshot reopens it
      this.tradeModal?.hideIfPending();
      return;
    }
    // A locally built offer (create mode, before submit) only exists on this
    // screen - cancelling it just closes the modal.
    this.tradeModal?.hide();
  }

  acceptTrade(decidedByAI = false) {
    if (this.isMultiplayer) {
      this.respondTradeOnline('ACCEPT');
      return;
    }

    // Only the RESPONDER may accept. A human clicking Accept on their own
    // offer must never override the AI's pending decision.
    const trade = this.tradeManager.currentTrade;
    if (!decidedByAI && trade && trade.toPlayer.isAI()) return;

    const result = this.tradeManager.acceptTrade();
    if (result.success) {
      this.hud.showMessage('Trade completed!');
    } else {
      this.hud.showMessage(result.reason);
    }
  }

  rejectTrade(decidedByAI = false) {
    if (this.isMultiplayer) {
      this.respondTradeOnline('REJECT');
      return;
    }

    const trade = this.tradeManager.currentTrade;
    if (!decidedByAI && trade && trade.toPlayer.isAI()) return;

    const result = this.tradeManager.rejectTrade();
    if (result.success && !decidedByAI) {
      this.hud.showMessage('Trade rejected');
    }
  }

  /**
   * Online accept/reject: only the responder may send it, and it carries the
   * pending trade's id so a stale reply can never execute the wrong trade.
   * @param {'ACCEPT'|'REJECT'} action
   */
  respondTradeOnline(action) {
    const pending = this.gameState?.pendingTrade;
    if (!pending || pending.toPlayer !== this.localPlayerIndex) return;

    const id = pending.id;
    if (this.isHost) {
      this.hostController?.executeLocalAction(`TRADE_${action}`, { id });
    } else if (action === 'ACCEPT') {
      this.clientController?.acceptTrade(id);
    } else {
      this.clientController?.rejectTrade(id);
    }
  }

  /**
   * Rebuild the trade UI from the authoritative pendingTrade. Called on every
   * snapshot (clients) and after every host-side trade decision, and therefore
   * after a realtime reconnect as well: whatever happened while offline, the
   * next snapshot puts every screen back into a consistent state.
   */
  syncTradeModalFromState() {
    if (!this.isMultiplayer || !this.gameState) return;

    const trade = this.gameState.pendingTrade;
    if (!trade) {
      this.tradeModal?.hideIfPending();
    } else {
      this.tradeModal?.showPendingTrade(
        trade, this.gameState.players, this.localPlayerIndex
      );
    }
    // One trade at a time: the Trade button is greyed out while an offer
    // waits for a response
    this.propertyPanel?.setTradeBlocked?.(!!trade);

    // The host's HUD is event-driven (unlike clients, which re-render the
    // panel on every snapshot), so refresh it while a trade blocks roll/end
    // turn for the local seat.
    if (this.isHost) {
      const player = this.gameState.getCurrentPlayer();
      const pendingDecision = getPendingDecisionForLocal(
        this.gameState, this.localPlayerIndex
      );
      this.hud?.renderTurnPanel(player, this.gameState.turnPhase, { pendingDecision });
    }
  }

  // Check for game over
  checkGameOver() {
    const activePlayers = this.gameState.players.filter(p => !p.isBankrupt);
    
    if (activePlayers.length === 1) {
      this.showWinScreen(activePlayers[0]);
      return true;
    }
    
    return false;
  }

  showWinScreen(winner) {
    if (this.winScreenShown) return;
    this.winScreenShown = true;
    if (this.isMultiplayer) clearLastRoomCode();
    const fastMode = !!this.gameState?.fastMode;
    // Final ranking (Fast Mode: highest net worth wins and every player is
    // listed; classic games keep the old single-winner layout)
    const ranking = fastMode ? this.gameState.getFinalRanking() : [];
    const rankingHtml = ranking.map((entry, index) => `
      <div class="win-ranking-row${entry.player === winner ? ' winner-row' : ''}${entry.player.isBankrupt ? ' bankrupt-row' : ''}">
        <span class="win-rank">#${index + 1}</span>
        <span class="win-rank-name">${entry.player.getTokenEmoji()} ${entry.player.name}${entry.player.isBankrupt ? ' (bankrupt)' : ''}</span>
        <span class="win-rank-worth">$${entry.netWorth}</span>
      </div>
    `).join('');
    const worthLabel = fastMode ? 'Net Worth (cash + prices + buildings − debt)' : 'Final Net Worth';
    const statsHtml = buildWinStatsHtml(this.gameState.playerStats, this.gameState.players);
    const winScreen = document.createElement('div');
    winScreen.className = 'win-screen';
    winScreen.innerHTML = `
      <h1>🎉 GAME OVER! 🎉</h1>
      <div class="winner-token">${winner.getTokenEmoji()}</div>
      <div class="winner-name">${winner.name} WINS!</div>
      <div class="final-worth">${worthLabel}: $${fastMode
        ? this.gameState.calculateFastNetWorth(winner)
        : this.gameState.calculateNetWorth(winner)}</div>
      ${fastMode ? `<div class="win-ranking">${rankingHtml}</div>` : ''}
      ${statsHtml}
      <button class="action-btn primary" onclick="location.reload()">Play Again</button>
    `;
    document.body.appendChild(winScreen);
  }

  // Cleanup
  dispose() {
    this._stopHostWatcher();
    this.stopTurnTimerDriver();
    this.stopTurnTimerDisplay();
    if (this.popupFlushTimer) {
      clearTimeout(this.popupFlushTimer);
      this.popupFlushTimer = null;
    }
    this.pendingPopups = [];
    if (this.propertyRenderer) this.propertyRenderer.dispose();
    if (this.tokenRenderer) this.tokenRenderer.dispose();
    if (this.diceRenderer) this.diceRenderer.dispose();
    if (this.boardRenderer) this.boardRenderer.dispose();
    if (this.room) this.room.dispose();
    if (this.sceneManager) this.sceneManager.dispose();
    eventBus.clear();
  }
}

export default GameController;
