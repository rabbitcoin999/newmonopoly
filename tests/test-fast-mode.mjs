// Headless tests for Fast Mode (see FAST_MODE in Constants.js):
//   1. $1000 starting money          2. $100 GO salary
//   3. all rent doubled (incl. Chance modifiers); taxes/cards/bail unchanged
//   4. 2 random unowned properties per player at the start
//   5. game ends after 20 full rounds - highest net worth wins
// Plus: Fast Mode off behaves exactly like before, and save/load carries
// the setting (old saves default to off). No DOM, no network.
import { GameState } from '../src/core/GameState.js';
import { BOARD_SPACES } from '../src/core/Board.js';
import { FAST_MODE } from '../src/utils/Constants.js';
import eventBus from '../src/utils/EventBus.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

function newGame(fastMode, configs) {
  const gs = new GameState();
  gs.initGame(configs || [
    { token: 'car', name: 'P1', type: 'human' },
    { token: 'dog', name: 'P2', type: 'human' }
  ], { fastMode });
  return gs;
}

function setDice(gs, total) {
  gs.lastDiceRoll = { die1: 1, die2: total - 1, total, isDoubles: false };
}

// Remove the randomly dealt starting properties so money/net-worth tests are
// deterministic (the dealing itself is tested separately below).
function clearDeals(gs) {
  gs.propertyManager.properties.forEach((prop, position) => {
    if (prop.owner != null) prop.owner = null;
  });
  gs.players.forEach(p => { p.properties = []; });
  gs.pendingDebts = [];
}

console.log('--- rule 1: $1000 starting money ---');
{
  const fast = newGame(true);
  check('fast mode players start with $1000',
    fast.players.every(p => p.money === FAST_MODE.STARTING_MONEY));
  const normal = newGame(false);
  check('normal players still start with $1500',
    normal.players.every(p => p.money === 1500));
}

console.log('--- rule 2: $100 GO salary ---');
{
  const fast = newGame(true);
  const p = fast.players[0];
  p.position = 39;
  setDice(fast, 7);
  fast.movePlayer(p, 1); // lands exactly on GO (no card space in between)
  check('passing GO pays $100 in fast mode', p.money === FAST_MODE.STARTING_MONEY + 100);

  const normal = newGame(false);
  const np = normal.players[0];
  np.position = 39;
  setDice(normal, 7);
  normal.movePlayer(np, 1);
  check('passing GO still pays $200 normally', np.money === 1500 + 200);
}

{
  // Card moves past GO pay the fast salary too
  const fast = newGame(true);
  clearDeals(fast);
  const p = fast.players[0];
  p.position = 39;
  setDice(fast, 7);
  fast.executeMoveCard(p, { type: 'move', destination: 5, text: 'test' }); // Reading, unowned
  check('card move past GO pays $100 in fast mode',
    p.money === FAST_MODE.STARTING_MONEY + 100 && p.position === 5);
}

{
  // "Advance to GO" cards collect the salary (they promise it in the text)
  const fast = newGame(true);
  clearDeals(fast);
  const p = fast.players[0];
  p.position = 2;
  setDice(fast, 7);
  fast.executeMoveCard(p, { type: 'move', destination: 0, text: 'Advance to GO' });
  check('Advance to GO pays the fast salary ($100)',
    p.money === FAST_MODE.STARTING_MONEY + 100 && p.position === 0);
}

console.log('--- rule 3: all rent doubled; taxes/cards/bail unchanged ---');

function rentLanding(fastMode, setup) {
  const gs = newGame(fastMode);
  clearDeals(gs); // deterministic ownership scenario
  const mover = gs.players[0];
  const owner = gs.players[1];
  setDice(gs, 7);
  setup(gs, mover, owner); // positions the mover on the space
  mover.money = 3000;
  const before = mover.money;
  setDice(gs, 7);
  gs.handleLanding(mover);
  return { paid: before - mover.money, owner, gs };
}

{
  // Street rent doubled
  const { paid } = rentLanding(true, (gs, mover, owner) => {
    gs.propertyManager.setOwner(3, owner.id); owner.addProperty(3); // Baltic, base $4
    mover.position = 3;
  });
  check('street rent doubled ($4 -> $8)', paid === 8);
}

{
  // Monopoly street rent doubled ($8 -> $16)
  const { paid } = rentLanding(true, (gs, mover, owner) => {
    for (const pos of [1, 3]) { gs.propertyManager.setOwner(pos, owner.id); owner.addProperty(pos); }
    mover.position = 3; // Baltic with full brown group: $8
  });
  check('monopoly street rent doubled ($8 -> $16)', paid === 16);
}

