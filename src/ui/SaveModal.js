// Save/Load Modal - titled save slots for saving and loading games
//
// Save mode:   pick a slot, type a title, save
// Load mode:   pick a slot to load (used on the setup screen)

import { SAVE_SLOTS } from '../core/SaveManager.js';
import { TOKENS } from '../utils/Constants.js';
import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

export class SaveModal {
  constructor() {
    // Create the modal element and append to game screen
    this.element = document.createElement('div');
    this.element.id = 'save-modal';
    this.element.className = 'popup hidden';
    this.element.innerHTML = `
      <div class="popup-content save-modal-content">
        <div class="save-modal-header">
          <h3 id="save-modal-title">Save Game</h3>
          <button id="save-mode-switch" class="save-mode-switch">📂 Load Game</button>
        </div>
        <div id="save-slots" class="save-slots"></div>
        <div class="save-title-row hidden" id="save-title-row">
          <label for="save-title-input">Title:</label>
          <input type="text" id="save-title-input" maxlength="40" placeholder="e.g. Family game night">
        </div>
        <div class="popup-actions">
          <button id="save-cancel-btn" class="action-btn">Cancel</button>
          <button id="save-confirm-btn" class="action-btn primary hidden">Save</button>
          <button id="save-delete-btn" class="action-btn danger hidden">Delete</button>
        </div>
      </div>
    `;
    document.body.appendChild(this.element);

    this.slotsContainer = this.element.querySelector('#save-slots');
    this.titleRow = this.element.querySelector('#save-title-row');
    this.titleInput = this.element.querySelector('#save-title-input');
    this.confirmBtn = this.element.querySelector('#save-confirm-btn');
    this.deleteBtn = this.element.querySelector('#save-delete-btn');
    this.cancelBtn = this.element.querySelector('#save-cancel-btn');
    this.modalTitle = this.element.querySelector('#save-modal-title');
    this.modeSwitchBtn = this.element.querySelector('#save-mode-switch');

    this.mode = 'save';            // 'save' | 'load'
    this.selectedSlot = null;      // slot awaiting title confirmation
    this.saves = [];               // latest list from SaveManager
    this.onConfirm = null;         // (slot, title) => void
    this.onLoad = null;            // (slot) => void
    this.onDelete = null;          // (slot) => void
    this.onSwitchMode = null;      // () => void - switch save/load modes

    this.bindActions();
  }

  bindActions() {
    // Slot clicks (event delegation - slots are re-rendered)
    this.slotsContainer.addEventListener('click', (e) => {
      const slotEl = e.target.closest('.save-slot');
      if (!slotEl || slotEl.classList.contains('disabled')) return;
      this.onSlotClick(slotEl.dataset.slot);
    });

    this.cancelBtn.addEventListener('click', () => this.hide());
    this.confirmBtn.addEventListener('click', () => this.confirmSave());
    this.modeSwitchBtn.addEventListener('click', () => this.onSwitchMode?.());

    this.deleteBtn.addEventListener('click', () => {
      if (this.selectedSlot && this.onDelete) {
        this.onDelete(this.selectedSlot);
        this.renderSlots(); // refresh list after delete
        this.deselect();
      }
    });

    // Enter key confirms the save title
    this.titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.confirmSave();
    });
  }

  // === SAVE MODE ===

  showSave(saves, defaultTitle, onConfirm, onDelete, onSwitchMode) {
    this.mode = 'save';
    this.modalTitle.textContent = 'Save Game';
    this.modeSwitchBtn.textContent = '📂 Load Game';
    this.saves = saves;
    this.onConfirm = onConfirm;
    this.onDelete = onDelete;
    this.onLoad = null;
    this.onSwitchMode = onSwitchMode || null;
    this.defaultTitle = defaultTitle;
    this.modeSwitchBtn.classList.toggle('hidden', !this.onSwitchMode);
    this.deselect();
    this.renderSlots();
    this.element.classList.remove('hidden');
  }

  // === LOAD MODE (setup screen) ===

  showLoad(saves, onLoad, onSwitchMode) {
    this.mode = 'load';
    this.modalTitle.textContent = 'Load Game';
    this.modeSwitchBtn.textContent = '💾 Save Game';
    this.saves = saves;
    this.onLoad = onLoad;
    this.onConfirm = null;
    this.onDelete = null;
    this.onSwitchMode = onSwitchMode || null;
    this.modeSwitchBtn.classList.toggle('hidden', !this.onSwitchMode);
    this.deselect();
    this.renderSlots();
    this.element.classList.remove('hidden');
  }

  hide() {
    this.element.classList.add('hidden');
    this.titleInput.blur();
  }

  // Click on a slot in the list
  onSlotClick(slot) {
    const save = this.saves.find(s => s.slot === slot);

    if (this.mode === 'load') {
      if (!save?.exists) return;
      this.onLoad?.(slot);
      this.hide();
      return;
    }

    // Save mode: select slot and show the title input
    this.selectedSlot = slot;
    this.slotsContainer.querySelectorAll('.save-slot').forEach(el => {
      el.classList.toggle('selected', el.dataset.slot === slot);
    });

    // Prefill title: existing title, or auto-generated default
    this.titleInput.value = save?.exists ? save.title : (this.defaultTitle || '');
    this.titleRow.classList.remove('hidden');
    this.confirmBtn.classList.remove('hidden');
    this.confirmBtn.textContent = save?.exists ? 'Overwrite' : 'Save';
    this.deleteBtn.classList.toggle('hidden', !save?.exists);
    this.titleInput.focus();
    this.titleInput.select();
  }

  deselect() {
    this.selectedSlot = null;
    this.titleRow.classList.add('hidden');
    this.confirmBtn.classList.add('hidden');
    this.deleteBtn.classList.add('hidden');
  }

  confirmSave() {
    if (!this.selectedSlot || !this.onConfirm) return;
    const title = this.titleInput.value.trim() || this.defaultTitle || `Save ${this.selectedSlot}`;
    this.onConfirm(this.selectedSlot, title);
    this.hide();
  }

  // Render the slot list
  renderSlots() {
    this.slotsContainer.innerHTML = this.saves.map(save => {
      const label = save.isAuto ? '⚡ Auto-save' : `Slot ${save.slot}`;
      const disabled = (this.mode === 'load' && !save.exists) ? 'disabled' : '';

      let details;
      if (save.exists) {
        const players = (save.preview || []).map(p => {
          const emoji = TOKENS[p.token]?.emoji || p.emoji || '?';
          const tag = p.isAI ? ' (AI)' : '';
          return `<span class="save-player">${emoji} ${escapeHtml(p.name)}${tag} ${formatMoney(p.money)}</span>`;
        }).join('');
        const date = new Date(save.savedAt);
        const dateStr = `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        details = `
          <div class="save-slot-title">${escapeHtml(save.title)}</div>
          <div class="save-slot-players">${players}</div>
          <div class="save-slot-meta">Turn ${save.turn} · ${dateStr}</div>
        `;
      } else {
        details = `<div class="save-slot-title empty">Empty</div>`;
      }

      return `
        <div class="save-slot ${disabled} ${this.selectedSlot === save.slot ? 'selected' : ''}" data-slot="${save.slot}">
          <div class="save-slot-label">${label}</div>
          ${details}
        </div>
      `;
    }).join('');
  }
}

// Escape user-entered titles/names for safe HTML insertion
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

export default SaveModal;
