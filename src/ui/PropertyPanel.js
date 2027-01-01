// Property Management Panel UI

import { BOARD_SPACES } from '../core/Board.js';
import { COLOR_GROUPS } from '../utils/Constants.js';
import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

export class PropertyPanel {
  constructor() {
    this.createPanel();
    this.currentPlayer = null;
    this.gameState = null;
    this.isVisible = false;
    
    this.setupEventListeners();
  }

  createPanel() {
    this.panel = document.createElement('div');
    this.panel.id = 'property-panel';
    this.panel.className = 'modal hidden';
    this.panel.innerHTML = `
      <div class="modal-content property-management">
        <h3>🏠 My Properties</h3>
        <div id="property-list"></div>
        <div class="panel-buttons">
          <button id="trade-btn" class="action-btn">🤝 Trade</button>
          <button id="close-panel-btn" class="action-btn">Close</button>
        </div>
      </div>
    `;
    
    document.body.appendChild(this.panel);
    
    this.propertyList = document.getElementById('property-list');
    this.tradeBtn = document.getElementById('trade-btn');
    this.closeBtn = document.getElementById('close-panel-btn');
    this.openBtn = document.getElementById('properties-btn');
  }

  setupEventListeners() {
    // Update on property changes
    eventBus.on('property:bought', () => this.update());
    eventBus.on('property:sold', () => this.update());
    eventBus.on('property:mortgaged', () => this.update());
    eventBus.on('property:unmortgaged', () => this.update());
    eventBus.on('house:built', () => this.update());
    eventBus.on('house:sold', () => this.update());
    eventBus.on('player:moneyChanged', () => this.update());
    eventBus.on('trade:executed', () => this.update());
    eventBus.on('turn:started', (data) => this.onTurnStart(data));
    eventBus.on('game:started', (data) => {
      this.gameState = data.gameState;
    });

    this.tradeBtn.addEventListener('click', () => this.openTradeSelect());
    this.closeBtn.addEventListener('click', () => this.hide());
    this.openBtn?.addEventListener('click', () => this.toggle());
    // Click on the dimmed backdrop closes the panel
    this.panel.addEventListener('click', (e) => {
      if (e.target === this.panel) this.hide();
    });

    // Toggle with keyboard
    document.addEventListener('keydown', (e) => {
      // Don't react while the player is typing a name or save title
      if (e.target.matches?.('input, select, textarea')) return;
      if (e.key === 'p' || e.key === 'P') {
        this.toggle();
      }
    });
  }

  onTurnStart(data) {
    this.currentPlayer = data.player;
    // Whoever is not the local human (an AI, or a human on another browser)
    // must not be able to have their properties managed from this screen
    const mustWait = !data.player.isHuman();
    if (this.openBtn) this.openBtn.disabled = mustWait;
    if (mustWait) this.hide();
    this.update();
  }

  setGameState(gameState) {
    this.gameState = gameState;
  }

  /**
   * Online games allow one pending trade at a time - grey the Trade button
   * out while an offer is waiting for a response.
   * @param {boolean} blocked
   */
  setTradeBlocked(blocked) {
    if (this.tradeBtn) {
      this.tradeBtn.disabled = blocked;
      this.tradeBtn.title = blocked ? 'Another trade is waiting for a response' : '';
    }
  }

  update() {
    if (!this.currentPlayer || !this.gameState) return;

    const properties = this.gameState.propertyManager.getPlayerProperties(this.currentPlayer.id);
    
    // Group by color
    const grouped = this.groupByColor(properties);
    
    this.propertyList.innerHTML = '';
    
    for (const [group, props] of Object.entries(grouped)) {
      const groupDiv = document.createElement('div');
      groupDiv.className = 'property-group';
      
      const colorInfo = COLOR_GROUPS[group];
      const hasMonopoly = this.gameState.propertyManager.ownsColorGroup(this.currentPlayer.id, group);
      
      groupDiv.innerHTML = `
        <div class="group-header" style="border-left: 4px solid ${colorInfo?.cssColor || '#888'}">
          ${colorInfo?.name || group} ${hasMonopoly ? '✓' : ''}
        </div>
      `;
      
      props.forEach(prop => {
        const space = BOARD_SPACES[prop.position];
        const item = this.createPropertyItem(prop, space, hasMonopoly);
        groupDiv.appendChild(item);
      });
      
      this.propertyList.appendChild(groupDiv);
    }

    if (properties.length === 0) {
      this.propertyList.innerHTML = '<div class="no-properties">No properties owned</div>';
    }
  }

