// Core Game State Management

import { Player } from './Player.js';
import { Dice } from './Dice.js';
import { PropertyManager } from './Property.js';
import { CardDeck, CARD_TYPES } from './Cards.js';
import { Auction } from './Auction.js';
import { BOARD_SPACES, SPACE_TYPES } from './Board.js';
import { GAME_PHASES, TURN_PHASES, GO_SALARY, JAIL_POSITION, GO_TO_JAIL_POSITION, INCOME_TAX, LUXURY_TAX, JAIL_BAIL, PLAYER_TYPES, FAST_MODE, STARTING_MONEY } from '../utils/Constants.js';
import { normalizeTurnTimerSeconds, TURN_TIMER_MIN_DECISION_SECONDS } from './turnTimer.js';
import { GAME_LOG_MAX_ENTRIES } from './gameLog.js';
import {
  pickRandomRoundEvent,
  shouldStartRoundEvent,
  isRoundEventActive,
  sanitizeRoundEvent
} from './roundEvents.js';
import {
  createPlayerStats,
  recordRentCollected,
  recordRentPaid,
  recordJail,
  recordPassedGo,
  sanitizePlayerStats
} from './playerStats.js';
import eventBus from '../utils/EventBus.js';

export class GameState {
  constructor() {
    this.phase = GAME_PHASES.SETUP;
    this.turnPhase = TURN_PHASES.PRE_ROLL;
    this.players = [];
    this.currentPlayerIndex = 0;
    this.turnNumber = 1;
    this.dice = new Dice();
    this.propertyManager = new PropertyManager();
    this.cardDeck = new CardDeck();
    this.auction = new Auction();
    this.doublesCount = 0;
    this.lastDiceRoll = null;
    this.winner = null;
    this.pendingCard = null; // Card being executed
    this.pendingCardRent = null; // Special rent modifier from card
    this.pendingDebts = []; // Queue of unresolved human debts (FIFO)
    // One pending trade offer (plain data, host-authoritative). It lives in
    // the game state so every screen can rebuild the trade UI from a
    // snapshot. null when no trade is on the table.
    this.pendingTrade = null;
    // Small ordered log of player-visible events (cards, rent, tax,
    // bankruptcy). Snapshots carry it so clients can replay the popup/HUD
    // messages once without re-showing them on later snapshots.
    this.eventSeq = 0;
    this.recentEvents = [];
    // Fast Mode match preset (see FAST_MODE in Constants.js). Off by
    // default; old saves and normal games never set it.
    this.fastMode = false;
    // Optional turn timer (online games; host-authoritative). Configured
    // seconds (0 = off) come from the room settings. The deadline lives only
    // in the host's memory - snapshots carry {seconds, running, secondsLeft}
    // so clients can render the countdown without trusting device clocks.
    this.turnTimerSeconds = 0;
    this.turnTimerDeadline = null;   // host epoch ms while running
    this.turnTimerRemaining = null;  // ms left while paused
    this.turnTimerSnapshot = { seconds: 0, running: false, secondsLeft: null };
    // Per-player statistics (rent in/out, jail, GO, most profitable
    // property) - accumulated here so snapshots/saves carry the numbers
    this.playerStats = {};
    // Random round events (Fast Mode only, option flag) and the event that
    // is active for the current round (null when none)
    this.randomEvents = false;
    this.activeRoundEvent = null;
  }

  // GO salary actually paid this game (Fast Mode pays less; the doubled-GO
  // round event doubles it again for that round)
  get goSalary() {
    const base = this.fastMode ? FAST_MODE.GO_SALARY : GO_SALARY;
    return this.isRoundEventActive('go2x') ? base * 2 : base;
  }

  // Multiplier applied to all rent (streets, railroads, utilities and the
  // Chance card rent modifiers). Fast Mode doubles it; the rent round event
  // raises it to 3x for that round. Normal mode is always 1.
  get rentMultiplier() {
    if (!this.fastMode) return 1;
    return this.isRoundEventActive('rent3x') ? 3 : FAST_MODE.RENT_MULTIPLIER;
  }

  /**
   * Record a player-visible event for snapshot clients. Host/single-player
   * listeners fire directly as before; clients replay unseen ids once.
   */
  recordSnapshotEvent(event, data) {
    const record = { id: ++this.eventSeq, event, data };
    this.recentEvents.push(record);
    // Cap shared with the game log (the log shows exactly these records)
    if (this.recentEvents.length > GAME_LOG_MAX_ENTRIES) {
      this.recentEvents.splice(0, this.recentEvents.length - GAME_LOG_MAX_ENTRIES);
    }
    return record;
  }

  // Initialize game with player configs.
  // `options.fastMode` enables the FAST_MODE match preset.
  initGame(playerConfigs, options = {}) {
    this.fastMode = !!options.fastMode;
    const startingMoney = this.fastMode ? FAST_MODE.STARTING_MONEY : STARTING_MONEY;

    this.players = playerConfigs.map((config, index) => {
      const player = new Player(index, config.name, config.token, config.type, config.networkPlayerId);
      player.money = startingMoney;
      return player;
    });

    this.phase = GAME_PHASES.PLAYING;
    this.turnPhase = TURN_PHASES.PRE_ROLL;
    this.currentPlayerIndex = 0;
    this.turnNumber = 1;
    this.doublesCount = 0;
    this.pendingDebts = [];
    this.eventSeq = 0;
    this.recentEvents = [];
    this.pendingCard = null;
    this.pendingCardRent = null;
    this.pendingTrade = null;
    this.winner = null;

    // A fresh match starts with the timer off; the multiplayer host turns it
    // on from the room settings right after initGame.
    this.setTurnTimerConfig(0);
    this.stopTurnTimer();
    this.turnTimerSnapshot = { seconds: 0, running: false, secondsLeft: null };

    // Random round events are a Fast Mode-only option, off by default
    this.randomEvents = !!options.randomEvents && this.fastMode;
    this.activeRoundEvent = null;

    // Fresh zeroed statistics for every player
    this.playerStats = {};
    this.players.forEach(player => {
      this.playerStats[player.id] = createPlayerStats();
    });

    // Fast Mode: deal a few random unowned properties to every player so the
    // board is in play from the start
    if (this.fastMode) {
      this.dealStartingProperties(FAST_MODE.FREE_PROPERTIES_PER_PLAYER);
    }

    eventBus.emit('game:started', {
      players: this.players,
      gameState: this,
      fastMode: this.fastMode
    });
    eventBus.emit('turn:started', { player: this.getCurrentPlayer(), turnNumber: this.turnNumber });
  }

  /**
   * Fast Mode starter: hand every player `count` random unowned properties
   * for free. Deals without replacement from all purchasable spaces.
   */
  dealStartingProperties(count) {
    const pool = BOARD_SPACES
      .filter(s => s.type === SPACE_TYPES.PROPERTY ||
                   s.type === SPACE_TYPES.RAILROAD ||
                   s.type === SPACE_TYPES.UTILITY)
      .map(s => s.position);

    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    let cursor = 0;
    for (const player of this.players) {
      for (let n = 0; n < count && cursor < pool.length; n++, cursor++) {
        const position = pool[cursor];
        this.propertyManager.setOwner(position, player.id);
        player.addProperty(position);
      }
    }
  }

  // Get current player
  getCurrentPlayer() {
    return this.players[this.currentPlayerIndex];
  }

  // Get active players (not bankrupt)
  getActivePlayers() {
    return this.players.filter(p => !p.isBankrupt);
  }

