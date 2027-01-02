// Room Management - Create, Join, Leave rooms
import { supabase, getPlayerId, getPlayerName, getPreferredToken } from './SupabaseClient.js';
import { ROOM_CODE_LENGTH } from '../utils/Constants.js';
import { isPresenceOnline } from './multiplayerState.js';
import { normalizeTurnTimerSeconds } from '../core/turnTimer.js';

function resolveClient(deps) {
  return deps?.client || supabase;
}

function resolvePlayerId(deps) {
  return deps?.playerId || getPlayerId();
}

/**
 * Check whether this player ID is already present on the room's realtime
 * channel (i.e. another tab/window is already in this room).
 *
 * Presence from a tab that was just refreshed/closed can linger for a few
 * seconds, so a single snapshot is not enough: the probe polls and only
 * reports "online" (a real duplicate tab) once the presence has stayed up for
 * `lingerMs`. If the presence clears meanwhile, the rejoin is allowed. If the
 * channel never syncs, the overall timeout resolves false so a real rejoin is
 * never blocked indefinitely.
 *
 * @param {string} roomCode
 * @param {string} playerId
 * @param {Object} [options]
 * @param {Object} [options.client] Supabase-compatible client
 * @param {number} [options.lingerMs] how long a stable online presence is
 *   tolerated before declaring a duplicate (default 5s)
 * @param {number} [options.settleMs] poll cadence (default 300ms)
 * @param {number} [options.timeoutMs] overall deadline (default linger + 2s)
 * @returns {Promise<boolean>}
 */
export async function isPlayerOnlineInRoom(roomCode, playerId, options = {}) {
  const client = options.client || supabase;
  const lingerMs = options.lingerMs ?? 5000;
  const pollMs = Math.max(25, Math.min(options.settleMs ?? 300, 300));
  const timeoutMs = options.timeoutMs ?? (lingerMs + 2000);
  if (!client || typeof client.channel !== 'function') return false;

  return new Promise((resolve) => {
    let settled = false;
    let channel = null;
    let timeoutTimer = null;
    let pollTimer = null;
    let synced = false;
    let sawOnline = false;

    const finish = (online) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (pollTimer) clearInterval(pollTimer);
      try {
        if (channel) {
          if (typeof client.removeChannel === 'function') {
            Promise.resolve(client.removeChannel(channel)).catch(() => {});
          } else if (typeof channel.unsubscribe === 'function') {
            Promise.resolve(channel.unsubscribe()).catch(() => {});
          }
        }
      } catch {
        // ignore cleanup failures
      }
      resolve(online);
    };

    const readPresence = () => {
      try {
        return channel.presenceState?.() || {};
      } catch {
        return {};
      }
    };

    const checkState = () => {
      if (settled || !synced) return;
      const online = isPresenceOnline(readPresence(), playerId);
      if (online) {
        sawOnline = true;
        return;
      }
      if (sawOnline) {
        // The presence we saw was a stale entry from a tab that just went
        // away - let the real rejoin through.
        finish(false);
        return;
      }
      // Definitively offline and never seen online.
      finish(false);
    };

    try {
      channel = client.channel(`room:${String(roomCode).toUpperCase()}`, {
        config: {
          presence: {
            key: `probe-${playerId}-${Math.random().toString(36).slice(2)}`
          }
        }
      });

      timeoutTimer = setTimeout(() => finish(sawOnline), timeoutMs);
      pollTimer = setInterval(checkState, pollMs);

      channel.on('presence', { event: 'sync' }, () => {
        synced = true;
        checkState();
      });

      const subscribeResult = channel.subscribe((status) => {
        if (status !== 'SUBSCRIBED' || settled) return;
        // Some clients already expose the full presence state right after
        // subscribing, before the explicit sync event arrives. Only trust a
        // non-empty snapshot here so we never read a not-yet-ready empty state
        // as "offline" while the channel is still joining.
        if (Object.keys(readPresence()).length > 0) {
          synced = true;
          checkState();
        }
      });

      if (subscribeResult && typeof subscribeResult.catch === 'function') {
        subscribeResult.catch(() => finish(false));
      }
    } catch {
      finish(false);
    }
  });
}

