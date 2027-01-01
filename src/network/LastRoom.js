// Remember the last online room so a refreshed page can offer "Rejoin".

import EventBus from '../utils/EventBus.js';

const LAST_ROOM_KEY = 'monopoly_last_room_code';

function safeStorage(storage) {
  try {
    return storage || globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function notifyChanged() {
  try {
    EventBus.emit('multiplayer:lastRoomChanged');
  } catch {
    // event bus is best-effort for UI refresh
  }
}

export function getLastRoomCode(storage = null) {
  const store = safeStorage(storage);
  if (!store) return null;
  try {
    const code = store.getItem(LAST_ROOM_KEY);
    return typeof code === 'string' && /^[A-Z0-9]{6}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

export function setLastRoomCode(code, storage = null) {
  const store = safeStorage(storage);
  if (!store) return;
  try {
    if (typeof code === 'string' && code.trim()) {
      const normalized = code.trim().toUpperCase();
      const changed = store.getItem(LAST_ROOM_KEY) !== normalized;
      store.setItem(LAST_ROOM_KEY, normalized);
      if (changed) notifyChanged();
    }
  } catch {
    // localStorage can be unavailable in private/restricted contexts
  }
}

export function clearLastRoomCode(storage = null) {
  const store = safeStorage(storage);
  if (!store) return;
  try {
    const had = store.getItem(LAST_ROOM_KEY) !== null;
    store.removeItem(LAST_ROOM_KEY);
    if (had) notifyChanged();
  } catch {
    // ignore
  }
}
