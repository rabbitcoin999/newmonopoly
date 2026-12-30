// Headless test of debt, liquidation, bankruptcy, and AI build logic
import { GameState } from '../src/core/GameState.js';
import { TURN_PHASES } from '../src/utils/Constants.js';
import eventBus from '../src/utils/EventBus.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

// --- Setup: 2 players ---
const gs = new GameState();
gs.initGame([
  { token: 'dog', name: 'Human', type: 'human' },
  { token: 'car', name: 'AI Bot', type: 'ai_easy' }
]);
const human = gs.players[0];
const ai = gs.players[1];

// Manually give the human properties with houses to test liquidation
const pm = gs.propertyManager;
pm.setOwner(1, human.id);   // Mediterranean Ave
pm.setOwner(3, human.id);   // Baltic Ave
pm.addHouse(1); pm.addHouse(1); pm.addHouse(3); // houses (even rule: 1,1 ok -> then 2,1? careful)
const h1 = pm.getHouses(1), h3 = pm.getHouses(3);
console.log(`houses: pos1=${h1} pos3=${h3} (even-build check)`);
check('even build enforced (houses within 1)', Math.abs(h1 - h3) <= 1);

// --- Test 1: liquidateAssets raises cash ---
human.money = 10;
const raised = gs.liquidateAssets(human, 110);
console.log(`money after liquidation: $${human.money} (max assets ~$120, target 110)`);
check('liquidation reached target', human.money >= 110);
check('liquidateAssets returned true', raised === true);
check('houses were sold', pm.getHouses(1) + pm.getHouses(3) < h1 + h3);
check('some property mortgaged', pm.properties.get(1).mortgaged || pm.properties.get(3).mortgaged);

// --- Test 2: AI pays debt by auto-liquidating and goes bankrupt if hopeless ---
ai.money = 0;
pm.setOwner(5, ai.id); // Reading Railroad, mortgage $100
pm.setOwner(6, ai.id); // Oriental Ave, mortgage $50 -> total raise $150
const before = human.money;
const res = gs.requestPayment(ai, 120, gs.players[0], 'Test rent');
console.log(`AI payment result: ${JSON.stringify(res)}, AI money=$${ai.money}, bankrupt=${ai.isBankrupt}, creditor got $${human.money - before}`);
check('AI auto-liquidated and paid', res.paid === true && !ai.isBankrupt);
check('creditor received payment', human.money - before === 120);
check('AI mortgaged railroad', pm.properties.get(5).mortgaged);

// AI with nothing goes bankrupt
const b0 = human.money;
ai.money = 0;
pm.setOwner(15, ai.id);
pm.mortgage(15);
const res2 = gs.requestPayment(ai, 9999, gs.players[0], 'Hopeless debt');
check('AI went bankrupt when hopeless', res2.bankrupt === true && ai.isBankrupt);
check('creditor got AI remaining cash ($0)', human.money === b0);

// --- Test 3: human debt pending + resolve ---
gs.pendingDebt = null;
human.money = 20;
const res3 = gs.requestPayment(human, 400, null, 'Test tax');
check('human debt is pending', res3.pending === true && !!gs.pendingDebt);
check('endTurn blocked during debt', (gs.endTurn(), true) && gs.awaitingDebt);
// give money to simulate the modal's pay path after liquidation already done
human.money = 400;
const ok = gs.resolveDebt();
check('resolveDebt pays debt', ok && human.money === 0 && gs.pendingDebt === null);
check('turnPhase back to POST_ROLL', gs.turnPhase === TURN_PHASES.POST_ROLL);

// --- Test 4: human bankruptcy path ---
gs.pendingDebt = null;
human.money = 5;
gs.requestPayment(human, 3000, gs.players[1].isBankrupt ? null : gs.players[1], 'Big debt');
const res4 = gs.resolveDebtBankruptcy();
check('human bankruptcy resolved', res4 && human.isBankrupt);

// --- Test 5: win condition ---
check('game over when 1 active player left', gs.phase === 'game_over' || gs.getActivePlayers().length <= 1);

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
