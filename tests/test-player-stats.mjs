// Headless tests for per-player statistics: the pure record helpers, the
// most-profitable-property pick, live GameState accumulation (rent in/out,
// jail, GO), snapshot/save round-trips with sanitizing, and the compact
// results table for the game over screen.
import { GameState } from '../src/core/GameState.js';
import {
  createPlayerStats,
  recordRentCollected,
  recordRentPaid,
  recordJail,
  recordPassedGo,
  getMostProfitableProperty,
  sanitizePlayerStats,
  buildWinStatsHtml
} from '../src/core/playerStats.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

function newGame(types = ['human', 'remote']) {
  const gs = new GameState();
  gs.initGame([
    { name: 'Alice', token: 'car', type: types[0] },
    { name: 'Bob', token: 'dog', type: types[1] }
  ]);
  return gs;
}

// === Pure helpers ===========================================================

{
  const stats = createPlayerStats();
  check('stats: fresh stats are zeroed',
    stats.rentCollected === 0 && stats.rentPaid === 0 &&
    stats.jailCount === 0 && stats.passedGo === 0 &&
    Object.keys(stats.propertyIncome).length === 0);

  recordRentCollected(stats, 120, 39);
  recordRentCollected(stats, 300, 39);
  recordRentCollected(stats, 26, 1);
  check('stats: rent collected accumulates per property',
    stats.rentCollected === 446 && stats.propertyIncome[39] === 420 &&
    stats.propertyIncome[1] === 26);

  recordRentPaid(stats, 26);
  recordRentPaid(stats, 200);
  check('stats: rent paid accumulates', stats.rentPaid === 226);

  recordJail(stats);
  recordJail(stats);
  check('stats: jail counts', stats.jailCount === 2);

  recordPassedGo(stats);
  recordPassedGo(stats);
  recordPassedGo(stats);
  check('stats: passing GO counts', stats.passedGo === 3);

  const best = getMostProfitableProperty(stats);
  check('stats: the most profitable property is the highest earner',
    best?.position === 39 && best?.amount === 420);

  recordRentCollected(stats, 500, 14);
  check('stats: a bigger earner takes over',
    getMostProfitableProperty(stats)?.position === 14);

  check('stats: no income means no most-profitable property',
    getMostProfitableProperty(createPlayerStats()) === null);
  check('stats: zero-amount income entries are ignored', (() => {
    const s = createPlayerStats();
    s.propertyIncome[5] = 0;
    return getMostProfitableProperty(s) === null;
  })());
  check('stats: ties resolve to the lowest position', (() => {
    const s = createPlayerStats();
    recordRentCollected(s, 50, 21);
    recordRentCollected(s, 50, 11);
    return getMostProfitableProperty(s)?.position === 11;
  })());
  check('stats: helpers tolerate missing stats objects',
    recordRentCollected(null, 5, 1) === undefined &&
    recordRentPaid(null, 5) === undefined &&
    recordJail(null) === undefined &&
    recordPassedGo(null) === undefined);
}

// === Sanitizing (snapshots and old saves) ===================================

{
  const clean = sanitizePlayerStats({
    0: { rentCollected: 120, rentPaid: 40, jailCount: 2, passedGo: 3, propertyIncome: { 1: 120, 39: 'x' } },
    9: { rentCollected: 5 },            // unknown player id shape - still keyed numerically
    bad: { rentCollected: 7 },          // non-numeric key - dropped
    2: null                              // broken entry - dropped
  });
  check('stats: valid entries survive sanitizing',
    clean[0]?.rentCollected === 120 && clean[0]?.rentPaid === 40 &&
    clean[0]?.jailCount === 2 && clean[0]?.passedGo === 3 &&
    clean[0]?.propertyIncome[1] === 120);
  check('stats: malformed income entries are dropped',
    clean[0]?.propertyIncome[39] === undefined);
  check('stats: non-numeric keys and broken entries are dropped',
    clean.bad === undefined && clean[2] === undefined);
  check('stats: missing stats sanitize to an empty object',
    Object.keys(sanitizePlayerStats(undefined)).length === 0);
  check('stats: negative and NaN values clamp to zero', (() => {
    const s = sanitizePlayerStats({ 0: { rentCollected: -5, rentPaid: NaN, jailCount: 1.9 } });
    return s[0].rentCollected === 0 && s[0].rentPaid === 0 && s[0].jailCount === 1;
  })());
}

