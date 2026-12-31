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
import { SaveModal } from '../ui/SaveModal.js';
import { SoundSettings } from '../ui/SoundSettings.js';
import { GraphicsSettings } from '../ui/GraphicsSettings.js';
import { audioManager } from '../audio/AudioManager.js';
import { AIPlayer } from '../ai/AIPlayer.js';
import { TURN_PHASES, PLAYER_TYPES, GAME_PHASES } from '../utils/Constants.js';
import eventBus from '../utils/EventBus.js';
import { delay } from '../utils/Helpers.js';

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
    
    // Multiplayer properties
    this.isMultiplayer = false;
    this.isHost = false;
    this.realtimeSync = null;
    this.hostController = null;
    this.clientController = null;
    this.presenceManager = null;
    this.roomId = null;
    
    this.init();
  }

  async init() {
    // Initialize UI
    this.setupScreen = new SetupScreen();
    this.createUI();
    
    // Listen for setup completion
    eventBus.on('setup:complete', (data) => this.startGame(data.players));
    
    // Listen for UI actions
    eventBus.on('ui:buyProperty', (data) => this.handleBuyProperty(data.position));
    eventBus.on('ui:auctionProperty', (data) => this.handleAuction(data.position));
    // Note: ui:endTurn is NOT needed - button click is handled by HUD.bindActions()
    
    // Listen for auction actions
    eventBus.on('ui:auctionBid', (data) => this.handleAuctionBid(data.playerId, data.amount));
    eventBus.on('ui:auctionPass', (data) => this.handleAuctionPass(data.playerId));
    
    // Listen for card acknowledgement
    eventBus.on('card:acknowledged', () => this.onCardAcknowledged());
    
    // Listen for jail decisions
    eventBus.on('ui:jailDecision', (data) => this.handleJailDecision(data));
    
    // Resume the turn after a human settles a debt (the current player may
    // be an AI whose end-turn was blocked, or the debtor themselves)
    eventBus.on('debt:resolved', (data) => this.onDebtResolved(data));

    // Show the win screen when the game ends mid-turn (e.g. a bankruptcy
    // leaves one active player) - GameState emits this from checkWinCondition
    eventBus.on('game:over', (data) => this.showWinScreen(data.winner));
    
    // Listen for property management actions
    eventBus.on('ui:buildHouse', (data) => this.handleBuildHouse(data.position));
    eventBus.on('ui:sellHouse', (data) => this.handleSellHouse(data.position));
    eventBus.on('ui:mortgage', (data) => this.handleMortgage(data.position));
    eventBus.on('ui:unmortgage', (data) => this.handleUnmortgage(data.position));
    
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
    
    // Save / load
    eventBus.on('ui:showLoadModal', () => this.openLoadModal());
  }

  // Build the 3D world (shared by new game and load game).
  // UI modals/panels are created once in createUI() - rebuilding them here
  // would duplicate DOM elements and event listeners.
  buildGameWorld() {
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
    this.boardRenderer = new BoardRenderer(this.sceneManager.scene);
    this.diceRenderer = new DiceRenderer(this.sceneManager.scene);
    this.tokenRenderer = new TokenRenderer(this.sceneManager.scene, this.boardRenderer);
    this.propertyRenderer = new PropertyRenderer(
      this.sceneManager.scene,
      this.boardRenderer,
      () => this.gameState
    );
    
    // Show game screen
    document.getElementById('game-screen').classList.add('active');
  }

  // Create all UI panels and modals (called once from init())
  createUI() {
    // Initialize HUD and UI panels
    this.hud = new HUD();
    this.hud.bindActions(
      () => this.handleUIDiceRoll(),
      () => this.handleEndTurn(),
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
    this.soundSettings = new SoundSettings();
    this.graphicsSettings = new GraphicsSettings();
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

  startGame(playerConfigs) {
    this.buildGameWorld();
    
    // Hide setup screen
    this.setupScreen.hide();
    
    // Initialize game state
    this.gameState = new GameState();
    
    // Initialize game state with players FIRST, so tokens are created
    this.gameState.initGame(playerConfigs);
    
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
    
    this.isMultiplayer = true;
    this.isHost = isHost;
    this.realtimeSync = realtimeSync;
    this.roomId = room.id;
    
    // Import network controllers
    const { HostController } = await import('../network/HostController.js');
    const { ClientController } = await import('../network/ClientController.js');
    const { PresenceManager } = await import('../network/PresenceManager.js');
    
    // Build the 3D world
    this.buildGameWorld();
    
    // Convert room players to game player configs
    const playerConfigs = players
      .sort((a, b) => a.player_index - b.player_index)
      .map(p => ({
        name: p.player_name,
        token: p.token,
        type: p.is_ai ? 'ai_medium' : (p.is_host && isHost ? 'human' : 'remote'),
        networkPlayerId: p.player_id
      }));
    
    // Initialize game state
    this.gameState = new GameState();
    
    if (isHost) {
      // Host initializes the game
      this.gameState.initGame(playerConfigs);
      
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
      
      // Start first turn
      this.startTurn();
      
    } else {
      // Client receives initial state from host
      if (initialState) {
        this.gameState.fromJSON(initialState);
      } else {
        // Wait for initial state if not provided
        this.gameState.initGame(playerConfigs);
      }
      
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
    }
    
    console.log(`Multiplayer game started as ${isHost ? 'HOST' : 'CLIENT'}`);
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
    
    // Build a fresh 3D world (also hides the setup screen)
    this.buildGameWorld();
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

  // Sync 3D tokens, houses, and HUD with the loaded game state
  syncLoadedVisuals() {
    // Place tokens at their saved positions
    this.gameState.players.forEach(player => {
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

  handleJailTurn(player) {
    if (player.isAI()) {
      // Show AI turn state in HUD
      this.hud.showAITurn(player);
      // AI makes jail decision
      const ai = this.aiPlayers.get(player.id);
      if (ai) {
        setTimeout(() => {
          const decision = ai.makeDecision('jail');
          this.handleJailDecision(decision);
        }, 1000);
      }
    } else {
      // Show jail modal for human player
      this.jailModal.show(player);
    }
  }

  async playAITurn() {
    const player = this.gameState.getCurrentPlayer();
    
    // Wait a moment for visual feedback
    await delay(1000);
    
    // Never roll on a human's behalf if the turn changed while waiting
    if (this.gameState.getCurrentPlayer() !== player) return;
    // Never roll while an unresolved debt modal is open
    if (this.gameState.awaitingDebt) return;
    
    // AI rolls dice
    this.handleRollDice();
  }

  // UI-triggered roll: only the current human player may roll
  handleUIDiceRoll() {
    const player = this.gameState.getCurrentPlayer();
    if (player.isAI()) return;
    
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
    
    const player = this.gameState.getCurrentPlayer();
    
    // Check turn phase to determine next action
    if (this.gameState.turnPhase === TURN_PHASES.POST_ROLL) {
      // Check if rolled doubles (can roll again) - never for a bankrupt player
      if (this.gameState.lastDiceRoll?.isDoubles && !player.inJail && !player.isBankrupt) {
        this.hud.showMessage('Doubles! Roll again!');
        this.gameState.turnPhase = TURN_PHASES.PRE_ROLL;
        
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
  }

  async handleAIDecision() {
    const player = this.gameState.getCurrentPlayer();
    const space = this.gameState.propertyManager.getSpaceData(player.position);
    
    await delay(500);
    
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
  }

  scheduleAIEndTurn() {
    const { currentPlayerIndex, turnNumber } = this.gameState;
    clearTimeout(this.aiEndTurnTimer);
    this.aiEndTurnTimer = setTimeout(async () => {
      if (this.gameState.currentPlayerIndex !== currentPlayerIndex ||
          this.gameState.turnNumber !== turnNumber) return;
      // AI builds houses on monopolies before ending its turn
      await this.runAIBuildPhase();
      if (this.gameState.currentPlayerIndex !== currentPlayerIndex ||
          this.gameState.turnNumber !== turnNumber) return;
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
      if (this.gameState.getCurrentPlayer() !== player) return;

      const space = this.gameState.propertyManager.getSpaceData(position);
      if (this.gameState.buyHouse(position)) {
        this.hud.showMessage(`${player.name} built on ${space.name}`, 2000);
      }
    }
  }

  handleEndTurn() {
    if (this.isAnimating) return;
    // Guard: only end the turn from POST_ROLL. Prevents duplicate triggers
    // (e.g., AI timeout + UI click) from skipping the next player's turn.
    if (this.gameState.turnPhase !== TURN_PHASES.POST_ROLL) return;
    if (this.gameState.awaitingDebt) return; // debt modal must be resolved
    
    // In multiplayer as a client, send action to host instead of executing locally
    if (this.isMultiplayer && !this.isHost) {
      if (this.clientController) {
        this.clientController.endTurn();
      }
      return;
    }
    
    this.gameState.endTurn();
    this.startTurn();
  }

  // Jail decision handling
  onStayInJail() {
    const player = this.gameState.getCurrentPlayer();
    
    if (player.isAI()) {
      // AI ends its own turn after staying in jail
      this.scheduleAIEndTurn();
    } else {
      // Show End Turn for human player
      this.hud.enableEndTurn();
    }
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
        this.gameState.turnPhase = TURN_PHASES.PRE_ROLL;
        this.handleRollDice();
        break;
        
      case 'pay':
        // Pay $50 bail
        if (player.money >= 50) {
          player.removeMoney(50);
          player.releaseFromJail();
          this.hud.showMessage(`${player.name} paid $50 bail`);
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
        
      case 'use_card':
        // Use Get Out of Jail card
        if (player.getOutOfJailCards > 0) {
          player.useGetOutOfJailCard();
          player.releaseFromJail();
          this.hud.showMessage(`${player.name} used a Get Out of Jail card`);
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

  cancelTrade() {
    this.tradeManager.cancelTrade();
  }

  acceptTrade(decidedByAI = false) {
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
    const trade = this.tradeManager.currentTrade;
    if (!decidedByAI && trade && trade.toPlayer.isAI()) return;

    const result = this.tradeManager.rejectTrade();
    if (result.success && !decidedByAI) {
      this.hud.showMessage('Trade rejected');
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
    const winScreen = document.createElement('div');
    winScreen.className = 'win-screen';
    winScreen.innerHTML = `
      <h1>🎉 GAME OVER! 🎉</h1>
      <div class="winner-token">${winner.getTokenEmoji()}</div>
      <div class="winner-name">${winner.name} WINS!</div>
      <div class="final-worth">Final Net Worth: $${this.gameState.calculateNetWorth(winner)}</div>
      <button class="action-btn primary" onclick="location.reload()">Play Again</button>
    `;
    document.body.appendChild(winScreen);
  }

  // Cleanup
  dispose() {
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
