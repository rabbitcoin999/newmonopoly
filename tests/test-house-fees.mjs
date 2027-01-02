// Headless tests for property fees with houses and hotels:
//   - base rent, monopoly doubling, rent table for 1-4 houses and hotel
//   - the even-build invariant (any building in a group => every member has
//     at least one house, so the doubling branch is only reached with a
//     house-free group)
//   - mortgaged properties charge nothing
//   - the repairs Chance card charges $25/house + $100/hotel for the MOVER
import { GameState } from '../src/core/GameState.js';
import { BOARD_SPACES } from '../src/core/Board.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

const gs = new GameState();
gs.initGame([
  { token: 'car', name: 'Mover', type: 'human' },
  { token: 'dog', name: 'Owner', type: 'human' }
]);
gs.currentPlayerIndex = 0;
const mover = gs.players[0];
const owner = gs.players[1];
const pm = gs.propertyManager;

function setDice(total) {
  gs.lastDiceRoll = { die1: 1, die2: total - 1, total, isDoubles: false };
}

// Land the mover on `pos` and return how much they paid
function land(pos) {
  mover.position = pos;
  mover.money = 3000;
  owner.money = 1500;
  setDice(7);
  gs.handleLanding(mover);
  return 3000 - mover.money;
}

console.log('--- landing fees with houses and hotels ---');

// Owner owns only Oriental first: base rent, no monopoly
pm.setOwner(6, owner.id); owner.addProperty(6);
setDice(7);
let paid = land(6);
check('base rent without houses, incomplete group ($6)', paid === 6);

// Full light-blue group, still no houses: monopoly doubles the rent
for (const pos of [8, 9]) { pm.setOwner(pos, owner.id); owner.addProperty(pos); }
paid = land(6);
check('full color group doubles the rent ($12)', paid === 12);

// 1-4 houses on the landed property charge the rent table
for (let houses = 1; houses <= 4; houses++) {
  pm.getProperty(6).houses = houses;
  const expected = BOARD_SPACES[6].rent[houses];
  paid = land(6);
  check(`${houses} house(es) charge the rent table value ($${expected})`, paid === expected);
}

// Hotel (5) charges the hotel rent
pm.getProperty(6).houses = 5;
paid = land(6);
check('hotel charges the hotel rent ($250)', paid === BOARD_SPACES[6].rent[5]);

// Even-build invariant: a reachable built group has >=1 house on EVERY
// member, so the doubled-rent branch never mixes with a rent-table landing.
// (2,2,1 is a reachable spread: land on each member with 1 house and check
// the table value - no accidental doubling.)
pm.getProperty(6).houses = 1;
pm.getProperty(8).houses = 1;
pm.getProperty(9).houses = 1;
paid = land(9);
check('built group member charges its table value, not the double ($30)', paid === BOARD_SPACES[9].rent[1]);

pm.getProperty(6).houses = 0;
pm.getProperty(8).houses = 0;
pm.getProperty(9).houses = 0;

// Mortgaged property charges no rent
pm.mortgage(6);
paid = land(6);
check('mortgaged property charges no rent', paid === 0);

console.log('--- repairs card (fee per house / hotel) ---');

// The card charges the MOVER's own buildings
pm.setOwner(1, mover.id); mover.addProperty(1);
pm.setOwner(3, mover.id); mover.addProperty(3);
pm.getProperty(1).houses = 2;
pm.getProperty(3).houses = 5; // hotel
mover.money = 3000;
const before = mover.money;
gs.executeCard(mover, { id: 'ch11', type: 'repairs', text: 'repairs', houseAmount: 25, hotelAmount: 100 }, 'chance');
check('repairs charges $25/house + $100/hotel for the mover ($150)', before - mover.money === 150);

pm.getProperty(1).houses = 0;
pm.getProperty(3).houses = 0;
mover.money = 3000;
const before2 = mover.money;
gs.executeCard(mover, { id: 'ch11', type: 'repairs', text: 'repairs', houseAmount: 25, hotelAmount: 100 }, 'chance');
check('repairs charges nothing without houses', before2 - mover.money === 0);

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
