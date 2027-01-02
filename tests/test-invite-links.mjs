// Headless tests for invite links (?room=CODE): URL building/parsing, room
// status notices, native share sheet / clipboard fallbacks, deep-link joining
// UI and the waiting-room "Copy invite link" button.
// No real database/network access - Supabase calls go through fakes.
import {
  normalizeRoomCode,
  buildInviteUrl,
  getInviteRoomCode,
  cleanInviteUrl,
  inviteShareText,
  describeInviteRoomStatus,
  canUseShareSheet,
  shareInvite,
  copyInviteUrl
} from '../src/network/inviteLink.js';
import { getRoomStatusByCode } from '../src/network/RoomManager.js';
import { MultiplayerScreen } from '../src/ui/MultiplayerScreen.js';
import { WaitingRoom } from '../src/ui/WaitingRoom.js';
import { getLastRoomCode, setLastRoomCode } from '../src/network/LastRoom.js';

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
  const el = {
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
    querySelector(selector) {
      const wanted = String(selector).replace('.', '');
      return this.children.find(child => String(child.className).split(' ').includes(wanted)) || null;
    },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    remove() {
      const parent = this.parentNode;
      if (parent) {
        const index = parent.children.indexOf(this);
        if (index >= 0) parent.children.splice(index, 1);
        this.parentNode = null;
      }
    },
    classes
  };
  return el;
}

function flushAsync() {
  return new Promise(resolve => setImmediate(resolve));
}

// === Pure URL helpers =======================================================

{
  check('normalizeRoomCode: lowercase input is uppercased',
    normalizeRoomCode('abc123') === 'ABC123');
  check('normalizeRoomCode: surrounding whitespace is trimmed',
    normalizeRoomCode('  XY7K2Q  ') === 'XY7K2Q');
  check('normalizeRoomCode: too-short codes are rejected',
    normalizeRoomCode('AB12') === null);
  check('normalizeRoomCode: too-long codes are rejected',
    normalizeRoomCode('ABC1234') === null);
  check('normalizeRoomCode: symbols are rejected', normalizeRoomCode('AB-123') === null);
  check('normalizeRoomCode: non-strings are rejected', normalizeRoomCode(null) === null);

  check('buildInviteUrl: query carries the room code',
    buildInviteUrl('ABC123', { origin: 'https://newmonopoly.vercel.app', pathname: '/' })
      === 'https://newmonopoly.vercel.app/?room=ABC123');
  check('buildInviteUrl: works with an index.html pathname',
    buildInviteUrl('ABC123', { origin: 'http://localhost:3000', pathname: '/index.html' })
      === 'http://localhost:3000/index.html?room=ABC123');
  check('buildInviteUrl: invalid code yields null',
    buildInviteUrl('nope', { origin: 'https://x', pathname: '/' }) === null);

  check('getInviteRoomCode: reads ?room= from a query string',
    getInviteRoomCode('?room=abc123') === 'ABC123');
  check('getInviteRoomCode: other params are ignored',
    getInviteRoomCode('?foo=1&room=XY7K2Q') === 'XY7K2Q');
  check('getInviteRoomCode: missing param yields null', getInviteRoomCode('?foo=1') === null);
  check('getInviteRoomCode: invalid code yields null', getInviteRoomCode('?room=XX') === null);
  check('getInviteRoomCode: missing search yields null', getInviteRoomCode('') === null);

  check('inviteShareText: contains the room code',
    inviteShareText('abc123').includes('ABC123'));
}

// === cleanInviteUrl (keeps "Rejoin last game" working after a refresh) ======

