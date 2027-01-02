// Heads-Up Display for game info

import { TOKENS, DICE_FACES, getPlayerColor, TURN_PHASES, FAST_MODE } from '../utils/Constants.js';
import { formatMoney } from '../utils/Helpers.js';
import { isValidReaction, canSendReaction, REACTION_COOLDOWN_MS, REACTION_DISPLAY_MS } from '../utils/Reactions.js';
import { ROUND_EVENT_LABELS } from '../core/roundEvents.js';
import eventBus from '../utils/EventBus.js';

export class HUD {
  constructor() {
    this.currentPlayerInfo = document.getElementById('current-player-info');
    this.turnInfo = document.getElementById('turn-info');
    this.turnTimerEl = document.getElementById('turn-timer');
    this.roundEventEl = document.getElementById('round-event');
    this.allPlayers = document.getElementById('all-players');
    this.diceDisplay = document.getElementById('dice-display');
    this.actionPanel = document.getElementById('action-panel');
    this.actionTitle = document.getElementById('action-title');
    this.actionButtons = document.getElementById('action-buttons');
    this.messageDisplay = document.getElementById('message-display');
    this.messageText = document.getElementById('message-text');
    this.reactionButton = document.getElementById('reaction-btn');
    this.reactionPopover = document.getElementById('reaction-popover');

    this.currentPlayer = null;
    this.players = [];
    this.isMultiplayer = false;
    this.fastMode = false;
    this.connectionStatuses = new Map(); // playerId -> status

    // Quick reactions (online games): seat id -> { emoji, timer }
    this.reactions = new Map();
    this.reactionDisplayMs = REACTION_DISPLAY_MS;
    this.reactionCooldownMs = REACTION_COOLDOWN_MS;
    this.lastReactionSentAt = null;

    this.setupEventListeners();
    this.setupReactions();
  }