{
  // Railroad rent doubled
  const { paid } = rentLanding(true, (gs, mover, owner) => {
    gs.propertyManager.setOwner(5, owner.id); owner.addProperty(5);
    mover.position = 5; // Reading Railroad: $25
  });
  check('railroad rent doubled ($25 -> $50)', paid === 50);
}

{
  // Utility rent doubled (one utility, dice 7: $28 -> $56)
  const { paid } = rentLanding(true, (gs, mover, owner) => {
    gs.propertyManager.setOwner(12, owner.id); owner.addProperty(12);
    mover.position = 12;
  });
  check('utility rent doubled ($28 -> $56)', paid === 56);
}

{
  // Chance card modifier also doubled: railroad2x ($50 -> $100)
  const gs = newGame(true);
  clearDeals(gs);
  setDice(gs, 7);
  const owner = gs.players[1];
  gs.propertyManager.setOwner(5, owner.id); owner.addProperty(5);
  const mover = gs.players[0];
  mover.money = 3000;
  const before = mover.money;
  gs.executeMoveCard(mover, { type: 'move', destination: 'nearestRailroad', special: 'railroad2x', text: 'test' });
  check('railroad2x card rent doubled as well (2 x $25 x 2 = $100)',
    before - mover.money === 100);
}

{
  // utility10x card modifier doubled too (70 -> 140)
  const gs = newGame(true);
  clearDeals(gs);
  setDice(gs, 7);
  const owner = gs.players[1];
  gs.propertyManager.setOwner(12, owner.id); owner.addProperty(12);
  const mover = gs.players[0];
  mover.money = 3000;
  const before = mover.money;
  gs.executeMoveCard(mover, { type: 'move', destination: 'nearestUtility', special: 'utility10x', text: 'test' });
  check('utility10x card rent doubled as well (10 x $7 x 2 = $140)',
    before - mover.money === 140);
}

{
  // Taxes stay the same (Income Tax $200)
  const fast = newGame(true);
  clearDeals(fast);
  const mover = fast.players[0];
  mover.money = 1000;
  setDice(fast, 7);
  fast.handleTax(mover, BOARD_SPACES[4]);
  check('income tax unchanged in fast mode ($200)', mover.money === 1000 - 200);
}

{
  // Card payments stay the same (Pay poor tax $15)
  const fast = newGame(true);
  clearDeals(fast);
  const mover = fast.players[0];
  setDice(fast, 7);
  fast.executeMoneyCard(mover, { id: 'ch12', type: 'money', text: 'Pay poor tax of $15.', amount: -15 });
  check('card payment unchanged in fast mode ($15)', mover.money === 1000 - 15);
}

{
  // Bail stays the same ($50)
  const fast = newGame(true);
  clearDeals(fast);
  const mover = fast.players[0];
  mover.goToJail();
  setDice(fast, 7);
  const ok = fast.payJailBail();
  check('bail unchanged in fast mode ($50)', ok && mover.money === 1000 - 50 && !mover.inJail);
}

console.log('--- rule 4: 2 random unowned properties per player ---');

{
  const fast = newGame(true);
  const positions = fast.players.flatMap(p => p.properties);
  check('each player received 2 properties',
    fast.players.every(p => p.properties.length === FAST_MODE.FREE_PROPERTIES_PER_PLAYER));
  check('all dealt properties are distinct', new Set(positions).size === positions.length);
  check('ownership is registered in the property manager',
    positions.every(pos => fast.propertyManager.getOwner(pos) === fast.players.find(p => p.properties.includes(pos)).id));
  check('dealt spaces are purchasable',
    positions.every(pos => ['property', 'railroad', 'utility'].includes(BOARD_SPACES[pos].type)));
}

{
  // Six players: 12 distinct properties, still no duplicates
  const fast = newGame(true, [
    { token: 'car', name: 'P1', type: 'human' },
    { token: 'dog', name: 'P2', type: 'human' },
    { token: 'hat', name: 'P3', type: 'human' },
    { token: 'ship', name: 'P4', type: 'human' },
    { token: 'boot', name: 'P5', type: 'human' },
    { token: 'iron', name: 'P6', type: 'human' }
  ]);
  const positions = fast.players.flatMap(p => p.properties);
  check('six players receive 12 distinct properties',
    positions.length === 12 && new Set(positions).size === 12);
}

{
  // Normal games deal nothing
  const normal = newGame(false);
  check('no free properties in normal mode',
    normal.players.every(p => p.properties.length === 0));
}

