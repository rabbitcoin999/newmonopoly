// Pure helpers shared by the multiplayer client/network code.
// Kept DOM-free so the headless test suite can exercise them directly.

import { BOARD_SPACES } from '../core/Board.js';
import { PLAYER_TYPES, TURN_PHASES, GO_SALARY, FAST_MODE } from '../utils/Constants.js';

/** True when a Supabase presence key currently has at least one live meta. */
export function isPresenceOnline(presenceState, playerId) {
  if (!presenceState || !playerId) return false;
  const entries = presenceState[playerId];
  if (Array.isArray(entries)) return entries.length > 0;
  return !!entries;
}

/** All presence keys that currently hold a live connection. */
export function getOnlinePresenceIds(presenceState) {
  if (!presenceState) return [];
  return Object.keys(presenceState).filter(id => isPresenceOnline(presenceState, id));
}

/**
 * The local human's own seat type when the host gives a taken-over seat back.
 */
export function restoredSeatType(playerIndex, localPlayerIndex) {
  return playerIndex === localPlayerIndex
    ? PLAYER_TYPES.HUMAN
    : PLAYER_TYPES.REMOTE;
}

/**
 * Which blocking decision is waiting for the local human, if any.
 * Used by clients to disable Roll Dice while a buy/auction/debt/jail prompt
 * is still waiting for an answer, and while the local player's own trade
 * offer is waiting for a response (they may not roll or end the turn).
 * @returns {'buy'|'auction'|'debt'|'jail'|'trade'|null}
 */
export function getPendingDecisionForLocal(gameState, localPlayerIndex) {
  if (!gameState || localPlayerIndex === null || localPlayerIndex === undefined) return null;
  const local = gameState.players?.[localPlayerIndex];
  if (!local || local.isBankrupt) return null;

  // A debt (even one owed during somebody else's turn) is always answered
  // from the debt modal before the local player can roll or act.
  const debt = gameState.pendingDebts?.[0] || gameState.pendingDebt || null;
  if (debt && debt.player && debt.player.id === local.id) return 'debt';

  const current = typeof gameState.getCurrentPlayer === 'function'
    ? gameState.getCurrentPlayer()
    : gameState.players?.[gameState.currentPlayerIndex];
  if (!current || current.id !== local.id) return null;

  if (gameState.turnPhase === TURN_PHASES.ACTION) {
    const property = gameState.propertyManager?.getProperty(local.position);
    const space = BOARD_SPACES[local.position];
    if (property && property.owner == null && space?.price) return 'buy';
  }

  // While this player's own trade offer is on the table they cannot roll or
  // end the turn (the host blocks both actions too)
  if (gameState.pendingTrade && gameState.pendingTrade.fromPlayer === local.id) {
    return 'trade';
  }

  if (gameState.turnPhase === TURN_PHASES.AUCTION && gameState.auction?.isActive) {
    return 'auction';
  }

  // The jail dialog has its own Roll for Doubles button; the HUD roll button
  // behind it must not look usable.
  if (local.inJail && gameState.turnPhase === TURN_PHASES.PRE_ROLL) {
    return 'jail';
  }

  return null;
}

/**
 * Map a serialized GameState notice to the local event HUD/AudioManager
 * already listens to. Returns null when the referenced players are gone.
 */
export function resolveNoticeEvent(gameState, notice) {
  if (!gameState || !notice) return null;
  const byId = (id) => gameState.players.find(p => p.id === id) || null;

  switch (notice.type) {
    case 'rent': {
      const payer = byId(notice.payer);
      const owner = byId(notice.owner);
      if (!payer || !owner) return null;
      return {
        event: 'rent:paid',
        data: {
          payer,
          owner,
          amount: notice.amount,
          space: { name: notice.spaceName || 'Property' }
        }
      };
    }
    case 'tax': {
      const player = byId(notice.player);
      if (!player) return null;
      return {
        event: 'tax:paid',
        data: {
          player,
          amount: notice.amount,
          space: { name: notice.spaceName || 'Tax' }
        }
      };
    }
    case 'bankrupt': {
      const player = byId(notice.player);
      if (!player) return null;
      return {
        event: 'player:bankrupt',
        data: {
          player,
          creditor: notice.creditor != null ? byId(notice.creditor) : null
        }
      };
    }
    default:
      return null;
  }
}

/**
 * Only the authoritative host's own card popup may advance the turn.
 * A client's popup (or any snapshot-driven card display) is display-only.
 */
export function shouldProcessCardAcknowledgment({ isMultiplayer = false, isHost = false, displayOnly = false } = {}) {
  if (displayOnly) return false;
  if (isMultiplayer && !isHost) return false;
  return true;
}

/**
 * Turn a recorded GameState snapshot event into the local event HUD,
 * CardPopup and AudioManager already listen to. Works on the restored client
 * GameState so players are live Player instances with isHuman()/isRemote().
 */
