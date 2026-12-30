// SoundSettings - HUD sound toggle + volume popover for the AudioManager

import { audioManager } from '../audio/AudioManager.js';

export class SoundSettings {
  constructor() {
    this.button = document.getElementById('sound-btn');
    this.popover = document.getElementById('sound-popover');
    this.enabledCheckbox = document.getElementById('sound-enabled');
    this.volumeSlider = document.getElementById('sound-volume');
    this.volumeLabel = document.getElementById('sound-volume-label');

    if (!this.button) return;

    this.syncUI();
    this.bindActions();
  }

  bindActions() {
    // Toggle popover
    this.button.addEventListener('click', (e) => {
      e.stopPropagation();
      this.popover.classList.toggle('hidden');
    });

    // Close when clicking elsewhere
    document.addEventListener('click', (e) => {
      if (!this.popover.contains(e.target) && e.target !== this.button) {
        this.popover.classList.add('hidden');
      }
    });

    this.enabledCheckbox.addEventListener('change', () => {
      audioManager.setEnabled(this.enabledCheckbox.checked);
      this.updateButtonIcon();
    });

    this.volumeSlider.addEventListener('input', () => {
      const vol = parseInt(this.volumeSlider.value) / 100;
      audioManager.setVolume(vol);
      this.volumeLabel.textContent = `${this.volumeSlider.value}%`;
      // Auto-unmute when the user raises volume
      if (vol > 0 && !audioManager.enabled) {
        audioManager.setEnabled(true);
        this.enabledCheckbox.checked = true;
        this.updateButtonIcon();
      }
    });
  }

  syncUI() {
    this.enabledCheckbox.checked = audioManager.enabled;
    this.volumeSlider.value = Math.round(audioManager.volume * 100);
    this.volumeLabel.textContent = `${Math.round(audioManager.volume * 100)}%`;
    this.updateButtonIcon();
  }

  updateButtonIcon() {
    this.button.textContent = audioManager.enabled ? '🔊' : '🔇';
    this.button.title = audioManager.enabled ? 'Sound Settings' : 'Sound Off';
  }
}

export default SoundSettings;
