// Game log (pure, DOM-free): turns the GameState snapshot event log into
// readable entries, newest first. Every screen renders from the same log -
// clients receive recentEvents in every snapshot, so all players in an
// online game see exactly the same entries.

import { BOARD_SPACES } from './Board.js';
import { roundEventAnnouncement } from './roundEvents.js';

export const GAME_LOG_MAX_ENTRIES = 100;

// Viewport width at which the app switches to its phone layout (matches the
// CSS media query): the game log starts closed there.
export const PHONE_MAX_WIDTH = 600;

const byId = (gs, id) => gs?.players?.find(p => p.id === id) || null;
const spaceName = (position) =>
  (Number.isInteger(position) && BOARD_SPACES[position]?.name) || 'Property';

/**
 * Format one snapshot event record for the log.
 * @param {GameState} gs live or restored GameState (players must be instances)
 * @param {{id: number, event: string, data: Object}} record
 * @returns {{id: number, text: string}|null} null for events not shown
 */
export function formatGameLogEntry(gs, record) {
  if (!gs || !record || !record.event) return null;
  const d = record.data || {};

  switch (record.event) {
    // Dice rolls
    case 'dice:rolled': {
      const player = byId(gs, d.playerId);
      if (!player) return null;
      return { id: record.id, text: `🎲 ${player.name} rolled ${d.die1} + ${d.die2} = ${(d.die1 || 0) + (d.die2 || 0)}` };
    }

    // Purchases (direct and via auction)
    case 'property:bought': {
      const player = byId(gs, d.player);
      if (!player) return null;
      const name = spaceName(d.position);
      return {
        id: record.id,
        text: d.viaAuction
          ? `🔨 ${player.name} won ${name} at auction for $${d.price}`
          : `🏠 ${player.name} bought ${name} for $${d.price}`
      };
    }

    // Rent
    case 'rent:paid': {
      const payer = byId(gs, d.payer);
      const owner = byId(gs, d.owner);
      if (!payer || !owner) return null;
      return { id: record.id, text: `💸 ${payer.name} paid $${d.amount} rent to ${owner.name} for ${d.spaceName || 'Property'}` };
    }

    // Taxes
    case 'tax:paid': {
      const player = byId(gs, d.player);
      if (!player) return null;
      return { id: record.id, text: `🧾 ${player.name} paid $${d.amount} in taxes (${d.spaceName || 'Tax'})` };
    }

    // Cards
    case 'card:drawn': {
      const player = byId(gs, d.playerId);
      if (!player || !d.card) return null;
      const deck = d.type === 'communityChest' ? 'Community Chest' : 'Chance';
      return { id: record.id, text: `🃏 ${player.name} drew ${deck}: ${d.card.text || ''}` };
    }

    // Jail
    case 'player:sentToJail': {
      const player = byId(gs, d.player);
      if (!player) return null;
      return { id: record.id, text: `🚔 ${player.name} was sent to Jail` };
    }
    case 'player:leftJail': {
      const player = byId(gs, d.player);
      if (!player) return null;
      const how = d.method === 'paid' ? 'paid $50 bail'
        : d.method === 'card' ? 'used a Get Out of Jail card'
        : d.method === 'doubles' ? 'rolled doubles'
        : 'was forced out';
      return { id: record.id, text: `🔓 ${player.name} ${how} and left Jail` };
    }
    case 'player:stayInJail': {
      const player = byId(gs, d.player);
      if (!player) return null;
      const left = Number.isInteger(d.turnsRemaining) ? ` (${d.turnsRemaining} turns left)` : '';
      return { id: record.id, text: `🔒 ${player.name} stays in Jail${left}` };
    }
    case 'player:threeDoubles': {
      const player = byId(gs, d.player);
      if (!player) return null;
      return { id: record.id, text: `🎲 ${player.name} rolled three doubles and goes to Jail` };
    }

    // Building
    case 'house:built': {
      const player = byId(gs, d.player);
      if (!player) return null;
      return {
        id: record.id,
        text: d.isHotel
          ? `🏨 ${player.name} built a hotel on ${spaceName(d.position)}`
          : `🏠 ${player.name} built a house on ${spaceName(d.position)}`
      };
    }
    case 'house:sold': {
      const player = byId(gs, d.player);
      if (!player) return null;
      return { id: record.id, text: `🏚️ ${player.name} sold a building from ${spaceName(d.position)}` };
    }

    // Mortgages
    case 'property:mortgaged': {
      const player = byId(gs, d.player);
      if (!player) return null;
      return { id: record.id, text: `🔒 ${player.name} mortgaged ${spaceName(d.position)}` };
    }
    case 'property:unmortgaged': {
      const player = byId(gs, d.player);
      if (!player) return null;
      return { id: record.id, text: `🔑 ${player.name} unmortgaged ${spaceName(d.position)}` };
    }

    // Trades
    case 'trade:proposed': {
      const from = byId(gs, d.from);
      const to = byId(gs, d.to);
      if (!from || !to) return null;
      return { id: record.id, text: `🤝 ${from.name} proposed a trade to ${to.name}` };
    }
    case 'trade:resolved': {
      const from = byId(gs, d.from);
      const to = byId(gs, d.to);
      if (!from || !to) return null;
      const outcome = {
        accepted: 'accepted',
        rejected: 'rejected',
        cancelled: 'cancelled',
        expired: 'expired on'
      }[d.result] || 'settled';
      return d.result === 'expired'
        ? { id: record.id, text: `⏰ ${from.name}'s trade to ${to.name} expired` }
        : { id: record.id, text: `🤝 ${to.name} ${outcome} ${from.name}'s trade` };
    }

    // Random round events (Fast Mode)
    case 'roundEvent:started': {
      const text = roundEventAnnouncement(d.type);
      if (!text) return null;
      return { id: record.id, text: `🎉 Round ${d.round}: ${text}` };
    }

    // Bankruptcies
    case 'player:bankrupt': {
      const player = byId(gs, d.player);
      if (!player) return null;
      const creditor = d.creditor != null ? byId(gs, d.creditor) : null;
      return {
        id: record.id,
        text: creditor
          ? `💀 ${player.name} is bankrupt - the estate goes to ${creditor.name}`
          : `💀 ${player.name} is bankrupt - assets return to the bank`
      };
    }

    default:
      return null;
  }
}

/**
 * Build the log entries for display: the last `max` snapshot events that
 * map to a log line, newest first.
 * @param {GameState} gs
 * @param {number} [max]
 * @returns {{id: number, text: string}[]}
 */
export function buildGameLogEntries(gs, max = GAME_LOG_MAX_ENTRIES) {
  const list = Array.isArray(gs?.recentEvents) ? gs.recentEvents : [];
  const entries = [];
  for (let i = list.length - 1; i >= 0 && entries.length < max; i--) {
    const entry = formatGameLogEntry(gs, list[i]);
    if (entry) entries.push(entry);
  }
  return entries;
}

/** Phones (<= 600px wide): the game log starts closed. */
export function isNarrowViewport(width) {
  return width <= PHONE_MAX_WIDTH;
}

/** Default collapsed state: closed on phones, open on desktop. */
export function gameLogDefaultOpen(width) {
  return !isNarrowViewport(width);
}
