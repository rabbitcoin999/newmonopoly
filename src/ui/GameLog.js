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
    // Drag state: last position once the user moved the panel (then the CSS
    // anchor switches from bottom-left to explicit top/left)
    this.position = null;

    this.setupUI();
    this.setupDrag();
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

  /** Drag the window by its header (pointer events cover mouse + touch). */
  setupDrag() {
    const header = this.panel?.querySelector('.game-log-header');
    if (!header) return;

    header.addEventListener('pointerdown', (e) => {
      // The close button is not a handle
      if (e.target?.closest?.('#game-log-close')) return;
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      this.startDrag(e);
    });
  }

  startDrag(e) {
    const panel = this.panel;
    if (!panel) return;
    const parent = panel.offsetParent || panel.parentElement;
    if (!parent?.getBoundingClientRect) return;

    const rect = panel.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();
    // Freeze the current size and anchor: the CSS left+right / bottom pair
    // must not fight the dragged position
    panel.style.width = `${rect.width}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;

    // Keep the window fully inside the game screen
    const clamp = (left, top) => ({
      left: Math.min(Math.max(0, left), Math.max(0, parentRect.width - rect.width)),
      top: Math.min(Math.max(0, top), Math.max(0, parentRect.height - rect.height))
    });

    const apply = (clientX, clientY) => {
      const { left, top } = clamp(clientX - parentRect.left - offsetX, clientY - parentRect.top - offsetY);
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      this.position = { left, top };
    };
    apply(e.clientX, e.clientY);

    const move = (ev) => apply(ev.clientX, ev.clientY);
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  }

  /** Re-clamp a dragged window after a resize / orientation change. */
  clampPosition() {
    if (!this.position || !this.panel) return;
    const parent = this.panel.offsetParent || this.panel.parentElement;
    if (!parent?.getBoundingClientRect) return;
    const parentRect = parent.getBoundingClientRect();
    const width = this.panel.offsetWidth || 0;
    const height = this.panel.offsetHeight || 0;
    const left = Math.min(Math.max(0, this.position.left), Math.max(0, parentRect.width - width));
    const top = Math.min(Math.max(0, this.position.top), Math.max(0, parentRect.height - height));
    this.panel.style.left = `${left}px`;
    this.panel.style.top = `${top}px`;
    this.position = { left, top };
  }

  setupEventListeners() {
    LOG_EVENTS.forEach(event => {
      eventBus.on(event, () => this.scheduleRender());
    });
    window.addEventListener('resize', () => {
      this.scheduleRender();
      this.clampPosition();
    });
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
