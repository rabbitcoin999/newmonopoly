// Card Popup UI for Chance and Community Chest cards

import { TOKENS } from '../utils/Constants.js';
import eventBus from '../utils/EventBus.js';

export class CardPopup {
  constructor() {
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
    eventBus.on('card:drawn', (data) => this.showCard(data));
    
    this.okBtn.addEventListener('click', () => this.hide());
  }

  showCard(data) {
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
    
    // Auto-hide after delay for AI players
    if (player.isAI()) {
      setTimeout(() => this.hide(), 2000);
    }
  }

  show() {
    this.popup.classList.remove('hidden');
  }

  hide() {
    this.popup.classList.add('hidden');
    eventBus.emit('card:acknowledged');
  }
}

export default CardPopup;
