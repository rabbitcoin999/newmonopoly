// Game Setup Screen Handler

import { TOKENS, PLAYER_TYPES } from '../utils/Constants.js';
import { SaveManager } from '../core/SaveManager.js';
import eventBus from '../utils/EventBus.js';

export class SetupScreen {
  constructor() {
    this.container = document.getElementById('setup-screen');
    this.playersConfig = document.getElementById('players-config');
    this.startButton = document.getElementById('start-game');
    this.continueButton = document.getElementById('continue-game');
    this.multiplayerButton = document.getElementById('online-multiplayer-btn');
    this.countButtons = document.querySelectorAll('.count-buttons button');
    this.fastModeCheckbox = document.getElementById('fast-mode-checkbox');
    this.randomEventsCheckbox = document.getElementById('random-events-checkbox');

    this.playerCount = 4;
    this.usedTokens = new Set();
    this.saveManager = new SaveManager();

    this.init();
  }

  init() {
    // Player count buttons
    this.countButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        this.countButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.playerCount = parseInt(btn.dataset.count);
        this.renderPlayerSlots();
      });
    });

    // Start button
    this.startButton.addEventListener('click', () => this.startGame());

    // Continue button - opens the load modal (handled by GameController)
    if (this.saveManager.hasAnySave()) {
      this.continueButton.classList.remove('hidden');
      this.continueButton.addEventListener('click', () => {
        eventBus.emit('ui:showLoadModal');
      });
    }

    // Online multiplayer button
    if (this.multiplayerButton) {
      this.multiplayerButton.addEventListener('click', () => {
        this.hide();
        eventBus.emit('ui:showMultiplayer');
      });
    }

    // Initial render
    this.renderPlayerSlots();
  }

  renderPlayerSlots() {
    this.playersConfig.innerHTML = '';
    this.usedTokens.clear();
    
    const tokenKeys = Object.keys(TOKENS);
    
    for (let i = 0; i < this.playerCount; i++) {
      const slot = document.createElement('div');
      slot.className = 'player-slot';
      slot.dataset.index = i;
      
      // Default token for this slot
      const defaultToken = tokenKeys[i % tokenKeys.length];
      this.usedTokens.add(defaultToken);
      
      slot.innerHTML = `
        <span style="font-size: 1.2rem; min-width: 30px;">${i + 1}.</span>
        <input type="text" id="player-name-${i}" name="player-name-${i}" aria-label="Player ${i + 1} name" placeholder="Player ${i + 1}" value="Player ${i + 1}" data-field="name">
        <select class="token-select" id="player-token-${i}" name="player-token-${i}" aria-label="Player ${i + 1} token" data-field="token">
          ${this.renderTokenOptions(defaultToken)}
        </select>
        <select id="player-type-${i}" name="player-type-${i}" aria-label="Player ${i + 1} type" data-field="type">
          <option value="${PLAYER_TYPES.HUMAN}">Human</option>
          <option value="${PLAYER_TYPES.AI_EASY}" ${i > 0 ? 'selected' : ''}>AI Easy</option>
          <option value="${PLAYER_TYPES.AI_MEDIUM}">AI Medium</option>
          <option value="${PLAYER_TYPES.AI_HARD}">AI Hard</option>
          <option value="${PLAYER_TYPES.AI_EXPERT}">AI Expert</option>
        </select>
      `;
      
      // Set first player as human, others as AI
      if (i === 0) {
        slot.querySelector('[data-field="type"]').value = PLAYER_TYPES.HUMAN;
      }
      
      // Token change listener
      const tokenSelect = slot.querySelector('.token-select');
      tokenSelect.addEventListener('change', (e) => this.onTokenChange(e, i));
      
      this.playersConfig.appendChild(slot);
    }
  }

  renderTokenOptions(selectedToken) {
    return Object.entries(TOKENS).map(([key, token]) => {
      const disabled = this.usedTokens.has(key) && key !== selectedToken ? 'disabled' : '';
      const selected = key === selectedToken ? 'selected' : '';
      return `<option value="${key}" ${selected} ${disabled}>${token.emoji} ${token.name}</option>`;
    }).join('');
  }

  onTokenChange(event, playerIndex) {
    const newToken = event.target.value;
    const slots = this.playersConfig.querySelectorAll('.player-slot');
    
    // Find old token for this slot
    this.usedTokens.clear();
    
    // Recalculate used tokens
    slots.forEach((slot, i) => {
      const tokenSelect = slot.querySelector('.token-select');
      if (tokenSelect.value) {
        this.usedTokens.add(tokenSelect.value);
      }
    });
    
    // Update all token selects
    slots.forEach((slot, i) => {
      const tokenSelect = slot.querySelector('.token-select');
      const currentValue = tokenSelect.value;
      tokenSelect.innerHTML = this.renderTokenOptions(currentValue);
    });
  }

  getPlayerConfigs() {
    const configs = [];
    const slots = this.playersConfig.querySelectorAll('.player-slot');
    
    slots.forEach((slot, index) => {
      configs.push({
        name: slot.querySelector('[data-field="name"]').value || `Player ${index + 1}`,
        token: slot.querySelector('[data-field="token"]').value,
        type: slot.querySelector('[data-field="type"]').value
      });
    });
    
    return configs;
  }

  startGame() {
    const configs = this.getPlayerConfigs();

    // Validate unique tokens
    const tokens = configs.map(c => c.token);
    if (new Set(tokens).size !== tokens.length) {
      alert('Each player must have a unique token!');
      return;
    }

    // Hide setup screen
    this.hide();

    // Emit start event
    eventBus.emit('setup:complete', {
      players: configs,
      fastMode: !!this.fastModeCheckbox?.checked,
      randomEvents: !!this.randomEventsCheckbox?.checked
    });
  }

  show() {
    this.container.classList.add('active');
  }

  hide() {
    this.container.classList.remove('active');
  }
}

export default SetupScreen;
