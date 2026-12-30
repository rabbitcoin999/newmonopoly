// Chance and Community Chest Cards

export const CARD_TYPES = {
  MONEY: 'money',           // Gain or lose money
  MOVE: 'move',             // Move to specific space
  MOVE_RELATIVE: 'moveRelative', // Move forward/backward
  JAIL: 'jail',             // Go to jail
  JAIL_FREE: 'jailFree',    // Get out of jail free card
  REPAIRS: 'repairs',       // Pay per house/hotel
  COLLECT_ALL: 'collectAll', // Collect from all players
  PAY_ALL: 'payAll'         // Pay all players
};

// Chance Cards (Orange)
export const CHANCE_CARDS = [
  {
    id: 'ch1',
    type: CARD_TYPES.MOVE,
    text: 'Advance to GO. Collect $200.',
    destination: 0
  },
  {
    id: 'ch2',
    type: CARD_TYPES.MOVE,
    text: 'Advance to Illinois Avenue. If you pass GO, collect $200.',
    destination: 24
  },
  {
    id: 'ch3',
    type: CARD_TYPES.MOVE,
    text: 'Advance to St. Charles Place. If you pass GO, collect $200.',
    destination: 11
  },
  {
    id: 'ch4',
    type: CARD_TYPES.MOVE,
    text: 'Advance to nearest Utility. If unowned, you may buy it from the Bank. If owned, throw dice and pay owner 10× the amount thrown.',
    destination: 'nearestUtility',
    special: 'utility10x'
  },
  {
    id: 'ch5',
    type: CARD_TYPES.MOVE,
    text: 'Advance to nearest Railroad. If unowned, you may buy it from the Bank. If owned, pay owner twice the rental.',
    destination: 'nearestRailroad',
    special: 'railroad2x'
  },
  {
    id: 'ch6',
    type: CARD_TYPES.MOVE,
    text: 'Advance to nearest Railroad. If unowned, you may buy it from the Bank. If owned, pay owner twice the rental.',
    destination: 'nearestRailroad',
    special: 'railroad2x'
  },
  {
    id: 'ch7',
    type: CARD_TYPES.MONEY,
    text: 'Bank pays you dividend of $50.',
    amount: 50
  },
  {
    id: 'ch8',
    type: CARD_TYPES.JAIL_FREE,
    text: 'Get Out of Jail Free. This card may be kept until needed or sold.',
    keepable: true
  },
  {
    id: 'ch9',
    type: CARD_TYPES.MOVE_RELATIVE,
    text: 'Go back 3 spaces.',
    spaces: -3
  },
  {
    id: 'ch10',
    type: CARD_TYPES.JAIL,
    text: 'Go directly to Jail. Do not pass GO, do not collect $200.'
  },
  {
    id: 'ch11',
    type: CARD_TYPES.REPAIRS,
    text: 'Make general repairs on all your property: Pay $25 per house and $100 per hotel.',
    houseAmount: 25,
    hotelAmount: 100
  },
  {
    id: 'ch12',
    type: CARD_TYPES.MONEY,
    text: 'Pay poor tax of $15.',
    amount: -15
  },
  {
    id: 'ch13',
    type: CARD_TYPES.MOVE,
    text: 'Take a trip to Reading Railroad. If you pass GO, collect $200.',
    destination: 5
  },
  {
    id: 'ch14',
    type: CARD_TYPES.MOVE,
    text: 'Advance to Boardwalk.',
    destination: 39
  },
  {
    id: 'ch15',
    type: CARD_TYPES.PAY_ALL,
    text: 'You have been elected Chairman of the Board. Pay each player $50.',
    amount: 50
  },
  {
    id: 'ch16',
    type: CARD_TYPES.MONEY,
    text: 'Your building loan matures. Receive $150.',
    amount: 150
  }
];

// Community Chest Cards (Blue)
export const COMMUNITY_CHEST_CARDS = [
  {
    id: 'cc1',
    type: CARD_TYPES.MOVE,
    text: 'Advance to GO. Collect $200.',
    destination: 0
  },
  {
    id: 'cc2',
    type: CARD_TYPES.MONEY,
    text: 'Bank error in your favor. Collect $200.',
    amount: 200
  },
  {
    id: 'cc3',
    type: CARD_TYPES.MONEY,
    text: "Doctor's fees. Pay $50.",
    amount: -50
  },
  {
    id: 'cc4',
    type: CARD_TYPES.MONEY,
    text: 'From sale of stock you get $50.',
    amount: 50
  },
  {
    id: 'cc5',
    type: CARD_TYPES.JAIL_FREE,
    text: 'Get Out of Jail Free. This card may be kept until needed or sold.',
    keepable: true
  },
  {
    id: 'cc6',
    type: CARD_TYPES.JAIL,
    text: 'Go to Jail. Go directly to Jail. Do not pass GO, do not collect $200.'
  },
  {
    id: 'cc7',
    type: CARD_TYPES.MONEY,
    text: 'Holiday fund matures. Receive $100.',
    amount: 100
  },
  {
    id: 'cc8',
    type: CARD_TYPES.MONEY,
    text: 'Income tax refund. Collect $20.',
    amount: 20
  },
  {
    id: 'cc9',
    type: CARD_TYPES.COLLECT_ALL,
    text: "It's your birthday. Collect $10 from every player.",
    amount: 10
  },
  {
    id: 'cc10',
    type: CARD_TYPES.MONEY,
    text: 'Life insurance matures. Collect $100.',
    amount: 100
  },
  {
    id: 'cc11',
    type: CARD_TYPES.MONEY,
    text: 'Hospital fees. Pay $100.',
    amount: -100
  },
  {
    id: 'cc12',
    type: CARD_TYPES.MONEY,
    text: 'School fees. Pay $50.',
    amount: -50
  },
  {
    id: 'cc13',
    type: CARD_TYPES.MONEY,
    text: 'Receive $25 consultancy fee.',
    amount: 25
  },
  {
    id: 'cc14',
    type: CARD_TYPES.REPAIRS,
    text: 'You are assessed for street repairs: Pay $40 per house and $115 per hotel.',
    houseAmount: 40,
    hotelAmount: 115
  },
  {
    id: 'cc15',
    type: CARD_TYPES.MONEY,
    text: 'You have won second prize in a beauty contest. Collect $10.',
    amount: 10
  },
  {
    id: 'cc16',
    type: CARD_TYPES.MONEY,
    text: 'You inherit $100.',
    amount: 100
  }
];

