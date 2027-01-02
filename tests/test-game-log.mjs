// Headless tests for the collapsible game log: entry formatting for every
// required category, newest-first ordering with the 100-entry cap, the
// phone-default collapsed state, and snapshot round-trips (all players in an
// online game see the same log).
import { GameState } from '../src/core/GameState.js';
import {
  GAME_LOG_MAX_ENTRIES,
  PHONE_MAX_WIDTH,
  formatGameLogEntry,
  buildGameLogEntries,
  isNarrowViewport,
  gameLogDefaultOpen
} from '../src/core/gameLog.js';
import { GameLog } from '../src/ui/GameLog.js';
import { GAME_PHASES, TURN_PHASES } from '../src/utils/Constants.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

function newGame(types = ['human', 'remote']) {
  const gs = new GameState();
  gs.initGame([
    { name: 'Alice', token: 'car', type: types[0] },
    { name: 'Bob', token: 'dog', type: types[1] }
  ]);
  return gs;
}

const lastRecord = (gs) => gs.recentEvents[gs.recentEvents.length - 1];

// === Entry formatting (every required category) =============================

{
  const gs = newGame();

  const roll = gs.rollDice === undefined ? null : null; // no-op guard

  // Dice roll
  gs.recordSnapshotEvent('dice:rolled', { playerId: 0, die1: 3, die2: 4 });
  let entry = formatGameLogEntry(gs, lastRecord(gs));
  check('log: dice rolls show the player and the total',
    entry?.text === '🎲 Alice rolled 3 + 4 = 7');

  // Purchase
  gs.recordSnapshotEvent('property:bought', { player: 1, position: 1, price: 60 });
  entry = formatGameLogEntry(gs, lastRecord(gs));
  check('log: purchases show the player, space and price',
    entry?.text === '🏠 Bob bought Mediterranean Avenue for $60');

  // Auction win
  gs.recordSnapshotEvent('property:bought', { player: 0, position: 39, price: 300, viaAuction: true });
  entry = formatGameLogEntry(gs, lastRecord(gs));
  check('log: auction wins are marked as such',
    entry?.text === '🔨 Alice won Boardwalk at auction for $300');

  // Rent
  gs.recordSnapshotEvent('rent:paid', { payer: 0, owner: 1, amount: 26, spaceName: 'St. Charles Place' });
  entry = formatGameLogEntry(gs, lastRecord(gs));
  check('log: rent shows payer, owner, amount and space',
    entry?.text === '💸 Alice paid $26 rent to Bob for St. Charles Place');

  // Tax
  gs.recordSnapshotEvent('tax:paid', { player: 0, amount: 200, spaceName: 'Income Tax' });
  entry = formatGameLogEntry(gs, lastRecord(gs));
  check('log: taxes show the player, amount and space',
    entry?.text === '🧾 Alice paid $200 in taxes (Income Tax)');

  // Card
  gs.recordSnapshotEvent('card:drawn', { playerId: 1, card: { text: 'Advance to GO' }, type: 'chance' });
  entry = formatGameLogEntry(gs, lastRecord(gs));
  check('log: cards show the deck and the card text',
    entry?.text === '🃏 Bob drew Chance: Advance to GO');

  // Jail: sent / stays / leaves (all four ways)
  gs.recordSnapshotEvent('player:sentToJail', { player: 0 });
  check('log: sent to jail', formatGameLogEntry(gs, lastRecord(gs))?.text === '🚔 Alice was sent to Jail');
  gs.recordSnapshotEvent('player:stayInJail', { player: 0, turnsRemaining: 2 });
  check('log: staying in jail shows the turns left',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '🔒 Alice stays in Jail (2 turns left)');
  gs.recordSnapshotEvent('player:leftJail', { player: 0, method: 'paid' });
  check('log: leaving jail by paying bail',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '🔓 Alice paid $50 bail and left Jail');
  gs.recordSnapshotEvent('player:leftJail', { player: 0, method: 'doubles' });
  check('log: leaving jail by rolling doubles',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '🔓 Alice rolled doubles and left Jail');
  gs.recordSnapshotEvent('player:leftJail', { player: 0, method: 'card' });
  check('log: leaving jail with a card',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '🔓 Alice used a Get Out of Jail card and left Jail');
  gs.recordSnapshotEvent('player:leftJail', { player: 0, method: 'forced' });
  check('log: being forced out of jail',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '🔓 Alice was forced out and left Jail');
  gs.recordSnapshotEvent('player:threeDoubles', { player: 1 });
  check('log: three doubles goes to jail',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '🎲 Bob rolled three doubles and goes to Jail');

  // Building
  gs.recordSnapshotEvent('house:built', { player: 1, position: 39, houses: 1, isHotel: false });
  check('log: building a house',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '🏠 Bob built a house on Boardwalk');
  gs.recordSnapshotEvent('house:built', { player: 1, position: 39, houses: 5, isHotel: true });
  check('log: building a hotel',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '🏨 Bob built a hotel on Boardwalk');
  gs.recordSnapshotEvent('house:sold', { player: 1, position: 39, levels: 1 });
  check('log: selling a building',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '🏚️ Bob sold a building from Boardwalk');

  // Mortgages
  gs.recordSnapshotEvent('property:mortgaged', { player: 0, position: 1 });
  check('log: mortgaging', formatGameLogEntry(gs, lastRecord(gs))?.text === '🔒 Alice mortgaged Mediterranean Avenue');
  gs.recordSnapshotEvent('property:unmortgaged', { player: 0, position: 1 });
  check('log: unmortgaging', formatGameLogEntry(gs, lastRecord(gs))?.text === '🔑 Alice unmortgaged Mediterranean Avenue');

  // Trades
  gs.recordSnapshotEvent('trade:proposed', { id: 't', from: 0, to: 1 });
  check('log: trade proposed', formatGameLogEntry(gs, lastRecord(gs))?.text === '🤝 Alice proposed a trade to Bob');
  gs.recordSnapshotEvent('trade:resolved', { id: 't', from: 0, to: 1, result: 'accepted' });
  check('log: trade accepted', formatGameLogEntry(gs, lastRecord(gs))?.text === "🤝 Bob accepted Alice's trade");
  gs.recordSnapshotEvent('trade:resolved', { id: 't', from: 0, to: 1, result: 'rejected' });
  check('log: trade rejected', formatGameLogEntry(gs, lastRecord(gs))?.text === "🤝 Bob rejected Alice's trade");
  gs.recordSnapshotEvent('trade:resolved', { id: 't', from: 0, to: 1, result: 'expired' });
  check('log: trade expired', formatGameLogEntry(gs, lastRecord(gs))?.text === "⏰ Alice's trade to Bob expired");

  // Bankruptcy
  gs.recordSnapshotEvent('player:bankrupt', { player: 1, creditor: 0 });
  check('log: bankruptcy with a creditor',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '💀 Bob is bankrupt - the estate goes to Alice');
  gs.recordSnapshotEvent('player:bankrupt', { player: 1, creditor: null });
  check('log: bankruptcy to the bank',
    formatGameLogEntry(gs, lastRecord(gs))?.text === '💀 Bob is bankrupt - assets return to the bank');

  // Noise and broken records are not shown
  check('log: unlisted events are skipped',
    formatGameLogEntry(gs, { id: 999, event: 'player:moved', data: { playerId: 0 } }) === null);
  check('log: events referencing missing players are skipped',
    formatGameLogEntry(gs, { id: 1000, event: 'player:sentToJail', data: { player: 42 } }) === null);
  check('log: broken records are skipped',
    formatGameLogEntry(gs, null) === null && formatGameLogEntry(gs, { id: 1001 }) === null);
}