  // === RANDOM ROUND EVENTS (Fast Mode only) ===

  /** Is the given round event active for the current round? */
  isRoundEventActive(type) {
    return isRoundEventActive(this, type);
  }

  /**
   * The price actually charged for buying the unowned property at
   * `position` - 50% off while the half-price event runs, list price
   * otherwise (in every mode).
   * @param {number} position
   * @returns {number}
   */
  getPurchasePrice(position) {
    const price = BOARD_SPACES[position]?.price || 0;
    return this.isRoundEventActive('halfPrice') ? Math.floor(price / 2) : price;
  }

  /**
   * Round-event bookkeeping whenever the round number changes (endTurn).
   * An event whose round is over expires; every ROUND_EVENT_INTERVAL-th
   * round starts one new random event that lasts that whole round.
   */
  updateRoundEventForTurn() {
    if (this.activeRoundEvent && this.activeRoundEvent.round !== this.turnNumber) {
      this.activeRoundEvent = null;
    }
    // Start at most once per round: a round spans several turns, and only
    // the first endTurn into a 4th-round begins the event.
    const alreadyActive = this.activeRoundEvent?.round === this.turnNumber;
    if (!alreadyActive && shouldStartRoundEvent(this.turnNumber, {
      fastMode: this.fastMode,
      randomEvents: this.randomEvents
    })) {
      this.startRoundEvent(this.turnNumber);
    }
  }

  /**
   * Start the random event for this round and announce it (the snapshot
   * record carries it to every client).
   * @param {number} round
   * @returns {{type: string, round: number}}
   */
  startRoundEvent(round) {
    const event = pickRandomRoundEvent(round);
    this.activeRoundEvent = event;
    this.recordSnapshotEvent('roundEvent:started', { type: event.type, round });
    eventBus.emit('roundEvent:started', { type: event.type, round });
    return event;
  }

  // Roll dice and move player
  rollDice() {
    if (this.turnPhase !== TURN_PHASES.PRE_ROLL) {
      console.warn('Cannot roll dice in current phase:', this.turnPhase);
      return null;
    }

    const player = this.getCurrentPlayer();
    
    // If in jail, handle jail roll
    if (player.inJail) {
      return this.handleJailRoll();
    }

    this.turnPhase = TURN_PHASES.ROLLING;
    const roll = this.dice.roll();
    this.lastDiceRoll = roll;

    this.recordSnapshotEvent('dice:rolled', {
      playerId: player.id, die1: roll.die1, die2: roll.die2
    });
    eventBus.emit('dice:rolled', { player, roll });

    if (roll.isDoubles) {
      this.doublesCount++;
      
      // Three doubles = go to jail
      if (this.doublesCount >= 3) {
        this.recordSnapshotEvent('player:threeDoubles', { player: player.id });
        eventBus.emit('player:threeDoubles', { player });
        this.sendToJail(player);
        return roll;
      }
    }

    // Move player
    this.movePlayer(player, roll.total);
    
    return roll;
  }

  // Handle rolling while in jail
  handleJailRoll() {
    const player = this.getCurrentPlayer();
    const roll = this.dice.roll();
    this.lastDiceRoll = roll;

    this.recordSnapshotEvent('dice:rolled', {
      playerId: player.id, die1: roll.die1, die2: roll.die2
    });
    eventBus.emit('dice:rolled', { player, roll, inJail: true });

    if (roll.isDoubles) {
      // Rolled doubles - get out of jail free!
      player.leaveJail();
      this.recordSnapshotEvent('player:leftJail', { player: player.id, method: 'doubles' });
      eventBus.emit('player:leftJail', { player, method: 'doubles' });
      this.movePlayer(player, roll.total);
    } else {
      player.incrementJailTurns();

      if (player.jailTurns >= 3) {
        // Must pay and leave after 3 turns (liquidate/bankrupt if needed)
        const result = this.requestPayment(player, JAIL_BAIL, null, 'Forced jail bail');
        if (result.pending) {
          // Human must settle the debt modal first; leave jail when paid
          this.pendingDebt.afterPay = () => {
            player.leaveJail();
            this.recordSnapshotEvent('player:leftJail', { player: player.id, method: 'forced' });
            eventBus.emit('player:leftJail', { player, method: 'forced' });
            this.movePlayer(player, roll.total);
          };
        } else if (!result.bankrupt) {
          player.leaveJail();
          this.recordSnapshotEvent('player:leftJail', { player: player.id, method: 'forced' });
          eventBus.emit('player:leftJail', { player, method: 'forced' });
          this.movePlayer(player, roll.total);
        } else {
          // A bankrupt player cannot leave jail or move - put the turn in a
          // state where it can be ended and handed to the next player
          this.turnPhase = TURN_PHASES.POST_ROLL;
        }
      } else {
        // Still in jail. Set the phase before emitting so the broadcast that
        // this event triggers already says POST_ROLL (the turn can be ended).
        this.turnPhase = TURN_PHASES.POST_ROLL;
        this.recordSnapshotEvent('player:stayInJail', {
          player: player.id, turnsRemaining: 3 - player.jailTurns
        });
        eventBus.emit('player:stayInJail', { player, turnsRemaining: 3 - player.jailTurns });
      }
    }

    return roll;
  }

  // Pay bail to leave jail
  payJailBail() {
    const player = this.getCurrentPlayer();
    
    if (!player.inJail) return false;
    if (!player.canAfford(JAIL_BAIL)) return false;

    player.removeMoney(JAIL_BAIL);
    player.leaveJail();

    this.recordSnapshotEvent('player:leftJail', { player: player.id, method: 'paid' });
    eventBus.emit('player:leftJail', { player, method: 'paid' });
    eventBus.emit('player:moneyChanged', { player, amount: -JAIL_BAIL, reason: 'Jail Bail' });
    
    return true;
  }

  // Use get out of jail free card
  useJailCard() {
    const player = this.getCurrentPlayer();
    
    if (!player.inJail) return false;
    if (player.getOutOfJailCards <= 0) return false;

    player.useGetOutOfJailCard();
    this.recordSnapshotEvent('player:leftJail', { player: player.id, method: 'card' });
    eventBus.emit('player:leftJail', { player, method: 'card' });
    
    return true;
  }

  // Move player forward
  movePlayer(player, spaces) {
    this.turnPhase = TURN_PHASES.MOVING;
    
    const oldPosition = player.position;
    const passedGo = player.moveForward(spaces);
    
    // Collect the GO salary for passing GO
    if (passedGo) {
      player.addMoney(this.goSalary);
      // Statistics: times passing GO
      if (this.playerStats[player.id]) recordPassedGo(this.playerStats[player.id]);
      this.recordSnapshotEvent('player:passedGo', { player: player.id });
      eventBus.emit('player:passedGo', { player, amount: this.goSalary });
      eventBus.emit('player:moneyChanged', { player, amount: this.goSalary, reason: 'Passed GO' });
    }

    this.recordSnapshotEvent('player:moved', {
      playerId: player.id, from: oldPosition, to: player.position, spaces
    });
    eventBus.emit('player:moved', {
      player,
      from: oldPosition,
      to: player.position,
      spaces
    });

    // Handle landing
    this.handleLanding(player);
  }

