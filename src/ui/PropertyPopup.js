// Property Card Popup

import { BOARD_SPACES, SPACE_TYPES } from '../core/Board.js';
import { COLOR_GROUPS, FAST_MODE } from '../utils/Constants.js';
import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

// Pure rent-row builders (no DOM) so the displayed amounts can be unit
// tested. `multiplier` is the rent multiplier actually paid (Fast Mode
// doubles every rent); mortgage/house-cost rows are NOT rent and stay
// unchanged.
const RAILROAD_RENTS = [25, 50, 100, 200];

const row = (label, value) =>
  `<div class="row"><span>${label}</span><span>${value}</span></div>`;

export function propertyRentRows(space, multiplier = 1) {
  const money = (value) => formatMoney(value * multiplier);
  return [
    row('Rent', money(space.rent[0])),
    row('With Color Set', money(space.rent[0] * 2)),
    row('With 1 House', money(space.rent[1])),
    row('With 2 Houses', money(space.rent[2])),
    row('With 3 Houses', money(space.rent[3])),
    row('With 4 Houses', money(space.rent[4])),
    row('With Hotel', money(space.rent[5]))
  ].join('');
}

export function railroadRentRows(multiplier = 1) {
  return RAILROAD_RENTS
    .map((rent, i) => row(`Rent with ${i + 1} RR`, formatMoney(rent * multiplier)))
    .join('');
}

export function utilityRentRows(multiplier = 1) {
  const times = (n) => `${n * multiplier}× dice roll`;
  return [
    row('If 1 Utility owned', times(4)),
    row('If 2 Utilities owned', times(10))
  ].join('');
}

export class PropertyPopup {
  constructor() {
    this.popup = document.getElementById('property-popup');
    this.colorBar = document.getElementById('property-color-bar');
    this.nameEl = document.getElementById('property-name');
    this.detailsEl = document.getElementById('property-details');
    this.buyBtn = document.getElementById('buy-property-btn');
    this.auctionBtn = document.getElementById('auction-property-btn');

    this.currentPosition = null;
    this.rentMultiplier = 1;
    // () => GameState (or null) - provides the actual charged purchase price
    this.getGameState = null;

    this.setupEventListeners();
  }

  /** Fast Mode doubles the rents the popup advertises (what is paid). */
  setFastMode(on) {
    this.rentMultiplier = on ? FAST_MODE.RENT_MULTIPLIER : 1;
  }

  /**
   * The rent multiplier actually paid right now (a random round event can
   * raise Fast Mode's 2x to 3x). Callers sync this before opening the popup.
   */
  setRentMultiplier(multiplier) {
    this.rentMultiplier = Number(multiplier) || 1;
  }

  /**
   * Provider for the price actually charged (50% off during the half-price
   * round event); falls back to the list price without a provider.
   * @param {() => GameState|null} fn
   */
  setPurchasePriceProvider(fn) {
    this.getGameState = fn;
  }

  purchasePrice(position) {
    const gs = this.getGameState?.();
    if (gs && typeof gs.getPurchasePrice === 'function') {
      return gs.getPurchasePrice(position);
    }
    return BOARD_SPACES[position]?.price || 0;
  }

  setupEventListeners() {
    // NOTE: the show call for 'property:unowned' lives in GameController so
    // the popup can be held until the dice/token animation is visible.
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

    // Update buy button with the price actually charged (round events)
    const price = this.purchasePrice(position);
    const canAfford = player.canAfford(price);
    this.buyBtn.textContent = `Buy ${formatMoney(price)}`;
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
    // Mortgage/house-cost rows are not rent - they never change with the mode
    return propertyRentRows(space, this.rentMultiplier) +
      row('Mortgage Value', formatMoney(space.mortgage)) +
      row('House Cost', formatMoney(space.houseCost));
  }

  getRailroadDetails(space) {
    return railroadRentRows(this.rentMultiplier) +
      row('Mortgage Value', formatMoney(space.mortgage));
  }

  getUtilityDetails(space) {
    return utilityRentRows(this.rentMultiplier) +
      row('Mortgage Value', formatMoney(space.mortgage));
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
