// Headless tests for the Chance card rent modifiers:
//   "Advance to nearest Railroad"  -> pay owner TWICE the rental
//   "Advance to nearest Utility"   -> pay owner 10x the dice thrown
// Covers: 1-railroad owner, 2-railroad owner, 1-utility owner, 2-utility
// owner, mortgaged space, self-owned space, unowned space, and that the
// modifier is cleared after every card landing so it never affects a later
// turn. No DOM, no network.
import { GameState } from '../src/core/GameState.js';
import { BOARD_SPACES } from '../src/core/Board.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

const RAILROAD = 'nearestRailroad';
const UTILITY = 'nearestUtility';

function newGame() {
  const gs = new GameState();
  gs.initGame([
    { token: 'car', name: 'Player', type: 'human' },   // seat 0 - the mover
    { token: 'dog', name: 'Owner', type: 'human' }     // seat 1 - the owner
  ]);
  gs.currentPlayerIndex = 0;
  return gs;
}

// Roll a deterministic 7 so utility10x has a known dice total
function setDice(gs, total = 7) {
  gs.lastDiceRoll = { die1: Math.floor(total / 2), die2: total - Math.floor(total / 2), total, isDoubles: false };
}

// Drive the real production path: the card moves the player from GO, so the
// nearest railroad is Reading Railroad (5) and the nearest utility is the
// Electric Company (12). No GO salary noise (no wrap).
function playMoveCard(gs, destination, special = null) {
  const player = gs.players[0];
  const before = player.money;
  gs.executeMoveCard(player, { type: 'move', destination, special, text: 'test card' });
  return { player, moneySpent: before - player.money };
}

console.log('--- railroad2x: pay twice the rental ---');

{
  // Owner has ONE railroad: base rent 25 -> card pays 50
  const gs = newGame();
  setDice(gs, 7);
  const owner = gs.players[1];
  gs.propertyManager.setOwner(5, owner.id);
  owner.addProperty(5);

  const { player, moneySpent } = playMoveCard(gs, RAILROAD, 'railroad2x');

  check('landing is on the railroad', player.position === 5);
  check('single railroad owner is paid twice the rental (2 x $25)', moneySpent === 50);
  check('owner received the doubled rent', owner.money === 1500 + 50);
  check('modifier cleared after the landing', gs.pendingCardRent === null);
  check('turn advanced to POST_ROLL', gs.turnPhase === 'post_roll');
}

{
  // Owner has TWO railroads: base rent 50 -> card pays 100
  const gs = newGame();
  setDice(gs, 7);
  const owner = gs.players[1];
  for (const pos of [5, 15]) {
    gs.propertyManager.setOwner(pos, owner.id);
    owner.addProperty(pos);
  }

  const { moneySpent } = playMoveCard(gs, RAILROAD, 'railroad2x');
  check('double railroad owner is paid twice the rental (2 x $50)', moneySpent === 100);
  check('modifier cleared', gs.pendingCardRent === null);
}

console.log('--- utility10x: 10x the dice, even with one utility ---');

{
  // Owner has ONE utility: a normal landing would be dice x 4 (28), the
  // card charges 10 x dice (70)
  const gs = newGame();
  setDice(gs, 7);
  const owner = gs.players[1];
  gs.propertyManager.setOwner(12, owner.id);
  owner.addProperty(12);

  const { moneySpent } = playMoveCard(gs, UTILITY, 'utility10x');
  check('landing is on the utility', gs.players[0].position === 12);
  check('single utility owner is paid 10x the dice (10 x $7)', moneySpent === 70);
  check('owner received the 10x rent', owner.money === 1500 + 70);
  check('modifier cleared', gs.pendingCardRent === null);
}

{
  // Owner has BOTH utilities: 10x the dice either way (70)
  const gs = newGame();
  setDice(gs, 7);
  const owner = gs.players[1];
  for (const pos of [12, 28]) {
    gs.propertyManager.setOwner(pos, owner.id);
    owner.addProperty(pos);
  }

  const { moneySpent } = playMoveCard(gs, UTILITY, 'utility10x');
  check('double utility owner is paid 10x the dice', moneySpent === 70);
  check('modifier cleared', gs.pendingCardRent === null);
}