  // Send player directly to jail
  sendToJail(player) {
    player.goToJail();
    this.doublesCount = 0;
    this.turnPhase = TURN_PHASES.POST_ROLL;

    // Statistics: times sent to jail (all three causes)
    if (this.playerStats[player.id]) recordJail(this.playerStats[player.id]);

    this.recordSnapshotEvent('player:sentToJail', { player: player.id });
    eventBus.emit('player:sentToJail', { player });
  }

  // Handle landing on a space
  handleLanding(player) {
    this.turnPhase = TURN_PHASES.LANDED;
    
    const space = BOARD_SPACES[player.position];
    
    eventBus.emit('player:landed', { player, space });

    switch (space.type) {
      case SPACE_TYPES.GO:
        // Already handled passing GO
        this.turnPhase = TURN_PHASES.POST_ROLL;
        break;

      case SPACE_TYPES.PROPERTY:
      case SPACE_TYPES.RAILROAD:
      case SPACE_TYPES.UTILITY:
        this.handlePropertyLanding(player, space);
        break;

      case SPACE_TYPES.TAX:
        this.handleTax(player, space);
        break;

      case SPACE_TYPES.CHANCE:
        this.handleChance(player);
        break;

      case SPACE_TYPES.COMMUNITY_CHEST:
        this.handleCommunityChest(player);
        break;

      case SPACE_TYPES.GO_TO_JAIL:
        this.sendToJail(player);
        break;

      case SPACE_TYPES.JAIL:
        // Just visiting
        this.turnPhase = TURN_PHASES.POST_ROLL;
        break;

      case SPACE_TYPES.FREE_PARKING:
        // Official rules: nothing happens
        this.turnPhase = TURN_PHASES.POST_ROLL;
        break;

      default:
        this.turnPhase = TURN_PHASES.POST_ROLL;
    }
  }

  // Handle landing on property
  handlePropertyLanding(player, space) {
    const propertyData = this.propertyManager.getProperty(space.position);
    
    // Note: owner === null/undefined means unowned; owner === 0 is valid (Player 1)
    if (propertyData.owner == null) {
      // Unowned - offer to buy or auction
      this.turnPhase = TURN_PHASES.ACTION;
      eventBus.emit('property:unowned', { player, space, price: space.price });
    } else if (propertyData.owner !== player.id) {
      // Owned by another player - pay rent
      if (!propertyData.mortgaged) {
        const diceTotal = this.lastDiceRoll?.total || 0;
        let rent = this.propertyManager.calculateRent(space.position, diceTotal);

        // Chance card modifiers from "Advance to nearest Railroad/Utility"
        if (this.pendingCardRent === 'railroad2x' && space.type === SPACE_TYPES.RAILROAD) {
          rent *= 2; // pay owner twice the rental
        } else if (this.pendingCardRent === 'utility10x' && space.type === SPACE_TYPES.UTILITY) {
          rent = diceTotal * 10; // 10x the dice, even with a single utility
        }

        // Fast Mode doubles ALL rent (including the card modifiers above);
        // taxes, card payments and bail are unaffected
        rent *= this.rentMultiplier;

        this.payRent(player, propertyData.owner, rent, space);
      }
      this.turnPhase = TURN_PHASES.POST_ROLL;
    } else {
      // Own property - nothing to do
      this.turnPhase = TURN_PHASES.POST_ROLL;
    }

    // The modifier belongs to this landing only - never let it leak into a
    // later turn (paid, unowned or own: every path lands here)
    this.pendingCardRent = null;
  }

  // Pay rent to another player
  payRent(payer, ownerId, amount, space) {
    const owner = this.players[ownerId];

    // Statistics: rent out for the payer, rent in + per-property income for
    // the owner (this is the only path rent is charged through)
    const payerStats = this.playerStats[payer.id];
    const ownerStats = this.playerStats[owner.id];
    if (payerStats) recordRentPaid(payerStats, amount);
    if (ownerStats) recordRentCollected(ownerStats, amount, space.position);

    this.recordSnapshotEvent('rent:paid', {
      payer: payer.id,
      owner: owner.id,
      amount,
      spaceName: space.name
    });
    eventBus.emit('rent:paid', { payer, owner, amount, space });
    this.requestPayment(payer, amount, owner, `Rent for ${space.name}`);
  }

  // Buy property
  buyProperty(position) {
    const player = this.getCurrentPlayer();
    const space = BOARD_SPACES[position];
    // The price actually charged (50% off during the half-price event)
    const price = this.getPurchasePrice(position);

    if (!space.price) return false;
    if (!player.canAfford(price)) return false;
    if (this.propertyManager.isOwned(position)) return false;

    player.removeMoney(price);
    player.addProperty(position);
    this.propertyManager.setOwner(position, player.id);

    // Set the phase BEFORE emitting: the events trigger the host's network
    // broadcast, so the snapshot must already describe the finished decision.
    this.turnPhase = TURN_PHASES.POST_ROLL;

    this.recordSnapshotEvent('property:bought', {
      player: player.id, position, price
    });
    eventBus.emit('property:bought', { player, space, price });
    eventBus.emit('player:moneyChanged', { player, amount: -price, reason: `Bought ${space.name}` });

    return true;
  }

  // Decline to buy (triggers auction)
  declineToBuy() {
    const player = this.getCurrentPlayer();
    const position = player.position;
    
    eventBus.emit('property:declined', { player });
    
    // Start auction
    this.startAuction(position);
  }

  // Start an auction for a property
  startAuction(position) {
    this.turnPhase = TURN_PHASES.AUCTION;
    const firstBidder = this.auction.start(position, this.getActivePlayers());
    
    eventBus.emit('auction:turn', { 
      player: firstBidder, 
      currentBid: 0,
      position 
    });
  }

  // Handle auction bid
  handleAuctionBid(playerId, amount) {
    const player = this.players.find(p => p.id === playerId);
    if (!player) return { success: false };
    
    const result = this.auction.placeBid(player, amount);
    
    if (result.success && result.auctionEnded) {
      this.endAuction();
    } else if (result.success && result.nextBidder) {
      eventBus.emit('auction:turn', { 
        player: result.nextBidder, 
        currentBid: this.auction.currentBid,
        position: this.auction.propertyPosition
      });
    }
    
    return result;
  }

  // Handle auction pass
  handleAuctionPass(playerId) {
    const player = this.players.find(p => p.id === playerId);
    if (!player) return { success: false };
    
    const result = this.auction.pass(player);
    
    if (result.success && result.auctionEnded) {
      this.endAuction();
    } else if (result.success && result.nextBidder) {
      eventBus.emit('auction:turn', { 
        player: result.nextBidder, 
        currentBid: this.auction.currentBid,
        position: this.auction.propertyPosition
      });
    }
    
    return result;
  }

  // End the auction and process result
  endAuction() {
    // The phase must already be POST_ROLL when auction:ended fires: that event
    // is broadcast to clients as the snapshot after the auction.
    this.turnPhase = TURN_PHASES.POST_ROLL;
    const result = this.auction.end();
    
    if (result.winner && result.winningBid > 0) {
      // Winner pays and receives property
      result.winner.removeMoney(result.winningBid);
      result.winner.addProperty(result.propertyPosition);
      this.propertyManager.setOwner(result.propertyPosition, result.winner.id);
      
      const space = BOARD_SPACES[result.propertyPosition];
      this.recordSnapshotEvent('property:bought', {
        player: result.winner.id, position: result.propertyPosition,
        price: result.winningBid, viaAuction: true
      });
      eventBus.emit('property:bought', { player: result.winner, space, viaAuction: true, price: result.winningBid });
      eventBus.emit('player:moneyChanged', { player: result.winner, amount: -result.winningBid, reason: `Won auction for ${space.name}` });
    }
  }

