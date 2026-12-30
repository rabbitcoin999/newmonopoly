// GraphicsSettings - HUD quality popover (Performance / Balanced / High)

import {
  QUALITY_PRESETS,
  QUALITY_ORDER,
  getQualityId,
  setQuality
} from '../3d/GraphicsQuality.js';

export class GraphicsSettings {
  constructor() {
    this.button = document.getElementById('graphics-btn');
    this.popover = document.getElementById('graphics-popover');
    this.options = this.popover ? Array.from(this.popover.querySelectorAll('.graphics-option')) : [];
    this.hint = document.getElementById('graphics-hint');

    if (!this.button || !this.popover) return;

    this.bindActions();
    this.syncUI(getQualityId());
  }

  bindActions() {
    this.button.addEventListener('click', (e) => {
      e.stopPropagation();
      this.popover.classList.toggle('hidden');
    });

    document.addEventListener('click', (e) => {
      if (!this.popover.classList.contains('hidden') &&
          !this.popover.contains(e.target) && e.target !== this.button) {
        this.popover.classList.add('hidden');
      }
    });

    this.options.forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.quality;
        if (!QUALITY_PRESETS[id]) return;
        setQuality(id);
        this.syncUI(id);
      });
    });
  }

  syncUI(id) {
    this.options.forEach(btn => {
      const active = btn.dataset.quality === id;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (this.hint) {
      this.hint.textContent = QUALITY_PRESETS[id]?.hint || '';
    }
    this.button.title = `Graphics: ${QUALITY_PRESETS[id]?.label || id}`;
  }
}

export default GraphicsSettings;
