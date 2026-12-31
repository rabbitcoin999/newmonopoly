// Heads-Up Display for game info

import { TOKENS, DICE_FACES, getPlayerColor } from '../utils/Constants.js';
import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

export class HUD {
  constructor() {
    this.currentPlayerInfo = document.getElementById('current-player-info');
    this.turnInfo = document.getElementById('turn-info');
    this.allPlayers = document.getElementById('all-players');
    this.diceDisplay = document.getElementById('dice-display');
    this.actionPanel = document.getElementById('action-panel');
    this.actionTitle = document.getElementById('action-title');
    this.actionButtons = document.getElementById('action-buttons');
    this.messageDisplay = document.getElementById('message-display');
    this.messageText = document.getElementById('message-text');
    
    this.currentPlayer = null;
    this.players = [];
    this.isMultiplayer = false;
    this.connectionStatuses = new Map(); // playerId -> status
    
    this.setupEventListeners();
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
    eventBus.on('player:passedGo', (data) => this.showMessage(`${data.player.name} passed GO! Collect $200`));
    eventBus.on('player:sentToJail', (data) => this.showMessage(`${data.player.name} was sent to Jail!`));
    eventBus.on('rent:paid', (data) => this.showMessage(`${data.payer.name} paid $${data.amount} rent to ${data.owner.name}`));
    eventBus.on('tax:paid', (data) => this.showMessage(`${data.player.name} paid ${formatMoney(data.amount)} in taxes`));
    eventBus.on('player:bankrupt', (data) => {
      const to = data.creditor ? ` Property goes to ${data.creditor.name}.` : ' Assets return to the bank.';
      this.showMessage(`💀 ${data.player.name} is bankrupt!${to}`, 4000);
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
    this.showActionPanel('Your Turn', this.getPreRollButtons());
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
    // Hide action panel - PropertyPopup handles buy/auction for human players
    // AI players don't need UI
    if (!data.player.isAI()) {
      this.hideActionPanel();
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
    if (turnNumberEl) {
      turnNumberEl.textContent = `Turn ${turnNumber}`;
    }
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
      
      return `
        <div class="player-row ${statusClass}">
          <span class="name">
            <span class="player-color-dot" style="background:${color.css}" title="Player ${player.id + 1}"></span>
            <span>${tokenInfo ? tokenInfo.emoji : '?'}</span>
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

  // During an AI's turn, disable human controls so clicks can't
  // interfere with the AI's automated decisions
  showAITurn(player) {
    this.showActionPanel(`${player.name} (AI) is thinking...`, `
      <button id="roll-dice-btn" class="action-btn" disabled>Roll Dice</button>
      <button id="end-turn-btn" class="action-btn" disabled>End Turn</button>
    `);
  }

  showActionPanel(title, buttonsHtml) {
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