  // Handle tax
  handleTax(player, space) {
    // The no-tax round event waives the charge entirely
    if (this.isRoundEventActive('noTax')) return;

    this.recordSnapshotEvent('tax:paid', {
      player: player.id,
      amount: space.amount,
      spaceName: space.name
    });
    eventBus.emit('tax:paid', { player, amount: space.amount, space });
    const result = this.requestPayment(player, space.amount, null, space.name);
    // Only advance the turn when the payment settled immediately; a pending
    // debt keeps the turn paused until the debt modal resolves it
    // (resolveDebt / resolveDebtBankruptcy set POST_ROLL).
    if (!result.pending) this.turnPhase = TURN_PHASES.POST_ROLL;
  }

  // Handle Chance card
  handleChance(player) {
    const card = this.cardDeck.drawChance();
    this.pendingCard = card;
    const displayCard = this.cardForDisplay(card);

    this.recordSnapshotEvent('card:drawn', {
      playerId: player.id,
      card: { ...displayCard },
      type: 'chance'
    });
    eventBus.emit('card:drawn', { player, card: displayCard, type: 'chance' });

    this.executeCard(player, card, 'chance');
  }

  // Handle Community Chest card
  handleCommunityChest(player) {
    const card = this.cardDeck.drawCommunityChest();
    this.pendingCard = card;
    const displayCard = this.cardForDisplay(card);

    this.recordSnapshotEvent('card:drawn', {
      playerId: player.id,
      card: { ...displayCard },
      type: 'communityChest'
    });
    eventBus.emit('card:drawn', { player, card: displayCard, type: 'communityChest' });

    this.executeCard(player, card, 'communityChest');
  }

  /**
   * The text shown to players reflects the amounts actually paid: in Fast
   * Mode the GO salary references on card texts show the lower salary. The
   * card's EFFECT never changes (amounts/destinations are untouched).
   */
  cardForDisplay(card) {
    if (!this.fastMode || !card?.text) return card;
    if (!card.text.includes('$200')) return card;
    return { ...card, text: card.text.replace(/\$200/g, `$${this.goSalary}`) };
  }

  // Execute a card's action
  executeCard(player, card, deckType) {
    switch (card.type) {
      case CARD_TYPES.MONEY:
        this.executeMoneyCard(player, card);
        break;
        
      case CARD_TYPES.MOVE:
        this.executeMoveCard(player, card);
        return; // Don't set POST_ROLL yet - handleLanding will
        
      case CARD_TYPES.MOVE_RELATIVE:
        this.executeMoveRelativeCard(player, card);
        return;
        
      case CARD_TYPES.JAIL:
        this.sendToJail(player);
        return;
        
      case CARD_TYPES.JAIL_FREE:
        player.addGetOutOfJailCard();
        if (deckType === 'chance') {
          this.cardDeck.holdChanceJailCard();
        } else {
          this.cardDeck.holdCommunityChestJailCard();
        }
        break;
        
      case CARD_TYPES.REPAIRS:
        this.executeRepairsCard(player, card);
        break;
        
      case CARD_TYPES.COLLECT_ALL:
        this.executeCollectAllCard(player, card);
        break;
        
      case CARD_TYPES.PAY_ALL:
        this.executePayAllCard(player, card);
        break;
    }
    
    this.pendingCard = null;
    this.turnPhase = TURN_PHASES.POST_ROLL;
  }

  // Execute money gain/loss card
  executeMoneyCard(player, card) {
    if (card.amount > 0) {
      player.addMoney(card.amount);
      eventBus.emit('player:moneyChanged', { player, amount: card.amount, reason: 'Card' });
    } else {
      this.requestPayment(player, Math.abs(card.amount), null, 'Card');
    }
  }

  // Execute move to specific space card
  executeMoveCard(player, card) {
    let destination = card.destination;
    
    // Handle special destinations
    if (destination === 'nearestUtility') {
      destination = this.findNearestUtility(player.position);
      this.pendingCardRent = card.special; // utility10x
    } else if (destination === 'nearestRailroad') {
      destination = this.findNearestRailroad(player.position);
      this.pendingCardRent = card.special; // railroad2x
    }
    
    const oldPosition = player.position;
    const passedGo = this.moveToPosition(player, destination);
    // "Advance to GO (Collect $200)" - a card that lands the player ON GO
    // pays the salary even though no space was passed
    const landedOnGo = destination === 0;

    if ((passedGo && destination !== 0) || landedOnGo) {
      player.addMoney(this.goSalary);
      // Statistics: collecting the GO salary counts as passing GO
      if (this.playerStats[player.id]) recordPassedGo(this.playerStats[player.id]);
      this.recordSnapshotEvent('player:passedGo', { player: player.id });
      eventBus.emit('player:passedGo', { player, amount: this.goSalary });
      // Same pair of events a normal roll emits for passing GO, so the HUD
      // and property panel refresh immediately
      eventBus.emit('player:moneyChanged', { player, amount: this.goSalary, reason: 'Passed GO' });
    }
    
    this.recordSnapshotEvent('player:moved', {
      playerId: player.id, from: oldPosition, to: player.position,
      spaces: (destination - oldPosition + 40) % 40
    });
    eventBus.emit('player:moved', {
      player,
      from: oldPosition,
      to: player.position,
      spaces: (destination - oldPosition + 40) % 40
    });

    this.handleLanding(player);

    // Belt and suspenders: the rent modifier never outlives the card's own
    // landing, whatever the landing resolved to.
    this.pendingCardRent = null;
  }

  // Execute relative move card (go back X spaces)
  executeMoveRelativeCard(player, card) {
    const oldPosition = player.position;
    const newPosition = (player.position + card.spaces + 40) % 40;
    player.position = newPosition;
    
    this.recordSnapshotEvent('player:moved', {
      playerId: player.id, from: oldPosition, to: player.position, spaces: card.spaces
    });
    eventBus.emit('player:moved', {
      player,
      from: oldPosition,
      to: player.position,
      spaces: card.spaces
    });

    this.handleLanding(player);
  }

  // Execute repairs card (pay per house/hotel)
  executeRepairsCard(player, card) {
    const properties = this.propertyManager.getPlayerProperties(player.id);
    let totalCost = 0;
    
    properties.forEach(prop => {
      if (prop.houses === 5) {
        totalCost += card.hotelAmount;
      } else if (prop.houses > 0) {
        totalCost += card.houseAmount * prop.houses;
      }
    });
    
    if (totalCost > 0) {
      this.requestPayment(player, totalCost, null, 'Repairs');
    }
  }

  // Execute collect from all players card
  executeCollectAllCard(player, card) {
    const otherPlayers = this.players.filter(p => p.id !== player.id && !p.isBankrupt);
    
    otherPlayers.forEach(other => {
      // Each debtor pays what they can (auto-liquidating/bankrupting via requestPayment)
      this.requestPayment(other, card.amount, player, `Card debt to ${player.name}`);
    });
  }

  // Execute pay all players card
  executePayAllCard(player, card) {
    const otherPlayers = this.players.filter(p => p.id !== player.id && !p.isBankrupt);

    for (const other of otherPlayers) {
      if (player.isBankrupt) break; // out of money - remaining creditors get nothing
      this.requestPayment(player, card.amount, other, `Paid ${other.name}`);
    }
  }

