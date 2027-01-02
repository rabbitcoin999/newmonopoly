// Headless tests for the optional online turn timer: option normalization,
// the safest-default decision on timeout, the host's pause/resume/fire tick
// policy, GameState timer bookkeeping (incl. save/snapshot round-trips) and
// the room-settings storage on createRoom.
// No real database/network access - Supabase calls go through fakes.
import { GameState } from '../src/core/GameState.js';
import { GAME_PHASES, TURN_PHASES } from '../src/utils/Constants.js';
import {
  TURN_TIMER_OPTIONS,
  normalizeTurnTimerSeconds,
  resolveTurnTimerAction,
  evaluateTurnTimerTick,
  countDownTurnTimerSnapshot,
  closeTimerAnsweredDialogs,
  shouldArmTurnTimer,
  TURN_TIMER_MIN_DECISION_SECONDS
} from '../src/core/turnTimer.js';
import { ClientController } from '../src/network/ClientController.js';
import { createRoom } from '../src/network/RoomManager.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

function makeFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key)
  };
}

function newGame(types = ['human', 'remote']) {
  const gs = new GameState();
  gs.initGame([
    { name: 'P1', token: 'car', type: types[0] },
    { name: 'P2', token: 'dog', type: types[1] }
  ]);
  return gs;
}

// === Option normalization ====================================================

{
  check('turn timer options are Off/30/60/90',
    JSON.stringify(TURN_TIMER_OPTIONS) === '[0,30,60,90]');
  check('normalize: 30/60/90 are kept',
    normalizeTurnTimerSeconds(30) === 30 &&
    normalizeTurnTimerSeconds(60) === 60 &&
    normalizeTurnTimerSeconds(90) === 90);
  check('normalize: 0 and "0" mean Off',
    normalizeTurnTimerSeconds(0) === 0 && normalizeTurnTimerSeconds('0') === 0);
  check('normalize: unknown values fall back to Off',
    normalizeTurnTimerSeconds(15) === 0 &&
    normalizeTurnTimerSeconds(-30) === 0 &&
    normalizeTurnTimerSeconds('abc') === 0 &&
    normalizeTurnTimerSeconds(null) === 0 &&
    normalizeTurnTimerSeconds(undefined) === 0);
}

// === Safest default on timeout ==============================================

{
  const gs = newGame();
  check('timeout default: waiting for the roll -> roll',
    resolveTurnTimerAction(gs) === 'roll');

  // Buy prompt: the player landed on an unowned property
  const gsBuy = newGame();
  gsBuy.turnPhase = TURN_PHASES.ACTION;
  gsBuy.getCurrentPlayer().position = 1; // Mediterranean Avenue, unowned
  check('timeout default: unowned property -> decline to buy',
    resolveTurnTimerAction(gsBuy) === 'decline_buy');

  // End of turn
  const gsEnd = newGame();
  gsEnd.turnPhase = TURN_PHASES.POST_ROLL;
  check('timeout default: POST_ROLL -> end the turn',
    resolveTurnTimerAction(gsEnd) === 'end_turn');

  // Owed extra roll (doubles) may not be skipped
  const gsDoubles = newGame();
  gsDoubles.turnPhase = TURN_PHASES.POST_ROLL;
  gsDoubles.lastDiceRoll = { die1: 3, die2: 4, total: 7, isDoubles: true };
  check('timeout default: owed extra roll -> roll (never skip it)',
    resolveTurnTimerAction(gsDoubles) === 'roll');

  // Jail: pay bail only when forced (3rd jail turn) and affordable
  const gsJailEarly = newGame();
  gsJailEarly.getCurrentPlayer().inJail = true;
  gsJailEarly.getCurrentPlayer().jailTurns = 0;
  check('timeout default: jail, not forced -> roll for doubles',
    resolveTurnTimerAction(gsJailEarly) === 'roll');

  const gsJailForced = newGame();
  const jailed = gsJailForced.getCurrentPlayer();
  jailed.inJail = true;
  jailed.jailTurns = 2;
  check('timeout default: forced jail turn (can afford) -> pay bail',
    resolveTurnTimerAction(gsJailForced) === 'pay_jail');

  jailed.money = 10; // cannot afford the $50 bail
  check('timeout default: forced jail turn, cannot afford -> roll anyway',
    resolveTurnTimerAction(gsJailForced) === 'roll');

  // Trade on the table -> reject (expired)
  const gsTrade = newGame();
  gsTrade.pendingTrade = {
    id: 't1', fromPlayer: 0, toPlayer: 1,
    offering: { properties: [], money: 0, jailCards: 0 },
    requesting: { properties: [], money: 0, jailCards: 0 },
    createdAt: 0, status: 'pending'
  };
  check('timeout default: pending trade -> reject it',
    resolveTurnTimerAction(gsTrade) === 'reject_trade');

  // Unpaid debt -> auto-resolve (never deadlock)
  const gsDebt = newGame();
  gsDebt.requestPayment(gsDebt.players[1], 5000, null, 'Test debt');
  check('timeout default: unpaid debt -> resolve automatically',
    resolveTurnTimerAction(gsDebt) === 'resolve_debt');

  // Auctions keep their own countdown - the turn timer must not act
  const gsAuction = newGame();
  gsAuction.turnPhase = TURN_PHASES.AUCTION;
  gsAuction.auction.isActive = true;
  check('timeout default: auction running -> leave it alone',
    resolveTurnTimerAction(gsAuction) === null);

  // Mid-animation phases must never be forced
  for (const phase of [TURN_PHASES.ROLLING, TURN_PHASES.MOVING, TURN_PHASES.LANDED]) {
    const gsPhase = newGame();
    gsPhase.turnPhase = phase;
    check(`timeout default: ${phase} phase -> nothing to force`,
      resolveTurnTimerAction(gsPhase) === null);
  }

  // Game over
  const gsOver = newGame();
  gsOver.phase = GAME_PHASES.GAME_OVER;
  check('timeout default: game over -> nothing to force',
    resolveTurnTimerAction(gsOver) === null);
}

