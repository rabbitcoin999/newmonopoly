// Network module exports
export { supabase, getPlayerId, getPlayerName, setPlayerName, getPreferredToken, setPreferredToken } from './SupabaseClient.js';
export { default as RoomManager } from './RoomManager.js';
export { RealtimeSync } from './RealtimeSync.js';
export { PresenceManager } from './PresenceManager.js';
export { HostController } from './HostController.js';
export { ClientController } from './ClientController.js';

// Re-export room operations
export {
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
} from './RoomManager.js';