  // Find nearest utility from position
  findNearestUtility(position) {
    const utilities = [12, 28]; // Electric Company, Water Works
    
    for (let i = 1; i <= 40; i++) {
      const checkPos = (position + i) % 40;
      if (utilities.includes(checkPos)) {
        return checkPos;
      }
    }
    return utilities[0];
  }

  // Find nearest railroad from position
  findNearestRailroad(position) {
    const railroads = [5, 15, 25, 35];
    
    for (let i = 1; i <= 40; i++) {
      const checkPos = (position + i) % 40;
      if (railroads.includes(checkPos)) {
        return checkPos;
      }
    }
    return railroads[0];
  }

  // Move player to specific position (not forward by spaces)
  moveToPosition(player, position) {
    const passedGo = position < player.position && position !== 0;
    player.position = position;
    return passedGo;
  }

  // End current player's turn
  endTurn() {
    // A human's unresolved debt blocks the turn from ending
    if (this.awaitingDebt) return;
    if (this.phase === GAME_PHASES.GAME_OVER) return;

    if (this.turnPhase !== TURN_PHASES.POST_ROLL) {
      // If rolled doubles and not in jail, can roll again
      if (this.lastDiceRoll?.isDoubles && !this.getCurrentPlayer().inJail) {
        this.turnPhase = TURN_PHASES.PRE_ROLL;
        eventBus.emit('turn:extraRoll', { player: this.getCurrentPlayer() });
        return;
      }
    }

    const previousPlayer = this.getCurrentPlayer();

    // Reset doubles count
    this.doublesCount = 0;

    // Move to next player
    do {
      this.currentPlayerIndex = (this.currentPlayerIndex + 1) % this.players.length;

      // Check if back to first player = new turn number
      if (this.currentPlayerIndex === 0) {
        this.turnNumber++;
      }
    } while (this.getCurrentPlayer().isBankrupt);

    // Round events: expire the previous round's event, maybe start the next
    this.updateRoundEventForTurn();

    this.turnPhase = TURN_PHASES.PRE_ROLL;

    eventBus.emit('turn:ended', { player: previousPlayer });

    // Fast Mode: end the match once the round limit is reached (checked
    // before the next turn starts)
    if (this.checkRoundLimit()) return;

    eventBus.emit('turn:started', { player: this.getCurrentPlayer(), turnNumber: this.turnNumber });

    // Check win condition
    this.checkWinCondition();
  }

  /**
   * Fast Mode: true when the round limit ended the game this endTurn.
   * 20 full rounds have been played once the turn number moves past the
   * limit (turnNumber N = round N in progress).
   */
  checkRoundLimit() {
    if (!this.fastMode || this.phase === GAME_PHASES.GAME_OVER) return false;
    if (this.turnNumber <= FAST_MODE.ROUNDS) return false;
    this.endGameByRoundLimit();
    return true;
  }

  // End the match by round limit: the highest fast-mode net worth wins
  endGameByRoundLimit() {
    const ranking = this.getFinalRanking();
    this.winner = ranking[0]?.player || null;
    this.phase = GAME_PHASES.GAME_OVER;

    this.recordSnapshotEvent('game:over', {
      winner: this.winner?.id ?? null,
      reason: 'rounds'
    });
    eventBus.emit('game:over', { winner: this.winner, reason: 'rounds', ranking });
  }

  /**
   * Fast Mode net worth: cash + property prices (half if mortgaged) + money
   * spent on houses and hotels - outstanding debt.
   */
  calculateFastNetWorth(player) {
    let worth = player.money;
    const properties = this.propertyManager.getPlayerProperties(player.id);

    properties.forEach(prop => {
      const space = BOARD_SPACES[prop.position];
      worth += prop.mortgaged ? Math.floor(space.price / 2) : space.price;
      // Total money poured into buildings (a hotel = all 5 levels paid).
      // Railroads/utilities have no houseCost and never any houses.
      worth += (space.houseCost || 0) * (prop.houses || 0);
    });

    const debt = this.pendingDebts
      .filter(d => d.player.id === player.id)
      .reduce((sum, d) => sum + d.amount, 0);

    return Math.max(0, worth - debt);
  }

  // Final ranking (highest net worth first) for the game-end screen
  getFinalRanking() {
    return this.players
      .map(player => ({
        player,
        name: player.name,
        token: player.token,
        isBankrupt: player.isBankrupt,
        netWorth: this.fastMode
          ? this.calculateFastNetWorth(player)
          : this.calculateNetWorth(player)
      }))
      .sort((a, b) => b.netWorth - a.netWorth);
  }

  // Check if game is over
  checkWinCondition() {
    const activePlayers = this.getActivePlayers();
    
    if (activePlayers.length === 1) {
      this.winner = activePlayers[0];
      this.phase = GAME_PHASES.GAME_OVER;
      eventBus.emit('game:over', { winner: this.winner });
    }
  }

  // === BUILDING SYSTEM ===

  // Buy a house on a property
  buyHouse(position) {
    const player = this.getCurrentPlayer();
    const space = BOARD_SPACES[position];
    
    if (!space || space.type !== SPACE_TYPES.PROPERTY) return false;
    if (this.propertyManager.getOwner(position) !== player.id) return false;
    if (!this.propertyManager.ownsColorGroup(player.id, space.colorGroup)) return false;
    if (this.propertyManager.isMortgaged(position)) return false;
    if (!player.canAfford(space.houseCost)) return false;
    
    if (this.propertyManager.addHouse(position)) {
      player.removeMoney(space.houseCost);
      
      const houses = this.propertyManager.getHouses(position);
      this.recordSnapshotEvent('house:built', {
        player: player.id, position, houses, isHotel: houses === 5
      });
      eventBus.emit('house:built', { player, space, houses, isHotel: houses === 5 });
      eventBus.emit('player:moneyChanged', { player, amount: -space.houseCost, reason: `Built on ${space.name}` });
      
      return true;
    }
    return false;
  }

  // Sell a house from a property.
  // `player` defaults to the current player; the debt modal passes the
  // debtor explicitly (they may owe while it is someone else's turn).
  sellHouse(position, player = this.getCurrentPlayer()) {
    const space = BOARD_SPACES[position];

    if (!space || space.type !== SPACE_TYPES.PROPERTY) return false;
    if (this.propertyManager.getOwner(position) !== player.id) return false;

    return this.sellBuildings(position, player, 'Sold house on');
  }

  // Sell one building level - or, when a housing shortage stops a hotel from
  // being broken down, every building in its color group
  sellBuildings(position, player, reason) {
    let sold;
    if (this.propertyManager.needsGroupSale(position)) {
      sold = this.propertyManager.sellGroupBuildings(position);
    } else if (this.propertyManager.removeHouse(position)) {
      sold = [{ position, levels: 1 }];
    } else {
      return false;
    }

    for (const item of sold) {
      const space = BOARD_SPACES[item.position];
      const amount = Math.floor(space.houseCost / 2) * item.levels;
      player.addMoney(amount);
      this.recordSnapshotEvent('house:sold', {
        player: player.id, position: item.position, levels: item.levels
      });
      eventBus.emit('house:sold', {
        player, space, position: item.position,
        houses: this.propertyManager.getHouses(item.position)
      });
      eventBus.emit('player:moneyChanged', { player, amount, reason: `${reason} ${space.name}` });
    }
    return true;
  }

  // === MORTGAGE SYSTEM ===

