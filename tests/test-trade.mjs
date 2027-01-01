// Headless tests for the trading system:
//   Part 1 - single-player core fixes (jail card bug, color-group buildings,
//            amount/duplicate/bankrupt validation, both-direction execution,
//            mortgaged properties stay mortgaged)
//   Part 2 - host-authoritative online trading (both directions, wrong sender,
//            stale id, re-validation, disconnect, timeout, AI answers, roll/
//            end-turn lockout, snapshot persistence)
// No DOM and no real database/network access.
import { GameState } from '../src/core/GameState.js';
import { TradeManager, TradeOffer, tradeOfferFromPayload } from '../src/core/Trade.js';
import { HostController } from '../src/network/HostController.js';
import { ClientController } from '../src/network/ClientController.js';
import { TURN_PHASES } from '../src/utils/Constants.js';
import EventBus from '../src/utils/EventBus.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function newGame(names = ['A', 'B'], types = ['human', 'human']) {
  const gs = new GameState();
  gs.initGame(names.map((name, i) => ({
    name,
    token: ['car', 'dog', 'hat'][i],
    type: types[i],
    networkPlayerId: `net-${i}`
  })));
  return gs;
}

function makeFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key)
  };
}

// === Part 1: core trade rules ================================================

console.log('\n--- Part 1: jail card trade does not free the giver from jail ---');

{
  const gs = newGame(['Giver', 'Taker']);
  const tm = new TradeManager(gs);
  const giver = gs.players[0];
  const taker = gs.players[1];

  // The giver sits in jail and trades their card away
  giver.goToJail();
  giver.addGetOutOfJailCard();

  const offer = new TradeOffer(giver, taker);
  offer.offering.jailCards = 1;
  check('card-only trade is valid', offer.isValid(gs.propertyManager).valid === true);

  tm.executeTradeOffer(offer);
  check('giver is still in jail', giver.inJail === true);
  check('giver lost the card', giver.getOutOfJailCards === 0);
  check('taker received the card', taker.getOutOfJailCards === 1);

  // Same bug in the other direction: an in-jail responder paying with a card
  const gs2 = newGame(['Giver', 'Taker']);
  const giver2 = gs2.players[1];
  giver2.goToJail();
  giver2.addGetOutOfJailCard();
  const offer2 = new TradeOffer(gs2.players[0], giver2);
  offer2.requesting.jailCards = 1;
  new TradeManager(gs2).executeTradeOffer(offer2);
  check('responder trading a card stays in jail', giver2.inJail === true);
  check('responder card moved to proposer',
    giver2.getOutOfJailCards === 0 && gs2.players[0].getOutOfJailCards === 1);
}

console.log('\n--- Part 1: color-group buildings block the trade ---');

{
  const gs = newGame(['A', 'B']);
  const pm = gs.propertyManager;
  const [a, b] = gs.players;
  pm.setOwner(1, a.id); // Mediterranean (brown)
  pm.setOwner(3, b.id); // Baltic (brown)

  const offer = new TradeOffer(a, b);
  offer.offerProperty(1);

  check('group without buildings is tradable', offer.isValid(pm).valid === true);

  // A house on Baltic (same color group, not the traded property) blocks it
  pm.getProperty(3).houses = 2;
  let result = offer.isValid(pm);
  check('house elsewhere in the group blocks the trade', result.valid === false);

  pm.getProperty(3).houses = 0;
  // A house on the traded property itself still blocks it
  pm.getProperty(1).houses = 1;
  result = offer.isValid(pm);
  check('house on the traded property blocks the trade', result.valid === false);

  pm.getProperty(1).houses = 0;
  // A hotel (5) elsewhere in the group blocks it too
  pm.getProperty(3).houses = 5;
  check('hotel in the group blocks the trade', offer.isValid(pm).valid === false);
  pm.getProperty(3).houses = 0;
  check('trade valid again once the group is clear', offer.isValid(pm).valid === true);
}

console.log('\n--- Part 1: amount, duplicate and bankrupt validation ---');