console.log('--- rule 5: 20 rounds, highest net worth wins ---');

function finishRounds(gs, rounds = 1) {
  gs.turnPhase = 'post_roll';
  for (let i = 0; i < rounds; i++) gs.endTurn();
}

// End turns until the round limit fires (a round completes when the turn
// wraps back to seat 0)
function playUntilRoundLimit(gs) {
  gs.turnPhase = 'post_roll';
  let guard = 0;
  while (gs.phase === 'playing' && gs.turnNumber <= FAST_MODE.ROUNDS && guard++ < 200) {
    gs.endTurn();
  }
}

{
  // The limit ends the game exactly after round 20
  const fast = newGame(true);
  clearDeals(fast);
  let turnStartedAfterLimit = 0;
  const unsub = eventBus.on('turn:started', () => { if (fast.phase === 'game_over') turnStartedAfterLimit++; });
  try {
    fast.turnNumber = FAST_MODE.ROUNDS; // round 20 in progress
    playUntilRoundLimit(fast); // completes round 20 -> wraps to 21 -> ends
    check('game over after 20 full rounds', fast.phase === 'game_over');
    check('no turn starts after the limit', turnStartedAfterLimit === 0);
    check('round-limit winner is recorded', !!fast.winner);
  } finally {
    unsub();
  }
}

{
  // Highest fast net worth wins; ranking sorted; formula per spec
  const fast = newGame(true);
  clearDeals(fast);
  const p1 = fast.players[0];
  const p2 = fast.players[1];
  const illinois = BOARD_SPACES[24];
  // P2: a property (price $240) with 2 houses, and an outstanding debt
  fast.propertyManager.setOwner(24, p2.id); p2.addProperty(24);
  fast.propertyManager.getProperty(24).houses = 2;
  const expectedP2 = 1000 + illinois.price + illinois.houseCost * 2 - 60;

  fast.turnNumber = FAST_MODE.ROUNDS;
  playUntilRoundLimit(fast);
  // An unresolved debt at ranking time subtracts from net worth
  fast.pendingDebts.push({ player: p2, amount: 60, creditor: null, reason: 'test' });

  const ranking = fast.getFinalRanking();
  check('richest player wins the round-limit game', fast.winner === p2);
  check('ranking is highest net worth first',
    ranking[0].player === p2 && ranking[1].player === p1);
  check('fast net worth = cash + price + buildings - debt',
    ranking[0].netWorth === expectedP2 && expectedP2 === 1000 + 240 + illinois.houseCost * 2 - 60);
  check('game phase is game over', fast.phase === 'game_over');
}

{
  // Mortgaged property counts half its price; bankrupt players rank last
  const fast = newGame(true);
  clearDeals(fast);
  const p1 = fast.players[0];
  const p2 = fast.players[1];
  const baltic = BOARD_SPACES[3];
  fast.propertyManager.setOwner(3, p1.id); p1.addProperty(3);
  fast.propertyManager.mortgage(3); // half of $60 = $30
  p2.goBankrupt();

  const ranking = fast.getFinalRanking();
  check('mortgaged property counts half its price',
    ranking.find(r => r.player === p1).netWorth === 1000 + Math.floor(baltic.price / 2));
  check('bankrupt player ranks last with zero',
    ranking[ranking.length - 1].player === p2 &&
    ranking[ranking.length - 1].netWorth === 0);
}

{
  // Normal games ignore the round limit entirely
  const normal = newGame(false);
  normal.turnNumber = FAST_MODE.ROUNDS;
  normal.turnPhase = 'post_roll';
  normal.endTurn();
  normal.endTurn();
  check('normal games do not end by round limit', normal.phase === 'playing');
}

console.log('--- save/load and old saves ---');

{
  // fastMode + winner survive save/load
  const fast = newGame(true);
  const p2 = fast.players[1];
  fast.winner = p2;
  const json = fast.toJSON();
  check('toJSON carries fastMode', json.fastMode === true);
  check('toJSON carries the round counter', json.turnNumber === 1);

  const restored = new GameState();
  restored.fromJSON(json);
  check('fromJSON restores fastMode', restored.fastMode === true);
  check('fromJSON restores the winner', restored.winner?.id === p2.id);
  check('fromJSON keeps the fast net worth formula',
    restored.getFinalRanking()[0].netWorth === fast.getFinalRanking()[0].netWorth);
}