  // Mortgage a property (see sellHouse for the player parameter)
  mortgageProperty(position, player = this.getCurrentPlayer()) {
    if (this.propertyManager.getOwner(position) !== player.id) return false;
    if (!this.propertyManager.canMortgage(position)) return false;

    const mortgageValue = this.propertyManager.mortgage(position);
    if (mortgageValue > 0) {
      player.addMoney(mortgageValue);

      const space = BOARD_SPACES[position];
      this.recordSnapshotEvent('property:mortgaged', { player: player.id, position });
      eventBus.emit('property:mortgaged', { player, space, position, amount: mortgageValue });
      eventBus.emit('player:moneyChanged', { player, amount: mortgageValue, reason: `Mortgaged ${space.name}` });

      return true;
    }
    return false;
  }

  // Unmortgage a property
  unmortgageProperty(position) {
    const player = this.getCurrentPlayer();
    
    if (this.propertyManager.getOwner(position) !== player.id) return false;
    if (!this.propertyManager.isMortgaged(position)) return false;
    
    const space = BOARD_SPACES[position];
    const unmortgageCost = Math.floor(space.mortgage * 1.1);
    
    if (!player.canAfford(unmortgageCost)) return false;
    
    this.propertyManager.unmortgage(position);
    player.removeMoney(unmortgageCost);

    this.recordSnapshotEvent('property:unmortgaged', { player: player.id, position });
    eventBus.emit('property:unmortgaged', { player, space, amount: unmortgageCost });
    eventBus.emit('player:moneyChanged', { player, amount: -unmortgageCost, reason: `Unmortgaged ${space.name}` });
    
    return true;
  }

  // === BANKRUPTCY SYSTEM ===

  // Check if player can afford an amount (considering assets)
  canPlayerAfford(player, amount) {
    if (player.money >= amount) return true;
    
    // Calculate total possible money from selling houses and mortgaging
    let potential = player.money;
    const properties = this.propertyManager.getPlayerProperties(player.id);
    
    properties.forEach(prop => {
      if (prop.houses > 0) {
        const space = BOARD_SPACES[prop.position];
        // Sell houses at half price
        potential += Math.floor(space.houseCost / 2) * (prop.houses === 5 ? 5 : prop.houses);
      }
      if (!prop.mortgaged) {
        potential += BOARD_SPACES[prop.position].mortgage;
      }
    });
    
    return potential >= amount;
  }

  // Sell houses (evenly) and mortgage properties until player has >= target.
  // Respects the even-sell rule; mortgaging a property requires 0 houses on it.
  // Returns true if the target was reached.
  liquidateAssets(player, target) {
    let guard = 0;
    while (player.money < target && guard++ < 300) {
      const properties = this.propertyManager.getPlayerProperties(player.id);
      let acted = false;

      // 1. Sell houses - highest house cost first (fastest cash per house)
      const withHouses = properties
        .filter(p => p.houses > 0)
        .map(p => ({ position: p.position, houseCost: BOARD_SPACES[p.position].houseCost || 0 }))
        .sort((a, b) => b.houseCost - a.houseCost);

      for (const prop of withHouses) {
        if (this.sellBuildings(prop.position, player, 'Forced sale - house on')) {
          acted = true;
          break;
        }
      }
      if (acted) continue;

      // 2. Mortgage properties - lowest mortgage value first (keep the good
      // stuff). A property whose color group still has buildings cannot be
      // mortgaged (official rule) - houses are sold first anyway.
      const mortgageable = properties
        .filter(p => !p.mortgaged && !this.propertyManager.groupHasBuildings(p.position))
        .map(p => ({ position: p.position, value: BOARD_SPACES[p.position].mortgage || 0 }))
        .sort((a, b) => a.value - b.value);

      if (mortgageable.length === 0) break; // Nothing left to sell

      const prop = mortgageable[0];
      const space = BOARD_SPACES[prop.position];
      this.propertyManager.mortgage(prop.position);
      player.addMoney(space.mortgage);
      this.recordSnapshotEvent('property:mortgaged', { player: player.id, position: prop.position });
      eventBus.emit('property:mortgaged', { position: prop.position, player });
      eventBus.emit('player:moneyChanged', {
        player, amount: space.mortgage, reason: `Mortgaged ${space.name}`
      });
    }

    return player.money >= target;
  }

  // Central payment entry point. Handles liquidation and bankruptcy.
  // creditor: player who receives the money (null = bank).
  // Returns { paid: true } or { pending: true } (human must resolve debt UI)
  // or { bankrupt: true } (AI went bankrupt mid-payment).
  requestPayment(player, amount, creditor = null, reason = '') {
    if (amount <= 0) return { paid: true };
    if (player.isBankrupt) return { paid: true }; // nothing can be collected

    if (player.money < amount) {
      if (player.isAI()) {
        // AI raises cash automatically
        this.liquidateAssets(player, amount);
        if (player.money < amount) {
          // Still short - hand over everything and go bankrupt
          // (declareBankruptcy announces the estate cash to the creditor)
          this.declareBankruptcy(player, creditor);
          return { bankrupt: true };
        }
      } else if (!this.canPlayerAfford(player, amount)) {
        // Human cannot possibly raise enough - they may still manage assets
        // and must eventually declare bankruptcy, but let the UI decide.
      }
    }

    if (player.money >= amount) {
      player.removeMoney(amount);
      if (creditor) creditor.addMoney(amount);

      eventBus.emit('player:moneyChanged', {
        player, amount: -amount, reason
      });
      if (creditor) {
        eventBus.emit('player:moneyChanged', {
          player: creditor, amount, reason: `From ${player.name} (${reason})`
        });
      }
      return { paid: true };
    }

    // Human owes more than they have - pause the turn until the debt
    // modal resolves it (pay via asset sales, or declare bankruptcy).
    // Debts queue up (e.g. "pay each player" can create several at once);
    // only the first one triggers the modal, later ones show in sequence.
    this.pendingDebts.push({ player, amount, creditor, reason, afterPay: null });
    if (this.pendingDebts.length === 1) {
      eventBus.emit('player:cannotAfford', { player, amount, creditor });
      eventBus.emit('player:debt', { player, amount, creditor, reason });
    }
    return { pending: true };
  }

  // Show the next queued debt (if any) once the front one is settled
  showNextDebt() {
    if (this.phase === GAME_PHASES.GAME_OVER) {
      this.pendingDebts = [];
      return;
    }
    const next = this.pendingDebts[0];
    if (next) {
      eventBus.emit('player:debt', {
        player: next.player, amount: next.amount,
        creditor: next.creditor, reason: next.reason
      });
    }
  }

  // Human paid off the pending debt from the debt modal
  resolveDebt() {
    const debt = this.pendingDebt;
    if (!debt) return false;
    if (debt.player.money < debt.amount) return false;

    this.pendingDebts.shift();
    debt.player.removeMoney(debt.amount);
    if (debt.creditor) debt.creditor.addMoney(debt.amount);

    // Without an afterPay hook the debt was the last thing blocking the turn:
    // mark the phase before the money events are broadcast.
    if (typeof debt.afterPay !== 'function') {
      this.turnPhase = TURN_PHASES.POST_ROLL;
    }

    eventBus.emit('player:moneyChanged', { player: debt.player, amount: -debt.amount, reason: debt.reason });
    if (debt.creditor) {
      eventBus.emit('player:moneyChanged', { player: debt.creditor, amount: debt.amount, reason: `From ${debt.player.name} (${debt.reason})` });
    }
    if (typeof debt.afterPay === 'function') {
      // The hook advances the turn itself (e.g. forced jail bail leaves jail,
      // moves the player and lands them) - don't stomp the phase it sets
      debt.afterPay();
    }
    eventBus.emit('debt:resolved', { player: debt.player });
    this.showNextDebt();
    return true;
  }

