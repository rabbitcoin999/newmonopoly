// Property Value Evaluator for AI decisions

import { BOARD_SPACES, SPACE_TYPES, COLOR_GROUP_SIZES } from '../core/Board.js';
import { COLOR_GROUPS } from '../utils/Constants.js';

export class PropertyEvaluator {
  constructor(propertyManager) {
    this.propertyManager = propertyManager;
  }

  // Evaluate the strategic value of a property (0-100)
  evaluateProperty(position, playerId, allPlayers) {
    const space = BOARD_SPACES[position];
    if (!space || space.type === SPACE_TYPES.CORNER || space.type === SPACE_TYPES.TAX) {
      return 0;
    }

    let value = 0;

    // Base value from price
    if (space.price) {
      value = Math.min(30, space.price / 10);
    }

    // Color group value
    if (space.colorGroup) {
      value += this.evaluateColorGroupValue(space.colorGroup, playerId, position);
    }

    // Railroad value (network effect)
    if (space.type === SPACE_TYPES.RAILROAD) {
      value += this.evaluateRailroadValue(playerId);
    }

    // Utility value
    if (space.type === SPACE_TYPES.UTILITY) {
      value += this.evaluateUtilityValue(playerId);
    }

    // Position value (properties closer to GO are landed on more)
    value += this.evaluatePositionValue(position);

    // Blocking value (preventing monopolies)
    value += this.evaluateBlockingValue(space.colorGroup, playerId, allPlayers);

    return Math.min(100, Math.max(0, value));
  }

  // Evaluate color group strategic value
  evaluateColorGroupValue(colorGroup, playerId, position) {
    if (!colorGroup) return 0;

    const groupSize = COLOR_GROUP_SIZES[colorGroup] || 3;
    const owned = this.getOwnedInGroup(colorGroup, playerId);
    const wouldOwn = owned + 1;

    // Massive bonus for completing monopoly
    if (wouldOwn === groupSize) {
      return 40;
    }

    // Good bonus for getting 2/3 or 1/2
    if (wouldOwn === groupSize - 1) {
      return 20;
    }

    // Small bonus for starting collection
    return 5;
  }

  // Count owned properties in a color group
  getOwnedInGroup(colorGroup, playerId) {
    let count = 0;
    BOARD_SPACES.forEach((space, pos) => {
      if (space.colorGroup === colorGroup && this.propertyManager.getOwner(pos) === playerId) {
        count++;
      }
    });
    return count;
  }

  // Railroad network value
  evaluateRailroadValue(playerId) {
    const railroads = [5, 15, 25, 35];
    let owned = 0;
    railroads.forEach(pos => {
      if (this.propertyManager.getOwner(pos) === playerId) {
        owned++;
      }
    });

    // Each additional railroad increases rent significantly
    return owned * 8;
  }

  // Utility pair value
  evaluateUtilityValue(playerId) {
    const utilities = [12, 28];
    let owned = 0;
    utilities.forEach(pos => {
      if (this.propertyManager.getOwner(pos) === playerId) {
        owned++;
      }
    });

    return owned === 1 ? 15 : 5;
  }

  // Position on board affects landing probability
  evaluatePositionValue(position) {
    // Properties 5-15 spaces from jail are more likely to be landed on
    // due to players rolling out of jail
    const distanceFromJail = (position - 10 + 40) % 40;
    if (distanceFromJail >= 5 && distanceFromJail <= 12) {
      return 5;
    }
    return 0;
  }

  // Value of blocking other players from monopolies
  evaluateBlockingValue(colorGroup, playerId, allPlayers) {
    if (!colorGroup) return 0;

    let blockValue = 0;
    const groupSize = COLOR_GROUP_SIZES[colorGroup] || 3;

    allPlayers.forEach(player => {
      if (player.id !== playerId && !player.isBankrupt) {
        const theirOwned = this.getOwnedInGroup(colorGroup, player.id);
        // High value if blocking their monopoly
        if (theirOwned === groupSize - 1) {
          blockValue += 25;
        }
      }
    });

    return blockValue;
  }

  // Should AI buy this property at this price?
  shouldBuy(position, playerId, playerMoney, allPlayers, difficulty) {
    const space = BOARD_SPACES[position];
    if (!space.price) return false;
    if (playerMoney < space.price) return false;

    const value = this.evaluateProperty(position, playerId, allPlayers);
    
    // Calculate max price willing to pay based on value and difficulty
    const multipliers = {
      easy: 0.6,
      medium: 0.8,
      hard: 1.0,
      expert: 1.2
    };

    const multiplier = multipliers[difficulty] || 0.8;
    const maxWillingToPay = space.price * multiplier * (value / 50);

    // Always buy if completing monopoly
    if (space.colorGroup && this.wouldCompleteMonopoly(space.colorGroup, playerId)) {
      return true;
    }

    // Check if we have enough reserves
    const reserveNeeded = this.calculateReserves(difficulty);
    if (playerMoney - space.price < reserveNeeded) {
      // Only buy high-value properties if low on cash
      return value > 60;
    }

    return true;
  }

  // Check if buying would complete a monopoly
  wouldCompleteMonopoly(colorGroup, playerId) {
    const groupSize = COLOR_GROUP_SIZES[colorGroup] || 3;
    const owned = this.getOwnedInGroup(colorGroup, playerId);
    return owned === groupSize - 1;
  }

  // Calculate reserve money AI should keep
  calculateReserves(difficulty) {
    switch (difficulty) {
      case 'easy': return 100;
      case 'medium': return 200;
      case 'hard': return 300;
      case 'expert': return 400;
      default: return 200;
    }
  }

  // Get max auction bid for a property
  getMaxAuctionBid(position, playerId, playerMoney, allPlayers, difficulty) {
    const space = BOARD_SPACES[position];
    if (!space.price) return 0;

    const value = this.evaluateProperty(position, playerId, allPlayers);
    const basePrice = space.price;

    const multipliers = {
      easy: 0.5,
      medium: 0.7,
      hard: 0.9,
      expert: 1.1
    };

    const multiplier = multipliers[difficulty] || 0.7;
    let maxBid = Math.floor(basePrice * multiplier * (value / 50 + 0.5));

    // Never bid more than we can afford minus reserves
    const reserves = this.calculateReserves(difficulty);
    maxBid = Math.min(maxBid, playerMoney - reserves);

    // But if completing monopoly, bid higher
    if (space.colorGroup && this.wouldCompleteMonopoly(space.colorGroup, playerId)) {
      maxBid = Math.min(playerMoney - 50, basePrice * 1.5);
    }

    return Math.max(0, Math.floor(maxBid));
  }
}

export default PropertyEvaluator;
