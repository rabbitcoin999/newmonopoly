// Dice rolling logic

import { randomInt } from '../utils/Helpers.js';

export class Dice {
  constructor() {
    this.die1 = 1;
    this.die2 = 1;
    this.lastRoll = null;
  }

  // Roll both dice
  roll() {
    this.die1 = randomInt(1, 6);
    this.die2 = randomInt(1, 6);
    
    this.lastRoll = {
      die1: this.die1,
      die2: this.die2,
      total: this.die1 + this.die2,
      isDoubles: this.die1 === this.die2
    };
    
    return this.lastRoll;
  }

  // Get total of last roll
  getTotal() {
    return this.die1 + this.die2;
  }

  // Check if last roll was doubles
  isDoubles() {
    return this.die1 === this.die2;
  }

  // Get individual die values
  getValues() {
    return [this.die1, this.die2];
  }

  // Get last roll info
  getLastRoll() {
    return this.lastRoll;
  }

  // Set specific values (for testing or animation purposes)
  setValues(die1, die2) {
    this.die1 = die1;
    this.die2 = die2;
    this.lastRoll = {
      die1,
      die2,
      total: die1 + die2,
      isDoubles: die1 === die2
    };
  }
}

export default Dice;