  // Human declared bankruptcy from the debt modal
  resolveDebtBankruptcy() {
    const debt = this.pendingDebt;
    if (!debt) return false;

    this.pendingDebts.shift();
    // The bankrupt player hands everything to this creditor - any other
    // outstanding debts they still owe are void (simplified official rules)
    this.pendingDebts = this.pendingDebts.filter(d => d.player !== debt.player);
    // declareBankruptcy() transfers the remaining cash to the creditor
    this.declareBankruptcy(debt.player, debt.creditor);
    this.turnPhase = TURN_PHASES.POST_ROLL;
    eventBus.emit('debt:resolved', { player: debt.player, bankrupt: true });
    this.showNextDebt();
    return true;
  }

  // The front debt in the queue (null when none) - kept for compatibility
  get pendingDebt() {
    return this.pendingDebts[0] || null;
  }

  // Whether the current turn may end (blocked while a debt is unresolved)
  get awaitingDebt() {
    return this.pendingDebts.length > 0;
  }

  // Declare bankruptcy
  declareBankruptcy(player, creditor = null) {
    const remainingCash = player.money;
    // Capture the estate BEFORE goBankrupt() clears player.properties
    const estatePositions = this.propertyManager.getPlayerProperties(player.id).map(p => p.position);
    player.goBankrupt();

    if (creditor) {
      // Transfer all properties to creditor
      this.propertyManager.transferProperties(player.id, creditor.id);
      // Keep the creditor's own property list in sync so the inherited
      // properties show up in trades and the properties panel
      estatePositions.forEach(pos => creditor.addProperty(pos));
      creditor.addMoney(remainingCash);

      // Transfer any jail free cards
      while (player.getOutOfJailCards > 0) {
        player.useGetOutOfJailCard();
        creditor.addGetOutOfJailCard();
      }
    } else {
      // Bank takes everything - return to bank
      this.propertyManager.transferProperties(player.id, null);
    }

    // Announce the cash movements so every display updates at once: the
    // bankrupt player's money went to zero and the creditor (if any) took
    // the estate cash
    if (remainingCash > 0) {
      eventBus.emit('player:moneyChanged', {
        player, amount: -remainingCash, reason: 'Bankrupt'
      });
      if (creditor) {
        eventBus.emit('player:moneyChanged', {
          player: creditor, amount: remainingCash, reason: `From ${player.name} (bankrupt)`
        });
      }
    }
    
    this.recordSnapshotEvent('player:bankrupt', {
      player: player.id,
      creditor: creditor?.id ?? null
    });
    eventBus.emit('player:bankrupt', { player, creditor });
    
    // Check win condition
    this.checkWinCondition();
  }

  // Calculate total net worth
  calculateNetWorth(player) {
    let netWorth = player.money;
    const properties = this.propertyManager.getPlayerProperties(player.id);
    
    properties.forEach(prop => {
      const space = BOARD_SPACES[prop.position];
      
      // Property value (mortgage value)
      if (!prop.mortgaged) {
        netWorth += space.mortgage;
      }
      
      // House value (sell at half)
      if (prop.houses > 0) {
        netWorth += Math.floor(space.houseCost / 2) * (prop.houses === 5 ? 5 : prop.houses);
      }
    });
    
    return netWorth;
  }

  // Serialize game state for saving
  toJSON() {
    const serializeDebt = (d) => ({
      player: d.player.id,
      creditor: d.creditor?.id ?? null,
      amount: d.amount,
      reason: d.reason
    });
    return {
      phase: this.phase,
      turnPhase: this.turnPhase,
      players: this.players.map(p => p.toJSON()),
      currentPlayerIndex: this.currentPlayerIndex,
      turnNumber: this.turnNumber,
      doublesCount: this.doublesCount,
      lastDiceRoll: this.lastDiceRoll,
      fastMode: this.fastMode,
      winner: this.winner?.id ?? null,
      cardDeck: this.cardDeck.toJSON(),
      propertyManager: this.propertyManager.toJSON(),
      pendingDebts: this.pendingDebts.map(serializeDebt),
      // Auctions live in the game state so a client can show the bid dialog from
      // a snapshot alone (the host is the one actually running the auction).
      auction: {
        isActive: this.auction.isActive,
        propertyPosition: this.auction.propertyPosition,
        currentBid: this.auction.currentBid,
        currentBidder: this.auction.currentBidder?.id ?? null,
        participants: this.auction.participants.map(p => p.id),
        passedPlayers: Array.from(this.auction.passedPlayers)
      },
      // Pending trade offer in plain data (seat indexes + numbers, no Player
      // objects) so every screen can rebuild the trade UI from a snapshot
      pendingTrade: this.pendingTrade ? {
        id: this.pendingTrade.id,
        fromPlayer: this.pendingTrade.fromPlayer,
        toPlayer: this.pendingTrade.toPlayer,
        offering: {
          properties: [...this.pendingTrade.offering.properties],
          money: this.pendingTrade.offering.money,
          jailCards: this.pendingTrade.offering.jailCards
        },
        requesting: {
          properties: [...this.pendingTrade.requesting.properties],
          money: this.pendingTrade.requesting.money,
          jailCards: this.pendingTrade.requesting.jailCards
        },
        createdAt: this.pendingTrade.createdAt,
        status: this.pendingTrade.status
      } : null,
      // Ordered player-visible events (cards/rent/tax/bankruptcy) for clients
      eventSeq: this.eventSeq,
      recentEvents: this.recentEvents.map(record => ({
        id: record.id,
        event: record.event,
        data: record.data && typeof record.data === 'object'
          ? { ...record.data }
          : record.data
      })),
      // Turn timer as a display snapshot (no wall-clock deadline: clients
      // must never depend on device clocks matching the host's)
      turnTimer: this.getTurnTimerSnapshot(),
      // Per-player statistics (rent in/out, jail, GO, property income) -
      // plain numbers so snapshots and saves carry them everywhere
      playerStats: this.playerStats,
      // Random round events (Fast Mode only) and the event active this round
      randomEvents: this.randomEvents,
      roundEvent: this.activeRoundEvent
    };
  }