// === Ordering, cap and live game integration ================================

{
  // The live game records real entries: a full turn produces dice + landing logs
  const gs = newGame(['human', 'remote']);
  gs.rollDice();
  const entries = buildGameLogEntries(gs);
  check('log: a live turn produces entries with the roll first',
    entries.length >= 1 && /rolled \d+ \+ \d+ = \d+/.test(entries[entries.length - 1].text));

  // Newest first
  const gsOrder = newGame();
  gsOrder.recordSnapshotEvent('tax:paid', { player: 0, amount: 100, spaceName: 'Luxury Tax' });
  gsOrder.recordSnapshotEvent('player:sentToJail', { player: 0 });
  const ordered = buildGameLogEntries(gsOrder);
  check('log: newest entry comes first',
    ordered[0].text.includes('sent to Jail') && ordered[1].text.includes('Luxury Tax'));

  // Cap at 100, keeping the NEWEST entries
  const gsCap = newGame();
  for (let i = 0; i < 150; i++) {
    gsCap.recordSnapshotEvent('tax:paid', { player: 0, amount: i, spaceName: `T${i}` });
  }
  check('log: the event log keeps the last 100 entries',
    gsCap.recentEvents.length === GAME_LOG_MAX_ENTRIES &&
    gsCap.recentEvents[0].data.spaceName === 'T50');
  const capped = buildGameLogEntries(gsCap);
  check('log: the display log is capped at 100, newest first',
    capped.length === 100 && capped[0].text.includes('T149') &&
    capped[99].text.includes('T50'));

  check('log: cap constant is 100', GAME_LOG_MAX_ENTRIES === 100);
}

