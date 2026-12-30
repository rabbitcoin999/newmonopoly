// Headless test of AI build phase logic
import { GameState } from '../src/core/GameState.js';
import { AIPlayer } from '../src/ai/AIPlayer.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

const gs = new GameState();
gs.initGame([
  { token: 'dog', name: 'Human', type: 'human' },
  { token: 'car', name: 'AI Bot', type: 'ai_hard' }
]);
const aiPlayer = gs.players[1];
const pm = gs.propertyManager;

// Give AI a full monopoly: Mediterranean(1) + Baltic(3)
pm.setOwner(1, aiPlayer.id);
pm.setOwner(3, aiPlayer.id);

const ai = new AIPlayer(aiPlayer, gs);
const decision = ai.decideBuild();
console.log('decideBuild:', JSON.stringify(decision));
check('AI decides to build', decision.action === 'build');
check('AI proposes at least one build', decision.positions.length > 0);
check('proposed positions are valid', decision.positions.every(p => [1, 3].includes(p)));

// Execute builds like runAIBuildPhase does (buyHouse acts on the current player)
gs.currentPlayerIndex = 1;
let built = 0;
for (const pos of decision.positions) {
  if (gs.buyHouse(pos)) built++;
}
const h1 = pm.getHouses(1), h3 = pm.getHouses(3);
console.log(`built=${built} houses: pos1=${h1} pos3=${h3} AI money=$${aiPlayer.money}`);
check('houses were actually built', built > 0);
check('even-build rule respected', Math.abs(h1 - h3) <= 1);
check('money deducted', aiPlayer.money === 1500 - built * 50);

// Repeated builds stay even
for (let i = 0; i < 4; i++) gs.buyHouse(decision.positions[0] !== undefined ? (h1 <= h3 ? 1 : 3) : 1);
console.log('after spam: pos1=%d pos3=%d', pm.getHouses(1), pm.getHouses(3));

// Non-monopoly owner cannot build
pm.setOwner(5, aiPlayer.id); // railroad - not buildable
gs.currentPlayerIndex = 1;
check('cannot build on railroad', gs.buyHouse(5) === false);

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
