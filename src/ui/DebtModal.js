// Debt / Bankruptcy Modal - shown when a human player owes more cash than
// they have. They can raise money MANUALLY (sell houses at half price,
// mortgage properties), auto-liquidate, or declare bankruptcy.
// Manual mode only appears when the debt is still raisable
// (gameState.canPlayerAfford); otherwise only bankruptcy is offered.

import { formatMoney } from '../utils/Helpers.js';
import { COLOR_GROUPS } from '../utils/Constants.js';
import { BOARD_SPACES, SPACE_TYPES, getColorGroupProperties } from '../core/Board.js';
import eventBus from '../utils/EventBus.js';

// Pagination order for the color-group tabs (Board.js group keys)
const GROUP_ORDER = ['brown', 'lightblue', 'pink', 'orange', 'red', 'yellow', 'green', 'blue', 'railroad', 'utility'];

// Short tab labels so ten chips stay readable even on a 360px screen
const GROUP_LABELS = {
  brown: 'Brown', lightblue: 'L. Blue', pink: 'Pink', orange: 'Orange',
  red: 'Red', yellow: 'Yellow', green: 'Green', blue: 'D. Blue',
  railroad: 'Railroads', utility: 'Utilities'
};

export class DebtModal {
  constructor(getGameState) {
    this.getGameState = getGameState; // () => current GameState instance
    this.debt = null;
    this.debtKey = null;
    this.isActive = false;
    this.selectedGroup = null;  // currently shown color group (pagination)
    this.confirming = false;    // two-step bankruptcy confirmation
    this.confirmTimer = null;

    this.createModal();
    this.setupEventListeners();
  }

  get gameState() {
    return this.getGameState();
  }

  createModal() {
    this.modal = document.createElement('div');
    this.modal.id = 'debt-modal';
    this.modal.className = 'modal hidden';
    this.modal.innerHTML = `
      <div class="modal-content debt-content">
        <h2>💸 DEBT DUE</h2>
        <p class="debt-message" id="debt-message"></p>
        <div class="debt-details" id="debt-details"></div>
        <div id="debt-assets" class="debt-assets">
          <div class="debt-tabs" id="debt-tabs"></div>
          <div class="debt-grid" id="debt-grid"></div>
          <p class="debt-hint">Sell houses (half price, evenly) or mortgage
          properties (no buildings in the color group) to raise the money.</p>
        </div>
        <div class="debt-options">
          <button id="debt-pay-btn" class="action-btn primary">💵 Pay Debt</button>
          <button id="debt-auto-btn" class="action-btn">🤖 Auto Sell</button>
          <button id="debt-bankrupt-btn" class="action-btn danger">🏳️ Declare Bankruptcy</button>
        </div>
      </div>
    `;

    document.body.appendChild(this.modal);

    this.message = document.getElementById('debt-message');
    this.details = document.getElementById('debt-details');
    this.assetsSection = document.getElementById('debt-assets');
    this.tabsEl = document.getElementById('debt-tabs');
    this.gridEl = document.getElementById('debt-grid');
    this.payBtn = document.getElementById('debt-pay-btn');
    this.autoBtn = document.getElementById('debt-auto-btn');
    this.bankruptBtn = document.getElementById('debt-bankrupt-btn');

    this.payBtn.addEventListener('click', () => this.onPay());
    this.autoBtn.addEventListener('click', () => this.onAutoSell());
    this.bankruptBtn.addEventListener('click', () => this.onBankrupt());
  }

  setupEventListeners() {
    eventBus.on('player:debt', (data) => this.show(data));
    // Safety: if the debt being displayed got resolved through another path
    // (e.g. a queued debt settled elsewhere), close instead of going stale
    eventBus.on('debt:resolved', () => {
      const gs = this.gameState;
      if (this.isActive && (!gs || !gs.awaitingDebt)) this.hide();
    });
  }

  // All color groups (in board order) in which the debtor owns property
  getOwnedGroups() {
    const gs = this.gameState;
    if (!gs || !this.debt) return [];
    const ownerId = this.debt.player.id;
    const groups = [];

    for (const key of GROUP_ORDER) {
      const positions = key === 'railroad'
        ? BOARD_SPACES.filter(s => s.type === SPACE_TYPES.RAILROAD).map(s => s.position)
        : key === 'utility'
          ? BOARD_SPACES.filter(s => s.type === SPACE_TYPES.UTILITY).map(s => s.position)
          : getColorGroupProperties(key).map(s => s.position);

      const owned = positions.filter(pos => gs.propertyManager.getProperty(pos)?.owner === ownerId);
      if (owned.length > 0) groups.push({ key, positions: owned });
    }
    return groups;
  }

