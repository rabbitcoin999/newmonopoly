// Headless tests for quick reactions in online games: the fixed emoji set
// (no free text), the 3s-per-player send cooldown, the broadcast-only
// transport (no database writes) and the 3s name-bubble display on the HUD.
import {
  REACTION_EMOJIS,
  REACTION_COOLDOWN_MS,
  REACTION_DISPLAY_MS,
  isValidReaction,
  canSendReaction,
  nextReactionAllowedInMs
} from '../src/utils/Reactions.js';
import { RealtimeSync } from '../src/network/RealtimeSync.js';
import { HUD } from '../src/ui/HUD.js';
import eventBus from '../src/utils/EventBus.js';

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

function makeFakeElement(id, initialClasses = []) {
  const classes = new Set(initialClasses);
  return {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    title: '',
    className: '',
    parentNode: null,
    children: [],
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
    addEventListener(type, fn) { this.handlers[type] = fn; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    contains() { return false; },
    appendChild(child) { this.children.push(child); return child; },
    remove() {},
    classes
  };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// === Fixed emoji set (no free text) =========================================

{
  check('reactions: exactly the six required emojis',
    REACTION_EMOJIS.length === 6 &&
    REACTION_EMOJIS.join('') === '😂😭🤝😎😡🎉');
  check('reactions: all six are valid',
    REACTION_EMOJIS.every(e => isValidReaction(e)));
  check('reactions: free text is rejected',
    isValidReaction('hello') === false && isValidReaction('GG 😂') === false);
  check('reactions: emojis outside the set are rejected',
    isValidReaction('👍') === false && isValidReaction('😀') === false);
  check('reactions: non-strings are rejected',
    isValidReaction(null) === false && isValidReaction(undefined) === false &&
    isValidReaction(123) === false);
}

// === One reaction per player every 3 seconds ================================

{
  check('cooldown: the first reaction is always allowed',
    canSendReaction(1000, null) === true && nextReactionAllowedInMs(1000, null) === 0);
  check('cooldown: a reaction just sent blocks the next one',
    canSendReaction(1500, 1000) === false &&
    nextReactionAllowedInMs(1500, 1000) === REACTION_COOLDOWN_MS - 500);
  check('cooldown: still blocked 1ms before the window ends',
    canSendReaction(1000 + REACTION_COOLDOWN_MS - 1, 1000) === false &&
    nextReactionAllowedInMs(1000 + REACTION_COOLDOWN_MS - 1, 1000) === 1);
  check('cooldown: allowed again exactly 3s later',
    canSendReaction(1000 + REACTION_COOLDOWN_MS, 1000) === true &&
    nextReactionAllowedInMs(1000 + REACTION_COOLDOWN_MS, 1000) === 0);
  check('cooldown: never goes negative',
    nextReactionAllowedInMs(100000, 1000) === 0);
}

// === Broadcast-only transport (no database writes) ==========================

function makeFakeChannel() {
  const handlers = {};
  const sent = [];
  return {
    handlers,
    sent,
    on(type, filter, cb) { handlers[`${type}:${filter?.event}`] = cb; },
    subscribe(cb) {
      queueMicrotask(() => cb('SUBSCRIBED'));
      return { catch() {} };
    },
    track: async () => {},
    send(payload) { sent.push(payload); },
    presenceState() { return {}; }
  };
}

{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p-me' });
  try {
    const channel = makeFakeChannel();
    const rs = new RealtimeSync('room-uuid', 'ABC123', { client: { channel: () => channel, removeChannel: async () => {} } });
    await rs.connect(false);

    check('reactions: the channel listens for reaction broadcasts',
      typeof channel.handlers['broadcast:reaction'] === 'function');

    const received = [];
    const unsub = eventBus.on('multiplayer:reaction', (payload) => received.push(payload));
    channel.handlers['broadcast:reaction']({ payload: { playerId: 'p1', emoji: '😂' } });
    check('reactions: an incoming broadcast is re-emitted to the app',
      received.length === 1 && received[0].emoji === '😂' && received[0].playerId === 'p1');
    unsub();

    // Sending: only fixed emojis go over the wire, with the sender's id
    check('reactions: a valid emoji is broadcast with the sender id',
      rs.sendReaction('🎉') === true &&
      channel.sent.length === 1 &&
      channel.sent[0].event === 'reaction' &&
      channel.sent[0].payload.playerId === 'p-me' &&
      channel.sent[0].payload.emoji === '🎉');

    check('reactions: free text never goes over the wire',
      rs.sendReaction('let me win please') === false && channel.sent.length === 1);
    check('reactions: emojis outside the set never go over the wire',
      rs.sendReaction('👍') === false && channel.sent.length === 1);
    check('reactions: non-strings never go over the wire',
      rs.sendReaction(null) === false && channel.sent.length === 1);

    rs.channel = null;
    check('reactions: no channel -> not sent, no crash', rs.sendReaction('😂') === false);
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

// === HUD: 3-second bubble next to the player's name =========================

function createHud() {
  const ids = [
    'current-player-info', 'turn-info', 'turn-timer', 'all-players', 'dice-display',
    'action-panel', 'action-title', 'action-buttons', 'message-display', 'message-text',
    'reaction-btn', 'reaction-popover'
  ];
  const elements = new Map();
  ids.forEach(id => elements.set(id, makeFakeElement(id, id === 'reaction-btn' ? ['save-game-btn', 'hidden'] : [])));

  const previousDoc = globalThis.document;
  globalThis.document = {
    getElementById: id => elements.get(id) || null,
    createElement: () => makeFakeElement('div'),
    addEventListener() {}
  };

  const hud = new HUD();
  hud.players = [
    { id: 0, name: 'Alice', token: 'car', money: 1500, isBankrupt: false },
    { id: 1, name: 'Bob', token: 'dog', money: 1500, isBankrupt: false }
  ];
  return { hud, els: elements, cleanup() { globalThis.document = previousDoc; } };
}

{
  const { hud, els, cleanup } = createHud();
  try {
    // Reactions are an online-only feature: the button starts hidden
    check('reactions: picker button is hidden outside multiplayer',
      els.get('reaction-btn').classes.has('hidden'));
    hud.setMultiplayerMode(true, hud.players);
    check('reactions: picker button appears in an online game',
      !els.get('reaction-btn').classes.has('hidden'));
    hud.setMultiplayerMode(false, hud.players);
    check('reactions: picker button hides again for local games',
      els.get('reaction-btn').classes.has('hidden'));

    hud.setMultiplayerMode(true, hud.players);
    hud.renderAllPlayers();
    check('reactions: no bubble without a reaction',
      !els.get('all-players').innerHTML.includes('player-reaction'));

    hud.showReaction(1, '😂');
    const html = els.get('all-players').innerHTML;
    check('reactions: the emoji is overlaid on the token in that player row',
      html.includes('player-reaction') && html.includes('😂'));
    check('reactions: the bubble sits inside the token anchor, taking no layout slot',
      html.includes('player-token-anchor') &&
      html.indexOf('player-token-anchor') < html.indexOf('player-reaction') &&
      (html.match(/😂/g) || []).length === 1);
    check('reactions: rows without a reaction keep the plain token',
      html.includes('player-token-anchor') && !els.get('all-players').innerHTML.split('player-row')[1]?.includes('😂'));

    check('reactions: free text is never displayed',
      (hud.showReaction(0, 'throw the game'), !els.get('all-players').innerHTML.includes('throw the game')));

    // Drop the earlier bubble (and its pending 3s timer) before timing tests
    hud.reactions.forEach(entry => clearTimeout(entry.timer));
    hud.reactions.clear();

    // The bubble disappears after the display window (shortened for the test)
    hud.reactionDisplayMs = 20;
    hud.showReaction(0, '😎');
    await sleep(60);
    check('reactions: the bubble is gone after the display window',
      !els.get('all-players').innerHTML.includes('player-reaction') &&
      hud.reactions.size === 0);

    // A newer reaction must not be cut short by the older one's timer:
    // firing the replaced entry's expiry must leave the new entry alone.
    hud.reactionDisplayMs = 100;
    hud.showReaction(0, '😂');
    const oldEntry = hud.reactions.get(0);
    hud.showReaction(0, '😡'); // replaces the first one, clears its timer
    const newEntry = hud.reactions.get(0);
    check('reactions: a newer reaction replaces the entry',
      oldEntry !== newEntry && newEntry.emoji === '😡');
    hud.expireReaction(0, oldEntry); // the replaced timer firing late
    check('reactions: a newer reaction survives the older timer',
      hud.reactions.get(0) === newEntry);
    hud.expireReaction(0, newEntry); // its own window ends
    check('reactions: the replacement bubble also expires',
      hud.reactions.size === 0);
    check('reactions: an unknown entry expiry is a no-op',
      (hud.expireReaction(0, { emoji: '🎉' }), hud.reactions.size === 0));
  } finally {
    cleanup();
  }
}

console.log(failures === 0 ? '\nAll reaction tests passed.' : `\n${failures} reaction test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
