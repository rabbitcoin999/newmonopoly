// Trading System

import { BOARD_SPACES, SPACE_TYPES } from './Board.js';
import eventBus from '../utils/EventBus.js';

// Money / jail-card amounts must be whole numbers >= 0
function isValidAmount(value) {
  return Number.isInteger(value) && value >= 0;
}

// Property positions must be tradeable board spaces (owned by a player)
function isTradeablePosition(position) {
  if (!Number.isInteger(position) || position < 0 || position >= BOARD_SPACES.length) {
    return false;
  }
  const type = BOARD_SPACES[position].type;
  return type === SPACE_TYPES.PROPERTY ||
         type === SPACE_TYPES.RAILROAD ||
         type === SPACE_TYPES.UTILITY;
}

export class TradeOffer {
  constructor(fromPlayer, toPlayer) {
    this.fromPlayer = fromPlayer;
    this.toPlayer = toPlayer;
    this.offering = {
      properties: [],
      money: 0,
      jailCards: 0
    };
    this.requesting = {
      properties: [],
      money: 0,
      jailCards: 0
    };
    this.status = 'pending'; // pending, accepted, rejected, cancelled
  }

  // Add property to offer
  offerProperty(position) {
    if (!this.offering.properties.includes(position)) {
      this.offering.properties.push(position);
    }
  }

  // Remove property from offer
  removeOfferedProperty(position) {
    const index = this.offering.properties.indexOf(position);
    if (index > -1) {
      this.offering.properties.splice(index, 1);
    }
  }

  // Add property to request
  requestProperty(position) {
    if (!this.requesting.properties.includes(position)) {
      this.requesting.properties.push(position);
    }
  }

  // Remove property from request
  removeRequestedProperty(position) {
    const index = this.requesting.properties.indexOf(position);
    if (index > -1) {
      this.requesting.properties.splice(index, 1);
    }
  }

  // Set offered money
  setOfferedMoney(amount) {
    this.offering.money = Math.max(0, Math.floor(amount));
  }

  // Set requested money
  setRequestedMoney(amount) {
    this.requesting.money = Math.max(0, Math.floor(amount));
  }

  // Offer jail card
  offerJailCard(count = 1) {
    this.offering.jailCards = Math.min(count, this.fromPlayer.getOutOfJailCards);
  }

  // Request jail card
  requestJailCard(count = 1) {
    this.requesting.jailCards = Math.min(count, this.toPlayer.getOutOfJailCards);
  }

  // Validate the trade
  isValid(propertyManager) {
    // Bankrupt players have nothing to trade
    if (this.fromPlayer.isBankrupt || this.toPlayer.isBankrupt) {
      return { valid: false, reason: 'Bankrupt players cannot trade' };
    }

    // Amounts must be whole, non-negative numbers
    if (!isValidAmount(this.offering.money) || !isValidAmount(this.requesting.money)) {
      return { valid: false, reason: 'Money amounts must be whole numbers of at least 0' };
    }
    if (!isValidAmount(this.offering.jailCards) || !isValidAmount(this.requesting.jailCards)) {
      return { valid: false, reason: 'Jail card counts must be whole numbers of at least 0' };
    }

    // Property lists: valid positions, no duplicates within a side, and no
    // property on both sides of the same trade
    const seen = new Set();
    for (const pos of this.offering.properties) {
      if (!isTradeablePosition(pos)) {
        return { valid: false, reason: 'Invalid property in offer' };
      }
      if (seen.has(pos)) {
        return { valid: false, reason: `Duplicate property in offer: ${BOARD_SPACES[pos].name}` };
      }
      seen.add(pos);
    }
    for (const pos of this.requesting.properties) {
      if (!isTradeablePosition(pos)) {
        return { valid: false, reason: 'Invalid property in request' };
      }
      if (seen.has(pos)) {
        return { valid: false, reason: `${BOARD_SPACES[pos].name} cannot be both offered and requested` };
      }
      seen.add(pos);
    }

    // Check offering player can provide what they're offering
    if (this.offering.money > this.fromPlayer.money) {
      return { valid: false, reason: 'Insufficient funds to offer' };
    }

    if (this.offering.jailCards > this.fromPlayer.getOutOfJailCards) {
      return { valid: false, reason: 'Not enough Get Out of Jail cards to offer' };
    }

    for (const pos of this.offering.properties) {
      if (propertyManager.getOwner(pos) !== this.fromPlayer.id) {
        return { valid: false, reason: `You don't own ${BOARD_SPACES[pos].name}` };
      }
      // A property can only be traded while NO property in its color group
      // has buildings - not just the traded one itself
      if (propertyManager.groupHasBuildings(pos)) {
        return { valid: false, reason: `Sell houses on ${BOARD_SPACES[pos].name}'s color group first` };
      }
    }

    // Check receiving player can provide what's requested
    if (this.requesting.money > this.toPlayer.money) {
      return { valid: false, reason: 'Other player has insufficient funds' };
    }

    if (this.requesting.jailCards > this.toPlayer.getOutOfJailCards) {
      return { valid: false, reason: 'Other player lacks Get Out of Jail cards' };
    }

    for (const pos of this.requesting.properties) {
      if (propertyManager.getOwner(pos) !== this.toPlayer.id) {
        return { valid: false, reason: `Other player doesn't own ${BOARD_SPACES[pos].name}` };
      }
      if (propertyManager.groupHasBuildings(pos)) {
        return { valid: false, reason: `Sell houses on ${BOARD_SPACES[pos].name}'s color group first` };
      }
    }

    // Trade must involve something
    const hasOffering = this.offering.properties.length > 0 || 
                        this.offering.money > 0 || 
                        this.offering.jailCards > 0;
    const hasRequest = this.requesting.properties.length > 0 || 
                       this.requesting.money > 0 || 
                       this.requesting.jailCards > 0;

    if (!hasOffering && !hasRequest) {
      return { valid: false, reason: 'Trade must include something' };
    }

    return { valid: true };
  }

