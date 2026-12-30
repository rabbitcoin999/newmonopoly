// AI Player Controller

import { PropertyEvaluator } from './PropertyEvaluator.js';
import { BOARD_SPACES, SPACE_TYPES, COLOR_GROUP_SIZES } from '../core/Board.js';
import { PLAYER_TYPES } from '../utils/Constants.js';
import eventBus from '../utils/EventBus.js';

export class AIPlayer {
  constructor(player, gameState) {
    this.player = player;
    this.gameState = gameState;
    this.propertyEvaluator = new PropertyEvaluator(gameState.propertyManager);
    this.difficulty = this.getDifficulty();
  }

  getDifficulty() {
    switch (this.player.type) {
      case PLAYER_TYPES.AI_EASY: return 'easy';
      case PLAYER_TYPES.AI_MEDIUM: return 'medium';
      case PLAYER_TYPES.AI_HARD: return 'hard';
      case PLAYER_TYPES.AI_EXPERT: return 'expert';
      default: return 'medium';
    }
  }

  // Main decision entry point
  makeDecision(decisionType, context = {}) {
    switch (decisionType) {
      case 'buy_property':
        return this.decideBuyProperty(context.position);
      case 'auction_bid':
        return this.decideAuctionBid(context.position, context.currentBid);
      case 'jail':
        return this.decideJailAction();
      case 'build':
        return this.decideBuild();
      case 'mortgage':
        return this.decideMortgage(context.amountNeeded);
      case 'trade':
        return this.evaluateTrade(context.offer);
      default:
        return null;
    }
  }

  // Decide whether to buy a property
  decideBuyProperty(position) {
    const shouldBuy = this.propertyEvaluator.shouldBuy(
      position,
      this.player.id,
      this.player.money,
      this.gameState.players,
      this.difficulty
    );

    return { action: shouldBuy ? 'buy' : 'auction' };
  }

  // Decide auction bid
  decideAuctionBid(position, currentBid) {
    const maxBid = this.propertyEvaluator.getMaxAuctionBid(
      position,
      this.player.id,
      this.player.money,
      this.gameState.players,
      this.difficulty
    );

    if (currentBid >= maxBid || currentBid >= this.player.money - 50) {
      return { action: 'pass' };
    }

    // Calculate bid increment
    let increment;
    switch (this.difficulty) {
      case 'easy':
        increment = Math.floor(Math.random() * 10) + 1;
        break;
      case 'medium':
        increment = Math.floor(Math.random() * 15) + 5;
        break;
      case 'hard':
        increment = Math.floor(Math.random() * 20) + 10;
        break;
      case 'expert':
        // Expert bids just enough to win
        increment = 1;
        break;
      default:
        increment = Math.floor(Math.random() * 15) + 5;
    }

    const newBid = Math.min(currentBid + increment, maxBid);
    return { action: 'bid', amount: newBid };
  }

  // Decide jail action
  decideJailAction() {
    const jailTurns = this.player.jailTurns;
    const hasCard = this.player.getOutOfJailCards > 0;
    const canAffordBail = this.player.money >= 50;

    // Expert: Stay in jail early game to avoid buying, pay late game
    if (this.difficulty === 'expert') {
      const earlyGame = this.gameState.turnNumber < 20;
      if (earlyGame && jailTurns < 3) {
        return { action: 'roll' };
      }
    }

    // If last turn in jail, must pay or use card
    if (jailTurns >= 3) {
      if (hasCard) return { action: 'use_card' };
      if (canAffordBail) return { action: 'pay' };
      return { action: 'roll' }; // Will be forced to pay
    }

    // Easy AI always tries to roll
    if (this.difficulty === 'easy') {
      return { action: 'roll' };
    }

    // Medium/Hard: Use card if have one, otherwise roll
    if (hasCard && (this.difficulty === 'hard' || Math.random() > 0.5)) {
      return { action: 'use_card' };
    }

    // Hard/Expert: Pay if we have monopolies to build on
    if ((this.difficulty === 'hard' || this.difficulty === 'expert') && canAffordBail) {
      if (this.hasMonopolyToBuild()) {
        return { action: 'pay' };
      }
    }

    return { action: 'roll' };
  }