{
  const historyCalls = [];
  const fakeLocation = { href: 'https://newmonopoly.vercel.app/?room=ABC123', pathname: '/' };
  const fakeHistory = { replaceState: (a, b, url) => historyCalls.push(url) };

  check('cleanInviteUrl: removes the room param from the URL',
    cleanInviteUrl({ location: fakeLocation, history: fakeHistory }) === true &&
    historyCalls.length === 1 && historyCalls[0] === '/');

  const kept = [];
  const loc2 = { href: 'https://newmonopoly.vercel.app/?room=ABC123&x=9#top', pathname: '/' };
  cleanInviteUrl({ location: loc2, history: { replaceState: (a, b, url) => kept.push(url) } });
  check('cleanInviteUrl: keeps other params and the hash',
    kept[0] === '/?x=9#top');

  check('cleanInviteUrl: no room param means no history write',
    cleanInviteUrl({ location: { href: 'https://x/?a=1', pathname: '/' }, history: fakeHistory }) === false &&
    historyCalls.length === 1);

  check('cleanInviteUrl: tolerates a missing history API',
    cleanInviteUrl({ location: fakeLocation, history: null }) === false);
}

// A page refresh after an invite link must still offer "Rejoin last game":
// nothing in the invite flow touches the stored last-room code.
{
  const storage = makeFakeStorage();
  setLastRoomCode('XY7K2Q', storage);
  const fakeLocation = { href: 'http://localhost:3000/?room=XY7K2Q', pathname: '/' };
  cleanInviteUrl({ location: fakeLocation, history: { replaceState() {} } });
  check('cleanInviteUrl: stored last-room code survives the invite flow',
    getLastRoomCode(storage) === 'XY7K2Q');
}

// === Room status notices ====================================================

{
  check('invite status: missing room explains it is gone',
    describeInviteRoomStatus({ exists: false })?.kind === 'error' &&
    /does not exist or has closed/i.test(describeInviteRoomStatus({ exists: false }).message));
  check('invite status: started room says the game is running',
    describeInviteRoomStatus({ exists: true, status: 'playing', playerCount: 3, maxPlayers: 4 })
      ?.message.includes('already started'));
  check('invite status: full room reports the count',
    describeInviteRoomStatus({ exists: true, status: 'waiting', playerCount: 4, maxPlayers: 4 })
      ?.message.includes('full (4/4 players)'));
  check('invite status: a joinable room shows no notice',
    describeInviteRoomStatus({ exists: true, status: 'waiting', playerCount: 2, maxPlayers: 4 }) === null);
  check('invite status: empty rooms table still joinable',
    describeInviteRoomStatus({ exists: true, status: 'waiting' }) === null);
  check('invite status: seat holders are told they can rejoin',
    describeInviteRoomStatus({ exists: true, status: 'playing', alreadyInRoom: true })
      ?.kind === 'info' &&
    /already in this game/i.test(describeInviteRoomStatus({ exists: true, status: 'playing', alreadyInRoom: true }).message));
  check('invite status: seat holder in a waiting room gets an info notice',
    describeInviteRoomStatus({ exists: true, status: 'waiting', alreadyInRoom: true })?.kind === 'info');
  check('invite status: alreadyInRoom wins over "full"',
    describeInviteRoomStatus({ exists: true, status: 'waiting', playerCount: 4, maxPlayers: 4, alreadyInRoom: true })
      ?.kind === 'info');
}

// === shareInvite (native share sheet) =======================================

{
  const calls = [];
  const nav = {
    share: async (data) => { calls.push(data); }
  };
  check('canUseShareSheet: true when navigator.share exists', canUseShareSheet(nav));
  check('canUseShareSheet: false otherwise', canUseShareSheet({}) === false);

  const shared = await shareInvite('abc123', { navigatorRef: nav });
  check('shareInvite: uses the share sheet with the invite URL and code',
    shared === true && calls.length === 1 &&
    calls[0].url.endsWith('?room=ABC123') &&
    calls[0].text.includes('ABC123'));

  const abortingNav = {
    share: async () => { const e = new Error('cancelled'); e.name = 'AbortError'; throw e; }
  };
  check('shareInvite: a dismissed share sheet is not an error',
    (await shareInvite('ABC123', { navigatorRef: abortingNav })) === true);

  const failingNav = {
    share: async () => { throw new Error('no share targets'); }
  };
  check('shareInvite: a failed share falls back to copying',
    (await shareInvite('ABC123', { navigatorRef: failingNav })) === false);

  check('shareInvite: without navigator.share it falls back to copying',
    (await shareInvite('ABC123', { navigatorRef: {} })) === false);
}