{
  // The modifier uses the dice rolled THIS turn (card set after the roll)
  const gs = newGame();
  setDice(gs, 3); // low roll
  const owner = gs.players[1];
  gs.propertyManager.setOwner(12, owner.id);
  owner.addProperty(12);

  const { moneySpent } = playMoveCard(gs, UTILITY, 'utility10x');
  check('utility10x follows the actual dice total (10 x $3)', moneySpent === 30);
}

console.log('--- no charge: mortgaged, self-owned, unowned ---');

{
  // Mortgaged railroad: nothing is charged, modifier still cleared
  const gs = newGame();
  setDice(gs, 7);
  const owner = gs.players[1];
  gs.propertyManager.setOwner(5, owner.id);
  owner.addProperty(5);
  gs.propertyManager.mortgage(5);

  const { player, moneySpent } = playMoveCard(gs, RAILROAD, 'railroad2x');
  check('mortgaged railroad charges nothing', moneySpent === 0 && player.money === 1500);
  check('mortgaged landing still clears the modifier', gs.pendingCardRent === null);
  check('turn advanced', gs.turnPhase === 'post_roll');
}

{
  // Self-owned railroad: nothing is charged, modifier cleared
  const gs = newGame();
  setDice(gs, 7);
  const player = gs.players[0];
  gs.propertyManager.setOwner(5, player.id);
  player.addProperty(5);

  const { moneySpent } = playMoveCard(gs, RAILROAD, 'railroad2x');
  check('self-owned railroad charges nothing', moneySpent === 0 && player.money === 1500);
  check('self-owned landing clears the modifier', gs.pendingCardRent === null);
}

{
  // Unowned railroad: buy prompt instead of rent, modifier cleared
  const gs = newGame();
  setDice(gs, 7);

  let unownedEvent = null;
  const handler = (data) => { unownedEvent = data; };
  process.on('unownedProbe', () => {});
  // listen via the event bus the game actually uses
  const { default: eventBus } = await import('../src/utils/EventBus.js');
  eventBus.on('property:unowned', handler);

  const { player, moneySpent } = playMoveCard(gs, RAILROAD, 'railroad2x');

  check('unowned railroad charges nothing', moneySpent === 0);
  check('unowned landing offers the buy prompt',
    !!unownedEvent && unownedEvent.space.position === 5);
  check('unowned landing clears the modifier', gs.pendingCardRent === null);
  check('turn waits for the buy decision', gs.turnPhase === 'action');
  eventBus.off('property:unowned', handler);
  process.off('unownedProbe', () => {});
}

console.log('--- modifier never leaks into a later turn ---');

{
  // Card landing pays the doubled rent, then a NORMAL landing on the second
  // railroad in the same turn set charges the plain rental
  const gs = newGame();
  setDice(gs, 7);
  const owner = gs.players[1];
  for (const pos of [5, 15]) {
    gs.propertyManager.setOwner(pos, owner.id);
    owner.addProperty(pos);
  }
  const player = gs.players[0];

  const first = playMoveCard(gs, RAILROAD, 'railroad2x'); // 2 x $50 = $100
  check('card landing pays double (2 x $50)', first.moneySpent === 100);

  // A later landing (no card): normal roll-like movement onto railroad 15
  const before = player.money;
  gs.movePlayer(player, 10); // 5 + 10 = 15, Reading -> Pennsylvania
  const normalRent = before - player.money;
  check('later landing without a card pays the plain rental ($50)', normalRent === 50);
  check('no modifier residue', gs.pendingCardRent === null);
}

{
  // A move card that is NOT a rent card never sets the modifier
  const gs = newGame();
  setDice(gs, 7);
  const owner = gs.players[1];
  gs.propertyManager.setOwner(24, owner.id); // Illinois Avenue
  owner.addProperty(24);

  const { moneySpent } = playMoveCard(gs, 24, null); // "Advance to Illinois"
  check('plain move card pays the normal property rent ($20)', moneySpent === 20);
  check('no modifier was set', gs.pendingCardRent === null);
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