// === Host tick policy (pause during animations/auctions) ====================

{
  const gs = newGame();
  gs.turnTimerSeconds = 30;
  const T0 = 100000;
  gs.startTurnTimer(T0); // deadline = T0 + 30000

  check('tick: running, nothing blocking -> none',
    evaluateTurnTimerTick(gs, { now: T0 + 1000, animating: false, auctionActive: false }) === 'none');
  check('tick: animation starts -> pause',
    evaluateTurnTimerTick(gs, { now: T0 + 2000, animating: true, auctionActive: false }) === 'pause');
  gs.pauseTurnTimer(T0 + 2000);
  check('tick: animation still running (already paused) -> none',
    evaluateTurnTimerTick(gs, { now: T0 + 3000, animating: true, auctionActive: false }) === 'none');
  check('tick: auction also keeps it paused',
    evaluateTurnTimerTick(gs, { now: T0 + 3000, animating: false, auctionActive: true }) === 'none');
  check('tick: animation finished -> resume',
    evaluateTurnTimerTick(gs, { now: T0 + 5000, animating: false, auctionActive: false }) === 'resume');
  gs.resumeTurnTimer(T0 + 5000);
  // 28s remained at the pause (30s config, paused 2s in); resuming at +5000
  // puts the deadline at +33000
  check('tick: pause preserved the remaining time',
    gs.turnTimerDeadline === T0 + 5000 + 28000);
  check('tick: time ran out -> fire',
    evaluateTurnTimerTick(gs, { now: T0 + 40000, animating: false, auctionActive: false }) === 'fire');
  check('tick: timer disabled -> none',
    evaluateTurnTimerTick({ ...gs, turnTimerSeconds: 0 }, { now: T0 + 40000, animating: false, auctionActive: false }) === 'none');
  const over = newGame();
  over.turnTimerSeconds = 30;
  over.startTurnTimer(T0);
  over.phase = GAME_PHASES.GAME_OVER;
  check('tick: game over -> none',
    evaluateTurnTimerTick(over, { now: T0 + 40000, animating: false, auctionActive: false }) === 'none');
}

// === GameState timer bookkeeping + snapshot round-trip ======================

