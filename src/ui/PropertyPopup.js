// Property Card Popup

import { BOARD_SPACES, SPACE_TYPES } from '../core/Board.js';
import { COLOR_GROUPS } from '../utils/Constants.js';
import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

export class PropertyPopup {
  constructor() {
    this.popup = document.getElementById('property-popup');
    this.colorBar = document.getElementById('property-color-bar');
    this.nameEl = document.getElementById('property-name');
    this.detailsEl = document.getElementById('property-details');
    this.buyBtn = document.getElementById('buy-property-btn');
    this.auctionBtn = document.getElementById('auction-property-btn');
    
    this.currentPosition = null;
    
    this.setupEventListeners();
  }

  setupEventListeners() {
    // Show popup when landing on unowned property
    eventBus.on('property:unowned', (data) => {
      // Only the human at this browser buys for themselves; a remote player's
      // decision happens on their own screen
      if (data.player.isHuman()) {
        this.show(data.space.position, data.player);
      }
    });

    // Hide on purchase or decline
    eventBus.on('property:bought', () => this.hide());
    eventBus.on('property:declined', () => this.hide());

    // Button clicks
    this.buyBtn.addEventListener('click', () => this.onBuy());
    this.auctionBtn.addEventListener('click', () => this.onAuction());
  }

  show(position, player) {
    const space = BOARD_SPACES[position];
    this.currentPosition = position;
    
    if (!space) return;

    // Set color bar
    if (space.colorGroup && COLOR_GROUPS[space.colorGroup]) {
      this.colorBar.style.background = COLOR_GROUPS[space.colorGroup].cssColor;
      this.colorBar.style.display = 'block';
    } else if (space.type === SPACE_TYPES.RAILROAD) {
      this.colorBar.style.background = '#333';
      this.colorBar.style.display = 'block';
    } else if (space.type === SPACE_TYPES.UTILITY) {
      this.colorBar.style.background = '#666';
      this.colorBar.style.display = 'block';
    } else {
      this.colorBar.style.display = 'none';
    }

    // Set name
    this.nameEl.textContent = space.name;

    // Set details based on type
    this.detailsEl.innerHTML = this.getDetailsHTML(space);

    // Update buy button
    const canAfford = player.canAfford(space.price);
    this.buyBtn.textContent = `Buy ${formatMoney(space.price)}`;
    this.buyBtn.disabled = !canAfford;
    if (!canAfford) {
      this.buyBtn.title = 'Not enough money';
    } else {
      this.buyBtn.title = '';
    }

    this.popup.classList.remove('hidden');
  }

  getDetailsHTML(space) {
    if (space.type === SPACE_TYPES.PROPERTY) {
      return this.getPropertyDetails(space);
    } else if (space.type === SPACE_TYPES.RAILROAD) {
      return this.getRailroadDetails(space);
    } else if (space.type === SPACE_TYPES.UTILITY) {
      return this.getUtilityDetails(space);
    }
    return '';
  }

  getPropertyDetails(space) {
    return `
      <div class="row"><span>Rent</span><span>${formatMoney(space.rent[0])}</span></div>
      <div class="row"><span>With Color Set</span><span>${formatMoney(space.rent[0] * 2)}</span></div>
      <div class="row"><span>With 1 House</span><span>${formatMoney(space.rent[1])}</span></div>
      <div class="row"><span>With 2 Houses</span><span>${formatMoney(space.rent[2])}</span></div>
      <div class="row"><span>With 3 Houses</span><span>${formatMoney(space.rent[3])}</span></div>
      <div class="row"><span>With 4 Houses</span><span>${formatMoney(space.rent[4])}</span></div>
      <div class="row"><span>With Hotel</span><span>${formatMoney(space.rent[5])}</span></div>
      <div class="row"><span>Mortgage Value</span><span>${formatMoney(space.mortgage)}</span></div>
      <div class="row"><span>House Cost</span><span>${formatMoney(space.houseCost)}</span></div>
    `;
  }

  getRailroadDetails(space) {
    return `
      <div class="row"><span>Rent with 1 RR</span><span>$25</span></div>
      <div class="row"><span>Rent with 2 RRs</span><span>$50</span></div>
      <div class="row"><span>Rent with 3 RRs</span><span>$100</span></div>
      <div class="row"><span>Rent with 4 RRs</span><span>$200</span></div>
      <div class="row"><span>Mortgage Value</span><span>${formatMoney(space.mortgage)}</span></div>
    `;
  }

  getUtilityDetails(space) {
    return `
      <div class="row"><span>If 1 Utility owned</span><span>4× dice roll</span></div>
      <div class="row"><span>If 2 Utilities owned</span><span>10× dice roll</span></div>
      <div class="row"><span>Mortgage Value</span><span>${formatMoney(space.mortgage)}</span></div>
    `;
  }

  onBuy() {
    if (this.currentPosition !== null) {
      eventBus.emit('ui:buyProperty', { position: this.currentPosition });
      this.hide();
    }
  }

  onAuction() {
    if (this.currentPosition !== null) {
      eventBus.emit('ui:auctionProperty', { position: this.currentPosition });
      this.hide();
    }
  }

  hide() {
    this.popup.classList.add('hidden');
    this.currentPosition = null;
  }
}

export default PropertyPopup;