/**
 * Generate a random room code (6 alphanumeric characters, excluding confusing ones)
 */
function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

/**
 * Create a new multiplayer room
 * @param {Object} options - Room options
 * @param {boolean} options.isPrivate - Whether the room is private
 * @param {number} options.maxPlayers - Maximum number of players (2-6)
 * @param {string} options.playerName - Host player's name
 * @param {string} options.token - Host player's token choice
 * @returns {Promise<{room: Object, player: Object}>}
 */
export async function createRoom({ isPrivate = false, maxPlayers = 4, playerName, token, fastMode = false, randomEvents = false, turnTimerSeconds = 0 } = {}, deps = {}) {
  const client = resolveClient(deps);
  const playerId = resolvePlayerId(deps);
  const name = playerName || getPlayerName();
  const playerToken = token || getPreferredToken();
  
  // Generate a unique room code (retry if collision)
  let roomCode;
  let attempts = 0;
  const maxAttempts = 5;
  
  while (attempts < maxAttempts) {
    roomCode = generateRoomCode();
    
    // Check if code exists
    const { data: existing } = await client
      .from('rooms')
      .select('id')
      .eq('code', roomCode)
      .maybeSingle();
    
    if (!existing) break;
    attempts++;
  }
  
  if (attempts >= maxAttempts) {
    throw new Error('Failed to generate unique room code');
  }
  
  // Create the room
  const { data: room, error: roomError } = await client
    .from('rooms')
    .insert({
      code: roomCode,
      host_id: playerId,
      is_private: isPrivate,
      max_players: maxPlayers,
      status: 'waiting',
      settings: {
        fastMode: !!fastMode,
        randomEvents: !!randomEvents,
        turnTimerSeconds: normalizeTurnTimerSeconds(turnTimerSeconds)
      }
    })
    .select()
    .single();
  
  if (roomError) {
    throw new Error(`Failed to create room: ${roomError.message}`);
  }
  
  // Add host as first player
  const { data: player, error: playerError } = await client
    .from('room_players')
    .insert({
      room_id: room.id,
      player_id: playerId,
      player_name: name,
      token: playerToken,
      player_index: 0,
      is_host: true,
      is_ai: false,
      is_connected: true
    })
    .select()
    .single();
  
  if (playerError) {
    // Clean up room if player insert fails
    await client.from('rooms').delete().eq('id', room.id);
    throw new Error(`Failed to add host to room: ${playerError.message}`);
  }
  
  return { room, player };
}

/**
 * Join an existing room by code
 * @param {string} roomCode - 6-character room code
 * @param {Object} options - Join options
 * @param {string} options.playerName - Player's name
 * @param {string} options.token - Player's token choice
 * @returns {Promise<{room: Object, player: Object, players: Object[]}>}
 */
