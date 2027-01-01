// Trade Modal UI

import { BOARD_SPACES } from '../core/Board.js';
import { COLOR_GROUPS, TOKENS } from '../utils/Constants.js';
import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

export class TradeModal {
  constructor() {
    this.createModal();
    this.isActive = false;
    this.trade = null;       // TradeOffer being built (create mode)
    this.pendingTrade = null; // plain pendingTrade snapshot (pending mode)
    this.mode = 'create'; // 'create', 'review' or 'pending'

    this.setupEventListeners();
  }

  createModal() {
    this.modal = document.createElement('div');
    this.modal.id = 'trade-modal';
    this.modal.className = 'modal hidden';
    this.modal.innerHTML = `
      <div class="modal-content trade-content">
        <h2>🤝 TRADE</h2>
        
        <div class="trade-panels">
          <!-- Your offer panel -->
          <div class="trade-panel offer-panel">
            <h3 id="trade-offer-title">You Offer</h3>
            <div class="trade-properties" id="trade-offer-properties"></div>
            <div class="trade-money">
              <label for="trade-offer-money">Money: $</label>
              <input type="number" id="trade-offer-money" aria-label="Money offered" value="0" min="0">
            </div>
            <div class="trade-jail-cards">
              <label for="trade-offer-jail">Jail Cards:</label>
              <input type="number" id="trade-offer-jail" aria-label="Jail cards offered" value="0" min="0" max="2">
            </div>
          </div>

          <!-- Request panel -->
          <div class="trade-panel request-panel">
            <h3 id="trade-request-title">You Request</h3>
            <div class="trade-properties" id="trade-request-properties"></div>
            <div class="trade-money">
              <label for="trade-request-money">Money: $</label>
              <input type="number" id="trade-request-money" aria-label="Money requested" value="0" min="0">
            </div>
            <div class="trade-jail-cards">
              <label for="trade-request-jail">Jail Cards:</label>
              <input type="number" id="trade-request-jail" aria-label="Jail cards requested" value="0" min="0" max="2">
            </div>
          </div>
        </div>
        
        <div class="trade-buttons" id="trade-buttons">
          <button id="trade-submit-btn" class="action-btn primary">Submit Offer</button>
          <button id="trade-cancel-btn" class="action-btn">Cancel</button>
        </div>

        <div class="trade-review-buttons hidden" id="trade-review-buttons">
          <button id="trade-accept-btn" class="action-btn primary">Accept</button>
          <button id="trade-reject-btn" class="action-btn">Reject</button>
        </div>

        <p class="trade-ai-waiting hidden" id="trade-ai-waiting"></p>
      </div>
    `;
    
    document.body.appendChild(this.modal);
    
    // Get element references
    this.offerTitle = document.getElementById('trade-offer-title');
    this.requestTitle = document.getElementById('trade-request-title');
    this.offerProperties = document.getElementById('trade-offer-properties');
    this.requestProperties = document.getElementById('trade-request-properties');
    this.offerMoney = document.getElementById('trade-offer-money');
    this.requestMoney = document.getElementById('trade-request-money');
    this.offerJail = document.getElementById('trade-offer-jail');
    this.requestJail = document.getElementById('trade-request-jail');
    this.createButtons = document.getElementById('trade-buttons');
    this.reviewButtons = document.getElementById('trade-review-buttons');
    this.aiWaiting = document.getElementById('trade-ai-waiting');
    this.submitBtn = document.getElementById('trade-submit-btn');
    this.cancelBtn = document.getElementById('trade-cancel-btn');
    this.acceptBtn = document.getElementById('trade-accept-btn');
    this.rejectBtn = document.getElementById('trade-reject-btn');
  }

  setupEventListeners() {
    eventBus.on('trade:created', (data) => this.onTradeCreated(data));
    eventBus.on('trade:submitted', (data) => this.onTradeSubmitted(data));
    eventBus.on('trade:accepted', () => this.hide());
    eventBus.on('trade:rejected', () => this.hide());
    eventBus.on('trade:cancelled', () => this.hide());

    this.submitBtn.addEventListener('click', () => this.onSubmit());
    this.cancelBtn.addEventListener('click', () => this.onCancel());
    this.acceptBtn.addEventListener('click', () => this.onAccept());
    this.rejectBtn.addEventListener('click', () => this.onReject());

    // Money input changes
    this.offerMoney.addEventListener('change', () => this.onOfferMoneyChange());
    this.requestMoney.addEventListener('change', () => this.onRequestMoneyChange());
    this.offerJail.addEventListener('change', () => this.onOfferJailChange());
    this.requestJail.addEventListener('change', () => this.onRequestJailChange());
  }

