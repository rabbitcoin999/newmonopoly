// Invite links: shareable URLs like https://host/path?room=CODE that open the
// multiplayer screen straight on the Join Room tab with the code filled in.

import { ROOM_CODE_LENGTH } from '../utils/Constants.js';

const CODE_PATTERN = new RegExp(`^[A-Z0-9]{${ROOM_CODE_LENGTH}}$`);

/**
 * Normalize a raw room code: trim, uppercase and validate the shape.
 * @param {string} raw
 * @returns {string|null} the normalized code, or null when invalid
 */
export function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

/**
 * Build the shareable invite URL for a room code. Any existing query string
 * or hash is dropped so the link only carries the room code.
 * @param {string} code
 * @param {Object} [opts] - explicit origin/pathname (tests); defaults to the
 *   current location so the link matches how the app is actually served.
 * @returns {string|null}
 */
export function buildInviteUrl(code, opts = {}) {
  const normalized = normalizeRoomCode(code);
  if (!normalized) return null;
  const origin = opts.origin ?? globalThis.location?.origin ?? '';
  const pathname = opts.pathname ?? globalThis.location?.pathname ?? '/';
  return `${origin}${pathname}?room=${normalized}`;
}

/**
 * Read an invite room code from a URL query string (?room=CODE).
 * @param {string} [search] - defaults to the current location's query string
 * @returns {string|null} normalized code, or null when absent/invalid
 */
export function getInviteRoomCode(search = globalThis.location?.search) {
  if (typeof search !== 'string' || !search) return null;
  try {
    return normalizeRoomCode(new URLSearchParams(search).get('room'));
  } catch {
    return null;
  }
}

/**
 * Remove the ?room= parameter from the current URL (history only, no reload).
 * Called right after the code is read so that a later page refresh lands on
 * the normal setup screen and its "Rejoin last game" button, instead of
 * forcing the user back to the join form forever.
 * @param {Object} [deps] - location/history overrides (tests)
 * @returns {boolean} true when the URL was changed
 */
export function cleanInviteUrl({ location = globalThis.location, history = globalThis.history } = {}) {
  try {
    if (!location || !history || typeof history.replaceState !== 'function') return false;
    const url = new URL(location.href);
    if (!url.searchParams.has('room')) return false;
    url.searchParams.delete('room');
    const query = url.searchParams.toString();
    history.replaceState(null, '', `${url.pathname}${query ? `?${query}` : ''}${url.hash}`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Text accompanying a shared invite link (native share sheet / clipboard).
 * @param {string} code
 * @returns {string}
 */
export function inviteShareText(code) {
  const normalized = normalizeRoomCode(code);
  return normalized
    ? `Join my 3D Monopoly game! Room code: ${normalized}`
    : 'Join my 3D Monopoly game!';
}

/**
 * Map a getRoomStatusByCode() result to the notice shown under the Join
 * button. Read-only: the Join button itself still performs the authoritative
 * checks, so a returning player can always rejoin from here.
 * @param {Object} [state]
 * @returns {{kind: 'error'|'info', message: string}|null} null = joinable
 */
export function describeInviteRoomStatus(state = {}) {
  if (state.exists === false) {
    return {
      kind: 'error',
      message: 'This room does not exist or has closed. Ask the host for a new invite link.'
    };
  }
  if (state.alreadyInRoom) {
    return {
      kind: 'info',
      message: state.status === 'playing'
        ? 'You are already in this game. Click Join to rejoin.'
        : 'You are already in this room. Click Join to take your seat.'
    };
  }
  if (state.status && state.status !== 'waiting') {
    return {
      kind: 'error',
      message: 'The game in this room has already started. New players can only join before the game begins.'
    };
  }
  if (Number.isFinite(state.maxPlayers) && Number.isFinite(state.playerCount) &&
      state.playerCount >= state.maxPlayers) {
    return {
      kind: 'error',
      message: `This room is full (${state.playerCount}/${state.maxPlayers} players).`
    };
  }
  return null;
}

/**
 * Whether a native share sheet is available (phones primarily).
 * @param {Object} [navigatorRef]
 * @returns {boolean}
 */
export function canUseShareSheet(navigatorRef = globalThis.navigator) {
  return typeof navigatorRef?.share === 'function';
}

/**
 * Share an invite link through the native share sheet when possible.
 * @param {string} code
 * @param {Object} [opts]
 * @param {Object} [opts.navigatorRef] - navigator override (tests)
 * @returns {Promise<boolean>} true when the invite was shared (or the user
 *   dismissed the sheet - no copy fallback wanted in that case), false when
 *   sharing is unavailable/failed and the caller should copy instead.
 */
export async function shareInvite(code, { navigatorRef = globalThis.navigator } = {}) {
  const normalized = normalizeRoomCode(code);
  if (!normalized || !canUseShareSheet(navigatorRef)) return false;
  try {
    await navigatorRef.share({
      title: '3D Monopoly',
      text: inviteShareText(normalized),
      url: buildInviteUrl(normalized)
    });
    return true;
  } catch (error) {
    // The user dismissed the share sheet - treat it as handled.
    if (error?.name === 'AbortError') return true;
    // Share failed (e.g. no target selected) - fall back to copying.
    return false;
  }
}

/**
 * Copy an invite link to the clipboard, with a legacy textarea fallback for
 * contexts without the async clipboard API.
 * @param {string} code
 * @param {Object} [opts]
 * @param {Object} [opts.navigatorRef]
 * @param {Object} [opts.document] - document override (tests)
 * @returns {Promise<boolean>}
 */
export async function copyInviteUrl(code, { navigatorRef = globalThis.navigator, document: doc = globalThis.document } = {}) {
  const url = buildInviteUrl(code);
  if (!url) return false;

  const clipboard = navigatorRef?.clipboard;
  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(url);
      return true;
    } catch {
      // fall through to the legacy path
    }
  }

  if (doc && typeof doc.createElement === 'function') {
    try {
      const textarea = doc.createElement('textarea');
      textarea.value = url;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      doc.body.appendChild(textarea);
      textarea.select();
      const ok = doc.execCommand('copy');
      textarea.remove();
      if (ok) return true;
    } catch {
      // ignore - copying simply failed
    }
  }
  return false;
}