// === copyInviteUrl (clipboard + legacy fallback) ============================

{
  const written = [];
  const okNav = { clipboard: { writeText: async (text) => { written.push(text); } } };
  check('copyInviteUrl: copies the ?room= link via the clipboard',
    (await copyInviteUrl('ABC123', { navigatorRef: okNav, document: null })) === true &&
    written.length === 1 && written[0].endsWith('?room=ABC123'));

  const rejectingNav = { clipboard: { writeText: async () => { throw new Error('denied'); } } };
  const legacyDoc = {
    createElement: () => ({
      value: '', style: {}, setAttribute() {}, select() { return true; },
      remove() { legacyDoc.removed = (legacyDoc.removed || 0) + 1; }
    }),
    body: { appendChild() {} },
    execCommand: () => true
  };
  check('copyInviteUrl: legacy execCommand fallback when the clipboard API fails',
    (await copyInviteUrl('ABC123', { navigatorRef: rejectingNav, document: legacyDoc })) === true &&
    legacyDoc.removed === 1);

  const deadDoc = { createElement: () => ({ style: {}, setAttribute() {}, select() {}, remove() {} }), body: { appendChild() {} }, execCommand: () => false };
  check('copyInviteUrl: reports failure when everything fails',
    (await copyInviteUrl('ABC123', { navigatorRef: rejectingNav, document: deadDoc })) === false);

  check('copyInviteUrl: invalid code yields false',
    (await copyInviteUrl('XX', { navigatorRef: okNav, document: null })) === false);
}

// === getRoomStatusByCode (read-only invite pre-check) =======================

function makeStatusClient(roomRows) {
  return {
    from(table) {
      const query = {
        select() { return query; },
        eq(col, val) { query.col = col; query.val = val; return query; },
        async maybeSingle() {
          if (table !== 'rooms') return { data: null, error: null };
          const row = roomRows.find(r => r[query.col] === query.val);
          return { data: row ? { ...row, room_players: row.room_players?.map(s => ({ ...s })) } : null, error: null };
        }
      };
      return query;
    }
  };
}

{
  const client = makeStatusClient([
    {
      id: 'room-1', code: 'ABC123', status: 'waiting', max_players: 4,
      room_players: [{ player_id: 'p-host' }, { player_id: 'p-guest' }, { player_id: 'ai-1' }]
    }
  ]);

  const open = await getRoomStatusByCode('abc123', { client, playerId: 'p-new' });
  check('room status: joinable room with seat count (AI seats included)',
    open.exists === true && open.status === 'waiting' &&
    open.playerCount === 3 && open.maxPlayers === 4 && open.alreadyInRoom === false);

  const mine = await getRoomStatusByCode('ABC123', { client, playerId: 'p-guest' });
  check('room status: detects that this browser already holds a seat',
    mine.alreadyInRoom === true);

  const missing = await getRoomStatusByCode('ZZZZZZ', { client, playerId: 'p-new' });
  check('room status: unknown code reports a missing room',
    missing.exists === false);

  const errorClient = {
    from() {
      return { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: null, error: { message: 'boom' } }) };
    }
  };
  let threw = false;
  try { await getRoomStatusByCode('ABC123', { client: errorClient, playerId: 'p' }); }
  catch { threw = true; }
  check('room status: database errors propagate to the caller', threw);
}

// === Deep link joining UI (MultiplayerScreen) ===============================