  onTradeCreated(data) {
    this.trade = data.trade;
    this.mode = 'create';
    this.renderCreateMode();
    this.show();
  }

  onTradeSubmitted(data) {
    this.trade = data.trade;
    this.mode = 'review';
    this.renderReviewMode();
    this.submitBtn.classList.remove('hidden');

    // The Accept/Reject buttons belong to the RESPONDER only. When the
    // offer was sent to an AI, the AI decides (the modal closes via
    // trade:accepted / trade:rejected) - the offerer must not be able to
    // force the trade through.
    const responderIsAI = this.trade.toPlayer.isAI();
    this.reviewButtons.classList.toggle('hidden', responderIsAI);
    this.aiWaiting.classList.toggle('hidden', !responderIsAI);
    if (responderIsAI) {
      this.aiWaiting.textContent = `🤔 ${this.trade.toPlayer.name} is considering the offer...`;
    }

    this.show();
  }

  renderCreateMode() {
    const from = this.trade.fromPlayer;
    const to = this.trade.toPlayer;
    
    this.offerTitle.textContent = `${from.name} Offers`;
    this.requestTitle.textContent = `Request from ${to.name}`;
    
    // Render properties
    this.renderOfferableProperties(from, this.offerProperties, 'offer');
    this.renderOfferableProperties(to, this.requestProperties, 'request');
    
    // Set money limits
    this.offerMoney.max = from.money;
    this.requestMoney.max = to.money;
    this.offerMoney.value = 0;
    this.requestMoney.value = 0;
    
    // Set jail card limits
    this.offerJail.max = from.getOutOfJailCards;
    this.requestJail.max = to.getOutOfJailCards;
    this.offerJail.value = 0;
    this.requestJail.value = 0;
    
    // Show create buttons (Submit was hidden while a pending trade waited)
    this.createButtons.classList.remove('hidden');
    this.submitBtn.classList.remove('hidden');
    this.reviewButtons.classList.add('hidden');
    this.aiWaiting.classList.add('hidden');

    // Enable inputs
    this.offerMoney.disabled = false;
    this.requestMoney.disabled = false;
    this.offerJail.disabled = false;
    this.requestJail.disabled = false;
  }

  renderReviewMode() {
    const from = this.trade.fromPlayer;
    const to = this.trade.toPlayer;
    
    this.offerTitle.textContent = `${from.name} Offers`;
    this.requestTitle.textContent = `${from.name} Requests`;
    
    // Show selected properties only
    this.renderSelectedProperties(this.trade.offering.properties, this.offerProperties);
    this.renderSelectedProperties(this.trade.requesting.properties, this.requestProperties);
    
    // Show money values
    this.offerMoney.value = this.trade.offering.money;
    this.requestMoney.value = this.trade.requesting.money;
    this.offerJail.value = this.trade.offering.jailCards;
    this.requestJail.value = this.trade.requesting.jailCards;
    
    // Disable inputs in review mode
    this.offerMoney.disabled = true;
    this.requestMoney.disabled = true;
    this.offerJail.disabled = true;
    this.requestJail.disabled = true;

    // Hide create buttons; review buttons are toggled by onTradeSubmitted
    // (they are only shown when the responder is human)
    this.createButtons.classList.add('hidden');
    this.reviewButtons.classList.add('hidden');
    this.aiWaiting.classList.add('hidden');
  }

  renderOfferableProperties(player, container, type) {
    container.innerHTML = '';
    
    player.properties.forEach(pos => {
      const space = BOARD_SPACES[pos];
      // A label, so tapping anywhere on the row ticks the checkbox
      const item = document.createElement('label');
      item.className = 'trade-property-item';
      item.dataset.position = pos;
      
      const colorBar = space.colorGroup ? 
        `<div class="color-bar" style="background: ${COLOR_GROUPS[space.colorGroup]?.cssColor || '#333'}"></div>` : '';
      
      item.innerHTML = `
        ${colorBar}
        <span class="property-name">${space.name}</span>
        <input type="checkbox" class="property-checkbox" aria-label="Trade ${space.name}" data-type="${type}" data-position="${pos}">
      `;
      
      const checkbox = item.querySelector('.property-checkbox');
      checkbox.addEventListener('change', (e) => this.onPropertyToggle(e, type, pos));
      
      container.appendChild(item);
    });

    if (player.properties.length === 0) {
      container.innerHTML = '<div class="no-properties">No properties to trade</div>';
    }
  }