  show(debt) {
    // Only the person who owes the money decides how to pay it. In multiplayer
    // a remote player's debt is answered on their own screen.
    if (debt?.player && !debt.player.isHuman()) return;

    // A client re-shows the modal on every incoming snapshot while the same
    // debt is open. Keep the player's tab and confirmation state in that case.
    const debtKey = `${debt?.player?.id}:${debt?.amount}:${debt?.reason ?? ''}:${debt?.creditor?.id ?? 'bank'}`;
    const isSameDebt = this.isActive && this.debt && this.debtKey === debtKey;
    this.debt = debt;
    this.debtKey = debtKey;
    this.isActive = true;
    if (!isSameDebt) {
      this.selectedGroup = null;
      this.resetConfirm();
    }

    const gs = this.gameState;
    // Manual management only makes sense if the debt is still raisable;
    // otherwise bankruptcy is the only real option
    const canRaise = gs ? gs.canPlayerAfford(debt.player, debt.amount) : false;
    this.canRaise = canRaise;

    this.assetsSection.classList.toggle('hidden', !canRaise);
    this.autoBtn.classList.toggle('hidden', !canRaise);

    this.renderDetails();
    if (canRaise) this.renderAssets();

    this.modal.classList.remove('hidden');
  }

  hide() {
    this.modal.classList.add('hidden');
    this.isActive = false;
    this.debt = null;
    this.debtKey = null;
    this.resetConfirm();
  }

  // Re-render cash/shortfall and the asset grid after every action
  refresh() {
    if (!this.debt || !this.isActive) return;
    this.renderDetails();
    if (this.canRaise) this.renderAssets();
  }

  renderDetails() {
    const gs = this.gameState;
    const player = this.debt.player;
    const creditorName = this.debt.creditor ? this.debt.creditor.name : 'the Bank';
    const owed = this.debt.amount;
    const cash = player.money;
    const shortfall = Math.max(0, owed - cash);

    this.message.textContent = `${player.name} owes ${formatMoney(owed)} to ${creditorName}`;

    this.details.innerHTML = `
      <div class="debt-row"><span>Creditor</span><span>${creditorName}</span></div>
      <div class="debt-row"><span>Amount owed</span><span>${formatMoney(owed)}</span></div>
      <div class="debt-row"><span>Cash on hand</span><span>${formatMoney(cash)}</span></div>
      <div class="debt-row outcome ${shortfall === 0 ? 'ok' : 'bad'}">
        <span>Still short</span><span>${formatMoney(shortfall)}</span>
      </div>
    `;

    // Pay stays disabled until the debt is fully covered by cash
    this.payBtn.disabled = cash < owed;
  }

  renderAssets() {
    const groups = this.getOwnedGroups();

    // Paginate by color group: one tab per owned group
    this.tabsEl.innerHTML = '';
    if (groups.length > 1) {
      for (const group of groups) {
        const tab = document.createElement('button');
        tab.className = 'debt-tab' + (group.key === this.selectedGroup ? ' active' : '');
        const cssColor = COLOR_GROUPS[group.key]?.cssColor || '#888';
        tab.innerHTML = `<span class="debt-tab-dot" style="background:${cssColor}"></span>${GROUP_LABELS[group.key] || group.key}`;
        tab.addEventListener('click', () => {
          this.selectedGroup = group.key;
          this.renderAssets();
        });
        this.tabsEl.appendChild(tab);
      }
    }

    if (!groups.find(g => g.key === this.selectedGroup)) {
      this.selectedGroup = groups[0]?.key || null;
    }
    const current = groups.find(g => g.key === this.selectedGroup);

    this.gridEl.innerHTML = '';
    if (current) {
      for (const position of current.positions) {
        this.gridEl.appendChild(this.buildAssetRow(position));
      }
    }
  }

