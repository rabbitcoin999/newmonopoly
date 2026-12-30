// Monopoly Board - 40 Spaces Definition

export const SPACE_TYPES = {
  GO: 'go',
  PROPERTY: 'property',
  RAILROAD: 'railroad',
  UTILITY: 'utility',
  TAX: 'tax',
  CHANCE: 'chance',
  COMMUNITY_CHEST: 'community_chest',
  JAIL: 'jail',
  FREE_PARKING: 'free_parking',
  GO_TO_JAIL: 'go_to_jail'
};

// Size of each color group (number of properties needed for monopoly)
export const COLOR_GROUP_SIZES = {
  brown: 2,
  lightBlue: 3,
  pink: 3,
  orange: 3,
  red: 3,
  yellow: 3,
  green: 3,
  blue: 2
};

// Complete board definition with all 40 spaces
export const BOARD_SPACES = [
  // Bottom row (0-10) - Right to Left
  {
    position: 0,
    name: 'GO',
    type: SPACE_TYPES.GO,
    description: 'Collect $200 as you pass'
  },
  {
    position: 1,
    name: 'Mediterranean Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'brown',
    price: 60,
    rent: [2, 10, 30, 90, 160, 250],
    houseCost: 50,
    mortgage: 30
  },
  {
    position: 2,
    name: 'Community Chest',
    type: SPACE_TYPES.COMMUNITY_CHEST
  },
  {
    position: 3,
    name: 'Baltic Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'brown',
    price: 60,
    rent: [4, 20, 60, 180, 320, 450],
    houseCost: 50,
    mortgage: 30
  },
  {
    position: 4,
    name: 'Income Tax',
    type: SPACE_TYPES.TAX,
    amount: 200
  },
  {
    position: 5,
    name: 'Reading Railroad',
    type: SPACE_TYPES.RAILROAD,
    price: 200,
    mortgage: 100
  },
  {
    position: 6,
    name: 'Oriental Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'lightblue',
    price: 100,
    rent: [6, 30, 90, 270, 400, 550],
    houseCost: 50,
    mortgage: 50
  },
  {
    position: 7,
    name: 'Chance',
    type: SPACE_TYPES.CHANCE
  },
  {
    position: 8,
    name: 'Vermont Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'lightblue',
    price: 100,
    rent: [6, 30, 90, 270, 400, 550],
    houseCost: 50,
    mortgage: 50
  },
  {
    position: 9,
    name: 'Connecticut Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'lightblue',
    price: 120,
    rent: [8, 40, 100, 300, 450, 600],
    houseCost: 50,
    mortgage: 60
  },
  {
    position: 10,
    name: 'Jail / Just Visiting',
    type: SPACE_TYPES.JAIL
  },
  
  // Left side (11-19) - Bottom to Top
  {
    position: 11,
    name: 'St. Charles Place',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'pink',
    price: 140,
    rent: [10, 50, 150, 450, 625, 750],
    houseCost: 100,
    mortgage: 70
  },
  {
    position: 12,
    name: 'Electric Company',
    type: SPACE_TYPES.UTILITY,
    price: 150,
    mortgage: 75
  },
  {
    position: 13,
    name: 'States Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'pink',
    price: 140,
    rent: [10, 50, 150, 450, 625, 750],
    houseCost: 100,
    mortgage: 70
  },
  {
    position: 14,
    name: 'Virginia Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'pink',
    price: 160,
    rent: [12, 60, 180, 500, 700, 900],
    houseCost: 100,
    mortgage: 80
  },
  {
    position: 15,
    name: 'Pennsylvania Railroad',
    type: SPACE_TYPES.RAILROAD,
    price: 200,
    mortgage: 100
  },
  {
    position: 16,
    name: 'St. James Place',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'orange',
    price: 180,
    rent: [14, 70, 200, 550, 750, 950],
    houseCost: 100,
    mortgage: 90
  },
  {
    position: 17,
    name: 'Community Chest',
    type: SPACE_TYPES.COMMUNITY_CHEST
  },
  {
    position: 18,
    name: 'Tennessee Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'orange',
    price: 180,
    rent: [14, 70, 200, 550, 750, 950],
    houseCost: 100,
    mortgage: 90
  },
  {
    position: 19,
    name: 'New York Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'orange',
    price: 200,
    rent: [16, 80, 220, 600, 800, 1000],
    houseCost: 100,
    mortgage: 100
  },
  
  // Top row (20-30) - Left to Right
  {
    position: 20,
    name: 'Free Parking',
    type: SPACE_TYPES.FREE_PARKING
  },
  {
    position: 21,
    name: 'Kentucky Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'red',
    price: 220,
    rent: [18, 90, 250, 700, 875, 1050],
    houseCost: 150,
    mortgage: 110
  },
  {
    position: 22,
    name: 'Chance',
    type: SPACE_TYPES.CHANCE
  },
  {
    position: 23,
    name: 'Indiana Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'red',
    price: 220,
    rent: [18, 90, 250, 700, 875, 1050],
    houseCost: 150,
    mortgage: 110
  },
  {
    position: 24,
    name: 'Illinois Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'red',
    price: 240,
    rent: [20, 100, 300, 750, 925, 1100],
    houseCost: 150,
    mortgage: 120
  },
  {
    position: 25,
    name: 'B&O Railroad',
    type: SPACE_TYPES.RAILROAD,
    price: 200,
    mortgage: 100
  },
  {
    position: 26,
    name: 'Atlantic Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'yellow',
    price: 260,
    rent: [22, 110, 330, 800, 975, 1150],
    houseCost: 150,
    mortgage: 130
  },
  {
    position: 27,
    name: 'Ventnor Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'yellow',
    price: 260,
    rent: [22, 110, 330, 800, 975, 1150],
    houseCost: 150,
    mortgage: 130
  },
  {
    position: 28,
    name: 'Water Works',
    type: SPACE_TYPES.UTILITY,
    price: 150,
    mortgage: 75
  },
  {
    position: 29,
    name: 'Marvin Gardens',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'yellow',
    price: 280,
    rent: [24, 120, 360, 850, 1025, 1200],
    houseCost: 150,
    mortgage: 140
  },
  {
    position: 30,
    name: 'Go To Jail',
    type: SPACE_TYPES.GO_TO_JAIL
  },
  
  // Right side (31-39) - Top to Bottom
  {
    position: 31,
    name: 'Pacific Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'green',
    price: 300,
    rent: [26, 130, 390, 900, 1100, 1275],
    houseCost: 200,
    mortgage: 150
  },
  {
    position: 32,
    name: 'North Carolina Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'green',
    price: 300,
    rent: [26, 130, 390, 900, 1100, 1275],
    houseCost: 200,
    mortgage: 150
  },
  {
    position: 33,
    name: 'Community Chest',
    type: SPACE_TYPES.COMMUNITY_CHEST
  },
  {
    position: 34,
    name: 'Pennsylvania Avenue',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'green',
    price: 320,
    rent: [28, 150, 450, 1000, 1200, 1400],
    houseCost: 200,
    mortgage: 160
  },
  {
    position: 35,
    name: 'Short Line',
    type: SPACE_TYPES.RAILROAD,
    price: 200,
    mortgage: 100
  },
  {
    position: 36,
    name: 'Chance',
    type: SPACE_TYPES.CHANCE
  },
  {
    position: 37,
    name: 'Park Place',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'blue',
    price: 350,
    rent: [35, 175, 500, 1100, 1300, 1500],
    houseCost: 200,
    mortgage: 175
  },
  {
    position: 38,
    name: 'Luxury Tax',
    type: SPACE_TYPES.TAX,
    amount: 100
  },
  {
    position: 39,
    name: 'Boardwalk',
    type: SPACE_TYPES.PROPERTY,
    colorGroup: 'blue',
    price: 400,
    rent: [50, 200, 600, 1400, 1700, 2000],
    houseCost: 200,
    mortgage: 200
  }
];

// Get all properties in a color group
export function getColorGroupProperties(colorGroup) {
  return BOARD_SPACES.filter(
    space => space.type === SPACE_TYPES.PROPERTY && space.colorGroup === colorGroup
  );
}

// Get space by position
export function getSpace(position) {
  return BOARD_SPACES[position % 40];
}

// Get all railroads
export function getRailroads() {
  return BOARD_SPACES.filter(space => space.type === SPACE_TYPES.RAILROAD);
}

// Get all utilities
export function getUtilities() {
  return BOARD_SPACES.filter(space => space.type === SPACE_TYPES.UTILITY);
}

// Calculate railroad rent based on how many are owned
export function calculateRailroadRent(railroadsOwned) {
  const rents = [0, 25, 50, 100, 200];
  return rents[railroadsOwned] || 0;
}

// Calculate utility rent based on dice roll and ownership
export function calculateUtilityRent(diceTotal, utilitiesOwned) {
  if (utilitiesOwned === 1) return diceTotal * 4;
  if (utilitiesOwned === 2) return diceTotal * 10;
  return 0;
}

export default BOARD_SPACES;
