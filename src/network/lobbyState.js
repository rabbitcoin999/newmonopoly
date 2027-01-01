// Pure lobby/player-list helpers for the waiting room.

/**
 * Merge live presence into the database player rows for the lobby display.
 * Before the first presence sync we preserve the DB flags (the channel has
 * not told us who is connected yet).
 * @param {Object[]} players room_players rows
 * @param {Object} options
 * @param {string[]} options.onlineIds currently online player IDs
 * @param {boolean} options.presenceReady whether a presence sync has occurred
 * @param {string|null} options.selfId local player's ID
 */
export function applyLobbyPresence(players, { onlineIds = [], presenceReady = false, selfId = null } = {}) {
  const online = new Set(onlineIds);
  return (players || []).map(player => {
    if (player.is_ai) return { ...player, is_connected: true };
    if (!presenceReady) return { ...player };
    const isOnline = player.player_id === selfId || online.has(player.player_id);
    return { ...player, is_connected: isOnline };
  });
}

/**
 * Split lobby players into players that can actually start the game and
 * disconnected human "ghosts" whose tab was closed.
 */
export function partitionLobbyPlayers(players) {
  const active = [];
  const ghosts = [];
  (players || []).forEach(player => {
    if (player.is_ai || player.is_connected !== false) active.push(player);
    else ghosts.push(player);
  });
  return { active, ghosts };
}

/**
 * Decide which lobby seats the host should free: human rows whose presence is
 * gone (their tab was closed), plus which pending removals must be cancelled
 * because the player came back. Hosts, AI seats and the local player are
 * never candidates.
 * @param {Object[]} players room_players rows (presence flags already merged)
 * @param {Object} options
 * @param {string[]} options.onlineIds currently online player IDs
 * @param {boolean} options.presenceReady whether a presence sync has occurred
 * @param {string|null} options.selfId local player's ID
 * @param {string[]} options.pendingIds player IDs already waiting for removal
 * @returns {{toRemove: Object[], toCancel: string[]}}
 */
export function selectLobbyGhostsToRemove(players, {
  onlineIds = [],
  presenceReady = false,
  selfId = null,
  pendingIds = []
} = {}) {
  const online = new Set(onlineIds);
  const pending = new Set(pendingIds);
  const toRemove = [];
  const toCancel = [];
  (players || []).forEach(player => {
    if (!player || player.is_ai || player.is_host) return;
    if (player.player_id === selfId) return;
    const offline = presenceReady && !online.has(player.player_id);
    if (offline && !pending.has(player.player_id)) {
      toRemove.push(player);
    } else if (!offline && pending.has(player.player_id)) {
      toCancel.push(player.player_id);
    }
  });
  return { toRemove, toCancel };
}

/** Compact player_index to 0..n-1 while preserving join order. */
export function normalizeLobbyPlayerIndices(players) {
  return [...(players || [])]
    .sort((a, b) => (a.player_index ?? 0) - (b.player_index ?? 0))
    .map((player, index) => ({ ...player, player_index: index }));
}

/**
 * Build the roster that is actually sent into the game and reseat it
 * contiguously (the game engine uses player_index as the seat index).
 */
export function prepareLobbyStart(players) {
  const { active, ghosts } = partitionLobbyPlayers(players);
  return {
    active: normalizeLobbyPlayerIndices(active),
    ghosts
  };
}
