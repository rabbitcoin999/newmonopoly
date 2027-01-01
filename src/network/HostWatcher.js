// Watches the host's presence on a client and fires once after the host has
// been gone for the grace period. No host migration: clients simply return to
// the main menu.

import { DISCONNECT_GRACE_PERIOD } from '../utils/Constants.js';
import { isPresenceOnline } from './multiplayerState.js';

export class HostWatcher {
  constructor({
    hostId = null,
    gracePeriod = DISCONNECT_GRACE_PERIOD,
    onHostLost = null,
    // Wrapped so the browser's window.setTimeout is never invoked with a
    // foreign `this` (Chrome throws "Illegal invocation" for that).
    setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
    clearTimeoutFn = (id) => clearTimeout(id)
  } = {}) {
    this.hostId = hostId;
    this.gracePeriod = gracePeriod;
    this.onHostLost = onHostLost;
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.timer = null;
    this.active = false;
    this.lost = false;
  }

  /**
   * Start watching. If no presence snapshot is supplied yet, the grace timer
   * starts now so a client that joins an already-abandoned room still exits.
   */
  start(presenceState = null) {
    if (!this.hostId) return;
    this.active = true;
    this.lost = false;
    if (presenceState) {
      this.update(presenceState);
    } else {
      this._schedule();
    }
  }

  /** Feed a new presence state snapshot. */
  update(presenceState) {
    if (!this.active || this.lost) return;
    if (isPresenceOnline(presenceState, this.hostId)) {
      this._clear();
    } else {
      this._schedule();
    }
  }

  _schedule() {
    if (this.timer || this.lost || !this.active) return;
    this.timer = this.setTimeoutFn(() => {
      this.timer = null;
      if (!this.active || this.lost) return;
      this.lost = true;
      this.active = false;
      this.onHostLost?.();
    }, this.gracePeriod);
  }

  _clear() {
    if (!this.timer) return;
    this.clearTimeoutFn(this.timer);
    this.timer = null;
  }

  stop() {
    this.active = false;
    this._clear();
  }

  get waiting() {
    return !!this.timer;
  }
}

export default HostWatcher;
