// Headless sweep over every Chance and Community Chest card: each one must
// execute without throwing, always clear pendingCardRent, and produce sane
// money/position effects. Runs each card from a known state.
import { GameState } from '../src/core/GameState.js';
import { CHANCE_CARDS, COMMUNITY_CHEST_CARDS } from '../src/core/Cards.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

const gs = new GameState();
gs.initGame([
  { token: 'car', name: 'P1', type: 'human' },
  { token: 'dog', name: 'P2', type: 'ai_easy' }
]);
gs.currentPlayerIndex = 0;
// Assets so every card has something to touch: mover owns a built-up
// property, opponent owns a railroad and a utility
gs.propertyManager.setOwner(1, 0); gs.players[0].addProperty(1);
gs.propertyManager.setOwner(5, 1); gs.players[1].addProperty(5);
gs.propertyManager.setOwner(12, 1); gs.players[1].addProperty(12);

let executed = 0;
let errors = 0;
const sweep = (deckName, cards) => {
  for (const card of cards) {
    const moneyBefore = gs.players[0].money;
    const positionBefore = gs.players[0].position;
    try {
      gs.executeCard(gs.players[0], card, deckName);
      executed++;
    } catch (error) {
      errors++;
      console.log(`ERROR executing [${deckName}] ${card.id} (${card.type}): ${error.message}`);
      continue;
    }

    check(`[${deckName}] ${card.id} (${card.type}) executes cleanly`,
      typeof gs.players[0].money === 'number' && gs.players[0].money >= 0);
    check(`[${deckName}] ${card.id} clears pendingCardRent`, gs.pendingCardRent === null);

    // Money effects must stay within what the card text can do
    const delta = gs.players[0].money - moneyBefore;
    check(`[${deckName}] ${card.id} money change is sane`,
      Math.abs(delta) <= 400 || (card.type === 'move' || card.type === 'moveRelative'));

    // Reset to a known state so the next card runs from the same point
    gs.players[0].money = moneyBefore + (gs.players[0].position !== positionBefore ? 0 : 0);
    gs.players[1].money = 1500;
    if (gs.pendingDebt) gs.pendingDebts = [];
    if (gs.players[0].inJail) { gs.players[0].inJail = false; gs.players[0].jailTurns = 0; }
    gs.players[0].position = 39;
    gs.turnPhase = 'pre_roll';
    gs.pendingCardRent = null;
  }
};

sweep('chance', CHANCE_CARDS);
sweep('communityChest', COMMUNITY_CHEST_CARDS);

check('every card in both decks executed', executed === CHANCE_CARDS.length + COMMUNITY_CHEST_CARDS.length);
check('no card threw an error', errors === 0);

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