  // Load game state
  fromJSON(data) {
    this.phase = data.phase;
    this.turnPhase = data.turnPhase;
    this.players = data.players.map(p => Player.fromJSON(p));
    this.currentPlayerIndex = data.currentPlayerIndex;
    this.turnNumber = data.turnNumber;
    this.doublesCount = data.doublesCount;
    this.lastDiceRoll = data.lastDiceRoll || null;
    // Old saves predate Fast Mode: the flag defaults to off
    this.fastMode = !!data.fastMode;
    this.winner = (data.winner != null)
      ? (this.players.find(p => p.id === data.winner) || null)
      : null;
    if (data.cardDeck) this.cardDeck.fromJSON(data.cardDeck);
    this.propertyManager.fromJSON(data.propertyManager);
    // Support both the current queue format and legacy single-debt saves.
    // creditor id 0 is valid (Player 1), so the check must be != null.
    const savedDebts = data.pendingDebts || (data.pendingDebt ? [data.pendingDebt] : []);
    this.pendingDebts = savedDebts
      .map(d => ({
        player: this.players.find(x => x.id === d.player),
        creditor: d.creditor != null ? this.players.find(x => x.id === d.creditor) : null,
        amount: d.amount,
        reason: d.reason,
        afterPay: null
      }))
      .filter(d => d.player);
    // Restore an auction that was in progress when the snapshot was taken.
    this.auction.restore(data.auction, this.players);
    // Restore a pending trade offer (plain data; ids only). Malformed or
    // half-written entries are dropped rather than trusted.
    this.pendingTrade = null;
    const savedTrade = data.pendingTrade;
    if (savedTrade &&
        typeof savedTrade.id === 'string' &&
        Number.isInteger(savedTrade.fromPlayer) &&
        Number.isInteger(savedTrade.toPlayer) &&
        this.players[savedTrade.fromPlayer] &&
        this.players[savedTrade.toPlayer]) {
      this.pendingTrade = {
        id: savedTrade.id,
        fromPlayer: savedTrade.fromPlayer,
        toPlayer: savedTrade.toPlayer,
        offering: {
          properties: Array.isArray(savedTrade.offering?.properties)
            ? savedTrade.offering.properties.filter(Number.isInteger)
            : [],
          money: Number(savedTrade.offering?.money) || 0,
          jailCards: Number(savedTrade.offering?.jailCards) || 0
        },
        requesting: {
          properties: Array.isArray(savedTrade.requesting?.properties)
            ? savedTrade.requesting.properties.filter(Number.isInteger)
            : [],
          money: Number(savedTrade.requesting?.money) || 0,
          jailCards: Number(savedTrade.requesting?.jailCards) || 0
        },
        createdAt: Number(savedTrade.createdAt) || Date.now(),
        status: 'pending'
      };
    }
    // Restore the snapshot event log (cards/rent/tax/bankruptcy) so clients
    // can replay only unseen events and dedupe later snapshots.
    this.recentEvents = Array.isArray(data.recentEvents)
      ? data.recentEvents
          .filter(record => record && typeof record === 'object' && record.event)
          .map(record => ({
            id: Number(record.id) || 0,
            event: record.event,
            data: record.data && typeof record.data === 'object'
              ? { ...record.data }
              : record.data
          }))
      : [];
    const maxEventId = this.recentEvents.reduce((max, record) => Math.max(max, record.id), 0);
    this.eventSeq = Math.max(Number(data.eventSeq) || 0, maxEventId);
    // Turn timer: restore the config and the display snapshot. The live
    // deadline stays host-local - a loading screen re-arms it via the host
    // controller, and old saves (no turnTimer field) are simply Off.
    this.setTurnTimerConfig(data.turnTimer?.seconds ?? 0);
    this.turnTimerDeadline = null;
    this.turnTimerRemaining = null;
    this.turnTimerSnapshot = {
      seconds: this.turnTimerSeconds,
      running: !!data.turnTimer?.running,
      secondsLeft: Number.isFinite(data.turnTimer?.secondsLeft)
        ? Math.max(0, Math.ceil(data.turnTimer.secondsLeft))
        : null
    };
    // Per-player statistics: validate/repair (old saves and malformed
    // snapshots simply get zeros - missing players never resurrect)
    this.playerStats = sanitizePlayerStats(data.playerStats);
    // Random round events: the option and the event active this round are
    // both validated - unknown types or broken rounds are dropped
    this.randomEvents = !!data.randomEvents && this.fastMode;
    this.activeRoundEvent = sanitizeRoundEvent(data.roundEvent);
  }

  /**
   * Mark which human seat this browser controls, so player.isHuman() always
   * means "the human sitting at this keyboard" on every screen. AI seats keep
   * their type - a disconnected player taken over by the host stays AI-driven.
   * @param {number|null} localIndex index of the local player, or null for none
   */
  applyLocalSeat(localIndex) {
    this.players.forEach(player => {
      const isHumanSeat = player.type === PLAYER_TYPES.HUMAN || player.type === PLAYER_TYPES.REMOTE;
      if (!isHumanSeat) return;
      player.type = player.id === localIndex ? PLAYER_TYPES.HUMAN : PLAYER_TYPES.REMOTE;
    });
  }

  // === TURN TIMER (online games, host-authoritative) ===

  /**
   * Configure the per-turn countdown. 0 disables it. Invalid values are Off.
   * @param {number} seconds 0 | 30 | 60 | 90
   */
  setTurnTimerConfig(seconds) {
    this.turnTimerSeconds = normalizeTurnTimerSeconds(seconds);
  }

  /** Start (or restart) the countdown for the current turn. */
  startTurnTimer(now = Date.now()) {
    if (!this.turnTimerSeconds) return;
    this.turnTimerDeadline = now + this.turnTimerSeconds * 1000;
    this.turnTimerRemaining = null;
  }

  /** Freeze the countdown (animations, auctions). Keeps the time left. */
  pauseTurnTimer(now = Date.now()) {
    if (this.turnTimerDeadline == null) return;
    this.turnTimerRemaining = Math.max(0, this.turnTimerDeadline - now);
    this.turnTimerDeadline = null;
  }

  /** Put a paused countdown back on the clock. */
  resumeTurnTimer(now = Date.now()) {
    if (this.turnTimerRemaining == null) return;
    this.turnTimerDeadline = now + this.turnTimerRemaining;
    this.turnTimerRemaining = null;
  }

  /** Take the countdown off the clock entirely (expired, AI turn, game over). */
  stopTurnTimer() {
    this.turnTimerDeadline = null;
    this.turnTimerRemaining = null;
  }

  /** True when the countdown is running and has run out. */
  isTurnTimerExpired(now = Date.now()) {
    return this.turnTimerDeadline != null && now >= this.turnTimerDeadline;
  }

  /**
   * Guarantee time for a newly appeared decision (buy prompt, jail, debt):
   * while the countdown is running, top it up to at least `minSeconds` left.
   * The countdown is shared by the whole turn, so rolling late must not
   * leave seconds only for the purchase decision that follows.
   * @param {number} [minSeconds]
   * @param {number} [now]
   * @returns {boolean} true when the deadline was extended
   */
  ensureTurnTimerMinimum(minSeconds = TURN_TIMER_MIN_DECISION_SECONDS, now = Date.now()) {
    if (!this.turnTimerSeconds || this.turnTimerDeadline == null) return false;
    if (this.turnTimerDeadline - now >= minSeconds * 1000) return false;
    this.turnTimerDeadline = now + minSeconds * 1000;
    return true;
  }

  /**
   * Snapshot of the timer for display and serialization: seconds configured,
   * whether it is ticking, and whole seconds left (ceil, min 0). Used by the
   * host (live), by toJSON (snapshots/saves) and by clients after fromJSON.
   * @param {number} [now]
   * @returns {{seconds: number, running: boolean, secondsLeft: number|null}}
   */
  getTurnTimerSnapshot(now = Date.now()) {
    if (!this.turnTimerSeconds) {
      return { seconds: 0, running: false, secondsLeft: null };
    }
    if (this.turnTimerDeadline != null) {
      const msLeft = Math.max(0, this.turnTimerDeadline - now);
      return { seconds: this.turnTimerSeconds, running: true, secondsLeft: Math.ceil(msLeft / 1000) };
    }
    const pausedLeft = this.turnTimerRemaining != null
      ? Math.ceil(Math.max(0, this.turnTimerRemaining) / 1000)
      : null;
    return { seconds: this.turnTimerSeconds, running: false, secondsLeft: pausedLeft };
  }
}

export default GameState;
