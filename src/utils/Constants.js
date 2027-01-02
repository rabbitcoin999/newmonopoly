// Game Constants

export const STARTING_MONEY = 1500;
export const GO_SALARY = 200;
export const JAIL_POSITION = 10;
export const GO_TO_JAIL_POSITION = 30;
export const JAIL_BAIL = 50;
export const MAX_HOUSES = 32;
export const MAX_HOTELS = 12;
export const INCOME_TAX = 200;
export const LUXURY_TAX = 100;

// Fast Mode - optional match preset that ends a game in ~15-20 minutes.
// Every tunable lives here. When Fast Mode is off none of these apply.
export const FAST_MODE = {
  ROUNDS: 20,                    // the match ends after this many full rounds
  STARTING_MONEY: 1000,          // replaces STARTING_MONEY
  GO_SALARY: 100,                // replaces GO_SALARY
  RENT_MULTIPLIER: 2,            // all rent (incl. Chance card modifiers) x this
  FREE_PROPERTIES_PER_PLAYER: 2  // random unowned properties dealt at start
};

// Token definitions with emojis and colors
export const TOKENS = {
  car: { name: 'Car', emoji: '🚗', color: 0xff0000 },
  dog: { name: 'Dog', emoji: '🐕', color: 0x8B4513 },
  hat: { name: 'Hat', emoji: '🎩', color: 0x000000 },
  ship: { name: 'Ship', emoji: '🚢', color: 0x808080 },
  boot: { name: 'Boot', emoji: '🥾', color: 0x654321 },
  thimble: { name: 'Thimble', emoji: '🧵', color: 0xC0C0C0 },
  wheelbarrow: { name: 'Wheelbarrow', emoji: '🛒', color: 0x228B22 },
  iron: { name: 'Iron', emoji: '🔧', color: 0x4169E1 }
};

// Distinct per-player colors used for ownership signs and HUD markers.
// `text` is chosen for contrast against the background.
export const PLAYER_COLORS = [
  { hex: 0xe53935, css: '#e53935', text: '#ffffff', name: 'Red' },
  { hex: 0x1e88e5, css: '#1e88e5', text: '#ffffff', name: 'Blue' },
  { hex: 0x43a047, css: '#43a047', text: '#ffffff', name: 'Green' },
  { hex: 0xf9a825, css: '#f9a825', text: '#1a1a1a', name: 'Amber' },
  { hex: 0x8e24aa, css: '#8e24aa', text: '#ffffff', name: 'Purple' },
  { hex: 0x00897b, css: '#00897b', text: '#ffffff', name: 'Teal' }
];

export function getPlayerColor(playerId) {
  const n = PLAYER_COLORS.length;
  const idx = ((Number(playerId) || 0) % n + n) % n;
  return PLAYER_COLORS[idx];
}

// Property color groups
export const COLOR_GROUPS = {
  brown: { color: 0x8B4513, name: 'Brown', cssColor: '#8B4513' },
  lightblue: { color: 0x87CEEB, name: 'Light Blue', cssColor: '#87CEEB' },
  pink: { color: 0xFF69B4, name: 'Pink', cssColor: '#FF69B4' },
  orange: { color: 0xFFA500, name: 'Orange', cssColor: '#FFA500' },
  red: { color: 0xFF0000, name: 'Red', cssColor: '#FF0000' },
  yellow: { color: 0xFFD700, name: 'Yellow', cssColor: '#FFD700' },
  green: { color: 0x228B22, name: 'Green', cssColor: '#228B22' },
  blue: { color: 0x0000CD, name: 'Dark Blue', cssColor: '#0000CD' },
  railroad: { color: 0x333333, name: 'Railroad', cssColor: '#333333' },
  utility: { color: 0x666666, name: 'Utility', cssColor: '#666666' }
};

// Dice face unicode characters
export const DICE_FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

// Player types
export const PLAYER_TYPES = {
  HUMAN: 'human',
  REMOTE: 'remote',           // Human player over network (non-host)
  AI_EASY: 'ai_easy',
  AI_MEDIUM: 'ai_medium',
  AI_HARD: 'ai_hard',
  AI_EXPERT: 'ai_expert'
};

// Connection status for multiplayer
export const CONNECTION_STATUS = {
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
  AI_TAKEOVER: 'ai_takeover'   // AI playing for disconnected player
};

// Multiplayer constants
export const DISCONNECT_GRACE_PERIOD = 30000; // 30 seconds before AI takeover
export const LOBBY_GHOST_GRACE_MS = 10000; // lobby seat of a tab-closed player is freed after 10s
export const LOBBY_SEAT_RESTORE_ATTEMPTS = 3; // auto-rejoin tries after our own lobby seat was freed
export const LOBBY_SEAT_RESTORE_RETRY_MS = 1500; // pause between auto-rejoin attempts
export const ROOM_CODE_LENGTH = 6;

// Game phases
export const GAME_PHASES = {
  SETUP: 'setup',
  PLAYING: 'playing',
  GAME_OVER: 'game_over'
};

// Turn phases
export const TURN_PHASES = {
  PRE_ROLL: 'pre_roll',
  ROLLING: 'rolling',
  MOVING: 'moving',
  LANDED: 'landed',
  ACTION: 'action',
  AUCTION: 'auction',
  JAIL_DECISION: 'jail_decision',
  BANKRUPT: 'bankrupt',
  POST_ROLL: 'post_roll'
};
