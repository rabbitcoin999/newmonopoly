// Per-player statistics, accumulated in the authoritative GameState and
// carried in every snapshot (so an online game's results screen shows the
// same numbers everywhere, and they survive save/load and reconnect):
// - rent collected / rent paid
// - times sent to jail
// - times collecting the GO salary
// - the most profitable property (most rent earned from one space)

import { BOARD_SPACES } from './Board.js';
import { TOKENS } from '../utils/Constants.js';

/** Fresh zeroed stats for one player. */
export function createPlayerStats() {
  return {
    rentCollected: 0,
    rentPaid: 0,
    jailCount: 0,
    passedGo: 0,
    // position -> total rent earned from that property
    propertyIncome: {}
  };
}

function addInt(value, amount) {
  return Math.max(0, (Number(value) || 0) + (Number(amount) || 0));
}

/** The owner collected rent (optionally from a specific property). */
export function recordRentCollected(stats, amount, position = null) {
  if (!stats) return;
  stats.rentCollected = addInt(stats.rentCollected, amount);
  if (Number.isInteger(position) && position >= 0) {
    stats.propertyIncome[position] = addInt(stats.propertyIncome[position], amount);
  }
}

/** The payer owed (and, eventually, paid) rent. */
export function recordRentPaid(stats, amount) {
  if (!stats) return;
  stats.rentPaid = addInt(stats.rentPaid, amount);
}

/** The player was sent to jail. */
export function recordJail(stats) {
  if (!stats) return;
  stats.jailCount = addInt(stats.jailCount, 1);
}

/** The player collected the GO salary. */
export function recordPassedGo(stats) {
  if (!stats) return;
  stats.passedGo = addInt(stats.passedGo, 1);
}

/**
 * The player's most profitable property (highest rent earned).
 * Ties resolve to the lowest board position, so the result is stable.
 * @param {Object} stats
 * @returns {{position: number, amount: number}|null}
 */
export function getMostProfitableProperty(stats) {
  const income = stats?.propertyIncome || {};
  let best = null;
  for (const key of Object.keys(income)) {
    const position = Number(key);
    const amount = Number(income[key]) || 0;
    if (!Number.isInteger(position) || position < 0 || amount <= 0) continue;
    if (!best || amount > best.amount) {
      best = { position, amount };
    }
  }
  return best;
}

/**
 * Validate/repair stats from a snapshot or save: unknown players and
 * malformed values are dropped, everything becomes plain finite numbers.
 * @param {Object} raw serialized stats keyed by player id
 * @returns {Object} clean stats object keyed by player id
 */
export function sanitizePlayerStats(raw) {
  const clean = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const key of Object.keys(raw)) {
    if (!/^\d+$/.test(String(key))) continue;
    const entry = raw[key];
    if (!entry || typeof entry !== 'object') continue;
    const stats = createPlayerStats();
    stats.rentCollected = Math.max(0, Math.floor(Number(entry.rentCollected)) || 0);
    stats.rentPaid = Math.max(0, Math.floor(Number(entry.rentPaid)) || 0);
    stats.jailCount = Math.max(0, Math.floor(Number(entry.jailCount)) || 0);
    stats.passedGo = Math.max(0, Math.floor(Number(entry.passedGo)) || 0);
    if (entry.propertyIncome && typeof entry.propertyIncome === 'object') {
      for (const pos of Object.keys(entry.propertyIncome)) {
        const position = Number(pos);
        const amount = Number(entry.propertyIncome[pos]);
        if (Number.isInteger(position) && position >= 0 && position < BOARD_SPACES.length &&
            Number.isFinite(amount) && amount > 0) {
          stats.propertyIncome[position] = Math.floor(amount);
        }
      }
    }
    clean[key] = stats;
  }
  return clean;
}

/**
 * Build the compact results table for the game over screen (pure - the
 * caller embeds it in the win screen markup).
 * @param {Object} playerStats stats keyed by player id
 * @param {Player[]} players all players, in seat order (bankrupt included)
 * @returns {string} HTML
 */
export function buildWinStatsHtml(playerStats, players) {
  if (!players || players.length === 0) return '';

  const rows = players.map(player => {
    const stats = playerStats?.[player.id] || createPlayerStats();
    const token = TOKENS[player.token]?.emoji || '?';
    const best = getMostProfitableProperty(stats);
    const bestText = best
      ? `${BOARD_SPACES[best.position]?.name || 'Property'} ($${best.amount})`
      : '—';
    return `
      <tr class="win-stats-row${player.isBankrupt ? ' bankrupt' : ''}">
        <td class="win-stats-player">${token} ${player.name}</td>
        <td>$${stats.rentCollected}</td>
        <td>$${stats.rentPaid}</td>
        <td>×${stats.jailCount}</td>
        <td>×${stats.passedGo}</td>
        <td class="win-stats-best">${bestText}</td>
      </tr>`;
  }).join('');

  return `
    <div class="win-stats">
      <table class="win-stats-table">
        <thead>
          <tr>
            <th>Player</th>
            <th title="Rent collected">🏠 In</th>
            <th title="Rent paid">💸 Out</th>
            <th title="Times in jail">🔒</th>
            <th title="Times passing GO">GO</th>
            <th title="Most profitable property">🏆 Best</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}
