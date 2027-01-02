// Card Popup UI for Chance and Community Chest cards

import { TOKENS } from '../utils/Constants.js';
import eventBus from '../utils/EventBus.js';

export class CardPopup {
  constructor() {
    this.queue = [];
    this.autoHideTimer = null;
    this.createPopup();
    this.setupEventListeners();
  }

  createPopup() {
    this.popup = document.createElement('div');
    this.popup.id = 'card-popup';
    this.popup.className = 'modal hidden';
    this.popup.innerHTML = `
      <div class="modal-content card-popup-content">
        <div id="card-type-label" class="card-type-label">CHANCE</div>
        <div id="card-icon" class="card-icon">❓</div>
        <div id="card-text" class="card-text"></div>
        <button id="card-ok-btn" class="action-btn primary">OK</button>
      </div>
    `;
    
    document.body.appendChild(this.popup);
    
    this.typeLabel = document.getElementById('card-type-label');
    this.cardIcon = document.getElementById('card-icon');
    this.cardText = document.getElementById('card-text');
    this.okBtn = document.getElementById('card-ok-btn');
  }

  setupEventListeners() {
    // NOTE: the show call for 'card:drawn' lives in GameController so the
    // popup can be held until the dice/token animation is visible.

    this.okBtn.addEventListener('click', () => this.hide());
  }

  showCard(data) {
    // A card can move you onto another card space: show them one at a time
    if (!this.popup.classList.contains('hidden')) {
      this.queue.push(data);
      return;
    }
    const { player, card, type } = data;
    
    // Set card type styling
    if (type === 'chance') {
      this.popup.querySelector('.card-popup-content').style.borderColor = '#ff6600';
      this.typeLabel.textContent = 'CHANCE';
      this.typeLabel.style.background = '#ff6600';
      this.cardIcon.textContent = '❓';
    } else {
      this.popup.querySelector('.card-popup-content').style.borderColor = '#0066ff';
      this.typeLabel.textContent = 'COMMUNITY CHEST';
      this.typeLabel.style.background = '#0066ff';
      this.cardIcon.textContent = '📦';
    }
    
    // Set card text
    this.cardText.textContent = card.text;
    
    // Show popup
    this.show();
    
    // Auto-hide after delay for players who are not deciding at this screen
    // (an AI, or a human on another browser - their own view shows the card)
    if (!player.isHuman()) {
      this.autoHideTimer = setTimeout(() => this.hide(), 2000);
    }
  }

  show() {
    this.popup.classList.remove('hidden');
  }

  hide() {
    clearTimeout(this.autoHideTimer);
    if (this.popup.classList.contains('hidden')) return;
    this.popup.classList.add('hidden');

    const next = this.queue.shift();
    if (next) {
      this.showCard(next);
      return;
    }
    eventBus.emit('card:acknowledged');
  }
}

export default CardPopup;