export async function joinRoom(roomCode, { playerName, token } = {}, deps = {}) {
  const client = resolveClient(deps);
  const playerId = resolvePlayerId(deps);
  const name = playerName || getPlayerName();
  let playerToken = token || getPreferredToken();
  
  // Find the room
  const { data: room, error: roomError } = await client
    .from('rooms')
    .select('*')
    .eq('code', roomCode.toUpperCase())
    .maybeSingle();
  
  if (roomError || !room) {
    throw new Error('Room not found');
  }
  
  // Get current players before checking status/full: an existing player must
  // be able to rejoin even after the game started and even when the room is
  // at max capacity.
  const { data: existingPlayers, error: playersError } = await client
    .from('room_players')
    .select('*')
    .eq('room_id', room.id)
    .order('player_index');
  
  if (playersError) {
    throw new Error(`Failed to get players: ${playersError.message}`);
  }
  
  const existingPlayer = existingPlayers.find(p => p.player_id === playerId);
  if (existingPlayer) {
    // Two tabs/windows in the same browser share the localStorage player ID.
    // If that player is already present on the room channel, reject the
    // duplicate instead of hijacking the seat. A refreshed/closed tab has no
    // presence so a real rejoin still goes through.
    const isOnline = await isPlayerOnlineInRoom(room.code, playerId, {
      client,
      lingerMs: deps.presenceProbeLingerMs,
      settleMs: deps.presenceProbeSettleMs,
      timeoutMs: deps.presenceProbeTimeoutMs
    });
    if (isOnline) {
      throw new Error('This player is already connected to this room in another tab or window. Close the other tab and try again.');
    }

    // Update connection status (return the fresh record, not the stale row)
    await client
      .from('room_players')
      .update({ is_connected: true, ai_takeover: false })
      .eq('id', existingPlayer.id);

    const player = { ...existingPlayer, is_connected: true, ai_takeover: false };
    return {
      room,
      player,
      players: existingPlayers.map(p => p.id === existingPlayer.id ? player : p),
      isRejoin: true
    };
  }
  
  // New players may only join while the room is still in the lobby.
  if (room.status !== 'waiting') {
    throw new Error('Game has already started');
  }
  
  // Check if room is full
  if (existingPlayers.length >= room.max_players) {
    throw new Error('Room is full');
  }
  
  // Check if requested token is taken, find alternative
  const takenTokens = existingPlayers.map(p => p.token);
  if (takenTokens.includes(playerToken)) {
    const availableTokens = ['car', 'dog', 'hat', 'ship', 'boot', 'thimble', 'wheelbarrow', 'iron']
      .filter(t => !takenTokens.includes(t));
    if (availableTokens.length === 0) {
      throw new Error('No tokens available');
    }
    playerToken = availableTokens[0];
  }
  
  // Find next available player index
  const usedIndices = existingPlayers.map(p => p.player_index).filter(i => i !== null);
  let nextIndex = 0;
  while (usedIndices.includes(nextIndex) && nextIndex < 6) {
    nextIndex++;
  }
  
  // Add player to room
  const { data: player, error: joinError } = await client
    .from('room_players')
    .insert({
      room_id: room.id,
      player_id: playerId,
      player_name: name,
      token: playerToken,
      player_index: nextIndex,
      is_host: false,
      is_ai: false,
      is_connected: true
    })
    .select()
    .single();
  
  if (joinError) {
    throw new Error(`Failed to join room: ${joinError.message}`);
  }
  
  return { room, player, players: [...existingPlayers, player], isRejoin: false };
}

/**
 * Leave a room
 * @param {string} roomId - Room UUID
 */
export async function leaveRoom(roomId) {
  const playerId = getPlayerId();
  
  // Get the player record
  const { data: player } = await supabase
    .from('room_players')
    .select('*, rooms(*)')
    .eq('room_id', roomId)
    .eq('player_id', playerId)
    .single();
  
  if (!player) return;
  
  // Remove player from room
  await supabase
    .from('room_players')
    .delete()
    .eq('id', player.id);
  
  // If host left, either transfer host or delete room
  if (player.is_host) {
    const { data: remainingPlayers } = await supabase
      .from('room_players')
      .select('*')
      .eq('room_id', roomId)
      .eq('is_ai', false)
      .order('joined_at')
      .limit(1);
    
    if (remainingPlayers && remainingPlayers.length > 0) {
      // Transfer host to next player
      const newHost = remainingPlayers[0];
      await supabase
        .from('room_players')
        .update({ is_host: true })
        .eq('id', newHost.id);
      
      await supabase
        .from('rooms')
        .update({ host_id: newHost.player_id })
        .eq('id', roomId);
    } else {
      // No human players left, delete room
      await supabase
        .from('rooms')
        .delete()
        .eq('id', roomId);
    }
  }
}

/**
 * Prepare the database rows for a game start: drop lobby ghosts whose tab
 * closed and compact the active roster so room_players.player_index matches
 * the seat order used by the host's GameState (needed for rejoin lookup).
 * @param {string} roomId
 * @param {Object[]} activePlayers normalized active roster
 * @param {Object[]} ghostPlayers disconnected lobby rows to remove
 * @param {Object} [deps]
 */
export async function syncRoomRosterForStart(roomId, activePlayers = [], ghostPlayers = [], deps = {}) {
  const client = resolveClient(deps);

  for (const ghost of ghostPlayers) {
    const rowId = ghost?.id ?? ghost;
    if (!rowId) continue;
    const { error } = await client.from('room_players').delete().eq('id', rowId);
    if (error) {
      throw new Error(`Failed to remove disconnected lobby player: ${error.message}`);
    }
  }

  for (const player of activePlayers) {
    if (!player?.id) continue;
    const { error } = await client
      .from('room_players')
      .update({ player_index: player.player_index })
      .eq('id', player.id);
    if (error) {
      throw new Error(`Failed to update lobby player seat: ${error.message}`);
    }
  }

  return { activeCount: activePlayers.length, removedGhosts: ghostPlayers.length };
}

