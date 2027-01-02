// Turn timer (online games): pure, DOM-free helpers.
//
// The host is authoritative: it owns the countdown and, on expiry, applies
// the safest default for whatever decision is stalling the game. Clients only
// render the countdown from the snapshot ({seconds, running, secondsLeft}) -
// never from wall clocks, which would break on device clock skew.

import { TURN_PHASES, JAIL_BAIL, GAME_PHASES } from '../utils/Constants.js';

// Host-selectable turn timer options for the room creation form (seconds;
// 0 = off, the default).
export const TURN_TIMER_OPTIONS = [0, 30, 60, 90];

/**
 * Normalize a raw turn-timer selection to one of the supported options.
 * Anything unknown (old rooms, tampered payloads, empty form fields) is Off.
 * @param {string|number|null} raw
 * @returns {number} 0 | 30 | 60 | 90
 */
export function normalizeTurnTimerSeconds(raw) {
  const value = Number(raw);
  return TURN_TIMER_OPTIONS.includes(value) ? value : 0;
}

/**
 * Which safest default should the host take for the current player?
 * Returns null when nothing may be forced right now (animations, auctions,
 * non-decision phases). Order matters: blocking prompts are resolved before
 * the phase defaults.
 *
 * Defaults per requirement:
 * - unpaid debt  -> auto-resolve (liquidate, else bankrupt) - never deadlock
 * - trade offer  -> reject (expired)
 * - buy prompt   -> decline to buy (starts the auction)
 * - in jail      -> pay bail ONLY when forced (last jail turn and affordable),
 *                   otherwise roll for doubles
 * - otherwise    -> roll (PRE_ROLL, incl. an owed extra roll) / end the turn
 *
 * @param {GameState} gs live GameState (host)
 * @returns {'resolve_debt'|'reject_trade'|'decline_buy'|'pay_jail'|'roll'|'end_turn'|null}
 */
export function resolveTurnTimerAction(gs) {
  if (!gs || gs.phase === GAME_PHASES.GAME_OVER) return null;
  const player = gs.getCurrentPlayer?.();
  if (!player) return null;

  // Decision phases the timer must never touch: the auction dialog runs its
  // own per-bidder auto-pass countdown.
  if (gs.turnPhase === TURN_PHASES.AUCTION || gs.auction?.isActive) return null;
  // Mid-roll / mid-walk / landing: the animation pause handles these.
  if (gs.turnPhase === TURN_PHASES.ROLLING ||
      gs.turnPhase === TURN_PHASES.MOVING ||
      gs.turnPhase === TURN_PHASES.LANDED) return null;

  // 1. Unpaid debt: resolve it automatically so the game cannot deadlock.
  if (gs.awaitingDebt) return 'resolve_debt';

  // 2. A trade on the table (proposer waiting or responder deciding): reject.
  if (gs.pendingTrade) return 'reject_trade';

  // 3. Jail: pay bail only when it is the forced turn (3rd jail turn);
  //    otherwise roll for doubles. If bail is unaffordable, roll anyway -
  //    the failed roll leads to the forced payment, and the next timeout
  //    resolves that debt automatically.
  if (player.inJail && gs.turnPhase === TURN_PHASES.PRE_ROLL) {
    if (player.jailTurns >= 2 && player.canAfford(JAIL_BAIL)) return 'pay_jail';
    return 'roll';
  }

  // 4. Buy prompt: decline to buy (the property goes to auction).
  if (gs.turnPhase === TURN_PHASES.ACTION) return 'decline_buy';

  // 5. POST_ROLL: an owed extra roll is taken for the player, otherwise the
  //    turn ends. A bankrupt player must simply be moved past.
  if (gs.turnPhase === TURN_PHASES.POST_ROLL) {
    if (gs.lastDiceRoll?.isDoubles && !player.inJail && !player.isBankrupt) {
      return 'roll';
    }
    return 'end_turn';
  }

  // 6. Waiting for the roll (includes PRE_ROLL not in jail).
  if (gs.turnPhase === TURN_PHASES.PRE_ROLL) return 'roll';

  return null;
}

/**
 * Pure tick policy for the host's driver loop: what should happen to the
 * countdown right now?
 *
 * @param {GameState} gs host GameState carrying the timer fields
 * @param {Object} opts
 * @param {number} opts.now host clock (ms)
 * @param {boolean} opts.animating dice/token animation on screen
 * @param {boolean} opts.auctionActive an auction owns the interaction
 * @returns {'pause'|'resume'|'fire'|'none'}
 */
export function evaluateTurnTimerTick(gs, { now, animating, auctionActive }) {
  if (!gs || !gs.turnTimerSeconds) return 'none';
  if (gs.phase === GAME_PHASES.GAME_OVER) return 'none';

  // The timer must not run while an animation or an auction is on screen.
  if (animating || auctionActive) {
    return gs.turnTimerDeadline != null ? 'pause' : 'none';
  }
  // Coming out of a pause (animation/auction finished): put the remaining
  // time back on the clock.
  if (gs.turnTimerDeadline == null && gs.turnTimerRemaining != null) {
    return 'resume';
  }
  // Running and out of time: the host takes the safest default.
  if (gs.turnTimerDeadline != null && now >= gs.turnTimerDeadline) {
    return 'fire';
  }
  return 'none';
}
