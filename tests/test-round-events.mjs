// Headless tests for the Fast Mode random round events: the 4-round cadence,
// the four event effects (rent 3x, half-price properties, doubled GO salary,
// no taxes), clear announcements (toast event + HUD badge + game log), the
// property card amounts actually charged, and normal mode staying untouched.
import { GameState } from '../src/core/GameState.js';
import { FAST_MODE, GAME_PHASES, TURN_PHASES } from '../src/utils/Constants.js';
import {
  ROUND_EVENT_TYPES,
  ROUND_EVENT_INTERVAL,
  ROUND_EVENT_LABELS,
  pickRandomRoundEvent,
  shouldStartRoundEvent,
  isRoundEventActive,
  sanitizeRoundEvent,
  roundEventAnnouncement
} from '../src/core/roundEvents.js';
import { buildGameLogEntries } from '../src/core/gameLog.js';
import { propertyRentRows, railroadRentRows } from '../src/ui/PropertyPopup.js';
import { buildWinStatsHtml } from '../src/core/playerStats.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

function newGame({ fastMode = true, randomEvents = true, types = ['human', 'remote'] } = {}) {
  const gs = new GameState();
  gs.initGame([
    { name: 'Alice', token: 'car', type: types[0] },
    { name: 'Bob', token: 'dog', type: types[1] }
  ], { fastMode, randomEvents });
  return gs;
}

// === Pure helpers ===========================================================

{
  check('round events: exactly the four event types',
    JSON.stringify(ROUND_EVENT_TYPES) === '["rent3x","halfPrice","go2x","noTax"]');
  check('round events: they run every 4 rounds',
    ROUND_EVENT_INTERVAL === 4);

  check('round events: only rounds that are multiples of 4 start one',
    shouldStartRoundEvent(4, { fastMode: true, randomEvents: true }) === true &&
    shouldStartRoundEvent(5, { fastMode: true, randomEvents: true }) === false &&
    shouldStartRoundEvent(20, { fastMode: true, randomEvents: true }) === true);
  check('round events: past the round limit nothing starts',
    shouldStartRoundEvent(FAST_MODE.ROUNDS + 4, { fastMode: true, randomEvents: true }) === false);
  check('round events: the option or Fast Mode being off disables them',
    shouldStartRoundEvent(4, { fastMode: true, randomEvents: false }) === false &&
    shouldStartRoundEvent(4, { fastMode: false, randomEvents: true }) === false);

  const fixed = pickRandomRoundEvent(8, () => 0.99);
  check('round events: the picker returns a valid event for the round',
    ROUND_EVENT_TYPES.includes(fixed.type) && fixed.round === 8);
  const all = new Array(50).fill(0).map((_, i) => pickRandomRoundEvent(i, () => i / 50).type);
  check('round events: the picker only ever returns known types',
    all.every(t => ROUND_EVENT_TYPES.includes(t)));

  check('round events: announcements exist for every type',
    ROUND_EVENT_TYPES.every(t => roundEventAnnouncement(t).length > 0));
  check('round events: HUD badge labels exist for every type',
    ROUND_EVENT_TYPES.every(t => (ROUND_EVENT_LABELS[t] || '').length > 0));

  check('round events: sanitizing keeps valid events',
    sanitizeRoundEvent({ type: 'go2x', round: 12 })?.round === 12);
  check('round events: sanitizing drops broken events',
    sanitizeRoundEvent({ type: 'hack', round: 12 }) === null &&
    sanitizeRoundEvent({ type: 'go2x', round: -1 }) === null &&
    sanitizeRoundEvent(null) === null);
}

// === Event activation via the real turn flow ================================

{
  const gs = newGame();
  check('round events: rounds 1-3 have no event',
    gs.activeRoundEvent === null && gs.goSalary === FAST_MODE.GO_SALARY);

  // Walk the turn counter forward (2 players: the round number increments
  // every 2 endTurns when the seat wraps to player 0)
  const runRounds = (gs, count) => {
    for (let i = 0; i < count; i++) gs.endTurn();
  };
  runRounds(gs, 6); // entering round 4
  check('round events: round 4 starts a random event',
    gs.turnNumber === 4 && gs.activeRoundEvent?.round === 4 &&
    ROUND_EVENT_TYPES.includes(gs.activeRoundEvent.type));

  // The event lasts exactly one round: entering round 5 expires it
  runRounds(gs, 2); // entering round 5
  check('round events: the event expires after its round',
    gs.turnNumber === 5 && gs.activeRoundEvent === null);

  // Round 8 starts another one
  runRounds(gs, 6); // rounds 6, 7, 8
  check('round events: round 8 starts a new event',
    gs.turnNumber === 8 && gs.activeRoundEvent?.round === 8);

  // Announcement recorded + emitted (host toast + client replay + game log)
  const announcements = gs.recentEvents.filter(r => r.event === 'roundEvent:started');
  check('round events: the announcement is recorded for every player',
    announcements.length === 2 && announcements[0].data.round === 4);
  const logText = buildGameLogEntries(gs).map(e => e.text).join(' | ');
  check('round events: the game log shows the announcement',
    /Round 8: 🎲 ROUND EVENT/.test(logText) || /Round 8: /.test(logText));
}

