// Jail Decision Modal UI

import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

export class JailModal {
  constructor() {
    this.createModal();
    this.isActive = false;
    this.player = null;
    
    this.setupEventListeners();
  }

  createModal() {
    this.modal = document.createElement('div');
    this.modal.id = 'jail-modal';
    this.modal.className = 'modal hidden';
    this.modal.innerHTML = `
      <div class="modal-content jail-content">
        <h2>🔒 IN JAIL</h2>
        <div class="jail-icon">🚔</div>
        <p class="jail-message" id="jail-message">You are in jail!</p>
        <p class="jail-turns" id="jail-turns"></p>
        
        <div class="jail-options">
          <button id="jail-roll-btn" class="action-btn">🎲 Roll for Doubles</button>
          <button id="jail-pay-btn" class="action-btn">💰 Pay $50 Bail</button>
          <button id="jail-card-btn" class="action-btn">🎫 Use Get Out of Jail Card</button>
        </div>
      </div>
    `;
    
    document.body.appendChild(this.modal);
    
    this.message = document.getElementById('jail-message');
    this.turnsDisplay = document.getElementById('jail-turns');
    this.rollBtn = document.getElementById('jail-roll-btn');
    this.payBtn = document.getElementById('jail-pay-btn');
    this.cardBtn = document.getElementById('jail-card-btn');
  }

  setupEventListeners() {
    this.rollBtn.addEventListener('click', () => this.onRoll());
    this.payBtn.addEventListener('click', () => this.onPay());
    this.cardBtn.addEventListener('click', () => this.onUseCard());
  }

  show(player) {
    this.player = player;
    
    const turnsInJail = player.jailTurns || 0;
    const hasCard = player.getOutOfJailCards > 0;
    const canAfford = player.money >= 50;
    const isLastTurn = turnsInJail >= 2; // 0, 1, 2 = 3 turns
    
    this.message.textContent = `${player.name}, you are in jail!`;
    this.turnsDisplay.textContent = `Turn ${turnsInJail + 1} of 3 in jail`;
    
    // Update button states
    this.rollBtn.disabled = false;
    this.payBtn.disabled = !canAfford;
    this.cardBtn.disabled = !hasCard;
    
    // Update button text
    this.payBtn.innerHTML = canAfford ? 
      `💰 Pay $50 Bail` : 
      `💰 Pay $50 Bail (Need ${formatMoney(50 - player.money)} more)`;
    
    this.cardBtn.innerHTML = hasCard ?
      `🎫 Use Get Out of Jail Card (${player.getOutOfJailCards} left)` :
      `🎫 Use Get Out of Jail Card (None)`;
    
    if (isLastTurn) {
      this.message.textContent = `${player.name}, this is your last turn in jail!`;
      this.turnsDisplay.textContent = `If you don't roll doubles, you must pay $50 to leave.`;
    }
    
    this.modal.classList.remove('hidden');
    this.isActive = true;
  }

  hide() {
    this.modal.classList.add('hidden');
    this.isActive = false;
    this.player = null;
  }

  onRoll() {
    this.hide();
    eventBus.emit('ui:jailDecision', { action: 'roll' });
  }

  onPay() {
    this.hide();
    eventBus.emit('ui:jailDecision', { action: 'pay' });
  }

  onUseCard() {
    this.hide();
    eventBus.emit('ui:jailDecision', { action: 'use_card' });
  }
}

export default JailModal;