{
  // Old saves (no fastMode field) default to off
  const normal = newGame(false);
  const json = normal.toJSON();
  delete json.fastMode;
  const restored = new GameState();
  restored.fromJSON(json);
  check('old saves default to Fast Mode off', restored.fastMode === false);
  check('old saves keep classic rules', restored.goSalary === 200 && restored.rentMultiplier === 1);
}

console.log('--- clients show the recorded round-limit winner ---');

function makeFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key)
  };
}

{
  const { default: ClientController } = await import('../src/network/ClientController.js');
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'net-guest' });
  try {
    // Host plays a fast game to the round limit; the richest player (seat 1)
    // wins - NOT player 0
    const hostState = newGame(true);
    clearDeals(hostState); // remove the random deal so the ranking is deterministic
    hostState.propertyManager.setOwner(24, hostState.players[1].id);
    hostState.players[1].addProperty(24); // Illinois $240 -> seat 1 richest
    hostState.turnNumber = FAST_MODE.ROUNDS;
    playUntilRoundLimit(hostState);
    check('host recorded seat 1 as the winner', hostState.winner === hostState.players[1]);

    const shown = [];
    const gc = {
      gameState: new GameState(),
      propertyPanel: null,
      propertyPopup: { popup: { classList: { contains: () => true } }, hide() {}, setFastMode() {} },
      jailModal: { show() {}, hide() {} },
      debtModal: { isActive: false, show() {}, hide() {} },
      auctionModal: { show() {}, hide() {} },
      hud: { renderTurnPanel() {}, setFastMode() {} },
      tokenRenderer: { setTokenPosition() {}, hasActiveAnimations: () => false },
      syncLoadedVisuals() {},
      showWinScreen(winner) { shown.push(winner); }
    };
    const realtimeSync = { onStateUpdate: null, onGameStarted: null, onReconnect: null, requestState() {} };
    const cc = new ClientController('room-1', realtimeSync);
    cc.initialize(gc, [
      { player_id: 'net-host', player_index: 0 },
      { player_id: 'net-guest', player_index: 1 }
    ]);

    cc._loadState(hostState.toJSON());
    check('client shows the recorded winner (not the first non-bankrupt seat)',
      shown.length === 1 && shown[0].id === hostState.players[1].id);

    // Fallback: a snapshot without a recorded winner (old client) picks the
    // first non-bankrupt player
    const json = hostState.toJSON();
    delete json.winner;
    hostState.players[0].goBankrupt(); // seat 1 is now the only non-bankrupt
    const fallbackSnapshot = { ...json, players: hostState.toJSON().players };
    cc._loadState(fallbackSnapshot);
    check('no recorded winner falls back to the first non-bankrupt player',
      shown.length === 2 && shown[1].id === hostState.players[1].id);
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

console.log('--- property popup shows the rents actually paid ---');

{
  const { propertyRentRows, railroadRentRows, utilityRentRows } =
    await import('../src/ui/PropertyPopup.js');
  const mediterranean = BOARD_SPACES[1]; // rent [2,10,30,90,160,250]

  const normal = propertyRentRows(mediterranean, 1);
  check('normal popup shows the classic rents ($2 base)',
    normal.includes('Rent</span><span>$2') && normal.includes('With Hotel</span><span>$250'));

  const fast = propertyRentRows(mediterranean, FAST_MODE.RENT_MULTIPLIER);
  check('fast popup doubles street rents ($4 base)',
    fast.includes('Rent</span><span>$4') &&
    fast.includes('With Color Set</span><span>$8') &&
    fast.includes('With 1 House</span><span>$20') &&
    fast.includes('With Hotel</span><span>$500'));
  check('mortgage/house-cost rows are not part of the rent rows',
    !normal.includes('Mortgage') && !normal.includes('House Cost'));

  const rrNormal = railroadRentRows(1);
  check('railroad popup shows the classic rents',
    rrNormal.includes('$25') && rrNormal.includes('$50') &&
    rrNormal.includes('$100') && rrNormal.includes('$200'));
  const rrFast = railroadRentRows(FAST_MODE.RENT_MULTIPLIER);
  check('fast popup doubles railroad rents',
    rrFast.includes('$50') && rrFast.includes('$100') &&
    rrFast.includes('$200') && rrFast.includes('$400'));

  const utilNormal = utilityRentRows(1);
  check('utility popup shows 4x / 10x the dice normally',
    utilNormal.includes('4× dice roll') && utilNormal.includes('10× dice roll'));
  const utilFast = utilityRentRows(FAST_MODE.RENT_MULTIPLIER);
  check('fast popup shows 8x / 20x the dice', 
    utilFast.includes('8× dice roll') && utilFast.includes('20× dice roll'));
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
