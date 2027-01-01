// Player class

import { STARTING_MONEY, PLAYER_TYPES, TOKENS } from '../utils/Constants.js';

export class Player {
  constructor(id, name, token, type = PLAYER_TYPES.HUMAN, networkPlayerId = null) {
    this.id = id;
    this.name = name;
    this.token = token;
    this.type = type;
    this.money = STARTING_MONEY;
    this.position = 0;
    this.properties = [];
    this.inJail = false;
    this.jailTurns = 0;
    this.getOutOfJailCards = 0;
    this.isBankrupt = false;
    this.doublesCount = 0;
    this.networkPlayerId = networkPlayerId; // For multiplayer - UUID from Supabase
  }

  // Check if this seat is driven by the human sitting at THIS browser.
  // Every browser marks its own seat human and the other human seats remote
  // (see GameState.applyLocalSeat), so this is also "should this screen show
  // prompts for this player".
  isHuman() {
    return this.type === PLAYER_TYPES.HUMAN;
  }

  // Check if this seat is a human playing from another browser: their decisions
  // arrive over the network, so this screen must not decide for them
  isRemote() {
    return this.type === PLAYER_TYPES.REMOTE;
  }

  // Check if player is driven by an AI brain. Remote humans are NOT AI - the
  // host must never play their turns for them.
  isAI() {
    return this.type !== PLAYER_TYPES.HUMAN && this.type !== PLAYER_TYPES.REMOTE;
  }

  // Add money to player
  addMoney(amount) {
    this.money += amount;
    return this.money;
  }

  // Remove money from player (returns false if insufficient)
  removeMoney(amount) {
    if (this.money >= amount) {
      this.money -= amount;
      return true;
    }
    return false;
  }

  // Check if player can afford amount
  canAfford(amount) {
    return this.money >= amount;
  }

  // Move player to new position
  moveTo(position) {
    this.position = position % 40;
  }

  // Move player forward by steps
  moveForward(steps) {
    const oldPosition = this.position;
    this.position = (this.position + steps) % 40;
    // Return true if passed GO
    return this.position < oldPosition;
  }

  // Add property to player's ownership
  addProperty(propertyPosition) {
    if (!this.properties.includes(propertyPosition)) {
      this.properties.push(propertyPosition);
    }
  }

  // Remove property from player's ownership
  removeProperty(propertyPosition) {
    const index = this.properties.indexOf(propertyPosition);
    if (index > -1) {
      this.properties.splice(index, 1);
    }
  }

  // Check if player owns a property
  ownsProperty(propertyPosition) {
    return this.properties.includes(propertyPosition);
  }

  // Send player to jail
  goToJail() {
    this.inJail = true;
    this.jailTurns = 0;
    this.position = 10; // Jail position
    this.doublesCount = 0;
  }

  // Release player from jail
  leaveJail() {
    this.inJail = false;
    this.jailTurns = 0;
  }

  // Alias for leaveJail
  releaseFromJail() {
    this.leaveJail();
  }

  // Increment jail turns
  incrementJailTurns() {
    this.jailTurns++;
  }

  // Use get out of jail free card
  useGetOutOfJailCard() {
    if (this.getOutOfJailCards > 0) {
      this.getOutOfJailCards--;
      this.leaveJail();
      return true;
    }
    return false;
  }

  // Give a get out of jail free card away WITHOUT changing jail state.
  // useGetOutOfJailCard() also leaves jail, which must only happen when the
  // card is actually played - not when it is traded or handed over.
  removeGetOutOfJailCard() {
    if (this.getOutOfJailCards > 0) {
      this.getOutOfJailCards--;
      return true;
    }
    return false;
  }

  // Add get out of jail free card
  addGetOutOfJailCard() {
    this.getOutOfJailCards++;
  }

  // Get token info
  getTokenInfo() {
    return TOKENS[this.token];
  }

  // Get token emoji
  getTokenEmoji() {
    return TOKENS[this.token]?.emoji || '👤';
  }

  // Get total assets (money + property values + house values)
  getTotalAssets(propertyData) {
    let total = this.money;
    // Add property values would need property data
    return total;
  }

  // Declare bankruptcy
  declareBankruptcy() {
    this.isBankrupt = true;
    this.properties = [];
    this.money = 0;
  }

  // Go bankrupt (alias)
  goBankrupt() {
    this.declareBankruptcy();
  }

  // Serialize for saving
  toJSON() {
    return {
      id: this.id,
      name: this.name,
      token: this.token,
      type: this.type,
      money: this.money,
      position: this.position,
      properties: [...this.properties],
      inJail: this.inJail,
      jailTurns: this.jailTurns,
      getOutOfJailCards: this.getOutOfJailCards,
      isBankrupt: this.isBankrupt,
      networkPlayerId: this.networkPlayerId
    };
  }

  // Create from saved data
  static fromJSON(data) {
    const player = new Player(data.id, data.name, data.token, data.type, data.networkPlayerId);
    player.money = data.money;
    player.position = data.position;
    player.properties = [...data.properties];
    player.inJail = data.inJail;
    player.jailTurns = data.jailTurns;
    player.getOutOfJailCards = data.getOutOfJailCards;
    player.isBankrupt = data.isBankrupt;
    return player;
  }
}

export default Player;