// Card deck manager
export class CardDeck {
  constructor() {
    this.chanceDeck = this.shuffle([...CHANCE_CARDS]);
    this.communityChestDeck = this.shuffle([...COMMUNITY_CHEST_CARDS]);
    this.chanceIndex = 0;
    this.communityChestIndex = 0;
    
    // Track "Get Out of Jail Free" cards that are held by players
    this.heldChanceJailCard = false;
    this.heldCommunityChestJailCard = false;
  }

  // Fisher-Yates shuffle
  shuffle(array) {
    const shuffled = [...array];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  // Draw a Chance card
  drawChance() {
    let card = this.chanceDeck[this.chanceIndex];
    
    // Skip if it's the jail free card and it's held by a player
    if (card.type === CARD_TYPES.JAIL_FREE && this.heldChanceJailCard) {
      this.chanceIndex = (this.chanceIndex + 1) % this.chanceDeck.length;
      card = this.chanceDeck[this.chanceIndex];
    }
    
    this.chanceIndex = (this.chanceIndex + 1) % this.chanceDeck.length;
    
    // Reshuffle when deck is exhausted
    if (this.chanceIndex === 0) {
      this.chanceDeck = this.shuffle([...CHANCE_CARDS]);
    }
    
    return card;
  }

  // Draw a Community Chest card
  drawCommunityChest() {
    let card = this.communityChestDeck[this.communityChestIndex];
    
    // Skip if it's the jail free card and it's held by a player
    if (card.type === CARD_TYPES.JAIL_FREE && this.heldCommunityChestJailCard) {
      this.communityChestIndex = (this.communityChestIndex + 1) % this.communityChestDeck.length;
      card = this.communityChestDeck[this.communityChestIndex];
    }
    
    this.communityChestIndex = (this.communityChestIndex + 1) % this.communityChestDeck.length;
    
    // Reshuffle when deck is exhausted
    if (this.communityChestIndex === 0) {
      this.communityChestDeck = this.shuffle([...COMMUNITY_CHEST_CARDS]);
    }
    
    return card;
  }

  // Mark jail free card as held
  holdChanceJailCard() {
    this.heldChanceJailCard = true;
  }

  // Return jail free card to deck
  returnChanceJailCard() {
    this.heldChanceJailCard = false;
  }

  // Mark community chest jail free card as held
  holdCommunityChestJailCard() {
    this.heldCommunityChestJailCard = true;
  }

  // Return community chest jail free card to deck
  returnCommunityChestJailCard() {
    this.heldCommunityChestJailCard = false;
  }

  // Serialize for saving
  toJSON() {
    return {
      chanceDeck: this.chanceDeck.map(c => c.id ?? c.text),
      communityChestDeck: this.communityChestDeck.map(c => c.id ?? c.text),
      chanceIndex: this.chanceIndex,
      communityChestIndex: this.communityChestIndex,
      heldChanceJailCard: this.heldChanceJailCard,
      heldCommunityChestJailCard: this.heldCommunityChestJailCard
    };
  }

  // Load from saved data
  fromJSON(data) {
    // Restore exact deck order so future card draws match the saved game
    const restoreDeck = (savedKeys, fullDeck) => {
      if (!Array.isArray(savedKeys)) return null;
      const byKey = new Map(fullDeck.map(c => [c.id ?? c.text, c]));
      const restored = savedKeys.map(k => byKey.get(k)).filter(Boolean);
      return restored.length === fullDeck.length ? restored : null;
    };

    this.chanceDeck = restoreDeck(data.chanceDeck, [...CHANCE_CARDS]) || this.chanceDeck;
    this.communityChestDeck = restoreDeck(data.communityChestDeck, [...COMMUNITY_CHEST_CARDS]) || this.communityChestDeck;
    this.chanceIndex = data.chanceIndex;
    this.communityChestIndex = data.communityChestIndex;
    this.heldChanceJailCard = data.heldChanceJailCard;
    this.heldCommunityChestJailCard = data.heldCommunityChestJailCard;
  }
}

export default CardDeck;
