// Random round events (Fast Mode only): every 4th round one random event
// lasts for exactly that round. Pure helpers live here so the rules can be
// unit tested; GameState owns the authoritative active event.

import { FAST_MODE } from '../utils/Constants.js';

// The four event types and the round cadence
export const ROUND_EVENT_TYPES = ['rent3x', 'halfPrice', 'go2x', 'noTax'];
export const ROUND_EVENT_INTERVAL = 4;

// Short HUD badge text per event type
export const ROUND_EVENT_LABELS = {
  rent3x: '💰 Rent ×3',
  halfPrice: '🏷️ Properties −50%',
  go2x: '💵 GO ×2',
  noTax: '🚫 No taxes'
};

// Full announcement shown when the round starts
export function roundEventAnnouncement(type) {
  switch (type) {
    case 'rent3x': return '💰 ROUND EVENT: Rent is 3× this round!';
    case 'halfPrice': return '🏷️ ROUND EVENT: Unowned properties are 50% off this round!';
    case 'go2x': return '💵 ROUND EVENT: GO salary is doubled this round!';
    case 'noTax': return '🚫 ROUND EVENT: No taxes this round!';
    default: return '';
  }
}

/**
 * Pick the event for a round. `rng` is injectable for tests.
 * @param {number} round
 * @param {() => number} [rng] returns [0, 1)
 * @returns {{type: string, round: number}}
 */
export function pickRandomRoundEvent(round, rng = Math.random) {
  const type = ROUND_EVENT_TYPES[Math.floor(rng() * ROUND_EVENT_TYPES.length)] || ROUND_EVENT_TYPES[0];
  return { type, round };
}

/**
 * Should a new round event start with the given round number?
 * @param {number} round current round (turnNumber)
 * @param {Object} opts
 * @param {boolean} opts.fastMode
 * @param {boolean} opts.randomEvents option enabled
 * @param {number} [opts.rounds] total rounds in the match
 */
export function shouldStartRoundEvent(round, { fastMode, randomEvents, rounds = FAST_MODE.ROUNDS } = {}) {
  if (!fastMode || !randomEvents) return false;
  if (round > rounds) return false;
  return round > 0 && round % ROUND_EVENT_INTERVAL === 0;
}

/**
 * Is the given event type active right now? Effects are gated on Fast Mode
 * being on (the option is Fast Mode only) and on the event still belonging
 * to the current round.
 */
export function isRoundEventActive(gs, type) {
  if (!gs || !gs.fastMode || !gs.randomEvents) return false;
  const event = gs.activeRoundEvent;
  if (!event || event.type !== type) return false;
  return event.round === gs.turnNumber;
}

/**
 * Validate a round event coming from a snapshot or save.
 * @param {Object} raw
 * @returns {{type: string, round: number}|null}
 */
export function sanitizeRoundEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!ROUND_EVENT_TYPES.includes(raw.type)) return null;
  const round = Number(raw.round);
  if (!Number.isInteger(round) || round <= 0) return null;
  return { type: raw.type, round };
}
