// Quick reactions for online games: a fixed set of 6 emojis sent over the
// realtime channel as display-only bursts. No database writes and never any
// free text - only emojis from this list may be sent or displayed.

// The fixed reaction set (exact requirement): 😂 😭 🤝 😎 😡 🎉
export const REACTION_EMOJIS = ['😂', '😭', '🤝', '😎', '😡', '🎉'];

// One reaction per player every 3 seconds.
export const REACTION_COOLDOWN_MS = 3000;

// How long a reaction stays next to the player's name.
export const REACTION_DISPLAY_MS = 3000;

const ALLOWED = new Set(REACTION_EMOJIS);

/**
 * Only the six fixed emojis are valid - anything else (free text, unknown
 * emoji, non-strings) is rejected before sending and before displaying.
 * @param {string} emoji
 * @returns {boolean}
 */
export function isValidReaction(emoji) {
  return typeof emoji === 'string' && ALLOWED.has(emoji);
}

/**
 * Whether a player may send a reaction right now (cooldown: one per
 * REACTION_COOLDOWN_MS). `lastSentAt` is a monotonic timestamp
 * (performance.now()) or null for never.
 * @param {number} now monotonic timestamp
 * @param {number|null} lastSentAt
 * @param {number} [cooldownMs]
 * @returns {boolean}
 */
export function canSendReaction(now, lastSentAt, cooldownMs = REACTION_COOLDOWN_MS) {
  if (lastSentAt == null) return true;
  return now - lastSentAt >= cooldownMs;
}

/**
 * Milliseconds until the next reaction is allowed (0 = now).
 * @param {number} now monotonic timestamp
 * @param {number|null} lastSentAt
 * @param {number} [cooldownMs]
 * @returns {number}
 */
export function nextReactionAllowedInMs(now, lastSentAt, cooldownMs = REACTION_COOLDOWN_MS) {
  if (lastSentAt == null) return 0;
  return Math.max(0, cooldownMs - (now - lastSentAt));
}
