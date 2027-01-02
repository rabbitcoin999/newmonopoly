// CameraSettings - HUD popover to switch between the free orbit camera and
// the chase cam (also toggled with the C key). The choice is persisted and
// applied by SceneManager's ChaseCam on every screen.

import {
  CAMERA_MODES,
  getPreferredCameraMode,
  setPreferredCameraMode
} from '../3d/ChaseCam.js';
import eventBus from '../utils/EventBus.js';

export class CameraSettings {
  constructor() {
    this.button = document.getElementById('camera-btn');
    this.popover = document.getElementById('camera-popover');
    this.options = this.popover ? Array.from(this.popover.querySelectorAll('.graphics-option')) : [];

    if (!this.button || !this.popover) return;

    this.unsubscribe = eventBus.on('camera:modeChanged', ({ mode }) => this.syncUI(mode));

    this.bindActions();
    this.syncUI(getPreferredCameraMode());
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
        setPreferredCameraMode(btn.dataset.camera);
      });
    });

    // C toggles between free and chase. Never while typing in a field, never
    // with modifiers (Ctrl+C / Cmd+C are copy), never on key auto-repeat.
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.target?.matches?.('input, select, textarea')) return;
      if (e.key === 'c' || e.key === 'C') {
        const next = getPreferredCameraMode() === CAMERA_MODES.CHASE
          ? CAMERA_MODES.FREE
          : CAMERA_MODES.CHASE;
        setPreferredCameraMode(next);
      }
    });
  }

  syncUI(mode) {
    this.options.forEach(btn => {
      const active = btn.dataset.camera === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    this.button.title = mode === CAMERA_MODES.CHASE
      ? 'Camera: Chase (C to switch)'
      : 'Camera: Free (C to switch)';
  }

  dispose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }
}

export default CameraSettings;