// === All players see the same log (snapshot round-trip) =====================

{
  const host = newGame();
  host.recordSnapshotEvent('dice:rolled', { playerId: 0, die1: 2, die2: 2 });
  host.recordSnapshotEvent('property:bought', { player: 0, position: 1, price: 60 });
  host.recordSnapshotEvent('rent:paid', { payer: 1, owner: 0, amount: 10, spaceName: 'Mediterranean Avenue' });
  host.recordSnapshotEvent('trade:proposed', { id: 't1', from: 1, to: 0 });

  const client = new GameState();
  client.fromJSON(JSON.parse(JSON.stringify(host.toJSON())));

  const hostLog = buildGameLogEntries(host);
  const clientLog = buildGameLogEntries(client);
  check('log: a client rebuilding from a snapshot sees the identical log',
    clientLog.length === hostLog.length &&
    clientLog.every((entry, i) => entry.text === hostLog[i].text));
  check('log: the shared log ends with the newest event',
    hostLog[0].text.includes('proposed a trade'));
}

// === Phone default state ====================================================

{
  check('log: 360px phones are narrow', isNarrowViewport(360) === true);
  check('log: exactly 600px still counts as a phone', isNarrowViewport(PHONE_MAX_WIDTH) === true);
  check('log: desktop is not narrow', isNarrowViewport(601) === false && isNarrowViewport(1280) === false);
  check('log: the log starts closed on phones and open on desktop',
    gameLogDefaultOpen(360) === false && gameLogDefaultOpen(1280) === true);
}

// === Draggable window =======================================================

function makeFakeElement(id, initialClasses = []) {
  const classes = new Set(initialClasses);
  const el = {
    id,
    textContent: '',
    innerHTML: '',
    className: '',
    disabled: false,
    parentNode: null,
    children: [],
    style: {},
    offsetWidth: 300,
    offsetHeight: 200,
    rect: { left: 12, top: 400, width: 300, height: 200 },
    classList: {
      add: (...cls) => cls.forEach(c => classes.add(c)),
      remove: (...cls) => cls.forEach(c => classes.delete(c)),
      toggle: (cls, force) => {
        const want = force === undefined ? !classes.has(cls) : !!force;
        if (want) classes.add(cls); else classes.delete(cls);
        return want;
      },
      contains: cls => classes.has(cls)
    },
    handlers: {},
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return this.attrs[name] ?? null; },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    removeEventListener() {},
    querySelectorAll() { return []; },
    querySelector(selector) {
      const wanted = String(selector).replace('.', '');
      return this.children.find(child =>
        String(child.className).split(' ').includes(wanted) ||
        (child.classes ? child.classes.has(wanted) : false)) || null;
    },
    contains() { return false; },
    closest(selector) {
      let node = this;
      while (node) {
        if (String(node.id) === String(selector).replace('#', '')) return node;
        node = node.parentNode;
      }
      return null;
    },
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
    getBoundingClientRect() { return { ...this.rect }; },
    classes
  };
  return el;
}