function createMultiplayerScreen() {
  const ids = [
    'multiplayer-screen', 'tab-create', 'tab-join', 'tab-browse',
    'create-room-panel', 'join-room-panel', 'browse-rooms-panel',
    'mp-player-name', 'mp-player-token', 'mp-max-players', 'mp-private-room',
    'mp-fast-mode', 'create-room-btn', 'join-player-name', 'join-player-token',
    'room-code-input', 'join-room-btn', 'browse-player-name', 'public-rooms-list',
    'refresh-rooms-btn', 'back-to-setup', 'rejoin-last-game-btn'
  ];
  const elements = new Map();
  const initialClasses = {
    'tab-create': ['tab-btn', 'active'], 'tab-join': ['tab-btn'], 'tab-browse': ['tab-btn'],
    'create-room-panel': ['tab-panel', 'active'], 'join-room-panel': ['tab-panel'],
    'browse-rooms-panel': ['tab-panel']
  };
  ids.forEach(id => elements.set(id, makeFakeElement(id, initialClasses[id] || [])));
  elements.get('join-room-btn').parentNode = elements.get('join-room-panel');

  const previousDoc = globalThis.document;
  const previousStorage = globalThis.localStorage;
  globalThis.document = {
    getElementById: id => elements.get(id) || null,
    createElement: () => makeFakeElement('div')
  };
  globalThis.localStorage = makeFakeStorage({
    monopoly_player_id: 'p-me',
    monopoly_player_name: 'Guest',
    monopoly_preferred_token: 'dog'
  });

  const screen = new MultiplayerScreen();
  return {
    screen,
    els: elements,
    cleanup() {
      globalThis.document = previousDoc;
      globalThis.localStorage = previousStorage;
      screen.clearJoinNotice();
    }
  };
}

{
  const { screen, els, cleanup } = createMultiplayerScreen();
  try {
    const handled = await screen.openWithInviteCode('abc123', {
      statusChecker: async () => ({ exists: true, status: 'waiting', playerCount: 1, maxPlayers: 4 })
    });
    check('deep link: invite code opens the Join Room tab',
      handled === true && screen.currentTab === 'join' &&
      els.get('tab-join').classes.has('active') &&
      els.get('join-room-panel').classes.has('active'));
    check('deep link: room code input is filled in',
      els.get('room-code-input').value === 'ABC123');
    check('deep link: joinable room shows no notice',
      els.get('join-room-panel').children.length === 0);
  } finally {
    cleanup();
  }
}

{
  const { screen, els, cleanup } = createMultiplayerScreen();
  try {
    await screen.openWithInviteCode('ABC123', {
      statusChecker: async () => ({ exists: false })
    });
    const notice = els.get('join-room-panel').children[0];
    check('deep link: missing room shows a clear message under Join',
      !!notice && notice.className === 'form-error invite-notice' &&
      /does not exist or has closed/i.test(notice.textContent));

    // Editing the code drops the stale notice.
    els.get('room-code-input').value = 'xy7k2q';
    els.get('room-code-input').handlers.input({ target: els.get('room-code-input') });
    check('deep link: notice disappears when the code is edited',
      els.get('join-room-panel').children.length === 0 &&
      els.get('room-code-input').value === 'XY7K2Q');
  } finally {
    cleanup();
  }
}

{
  const { screen, els, cleanup } = createMultiplayerScreen();
  try {
    await screen.openWithInviteCode('ABC123', {
      statusChecker: async () => ({ exists: true, status: 'playing', playerCount: 4, maxPlayers: 4 })
    });
    check('deep link: started room explains new players cannot join',
      /already started/i.test(els.get('join-room-panel').children[0]?.textContent || ''));
  } finally {
    cleanup();
  }
}

{
  const { screen, els, cleanup } = createMultiplayerScreen();
  try {
    await screen.openWithInviteCode('ABC123', {
      statusChecker: async () => ({ exists: true, status: 'waiting', playerCount: 4, maxPlayers: 4 })
    });
    check('deep link: full room reports the seat count',
      /full \(4\/4 players\)/i.test(els.get('join-room-panel').children[0]?.textContent || ''));
  } finally {
    cleanup();
  }
}

