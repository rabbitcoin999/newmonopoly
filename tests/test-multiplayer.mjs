// Headless tests for the multiplayer rejoin, duplicate-tab guard, host-loss,
// lobby presence, snapshot notification and pending-prompt logic.
// Uses an in-memory fake Supabase client - no real database/network access.
import { GameState } from '../src/core/GameState.js';
import { BOARD_SPACES } from '../src/core/Board.js';
import { TURN_PHASES } from '../src/utils/Constants.js';
import {
  isPresenceOnline,
  getOnlinePresenceIds,
  restoredSeatType,
  getPendingDecisionForLocal,
  resolveNoticeEvent,
  shouldProcessCardAcknowledgment,
  resolveSnapshotEvent,
  collectNewSnapshotEvents
} from '../src/network/multiplayerState.js';
import {
  applyLobbyPresence,
  partitionLobbyPlayers,
  normalizeLobbyPlayerIndices,
  prepareLobbyStart,
  selectLobbyGhostsToRemove
} from '../src/network/lobbyState.js';
import { HostWatcher } from '../src/network/HostWatcher.js';
import {
  getLastRoomCode,
  setLastRoomCode,
  clearLastRoomCode
} from '../src/network/LastRoom.js';
import { showHostDisconnectedAndExit } from '../src/network/hostDisconnect.js';
import {
  joinRoom,
  isPlayerOnlineInRoom,
  syncRoomRosterForStart,
  removeDisconnectedLobbyPlayer,
  getRoomRecoveryState
} from '../src/network/RoomManager.js';
import { RealtimeSync } from '../src/network/RealtimeSync.js';
import { ClientController } from '../src/network/ClientController.js';
import { HostController } from '../src/network/HostController.js';
import { WaitingRoom } from '../src/ui/WaitingRoom.js';
import EventBus from '../src/utils/EventBus.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

