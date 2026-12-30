// Trading System

import { BOARD_SPACES } from './Board.js';
import eventBus from '../utils/EventBus.js';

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
      if (propertyManager.getHouses(pos) > 0) {
        return { valid: false, reason: `Sell houses on ${BOARD_SPACES[pos].name} first` };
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
      if (propertyManager.getHouses(pos) > 0) {
        return { valid: false, reason: `Sell houses on ${BOARD_SPACES[pos].name} first` };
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
    const trade = this.currentTrade;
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

    // Transfer properties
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

    // Transfer jail cards
    for (let i = 0; i < trade.offering.jailCards; i++) {
      from.useGetOutOfJailCard();
      to.addGetOutOfJailCard();
    }
    for (let i = 0; i < trade.requesting.jailCards; i++) {
      to.useGetOutOfJailCard();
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

export default TradeManager;