// === Live GameState accumulation ============================================

{
  const gs = newGame();
  check('stats: initGame zeroes every player',
    gs.playerStats[0].rentCollected === 0 && gs.playerStats[1].passedGo === 0);

  // Rent: payer pays, owner collects (per property)
  const alice = gs.players[0];
  const bob = gs.players[1];
  alice.money = 1000;
  gs.payRent(alice, bob.id, 26, { position: 1, name: 'Mediterranean Avenue' });
  check('stats: rent paid is tracked for the payer',
    gs.playerStats[0].rentPaid === 26);
  check('stats: rent collected and per-property income tracked for the owner',
    gs.playerStats[1].rentCollected === 26 && gs.playerStats[1].propertyIncome[1] === 26);

  // Times in jail (all causes route through sendToJail)
  gs.sendToJail(alice);
  gs.sendToJail(alice);
  check('stats: being sent to jail counts', gs.playerStats[0].jailCount === 2);

  // Passing GO: a walk from position 38 over GO
  alice.position = 38;
  gs.movePlayer(alice, 5); // 38 + 5 = 43 -> 3, passes GO
  check('stats: passing GO counts', gs.playerStats[0].passedGo === 1);
  check('stats: passing GO pays the salary',
    alice.money >= 1000 - 26 + 200);

  // A card that lands the player ON GO also counts
  gs.playerStats[0].passedGo = 0;
  alice.position = 5;
  gs.executeMoveCard(alice, { type: 'move', destination: 0, text: 'Advance to GO' });
  check('stats: a card landing on GO counts as passing GO',
    gs.playerStats[0].passedGo === 1);
}

// === Snapshot / save round-trip =============================================

{
  const gs = newGame();
  recordRentCollected(gs.playerStats[0], 300, 39);
  recordRentPaid(gs.playerStats[1], 300);
  recordJail(gs.playerStats[1]);
  recordPassedGo(gs.playerStats[0]);

  const restored = new GameState();
  restored.fromJSON(JSON.parse(JSON.stringify(gs.toJSON())));
  check('stats: snapshots carry the accumulated numbers',
    restored.playerStats[0].rentCollected === 300 &&
    restored.playerStats[0].propertyIncome[39] === 300 &&
    restored.playerStats[1].rentPaid === 300 &&
    restored.playerStats[1].jailCount === 1 &&
    restored.playerStats[0].passedGo === 1);

  // Old saves without stats get clean zeroed objects (per existing player)
  const legacy = new GameState();
  legacy.fromJSON(JSON.parse(JSON.stringify({ ...gs.toJSON(), playerStats: undefined })));
  check('stats: old saves restore as empty stats (no crash)',
    legacy.playerStats[0] === undefined && Object.keys(legacy.playerStats).length === 0);
}

// === Results table for the game over screen =================================

{
  const gs = newGame();
  recordRentCollected(gs.playerStats[0], 420, 39);
  recordRentPaid(gs.playerStats[0], 26);
  recordJail(gs.playerStats[0]);
  recordPassedGo(gs.playerStats[0]);
  gs.players[1].isBankrupt = true;

  const html = buildWinStatsHtml(gs.playerStats, gs.players);
  check('stats: the results table lists every player',
    html.includes('Alice') && html.includes('Bob'));
  check('stats: the table shows all tracked numbers',
    html.includes('$420') && html.includes('$26') && html.includes('×1'));
  check('stats: the most profitable property is named with its income',
    html.includes('Boardwalk ($420)'));
  check('stats: a player without rent income shows a dash',
    html.includes('<td class="win-stats-best">—</td>'));
  check('stats: bankrupt players are marked in their row',
    /win-stats-row bankrupt/.test(html));
  check('stats: compact emoji headers keep the table phone-sized',
    html.includes('🏠 In') && html.includes('💸 Out') &&
    html.includes('title="Times in jail"') && html.includes('🏆 Best'));
  check('stats: no players means no table',
    buildWinStatsHtml({}, []) === '');
}

console.log(failures === 0 ? '\nAll player-stats tests passed.' : `\n${failures} player-stats test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