  renderSelectedProperties(positions, container) {
    container.innerHTML = '';
    
    positions.forEach(pos => {
      const space = BOARD_SPACES[pos];
      const item = document.createElement('div');
      item.className = 'trade-property-item selected';
      
      const colorBar = space.colorGroup ? 
        `<div class="color-bar" style="background: ${COLOR_GROUPS[space.colorGroup]?.cssColor || '#333'}"></div>` : '';
      
      item.innerHTML = `
        ${colorBar}
        <span class="property-name">${space.name}</span>
      `;
      
      container.appendChild(item);
    });

    if (positions.length === 0) {
      container.innerHTML = '<div class="no-properties">Nothing</div>';
    }
  }

  /**
   * Rebuild the modal from the authoritative pendingTrade in a snapshot.
   * Called on every state update (and therefore after a reconnect), so a lost
   * propose or reply can never leave anyone stuck: the next snapshot always
   * puts the modal back into the right state.
   * @param {Object} trade plain pendingTrade (seat indexes + numbers)
   * @param {Player[]} players live players of the local state
   * @param {number|null} localSeat seat this browser controls
   */
  showPendingTrade(trade, players, localSeat) {
    const fromPlayer = players[trade.fromPlayer];
    const toPlayer = players[trade.toPlayer];
    if (!fromPlayer || !toPlayer) {
      this.hide();
      return;
    }

    const isResponder = localSeat === trade.toPlayer;
    const isProposer = localSeat === trade.fromPlayer;

    // Everyone else only gets the short HUD notice (replayed from the
    // snapshot event log) - never a modal they cannot act on or close.
    if (!isResponder && !isProposer) {
      if (this.mode === 'pending') this.hide();
      return;
    }

    this.pendingTrade = trade;
    this.mode = 'pending';

    // Read-only summary of the offer, built from plain data
    this.offerTitle.textContent = `${fromPlayer.name} Offers`;
    this.requestTitle.textContent = `${fromPlayer.name} Requests`;
    this.renderSelectedProperties(trade.offering.properties, this.offerProperties);
    this.renderSelectedProperties(trade.requesting.properties, this.requestProperties);
    this.offerMoney.value = trade.offering.money;
    this.requestMoney.value = trade.requesting.money;
    this.offerJail.value = trade.offering.jailCards;
    this.requestJail.value = trade.requesting.jailCards;
    this.offerMoney.disabled = true;
    this.requestMoney.disabled = true;
    this.offerJail.disabled = true;
    this.requestJail.disabled = true;

    // Only the responder sees Accept/Reject; the proposer sees "waiting" with
    // Cancel; everyone else gets a short HUD notice instead of this modal.
    this.createButtons.classList.toggle('hidden', !isProposer);
    // While waiting the proposer only keeps the Cancel button
    this.submitBtn.classList.toggle('hidden', isProposer);
    this.reviewButtons.classList.toggle('hidden', !isResponder);
    this.aiWaiting.classList.toggle('hidden', !isProposer);
    if (isProposer) {
      this.aiWaiting.textContent = `⏳ Waiting for ${toPlayer.name} to respond...`;
    }

    this.show();
  }

  /**
   * Close the modal only if it is showing a pending trade. A create-mode
   * modal (the user is still building an offer) is left alone.
   */
  hideIfPending() {
    if (this.mode === 'pending') this.hide();
  }

  onPropertyToggle(e, type, position) {
    if (type === 'offer') {
      if (e.target.checked) {
        this.trade.offerProperty(position);
      } else {
        this.trade.removeOfferedProperty(position);
      }
    } else {
      if (e.target.checked) {
        this.trade.requestProperty(position);
      } else {
        this.trade.removeRequestedProperty(position);
      }
    }
  }

  onOfferMoneyChange() {
    const amount = parseInt(this.offerMoney.value) || 0;
    this.trade.setOfferedMoney(amount);
  }

  onRequestMoneyChange() {
    const amount = parseInt(this.requestMoney.value) || 0;
    this.trade.setRequestedMoney(amount);
  }

  onOfferJailChange() {
    const count = parseInt(this.offerJail.value) || 0;
    this.trade.offerJailCard(count);
  }

  onRequestJailChange() {
    const count = parseInt(this.requestJail.value) || 0;
    this.trade.requestJailCard(count);
  }

  onSubmit() {
    eventBus.emit('ui:tradeSubmit');
  }

  onCancel() {
    eventBus.emit('ui:tradeCancel');
  }

  onAccept() {
    eventBus.emit('ui:tradeAccept');
  }

  onReject() {
    eventBus.emit('ui:tradeReject');
  }

  show() {
    this.modal.classList.remove('hidden');
    this.isActive = true;
  }

  hide() {
    this.modal.classList.add('hidden');
    this.isActive = false;
    this.trade = null;
    this.pendingTrade = null;
    this.mode = 'create';
    this.submitBtn.classList.remove('hidden');
  }
}

export default TradeModal;