{
  const { screen, els, cleanup } = createMultiplayerScreen();
  try {
    await screen.openWithInviteCode('ABC123', {
      statusChecker: async () => ({ exists: true, status: 'playing', alreadyInRoom: true })
    });
    const notice = els.get('join-room-panel').children[0];
    check('deep link: returning player is invited to rejoin',
      notice?.className === 'form-success invite-notice' &&
      /already in this game/i.test(notice?.textContent || ''));
  } finally {
    cleanup();
  }
}

{
  const { screen, els, cleanup } = createMultiplayerScreen();
  try {
    const handled = await screen.openWithInviteCode('ABC123', {
      statusChecker: async () => { throw new Error('offline'); }
    });
    check('deep link: a failed pre-check stays silent (Join reports errors)',
      handled === true && els.get('join-room-panel').children.length === 0);
  } finally {
    cleanup();
  }
}

{
  const { screen, els, cleanup } = createMultiplayerScreen();
  try {
    const handled = await screen.openWithInviteCode('zzz', {
      statusChecker: async () => ({ exists: false })
    });
    check('deep link: invalid codes are ignored (normal setup screen)',
      handled === false && screen.currentTab === 'create' &&
      els.get('join-room-panel').children.length === 0);
  } finally {
    cleanup();
  }
}

// === Waiting room "Copy invite link" button =================================

const INVITE_LABEL = '🔗 Invite link';

function createWaitingRoom() {
  const ids = [
    'waiting-room-screen', 'display-room-code', 'room-status', 'room-fast-mode',
    'waiting-players-list', 'host-controls', 'ai-difficulty', 'add-ai-btn',
    'start-multiplayer-game-btn', 'leave-room-btn', 'copy-code-btn',
    'invite-link-btn', 'setup-screen'
  ];
  const elements = new Map();
  ids.forEach(id => elements.set(id, makeFakeElement(id)));
  // Match index.html: the button renders with its label already in place.
  elements.get('invite-link-btn').textContent = INVITE_LABEL;

  const previousDoc = globalThis.document;
  const previousStorage = globalThis.localStorage;
  globalThis.document = { getElementById: id => elements.get(id) || null };
  globalThis.localStorage = makeFakeStorage({
    monopoly_player_id: 'p-me',
    monopoly_player_name: 'Host',
    monopoly_preferred_token: 'car'
  });

  const wr = new WaitingRoom();
  return { wr, els: elements, cleanup() {
    wr.active = false;
    wr.room = null;
    globalThis.document = previousDoc;
    globalThis.localStorage = previousStorage;
  } };
}

{
  const { wr, els, cleanup } = createWaitingRoom();
  try {
    wr.room = { id: 'room-1', code: 'ABC123', status: 'waiting', max_players: 4 };

    const shareCalls = [];
    const copyCalls = [];
    wr.shareInviteFn = async (code) => { shareCalls.push(code); return true; };
    wr.copyInviteFn = async (code) => { copyCalls.push(code); return true; };

    await wr.copyInviteLink();
    check('invite button: share sheet wins over copying',
      shareCalls.length === 1 && shareCalls[0] === 'ABC123' && copyCalls.length === 0);

    wr.shareInviteFn = async () => false;
    await wr.copyInviteLink();
    check('invite button: falls back to copying the invite URL',
      copyCalls.length === 1 && copyCalls[0] === 'ABC123' &&
      els.get('invite-link-btn').textContent === '✓');

    await new Promise(resolve => setTimeout(resolve, wr.inviteFeedbackMs + 20));
    check('invite button: label is restored after the feedback',
      els.get('invite-link-btn').textContent === INVITE_LABEL);

    wr.copyInviteFn = async () => false;
    await wr.copyInviteLink();
    check('invite button: a failed copy leaves the label unchanged',
      els.get('invite-link-btn').textContent === INVITE_LABEL);

    wr.room = null;
    await wr.copyInviteLink();
    check('invite button: no-op without a room',
      els.get('invite-link-btn').textContent === INVITE_LABEL);
  } finally {
    cleanup();
  }
}

console.log(failures === 0 ? '\nAll invite-link tests passed.' : `\n${failures} invite-link test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
