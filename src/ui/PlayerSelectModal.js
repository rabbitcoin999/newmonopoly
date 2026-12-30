// Player Selection Modal (for trading)

import { TOKENS } from '../utils/Constants.js';
import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

export class PlayerSelectModal {
  constructor() {
    this.createModal();
    this.isActive = false;
    this.callback = null;
    
    this.setupEventListeners();
  }

  createModal() {
    this.modal = document.createElement('div');
    this.modal.id = 'player-select-modal';
    this.modal.className = 'modal hidden';
    this.modal.innerHTML = `
      <div class="modal-content">
        <h2>Select Player to Trade With</h2>
        <div class="player-select-grid" id="player-select-grid"></div>
        <button id="player-select-cancel" class="action-btn">Cancel</button>
      </div>
    `;
    
    document.body.appendChild(this.modal);
    
    this.grid = document.getElementById('player-select-grid');
    this.cancelBtn = document.getElementById('player-select-cancel');
  }

  setupEventListeners() {
    eventBus.on('ui:openTradeSelect', (data) => this.show(data));
    
    this.cancelBtn.addEventListener('click', () => this.hide());
  }

  show(data) {
    const { fromPlayer, otherPlayers } = data;
    
    this.grid.innerHTML = '';
    
    otherPlayers.forEach(player => {
      const btn = document.createElement('button');
      btn.className = 'player-select-btn';
      btn.innerHTML = `
        <span class="token">${TOKENS[player.token]?.emoji || '👤'}</span>
        <span class="name">${player.name}</span>
        <span class="money">${formatMoney(player.money)}</span>
        <span class="props">${player.properties.length} properties</span>
      `;
      
      btn.addEventListener('click', () => {
        this.hide();
        eventBus.emit('ui:startTrade', { 
          fromPlayer, 
          toPlayer: player 
        });
      });
      
      this.grid.appendChild(btn);
    });
    
    this.modal.classList.remove('hidden');
    this.isActive = true;
  }

  hide() {
    this.modal.classList.add('hidden');
    this.isActive = false;
  }
}

export default PlayerSelectModal;