  groupByColor(properties) {
    const grouped = {};
    
    properties.forEach(prop => {
      const space = BOARD_SPACES[prop.position];
      const group = space.colorGroup || space.type || 'other';
      
      if (!grouped[group]) {
        grouped[group] = [];
      }
      grouped[group].push(prop);
    });
    
    return grouped;
  }

  createPropertyItem(prop, space, hasMonopoly) {
    const item = document.createElement('div');
    item.className = `property-item ${prop.mortgaged ? 'mortgaged' : ''}`;
    
    const colorStyle = space.colorGroup ? 
      `border-left-color: ${COLOR_GROUPS[space.colorGroup]?.cssColor || '#888'}` : '';
    item.style = colorStyle;

    // House display
    let houseDisplay = '';
    if (prop.houses === 5) {
      houseDisplay = '<span class="hotel-icon" title="Hotel">🏨</span>';
    } else if (prop.houses > 0) {
      houseDisplay = '🏠'.repeat(prop.houses);
    }

    // Action buttons
    let actions = '';
    if (!prop.mortgaged) {
      if (hasMonopoly && space.houseCost && prop.houses < 5) {
        const canBuild = this.gameState.propertyManager.canBuildHouseEvenly(prop.position, this.currentPlayer.id);
        if (canBuild && this.currentPlayer.money >= space.houseCost) {
          actions += `<button class="build-btn" data-position="${prop.position}" title="Build house ($${space.houseCost})">+🏠</button>`;
        }
      }
      if (prop.houses > 0) {
        actions += `<button class="sell-btn" data-position="${prop.position}" title="Sell house">-🏠</button>`;
      }
      if (prop.houses === 0) {
        actions += `<button class="mortgage-btn" data-position="${prop.position}" title="Mortgage ($${space.mortgage})">M</button>`;
      }
    } else {
      const unmortgageCost = Math.floor(space.mortgage * 1.1);
      if (this.currentPlayer.money >= unmortgageCost) {
        actions += `<button class="unmortgage-btn" data-position="${prop.position}" title="Unmortgage ($${unmortgageCost})">U</button>`;
      }
    }

    item.innerHTML = `
      <span class="name">${space.name}</span>
      <span class="houses">${houseDisplay}</span>
      <span class="actions">${actions}</span>
    `;

    // Bind action buttons
    item.querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', (e) => this.handleAction(e, prop.position));
    });

    return item;
  }

  handleAction(e, position) {
    const btn = e.target;
    
    if (btn.classList.contains('build-btn')) {
      eventBus.emit('ui:buildHouse', { position });
    } else if (btn.classList.contains('sell-btn')) {
      eventBus.emit('ui:sellHouse', { position });
    } else if (btn.classList.contains('mortgage-btn')) {
      eventBus.emit('ui:mortgage', { position });
    } else if (btn.classList.contains('unmortgage-btn')) {
      eventBus.emit('ui:unmortgage', { position });
    }
  }

  openTradeSelect() {
    if (!this.gameState) return;
    
    // Show player selection modal
    const otherPlayers = this.gameState.players.filter(
      p => p.id !== this.currentPlayer.id && !p.isBankrupt
    );

    if (otherPlayers.length === 0) {
      alert('No other players to trade with!');
      return;
    }

    eventBus.emit('ui:openTradeSelect', { 
      fromPlayer: this.currentPlayer,
      otherPlayers 
    });
  }

  toggle() {
    if (this.isVisible) {
      this.hide();
    } else {
      this.show();
    }
  }

  show() {
    if (!this.currentPlayer || !this.currentPlayer.isHuman()) return;
    this.panel.classList.remove('hidden');
    this.isVisible = true;
    this.update();
  }

  hide() {
    this.panel.classList.add('hidden');
    this.isVisible = false;
  }
}

export default PropertyPanel;