{
  const gs = newGame(['A', 'B']);
  const pm = gs.propertyManager;
  const [a, b] = gs.players;
  pm.setOwner(1, a.id);
  pm.setOwner(5, b.id);

  const offer = new TradeOffer(a, b);
  offer.offerProperty(1);

  offer.offering.money = -5;
  check('negative money rejected', offer.isValid(pm).valid === false);
  offer.offering.money = 10.5;
  check('non-integer money rejected', offer.isValid(pm).valid === false);
  offer.offering.money = 100;
  check('integer money accepted', offer.isValid(pm).valid === true);

  offer.requesting.jailCards = -1;
  check('negative jail cards rejected', offer.isValid(pm).valid === false);
  offer.requesting.jailCards = 0.5;
  check('non-integer jail cards rejected', offer.isValid(pm).valid === false);
  offer.requesting.jailCards = 0;

  // Duplicate properties (bypass the deduping helper to simulate a hostile
  // payload)
  offer.offering.properties = [1, 1];
  check('duplicate offered property rejected', offer.isValid(pm).valid === false);

  // The same property on both sides of the trade
  offer.offering.properties = [1];
  offer.requesting.properties = [1];
  check('property both offered and requested rejected', offer.isValid(pm).valid === false);
  offer.requesting.properties = [5];
  check('valid after fixing the lists', offer.isValid(pm).valid === true);

  // Out-of-range / non-property positions
  offer.offering.properties = [999];
  check('out-of-range position rejected', offer.isValid(pm).valid === false);
  offer.offering.properties = [0]; // GO - not tradeable
  check('non-property space rejected', offer.isValid(pm).valid === false);
  offer.offering.properties = [1];

  // Bankrupt players
  b.isBankrupt = true;
  check('bankrupt responder rejected', offer.isValid(pm).valid === false);
  b.isBankrupt = false;
  a.isBankrupt = true;
  check('bankrupt proposer rejected', offer.isValid(pm).valid === false);
  a.isBankrupt = false;
  check('valid again with both players active', offer.isValid(pm).valid === true);
}

console.log('\n--- Part 1: execution in both directions, mortgage preserved ---');

{
  const gs = newGame(['A', 'B']);
  const pm = gs.propertyManager;
  const [a, b] = gs.players;
  pm.setOwner(1, a.id);           // Mediterranean, A
  pm.setOwner(6, b.id);           // St. Charles Place, B - mortgaged
  pm.mortgage(6);

  const offer = new TradeOffer(a, b);
  offer.offerProperty(1);
  offer.setOfferedMoney(100);
  offer.requestProperty(6); // B trades away their mortgaged property
  offer.setRequestedMoney(50);

  new TradeManager(gs).executeTradeOffer(offer);

  check('offered property changed hands', pm.getOwner(1) === b.id);
  check('requested property changed hands', pm.getOwner(6) === a.id);
  check('offered money moved', a.money === 1450 && b.money === 1550);
  check('player property lists updated',
    a.ownsProperty(6) && !a.ownsProperty(1) &&
    b.ownsProperty(1) && !b.ownsProperty(6));
  check('mortgaged property stays mortgaged', pm.isMortgaged(6) === true);
}

// === Part 2: host-authoritative online trading ===============================

const ROSTER = [
  { player_id: 'p1', player_index: 0 },
  { player_id: 'p2', player_index: 1 },
  { player_id: 'p3', player_index: 2 }
];

function makeHostGameController(gs) {
  return {
    gameState: gs,
    tradeManager: new TradeManager(gs),
    aiPlayers: new Map(),
    isAnimating: false,
    hud: { showMessage() {} },
    syncTradeModalFromStateCalls: 0,
    syncTradeModalFromState() { this.syncTradeModalFromStateCalls++; }
  };
}

function makeHostController(gs) {
  const realtimeSync = {
    onPlayerAction: null,
    onStateRequest: null,
    onReconnect: null,
    broadcasts: [],
    broadcastState(state) { this.broadcasts.push(state); }
  };
  const hc = new HostController('room-1', realtimeSync, {
    onAITakeover: null,
    onPlayerReconnected: null
  });
  hc.saveTimer = true; // skip the throttled crash-recovery DB write
  hc.initialize(makeHostGameController(gs), ROSTER);
  return hc;
}

const PROPOSE = (type, playerId, data) => ({ type, playerId, data });