  // Check if AI has a monopoly worth building on
  hasMonopolyToBuild() {
    const properties = this.gameState.propertyManager.getPlayerProperties(this.player.id);
    
    for (const prop of properties) {
      const space = BOARD_SPACES[prop.position];
      if (space.colorGroup) {
        if (this.gameState.propertyManager.ownsColorGroup(this.player.id, space.colorGroup)) {
          if (prop.houses < 5 && !prop.mortgaged) {
            return true;
          }
        }
      }
    }
    return false;
  }

  // Decide what to build
  decideBuild() {
    if (this.difficulty === 'easy') {
      // Easy AI doesn't build strategically
      return { action: 'skip' };
    }

    const properties = this.gameState.propertyManager.getPlayerProperties(this.player.id);
    const buildTargets = [];

    // Find properties we can build on
    properties.forEach(prop => {
      const space = BOARD_SPACES[prop.position];
      if (!space.colorGroup || prop.mortgaged) return;
      
      if (!this.gameState.propertyManager.ownsColorGroup(this.player.id, space.colorGroup)) {
        return;
      }

      if (prop.houses < 5 && this.gameState.propertyManager.canBuildHouseEvenly(prop.position, this.player.id)) {
        const cost = space.houseCost;
        if (this.player.money - cost >= this.getMinReserve()) {
          buildTargets.push({
            position: prop.position,
            houses: prop.houses,
            cost,
            rentIncrease: this.calculateRentIncrease(space, prop.houses)
          });
        }
      }
    });

    if (buildTargets.length === 0) {
      return { action: 'skip' };
    }

    // Sort by value (rent increase per dollar spent)
    buildTargets.sort((a, b) => (b.rentIncrease / b.cost) - (a.rentIncrease / a.cost));

    // Hard/Expert builds multiple houses
    if (this.difficulty === 'hard' || this.difficulty === 'expert') {
      const builds = [];
      let budget = this.player.money - this.getMinReserve();
      
      for (const target of buildTargets) {
        if (target.cost <= budget) {
          builds.push(target.position);
          budget -= target.cost;
        }
      }
      
      return { action: 'build', positions: builds };
    }

    // Medium builds one at a time
    return { action: 'build', positions: [buildTargets[0].position] };
  }

  // Calculate rent increase from adding a house
  calculateRentIncrease(space, currentHouses) {
    const rents = space.rent || [];
    const currentRent = currentHouses === 0 ? space.baseRent : rents[currentHouses - 1] || space.baseRent;
    const newRent = rents[currentHouses] || currentRent;
    return newRent - currentRent;
  }

  // Minimum reserve based on difficulty
  getMinReserve() {
    switch (this.difficulty) {
      case 'easy': return 50;
      case 'medium': return 150;
      case 'hard': return 250;
      case 'expert': return 350;
      default: return 150;
    }
  }

