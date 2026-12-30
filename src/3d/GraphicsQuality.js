// Graphics quality presets + persistence.
// UI (ui/GraphicsSettings.js) writes the selection; SceneManager and Room read
// it and listen for the 'graphics:qualityChanged' event to apply it live.

import eventBus from '../utils/EventBus.js';

export const QUALITY_PRESETS = {
  performance: {
    id: 'performance',
    label: 'Performance',
    hint: '1× resolution, no shadows or reflections, reduced decor',
    pixelRatioCap: 1.0,
    shadows: false,
    shadowMapSize: 512,
    environment: false,
    decor: 'essential',
    fireAnimation: false,
    roomLights: false
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    hint: 'Recommended — 1.5× resolution, 1024 shadows, full room',
    pixelRatioCap: 1.5,
    shadows: true,
    shadowMapSize: 1024,
    environment: true,
    decor: 'full',
    fireAnimation: true,
    roomLights: true
  },
  high: {
    id: 'high',
    label: 'High',
    hint: 'Best visuals — up to 2× resolution, 2048 shadows (dedicated GPU)',
    pixelRatioCap: 2.0,
    shadows: true,
    shadowMapSize: 2048,
    environment: true,
    decor: 'full',
    fireAnimation: true,
    roomLights: true
  }
};

export const QUALITY_ORDER = ['performance', 'balanced', 'high'];
export const DEFAULT_QUALITY = 'balanced';
const STORAGE_KEY = 'monopoly.graphicsQuality';

function storageAvailable() {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function getQualityId() {
  if (!storageAvailable()) return DEFAULT_QUALITY;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return QUALITY_PRESETS[saved] ? saved : DEFAULT_QUALITY;
  } catch {
    return DEFAULT_QUALITY;
  }
}

export function getQuality() {
  return QUALITY_PRESETS[getQualityId()] || QUALITY_PRESETS[DEFAULT_QUALITY];
}

export function setQuality(id) {
  const preset = QUALITY_PRESETS[id];
  if (!preset) return null;
  if (storageAvailable()) {
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // ignore quota / privacy-mode failures
    }
  }
  eventBus.emit('graphics:qualityChanged', { id, quality: preset });
  return preset;
}
