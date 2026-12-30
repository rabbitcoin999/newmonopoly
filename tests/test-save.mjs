// Headless save/load test with pendingDebt
import { GameState } from '../src/core/GameState.js';
import { TURN_PHASES } from '../src/utils/Constants.js';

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
const human = gs.players[0];
const ai = gs.players[1];
const pm = gs.propertyManager;

pm.setOwner(1, human.id);
pm.setOwner(3, human.id);
human.money = 10;

// Simulate a debt pending (e.g., tax $200)
gs.requestPayment(human, 200, null, 'Income Tax');
check('pendingDebt set', !!gs.pendingDebt);
check('pendingDebt amount', gs.pendingDebt.amount === 200);
check('awaitingDebt true', gs.awaitingDebt === true);

// Serialize
const json = gs.toJSON();
console.log('toJSON pendingDebts:', JSON.stringify(json.pendingDebts));
check('pendingDebt serialized', json.pendingDebts?.length === 1 && json.pendingDebts[0].amount === 200);
check('pendingDebt has player id', json.pendingDebts[0].player === human.id);

// Load into fresh state
const gs2 = new GameState();
gs2.fromJSON(json);
check('pendingDebt restored', !!gs2.pendingDebt);
check('pendingDebt amount restored', gs2.pendingDebt.amount === 200);
check('pendingDebt player resolved', gs2.pendingDebt.player.id === human.id);
check('pendingDebt creditor null', gs2.pendingDebt.creditor === null);
check('awaitingDebt true after load', gs2.awaitingDebt === true);

// Legacy single-debt save format also loads
const legacy = { ...json, pendingDebts: undefined, pendingDebt: json.pendingDebts[0] };
const gs3 = new GameState();
gs3.fromJSON(legacy);
check('legacy pendingDebt format loads', gs3.pendingDebt?.amount === 200);

// Creditor with id 0 must not be lost (Player 1 is falsy if checked loosely)
const gs4 = new GameState();
gs4.initGame([
  { token: 'dog', name: 'P1', type: 'human' },
  { token: 'car', name: 'P2', type: 'human' }
]);
const payer4 = gs4.players[1];
const creditor4 = gs4.players[0]; // id 0 (the falsy-id edge case)
payer4.money = 10;
gs4.requestPayment(payer4, 200, creditor4, 'Rent');
const json4 = JSON.parse(JSON.stringify(gs4.toJSON()));
gs4.fromJSON(json4);
check('creditor id 0 survives save/load', gs4.pendingDebt.creditor !== null && gs4.pendingDebt.creditor.id === 0);

// Resolve debt after load
const human2 = gs2.players[0];
human2.money = 300;
const ok = gs2.resolveDebt();
check('resolveDebt after load', ok);
check('pendingDebt cleared', gs2.pendingDebt === null);
check('money deducted', human2.money === 100);
check('turnPhase POST_ROLL', gs2.turnPhase === TURN_PHASES.POST_ROLL);

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