  buildAssetRow(position) {
    const gs = this.gameState;
    const player = this.debt.player;
    const pm = gs.propertyManager;
    const space = BOARD_SPACES[position];
    const prop = pm.getProperty(position);
    const isStreet = space.type === SPACE_TYPES.PROPERTY;

    const row = document.createElement('div');
    row.className = 'debt-asset';

    // Status: hotel / houses / mortgage
    let status = '';
    if (prop.mortgaged) status = '🔒';
    else if (prop.houses === 5) status = '🏨';
    else if (prop.houses > 0) status = '🏠'.repeat(prop.houses);

    const dotColor = COLOR_GROUPS[space.colorGroup || space.type]?.cssColor || '#666';

    const nameEl = document.createElement('div');
    nameEl.className = 'debt-asset-name';
    nameEl.innerHTML = `
      <span class="debt-dot" style="background:${dotColor}"></span>
      <span class="debt-asset-title">${space.name}</span>
      <span class="debt-asset-status">${status}</span>
    `;

    const actions = document.createElement('div');
    actions.className = 'debt-asset-actions';

    if (isStreet) {
      // "Sell house": half the house cost, even-selling rule applies
      const groupSale = pm.needsGroupSale(position);
      const levels = groupSale
        ? pm.getGroupBuildingLevels(position).reduce((sum, s) => sum + s.levels, 0)
        : 1;
      const sellValue = Math.floor((space.houseCost || 0) / 2) * levels;
      const canSell = prop.houses > 0 && !prop.mortgaged &&
        pm.canSellHouseEvenly(position, player.id);
      const sellBtn = document.createElement('button');
      sellBtn.textContent = `${groupSale ? 'Sell all' : 'Sell house'} +${formatMoney(sellValue)}`;
      sellBtn.disabled = !canSell;
      sellBtn.title = canSell
        ? (groupSale
          ? 'Bank is short of houses: sells every building in this color group'
          : `Sell one house for ${formatMoney(sellValue)}`)
        : (prop.houses === 0 ? 'No houses to sell' : 'Houses must be sold evenly across the color group');
      sellBtn.addEventListener('click', () => {
        eventBus.emit('ui:sellHouseForDebt', { position });
        this.refresh();
      });
      actions.appendChild(sellBtn);
    }

    // "Mortgage": not allowed while ANY property in the color group has buildings
    const mortgageValue = space.mortgage || 0;
    const canMortgage = pm.canMortgage(position);
    const mortgageBtn = document.createElement('button');
    mortgageBtn.textContent = `Mortgage +${formatMoney(mortgageValue)}`;
    mortgageBtn.disabled = !canMortgage;
    mortgageBtn.title = prop.mortgaged
      ? 'Already mortgaged'
      : (prop.houses > 0 || pm.groupHasBuildings(position)
        ? 'Sell all buildings in this color group first'
        : `Mortgage for ${formatMoney(mortgageValue)}`);
    mortgageBtn.addEventListener('click', () => {
      // Route through GameController so multiplayer clients send it to the
      // host instead of mutating their local (read-only) state copy.
      eventBus.emit('ui:mortgageForDebt', { position });
      this.refresh();
    });
    actions.appendChild(mortgageBtn);

    row.appendChild(nameEl);
    row.appendChild(actions);
    return row;
  }

  onPay() {
    if (!this.debt) return;
    const player = this.debt.player;
    if (player.money < this.debt.amount) return; // guarded by the disabled button

    this.hide();
    // GameController performs the payment (or asks the host to, when we are a
    // multiplayer client) and emits debt:resolved, which closes this modal.
    eventBus.emit('ui:payDebt');
  }

  // Keep the existing automatic liquidation as a one-click shortcut
  onAutoSell() {
    if (!this.debt) return;
    eventBus.emit('ui:autoSellDebt');
    this.refresh();
  }

  // Bankruptcy is destructive, so it needs an explicit confirmation step
  onBankrupt() {
    if (!this.debt) return;

    if (!this.confirming) {
      this.confirming = true;
      this.bankruptBtn.textContent = '⚠️ Sure? Click again to bankrupt';
      this.bankruptBtn.classList.add('confirm');
      this.confirmTimer = setTimeout(() => this.resetConfirm(), 4000);
      return;
    }

    this.resetConfirm();
    this.hide();
    eventBus.emit('ui:debtBankruptcy');
  }

  resetConfirm() {
    this.confirming = false;
    clearTimeout(this.confirmTimer);
    this.confirmTimer = null;
    if (this.bankruptBtn) {
      this.bankruptBtn.textContent = '🏳️ Declare Bankruptcy';
      this.bankruptBtn.classList.remove('confirm');
    }
  }
}

export default DebtModal;