  setupEventListeners() {
    // Listen for game events
    eventBus.on('game:started', (data) => this.onGameStarted(data));
    eventBus.on('turn:started', (data) => this.onTurnStarted(data));
    eventBus.on('turn:ended', (data) => this.onTurnEnded(data));
    eventBus.on('dice:rolled', (data) => this.onDiceRolled(data));
    eventBus.on('player:moneyChanged', (data) => this.onMoneyChanged(data));
    eventBus.on('player:moved', (data) => this.onPlayerMoved(data));
    eventBus.on('property:unowned', (data) => this.onPropertyUnowned(data));
    eventBus.on('player:sentToJail', (data) => this.showMessage(`${data.player.name} was sent to Jail!`));
    // NOTE: the rent/tax toasts are shown by GameController once the dice and
    // token animation is visible (they fire mid-walk and would be gone by the
    // time the token lands)
    eventBus.on('player:bankrupt', (data) => {
      const to = data.creditor ? ` Property goes to ${data.creditor.name}.` : ' Assets return to the bank.';
      this.showMessage(`💀 ${data.player.name} is bankrupt!${to}`, 4000);
      // The estate cash moves without a dedicated display event on some
      // paths - refresh so the creditor's new balance shows immediately
      this.updateCurrentPlayerDisplay();
      this.renderAllPlayers();
    });

    // Passing GO pays the game's salary - some paths announce it through
    // this event alone, so refresh the money displays here too
    eventBus.on('player:passedGo', (data) => {
      const amount = data?.amount;
      if (typeof amount === 'number') {
        this.showMessage(`${data.player.name} passed GO! Collect $${amount}`);
      } else {
        this.showMessage(`${data.player.name} passed GO! Collect $${this.fastMode ? FAST_MODE.GO_SALARY : 200}`);
      }
      this.updateCurrentPlayerDisplay();
      this.renderAllPlayers();
    });

    // Board notices replayed from a multiplayer snapshot (buys, jail, GO
    // salary, buildings, mortgages). The host toasts these from its own
    // controller paths - this listener only fires on clients.
    eventBus.on('game:notice', (data) => this.showMessage(data.message, 3000));

    // Trading moves money without player:moneyChanged events - refresh the
    // money displays when a trade's assets change hands
    eventBus.on('trade:executed', () => {
      this.updateCurrentPlayerDisplay();
      this.renderAllPlayers();
    });

    // Trade notices (host emits these locally; clients replay them from the
    // snapshot event log). Players directly involved get the trade modal too.
    eventBus.on('trade:proposed', (data) => {
      this.showMessage(`🤝 ${data.fromName} proposes a trade to ${data.toName}...`, 3000);
    });
    eventBus.on('trade:resolved', (data) => {
      const messages = {
        accepted: `✅ Trade between ${data.fromName} and ${data.toName} accepted!`,
        rejected: `❌ ${data.toName} rejected ${data.fromName}'s trade`,
        cancelled: `🚫 Trade between ${data.fromName} and ${data.toName} cancelled`,
        expired: `⏰ ${data.fromName}'s trade offer expired`
      };
      this.showMessage(messages[data.result] || `Trade between ${data.fromName} and ${data.toName} is off`, 3000);
    });
    
    // Multiplayer connection events
    eventBus.on('multiplayer:playerDisconnected', (data) => {
      this.connectionStatuses.set(data.playerId, 'disconnected');
      this.renderAllPlayers();
      this.showMessage(`⚠️ A player disconnected...`, 3000);
    });
    
    eventBus.on('multiplayer:playerReconnected', (data) => {
      this.connectionStatuses.set(data.playerId, 'connected');
      this.renderAllPlayers();
      this.showMessage(`✅ Player reconnected!`, 2000);
    });
    
    eventBus.on('multiplayer:aiTakeover', (data) => {
      this.connectionStatuses.set(data.playerId, 'ai-takeover');
      this.renderAllPlayers();
      this.showMessage(`🤖 AI is taking over for a disconnected player`, 3000);
    });

    // Turn timer countdown (online games with the host's timer enabled).
    // Display only: the host is the one enforcing the timeout.
    eventBus.on('turnTimer:tick', (snapshot) => this.renderTurnTimer(snapshot));

    // Active random round event badge (Fast Mode only) - display only
    eventBus.on('roundEvent:update', (data) => this.renderRoundEvent(data));
  }

  /**
   * Show the active round event in the HUD (e.g. "💰 Rent ×3"), hidden when
   * no event is running or the option is off.
   * @param {{type: string}|null} data
   */
  renderRoundEvent(data) {
    if (!this.roundEventEl) return;
    const label = data?.type ? ROUND_EVENT_LABELS[data.type] : null;
    if (!label) {
      this.roundEventEl.classList.add('hidden');
      this.roundEventEl.textContent = '';
      return;
    }
    this.roundEventEl.textContent = label;
    this.roundEventEl.classList.remove('hidden');
  }

  /**
   * Render the visible countdown: "⏱ 12s" while running (red under 10s),
   * frozen while the host paused it (animations/auctions), hidden when the
   * timer is off or nobody is timed (AI turns).
   * @param {{seconds: number, running: boolean, secondsLeft: number|null}|null} snapshot
   */
  renderTurnTimer(snapshot) {
    if (!this.turnTimerEl) return;
    const secondsLeft = snapshot?.secondsLeft;
    if (!snapshot?.seconds || secondsLeft == null) {
      this.turnTimerEl.classList.add('hidden');
      this.turnTimerEl.textContent = '';
      return;
    }
    const left = Math.max(0, Math.ceil(secondsLeft));
    this.turnTimerEl.textContent = snapshot.running
      ? `⏱ ${left}s`
      : `⏱ ${left}s ⏸`;
    this.turnTimerEl.classList.remove('hidden');
    this.turnTimerEl.classList.toggle('low', snapshot.running && left <= 10);
  }

  // === Quick reactions (online games) ===

