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
gs.pendingDebts = [];
human.money = 20;
const res3 = gs.requestPayment(human, 400, null, 'Test tax');
check('human debt is pending', res3.pending === true && !!gs.pendingDebt);
check('endTurn blocked during debt', (gs.endTurn(), true) && gs.awaitingDebt);
// give money to simulate the modal's pay path after liquidation already done
human.money = 400;
const ok = gs.resolveDebt();
check('resolveDebt pays debt', ok && human.money === 0 && gs.pendingDebt === null);
check('turnPhase back to POST_ROLL', gs.turnPhase === TURN_PHASES.POST_ROLL);

// --- Test 3b: tax payment advances the turn (no freeze) ---
gs.pendingDebts = [];
gs.turnPhase = TURN_PHASES.LANDED;
human.money = 500;
gs.handleTax(human, { position: 4, name: 'Income Tax', amount: 200 });
check('tax paid -> turn advances to POST_ROLL', gs.turnPhase === TURN_PHASES.POST_ROLL && human.money === 300);

// --- Test 3c: multiple pending debts queue up (pay-each-player card) ---
gs.pendingDebts = [];
gs.phase = 'playing';
ai.isBankrupt = false; // revive AI to act as creditor again
human.money = 40;
const d1 = gs.requestPayment(human, 50, ai, 'Pay each 1');
const d2 = gs.requestPayment(human, 50, null, 'Pay each 2');
const d3 = gs.requestPayment(human, 50, ai, 'Pay each 3');
check('pay-each queues 3 debts', d1.pending && d2.pending && d3.pending && gs.pendingDebts.length === 3);
check('first debt is front of queue', gs.pendingDebt.reason === 'Pay each 1');
// Declaring bankruptcy on the first debt voids the rest
human.money = 5;
gs.resolveDebtBankruptcy();
check('bankruptcy voids remaining debts of the bankrupt player', gs.pendingDebts.length === 0);
check('first creditor got remaining cash', ai.money === 5);
check('requestPayment on bankrupt player is a no-op', gs.requestPayment(human, 100, null, 'x').paid === true);

// --- Test 4: human bankruptcy path ---
gs.pendingDebts = [];
human.isBankrupt = false;
human.money = 5;
gs.requestPayment(human, 3000, null, 'Big debt');
const res4 = gs.resolveDebtBankruptcy();
check('human bankruptcy resolved', res4 && human.isBankrupt);

// --- Test 5: win condition ---
check('game over when 1 active player left', gs.phase === 'game_over' || gs.getActivePlayers().length <= 1);

// --- Test 6: save/load keeps creditor with id 0 (Player 1) ---
const gs2 = new GameState();
gs2.initGame([
  { token: 'dog', name: 'P1', type: 'human' },
  { token: 'car', name: 'P2', type: 'human' } // both human so debts queue
]);
const p1 = gs2.players[0]; // creditor with id 0 (the falsy-id edge case)
const p2 = gs2.players[1];
// Debtor is P2, creditor is P1
p2.money = 10;
gs2.requestPayment(p2, 200, p1, 'Rent from P2');
const saved = JSON.parse(JSON.stringify(gs2.toJSON()));
check('toJSON serializes queue with creditor id', saved.pendingDebts?.[0]?.creditor === 0);
gs2.fromJSON(saved);
check('creditor with id 0 restored correctly', gs2.pendingDebt.creditor !== null && gs2.pendingDebt.creditor.id === 0);
check('debtor restored', gs2.pendingDebt.player.id === p2.id);

// --- Test 7: manual debt management (sell house / mortgage) for a
// non-current player, with even-sell and color-group mortgage rules ---
const gs5 = new GameState();
gs5.initGame([
  { token: 'dog', name: 'Debtor', type: 'human' },
  { token: 'car', name: 'Other', type: 'ai_easy' }
]);
const h5 = gs5.players[0];
const pm5 = gs5.propertyManager;
pm5.setOwner(1, h5.id); // Mediterranean
pm5.setOwner(3, h5.id); // Baltic
pm5.addHouse(1); // 1,0 (even-build applies on the way up)
pm5.addHouse(3); // 1,1
pm5.addHouse(1); // 2,1
gs5.currentPlayerIndex = 1; // the debtor is NOT the current player

