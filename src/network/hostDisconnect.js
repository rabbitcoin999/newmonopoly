// Shown on clients when the host has been gone for the grace period.
// There is no host migration: the only safe recovery is returning to the
// main menu with all multiplayer state reset (a page reload does that).

const RELOAD_DELAY_MS = 2000;

/**
 * Show the "Host disconnected" notice and reload back to the main menu.
 * Accepts optional doc/window so it can be unit tested without a browser.
 */
export function showHostDisconnectedAndExit({
  doc = globalThis.document,
  win = globalThis.window,
  reloadDelayMs = RELOAD_DELAY_MS,
  reload = null
} = {}) {
  // The last room code is deliberately KEPT: the host's disconnect may be a
  // temporary connection drop and the game can continue when they return.
  // The main menu then offers "Rejoin last game" so a kicked player can get
  // back into the running game (a rejoin without a live host fails with a
  // clear message after a short wait).

  const doReload = typeof reload === 'function'
    ? reload
    : () => {
        try {
          win?.location?.reload();
        } catch {
          // ignore environments without a location
        }
      };

  if (doc?.body && !doc.getElementById('host-disconnected-overlay')) {
    const overlay = doc.createElement('div');
    overlay.id = 'host-disconnected-overlay';
    overlay.className = 'modal';
    overlay.innerHTML = `
      <div class="modal-content">
        <h2>Host disconnected</h2>
        <p>The host has left the game. Returning to the main menu...<br>
        If the host returns, use "Rejoin last game" to get back in.</p>
        <button id="host-disconnected-menu-btn" class="action-btn primary">Return to Main Menu</button>
      </div>
    `;
    doc.body.appendChild(overlay);
    overlay.querySelector('#host-disconnected-menu-btn')?.addEventListener('click', doReload);
  }

  const timerFn = win?.setTimeout
    ? win.setTimeout.bind(win)
    : globalThis.setTimeout;
  timerFn(doReload, reloadDelayMs);
}

export default showHostDisconnectedAndExit;