/**
 * Free a lobby seat by deleting the row of a human player whose tab is gone.
 * The host calls this after the grace period so the room no longer counts the
 * ghost towards max_players ("Room is full") and the lobby slot opens up.
 * AI rows are never touched by this helper.
 * @param {string} roomId - Room UUID
 * @param {string} playerId - Disconnected player's player_id
 * @param {Object} [deps]
 */
export async function removeDisconnectedLobbyPlayer(roomId, playerId, deps = {}) {
  const client = resolveClient(deps);

  const { error } = await client
    .from('room_players')
    .delete()
    .eq('room_id', roomId)
    .eq('player_id', playerId)
    .eq('is_ai', false);

  if (error) {
    throw new Error(`Failed to free disconnected player's seat: ${error.message}`);
  }
}

/**
 * Re-read the room and its roster after a realtime reconnect. Uses
 * maybeSingle so a deleted room comes back as { room: null } instead of an
 * error - a network failure still throws so the caller can stay put and
 * retry on the next reconnect.
 * @param {string} roomId - Room UUID
 * @param {Object} [deps]
 * @returns {Promise<{room: Object|null, players: Object[]}>}
 */
export async function getRoomRecoveryState(roomId, deps = {}) {
  const client = resolveClient(deps);

  const { data: room, error: roomError } = await client
    .from('rooms')
    .select('*')
    .eq('id', roomId)
    .maybeSingle();
  if (roomError) {
    throw new Error(`Failed to get room: ${roomError.message}`);
  }
  if (!room) {
    return { room: null, players: [] };
  }

  const { data: players, error: playersError } = await client
    .from('room_players')
    .select('*')
    .eq('room_id', room.id)
    .order('player_index');
  if (playersError) {
    throw new Error(`Failed to get players: ${playersError.message}`);
  }

  return { room, players };
}

/**
 * Get list of public waiting rooms
 * @returns {Promise<Object[]>}
 */
export async function getPublicRooms() {
  const { data: rooms, error } = await supabase
    .from('rooms')
    .select(`
      *,
      room_players(count)
    `)
    .eq('status', 'waiting')
    .eq('is_private', false)
    .order('created_at', { ascending: false })
    .limit(20);
  
  if (error) {
    throw new Error(`Failed to get rooms: ${error.message}`);
  }
  
  return rooms;
}

/**
 * Look up a room by its invite code without touching any game state: invite
 * links use it to tell a recipient up front whether the room can be joined.
 * @param {string} roomCode - 6-character room code
 * @param {Object} [deps]
 * @returns {Promise<{exists: boolean, status?: string, playerCount?: number,
 *   maxPlayers?: number, alreadyInRoom?: boolean}>}
 */