{
  const gs = newGame();
  gs.setTurnTimerConfig(60);
  check('config: normalized setter', gs.turnTimerSeconds === 60);

  gs.startTurnTimer(1000);
  check('snapshot: running with whole seconds left (ceil)',
    gs.getTurnTimerSnapshot(1000).running === true &&
    gs.getTurnTimerSnapshot(1000).secondsLeft === 60 &&
    gs.getTurnTimerSnapshot(11001).secondsLeft === 50);

  gs.pauseTurnTimer(12000); // 49s left
  const paused = gs.getTurnTimerSnapshot(900000); // "now" is irrelevant when paused
  check('snapshot: paused freezes the remaining time',
    paused.running === false && paused.secondsLeft === 49);

  gs.resumeTurnTimer(13000);
  check('snapshot: resume puts the remainder back on the clock',
    gs.turnTimerDeadline === 13000 + 49000);

  check('expiry: only after the deadline', gs.isTurnTimerExpired(61000) === false &&
    gs.isTurnTimerExpired(62001) === true);

  gs.stopTurnTimer();
  check('snapshot: stopped timer has no seconds left',
    gs.getTurnTimerSnapshot().running === false &&
    gs.getTurnTimerSnapshot().secondsLeft === null);

  // Serialization: config and display snapshot survive a snapshot/save
  gs.startTurnTimer(Date.now());
  const json = gs.toJSON();
  check('toJSON: carries the timer snapshot (no wall-clock deadline)',
    json.turnTimer?.seconds === 60 && json.turnTimer?.running === true &&
    json.turnTimer?.secondsLeft > 0 && json.turnTimer?.deadline === undefined);

  const restored = new GameState();
  restored.fromJSON(JSON.parse(JSON.stringify(json)));
  check('fromJSON: config and display snapshot restored, deadline stays host-local',
    restored.turnTimerSeconds === 60 &&
    restored.turnTimerSnapshot.running === true &&
    restored.turnTimerDeadline === null);

  // Old saves without a turnTimer field are simply Off
  const legacy = new GameState();
  legacy.fromJSON(JSON.parse(JSON.stringify({ ...json, turnTimer: undefined })));
  check('fromJSON: legacy saves default the timer to Off',
    legacy.turnTimerSeconds === 0 && legacy.turnTimerSnapshot.seconds === 0);

  // A fresh match always starts with the timer off
  const fresh = newGame();
  check('initGame: resets the timer to Off',
    fresh.turnTimerSeconds === 0 &&
    fresh.turnTimerDeadline === null &&
    fresh.turnTimerRemaining === null);
}

// === Room settings storage (createRoom) =====================================