  /** Wire the 😀 button and the fixed 6-emoji popover. */
  setupReactions() {
    if (!this.reactionButton || !this.reactionPopover) return;

    this.reactionButton.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.reactionButton.disabled) return;
      this.reactionPopover.classList.toggle('hidden');
    });

    // Clicking anywhere else closes the picker (same pattern as the
    // graphics/camera/sound popovers)
    document.addEventListener('click', (e) => {
      if (!this.reactionPopover.classList.contains('hidden') &&
          !this.reactionPopover.contains(e.target) && e.target !== this.reactionButton) {
        this.reactionPopover.classList.add('hidden');
      }
    });

    this.reactionPopover.querySelectorAll('.reaction-option').forEach(btn => {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.emoji;
        this.reactionPopover.classList.add('hidden');
        if (!isValidReaction(emoji)) return; // no free text, ever
        const now = performance.now();
        if (!canSendReaction(now, this.lastReactionSentAt, this.reactionCooldownMs)) return;
        this.lastReactionSentAt = now;
        this.applyReactionCooldown();
        eventBus.emit('ui:reaction', { emoji });
      });
    });
  }

  /** Visual cooldown: the picker button is greyed out until sending is allowed again. */
  applyReactionCooldown() {
    if (!this.reactionButton) return;
    this.reactionButton.disabled = true;
    clearTimeout(this.reactionCooldownTimer);
    this.reactionCooldownTimer = setTimeout(() => {
      this.reactionButton.disabled = false;
    }, this.reactionCooldownMs);
  }

  /**
   * Show a reaction bubble next to a player's name for 3 seconds. Display
   * only - and only the six fixed emojis are ever rendered (no free text).
   * @param {number} playerId seat id
   * @param {string} emoji
   */
  showReaction(playerId, emoji) {
    if (!isValidReaction(emoji)) return;
    const existing = this.reactions.get(playerId);
    if (existing) clearTimeout(existing.timer);

    const entry = { emoji };
    entry.timer = setTimeout(() => this.expireReaction(playerId, entry), this.reactionDisplayMs);
    this.reactions.set(playerId, entry);
    this.renderAllPlayers();
  }

  /**
   * Expire a reaction bubble when its display window ends. A newer reaction
   * (which replaced the entry meanwhile) is left alone.
   */
  expireReaction(playerId, entry) {
    if (this.reactions.get(playerId) !== entry) return;
    this.reactions.delete(playerId);
    this.renderAllPlayers();
  }

  onGameStarted(data) {
    this.players = data.players;
    this.isMultiplayer = data.isMultiplayer || false;
    this.renderAllPlayers();
  }

  onTurnStarted(data) {
    this.currentPlayer = data.player;
    this.updateCurrentPlayerDisplay();
    this.updateTurnInfo(data.turnNumber);
    this.updateAllPlayersHighlight();
    this.renderTurnPanel(data.player);
  }

  onTurnEnded(data) {
    this.hideActionPanel();
  }

  onDiceRolled(data) {
    this.updateDiceDisplay(data.roll.die1, data.roll.die2);
    
    if (data.roll.isDoubles) {
      this.showMessage(`${data.player.name} rolled doubles! (${data.roll.total})`);
    }
  }

  onMoneyChanged(data) {
    this.updateCurrentPlayerDisplay();
    this.renderAllPlayers();
  }

  onPlayerMoved(data) {
    // Update displays after movement
    this.updateCurrentPlayerDisplay();
  }

  onPropertyUnowned(data) {
    // Hide action panel - PropertyPopup handles buy/auction for the local player
    // AI players don't need UI, and a remote player's decision happens on
    // their own screen
    if (data.player.isHuman()) {
      this.hideActionPanel();
    } else if (data.player.isRemote()) {
      this.showWaitingTurn(data.player);
    }
  }

  updateCurrentPlayerDisplay() {
    if (!this.currentPlayer) return;
    
    const tokenInfo = TOKENS[this.currentPlayer.token];
    const color = getPlayerColor(this.currentPlayer.id);
    
    this.currentPlayerInfo.innerHTML = `
      <div class="player-name"><span class="player-color-dot" style="background:${color.css}" title="Player ${this.currentPlayer.id + 1}"></span>${this.currentPlayer.name}</div>
      <div class="player-money">${formatMoney(this.currentPlayer.money)}</div>
      <div class="player-token">${tokenInfo ? tokenInfo.emoji : '?'}</div>
    `;
  }

  updateTurnInfo(turnNumber) {
    const turnNumberEl = this.turnInfo.querySelector('.turn-number');
    if (!turnNumberEl) return;
    if (this.fastMode) {
      const round = Math.min(turnNumber, FAST_MODE.ROUNDS);
      turnNumberEl.textContent = `Round ${round} / ${FAST_MODE.ROUNDS}`;
    } else {
      turnNumberEl.textContent = `Turn ${turnNumber}`;
    }
  }

  /** Fast Mode changes the turn panel (Round X / 20) and the GO toast. */
  setFastMode(on) {
    this.fastMode = !!on;
  }

  updateDiceDisplay(die1, die2) {
    const dice = this.diceDisplay.querySelectorAll('.die');
    if (dice.length >= 2) {
      dice[0].textContent = DICE_FACES[die1 - 1] || '⚀';
      dice[1].textContent = DICE_FACES[die2 - 1] || '⚀';
    }
  }

  startDiceRollAnimation() {
    const dice = this.diceDisplay.querySelectorAll('.die');
    dice.forEach(die => die.classList.add('rolling'));
  }

  stopDiceRollAnimation() {
    const dice = this.diceDisplay.querySelectorAll('.die');
    dice.forEach(die => die.classList.remove('rolling'));
  }

  renderAllPlayers() {
    this.allPlayers.innerHTML = this.players.map(player => {
      const tokenInfo = TOKENS[player.token];
      const color = getPlayerColor(player.id);
      const isCurrent = this.currentPlayer && player.id === this.currentPlayer.id;
      const statusClass = player.isBankrupt ? 'bankrupt' : (isCurrent ? 'current' : '');
      
      // Connection status indicator for multiplayer
      let connectionIndicator = '';
      if (this.isMultiplayer && player.networkPlayerId) {
        const connStatus = this.connectionStatuses.get(player.networkPlayerId) || 'connected';
        connectionIndicator = `<span class="connection-status ${connStatus}" title="${connStatus}"></span>`;
      }
      
      // Quick reaction: overlaid on the token icon (absolute, takes no
      // layout space) so the name and money never shift, even on 360px phones
      const reaction = this.reactions.get(player.id);

      return `
        <div class="player-row ${statusClass}">
          <span class="name">
            <span class="player-color-dot" style="background:${color.css}" title="Player ${player.id + 1}"></span>
            <span class="player-token-anchor">
              <span>${tokenInfo ? tokenInfo.emoji : '?'}</span>${reaction ? `<span class="player-reaction" title="Reaction">${reaction.emoji}</span>` : ''}
            </span>
            ${player.name}
          </span>
          ${connectionIndicator}
          <span class="money">${player.isBankrupt ? 'Bankrupt' : formatMoney(player.money)}</span>
        </div>
      `;
    }).join('');
  }
  
  /**
   * Set multiplayer mode and update players with network IDs
   */
  setMultiplayerMode(isMultiplayer, players) {
    this.isMultiplayer = isMultiplayer;
    if (players) {
      // Update players with network player IDs
      this.players = players;
    }
    // Quick reactions are an online-game feature only
    this.reactionButton?.classList.toggle('hidden', !isMultiplayer);
    if (!isMultiplayer) this.reactionPopover?.classList.add('hidden');
    this.renderAllPlayers();
  }

  updateAllPlayersHighlight() {
    this.renderAllPlayers();
  }

  getPreRollButtons() {
    return `
      <button id="roll-dice-btn" class="action-btn primary">Roll Dice</button>
      <button id="end-turn-btn" class="action-btn" disabled>End Turn</button>
    `;
  }

  getPostRollButtons() {
    return `
      <button id="roll-dice-btn" class="action-btn" disabled>Roll Dice</button>
      <button id="end-turn-btn" class="action-btn primary">End Turn</button>
    `;
  }

  // Neither button works: shown while somebody else decides
  getDisabledButtons() {
    return `
      <button id="roll-dice-btn" class="action-btn" disabled>Roll Dice</button>
      <button id="end-turn-btn" class="action-btn" disabled>End Turn</button>
    `;
  }

  // During an AI's turn, disable human controls so clicks can't
  // interfere with the AI's automated decisions
  showAITurn(player) {
    this.showActionPanel(`${player.name} (AI) is thinking...`, this.getDisabledButtons(), { force: true });
  }

  // A human playing from another browser is deciding: name them, controls off
  showWaitingTurn(player) {
    this.showActionPanel(`${player.name}'s Turn`, this.getDisabledButtons(), { force: true });
  }

  /**
   * Draw the action panel for whoever is on turn. Used whenever the panel is
   * rebuilt from state (a network game, a load, a reconnect).
   * @param {Player} player the player whose turn it is
   * @param {string} [turnPhase] POST_ROLL shows "End Turn" instead of "Roll Dice"
   * @param {Object} [options]
   * @param {'buy'|'auction'|'debt'|'jail'|'trade'|null} [options.pendingDecision]
   *   a prompt is still waiting for this human's answer: keep both buttons disabled
   */
  renderTurnPanel(player, turnPhase = null, options = {}) {
    if (!player) return;
    this.currentPlayer = player;

    if (player.isAI()) {
      this.showAITurn(player);
    } else if (!player.isHuman()) {
      this.showWaitingTurn(player);
    } else if (options.pendingDecision) {
      this.showActionPanel('Your Turn', this.getDisabledButtons(), { force: true });
    } else if (turnPhase === TURN_PHASES.POST_ROLL) {
      this.enableEndTurn();
    } else {
      this.showActionPanel('Your Turn', this.getPreRollButtons());
    }
  }

  /**
   * @param {Object} [options]
   * @param {boolean} [options.force] write the panel as given, skipping the
   *   "not your turn" override. Only for panels that are already read-only.
   */
  showActionPanel(title, buttonsHtml, options = {}) {
    const player = this.currentPlayer;
    // In a network game only the player on turn may act. On every other screen
    // the panel becomes a disabled "<name>'s Turn" notice, so a stray click can
    // never act on somebody else's behalf.
    if (!options.force && this.isMultiplayer && player && !player.isHuman()) {
      this.actionTitle.textContent = `${player.name}'s Turn`;
      this.actionButtons.innerHTML = this.getDisabledButtons();
      this.actionPanel.classList.remove('hidden');
      return;
    }

    this.actionTitle.textContent = title;
    this.actionButtons.innerHTML = buttonsHtml;
    this.actionPanel.classList.remove('hidden');
  }

  hideActionPanel() {
    this.actionPanel.classList.add('hidden');
  }

  enableEndTurn() {
    this.showActionPanel('Turn Complete', this.getPostRollButtons());
    // Note: Button click is handled by bindActions() event delegation
  }

  showMessage(text, duration = 2000) {
    this.messageText.textContent = text;
    this.messageDisplay.classList.remove('hidden');
    
    clearTimeout(this.messageTimer); // don't let an older message cut this one short
    this.messageTimer = setTimeout(() => {
      this.messageDisplay.classList.add('hidden');
    }, duration);
  }

  // Bind action buttons to game controller
  bindActions(onRollDice, onEndTurn, onSaveClick) {
    document.addEventListener('click', (e) => {
      if (e.target.id === 'roll-dice-btn' && !e.target.disabled) {
        onRollDice();
      } else if (e.target.id === 'end-turn-btn' && !e.target.disabled) {
        onEndTurn();
      } else if (e.target.id === 'save-game-btn' && !e.target.disabled) {
        onSaveClick?.();
      }
    });
  }
}

export default HUD;