function createGameLogUi({ innerWidth = 1280, screenRect = { left: 0, top: 0, width: 1280, height: 720 } } = {}) {
  const panel = makeFakeElement('game-log-panel', ['game-log-panel', 'hidden']);
  const header = makeFakeElement('header', ['game-log-header']);
  const closeBtn = makeFakeElement('game-log-close', ['game-log-close']);
  header.appendChild(makeFakeElement('title', ['game-log-title']));
  header.appendChild(closeBtn);
  panel.appendChild(header);
  panel.appendChild(makeFakeElement('game-log-list', ['game-log-list']));
  const toggleButton = makeFakeElement('game-log-btn', ['save-game-btn']);

  const parentRect = { ...screenRect };
  panel.offsetParent = {
    getBoundingClientRect: () => ({ ...parentRect })
  };

  const windowHandlers = {};
  const fakeWindow = {
    innerWidth,
    addEventListener: (type, fn) => { windowHandlers[type] = fn; },
    removeEventListener: (type) => { delete windowHandlers[type]; }
  };

  const previousWindow = globalThis.window;
  const previousDoc = globalThis.document;
  globalThis.window = fakeWindow;
  globalThis.document = {
    getElementById: id => (id === 'game-log-btn' ? toggleButton : panel),
    createElement: () => makeFakeElement('div'),
    addEventListener() {},
    body: { appendChild() {} }
  };

  const log = new GameLog(() => null);
  return {
    log, panel, header, closeBtn, toggleButton, windowHandlers, parentRect,
    cleanup() {
      globalThis.window = previousWindow;
      globalThis.document = previousDoc;
    }
  };
}

{
  const { log, panel, header, closeBtn, windowHandlers, cleanup } = createGameLogUi();
  try {
    check('drag: the log starts open on desktop and anchored by CSS',
      log.isOpen === true && !panel.classes.has('hidden') &&
      panel.style.left === undefined && panel.style.top === undefined);

    // Grab the header (title area, not the close button)
    header.handlers.pointerdown({
      button: 0,
      clientX: 20,
      clientY: 450,
      target: header.children[0],
      preventDefault() {}
    });
    check('drag: grabbing switches to explicit top/left and freezes the size',
      panel.style.width === '300px' && panel.style.right === 'auto' &&
      panel.style.bottom === 'auto' && panel.style.left === '12px' &&
      panel.style.top === '400px');

    // Move far right and above the top edge: clamped inside the screen
    windowHandlers.pointermove({ clientX: 5000, clientY: -500 });
    check('drag: the window is clamped to the game screen',
      panel.style.left === '980px' && panel.style.top === '0px');

    // Release: the move/up listeners are removed (a late event can never
    // move the window again)
    windowHandlers.pointerup({});
    check('drag: releasing the header removes the drag listeners',
      windowHandlers.pointermove === undefined &&
      windowHandlers.pointerup === undefined &&
      windowHandlers.pointercancel === undefined &&
      panel.style.left === '980px' && panel.style.top === '0px');

    // Resize re-clamps a dragged window back on screen (the dragged position
    // was left 980 / top 0; a 800px-wide screen clamps left to 500)
    panel.offsetParent = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) };
    windowHandlers.resize();
    check('drag: a resize re-clamps the dragged window',
      panel.style.left === '500px' && panel.style.top === '0px');
    check('drag: position survives close/reopen',
      (log.setOpen(false), log.setOpen(true), panel.style.left === '500px' && panel.style.top === '0px'));

    // The close button is not a handle
    const fresh = createGameLogUi();
    try {
      fresh.header.handlers.pointerdown({
        button: 0,
        clientX: 20,
        clientY: 450,
        target: fresh.closeBtn,
        preventDefault() {}
      });
      check('drag: the close button does not start a drag',
        fresh.panel.style.width === undefined && fresh.panel.style.left === undefined);
    } finally {
      fresh.cleanup();
    }

    // Phones: still closed by default (dragging changes nothing about that)
    const phone = createGameLogUi({ innerWidth: 360 });
    try {
      check('drag: phones still start with the log closed',
        phone.log.isOpen === false && phone.panel.classes.has('hidden'));
    } finally {
      phone.cleanup();
    }
  } finally {
    cleanup();
  }
}

console.log(failures === 0 ? '\nAll game-log tests passed.' : `\n${failures} game-log test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