function makeCreateRoomClient() {
  return {
    from(table) {
      const query = {
        op: 'select', mode: null, payload: null, table,
        select() { return query; },
        eq() { return query; },
        insert(rows) {
          query.op = 'insert';
          query.payload = Array.isArray(rows) ? rows.map(r => ({ ...r })) : [{ ...rows }];
          return query;
        },
        maybeSingle() { query.mode = 'maybeSingle'; return query; },
        single() { query.mode = 'single'; return query; },
        then(resolve) {
          if (query.op === 'select') {
            // Room-code uniqueness check: no collision
            return resolve({ data: null, error: null });
          }
          if (query.op === 'insert') {
            const row = { id: `${table}-1`, ...query.payload[0] };
            return resolve(query.mode === 'single'
              ? { data: row, error: null }
              : { data: [row], error: null });
          }
          return resolve({ data: null, error: null });
        }
      };
      return query;
    }
  };
}

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({
    monopoly_player_id: 'p-host',
    monopoly_player_name: 'Host',
    monopoly_preferred_token: 'car'
  });
  try {
    const { room } = await createRoom(
      { playerName: 'Host', token: 'car', maxPlayers: 4, turnTimerSeconds: 45 },
      { client: makeCreateRoomClient() }
    );
    check('createRoom: an unsupported value is stored as Off',
      room.settings?.turnTimerSeconds === 0 &&
      room.settings?.fastMode === false);

    const ok = await createRoom(
      { playerName: 'Host', token: 'car', maxPlayers: 4, turnTimerSeconds: '30' },
      { client: makeCreateRoomClient() }
    );
    check('createRoom: a valid selection is stored in the room settings',
      ok.room.settings?.turnTimerSeconds === 30);

    const off = await createRoom(
      { playerName: 'Host', token: 'car', maxPlayers: 4 },
      { client: makeCreateRoomClient() }
    );
    check('createRoom: omitted option defaults to Off',
      off.room.settings?.turnTimerSeconds === 0);
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

// === Fix 1: clients count the snapshot down locally =========================

{
  const snapshot = { seconds: 30, running: true, secondsLeft: 30 };
  check('client countdown: starts at the received value',
    countDownTurnTimerSnapshot(snapshot, 1000, 1000).secondsLeft === 30);
  check('client countdown: ticks locally with elapsed monotonic time',
    countDownTurnTimerSnapshot(snapshot, 1000, 1000 + 5300).secondsLeft === 25);
  check('client countdown: never goes negative',
    countDownTurnTimerSnapshot(snapshot, 1000, 1000 + 600000).secondsLeft === 0);
  check('client countdown: paused snapshot stays frozen',
    countDownTurnTimerSnapshot({ seconds: 30, running: false, secondsLeft: 12 }, 1000, 9000)
      .running === false &&
    countDownTurnTimerSnapshot({ seconds: 30, running: false, secondsLeft: 12 }, 1000, 9000)
      .secondsLeft === 12);
  check('client countdown: timer off or no seconds left -> hidden',
    countDownTurnTimerSnapshot({ seconds: 0, running: false, secondsLeft: null }, 0, 5000)
      .secondsLeft === null &&
    countDownTurnTimerSnapshot(null, 0, 5000).secondsLeft === null);
  check('client countdown: ceil keeps the current second visible',
    countDownTurnTimerSnapshot({ seconds: 30, running: true, secondsLeft: 30 }, 1000, 1000 + 1)
      .secondsLeft === 30);
  // Resync: a fresh snapshot restarts the base
  check('client countdown: a new snapshot resyncs the countdown',
    countDownTurnTimerSnapshot({ seconds: 30, running: true, secondsLeft: 28 }, 5000, 5000)
      .secondsLeft === 28);
}

// === Fix 2: dialogs a timer default answered are closed =====================

{
  const jail = { isActive: true, hide() { this.isActive = false; jail.hidden++; } };
  jail.hidden = 0;
  const propertyPopup = { hide() { propertyPopup.hidden++; } };
  propertyPopup.hidden = 0;
  const debtModal = { isActive: true, hide() { this.isActive = false; debtModal.hidden++; } };
  debtModal.hidden = 0;
  const ui = { jailModal: jail, propertyPopup, debtModal };

  check('dialog close: a forced bail closes the jail modal',
    closeTimerAnsweredDialogs(ui, 'pay_jail', { awaitingDebt: false }).includes('jail') &&
    jail.hidden === 1);

  jail.isActive = true;
  check('dialog close: rolling for doubles also closes the jail modal',
    closeTimerAnsweredDialogs(ui, 'roll', { awaitingDebt: false }).includes('jail') &&
    jail.hidden === 2);

  jail.isActive = false;
  check('dialog close: an inactive jail modal is left alone',
    closeTimerAnsweredDialogs(ui, 'roll', { awaitingDebt: false }).length === 0);

  check('dialog close: declining to buy closes the property popup',
    closeTimerAnsweredDialogs(ui, 'decline_buy', { awaitingDebt: false }).includes('property') &&
    propertyPopup.hidden === 1);

  check('dialog close: a queued debt keeps the debt modal open',
    closeTimerAnsweredDialogs(ui, 'resolve_debt', { awaitingDebt: true }).length === 0 &&
    debtModal.hidden === 0);
  check('dialog close: a fully resolved debt closes the debt modal',
    closeTimerAnsweredDialogs(ui, 'resolve_debt', { awaitingDebt: false }).includes('debt') &&
    debtModal.hidden === 1);

  check('dialog close: no ui -> nothing to do',
    closeTimerAnsweredDialogs(null, 'pay_jail', {}).length === 0);
}

// Fix 2 on the client screen: prompts are rebuilt from every snapshot, so
// once the host's timer answered (e.g. paid the bail), the client's jail
// dialog must close on the next _syncPendingPrompts pass.
{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({
    monopoly_player_id: 'p-me',
    monopoly_player_name: 'Guest',
    monopoly_preferred_token: 'dog'
  });
  try {
    const gs = newGame(['remote', 'remote']);
    gs.getCurrentPlayer().inJail = true; // PRE_ROLL is the default phase
    const jailShows = [];
    let jailHides = 0;
    const gc = {
      gameState: gs,
      jailModal: { show: p => jailShows.push(p), hide: () => { jailHides++; } },
      propertyPopup: { popup: { classList: { contains: () => true } } },
      debtModal: { isActive: false, hide() {} },
      auctionModal: {},
      syncTradeModalFromState() {}
    };
    const cc = new ClientController('room-1', {});
    cc.gameState = gs;
    cc.gameController = gc;
    cc.localPlayerIndex = 0;
    cc.lastEventId = null;

    cc._syncPendingPrompts();
    check('dialog close (client): jailed local player gets the jail dialog',
      jailShows.length === 1);

    // The host's timer answered (paid bail): the snapshot no longer says inJail
    gs.getCurrentPlayer().inJail = false;
    cc._syncPendingPrompts();
    check('dialog close (client): timer-answered jail dialog closes on the snapshot',
      jailHides >= 1);
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

// === Fix 3: a human debtor is timed during an AI player's turn ==============

{
  const gsHuman = newGame();
  gsHuman.setTurnTimerConfig(30);
  check('arm decision: human on turn is timed', shouldArmTurnTimer(gsHuman) === true);

  const gsAI = newGame(['ai_medium', 'remote']);
  gsAI.setTurnTimerConfig(30);
  check('arm decision: an AI turn alone is not timed',
    shouldArmTurnTimer(gsAI) === false);

  // The AI's card made the human owe money: they block the game and are timed
  const gsAIDebt = newGame(['ai_medium', 'remote']);
  gsAIDebt.setTurnTimerConfig(30);
  gsAIDebt.requestPayment(gsAIDebt.players[1], 5000, null, 'Card debt');
  check('arm decision: a human debtor is timed during an AI turn',
    shouldArmTurnTimer(gsAIDebt) === true);
  check('arm decision: AI turn + human debtor -> the debt is what gets resolved',
    resolveTurnTimerAction(gsAIDebt) === 'resolve_debt');

  check('arm decision: game over is never timed', (() => {
    const gs = newGame(['ai_medium', 'remote']);
    gs.setTurnTimerConfig(30);
    gs.phase = GAME_PHASES.GAME_OVER;
    return shouldArmTurnTimer(gs) === false;
  })());
  check('arm decision: timer off is never timed', (() => {
    const gs = newGame();
    gs.turnTimerSeconds = 0;
    return shouldArmTurnTimer(gs) === false;
  })());
  check('arm decision: bankrupt current player + human debtor is still timed', (() => {
    const gs = newGame();
    gs.setTurnTimerConfig(30);
    gs.players[0].isBankrupt = true;
    gs.requestPayment(gs.players[1], 5000, null, 'Card debt');
    return shouldArmTurnTimer(gs) === true;
  })());
}

// === Fix 4: a new decision always keeps at least 15 seconds =================

{
  check('decision minimum: constant is 15s', TURN_TIMER_MIN_DECISION_SECONDS === 15);

  const gs = newGame();
  gs.setTurnTimerConfig(30);
  const T0 = 500000;

  gs.startTurnTimer(T0);
  check('decision minimum: late in the turn the countdown is topped up',
    gs.ensureTurnTimerMinimum(15, T0 + 27000) === true &&
    gs.turnTimerDeadline === T0 + 27000 + 15000);

  gs.startTurnTimer(T0);
  check('decision minimum: plenty of time left means no change',
    gs.ensureTurnTimerMinimum(15, T0 + 5000) === false &&
    gs.turnTimerDeadline === T0 + 30000);

  gs.pauseTurnTimer(T0 + 6000);
  check('decision minimum: a paused countdown is not touched',
    gs.ensureTurnTimerMinimum(15, T0 + 6000) === false &&
    gs.turnTimerDeadline === null && gs.turnTimerRemaining > 0);

  gs.stopTurnTimer();
  check('decision minimum: timer off is not touched',
    gs.ensureTurnTimerMinimum(15, T0) === false);
}

console.log(failures === 0 ? '\nAll turn-timer tests passed.' : `\n${failures} turn-timer test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