console.log('\n--- Part 2: propose and accept, both directions ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p1' });
  let hc = null;
  try {
    const gs = newGame(['Host', 'Guest', 'Third'], ['human', 'remote', 'remote']);
    gs.propertyManager.setOwner(1, 0);
    gs.propertyManager.setOwner(5, 1);
    hc = makeHostController(gs);

    // Client direction: guest proposes host->guest? No - the HOST proposes
    // (seat 0 is the current player) to seat 1.
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE',
      playerId: 'p1',
      data: {
        toPlayerIndex: 1,
        offering: { properties: [1], money: 100, jailCards: 0 },
        requesting: { properties: [5], money: 0, jailCards: 0 }
      }
    });

    check('pendingTrade created from sender seat',
      gs.pendingTrade !== null &&
      gs.pendingTrade.fromPlayer === 0 && gs.pendingTrade.toPlayer === 1);
    check('pendingTrade has a unique id',
      typeof gs.pendingTrade.id === 'string' && gs.pendingTrade.id.length > 0);
    check('pendingTrade is in toJSON', gs.toJSON().pendingTrade?.id === gs.pendingTrade.id);
    check('modal sync ran on the host screen', hc.gameController.syncTradeModalFromStateCalls > 0);

    // While the trade waits, the current player cannot roll or end the turn
    check('roll blocked while trade pending',
      hc._validateAction('ROLL_DICE', 0, {}) === false);
    check('end turn blocked while trade pending',
      hc._validateAction('END_TURN', 0, {}) === false);

    const id = gs.pendingTrade.id;
    await hc._handlePlayerAction({ type: 'TRADE_ACCEPT', playerId: 'p2', data: { id } });

    check('accept executed the trade',
      gs.propertyManager.getOwner(1) === 1 && gs.propertyManager.getOwner(5) === 0);
    check('money moved both ways correctly',
      gs.players[0].money === 1400 && gs.players[1].money === 1600);
    check('pendingTrade cleared after accept', gs.pendingTrade === null);
    check('roll allowed again after the trade',
      hc._validateAction('ROLL_DICE', 0, {}) === true);

    // Reverse direction: seat 1 proposes, the host's own seat responds
    gs.currentPlayerIndex = 1;
    gs.propertyManager.setOwner(1, 0);
    gs.propertyManager.setOwner(5, 1);
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE',
      playerId: 'p2',
      data: {
        toPlayerIndex: 0,
        offering: { properties: [5], money: 0, jailCards: 0 },
        requesting: { properties: [1], money: 50, jailCards: 0 }
      }
    });
    check('reverse proposal accepted into state',
      gs.pendingTrade !== null && gs.pendingTrade.fromPlayer === 1);

    const id2 = gs.pendingTrade.id;
    hc.executeLocalAction('TRADE_ACCEPT', { id: id2 }); // host is the responder
    check('host accepted as responder',
      gs.propertyManager.getOwner(1) === 1 && gs.propertyManager.getOwner(5) === 0);
    check('reverse money moved',
      gs.players[1].money === 1650 && gs.players[0].money === 1350);
    check('pendingTrade cleared after host accept', gs.pendingTrade === null);
  } finally {
    hc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: wrong sender and stale id are ignored ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p1' });
  let hc = null;
  try {
    const gs = newGame(['Host', 'Guest', 'Third'], ['human', 'remote', 'remote']);
    gs.propertyManager.setOwner(1, 0);
    gs.propertyManager.setOwner(15, 2);
    hc = makeHostController(gs);

    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 2,
        offering: { properties: [1], money: 0, jailCards: 0 },
        requesting: { properties: [15], money: 0, jailCards: 0 }
      }
    });
    const id = gs.pendingTrade.id;

    // A bystander (seat 1) tries to accept a trade addressed to seat 2
    await hc._handlePlayerAction({ type: 'TRADE_ACCEPT', playerId: 'p2', data: { id } });
    check('wrong sender cannot accept', gs.pendingTrade?.id === id);

    // The responder answers with a stale id
    await hc._handlePlayerAction({ type: 'TRADE_ACCEPT', playerId: 'p3', data: { id: 'stale-id' } });
    check('wrong id from the responder is ignored', gs.pendingTrade?.id === id);

    // The responder tries to cancel (only the proposer may)
    await hc._handlePlayerAction({ type: 'TRADE_CANCEL', playerId: 'p3', data: { id } });
    check('non-proposer cannot cancel', gs.pendingTrade?.id === id);

    // Reject from a bystander
    await hc._handlePlayerAction({ type: 'TRADE_REJECT', playerId: 'p2', data: { id } });
    check('wrong sender cannot reject', gs.pendingTrade?.id === id);

    // The proposer cancels with the right id - works
    await hc._handlePlayerAction({ type: 'TRADE_CANCEL', playerId: 'p1', data: { id } });
    check('proposer cancels the trade', gs.pendingTrade === null);

    // Stale id after a NEW trade: the old id must not execute the new trade
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 2,
        offering: { properties: [1], money: 0, jailCards: 0 },
        requesting: { properties: [15], money: 0, jailCards: 0 }
      }
    });
    const newId = gs.pendingTrade.id;
    check('a new trade got a new id', newId !== id);
    await hc._handlePlayerAction({ type: 'TRADE_ACCEPT', playerId: 'p3', data: { id } });
    check('stale id does not execute the new trade',
      gs.pendingTrade?.id === newId && gs.propertyManager.getOwner(1) === 0);
    await hc._handlePlayerAction({ type: 'TRADE_ACCEPT', playerId: 'p3', data: { id: newId } });
    check('current id executes', gs.pendingTrade === null && gs.propertyManager.getOwner(15) === 0);
  } finally {
    hc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: re-validation before executing ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p1' });
  let hc = null;
  try {
    const gs = newGame(['Host', 'Guest', 'Third'], ['human', 'remote', 'remote']);
    gs.propertyManager.setOwner(1, 0);
    gs.propertyManager.setOwner(15, 2);
    hc = makeHostController(gs);

    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 2,
        offering: { properties: [1], money: 0, jailCards: 0 },
        requesting: { properties: [15], money: 0, jailCards: 0 }
      }
    });
    const id = gs.pendingTrade.id;

    // Something changed since the offer: the proposer no longer owns it
    gs.propertyManager.setOwner(1, 1);
    await hc._handlePlayerAction({ type: 'TRADE_ACCEPT', playerId: 'p3', data: { id } });
    check('stale offer is not executed', gs.propertyManager.getOwner(15) === 2);
    check('stale offer clears the pending trade', gs.pendingTrade === null);
    const resolved = gs.recentEvents.filter(r => r.event === 'trade:resolved');
    check('rejection was recorded for every screen',
      resolved.length === 1 && resolved[0].data.result === 'rejected');

    // Money changed under the offer
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 2,
        offering: { properties: [], money: 500, jailCards: 0 },
        requesting: { properties: [15], money: 0, jailCards: 0 }
      }
    });
    const id2 = gs.pendingTrade.id;
    gs.players[0].money = 10; // can no longer afford the offered $500
    await hc._handlePlayerAction({ type: 'TRADE_ACCEPT', playerId: 'p3', data: { id: id2 } });
    check('insufficient funds on accept rejects the trade',
      gs.pendingTrade === null && gs.players[0].money === 10 && gs.players[2].money === 1500);
  } finally {
    hc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: propose is gated on the game state ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p1' });
  let hc = null;
  try {
    const gs = newGame(['Host', 'Guest', 'Third'], ['human', 'remote', 'remote']);
    hc = makeHostController(gs);
    const propose = (data, playerId = 'p1') => hc._handlePlayerAction(
      { type: 'TRADE_PROPOSE', playerId, data }
    );
    const validData = {
      toPlayerIndex: 1,
      offering: { properties: [], money: 100, jailCards: 0 },
      requesting: { properties: [], money: 0, jailCards: 0 }
    };

    // Not the current player
    await propose(validData, 'p2');
    check('non-current player cannot propose', gs.pendingTrade === null);

    // During an auction
    gs.auction.isActive = true;
    await propose(validData);
    check('cannot propose during an auction', gs.pendingTrade === null);
    gs.auction.isActive = false;

    // During a pending debt
    gs.pendingDebts.push({ player: gs.players[0], amount: 100, creditor: null, reason: 'test' });
    await propose(validData);
    check('cannot propose with a pending debt', gs.pendingTrade === null);
    gs.pendingDebts = [];

    // During an unanswered buy prompt (ACTION phase on an unowned property)
    gs.turnPhase = TURN_PHASES.ACTION;
    gs.players[0].position = 1; // Mediterranean, unowned
    await propose(validData);
    check('cannot propose with a buy prompt open', gs.pendingTrade === null);

    // Buy prompt resolved -> proposing works
    gs.turnPhase = TURN_PHASES.POST_ROLL;
    await propose(validData);
    check('can propose after the prompt is answered', gs.pendingTrade !== null);
    gs.pendingTrade = null;

    // Responder bankrupt / self-trade / invalid contents
    gs.players[1].isBankrupt = true;
    await propose(validData);
    check('cannot propose to a bankrupt player', gs.pendingTrade === null);
    gs.players[1].isBankrupt = false;

    await propose({ ...validData, toPlayerIndex: 0 });
    check('cannot propose to yourself', gs.pendingTrade === null);

    await propose({
      toPlayerIndex: 1,
      offering: { properties: [999], money: 0, jailCards: 0 },
      requesting: { properties: [], money: 0, jailCards: 0 }
    });
    check('invalid property position rejected', gs.pendingTrade === null);

    await propose({
      toPlayerIndex: 1,
      offering: { properties: [5, 5], money: 0, jailCards: 0 },
      requesting: { properties: [], money: 0, jailCards: 0 }
    });
    check('duplicate properties in payload rejected', gs.pendingTrade === null);

    await propose({
      toPlayerIndex: 1,
      offering: { properties: [], money: -100, jailCards: 0 },
      requesting: { properties: [], money: 0, jailCards: 0 }
    });
    check('negative amount in payload rejected', gs.pendingTrade === null);

    // Old "Player object" payload format is no longer accepted
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: { trade: { fromPlayer: 0, toPlayerIndex: 1 } }
    });
    check('legacy payload with a trade object rejected', gs.pendingTrade === null);
  } finally {
    hc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: responder disconnect cancels the trade ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p1' });
  let hc = null;
  try {
    const gs = newGame(['Host', 'Guest', 'Third'], ['human', 'remote', 'remote']);
    hc = makeHostController(gs);
    const propose = () => hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 1,
        offering: { properties: [], money: 100, jailCards: 0 },
        requesting: { properties: [], money: 0, jailCards: 0 }
      }
    });

    await propose();
    EventBus.emit('multiplayer:playerDisconnected', { playerId: 'p2' });
    check('trade cancelled when the responder disconnects', gs.pendingTrade === null);

    await propose();
    EventBus.emit('multiplayer:playerDisconnected', { playerId: 'p1' });
    check('trade cancelled when the proposer disconnects', gs.pendingTrade === null);

    // An unrelated player disconnecting leaves the trade alone
    await propose();
    EventBus.emit('multiplayer:playerDisconnected', { playerId: 'p3' });
    check('unrelated disconnect keeps the trade', gs.pendingTrade !== null);
  } finally {
    hc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: bankruptcy of either side cancels the trade ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p1' });
  let hc = null;
  try {
    const gs = newGame(['Host', 'Guest', 'Third'], ['human', 'remote', 'remote']);
    hc = makeHostController(gs);
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 1,
        offering: { properties: [], money: 100, jailCards: 0 },
        requesting: { properties: [], money: 0, jailCards: 0 }
      }
    });
    gs.declareBankruptcy(gs.players[1], null);
    check('trade cancelled when the responder goes bankrupt', gs.pendingTrade === null);
  } finally {
    hc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: trade expires after 60 seconds ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p1' });
  const originalTimeout = HostController.TRADE_TIMEOUT_MS;
  let hc = null;
  try {
    HostController.TRADE_TIMEOUT_MS = 40;
    const gs = newGame(['Host', 'Guest', 'Third'], ['human', 'remote', 'remote']);
    hc = makeHostController(gs);
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 1,
        offering: { properties: [], money: 100, jailCards: 0 },
        requesting: { properties: [], money: 0, jailCards: 0 }
      }
    });
    check('trade pending before the timeout', gs.pendingTrade !== null);
    await sleep(90);
    check('trade expired', gs.pendingTrade === null);
    const resolved = gs.recentEvents.filter(r => r.event === 'trade:resolved');
    check('expiry recorded', resolved[resolved.length - 1]?.data.result === 'expired');

    // A late accept after the expiry changes nothing
    const moneyBefore = gs.players[1].money;
    await hc._handlePlayerAction({
      type: 'TRADE_ACCEPT', playerId: 'p2',
      data: { id: 'expired-id' }
    });
    check('late accept after expiry is ignored', gs.players[1].money === moneyBefore);
  } finally {
    HostController.TRADE_TIMEOUT_MS = originalTimeout;
    hc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: the host answers for AI responders (incl. takeover seats) ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p1' });
  let hc = null;
  try {
    // Lobby AI seat answers a clearly good offer
    const gs = newGame(['Host', 'AI Bot', 'Third'], ['human', 'ai_medium', 'remote']);
    hc = makeHostController(gs);
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 1,
        offering: { properties: [], money: 500, jailCards: 0 },
        requesting: { properties: [], money: 0, jailCards: 0 }
      }
    });
    check('AI trade pending', gs.pendingTrade !== null);
    await sleep(1700);
    check('AI accepted a good offer',
      gs.pendingTrade === null && gs.players[1].money === 2000);
    check('AI decision cleared the pending trade', gs.pendingTrade === null);

    // AI refuses a one-sided ask
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 1,
        offering: { properties: [], money: 0, jailCards: 0 },
        requesting: { properties: [], money: 400, jailCards: 0 }
      }
    });
    await sleep(1700);
    check('AI rejected a bad offer',
      gs.pendingTrade === null && gs.players[1].money === 2000);

    // AI takeover seat (a disconnected human turned AI) answers too
    gs.players[2].type = 'ai_medium'; // what takeOverSeat does
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 2,
        offering: { properties: [], money: 500, jailCards: 0 },
        requesting: { properties: [], money: 0, jailCards: 0 }
      }
    });
    await sleep(1700);
    check('AI takeover seat accepted', gs.players[2].money === 2000);
  } finally {
    hc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: pendingTrade survives save/load ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p1' });
  let hc = null;
  try {
    const gs = newGame(['Host', 'Guest', 'Third'], ['human', 'remote', 'remote']);
    gs.propertyManager.setOwner(1, 0);
    gs.propertyManager.setOwner(15, 2);
    hc = makeHostController(gs);
    await hc._handlePlayerAction({
      type: 'TRADE_PROPOSE', playerId: 'p1',
      data: {
        toPlayerIndex: 2,
        offering: { properties: [1], money: 100, jailCards: 0 },
        requesting: { properties: [15], money: 0, jailCards: 0 }
      }
    });

    const snapshot = gs.toJSON();
    check('snapshot carries plain data only',
      JSON.stringify(snapshot.pendingTrade).includes('"fromPlayer":0') &&
      !JSON.stringify(snapshot.pendingTrade).includes('"name"'));

    const restored = new GameState();
    restored.fromJSON(snapshot);
    check('pendingTrade restored',
      restored.pendingTrade?.id === gs.pendingTrade.id &&
      restored.pendingTrade.toPlayer === 2 &&
      restored.pendingTrade.offering.money === 100 &&
      restored.pendingTrade.offering.properties[0] === 1);

    // A corrupt entry is dropped, not trusted
    const corrupt = new GameState();
    corrupt.fromJSON({
      ...snapshot,
      pendingTrade: { id: 'x', fromPlayer: 99, toPlayer: 0, offering: {}, requesting: {} }
    });
    check('malformed pendingTrade dropped', corrupt.pendingTrade === null);

    const noTrade = new GameState();
    noTrade.fromJSON({ ...snapshot, pendingTrade: null });
    check('null pendingTrade loads as null', noTrade.pendingTrade === null);
  } finally {
    hc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: client side - plain payload, gating, snapshot rebuild ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p2' });
  let cc = null;
  try {
    const gs = newGame(['Host', 'Me', 'Other'], ['remote', 'human', 'remote']);
    gs.applyLocalSeat(1);
    gs.currentPlayerIndex = 1;

    const gc = {
      gameState: gs,
      propertyPanel: null,
      propertyPopup: {
        popup: { classList: { contains: () => true } },
        hide() {}
      },
      jailModal: { show() {}, hide() {} },
      debtModal: { isActive: false, show() {}, hide() {} },
      auctionModal: { show() {}, hide() {} },
      hud: {
        renders: [],
        renderTurnPanel(player, phase, options) {
          this.renders.push({ player, phase, pendingDecision: options?.pendingDecision ?? null });
        }
      },
      syncLoadedVisuals() {},
      syncTradeModalFromStateCalls: 0,
      syncTradeModalFromState() { this.syncTradeModalFromStateCalls++; }
    };
    const realtimeSync = {
      onStateUpdate: null,
      onGameStarted: null,
      onReconnect: null,
      sent: [],
      requestStateCalls: 0,
      sendAction(type, data) { this.sent.push({ type, data }); },
      requestState() { this.requestStateCalls++; }
    };

    cc = new ClientController('room-1', realtimeSync);
    cc.initialize(gc, [
      { player_id: 'p1', player_index: 0 },
      { player_id: 'p2', player_index: 1 },
      { player_id: 'p3', player_index: 2 }
    ]);

    // Propose sends plain data - no Player objects, no "trade" wrapper
    cc.proposeTrade({
      toPlayerIndex: 2,
      offering: { properties: [1], money: 10, jailCards: 0 },
      requesting: { properties: [5], money: 0, jailCards: 0 }
    });
    const sent = realtimeSync.sent[0];
    check('TRADE_PROPOSE sent', sent?.type === 'TRADE_PROPOSE');
    check('payload is plain data',
      sent.data.toPlayerIndex === 2 &&
      Array.isArray(sent.data.offering.properties) &&
      sent.data.offering.money === 10 &&
      !('trade' in sent.data) &&
      !('fromPlayer' in sent.data));
    check('payload contains no Player objects',
      JSON.stringify(sent.data).includes('"toPlayerIndex":2') &&
      !JSON.stringify(sent.data).includes('"networkPlayerId"'));

    // Accept / reject carry the trade id
    gs.pendingTrade = { id: 't-1', fromPlayer: 0, toPlayer: 1, offering: {}, requesting: {} };
    cc.acceptTrade('t-1');
    cc.rejectTrade('t-1');
    check('accept/reject carry the id',
      realtimeSync.sent[1].type === 'TRADE_ACCEPT' && realtimeSync.sent[1].data.id === 't-1' &&
      realtimeSync.sent[2].type === 'TRADE_REJECT' && realtimeSync.sent[2].data.id === 't-1');

    // Local send gating
    const canSend = (type) => cc._canSendAction(type);
    gs.pendingTrade = null;
    check('propose allowed on own turn', canSend('TRADE_PROPOSE') === true);
    gs.currentPlayerIndex = 2;
    check('propose blocked on another turn', canSend('TRADE_PROPOSE') === false);
    gs.currentPlayerIndex = 1;

    gs.auction.isActive = true;
    check('propose blocked during an auction', canSend('TRADE_PROPOSE') === false);
    gs.auction.isActive = false;

    gs.pendingDebts = [{ player: gs.players[1], amount: 10, creditor: null, reason: '' }];
    check('propose blocked during a debt', canSend('TRADE_PROPOSE') === false);
    gs.pendingDebts = [];

    gs.turnPhase = TURN_PHASES.ACTION;
    gs.players[1].position = 1; // unowned Mediterranean
    check('propose blocked with a buy prompt open', canSend('TRADE_PROPOSE') === false);
    gs.turnPhase = TURN_PHASES.POST_ROLL;
    gs.players[1].position = 0;

    // Only the responder may accept/reject; only the proposer may cancel
    gs.pendingTrade = { id: 't-2', fromPlayer: 0, toPlayer: 1, offering: {}, requesting: {} };
    check('responder may accept', canSend('TRADE_ACCEPT') === true);
    check('responder may reject', canSend('TRADE_REJECT') === true);
    check('responder may not cancel', canSend('TRADE_CANCEL') === false);

    gs.pendingTrade = { id: 't-3', fromPlayer: 1, toPlayer: 2, offering: {}, requesting: {} };
    check('proposer may cancel', canSend('TRADE_CANCEL') === true);
    check('proposer may not accept', canSend('TRADE_ACCEPT') === false);

    // While their own trade waits, roll and end turn are blocked
    check('roll blocked by own pending trade', canSend('ROLL_DICE') === false);
    check('end turn blocked by own pending trade', canSend('END_TURN') === false);
    gs.pendingTrade = null;
    check('roll allowed once the trade is gone', canSend('ROLL_DICE') === true);

    // Every snapshot rebuilds the trade modal from state
    const hostGs = newGame(['Host', 'Me', 'Other'], ['remote', 'human', 'remote']);
    hostGs.pendingTrade = {
      id: 't-9', fromPlayer: 0, toPlayer: 1,
      offering: { properties: [1], money: 10, jailCards: 0 },
      requesting: { properties: [], money: 0, jailCards: 0 },
      createdAt: Date.now(), status: 'pending'
    };
    const callsBefore = gc.syncTradeModalFromStateCalls;
    cc._loadState(hostGs.toJSON());
    check('snapshot rebuilds the trade modal',
      gc.syncTradeModalFromStateCalls === callsBefore + 1);

    // Reconnect asks the host for a fresh snapshot (which re-syncs the modal)
    realtimeSync.onReconnect();
    check('reconnect requests a snapshot', realtimeSync.requestStateCalls === 1);

    // HUD gates roll/end turn while the local player's trade is pending
    gs.pendingTrade = { id: 't-4', fromPlayer: 1, toPlayer: 2, offering: {}, requesting: {} };
    gs.currentPlayerIndex = 1;
    cc._updateUI();
    check('HUD gets trade as the pending decision',
      gc.hud.renders[gc.hud.renders.length - 1].pendingDecision === 'trade');
  } finally {
    cc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- Part 2: snapshot event replay shows trade notices once ---');

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p3' });
  let cc = null;
  try {
    const hostGs = newGame(['Host', 'Guest', 'Other'], ['remote', 'remote', 'human']);
    hostGs.pendingTrade = {
      id: 't-1', fromPlayer: 0, toPlayer: 1,
      offering: { properties: [], money: 10, jailCards: 0 },
      requesting: { properties: [], money: 0, jailCards: 0 },
      createdAt: Date.now(), status: 'pending'
    };
    // Pre-existing history: an old tax notice the client must not re-show
    hostGs.recordSnapshotEvent('tax:paid', { player: 0, amount: 100, spaceName: 'Income Tax' });

    const gc = {
      gameState: hostGs,
      propertyPanel: null,
      propertyPopup: { popup: { classList: { contains: () => true } }, hide() {} },
      jailModal: { show() {}, hide() {} },
      debtModal: { isActive: false, show() {}, hide() {} },
      auctionModal: { show() {}, hide() {} },
      hud: { renders: [], renderTurnPanel() {} },
      syncLoadedVisuals() {},
      syncTradeModalFromState() {}
    };
    const realtimeSync = {
      onStateUpdate: null, onGameStarted: null, onReconnect: null,
      requestState() {}
    };
    cc = new ClientController('room-1', realtimeSync);
    cc.initialize(gc, [
      { player_id: 'p1', player_index: 0 },
      { player_id: 'p2', player_index: 1 },
      { player_id: 'p3', player_index: 2 }
    ]);

    const notices = [];
    const unsubs = [
      EventBus.on('trade:proposed', data => notices.push({ kind: 'proposed', ...data })),
      EventBus.on('trade:resolved', data => notices.push({ kind: 'resolved', ...data }))
    ];
    try {
      cc.syncInitialState(); // initial snapshot: history is not replayed
      check('initial snapshot does not replay old notices', notices.length === 0);

      // New trade activity happens after the client joined
      hostGs.recordSnapshotEvent('trade:proposed', { id: 't-1', from: 0, to: 1 });
      hostGs.recordSnapshotEvent('trade:resolved', { id: 't-1', from: 0, to: 1, result: 'accepted' });
      cc._loadState(hostGs.toJSON());
      check('new trade notices replayed with live names',
        notices.length === 2 &&
        notices[0].kind === 'proposed' &&
        notices[0].fromName === 'Host' && notices[0].toName === 'Guest' &&
        notices[1].kind === 'resolved' && notices[1].result === 'accepted');
      cc._loadState(hostGs.toJSON());
      check('notices are not duplicated on later snapshots', notices.length === 2);
    } finally {
      unsubs.forEach(unsub => unsub());
    }
  } finally {
    cc?.destroy();
    globalThis.localStorage = previousStorage;
  }
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