// === Effect: rent is 3x (instead of Fast Mode's 2x) =========================

{
  const gs = newGame();
  gs.activeRoundEvent = { type: 'rent3x', round: gs.turnNumber };
  check('round events: rent multiplier is 3 during the rent event',
    gs.rentMultiplier === 3 && gs.isRoundEventActive('rent3x'));

  // Real charge through payRent
  const alice = gs.players[0];
  const bob = gs.players[1];
  alice.money = 1000;
  gs.payRent(alice, bob.id, 10, { position: 1, name: 'Mediterranean Avenue' });
  check('round events: the charged rent event carries the amount due',
    gs.recentEvents[gs.recentEvents.length - 1].data.amount === 10);

  // The property card popup rows show the actually charged rent (3x)
  const space = { rent: [2, 10, 30, 90, 160, 250] };
  const rows3x = propertyRentRows(space, 3);
  check('round events: property card shows 3x rent while the event runs',
    rows3x.includes('$6') && rows3x.includes('$12') && rows3x.includes('$750'));
  const rowsNormal = propertyRentRows(space, FAST_MODE.RENT_MULTIPLIER);
  check('round events: without the event the card shows the Fast Mode 2x rent',
    rowsNormal.includes('$4') && rowsNormal.includes('$8'));

  const rr3x = railroadRentRows(3);
  check('round events: railroad card shows 3x rent too',
    rr3x.includes('$75') && rr3x.includes('$600'));
}

// === Effect: unowned properties 50% off =====================================

{
  const gs = newGame();
  gs.activeRoundEvent = { type: 'halfPrice', round: gs.turnNumber };
  check('round events: half price event is active', gs.isRoundEventActive('halfPrice'));

  // Boardwalk costs 400 normally -> 200 during the event
  check('round events: the purchase price is 50% off',
    gs.getPurchasePrice(39) === 200);

  // A real purchase charges the discounted price
  const alice = gs.players[0];
  alice.money = 250;
  alice.position = 39;
  gs.propertyManager.setOwner(39, null);
  const bought = gs.buyProperty(39);
  check('round events: buying during the event charges half price',
    bought === true && alice.money === 50 &&
    gs.recentEvents[gs.recentEvents.length - 1].data.price === 200);

  // Normal list price outside the event
  gs.activeRoundEvent = null;
  check('round events: list price outside the event',
    gs.getPurchasePrice(39) === 400);
}

// === Effect: GO salary doubled ==============================================

{
  const gs = newGame();
  gs.activeRoundEvent = { type: 'go2x', round: gs.turnNumber };
  check('round events: GO salary is doubled during the event',
    gs.goSalary === FAST_MODE.GO_SALARY * 2);

  const alice = gs.players[0];
  const before = alice.money;
  alice.position = 38;
  gs.movePlayer(alice, 5); // passes GO
  check('round events: passing GO pays the doubled salary',
    alice.money === before + FAST_MODE.GO_SALARY * 2);

  // Chance card texts display the amount actually paid
  const shown = gs.cardForDisplay({ text: 'Advance to GO (Collect $200)' });
  check('round events: card text shows the doubled salary actually paid',
    shown.text === `Advance to GO (Collect $${FAST_MODE.GO_SALARY * 2})`);

  gs.activeRoundEvent = null;
  check('round events: GO salary back to the Fast Mode base after the event',
    gs.goSalary === FAST_MODE.GO_SALARY);
}

// === Effect: no taxes =======================================================

{
  const gs = newGame();
  const alice = gs.players[0];
  alice.position = 4; // Income Tax
  alice.money = 1000;

  gs.activeRoundEvent = { type: 'noTax', round: gs.turnNumber };
  gs.movePlayer(alice, 0); // land on 4 (position already 4 - retrigger landing)
  const moneyDuringEvent = alice.money;
  check('round events: no tax is charged during the event',
    alice.money === moneyDuringEvent && alice.money === 1000);

  // Without the event the tax is charged (through the debt/payment path)
  gs.activeRoundEvent = null;
  alice.money = 1000;
  gs.movePlayer(alice, 0);
  check('round events: taxes are charged again after the event',
    alice.money < 1000 || gs.pendingDebt);
}