function newGame(names = ['P1', 'P2'], types = ['human', 'remote']) {
  const gs = new GameState();
  gs.initGame(names.map((name, i) => ({
    name,
    token: ['car', 'dog'][i],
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

// === Fake Supabase client ===================================================

class FakeQuery {
  constructor(db, table) {
    this.db = db;
    this.table = table;
    this.op = 'select';
    this.filters = [];
    this.orderBy = null;
    this.mode = null;
    this.payload = null;
  }

  select() { return this; }
  eq(col, val) { this.filters.push({ col, val }); return this; }
  order(col, opts = {}) {
    this.orderBy = { col, asc: opts.ascending !== false };
    return this;
  }
  insert(rows) {
    this.op = 'insert';
    this.payload = Array.isArray(rows)
      ? rows.map(r => ({ ...r }))
      : [{ ...rows }];
    return this;
  }
  update(patch) {
    this.op = 'update';
    this.payload = { ...patch };
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  maybeSingle() { this.mode = 'maybeSingle'; return this; }
  single() { this.mode = 'single'; return this; }

  then(resolve, reject) {
    return this._run().then(resolve, reject);
  }

  async _run() {
    const rows = this.db[this.table] || (this.db[this.table] = []);
    const matches = row => this.filters.every(f => row[f.col] === f.val);

    if (this.op === 'select') {
      let result = rows.filter(matches).map(row => ({ ...row }));
      if (this.orderBy) {
        const { col, asc } = this.orderBy;
        result.sort((a, b) => {
          const av = Number(a[col]) || 0;
          const bv = Number(b[col]) || 0;
          return asc ? av - bv : bv - av;
        });
      }
      if (this.mode === 'maybeSingle') {
        if (result.length > 1) return { data: null, error: { message: 'multiple rows' } };
        return { data: result[0] || null, error: null };
      }
      if (this.mode === 'single') {
        if (result.length !== 1) return { data: null, error: { message: 'no row' } };
        return { data: result[0], error: null };
      }
      return { data: result, error: null };
    }

    if (this.op === 'insert') {
      const inserted = this.payload.map((row, index) => ({
        id: row.id || `${this.table}-${rows.length + index + 1}`,
        ...row
      }));
      rows.push(...inserted);
      if (this.mode === 'single') {
        if (inserted.length !== 1) return { data: null, error: { message: 'single insert' } };
        return { data: { ...inserted[0] }, error: null };
      }
      return { data: inserted.map(r => ({ ...r })), error: null };
    }

    if (this.op === 'update') {
      rows.forEach(row => {
        if (matches(row)) Object.assign(row, this.payload);
      });
      return { data: null, error: null };
    }

    if (this.op === 'delete') {
      for (let i = rows.length - 1; i >= 0; i--) {
        if (matches(rows[i])) rows.splice(i, 1);
      }
      return { data: null, error: null };
    }

    return { data: null, error: { message: 'unsupported query' } };
  }
}

class FakeChannel {
  constructor(name, options, initialPresence, autoSync) {
    this.name = name;
    this.options = options;
    this.state = JSON.parse(JSON.stringify(initialPresence || {}));
    this.autoSync = autoSync;
    this.syncHandlers = [];
    this.subscribeCallback = null;
    this.subscribed = false;
    this.removed = false;
  }

  on(type, filter, callback) {
    if (type === 'presence' && filter?.event === 'sync') {
      this.syncHandlers.push(callback);
    }
    return this;
  }

  subscribe(callback) {
    this.subscribed = true;
    this.subscribeCallback = callback;
    if (this.autoSync) {
      queueMicrotask(() => {
        if (typeof callback === 'function') callback('SUBSCRIBED');
      });
      queueMicrotask(() => this.emitSync(this.state));
    }
    return this;
  }

  /** Simulate a channel status transition (e.g. drop + re-subscribe). */
  emitStatus(status) {
    if (typeof this.subscribeCallback === 'function') this.subscribeCallback(status);
  }

  presenceState() { return this.state; }

  emitSync(state = this.state) {
    this.state = JSON.parse(JSON.stringify(state || {}));
    this.syncHandlers.forEach(handler => handler());
  }

  track() { return Promise.resolve('ok'); }
  unsubscribe() { this.removed = true; return Promise.resolve('ok'); }
}

function createFakeClient({
  rooms = [],
  players = [],
  presence = {},
  autoSync = true
} = {}) {
  const db = {
    rooms: rooms.map(r => ({ ...r })),
    room_players: players.map(p => ({ ...p }))
  };
  const channels = [];
  const client = {
    db,
    channels,
    onChannel: null,
    from(table) { return new FakeQuery(db, table); },
    channel(name, options = {}) {
      const channel = new FakeChannel(name, options, presence, autoSync);
      channels.push(channel);
      if (typeof client.onChannel === 'function') client.onChannel(channel);
      return channel;
    },
    removeChannel(channel) {
      channel.removed = true;
      return Promise.resolve('removed');
    }
  };
  return client;
}

const ROOM_ID = 'room-1';
const PLAYING_ROOM = {
  id: ROOM_ID,
  code: 'ABC123',
  host_id: 'p1',
  is_private: false,
  max_players: 2,
  status: 'playing',
  settings: {}
};
const WAITING_ROOM = { ...PLAYING_ROOM, status: 'waiting' };
const ROSTER = [
  {
    id: 'row-1', room_id: ROOM_ID, player_id: 'p1', player_name: 'Host',
    token: 'car', player_index: 0, is_host: true, is_ai: false,
    is_connected: true, ai_takeover: false
  },
  {
    id: 'row-2', room_id: ROOM_ID, player_id: 'p2', player_name: 'Guest',
    token: 'dog', player_index: 1, is_host: false, is_ai: false,
    is_connected: false, ai_takeover: true
  }
];

// === RoomManager: rejoin / duplicate tab / roster sync =====================

// Existing player can rejoin a playing room (even when full) and gets seat back.
{
  const client = createFakeClient({ rooms: [PLAYING_ROOM], players: ROSTER });
  const result = await joinRoom(
    'abc123',
    { playerName: 'Guest', token: 'dog' },
    { client, playerId: 'p2', presenceProbeTimeoutMs: 80, presenceProbeSettleMs: 10 }
  );
  check('joinRoom: existing player rejoins playing room', result.isRejoin === true);
  check('joinRoom: rejoin returns the room', result.room.id === ROOM_ID && result.room.code === 'ABC123');
  check('joinRoom: rejoin returns updated player', result.player.player_id === 'p2' &&
    result.player.is_connected === true && result.player.ai_takeover === false);
  const row = client.db.room_players.find(p => p.id === 'row-2');
  check('joinRoom: rejoin updates DB connection flags',
    row.is_connected === true && row.ai_takeover === false);
  check('joinRoom: rejoin does not insert a duplicate row', client.db.room_players.length === 2);
  check('joinRoom: rejoin returns updated roster',
    result.players.length === 2 &&
    result.players.find(p => p.player_id === 'p2').is_connected === true &&
    result.players.find(p => p.player_id === 'p2').ai_takeover === false);
  check('joinRoom: probe uses a separate presence key',
    client.channels.length === 1 &&
    client.channels[0].name === 'room:ABC123' &&
    String(client.channels[0].options.config.presence.key).startsWith('probe-p2-'));
}

// New players are rejected once the room is playing.
{
  const client = createFakeClient({ rooms: [PLAYING_ROOM], players: ROSTER });
  let error = null;
  try {
    await joinRoom('ABC123', { playerName: 'New', token: 'hat' }, { client, playerId: 'p3' });
  } catch (err) {
    error = err;
  }
  check('joinRoom: new player rejected after game started',
    !!error && /already started/i.test(error.message));
  check('joinRoom: rejected new player inserts nothing', client.db.room_players.length === 2);
  check('joinRoom: new player does not run the duplicate probe', client.channels.length === 0);
}

// New players can join a waiting room with a free seat; taken token swaps.
{
  const client = createFakeClient({ rooms: [WAITING_ROOM], players: [ROSTER[0]] });
  const result = await joinRoom(
    'ABC123',
    { playerName: 'New', token: 'car' },
    { client, playerId: 'p3' }
  );
  check('joinRoom: new player joins waiting room', result.isRejoin === false);
  check('joinRoom: new player gets free token', result.player.token === 'dog');
  check('joinRoom: new player gets next seat index', result.player.player_index === 1);
  check('joinRoom: waiting room roster has 2 players', client.db.room_players.length === 2);
}

// Full waiting room rejects new players.
{
  const client = createFakeClient({
    rooms: [{ ...WAITING_ROOM, max_players: 2 }],
    players: ROSTER.map(p => ({ ...p, is_connected: true, ai_takeover: false }))
  });
  let error = null;
  try {
    await joinRoom('ABC123', { playerName: 'New', token: 'hat' }, { client, playerId: 'p3' });
  } catch (err) {
    error = err;
  }
  check('joinRoom: full waiting room rejects new player',
    !!error && /full/i.test(error.message));
}

// Duplicate tab: same player ID is already online in the room -> reject clearly.
{
  const presence = { p2: [{ playerId: 'p2', online_at: 'now' }] };
  const client = createFakeClient({ rooms: [PLAYING_ROOM], players: ROSTER, presence });
  let error = null;
  try {
    await joinRoom(
      'ABC123',
      { playerName: 'Guest', token: 'dog' },
      { client, playerId: 'p2', presenceProbeTimeoutMs: 500, presenceProbeSettleMs: 10, presenceProbeLingerMs: 60 }
    );
  } catch (err) {
    error = err;
  }
  check('joinRoom: rejects duplicate tab when player is online',
    !!error && /another tab or window/i.test(error.message));
  const row = client.db.room_players.find(p => p.id === 'row-2');
  check('joinRoom: duplicate rejection leaves DB row untouched',
    row.is_connected === false && row.ai_takeover === true);
  check('joinRoom: duplicate probe channel is removed', client.channels[0].removed === true);
}

// Probe key from another probe must not count as the player being online.
{
  const presence = { 'probe-p2-someone': [{ playerId: 'p2' }] };
  const client = createFakeClient({ rooms: [PLAYING_ROOM], players: ROSTER, presence });
  const result = await joinRoom(
    'ABC123',
    { playerName: 'Guest', token: 'dog' },
    { client, playerId: 'p2', presenceProbeTimeoutMs: 80, presenceProbeSettleMs: 10 }
  );
  check('joinRoom: probe presence key does not block rejoin', result.isRejoin === true);
}

// A queued presence leave (old tab refreshing) during the settle window must
// allow the real rejoin instead of falsely reporting a duplicate tab.
{
  const presence = { p2: [{ playerId: 'p2', online_at: 'old-page' }] };
  const client = createFakeClient({
    rooms: [PLAYING_ROOM], players: ROSTER, presence, autoSync: true
  });
  client.onChannel = channel => {
    setTimeout(() => channel.emitSync({}), 5);
  };
  const result = await joinRoom(
    'ABC123',
    { playerName: 'Guest', token: 'dog' },
    { client, playerId: 'p2', presenceProbeTimeoutMs: 150, presenceProbeSettleMs: 80 }
  );
  check('joinRoom: queued presence leave still allows real rejoin',
    result.isRejoin === true && result.player.ai_takeover === false);
}

// If presence never syncs, the probe times out false and must not block rejoin.
{
  const client = createFakeClient({
    rooms: [PLAYING_ROOM], players: ROSTER, presence: {}, autoSync: false
  });
  const result = await joinRoom(
    'ABC123',
    { playerName: 'Guest', token: 'dog' },
    { client, playerId: 'p2', presenceProbeTimeoutMs: 25, presenceProbeSettleMs: 10 }
  );
  check('joinRoom: probe timeout falls back to allowing rejoin', result.isRejoin === true);
  check('joinRoom: timed-out probe cleans up channel', client.channels[0].removed === true);
}

// Direct isPlayerOnlineInRoom checks.
{
  const onlineClient = createFakeClient({
    presence: { p2: [{ playerId: 'p2' }] }, autoSync: true
  });
  const online = await isPlayerOnlineInRoom('abc123', 'p2', {
    client: onlineClient, timeoutMs: 400, settleMs: 10, lingerMs: 60
  });
  check('isPlayerOnlineInRoom: stable presence reported online after linger', online === true);
  check('isPlayerOnlineInRoom: channel removed after probe',
    onlineClient.channels[0].removed === true);
  check('isPlayerOnlineInRoom: channel name is uppercased',
    onlineClient.channels[0].name === 'room:ABC123');

  // A presence that clears while probing (tab was just refreshed) is stale:
  // the real rejoin must be allowed.
  const staleClient = createFakeClient({
    presence: { p2: [{ playerId: 'p2' }] }, autoSync: true
  });
  staleClient.onChannel = channel => {
    setTimeout(() => channel.emitSync({}), 40);
  };
  const stale = await isPlayerOnlineInRoom('ABC123', 'p2', {
    client: staleClient, lingerMs: 400, settleMs: 25, timeoutMs: 1200
  });
  check('isPlayerOnlineInRoom: lingering presence that clears allows rejoin', stale === false);

  const offlineClient = createFakeClient({ presence: {}, autoSync: true });
  const offline = await isPlayerOnlineInRoom('ABC123', 'p2', {
    client: offlineClient, timeoutMs: 100, settleMs: 10
  });
  check('isPlayerOnlineInRoom: offline after empty sync', offline === false);

  const silentClient = createFakeClient({ presence: {}, autoSync: false });
  const silent = await isPlayerOnlineInRoom('ABC123', 'p2', {
    client: silentClient, timeoutMs: 20, settleMs: 10
  });
  check('isPlayerOnlineInRoom: timeout resolves false', silent === false);

  const noChannel = await isPlayerOnlineInRoom('ABC123', 'p2', { client: {} });
  check('isPlayerOnlineInRoom: client without channel resolves false', noChannel === false);
}

// syncRoomRosterForStart removes ghosts and compacts active seats in the DB.
{
  const client = createFakeClient({
    players: [
      { id: 'row-a', room_id: ROOM_ID, player_id: 'pa', player_index: 0 },
      { id: 'row-b', room_id: ROOM_ID, player_id: 'pb', player_index: 1 },
      { id: 'row-c', room_id: ROOM_ID, player_id: 'pc', player_index: 2 }
    ]
  });
  const summary = await syncRoomRosterForStart(
    ROOM_ID,
    [{ id: 'row-b', player_index: 0 }, { id: 'row-a', player_index: 1 }],
    [{ id: 'row-c' }],
    { client }
  );
  check('syncRoomRosterForStart: reports counts',
    summary.activeCount === 2 && summary.removedGhosts === 1);
  check('syncRoomRosterForStart: ghost row deleted',
    !client.db.room_players.some(p => p.id === 'row-c'));
  check('syncRoomRosterForStart: seats compacted in DB',
    client.db.room_players.find(p => p.id === 'row-b').player_index === 0 &&
    client.db.room_players.find(p => p.id === 'row-a').player_index === 1);
}

// Roster sync surfaces DB errors so the host can abort the start.
{
  const errorClient = {
    from: () => ({
      delete: () => ({
        eq: async () => ({ error: { message: 'delete boom' } })
      })
    })
  };
  let error = null;
  try {
    await syncRoomRosterForStart(ROOM_ID, [], [{ id: 'row-x' }], { client: errorClient });
  } catch (err) {
    error = err;
  }
  check('syncRoomRosterForStart: surfaces delete errors',
    !!error && /delete boom/.test(error.message));
}

console.log('\n--- multiplayerState ---');

check('isPresenceOnline: array with entries is online',
  isPresenceOnline({ p1: [{ meta: 1 }] }, 'p1') === true);
check('isPresenceOnline: empty array is offline',
  isPresenceOnline({ p1: [] }, 'p1') === false);
check('isPresenceOnline: missing/empty state is offline',
  isPresenceOnline({}, 'p1') === false && isPresenceOnline(null, 'p1') === false);
check('getOnlinePresenceIds: drops empty entries',
  JSON.stringify(getOnlinePresenceIds({ a: [{}], b: [], c: [{ x: 1 }] })) ===
  JSON.stringify(['a', 'c']));
check('restoredSeatType: local seat human, others remote',
  restoredSeatType(1, 1) === 'human' && restoredSeatType(0, 1) === 'remote');
check('shouldProcessCardAcknowledgment: host/offline processes card ack',
  shouldProcessCardAcknowledgment() === true &&
  shouldProcessCardAcknowledgment({ isMultiplayer: true, isHost: true }) === true);
check('shouldProcessCardAcknowledgment: client ack is display-only',
  shouldProcessCardAcknowledgment({ isMultiplayer: true, isHost: false }) === false &&
  shouldProcessCardAcknowledgment({ displayOnly: true }) === false);

// Pending decision detection (client Roll Dice gating)
{
  const gs = newGame();
  gs.applyLocalSeat(0);
  check('pending decision: none at pre-roll', getPendingDecisionForLocal(gs, 0) === null);

  gs.turnPhase = TURN_PHASES.ACTION;
  gs.players[0].position = 1; // Mediterranean Avenue, unowned
  check('pending decision: buy detected', getPendingDecisionForLocal(gs, 0) === 'buy');
  gs.propertyManager.setOwner(1, 1);
  check('pending decision: no buy once owned', getPendingDecisionForLocal(gs, 0) === null);

  gs.turnPhase = TURN_PHASES.AUCTION;
  gs.auction.isActive = true;
  gs.auction.propertyPosition = 3;
  check('pending decision: auction detected', getPendingDecisionForLocal(gs, 0) === 'auction');
  gs.auction.isActive = false;

  gs.turnPhase = TURN_PHASES.PRE_ROLL;
  gs.players[0].inJail = true;
  check('pending decision: jail detected', getPendingDecisionForLocal(gs, 0) === 'jail');
  gs.players[0].inJail = false;

  const gsDebt = newGame();
  gsDebt.players[0].money = 10;
  gsDebt.requestPayment(gsDebt.players[0], 200, null, 'Income Tax');
  check('pending decision: debt detected', getPendingDecisionForLocal(gsDebt, 0) === 'debt');
  gsDebt.currentPlayerIndex = 1;
  check('pending decision: debt blocks even when not on turn',
    getPendingDecisionForLocal(gsDebt, 0) === 'debt');

  const gsOut = newGame();
  gsOut.players[0].isBankrupt = true;
  check('pending decision: none for bankrupt/unknown seat',
    getPendingDecisionForLocal(gsOut, 0) === null &&
    getPendingDecisionForLocal(gsOut, null) === null &&
    getPendingDecisionForLocal(null, 0) === null);
}

// Notice + snapshot event resolution
{
  const gs = newGame();
  const rent = resolveNoticeEvent(gs, { type: 'rent', payer: 0, owner: 1, amount: 20, spaceName: 'Mediterranean Avenue' });
  check('resolveNoticeEvent: rent mapped to players',
    rent?.event === 'rent:paid' && rent.data.payer === gs.players[0] &&
    rent.data.owner === gs.players[1] && rent.data.amount === 20 &&
    rent.data.space.name === 'Mediterranean Avenue');
  const tax = resolveNoticeEvent(gs, { type: 'tax', player: 1, amount: 200, spaceName: 'Income Tax' });
  check('resolveNoticeEvent: tax mapped',
    tax?.event === 'tax:paid' && tax.data.player === gs.players[1] && tax.data.amount === 200);
  const bankrupt = resolveNoticeEvent(gs, { type: 'bankrupt', player: 0, creditor: null });
  check('resolveNoticeEvent: bankruptcy mapped',
    bankrupt?.event === 'player:bankrupt' && bankrupt.data.player === gs.players[0] &&
    bankrupt.data.creditor === null);
  check('resolveNoticeEvent: missing player returns null',
    resolveNoticeEvent(gs, { type: 'tax', player: 99, amount: 1 }) === null &&
    resolveNoticeEvent(gs, null) === null);

  const cardRecord = {
    id: 1,
    event: 'card:drawn',
    data: { playerId: 0, card: { id: 'ch1', text: 'Advance to GO' }, type: 'chance' }
  };
  const cardResolved = resolveSnapshotEvent(gs, cardRecord);
  check('resolveSnapshotEvent: card resolved with live player',
    cardResolved?.event === 'card:drawn' && cardResolved.data.player === gs.players[0] &&
    cardResolved.data.card.id === 'ch1' && cardResolved.data.type === 'chance');
  const rentResolved = resolveSnapshotEvent(gs, {
    event: 'rent:paid',
    data: { payer: 0, owner: 1, amount: 12, spaceName: 'Baltic Avenue' }
  });
  check('resolveSnapshotEvent: rent resolved',
    rentResolved?.event === 'rent:paid' && rentResolved.data.amount === 12);
  check('resolveSnapshotEvent: unknown/missing returns null',
    resolveSnapshotEvent(gs, { event: 'nope', data: {} }) === null &&
    resolveSnapshotEvent(gs, { event: 'card:drawn', data: { playerId: 99 } }) === null &&
    resolveSnapshotEvent(gs, null) === null);
}

// Snapshot event dedupe / catch-up
{
  const records = [
    { id: 1, event: 'a' },
    { id: 2, event: 'b' },
    { id: 3, event: 'c' }
  ];
  const first = collectNewSnapshotEvents(records, null);
  check('collectNewSnapshotEvents: first snapshot skips history and tracks max id',
    first.events.length === 0 && first.lastEventId === 3);
  const none = collectNewSnapshotEvents(records, 3);
  check('collectNewSnapshotEvents: already-seen events skipped',
    none.events.length === 0 && none.lastEventId === 3);
  const next = collectNewSnapshotEvents(
    [...records, { id: 5, event: 'e' }, { id: 4, event: 'd' }],
    2
  );
  check('collectNewSnapshotEvents: unseen events returned in id order',
    next.events.map(r => r.id).join(',') === '3,4,5' && next.lastEventId === 5);
  const pruned = collectNewSnapshotEvents([{ id: 90, event: 'x' }, { id: 91, event: 'y' }], 50);
  check('collectNewSnapshotEvents: handles pruned log',
    pruned.events.length === 2 && pruned.lastEventId === 91);
  const empty = collectNewSnapshotEvents([], 7);
  check('collectNewSnapshotEvents: empty log keeps last id',
    empty.events.length === 0 && empty.lastEventId === 7);
}

console.log('\n--- lobbyState ---');

{
  const rows = [
    { id: 'r1', player_id: 'p1', is_host: true, is_ai: false, is_connected: true },
    { id: 'r2', player_id: 'p2', is_host: false, is_ai: false, is_connected: true },
    { id: 'r3', player_id: 'ai1', is_host: false, is_ai: true, is_connected: false }
  ];
  const before = applyLobbyPresence(rows, {
    onlineIds: [], presenceReady: false, selfId: 'p1'
  });
  check('applyLobbyPresence: before presence sync preserves DB flags',
    before[0].is_connected === true && before[1].is_connected === true &&
    before[2].is_connected === true);
  const after = applyLobbyPresence(rows, {
    onlineIds: ['p2'], presenceReady: true, selfId: 'p1'
  });
  check('applyLobbyPresence: self and online players shown connected',
    after[0].is_connected === true && after[1].is_connected === true &&
    after[2].is_connected === true);
  const offline = applyLobbyPresence(rows, {
    onlineIds: [], presenceReady: true, selfId: 'p1'
  });
  check('applyLobbyPresence: offline human marked disconnected, AI stays connected',
    offline[0].is_connected === true && offline[1].is_connected === false &&
    offline[2].is_connected === true);
  check('applyLobbyPresence: does not mutate input rows', rows[1].is_connected === true);

  const players = [
    { id: 'a', player_index: 3, is_ai: false, is_connected: true },
    { id: 'g', player_index: 4, is_ai: false, is_connected: false },
    { id: 'ai', player_index: 7, is_ai: true, is_connected: false }
  ];
  const partitioned = partitionLobbyPlayers(players);
  check('partitionLobbyPlayers: separates connected humans + AI from ghosts',
    partitioned.active.map(p => p.id).join(',') === 'a,ai' &&
    partitioned.ghosts.map(p => p.id).join(',') === 'g');

  const normalized = normalizeLobbyPlayerIndices(players);
  check('normalizeLobbyPlayerIndices: compacts in original seat order',
    normalized.map(p => `${p.id}:${p.player_index}`).join(',') === 'a:0,g:1,ai:2' &&
    players[0].player_index === 3);

  const prepared = prepareLobbyStart(players);
  check('prepareLobbyStart: drops ghosts and compacts active seats',
    prepared.active.map(p => `${p.id}:${p.player_index}`).join(',') === 'a:0,ai:1' &&
    prepared.ghosts.map(p => p.id).join(',') === 'g' &&
    players[0].player_index === 3);
}

console.log('\n--- lobby seat freeing ---');

// selectLobbyGhostsToRemove: pick gone humans, skip host/AI/self, handle cancels.
{
  const players = [
    { id: 'r1', player_id: 'p1', is_host: true, is_ai: false, is_connected: true },
    { id: 'r2', player_id: 'p2', is_host: false, is_ai: false, is_connected: true },
    { id: 'r3', player_id: 'ai1', is_host: false, is_ai: true, is_connected: true },
    { id: 'r4', player_id: 'p4', is_host: false, is_ai: false, is_connected: true }
  ];

  const offline = selectLobbyGhostsToRemove(players, {
    onlineIds: ['p1', 'p4'], presenceReady: true, selfId: 'p1', pendingIds: []
  });
  check('selectLobbyGhostsToRemove: gone human flagged, host/AI/self skipped',
    offline.toRemove.map(p => p.player_id).join(',') === 'p2' &&
    offline.toCancel.length === 0);

  const alreadyPending = selectLobbyGhostsToRemove(players, {
    onlineIds: ['p1'], presenceReady: true, selfId: 'p1', pendingIds: ['p2']
  });
  check('selectLobbyGhostsToRemove: pending ghost not scheduled twice',
    alreadyPending.toRemove.map(p => p.player_id).join(',') === 'p4' &&
    alreadyPending.toCancel.length === 0);

  const returned = selectLobbyGhostsToRemove(players, {
    onlineIds: ['p1', 'p2'], presenceReady: true, selfId: 'p1', pendingIds: ['p2']
  });
  check('selectLobbyGhostsToRemove: returning ghost cancels pending removal',
    returned.toRemove.map(p => p.player_id).join(',') === 'p4' &&
    returned.toCancel.join(',') === 'p2');

  const notReady = selectLobbyGhostsToRemove(players, {
    onlineIds: [], presenceReady: false, selfId: 'p1', pendingIds: []
  });
  check('selectLobbyGhostsToRemove: nothing removed before presence sync',
    notReady.toRemove.length === 0 && notReady.toCancel.length === 0);

  const empty = selectLobbyGhostsToRemove(null, {});
  check('selectLobbyGhostsToRemove: null roster is safe',
    empty.toRemove.length === 0 && empty.toCancel.length === 0);
}

// removeDisconnectedLobbyPlayer: deletes only the ghost's row in the DB.
{
  const client = createFakeClient({
    rooms: [WAITING_ROOM],
    players: [
      { ...ROSTER[0] },
      { ...ROSTER[1] },
      {
        id: 'row-ai', room_id: ROOM_ID, player_id: 'ai-1', player_name: 'AI 1',
        token: 'hat', player_index: 2, is_host: false, is_ai: true,
        is_connected: true, ai_takeover: false
      }
    ]
  });

  await removeDisconnectedLobbyPlayer(ROOM_ID, 'p2', { client });
  check('removeDisconnectedLobbyPlayer: ghost row deleted',
    !client.db.room_players.some(p => p.player_id === 'p2'));
  check('removeDisconnectedLobbyPlayer: host and AI rows untouched',
    client.db.room_players.some(p => p.player_id === 'p1') &&
    client.db.room_players.some(p => p.player_id === 'ai-1'));

  await removeDisconnectedLobbyPlayer(ROOM_ID, 'p2', { client });
  check('removeDisconnectedLobbyPlayer: already-removed row is a no-op',
    client.db.room_players.length === 2);

  const errorClient = {
    from: () => ({
      delete: () => ({
        eq: () => ({
          eq: () => ({
            eq: async () => ({ error: { message: 'delete boom' } })
          })
        })
      })
    })
  };
  let error = null;
  try {
    await removeDisconnectedLobbyPlayer(ROOM_ID, 'p1', { client: errorClient });
  } catch (err) {
    error = err;
  }
  check('removeDisconnectedLobbyPlayer: surfaces delete errors',
    !!error && /delete boom/.test(error.message));
}

// Once the ghost row is gone, a new player can join the waiting room that
// previously reported "Room is full".
{
  const client = createFakeClient({
    rooms: [{ ...WAITING_ROOM, max_players: 2 }],
    players: ROSTER.map(p => ({ ...p, is_connected: true, ai_takeover: false }))
  });
  let error = null;
  try {
    await joinRoom('ABC123', { playerName: 'New', token: 'hat' }, { client, playerId: 'p3' });
  } catch (err) {
    error = err;
  }
  check('joinRoom: ghost still holding seat blocks new player',
    !!error && /full/i.test(error.message));

  // Host frees the seat (lobby ghost removal), the newcomer gets in.
  await removeDisconnectedLobbyPlayer(ROOM_ID, 'p2', { client });
  const result = await joinRoom(
    'ABC123',
    { playerName: 'New', token: 'hat' },
    { client, playerId: 'p3' }
  );
  check('joinRoom: freed seat lets a new player join', result.isRejoin === false);
  check('joinRoom: new player fills the room to max',
    client.db.room_players.length === 2);
}

console.log('\n--- WaitingRoom: seat restore + game_started guard ---');

// Minimal DOM stubs so WaitingRoom can be instantiated headlessly.
function createFakeDom() {
  const ops = [];
  const elements = new Map();
  const makeEl = (id) => {
    const el = {
      id,
      textContent: '',
      innerHTML: '',
      disabled: false,
      classList: {
        add(cls) { ops.push([id, 'add', cls]); },
        remove(cls) { ops.push([id, 'remove', cls]); },
        toggle() { return true; },
        contains() { return false; }
      },
      addEventListener() {},
      querySelectorAll() { return []; },
      querySelector() { return null; }
    };
    elements.set(id, el);
    return el;
  };
  [
    'waiting-room-screen', 'display-room-code', 'room-status', 'waiting-players-list',
    'host-controls', 'ai-difficulty', 'add-ai-btn', 'start-multiplayer-game-btn',
    'leave-room-btn', 'copy-code-btn', 'setup-screen'
  ].forEach(makeEl);
  return { ops, doc: { getElementById: (id) => elements.get(id) || null } };
}

function createWaitingRoom() {
  const fakeDom = createFakeDom();
  const previousDoc = globalThis.document;
  const previousAlert = globalThis.alert;
  const previousStorage = globalThis.localStorage;
  const alerts = [];
  globalThis.document = fakeDom.doc;
  globalThis.alert = (msg) => alerts.push(String(msg));
  globalThis.localStorage = makeFakeStorage({
    monopoly_player_id: 'p2',
    monopoly_player_name: 'Guest',
    monopoly_preferred_token: 'dog'
  });
  const wr = new WaitingRoom();
  return {
    wr,
    ops: fakeDom.ops,
    alerts,
    cleanup() {
      wr.active = false;
      wr.room = null;
      globalThis.document = previousDoc;
      globalThis.alert = previousAlert;
      globalThis.localStorage = previousStorage;
    }
  };
}

const LOBBY_HOST_ROW = {
  id: 'row-1', room_id: ROOM_ID, player_id: 'p1', player_name: 'Host',
  token: 'car', player_index: 0, is_host: true, is_ai: false, is_connected: true
};
const LOBBY_GUEST_OLD_ROW = {
  id: 'row-2', room_id: ROOM_ID, player_id: 'p2', player_name: 'Guest',
  token: 'dog', player_index: 1, is_host: false, is_ai: false, is_connected: false
};
const LOBBY_GUEST_NEW_ROW = { ...LOBBY_GUEST_OLD_ROW, id: 'row-5', is_connected: true };

const flushAsync = () => new Promise(resolve => setImmediate(resolve));

// Case 1: our own row is deleted while the room is still waiting ->
// automatic rejoin with the same name/token, then back into the lobby.
{
  const { wr, alerts, cleanup } = createWaitingRoom();
  try {
    wr.active = true;
    wr.isHost = false;
    wr.room = { id: ROOM_ID, code: 'ABC123', host_id: 'p1', status: 'waiting', max_players: 4 };
    wr.players = [LOBBY_HOST_ROW];
    wr.myLastSeat = { player_name: 'Guest', token: 'dog' };

    const joinCalls = [];
    wr.joinRoomFn = async (code, opts) => {
      joinCalls.push({ code, opts });
      return {
        room: wr.room,
        player: LOBBY_GUEST_NEW_ROW,
        players: [LOBBY_HOST_ROW, LOBBY_GUEST_NEW_ROW],
        isRejoin: false
      };
    };
    const enterCalls = [];
    wr.enterRoom = async (data) => { enterCalls.push(data); };

    await wr.handlePlayerDbChange({ eventType: 'DELETE', old: LOBBY_GUEST_OLD_ROW, new: null });
    await flushAsync();

    check('seat restore: own row DELETE triggers auto-rejoin',
      joinCalls.length === 1 && joinCalls[0].code === 'ABC123');
    check('seat restore: rejoins with the same name and token',
      joinCalls[0].opts.playerName === 'Guest' && joinCalls[0].opts.token === 'dog');
    check('seat restore: lobby re-entered with the fresh seat',
      enterCalls.length === 1 && enterCalls[0].player.player_id === 'p2' &&
      enterCalls[0].isHost === false && enterCalls[0].players.length === 2 &&
      enterCalls[0].isRejoin === false);
    check('seat restore: no alert on success', alerts.length === 0);
    check('seat restore: guard cleared after success', wr.seatRestorePending === false);
  } finally {
    cleanup();
  }
}

// Case 1b: the room filled up meanwhile -> "Room is full" + main menu.
{
  const { wr, ops, alerts, cleanup } = createWaitingRoom();
  try {
    setLastRoomCode('ABC123');
    wr.active = true;
    wr.isHost = false;
    wr.room = { id: ROOM_ID, code: 'ABC123', host_id: 'p1', status: 'waiting', max_players: 4 };
    wr.players = [LOBBY_HOST_ROW, LOBBY_GUEST_OLD_ROW];
    let joinCalls = 0;
    wr.joinRoomFn = async () => { joinCalls++; throw new Error('Room is full'); };

    await wr.handlePlayerDbChange({ eventType: 'DELETE', old: LOBBY_GUEST_OLD_ROW, new: null });
    await flushAsync();
    await flushAsync();

    check('seat restore: full room shows "Room is full"', alerts.includes('Room is full'));
    check('seat restore: full room returns to the main menu',
      wr.active === false && wr.room === null &&
      ops.some(op => op[0] === 'setup-screen' && op[1] === 'add' && op[2] === 'active') &&
      ops.some(op => op[0] === 'waiting-room-screen' && op[1] === 'remove' && op[2] === 'active'));
    check('seat restore: full room keeps the rejoin code', getLastRoomCode() === 'ABC123');
    check('seat restore: full room is terminal (no retries)', joinCalls === 1);
  } finally {
    cleanup();
    clearLastRoomCode();
  }
}

// Case 1c: the room started playing while we were out -> message + main menu.
{
  const { wr, alerts, cleanup } = createWaitingRoom();
  try {
    setLastRoomCode('ABC123');
    wr.active = true;
    wr.isHost = false;
    wr.room = { id: ROOM_ID, code: 'ABC123', host_id: 'p1', status: 'playing', max_players: 4 };
    wr.players = [LOBBY_HOST_ROW];
    let joinCalls = 0;
    wr.joinRoomFn = async () => { joinCalls++; return {}; };

    await wr.handleOwnSeatRemoved();

    check('seat restore: no rejoin once the game already started', joinCalls === 0);
    check('seat restore: explains and exits when the game started',
      alerts.length === 1 && /already started without you/i.test(alerts[0]));
    check('seat restore: game-started exit clears the rejoin code', getLastRoomCode() === null);
  } finally {
    cleanup();
  }
}

// Case 1d: the host is never a seat-restore candidate.
{
  const { wr, cleanup } = createWaitingRoom();
  try {
    wr.active = true;
    wr.isHost = true;
    wr.room = { id: ROOM_ID, code: 'ABC123', host_id: 'p2', status: 'waiting', max_players: 4 };
    let joinCalls = 0;
    wr.joinRoomFn = async () => { joinCalls++; return {}; };

    await wr.handleOwnSeatRemoved();

    check('seat restore: host never auto-rejoins', joinCalls === 0 && wr.active === true);
  } finally {
    cleanup();
  }
}

// Case 1 (missed DELETE): a host roster broadcast without us triggers the
// restore too, using the seat captured from the previous broadcast.
{
  const { wr, cleanup } = createWaitingRoom();
  try {
    wr.active = true;
    wr.isHost = false;
    wr.room = { id: ROOM_ID, code: 'ABC123', host_id: 'p1', status: 'waiting', max_players: 4 };

    // First broadcast still contains us -> captures our last seat.
    wr.onPlayersUpdated({ players: [LOBBY_HOST_ROW, { ...LOBBY_GUEST_OLD_ROW, is_connected: true }] });
    check('playersUpdated: remembers our seat for the restore',
      wr.myLastSeat?.player_name === 'Guest' && wr.myLastSeat?.token === 'dog');

    const joinCalls = [];
    wr.joinRoomFn = async (code, opts) => {
      joinCalls.push({ code, opts });
      return {
        room: wr.room,
        player: LOBBY_GUEST_NEW_ROW,
        players: [LOBBY_HOST_ROW, LOBBY_GUEST_NEW_ROW],
        isRejoin: false
      };
    };
    const enterCalls = [];
    wr.enterRoom = async (data) => { enterCalls.push(data); };

    // Host roster no longer contains us (DELETE was missed while offline).
    wr.onPlayersUpdated({ players: [LOBBY_HOST_ROW] });
    await flushAsync();

    check('playersUpdated: missing seat triggers auto-rejoin',
      joinCalls.length === 1 && joinCalls[0].opts.playerName === 'Guest' &&
      joinCalls[0].opts.token === 'dog');
    check('playersUpdated: lobby re-entered after restore', enterCalls.length === 1);
  } finally {
    cleanup();
  }
}

// Case 2: game_started with a roster that does not include us -> message and
// main menu instead of entering the game without a seat.
{
  const { wr, alerts, cleanup } = createWaitingRoom();
  try {
    setLastRoomCode('ABC123');
    wr.active = true;
    wr.isHost = false;
    wr.room = { id: ROOM_ID, code: 'ABC123', host_id: 'p1', status: 'waiting', max_players: 4 };
    wr.players = [LOBBY_HOST_ROW];
    const started = [];
    const unsub = EventBus.on('multiplayer:startGame', (data) => started.push(data));

    wr.onGameStarted({
      state: { turn: 1 },
      players: [LOBBY_HOST_ROW, { ...LOBBY_GUEST_OLD_ROW, player_id: 'p3' }]
    });
    await flushAsync();

    check('game_started: guest without a seat does not enter the game', started.length === 0);
    check('game_started: guest without a seat gets a message',
      alerts.length === 1 && /started without you/i.test(alerts[0]));
    check('game_started: exits to the main menu and clears rejoin code',
      wr.active === false && wr.room === null && getLastRoomCode() === null);
    unsub();
  } finally {
    cleanup();
    clearLastRoomCode();
  }
}

// Case 2 (control): game_started with us in the roster enters the game.
{
  const { wr, alerts, cleanup } = createWaitingRoom();
  try {
    wr.active = true;
    wr.isHost = false;
    wr.room = { id: ROOM_ID, code: 'ABC123', host_id: 'p1', status: 'waiting', max_players: 4 };
    wr.players = [LOBBY_HOST_ROW, { ...LOBBY_GUEST_OLD_ROW, is_connected: true }];
    const started = [];
    const unsub = EventBus.on('multiplayer:startGame', (data) => started.push(data));

    wr.onGameStarted({ state: { turn: 1 }, players: [LOBBY_HOST_ROW, LOBBY_GUEST_OLD_ROW] });

    check('game_started: guest with a seat enters the game',
      started.length === 1 && started[0].players.length === 2 &&
      started[0].isHost === false && started[0].initialState.turn === 1);
    check('game_started: lobby deactivated after entering', wr.active === false);
    check('game_started: no alert when seated', alerts.length === 0);
    unsub();
  } finally {
    cleanup();
  }
}

console.log('\n--- lobby recovery after realtime reconnect ---');

// RealtimeSync fires onReconnect when the channel re-subscribes after a drop.
// Broadcasts sent while offline are never replayed (the fake channel has no
// backlog), so the recovery DB read is what restores the truth.
{
  const client = createFakeClient({ presence: {}, autoSync: true });
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'p2' });
  try {
    const rs = new RealtimeSync(ROOM_ID, 'ABC123', { client });
    let reconnects = 0;
    rs.onReconnect = () => { reconnects++; };

    await rs.connect(false);
    await flushAsync();
    check('recovery: no onReconnect on the first subscribe', reconnects === 0);

    client.channels[0].emitStatus('CHANNEL_ERROR');
    client.channels[0].emitStatus('SUBSCRIBED');
    await flushAsync();
    check('recovery: onReconnect fires after a drop + re-subscribe', reconnects === 1);

    client.channels[0].emitStatus('SUBSCRIBED');
    await flushAsync();
    check('recovery: every re-subscribe re-fires onReconnect', reconnects === 2);
    check('recovery: reconnect used the injected client',
      client.channels[0].name === 'room:ABC123');
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

// getRoomRecoveryState: null room when deleted, roster otherwise.
{
  const client = createFakeClient({ rooms: [WAITING_ROOM], players: ROSTER });
  const state = await getRoomRecoveryState(ROOM_ID, { client });
  check('getRoomRecoveryState: returns room + roster',
    state.room?.id === ROOM_ID && state.players.length === 2);

  const gone = await getRoomRecoveryState(ROOM_ID, { client: createFakeClient({}) });
  check('getRoomRecoveryState: deleted room comes back as null, not an error',
    gone.room === null && gone.players.length === 0);
}

// Recovery branches. Each starts as a guest in a stale lobby right after the
// realtime channel reconnected.
function createRecoveringLobby() {
  const ctx = createWaitingRoom();
  ctx.wr.active = true;
  ctx.wr.isHost = false;
  ctx.wr.room = { id: ROOM_ID, code: 'ABC123', host_id: 'p1', status: 'waiting', max_players: 4 };
  ctx.wr.presenceReady = true;
  ctx.wr.onlineIds = ['p1'];
  // Stand-in for the reconnected RealtimeSync (enterRoom is stubbed below).
  ctx.wr.realtimeSync = {
    onReconnect: null,
    disconnect: async () => {},
    isPlayerOnline: () => false,
    presenceState: () => ({})
  };
  ctx.enterCalls = [];
  ctx.wr.enterRoom = async (data) => { ctx.enterCalls.push(data); };
  ctx.joinCalls = 0;
  ctx.wr.joinRoomFn = async () => { ctx.joinCalls++; return {}; };
  return ctx;
}

// Case A: waiting + own row exists -> just refresh the list.
{
  const { wr, alerts, enterCalls, joinCalls, cleanup } = createRecoveringLobby();
  try {
    wr.players = [LOBBY_HOST_ROW]; // stale: missed a join while offline
    const freshRoster = [
      LOBBY_HOST_ROW,
      {
        id: 'row-3', room_id: ROOM_ID, player_id: 'p3', player_name: 'Late',
        token: 'hat', player_index: 2, is_host: false, is_ai: false, is_connected: true
      },
      LOBBY_GUEST_OLD_ROW
    ];
    wr.recoveryStateFn = async () => ({ room: { ...wr.room }, players: freshRoster });

    await wr.recoverLobbyAfterReconnect();

    check('recovery: waiting + seated refreshes the lobby list',
      wr.players.length === 3 && wr.players.some(p => p.player_id === 'p3'));
    check('recovery: waiting + seated does not rejoin or alert',
      joinCalls === 0 && enterCalls.length === 0 && alerts.length === 0);
    check('recovery: waiting + seated keeps the lobby active', wr.active === true);
  } finally {
    cleanup();
  }
}

// Case B: waiting + own row missing -> existing seat-restore flow.
{
  const { wr, alerts, enterCalls, cleanup } = createRecoveringLobby();
  try {
    wr.players = [LOBBY_HOST_ROW];
    wr.myLastSeat = { player_name: 'Guest', token: 'dog' };
    wr.recoveryStateFn = async () => ({
      room: { ...wr.room },
      players: [LOBBY_HOST_ROW] // our row was freed while offline
    });
    let rejoinCount = 0;
    wr.joinRoomFn = async () => {
      rejoinCount++;
      return {
        room: wr.room,
        player: LOBBY_GUEST_NEW_ROW,
        players: [LOBBY_HOST_ROW, LOBBY_GUEST_NEW_ROW],
        isRejoin: false
      };
    };

    await wr.recoverLobbyAfterReconnect();

    check('recovery: waiting + freed seat runs the seat-restore flow',
      rejoinCount === 1 && enterCalls.length === 1 &&
      enterCalls[0].player.player_id === 'p2' && enterCalls[0].isRejoin === false);
    check('recovery: waiting + freed seat shows no error', alerts.length === 0);
  } finally {
    cleanup();
  }
}

// Case C: playing + own row exists -> existing snapshot-rejoin flow.
{
  const { wr, alerts, enterCalls, joinCalls, cleanup } = createRecoveringLobby();
  try {
    wr.recoveryStateFn = async () => ({
      room: { id: ROOM_ID, code: 'ABC123', host_id: 'p1', status: 'playing', max_players: 4 },
      players: [LOBBY_HOST_ROW, { ...LOBBY_GUEST_OLD_ROW, is_connected: true }]
    });

    await wr.recoverLobbyAfterReconnect();

    check('recovery: playing + seated uses the snapshot-rejoin flow',
      enterCalls.length === 1 && enterCalls[0].room.status === 'playing' &&
      enterCalls[0].isRejoin === true && enterCalls[0].player.player_id === 'p2' &&
      joinCalls === 0);
    check('recovery: playing + seated shows no error', alerts.length === 0);
  } finally {
    cleanup();
  }
}

// Case D: playing + own row missing -> message + main menu. Routed through
// the onReconnect callback that enterRoom arms on the channel.
{
  const { wr, alerts, cleanup } = createRecoveringLobby();
  try {
    setLastRoomCode('ABC123');
    wr.realtimeSync.onReconnect = () => wr.recoverLobbyAfterReconnect();
    wr.recoveryStateFn = async () => ({
      room: { id: ROOM_ID, code: 'ABC123', host_id: 'p1', status: 'playing', max_players: 4 },
      players: [LOBBY_HOST_ROW] // seat freed, game started without us
    });

    wr.realtimeSync.onReconnect();
    await flushAsync();

    check('recovery: reconnect callback triggers the recovery flow', true);
    check('recovery: playing + freed seat exits with a message',
      alerts.length === 1 && /started without you/i.test(alerts[0]) &&
      wr.active === false && wr.room === null);
    check('recovery: playing + freed seat clears the rejoin code',
      getLastRoomCode() === null);
  } finally {
    cleanup();
    clearLastRoomCode();
  }
}

// Case E: room gone -> message + main menu.
{
  const { wr, alerts, cleanup } = createRecoveringLobby();
  try {
    wr.recoveryStateFn = async () => ({ room: null, players: [] });

    await wr.recoverLobbyAfterReconnect();

    check('recovery: deleted room exits with a message',
      alerts.length === 1 && /no longer exists/i.test(alerts[0]) &&
      wr.active === false && wr.room === null);
  } finally {
    cleanup();
  }
}

// Case F: database unreachable -> stay in the lobby, retry on next reconnect.
{
  const { wr, alerts, cleanup } = createRecoveringLobby();
  try {
    wr.recoveryStateFn = async () => { throw new Error('Failed to fetch'); };

    await wr.recoverLobbyAfterReconnect();

    check('recovery: db failure keeps the lobby alive',
      alerts.length === 0 && wr.active === true && wr.room !== null);
  } finally {
    cleanup();
  }
}

// Guards: host and in-progress rejoin never run the recovery.
{
  const hostCtx = createRecoveringLobby();
  try {
    hostCtx.wr.isHost = true;
    let reads = 0;
    hostCtx.wr.recoveryStateFn = async () => { reads++; return { room: hostCtx.wr.room, players: [] }; };
    await hostCtx.wr.recoverLobbyAfterReconnect();
    check('recovery: host never runs the recovery read', reads === 0);
  } finally {
    hostCtx.cleanup();
  }

  const rejoinCtx = createRecoveringLobby();
  try {
    rejoinCtx.wr.rejoinPending = true;
    let reads = 0;
    rejoinCtx.wr.recoveryStateFn = async () => { reads++; return { room: rejoinCtx.wr.room, players: [] }; };
    await rejoinCtx.wr.recoverLobbyAfterReconnect();
    check('recovery: snapshot rejoin is not interrupted', reads === 0);
  } finally {
    rejoinCtx.cleanup();
  }
}

console.log('\n--- HostWatcher ---');

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();
  return {
    timers,
    setTimeoutFn(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms, cleared: false, fired: false });
      return id;
    },
    clearTimeoutFn(id) {
      const timer = timers.get(id);
      if (timer) timer.cleared = true;
    },
    fireAll() {
      for (const timer of [...timers.values()]) {
        if (!timer.cleared && !timer.fired) {
          timer.fired = true;
          timer.fn();
        }
      }
    },
    activeCount() {
      return [...timers.values()].filter(t => !t.cleared && !t.fired).length;
    },
    lastDelay() {
      const list = [...timers.values()];
      return list.length ? list[list.length - 1].ms : null;
    }
  };
}

{
  const timers = createFakeTimers();
  let lost = 0;
  const watcher = new HostWatcher({
    hostId: 'host-1',
    gracePeriod: 30000,
    onHostLost: () => lost++,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn
  });

  watcher.start({ 'host-1': [{ online: true }] });
  check('HostWatcher: online host schedules no timer',
    timers.activeCount() === 0 && watcher.waiting === false);

  watcher.update({});
  check('HostWatcher: host missing starts grace timer',
    timers.activeCount() === 1 && timers.lastDelay() === 30000 && watcher.waiting === true);

  watcher.update({ 'host-1': [{ online: true }] });
  check('HostWatcher: host returning cancels timer',
    timers.activeCount() === 0 && watcher.waiting === false);
  timers.fireAll();
  check('HostWatcher: cancelled grace period does not fire', lost === 0);

  watcher.update({});
  timers.fireAll();
  check('HostWatcher: grace expiry fires onHostLost once',
    lost === 1 && watcher.lost === true && watcher.active === false);
  watcher.update({});
  timers.fireAll();
  check('HostWatcher: does not fire again after loss', lost === 1);

  // Start with no presence snapshot schedules the grace timer immediately.
  const timers2 = createFakeTimers();
  let lost2 = 0;
  const watcher2 = new HostWatcher({
    hostId: 'host-2',
    gracePeriod: 1234,
    onHostLost: () => lost2++,
    setTimeoutFn: timers2.setTimeoutFn,
    clearTimeoutFn: timers2.clearTimeoutFn
  });
  watcher2.start();
  check('HostWatcher: start without presence starts timer',
    timers2.activeCount() === 1 && timers2.lastDelay() === 1234);
  watcher2.stop();
  timers2.fireAll();
  check('HostWatcher: stop cancels pending timer', lost2 === 0 && watcher2.active === false);

  const timers3 = createFakeTimers();
  let lost3 = 0;
  const noHost = new HostWatcher({
    hostId: null,
    onHostLost: () => lost3++,
    setTimeoutFn: timers3.setTimeoutFn,
    clearTimeoutFn: timers3.clearTimeoutFn
  });
  noHost.start({});
  check('HostWatcher: no host id is inert',
    timers3.activeCount() === 0 && noHost.active === false);

  const timers4 = createFakeTimers();
  const defaultWatcher = new HostWatcher({
    hostId: 'host-4',
    onHostLost: () => {},
    setTimeoutFn: timers4.setTimeoutFn,
    clearTimeoutFn: timers4.clearTimeoutFn
  });
  defaultWatcher.start({});
  check('HostWatcher: default grace period is 30s', timers4.lastDelay() === 30000);
}

console.log('\n--- LastRoom + hostDisconnect ---');

{
  const storage = makeFakeStorage();
  let changed = 0;
  const unsub = EventBus.on('multiplayer:lastRoomChanged', () => changed++);
  check('LastRoom: empty by default', getLastRoomCode(storage) === null);
  setLastRoomCode(' abc123 ', storage);
  check('LastRoom: stores normalized uppercase code', getLastRoomCode(storage) === 'ABC123' && changed === 1);
  setLastRoomCode('ABC123', storage);
  check('LastRoom: setting same code does not re-notify', changed === 1);
  storage.setItem('monopoly_last_room_code', 'bad');
  check('LastRoom: rejects malformed stored code', getLastRoomCode(storage) === null);
  setLastRoomCode('XYZ987', storage);
  check('LastRoom: replaces malformed value', getLastRoomCode(storage) === 'XYZ987' && changed === 2);
  clearLastRoomCode(storage);
  check('LastRoom: clear removes code and notifies', getLastRoomCode(storage) === null && changed === 3);
  clearLastRoomCode(storage);
  check('LastRoom: clearing empty store does not notify', changed === 3);

  const throwingStorage = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
    removeItem() { throw new Error('denied'); }
  };
  check('LastRoom: storage errors are swallowed',
    getLastRoomCode(throwingStorage) === null);
  setLastRoomCode('ABC123', throwingStorage);
  clearLastRoomCode(throwingStorage);
  check('LastRoom: storage write/clear errors are swallowed', true);
  unsub();
}

{
  const globalStore = makeFakeStorage({ monopoly_last_room_code: 'ABC123' });
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = globalStore;
  try {
    const children = [];
    const byId = new Map();
    const doc = {
      body: {
        appendChild(el) {
          children.push(el);
          if (el.id) byId.set(el.id, el);
        }
      },
      createElement(tag) {
        return {
          tagName: tag.toUpperCase(),
          id: '',
          className: '',
          innerHTML: '',
          buttonHandler: null,
          querySelector(selector) {
            const el = this;
            return {
              addEventListener(event, handler) {
                if (event === 'click') el.buttonHandler = handler;
              }
            };
          }
        };
      },
      getElementById(id) { return byId.get(id) || null; }
    };
    let reloads = 0;
    let scheduled = null;
    const win = {
      setTimeout(fn, ms) {
        scheduled = { fn, ms };
        return 1;
      },
      location: { reload() { reloads++; } }
    };

    showHostDisconnectedAndExit({
      doc,
      win,
      reloadDelayMs: 250,
      reload: () => reloads++
    });

    check('hostDisconnect: keeps the last room code for rejoin',
      getLastRoomCode(globalStore) === 'ABC123');
    check('hostDisconnect: shows overlay',
      children.length === 1 &&
      children[0].id === 'host-disconnected-overlay' &&
      children[0].innerHTML.includes('Host disconnected') &&
      children[0].innerHTML.includes('Rejoin last game'));
    check('hostDisconnect: schedules return to main menu', scheduled?.ms === 250);
    scheduled.fn();
    check('hostDisconnect: timer triggers reload', reloads === 1);
    children[0].buttonHandler?.();
    check('hostDisconnect: button triggers reload', reloads === 2);
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- GameState snapshot event log ---');

{
  const taxState = newGame();
  taxState.players[0].money = 1000;
  taxState.handleTax(taxState.players[0], BOARD_SPACES[4]);
  const taxRecord = taxState.recentEvents[0];
  check('GameState: tax recorded in snapshot log',
    !!taxRecord && taxRecord.event === 'tax:paid' &&
    taxRecord.data.player === 0 && taxRecord.data.amount === 200 &&
    taxState.eventSeq === 1);

  const rentState = newGame();
  rentState.propertyManager.setOwner(1, rentState.players[1].id);
  const rentBefore = rentState.players[0].money;
  rentState.payRent(rentState.players[0], rentState.players[1].id, 20, BOARD_SPACES[1]);
  const rentRecord = rentState.recentEvents[0];
  check('GameState: rent recorded in snapshot log',
    !!rentRecord && rentRecord.event === 'rent:paid' &&
    rentRecord.data.payer === 0 && rentRecord.data.owner === 1 &&
    rentRecord.data.amount === 20 &&
    rentState.players[0].money === rentBefore - 20);

  const chanceState = newGame();
  chanceState.players[0].money = 1000;
  chanceState.handleChance(chanceState.players[0]);
  const chanceRecord = chanceState.recentEvents.find(r => r.event === 'card:drawn');
  check('GameState: chance card recorded with type + card copy',
    !!chanceRecord && chanceRecord.data.type === 'chance' &&
    chanceRecord.data.playerId === 0 &&
    typeof chanceRecord.data.card?.text === 'string');
  const chestState = newGame();
  chestState.players[0].money = 1000;
  chestState.handleCommunityChest(chestState.players[0]);
  const chestRecord = chestState.recentEvents.find(r => r.event === 'card:drawn');
  check('GameState: community chest card recorded with type',
    !!chestRecord && chestRecord.data.type === 'communityChest' &&
    chestRecord.data.playerId === 0);

  const bankruptState = newGame();
  bankruptState.players[0].money = 50;
  bankruptState.propertyManager.setOwner(1, bankruptState.players[0].id);
  bankruptState.players[0].addProperty(1);
  bankruptState.declareBankruptcy(bankruptState.players[0], bankruptState.players[1]);
  const bankruptRecord = bankruptState.recentEvents.find(r => r.event === 'player:bankrupt');
  check('GameState: bankruptcy recorded with creditor',
    !!bankruptRecord && bankruptRecord.data.player === 0 &&
    bankruptRecord.data.creditor === 1);

  const capState = newGame();
  for (let i = 0; i < 105; i++) {
    capState.recordSnapshotEvent('tax:paid', { player: 0, amount: i });
  }
  check('GameState: snapshot event log capped at 100 newest',
    capState.recentEvents.length === 100 &&
    capState.recentEvents[0].id === 6 &&
    capState.recentEvents[99].id === 105 &&
    capState.eventSeq === 105);
  capState.initGame([
    { token: 'car', name: 'A', type: 'human' },
    { token: 'dog', name: 'B', type: 'remote' }
  ]);
  check('GameState: initGame resets event log',
    capState.recentEvents.length === 0 && capState.eventSeq === 0);

  const source = newGame();
  source.players[0].money = 1000;
  source.handleTax(source.players[0], BOARD_SPACES[4]);
  const json = source.toJSON();
  check('GameState: toJSON includes eventSeq + recentEvents',
    json.eventSeq === 1 && json.recentEvents.length === 1 &&
    json.recentEvents[0].event === 'tax:paid');
  const restored = new GameState();
  restored.fromJSON(json);
  check('GameState: fromJSON restores events + seq',
    restored.recentEvents.length === 1 && restored.eventSeq === 1 &&
    restored.recentEvents[0].data.amount === 200);
  const continued = restored.recordSnapshotEvent('tax:paid', { player: 0, amount: 1 });
  check('GameState: restored eventSeq continues monotonically', continued.id === 2);

  const legacy = source.toJSON();
  delete legacy.recentEvents;
  delete legacy.eventSeq;
  const legacyRestored = new GameState();
  legacyRestored.fromJSON(legacy);
  check('GameState: legacy snapshot without log restores cleanly',
    legacyRestored.recentEvents.length === 0 && legacyRestored.eventSeq === 0);

  const taxResolved = resolveSnapshotEvent(restored, restored.recentEvents[0]);
  check('GameState + resolveSnapshotEvent: restored event resolves live player',
    taxResolved?.event === 'tax:paid' &&
    taxResolved.data.player === restored.players[0] &&
    taxResolved.data.amount === 200);
}

console.log('\n--- ClientController snapshot replay + pending Roll Dice gating ---');

{
  const storage = makeFakeStorage({ monopoly_player_id: 'net-local' });
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = storage;

  const hostState = newGame(['Host', 'Guest'], ['human', 'remote']);
  hostState.players[0].money = 1000;
  hostState.handleTax(hostState.players[0], BOARD_SPACES[4]); // id 1 (old history)

  const gc = {
    gameState: new GameState(),
    propertyPanel: null,
    propertyPopup: {
      popup: { classList: { contains: () => true } },
      hide() {}
    },
    jailModal: { show() {}, hide() {} },
    debtModal: { isActive: false, show() {}, hide() {} },
    auctionModal: { show() {}, hide() {} },
    hud: {
      currentPlayer: null,
      renders: [],
      renderTurnPanel(player, phase, options) {
        this.renders.push({ player, phase, pendingDecision: options?.pendingDecision ?? null });
      }
    },
    syncLoadedVisuals() {}
  };
  const realtimeSync = { onStateUpdate: null, onGameStarted: null };

  const emitted = [];
  const auctionTurns = [];
  const unsubs = [
    EventBus.on('card:drawn', data => emitted.push({ type: 'card', data })),
    EventBus.on('rent:paid', data => emitted.push({ type: 'rent', data })),
    EventBus.on('tax:paid', data => emitted.push({ type: 'tax', data })),
    EventBus.on('player:bankrupt', data => emitted.push({ type: 'bankrupt', data })),
    EventBus.on('auction:turn', data => auctionTurns.push(data))
  ];

  try {
    const cc = new ClientController('room-1', realtimeSync);
    cc.initialize(gc, [
      { player_id: 'net-host', player_index: 0 },
      { player_id: 'net-local', player_index: 1 }
    ]);
    check('ClientController: finds local seat index', cc.localPlayerIndex === 1);

    // Initial rejoin snapshot: existing event history is not replayed.
    gc.gameState.fromJSON(hostState.toJSON());
    gc.gameState.applyLocalSeat(1);
    cc.syncInitialState();
    check('ClientController: initial snapshot skips pre-existing history',
      emitted.length === 0 && cc.lastEventId === 1);

    // A new card event shows once, even if later snapshots carry it again.
    hostState.recordSnapshotEvent('card:drawn', {
      playerId: 1,
      card: { id: 'test-card', text: 'Test card text' },
      type: 'chance'
    });
    const cardSnapshot = hostState.toJSON();
    cc._loadState(cardSnapshot);
    check('ClientController: new card event replayed once',
      emitted.length === 1 && emitted[0].type === 'card' &&
      emitted[0].data.card.id === 'test-card' &&
      emitted[0].data.player.id === 1 && emitted[0].data.player.isHuman() === true &&
      emitted[0].data.type === 'chance');
    cc._loadState(cardSnapshot);
    check('ClientController: repeated snapshot does not re-show card', emitted.length === 1);

    // Rent / tax / bankruptcy notices are replayed once in order.
    hostState.recordSnapshotEvent('rent:paid', {
      payer: 1, owner: 0, amount: 25, spaceName: 'Mediterranean Avenue'
    });
    hostState.recordSnapshotEvent('tax:paid', {
      player: 1, amount: 200, spaceName: 'Income Tax'
    });
    hostState.recordSnapshotEvent('player:bankrupt', {
      player: 0, creditor: 1
    });
    const noticeSnapshot = hostState.toJSON();
    cc._loadState(noticeSnapshot);
    check('ClientController: rent/tax/bankruptcy notices replayed in order',
      emitted.map(e => e.type).join(',') === 'card,rent,tax,bankrupt');
    const rentEvent = emitted.find(e => e.type === 'rent');
    const taxEvent = emitted.find(e => e.type === 'tax');
    const bankruptEvent = emitted.find(e => e.type === 'bankrupt');
    check('ClientController: notices resolve to live players',
      rentEvent?.data.payer.id === 1 && rentEvent?.data.owner.id === 0 &&
      taxEvent?.data.player.id === 1 && taxEvent?.data.amount === 200 &&
      bankruptEvent?.data.player.id === 0 && bankruptEvent?.data.creditor.id === 1);
    cc._loadState(noticeSnapshot);
    check('ClientController: same snapshot does not duplicate notices', emitted.length === 4);

    hostState.recordSnapshotEvent('tax:paid', {
      player: 1, amount: 10, spaceName: 'Luxury Tax'
    });
    cc._loadState(hostState.toJSON());
    check('ClientController: only unseen event replayed on next snapshot',
      emitted.length === 5 && emitted[4].type === 'tax' && emitted[4].data.amount === 10);

    // Pending buy decision disables Roll Dice/End Turn in the HUD.
    hostState.currentPlayerIndex = 1;
    hostState.turnPhase = TURN_PHASES.ACTION;
    hostState.players[1].position = 1;
    hostState.pendingDebts = [];
    cc._loadState(hostState.toJSON());
    check('ClientController: buy decision passed to HUD as pending',
      gc.hud.renders[gc.hud.renders.length - 1].pendingDecision === 'buy');

    // Pending debt decision also disables Roll Dice/End Turn.
    hostState.turnPhase = TURN_PHASES.PRE_ROLL;
    hostState.pendingDebts = [{
      player: hostState.players[1], amount: 150, creditor: null, reason: 'Test debt'
    }];
    cc._loadState(hostState.toJSON());
    check('ClientController: debt decision passed to HUD as pending',
      gc.hud.renders[gc.hud.renders.length - 1].pendingDecision === 'debt');

    // After the decision is resolved the HUD gets no pending decision.
    hostState.pendingDebts = [];
    hostState.turnPhase = TURN_PHASES.PRE_ROLL;
    hostState.players[1].position = 0;
    cc._loadState(hostState.toJSON());
    check('ClientController: resolved decision clears pending flag',
      gc.hud.renders[gc.hud.renders.length - 1].pendingDecision === null);

    // Auction rejoin race: a stale AI-takeover snapshot shows the local seat
    // as AI; once the host hands the seat back the bid prompt must refresh.
    hostState.players[1].type = 'ai_medium';
    hostState.turnPhase = TURN_PHASES.AUCTION;
    hostState.auction.isActive = true;
    hostState.auction.propertyPosition = 3;
    hostState.auction.currentBid = 0;
    hostState.auction.currentBidder = hostState.players[0];
    hostState.auction.participants = [hostState.players[0], hostState.players[1]];
    hostState.auction.passedPlayers = new Set();
    cc._loadState(hostState.toJSON());
    check('ClientController: auction prompt emitted for stale AI seat',
      auctionTurns.length === 1 && auctionTurns[0].player.isAI() === true);
    hostState.players[1].type = 'remote';
    cc._loadState(hostState.toJSON());
    check('ClientController: auction prompt refreshes when seat returns to human',
      auctionTurns.length === 2 && auctionTurns[1].player.isHuman() === true &&
      auctionTurns[1].position === 3);
    hostState.auction.isActive = false;

    // Closing a card on a client is display-only (never runs host turn logic).
    check('ClientController: client card acknowledgment is display-only',
      shouldProcessCardAcknowledgment({ isMultiplayer: true, isHost: false }) === false);
  } finally {
    unsubs.forEach(unsub => unsub());
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- in-game reconnect sync (turn deadlock fix) ---');

// Client direction: when the game starts, ClientController replaces the
// waiting room's onReconnect with "ask the host for a fresh snapshot".
{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'net-local' });
  try {
    const realtimeSync = {
      onStateUpdate: null,
      onGameStarted: null,
      onReconnect: null,
      requestStateCalls: 0,
      requestState() { this.requestStateCalls++; }
    };
    const lobbyHandler = () => {}; // what WaitingRoom.enterRoom arms
    realtimeSync.onReconnect = lobbyHandler;

    const gc = { gameState: newGame(['Host', 'Guest'], ['human', 'remote']) };
    const cc = new ClientController('room-1', realtimeSync);
    cc.initialize(gc, [
      { player_id: 'net-host', player_index: 0 },
      { player_id: 'net-local', player_index: 1 }
    ]);

    check('reconnect (client): game start replaces the lobby handler',
      typeof realtimeSync.onReconnect === 'function' &&
      realtimeSync.onReconnect !== lobbyHandler);

    // The turn passed to us while offline: reconnecting must pull the
    // host's snapshot (the state_update that announced our turn is gone).
    realtimeSync.onReconnect();
    check('reconnect (client): asks the host for a fresh snapshot',
      realtimeSync.requestStateCalls === 1);

    cc.destroy();
    check('reconnect (client): destroy clears the handler',
      realtimeSync.onReconnect === null);
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

// Host direction: when the game starts, HostController replaces the waiting
// room's onReconnect with "re-broadcast the authoritative state".
{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'net-host' });
  try {
    const realtimeSync = {
      onPlayerAction: null,
      onStateRequest: null,
      onReconnect: null,
      broadcasts: [],
      broadcastState(state) { this.broadcasts.push(state); }
    };
    const lobbyHandler = () => {};
    realtimeSync.onReconnect = lobbyHandler;

    const hc = new HostController('room-1', realtimeSync, {
      onAITakeover: null,
      onPlayerReconnected: null
    });
    hc._setupGameEventListeners = () => {}; // keep the shared EventBus clean
    hc.saveTimer = true; // skip the throttled crash-recovery DB write
    hc.initialize({ gameState: newGame(['Host', 'Guest'], ['human', 'remote']) }, [
      { player_id: 'net-host', player_index: 0 },
      { player_id: 'net-guest', player_index: 1 }
    ]);

    check('reconnect (host): game start replaces the lobby handler',
      typeof realtimeSync.onReconnect === 'function' &&
      realtimeSync.onReconnect !== lobbyHandler);

    // The host's channel dropped right after it passed the turn: reconnecting
    // must re-broadcast so the guest (who missed the update) catches up.
    realtimeSync.onReconnect();
    check('reconnect (host): broadcasts the current state',
      realtimeSync.broadcasts.length === 1 &&
      Array.isArray(realtimeSync.broadcasts[0].players) &&
      realtimeSync.broadcasts[0].players.length === 2);

    hc.destroy();
    check('reconnect (host): destroy clears the handler',
      realtimeSync.onReconnect === null &&
      realtimeSync.onStateRequest === null);
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- reconnect reopens lost pending prompts ---');

// The reconnect handler must clear the once-per-landing prompt guards BEFORE
// asking for the snapshot, so a buy/auction answer lost in the blackout can
// be asked again.
{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'net-local' });
  try {
    let keysAtRequest = null;
    const realtimeSync = {
      onStateUpdate: null,
      onGameStarted: null,
      onReconnect: null,
      requestStateCalls: 0,
      requestState() {
        this.requestStateCalls++;
        keysAtRequest = {
          unowned: cc.unownedPromptKey,
          auction: cc.auctionKey
        };
      }
    };
    const cc = new ClientController('room-1', realtimeSync);
    cc.initialize({ gameState: newGame() }, [{ player_id: 'net-local', player_index: 0 }]);

    // Prompt guards left over from before the connection dropped.
    cc.unownedPromptKey = '3:1';
    cc.auctionKey = '19:1:100:human';

    realtimeSync.onReconnect();

    check('reconnect: prompts guards cleared before the snapshot request',
      keysAtRequest.unowned === null && keysAtRequest.auction === null);
    check('reconnect: snapshot requested exactly once',
      realtimeSync.requestStateCalls === 1);
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

// End to end: the guest pressed Buy while offline, the action never reached
// the host, and the reconnect snapshot still shows the pending decision ->
// the buy popup must reopen and Roll Dice must stay gated on it.
{
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_player_id: 'net-local' });
  try {
    const gs = newGame(['Host', 'Guest'], ['human', 'remote']);
    gs.applyLocalSeat(1);
    gs.currentPlayerIndex = 1;
    gs.turnPhase = TURN_PHASES.ACTION;
    gs.players[1].position = 1; // Mediterranean Avenue, unowned

    const gc = {
      gameState: gs,
      propertyPanel: null,
      propertyPopup: { popup: { classList: { contains: () => true } }, hide() {} },
      jailModal: { show() {}, hide() {} },
      debtModal: { isActive: false, show() {}, hide() {} },
      auctionModal: { show() {}, hide() {} },
      hud: {
        renders: [],
        renderTurnPanel(player, phase, options) {
          this.renders.push({ player, phase, pendingDecision: options?.pendingDecision ?? null });
        }
      },
      syncLoadedVisuals() {}
    };
    const realtimeSync = {
      onStateUpdate: null,
      onGameStarted: null,
      onReconnect: null,
      requestState() {}
    };

    const cc = new ClientController('room-1', realtimeSync);
    cc.initialize(gc, [
      { player_id: 'net-host', player_index: 0 },
      { player_id: 'net-local', player_index: 1 }
    ]);
    cc.syncInitialState();

    // The popup was shown before the connection dropped, so the guard is set.
    cc.unownedPromptKey = `${gs.turnNumber}:1`;

    const unownedEvents = [];
    const unsub = EventBus.on('property:unowned', (data) => unownedEvents.push(data));
    try {
      realtimeSync.onReconnect(); // clears the guards + requests the snapshot
      realtimeSync.onStateUpdate({ state: gs.toJSON() }); // host snapshot: buy still pending

      check('reconnect: pending buy prompt reopens after a lost action',
        unownedEvents.length === 1 && unownedEvents[0].player.id === 1 &&
        unownedEvents[0].space.name === 'Mediterranean Avenue' &&
        unownedEvents[0].price === 60);
      check('reconnect: roll dice stays gated on the reopened buy decision',
        gc.hud.renders[gc.hud.renders.length - 1].pendingDecision === 'buy');
    } finally {
      unsub();
    }
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

console.log('\n--- board notices reach clients via the snapshot event log ---');

// Host-side actions record player-visible notices (buys, jail, GO salary,
// buildings, mortgages) so clients can replay them as toasts.
{
  const hostState = newGame(['Host', 'Guest'], ['human', 'remote']);
  const pm = hostState.propertyManager;
  const host = hostState.players[0];

  hostState.currentPlayerIndex = 0;
  hostState.buyProperty(1);            // buy Mediterranean ($60)
  hostState.buyProperty(3);            // buy Baltic - brown group complete
  hostState.buyHouse(1);               // build a house
  hostState.mortgageProperty(1);       // blocked (house) -> sell then mortgage
  hostState.sellHouse(1);
  hostState.mortgageProperty(1);
  hostState.players[0].position = 39;
  hostState.movePlayer(hostState.players[0], 1); // pass GO, land on GO (no card draw)
  hostState.players[0].position = 39;
  hostState.executeMoveCard(hostState.players[0], { type: 'move', destination: 5, text: 'test' });
  hostState.payJailBail();             // not in jail -> false, no record
  host.goToJail();
  hostState.sendToJail(host);          // direct send
  hostState.payJailBail();             // pay $50 bail

  const events = hostState.recentEvents.map(r => r.event);
  check('notices recorded: buy', events.includes('property:bought'));
  check('notices recorded: house built and sold',
    events.includes('house:built') && events.includes('house:sold'));
  check('notices recorded: mortgage', events.includes('property:mortgaged'));
  check('notices recorded: pass GO (roll and card)', 
    events.filter(e => e === 'player:passedGo').length === 2);
  check('notices recorded: jail in and out',
    events.includes('player:sentToJail') && events.includes('player:leftJail'));
  check('no record when bail was impossible', 
    hostState.recentEvents.filter(r => r.event === 'player:leftJail').length === 1);

  // Resolve into game:notice toasts with live player names
  const record = (event) => hostState.recentEvents.find(r => r.event === event);
  const bought = resolveSnapshotEvent(hostState, record('property:bought'));
  check('buy notice resolves to text',
    bought?.event === 'game:notice' &&
    bought.data.message === 'Host bought Mediterranean Avenue!');
  const go = resolveSnapshotEvent(hostState, record('player:passedGo'));
  check('pass GO notice resolves to text',
    go?.event === 'game:notice' && go.data.message === 'Host passed GO! Collect $200');
  const jailIn = resolveSnapshotEvent(hostState, record('player:sentToJail'));
  check('jail notice resolves to text',
    jailIn?.event === 'game:notice' && jailIn.data.message === 'Host was sent to Jail!');
  const jailOut = resolveSnapshotEvent(hostState, record('player:leftJail'));
  check('bail notice resolves to text',
    jailOut?.event === 'game:notice' && jailOut.data.message === 'Host paid $50 bail');
  const built = resolveSnapshotEvent(hostState, record('house:built'));
  check('build notice resolves to text',
    built?.event === 'game:notice' && built.data.message === 'Host built a house on Mediterranean Avenue');
  const mortgaged = resolveSnapshotEvent(hostState, record('property:mortgaged'));
  check('mortgage notice resolves to text',
    mortgaged?.event === 'game:notice' && mortgaged.data.message === 'Host mortgaged Mediterranean Avenue');

  // An auction win is a bought record with the winning price
  const auctionWin = { id: 999, event: 'property:bought', data: { player: 1, position: 5, price: 120, viaAuction: true } };
  const winNotice = resolveSnapshotEvent(hostState, auctionWin);
  check('auction win notice includes the price',
    winNotice?.event === 'game:notice' &&
    winNotice.data.message === 'Guest won Reading Railroad at auction for $120');

  // Records referencing gone players resolve to null (never crash)
  const stale = resolveSnapshotEvent(hostState, { id: 1000, event: 'property:bought', data: { player: 42, position: 1 } });
  check('stale player reference resolves to null', stale === null);
}

console.log('\n--- clients replay dice and movement animations from snapshots ---');

{
  const hostState = newGame(['Host', 'Guest'], ['human', 'remote']);
  const host = hostState.players[0];

  // A normal roll records the dice and the movement
  hostState.currentPlayerIndex = 0;
  hostState.turnPhase = TURN_PHASES.PRE_ROLL;
  host.position = 0;
  const roll = hostState.rollDice();
  const events = hostState.recentEvents.map(r => r.event);
  check('roll records dice', events.includes('dice:rolled'));
  check('roll records movement', events.includes('player:moved'));
  const diceRecord = hostState.recentEvents.find(r => r.event === 'dice:rolled');
  check('dice record is plain data',
    diceRecord.data.playerId === 0 &&
    diceRecord.data.die1 === roll.die1 && diceRecord.data.die2 === roll.die2);
  const moveRecord = hostState.recentEvents.find(r => r.event === 'player:moved');
  check('movement record is plain data',
    moveRecord.data.playerId === 0 &&
    moveRecord.data.from === 0 &&
    // the roll move always ends on the rolled total; a follow-up card move
    // may exist after it, so assert the record, not the final position
    moveRecord.data.to === roll.total &&
    moveRecord.data.spaces === roll.total);

  // A card move records its movement too
  host.position = 39;
  hostState.executeMoveCard(host, { type: 'move', destination: 5, text: 'test' });
  const cardMove = hostState.recentEvents.filter(r => r.event === 'player:moved').pop();
  check('card move records movement',
    cardMove.data.from === 39 && cardMove.data.to === 5 && cardMove.data.spaces === 6);

  // A client replaying a snapshot with a new movement record animates it
  const storage = makeFakeStorage({ monopoly_player_id: 'net-guest' });
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = storage;
  try {
    const guestState = newGame(['Host', 'Guest'], ['remote', 'human']);
    guestState.applyLocalSeat(1);

    const teleports = [];
    const walks = [];
    const diceRolls = [];
    const gc = {
      gameState: guestState,
      propertyPanel: null,
      propertyPopup: { popup: { classList: { contains: () => true } }, hide() {} },
      jailModal: { show() {}, hide() {} },
      debtModal: { isActive: false, show() {}, hide() {} },
      auctionModal: { show() {}, hide() {} },
      hud: {
        renderTurnPanel() {},
        startDiceRollAnimation() {},
        stopDiceRollAnimation() {},
        updateDiceDisplay(d1, d2) { diceRolls.push({ display: [d1, d2] }); }
      },
      tokenRenderer: {
        setTokenPosition(playerId, position) { teleports.push({ playerId, position }); },
        animateMove(data) { walks.push({ playerId: data.player.id, from: data.from, to: data.to, spaces: data.spaces }); }
      },
      diceRenderer: {
        roll(v1, v2, cb) { diceRolls.push({ rolled: [v1, v2] }); if (cb) cb(); }
      },
      syncLoadedVisuals(skip) {
        this.gameState.players.forEach(p => {
          if (skip && skip.has(p.id)) return;
          this.tokenRenderer.setTokenPosition(p.id, p.position);
        });
      },
      syncTradeModalFromState() {}
    };
    const realtimeSync = { onStateUpdate: null, onGameStarted: null, onReconnect: null, requestState() {} };
    const cc = new ClientController('room-1', realtimeSync);
    cc.initialize(gc, [
      { player_id: 'net-host', player_index: 0 },
      { player_id: 'net-guest', player_index: 1 }
    ]);
    cc.syncInitialState(); // baseline: existing history marked seen

    // The host rolls and moves: the new snapshot carries the records
    const snapshot = hostState.toJSON();
    const moveCount = snapshot.recentEvents.filter(r => r.event === 'player:moved').length;
    const settleTeleports = [];
    teleports.length = 0; walks.length = 0; diceRolls.length = 0;
    // Track only the setteleports that syncLoadedVisuals performs (the walk
    // itself also calls setTokenPosition to start from the origin space)
    const realTokenRenderer = gc.tokenRenderer;
    gc.tokenRenderer = {
      ...realTokenRenderer,
      setTokenPosition(playerId, position) { /* walk origins land here */ }
    };
    gc.syncLoadedVisuals = function(skip) {
      this.gameState.players.forEach(p => {
        if (skip && skip.has(p.id)) return;
        settleTeleports.push({ playerId: p.id, position: p.position });
      });
    };
    cc._loadState(snapshot);

    check('moving token is not teleported over its walk',
      !settleTeleports.some(t => t.playerId === 0));
    check('other tokens still settle to the snapshot positions',
      settleTeleports.some(t => t.playerId === 1));
    check('every movement record is replayed as a walk',
      walks.length === moveCount &&
      walks[0].playerId === 0 && walks[0].from === moveRecord.data.from &&
      walks[0].to === moveRecord.data.to && walks[0].spaces === moveRecord.data.spaces);
    check('dice roll is replayed on the 3D renderer',
      diceRolls.some(d => d.rolled && d.rolled[0] === roll.die1 && d.rolled[1] === roll.die2));
    check('dice display settles on the result',
      diceRolls.some(d => d.display && d.display[0] === roll.die1 && d.display[1] === roll.die2));
    gc.tokenRenderer = realTokenRenderer;
    gc.syncLoadedVisuals = function(skip) { // restore the counting stub
      this.gameState.players.forEach(p => {
        if (skip && skip.has(p.id)) return;
        this.tokenRenderer.setTokenPosition(p.id, p.position);
      });
    };

    // Replaying the same snapshot must not animate anything again
    const walksBefore = walks.length;
    const diceBefore = diceRolls.length;
    cc._loadState(snapshot);
    check('same snapshot does not re-animate',
      walks.length === walksBefore && diceRolls.length === diceBefore);

    // A rejoining client (fresh baseline) teleports without animations
    const cc2 = new ClientController('room-1', realtimeSync);
    cc2.initialize(gc, [
      { player_id: 'net-host', player_index: 0 },
      { player_id: 'net-guest', player_index: 1 }
    ]);
    teleports.length = 0; walks.length = 0; diceRolls.length = 0;
    cc2._loadState(snapshot);
    cc2.syncInitialState();
    check('rejoin teleports instead of animating old history',
      teleports.some(t => t.playerId === 0) && walks.length === 0);
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
