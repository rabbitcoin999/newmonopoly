// Collapsible game log: dice rolls, purchases, rent, taxes, cards, jail,
// building, mortgages, trades and bankruptcies - newest first, capped at the
// last 100 entries. Every screen renders from the GameState snapshot event
// log, so all players in an online game see the same entries.
// The panel sits above the action buttons (never over them) and starts
// closed on phones.

import {
  buildGameLogEntries,
  gameLogDefaultOpen
} from '../core/gameLog.js';
import eventBus from '../utils/EventBus.js';

// Events that change the log (host + local games fire these live; clients
// re-render from snapshots via refresh()).
const LOG_EVENTS = [
  'dice:rolled', 'property:bought', 'rent:paid', 'tax:paid', 'card:drawn',
  'player:sentToJail', 'player:leftJail', 'player:stayInJail', 'player:threeDoubles',
  'house:built', 'house:sold', 'property:mortgaged', 'property:unmortgaged',
  'trade:proposed', 'trade:resolved', 'player:bankrupt', 'game:started'
];

export class GameLog {
  constructor(getGameState) {
    this.getGameState = getGameState;
    this.panel = document.getElementById('game-log-panel');
    this.list = document.getElementById('game-log-list');
    this.toggleButton = document.getElementById('game-log-btn');
    this.closeButton = document.getElementById('game-log-close');
    this.isOpen = false;
    this.renderTimer = null;

    this.setupUI();
    this.setupEventListeners();
    // Default: closed on phones, open on desktop
    this.setOpen(gameLogDefaultOpen(window.innerWidth));
  }

  setupUI() {
    this.toggleButton?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setOpen(!this.isOpen);
    });
    this.closeButton?.addEventListener('click', () => this.setOpen(false));
  }

  setupEventListeners() {
    LOG_EVENTS.forEach(event => {
      eventBus.on(event, () => this.scheduleRender());
    });
    window.addEventListener('resize', () => this.scheduleRender());
  }

  /** Collapse/expand. The panel is display:none when closed - it can never
   *  cover the action buttons, on any screen size. */
  setOpen(open) {
    this.isOpen = !!open;
    this.panel?.classList.toggle('hidden', !this.isOpen);
    if (this.toggleButton) {
      this.toggleButton.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
    }
    if (this.isOpen) this.render();
  }

  /** Re-render from the snapshot event log (used by the network controllers
   *  after every snapshot, so clients always match the host). */
  refresh() {
    if (!this.isOpen) return;
    this.render();
  }

  scheduleRender() {
    if (this.renderTimer) return;
    this.renderTimer = setTimeout(() => {
      this.renderTimer = null;
      this.refresh();
    }, 120);
  }

  render() {
    if (!this.list) return;
    const gs = this.getGameState?.();
    if (!gs) {
      this.list.innerHTML = '';
      return;
    }
    const entries = buildGameLogEntries(gs);
    if (entries.length === 0) {
      this.list.innerHTML = '<div class="game-log-empty">No events yet</div>';
      return;
    }
    this.list.innerHTML = entries.map(entry =>
      `<div class="game-log-entry">${entry.text}</div>`
    ).join('');
  }
}

export default GameLog;