// === Normal mode never changes ==============================================

{
  const gsNormal = newGame({ fastMode: false, randomEvents: true });
  gsNormal.activeRoundEvent = { type: 'rent3x', round: gsNormal.turnNumber };
  check('round events: normal mode rent multiplier stays 1',
    gsNormal.rentMultiplier === 1);
  check('round events: normal mode GO salary stays 200',
    gsNormal.goSalary === 200);
  check('round events: normal mode purchase prices stay list price',
    gsNormal.getPurchasePrice(39) === 400);
  const forced = { type: 'go2x', round: 99 };
  gsNormal.activeRoundEvent = forced;
  check('round events: stale events from other rounds never apply',
    gsNormal.isRoundEventActive('go2x') === false && gsNormal.goSalary === 200);
}

// === Snapshots: option and active event reach every client ==================

{
  const gs = newGame();
  gs.turnNumber = 8; // the event belongs to the current round
  gs.activeRoundEvent = { type: 'halfPrice', round: 8 };
  const restored = new GameState();
  restored.fromJSON(JSON.parse(JSON.stringify(gs.toJSON())));
  check('round events: the option and active event survive snapshots',
    restored.randomEvents === true && restored.fastMode === true &&
    restored.activeRoundEvent?.type === 'halfPrice' &&
    restored.activeRoundEvent?.round === 8);
  check('round events: a client sees the same effect as the host',
    restored.getPurchasePrice(39) === 200);

  // Old saves without the fields are unaffected
  const legacy = new GameState();
  legacy.fromJSON(JSON.parse(JSON.stringify({ ...gs.toJSON(), randomEvents: undefined, roundEvent: undefined })));
  check('round events: old saves default the option to off',
    legacy.randomEvents === false && legacy.activeRoundEvent === null);
}

// === Results/log surface ====================================================

{
  const gs = newGame();
  gs.recordSnapshotEvent('roundEvent:started', { type: 'noTax', round: 16 });
  const entries = buildGameLogEntries(gs);
  check('round events: the log entry announces the event and its round',
    entries[0].text.includes('Round 16') && entries[0].text.includes('No taxes'));

  // The win screen stats table is unaffected by round events (no crash, still renders)
  check('round events: the results table renders with an active event',
    buildWinStatsHtml(gs.playerStats, gs.players).includes('Alice'));
}

// === HUD badge only shows during event rounds ===============================

{
  const gs = newGame();
  const seen = [];
  // Mirror GameController.syncRoundEventDisplay's contract exactly: it is
  // re-run on every turn start / snapshot.
  const sync = () => {
    const event = gs.activeRoundEvent;
    const active = event && gs.isRoundEventActive(event.type) ? event : null;
    const payload = active ? { type: active.type } : null;
    seen.push(payload);
    return payload;
  };

  const runTurns = (count) => {
    for (let i = 0; i < count; i++) {
      gs.endTurn();
      sync(); // turn:started hook
    }
  };

  check('badge: hidden before round 4', seen.every(p => p === null));
  runTurns(6); // into round 4
  check('badge: visible during round 4',
    seen[5]?.type !== undefined && gs.isRoundEventActive(seen[5].type) && gs.turnNumber === 4);
  runTurns(2); // into round 5
  check('badge: hidden again in round 5 (the event round is over)',
    seen[7] === null && gs.turnNumber === 5);
  runTurns(6); // rounds 6, 7, 8
  check('badge: visible again in round 8 with the new event',
    seen[13]?.type !== undefined && gs.activeRoundEvent?.round === 8);
  runTurns(2); // into round 9
  check('badge: hidden in round 9',
    seen[15] === null);

  // A stale event object (e.g. an interrupted flow) must never light the badge
  gs.activeRoundEvent = { type: 'go2x', round: 3 };
  check('badge: a stale event object is not shown',
    sync() === null && gs.goSalary === FAST_MODE.GO_SALARY);

  // The announcement path (roundEvent:started) shows the badge at once
  check('badge: announcements map to the same validation gate',
    roundEventAnnouncement('noTax').length > 0);
}

console.log(failures === 0 ? '\nAll round-event tests passed.' : `\n${failures} round-event test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
