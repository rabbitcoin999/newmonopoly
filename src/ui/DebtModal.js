// Debt / Bankruptcy Modal - shown when a human player owes more cash than
// they have. They can raise money by selling assets (auto-liquidation) and
// pay, or declare bankruptcy and hand everything to the creditor/bank.

import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

export class DebtModal {
  constructor(getGameState) {
    this.getGameState = getGameState; // () => current GameState instance
    this.debt = null;
    this.isActive = false;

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
        <p class="debt-hint">You don't have enough cash. The bank will sell your
        houses (half price) and mortgage properties (no houses on them) to raise
        the money.</p>
        <div class="debt-options">
          <button id="debt-pay-btn" class="action-btn primary">💵 Sell Assets &amp; Pay</button>
          <button id="debt-bankrupt-btn" class="action-btn danger">🏳️ Declare Bankruptcy</button>
        </div>
      </div>
    `;

    document.body.appendChild(this.modal);

    this.message = document.getElementById('debt-message');
    this.details = document.getElementById('debt-details');
    this.payBtn = document.getElementById('debt-pay-btn');
    this.bankruptBtn = document.getElementById('debt-bankrupt-btn');
  }

  setupEventListeners() {
    this.payBtn.addEventListener('click', () => this.onPay());
    this.bankruptBtn.addEventListener('click', () => this.onBankrupt());
    eventBus.on('player:debt', (data) => this.show(data));
  }

  show(debt) {
    this.debt = debt;
    this.isActive = true;

    const player = debt.player;
    const creditorName = debt.creditor ? debt.creditor.name : 'the Bank';

    this.message.textContent = `${player.name} owes ${formatMoney(debt.amount)} to ${creditorName}`;

    // Guard: gameState may not be ready in rare edge cases
    const gs = this.gameState;
    const netWorth = gs ? gs.calculateNetWorth(player) : player.money;
    const canRaise = gs ? gs.canPlayerAfford(player, debt.amount) : false;

    this.details.innerHTML = `
      <div class="debt-row"><span>Cash on hand</span><span>${formatMoney(player.money)}</span></div>
      <div class="debt-row"><span>Total assets worth</span><span>${formatMoney(netWorth)}</span></div>
      <div class="debt-row"><span>Amount owed</span><span>${formatMoney(debt.amount)}</span></div>
      <div class="debt-row outcome ${canRaise ? 'ok' : 'bad'}">
        <span>${canRaise ? 'You can raise enough by selling assets' : 'You cannot raise enough — bankruptcy awaits'}</span>
      </div>
    `;

    this.payBtn.disabled = !canRaise;
    this.payBtn.innerHTML = canRaise
      ? `💵 Sell Assets &amp; Pay ${formatMoney(debt.amount)}`
      : `💵 Not enough assets to cover ${formatMoney(debt.amount)}`;

    this.modal.classList.remove('hidden');
  }

  hide() {
    this.modal.classList.add('hidden');
    this.isActive = false;
    this.debt = null;
  }

  onPay() {
    if (!this.debt) return;
    const gs = this.gameState;
    if (!gs) return;
    const player = this.debt.player;
    const target = this.debt.amount;

    // Sell houses / mortgage properties until we can cover the debt
    gs.liquidateAssets(player, target);

    if (player.money >= target) {
      this.hide();
      gs.resolveDebt();
    }
  }

  onBankrupt() {
    if (!this.debt) return;
    const gs = this.gameState;
    if (!gs) return;
    const player = this.debt.player;
    const creditor = this.debt.creditor;
    this.hide();
    gs.resolveDebtBankruptcy();
  }
}