export async function getRoomStatusByCode(roomCode, deps = {}) {
  const client = resolveClient(deps);
  const playerId = resolvePlayerId(deps);

  const { data: room, error } = await client
    .from('rooms')
    .select('id, code, status, max_players, room_players(player_id)')
    .eq('code', String(roomCode).toUpperCase())
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to check room: ${error.message}`);
  }
  if (!room) {
    return { exists: false };
  }

  const seats = Array.isArray(room.room_players) ? room.room_players : [];
  return {
    exists: true,
    status: room.status,
    playerCount: seats.length,
    maxPlayers: room.max_players,
    alreadyInRoom: seats.some(seat => seat?.player_id === playerId)
  };
}

/**
 * Get room details with players
 * @param {string} roomId - Room UUID
 * @returns {Promise<{room: Object, players: Object[]}>}
 */
export async function getRoomDetails(roomId) {
  const { data: room, error: roomError } = await supabase
    .from('rooms')
    .select('*')
    .eq('id', roomId)
    .single();
  
  if (roomError) {
    throw new Error(`Failed to get room: ${roomError.message}`);
  }
  
  const { data: players, error: playersError } = await supabase
    .from('room_players')
    .select('*')
    .eq('room_id', roomId)
    .order('player_index');
  
  if (playersError) {
    throw new Error(`Failed to get players: ${playersError.message}`);
  }
  
  return { room, players };
}

/**
 * Add an AI player to the room (host only)
 * @param {string} roomId - Room UUID
 * @param {string} aiDifficulty - AI difficulty level
 * @returns {Promise<Object>}
 */
export async function addAIPlayer(roomId, aiDifficulty = 'ai_medium') {
  const playerId = getPlayerId();
  
  // Verify caller is host
  const { data: room } = await supabase
    .from('rooms')
    .select('*')
    .eq('id', roomId)
    .single();
  
  if (!room || room.host_id !== playerId) {
    throw new Error('Only host can add AI players');
  }
  
  // Get current players to find available index and token
  const { data: existingPlayers } = await supabase
    .from('room_players')
    .select('*')
    .eq('room_id', roomId);
  
  if (existingPlayers.length >= room.max_players) {
    throw new Error('Room is full');
  }
  
  // Find available token
  const takenTokens = existingPlayers.map(p => p.token);
  const availableTokens = ['car', 'dog', 'hat', 'ship', 'boot', 'thimble', 'wheelbarrow', 'iron']
    .filter(t => !takenTokens.includes(t));
  
  // Find next available index
  const usedIndices = existingPlayers.map(p => p.player_index);
  let nextIndex = 0;
  while (usedIndices.includes(nextIndex) && nextIndex < 6) {
    nextIndex++;
  }
  
  // AI player count for naming
  const aiCount = existingPlayers.filter(p => p.is_ai).length + 1;
  
  const { data: aiPlayer, error } = await supabase
    .from('room_players')
    .insert({
      room_id: roomId,
      player_id: crypto.randomUUID(), // AI gets unique ID
      player_name: `AI ${aiCount} (${aiDifficulty.replace('ai_', '').charAt(0).toUpperCase() + aiDifficulty.replace('ai_', '').slice(1)})`,
      token: availableTokens[0],
      player_index: nextIndex,
      is_host: false,
      is_ai: true,
      is_connected: true
    })
    .select()
    .single();
  
  if (error) {
    throw new Error(`Failed to add AI: ${error.message}`);
  }
  
  return aiPlayer;
}

/**
 * Remove an AI player from the room (host only)
 * @param {string} roomId - Room UUID
 * @param {string} aiPlayerId - AI player's record ID
 */
export async function removeAIPlayer(roomId, aiPlayerId) {
  const playerId = getPlayerId();
  
  // Verify caller is host
  const { data: room } = await supabase
    .from('rooms')
    .select('*')
    .eq('id', roomId)
    .single();
  
  if (!room || room.host_id !== playerId) {
    throw new Error('Only host can remove AI players');
  }
  
  await supabase
    .from('room_players')
    .delete()
    .eq('id', aiPlayerId)
    .eq('is_ai', true);
}

/**
 * Update room status (host only)
 * @param {string} roomId - Room UUID
 * @param {string} status - New status
 */
export async function updateRoomStatus(roomId, status) {
  const playerId = getPlayerId();
  
  const { data: room } = await supabase
    .from('rooms')
    .select('host_id')
    .eq('id', roomId)
    .single();
  
  if (!room || room.host_id !== playerId) {
    throw new Error('Only host can update room status');
  }
  
  await supabase
    .from('rooms')
    .update({ status })
    .eq('id', roomId);
}

/**
 * Save game state to room (host only)
 * @param {string} roomId - Room UUID
 * @param {Object} gameState - Serialized game state
 */
export async function saveGameState(roomId, gameState) {
  await supabase
    .from('rooms')
    .update({ game_state: gameState })
    .eq('id', roomId);
}

export default {
  createRoom,
  joinRoom,
  leaveRoom,
  syncRoomRosterForStart,
  removeDisconnectedLobbyPlayer,
  getPublicRooms,
  getRoomDetails,
  getRoomRecoveryState,
  getRoomStatusByCode,
  addAIPlayer,
  removeAIPlayer,
  updateRoomStatus,
  saveGameState
};