  // Get summary for display
  getSummary() {
    return {
      from: this.fromPlayer.name,
      to: this.toPlayer.name,
      offering: {
        properties: this.offering.properties.map(pos => BOARD_SPACES[pos].name),
        money: this.offering.money,
        jailCards: this.offering.jailCards
      },
      requesting: {
        properties: this.requesting.properties.map(pos => BOARD_SPACES[pos].name),
        money: this.requesting.money,
        jailCards: this.requesting.jailCards
      }
    };
  }
}

export class TradeManager {
  constructor(gameState) {
    this.gameState = gameState;
    this.currentTrade = null;
  }

  // Create a new trade offer
  createTrade(fromPlayer, toPlayer) {
    this.currentTrade = new TradeOffer(fromPlayer, toPlayer);
    eventBus.emit('trade:created', { trade: this.currentTrade });
    return this.currentTrade;
  }

  // Submit trade for review
  submitTrade() {
    if (!this.currentTrade) return { success: false, reason: 'No active trade' };

    const validation = this.currentTrade.isValid(this.gameState.propertyManager);
    if (!validation.valid) {
      return { success: false, reason: validation.reason };
    }

    this.currentTrade.status = 'pending';
    eventBus.emit('trade:submitted', { trade: this.currentTrade });

    return { success: true, trade: this.currentTrade };
  }

  // Accept the current trade
  acceptTrade() {
    if (!this.currentTrade || this.currentTrade.status !== 'pending') {
      return { success: false, reason: 'No pending trade' };
    }

    // Re-validate before executing
    const validation = this.currentTrade.isValid(this.gameState.propertyManager);
    if (!validation.valid) {
      return { success: false, reason: validation.reason };
    }

    // Execute the trade
    this.executeTrade();
    
    this.currentTrade.status = 'accepted';
    eventBus.emit('trade:accepted', { trade: this.currentTrade });
    
    const result = { success: true, trade: this.currentTrade };
    this.currentTrade = null;
    return result;
  }

  // Reject the current trade
  rejectTrade() {
    if (!this.currentTrade) {
      return { success: false, reason: 'No active trade' };
    }

    this.currentTrade.status = 'rejected';
    eventBus.emit('trade:rejected', { trade: this.currentTrade });
    
    const result = { success: true, trade: this.currentTrade };
    this.currentTrade = null;
    return result;
  }

  // Cancel the current trade
  cancelTrade() {
    if (!this.currentTrade) {
      return { success: false, reason: 'No active trade' };
    }

    this.currentTrade.status = 'cancelled';
    eventBus.emit('trade:cancelled', { trade: this.currentTrade });
    
    this.currentTrade = null;
    return { success: true };
  }

  // Execute the trade (transfer assets)
  executeTrade() {
    this.executeTradeOffer(this.currentTrade);
  }

  // Transfer the assets of any TradeOffer. Shared by the single-player
  // TradeManager flow and the host-authoritative online trade execution.
  executeTradeOffer(trade) {
    if (!trade) return;
    const from = trade.fromPlayer;
    const to = trade.toPlayer;
    const pm = this.gameState.propertyManager;

    // Transfer money
    if (trade.offering.money > 0) {
      from.removeMoney(trade.offering.money);
      to.addMoney(trade.offering.money);
    }
    if (trade.requesting.money > 0) {
      to.removeMoney(trade.requesting.money);
      from.addMoney(trade.requesting.money);
    }

    // Transfer properties (a mortgaged property stays mortgaged - only the
    // owner changes)
    trade.offering.properties.forEach(pos => {
      pm.setOwner(pos, to.id);
      from.removeProperty(pos);
      to.addProperty(pos);
    });
    trade.requesting.properties.forEach(pos => {
      pm.setOwner(pos, from.id);
      to.removeProperty(pos);
      from.addProperty(pos);
    });

    // Transfer jail cards. removeGetOutOfJailCard only decrements the count:
    // useGetOutOfJailCard would also release the giver from jail, which must
    // not happen just because they traded a card away.
    for (let i = 0; i < trade.offering.jailCards; i++) {
      from.removeGetOutOfJailCard();
      to.addGetOutOfJailCard();
    }
    for (let i = 0; i < trade.requesting.jailCards; i++) {
      to.removeGetOutOfJailCard();
      from.addGetOutOfJailCard();
    }

    eventBus.emit('trade:executed', { trade });
  }

  // Get tradeable properties for a player
  getTradeableProperties(playerId) {
    const properties = this.gameState.propertyManager.getPlayerProperties(playerId);
    return properties.filter(prop => prop.houses === 0 && !prop.mortgaged);
  }
}

/**
 * Rebuild a TradeOffer from a plain (network-safe) payload so the host can
 * validate and execute a trade that arrived over realtime. The payload only
 * ever carries seat indexes and numbers - never Player objects.
 * @param {Player} fromPlayer proposing seat's player object
 * @param {Player} toPlayer responding seat's player object
 * @param {{offering?: Object, requesting?: Object}} payload
 * @returns {TradeOffer}
 */
export function tradeOfferFromPayload(fromPlayer, toPlayer, payload = {}) {
  const offer = new TradeOffer(fromPlayer, toPlayer);
  const side = (raw) => ({
    properties: Array.isArray(raw?.properties) ? [...raw.properties] : [],
    money: raw?.money ?? 0,
    jailCards: raw?.jailCards ?? 0
  });
  offer.offering = side(payload.offering);
  offer.requesting = side(payload.requesting);
  return offer;
}

export default TradeManager;