  // Decide what to mortgage when needing money
  decideMortgage(amountNeeded) {
    const properties = this.gameState.propertyManager.getPlayerProperties(this.player.id);
    const mortgageable = [];

    properties.forEach(prop => {
      if (!prop.mortgaged && prop.houses === 0) {
        const space = BOARD_SPACES[prop.position];
        mortgageable.push({
          position: prop.position,
          value: space.mortgage,
          isMonopoly: space.colorGroup && 
            this.gameState.propertyManager.ownsColorGroup(this.player.id, space.colorGroup),
          isRailroad: space.type === SPACE_TYPES.RAILROAD,
          isUtility: space.type === SPACE_TYPES.UTILITY
        });
      }
    });

    if (mortgageable.length === 0) {
      return { action: 'none', canRaise: 0 };
    }

    // Sort by priority (mortgage least valuable first)
    mortgageable.sort((a, b) => {
      // Never mortgage monopolies if possible
      if (a.isMonopoly !== b.isMonopoly) return a.isMonopoly ? 1 : -1;
      // Prefer keeping railroads
      if (a.isRailroad !== b.isRailroad) return a.isRailroad ? 1 : -1;
      // Sort by value
      return a.value - b.value;
    });

    const toMortgage = [];
    let raised = 0;

    for (const prop of mortgageable) {
      if (raised >= amountNeeded) break;
      toMortgage.push(prop.position);
      raised += prop.value;
    }

    return { action: 'mortgage', positions: toMortgage, canRaise: raised };
  }

  // Evaluate a trade offer
  evaluateTrade(offer) {
    // offer = { from, to, give: { properties, money }, want: { properties, money } }
    
    let giveValue = offer.give.money || 0;
    let wantValue = offer.want.money || 0;

    // Evaluate properties being given away
    (offer.give.properties || []).forEach(pos => {
      giveValue += this.evaluatePropertyForTrade(pos, this.player.id, false);
    });

    // Evaluate properties being received
    (offer.want.properties || []).forEach(pos => {
      wantValue += this.evaluatePropertyForTrade(pos, this.player.id, true);
    });

    // Add value for completing monopolies
    (offer.want.properties || []).forEach(pos => {
      const space = BOARD_SPACES[pos];
      if (space.colorGroup) {
        const wouldComplete = this.wouldTradeCompleteMonopoly(
          space.colorGroup, 
          this.player.id,
          offer.want.properties || [],
          offer.give.properties || []
        );
        if (wouldComplete) {
          wantValue += 200; // Monopoly bonus
        }
      }
    });

    // Calculate acceptability based on difficulty
    const ratio = wantValue / (giveValue || 1);
    const thresholds = {
      easy: 0.7,    // Will accept bad deals
      medium: 0.9,  // Needs fair deals
      hard: 1.0,    // Only accepts good deals
      expert: 1.1   // Only accepts great deals
    };

    const threshold = thresholds[this.difficulty] || 0.9;
    
    return {
      accept: ratio >= threshold,
      giveValue,
      wantValue,
      ratio
    };
  }

  // Evaluate property value for trading
  evaluatePropertyForTrade(position, playerId, isReceiving) {
    const space = BOARD_SPACES[position];
    if (!space.price) return 0;

    let value = space.price;

    // Add value for color group progress
    if (space.colorGroup) {
      const owned = this.propertyEvaluator.getOwnedInGroup(space.colorGroup, playerId);
      const groupSize = COLOR_GROUP_SIZES[space.colorGroup] || 3;
      
      if (isReceiving) {
        // Higher value if it helps us
        if (owned === groupSize - 1) value *= 2.5; // Would complete monopoly
        else if (owned >= 1) value *= 1.5;
      } else {
        // Higher value if keeping helps us
        if (owned === groupSize) value *= 2.5; // Breaking our monopoly
        else if (owned === groupSize - 1) value *= 1.8;
      }
    }

    return value;
  }

  // Check if trade would complete a monopoly
  wouldTradeCompleteMonopoly(colorGroup, playerId, receiving, giving) {
    const groupSize = COLOR_GROUP_SIZES[colorGroup] || 3;
    let owned = this.propertyEvaluator.getOwnedInGroup(colorGroup, playerId);
    
    // Add receiving properties
    receiving.forEach(pos => {
      if (BOARD_SPACES[pos].colorGroup === colorGroup) owned++;
    });
    
    // Remove giving properties
    giving.forEach(pos => {
      if (BOARD_SPACES[pos].colorGroup === colorGroup) owned--;
    });

    return owned === groupSize;
  }
}

export default AIPlayer;