export function resolveSnapshotEvent(gameState, record) {
  if (!gameState || !record || !record.data) return null;
  const data = record.data;

  if (record.event === 'card:drawn') {
    const player = gameState.players.find(p => p.id === data.playerId) || null;
    if (!player || !data.card) return null;
    return {
      event: 'card:drawn',
      data: {
        player,
        card: { ...data.card },
        type: data.type || 'chance'
      }
    };
  }

  if (record.event === 'rent:paid') {
    return resolveNoticeEvent(gameState, {
      type: 'rent',
      payer: data.payer,
      owner: data.owner,
      amount: data.amount,
      spaceName: data.spaceName
    });
  }

  if (record.event === 'tax:paid') {
    return resolveNoticeEvent(gameState, {
      type: 'tax',
      player: data.player,
      amount: data.amount,
      spaceName: data.spaceName
    });
  }

  if (record.event === 'player:bankrupt') {
    return resolveNoticeEvent(gameState, {
      type: 'bankrupt',
      player: data.player,
      creditor: data.creditor
    });
  }

  // Random round events (Fast Mode): replayed as the original event so the
  // toast + HUD badge logic runs on clients exactly like on the host
  if (record.event === 'roundEvent:started') {
    if (!data.type) return null;
    return {
      event: 'roundEvent:started',
      data: { type: data.type, round: Number(data.round) || 0 }
    };
  }

  // Trade notices: display-only toasts (the actionable UI is rebuilt from the
  // snapshot's pendingTrade, so these are safe to show to everyone once)
  if (record.event === 'trade:proposed' || record.event === 'trade:resolved') {
    const from = gameState.players.find(p => p.id === data.from) || null;
    const to = gameState.players.find(p => p.id === data.to) || null;
    if (!from || !to) return null;
    return {
      event: record.event,
      data: { fromName: from.name, toName: to.name, result: data.result || null }
    };
  }

  // Board notices (buys, jail, GO salary, buildings, mortgages): replayed as
  // a pre-formatted game:notice toast so only clients show them - the host
  // already toasts these from its own controller code paths.
  const notice = buildBoardNotice(gameState, record.event, data);
  if (notice !== null) {
    return { event: 'game:notice', data: { message: notice } };
  }

  return null;
}

/**
 * Format a recorded board event into display text, or null when the record
 * is not a board notice or references players that no longer exist.
 */
function buildBoardNotice(gameState, event, data) {
  const byId = (id) => gameState.players.find(p => p.id === id) || null;
  const spaceName = (position) =>
    (Number.isInteger(position) && BOARD_SPACES[position]?.name) || 'Property';

  switch (event) {
    case 'property:bought': {
      const player = byId(data.player);
      if (!player) return null;
      return data.viaAuction
        ? `${player.name} won ${spaceName(data.position)} at auction for $${data.price}`
        : `${player.name} bought ${spaceName(data.position)}!`;
    }
    case 'player:passedGo': {
      const player = byId(data.player);
      if (!player) return null;
      const salary = gameState.fastMode ? FAST_MODE.GO_SALARY : GO_SALARY;
      return `${player.name} passed GO! Collect $${salary}`;
    }
    case 'player:sentToJail': {
      const player = byId(data.player);
      if (!player) return null;
      return `${player.name} was sent to Jail!`;
    }
    case 'player:leftJail': {
      const player = byId(data.player);
      if (!player) return null;
      if (data.method === 'paid') return `${player.name} paid $50 bail`;
      if (data.method === 'card') return `${player.name} used a Get Out of Jail card`;
      if (data.method === 'doubles') return `${player.name} rolled doubles and left jail`;
      return `${player.name} was forced out of jail`;
    }
    case 'house:built': {
      const player = byId(data.player);
      if (!player) return null;
      return data.isHotel
        ? `${player.name} built a hotel on ${spaceName(data.position)}`
        : `${player.name} built a house on ${spaceName(data.position)}`;
    }
    case 'house:sold': {
      const player = byId(data.player);
      if (!player) return null;
      return `${player.name} sold a building from ${spaceName(data.position)}`;
    }
    case 'property:mortgaged': {
      const player = byId(data.player);
      if (!player) return null;
      return `${player.name} mortgaged ${spaceName(data.position)}`;
    }
    case 'property:unmortgaged': {
      const player = byId(data.player);
      if (!player) return null;
      return `${player.name} unmortgaged ${spaceName(data.position)}`;
    }
    default:
      return null;
  }
}

/**
 * Pick snapshot events the client has not seen yet. When lastEventId is null
 * (the very first snapshot after joining/rejoining) all history is considered
 * seen: only events that happen from now on should pop up.
 * @returns {{events: Object[], lastEventId: number}}
 */
export function collectNewSnapshotEvents(recentEvents, lastEventId) {
  const list = Array.isArray(recentEvents) ? recentEvents : [];
  // The log is normally ordered, but sort defensively so an out-of-order
  // snapshot can never skip an unseen event.
  const sorted = [...list].sort(
    (a, b) => (Number(a?.id) || 0) - (Number(b?.id) || 0)
  );
  if (lastEventId === null || lastEventId === undefined) {
    const maxId = sorted.reduce((max, record) => Math.max(max, Number(record?.id) || 0), 0);
    return { events: [], lastEventId: maxId };
  }

  let nextId = lastEventId;
  const events = [];
  for (const record of sorted) {
    const id = Number(record?.id) || 0;
    if (id > nextId) {
      events.push(record);
      nextId = id;
    }
  }
  return { events, lastEventId: nextId };
}
