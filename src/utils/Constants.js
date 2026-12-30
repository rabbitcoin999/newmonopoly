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
  AI_EASY: 'ai_easy',
  AI_MEDIUM: 'ai_medium',
  AI_HARD: 'ai_hard',
  AI_EXPERT: 'ai_expert'
};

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