const cashBefore = h5.money;
check('non-current player can sell a house', gs5.sellHouse(1, h5) === true && pm5.getHouses(1) === 1);
check('house sale pays half house cost', h5.money === cashBefore + 25);

// even-sell: pos3 now has 1 house like pos1 -> allowed; rebuild uneven first
pm5.addHouse(1); // 2,1 again (no money change)
const cashBeforeBlock = h5.money;
check('even-sell blocks selling from the lower-built property',
  gs5.sellHouse(3, h5) === false && pm5.getHouses(3) === 1 && h5.money === cashBeforeBlock);

// mortgage blocked while the property itself has houses...
check('mortgage blocked on a built property', gs5.mortgageProperty(1, h5) === false);
// ...and while ANY property in the color group has buildings
check('mortgage blocked while color group has buildings', gs5.mortgageProperty(3, h5) === false);
// clear the group, then mortgage works and pays the mortgage value
pm5.removeHouse(1); pm5.removeHouse(1); pm5.removeHouse(3); // sell down to 0,0
const cashBeforeMort = h5.money;
check('mortgage allowed once group is clear',
  gs5.mortgageProperty(3, h5) === true && pm5.getProperty(3).mortgaged === true);
check('mortgage pays the mortgage value', h5.money === cashBeforeMort + 30);

// --- Test 8: bankruptcy transfers the estate into creditor.properties ---
const gs6 = new GameState();
gs6.initGame([
  { token: 'dog', name: 'Cred', type: 'human' },
  { token: 'hat', name: 'Victim', type: 'ai_easy' }
]);
const c6 = gs6.players[0];
const v6 = gs6.players[1];
const pm6 = gs6.propertyManager;
pm6.setOwner(5, v6.id); v6.addProperty(5);   // Reading Railroad
pm6.setOwner(15, v6.id); v6.addProperty(15); // Pennsylvania RR
pm6.setOwner(39, v6.id); v6.addProperty(39); // Boardwalk
v6.money = 100;
gs6.declareBankruptcy(v6, c6);
check('bankrupt player.properties cleared', v6.properties.length === 0);
check('creditor.properties received the estate',
  c6.properties.includes(5) && c6.properties.includes(15) && c6.properties.includes(39));
check('ownership map transferred', pm6.getOwner(5) === c6.id && pm6.getOwner(39) === c6.id);
check('inherited property is tradable (ownsProperty)', c6.ownsProperty(15));

// --- Test 9: AI bankrupt in jail on the forced-bail turn ---
const gs7 = new GameState();
gs7.initGame([
  { token: 'dog', name: 'H7', type: 'human' },
  { token: 'iron', name: 'Jailer', type: 'ai_easy' },
  { token: 'boot', name: 'Next', type: 'ai_easy' }
]);
const j7 = gs7.players[1];
j7.goToJail();
j7.jailTurns = 3;
j7.money = 0;
gs7.currentPlayerIndex = 1;
// force a non-doubles roll so the forced-bail path runs deterministically
gs7.dice.roll = () => ({ die1: 2, die2: 3, total: 5, isDoubles: false });
const roll7 = gs7.handleJailRoll();
check('bankrupt in jail stays bankrupt', j7.isBankrupt === true);
check('bankrupt in jail does not move', j7.position === 10 && j7.inJail === true);
check('bankrupt-in-jail turn ends (POST_ROLL)', gs7.turnPhase === 'post_roll');

// --- Test 10: forced jail bail afterPay advances via handleLanding ---
const gs8 = new GameState();
gs8.initGame([
  { token: 'dog', name: 'H8', type: 'human' },
  { token: 'iron', name: 'A8', type: 'ai_easy' }
]);
const h8 = gs8.players[0];
h8.goToJail();
h8.jailTurns = 3;
h8.money = 0;
const pm8 = gs8.propertyManager;
pm8.setOwner(6, gs8.players[1].id); // AI owns Oriental Ave ($100 mortgage)
h8.addProperty(6);
gs8.currentPlayerIndex = 0;
gs8.dice.roll = () => ({ die1: 2, die2: 3, total: 5, isDoubles: false });
gs8.handleJailRoll(); // non-doubles roll -> forced bail -> pending debt
check('forced bail creates pending debt', gs8.awaitingDebt === true);
h8.money = 200; // modal's pay path: liquidation not needed, cash covers it
const paid8 = gs8.resolveDebt();
check('forced bail debt resolved', paid8 === true && h8.inJail === false);
check('afterPay moved the player out of jail', h8.position !== 10);
check('resolveDebt did not stomp the landing phase', gs8.turnPhase !== 'pre_roll');

// --- Test 11: housing shortage - a hotel group is sold all at once ---
const gs9 = new GameState();
gs9.initGame([
  { token: 'dog', name: 'H9', type: 'human' },
  { token: 'car', name: 'B9', type: 'human' }
]);
const h9 = gs9.players[0];
const pm9 = gs9.propertyManager;
for (const pos of [1, 3]) {
  pm9.setOwner(pos, h9.id);
  h9.addProperty(pos);
}
pm9.properties.get(1).houses = 5;
pm9.properties.get(3).houses = 4;
pm9.availableHouses = 2;
pm9.availableHotels = 11;
h9.money = 0;
check('shortage: liquidation raises the money', gs9.liquidateAssets(h9, 200) === true);
check('shortage: whole group sold', pm9.getHouses(1) === 0 && pm9.getHouses(3) === 0);
check('shortage: paid half price for all 9 levels', h9.money === 9 * 25);
check('shortage: buildings returned to the bank',
  pm9.availableHotels === 12 && pm9.availableHouses === 6);

// --- Test 12: money movements are always announced to the UI ---
// Every cash change must emit player:moneyChanged (or a summary event the
// HUD refreshes on), so no display is left stale: buy, rent, tax, fees,
// cards, trades, bankruptcy estate transfers.

// Bankruptcy to a creditor: the estate cash and the zeroed balance are
// both announced
{
  const gsB = new GameState();
  gsB.initGame([
    { token: 'dog', name: 'Debtor', type: 'human' },
    { token: 'car', name: 'Creditor', type: 'human' }
  ]);
  const debtor = gsB.players[0];
  const creditor = gsB.players[1];
  debtor.money = 175;

  const moneyEvents = [];
  const unsub = eventBus.on('player:moneyChanged', (data) => moneyEvents.push(data));
  gsB.declareBankruptcy(debtor, creditor);
  unsub();

  const debtorEvent = moneyEvents.find(e => e.player === debtor);
  const creditorEvent = moneyEvents.find(e => e.player === creditor);
  check('bankruptcy: bankrupt balance zeroing is announced',
    !!debtorEvent && debtorEvent.amount === -175);
  check('bankruptcy: creditor estate cash is announced',
    !!creditorEvent && creditorEvent.amount === 175);
  check('bankruptcy: balances actually moved',
    debtor.money === 0 && creditor.money === 1500 + 175);
}

// AI cannot pay: the creditor scoops the remaining cash before bankruptcy
{
  const gsC = new GameState();
  gsC.initGame([
    { token: 'dog', name: 'Creditor', type: 'human' },
    { token: 'car', name: 'AI Broke', type: 'ai_easy' }
  ]);
  const creditor = gsC.players[0];
  const aiBroke = gsC.players[1];
  aiBroke.money = 30;

  const moneyEvents = [];
  const unsub = eventBus.on('player:moneyChanged', (data) => moneyEvents.push(data));
  const result = gsC.requestPayment(aiBroke, 500, creditor, 'Huge rent');
  unsub();

  check('AI bankruptcy: creditor scooped the remaining cash',
    result.bankrupt === true && creditor.money === 1500 + 30);
  const creditorEvent = moneyEvents.find(e => e.player === creditor && e.amount === 30);
  check('AI bankruptcy: creditor scoop is announced', !!creditorEvent);
}

// Passing GO via a "move to destination" card pays $200 with the same
// moneyChanged event a normal roll emits
{
  const gsD = new GameState();
  gsD.initGame([
    { token: 'dog', name: 'Mover', type: 'human' },
    { token: 'car', name: 'Other', type: 'human' }
  ]);
  const mover = gsD.players[0];
  mover.position = 39; // one step before GO

  const moneyEvents = [];
  const unsub = eventBus.on('player:moneyChanged', (data) => moneyEvents.push(data));
  gsD.executeMoveCard(mover, { type: 'move', destination: 5, text: 'test' });
  unsub();

  check('card move past GO: salary paid', mover.money === 1500 + 200);
  const goEvent = moneyEvents.find(e => e.player === mover && e.amount === 200);
  check('card move past GO: salary is announced', !!goEvent);
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
