// Auction System for declined properties

import eventBus from '../utils/EventBus.js';

export class Auction {
  constructor() {
    this.isActive = false;
    this.propertyPosition = null;
    this.currentBid = 0;
    this.currentBidder = null;
    this.participants = [];      // Players who can still bid
    this.passedPlayers = new Set(); // Players who passed
    this.minimumIncrement = 1;   // Minimum bid increase
  }

  // Start an auction for a property
  start(propertyPosition, players) {
    this.isActive = true;
    this.propertyPosition = propertyPosition;
    this.currentBid = 0;
    this.currentBidder = null;
    this.participants = players.filter(p => !p.isBankrupt);
    this.passedPlayers.clear();
    
    eventBus.emit('auction:started', { 
      position: propertyPosition, 
      participants: this.participants.map(p => p.id)
    });
    
    return this.getNextBidder();
  }

  // Get next player who should bid
  getNextBidder() {
    for (const player of this.participants) {
      if (!this.passedPlayers.has(player.id) && player.id !== this.currentBidder?.id) {
        return player;
      }
    }
    
    // Check if only one player hasn't passed
    const remainingBidders = this.participants.filter(p => !this.passedPlayers.has(p.id));
    if (remainingBidders.length === 1 && this.currentBid > 0) {
      return null; // Auction ends
    }
    
    // Start new round (everyone passed but no bid yet, or cycle through)
    if (this.currentBidder) {
      // Find player after current bidder
      const currentIndex = this.participants.findIndex(p => p.id === this.currentBidder.id);
      for (let i = 1; i < this.participants.length; i++) {
        const nextIndex = (currentIndex + i) % this.participants.length;
        const player = this.participants[nextIndex];
        if (!this.passedPlayers.has(player.id)) {
          return player;
        }
      }
    }
    
    return this.participants.find(p => !this.passedPlayers.has(p.id)) || null;
  }

  // Place a bid
  placeBid(player, amount) {
    if (!this.isActive) return { success: false, reason: 'No active auction' };
    if (this.passedPlayers.has(player.id)) return { success: false, reason: 'Player has passed' };
    if (amount <= this.currentBid) return { success: false, reason: 'Bid must be higher than current bid' };
    if (!player.canAfford(amount)) return { success: false, reason: 'Cannot afford bid' };
    
    this.currentBid = amount;
    this.currentBidder = player;
    
    eventBus.emit('auction:bid', { 
      player, 
      amount,
      position: this.propertyPosition
    });
    
    // Check if only one player can still bid
    const activeBidders = this.participants.filter(p => !this.passedPlayers.has(p.id));
    if (activeBidders.length === 1) {
      return { success: true, auctionEnded: true, winner: this.currentBidder };
    }
    
    const nextBidder = this.getNextBidder();
    if (!nextBidder || (nextBidder.id === this.currentBidder.id && this.currentBid > 0)) {
      return { success: true, auctionEnded: true, winner: this.currentBidder };
    }
    
    return { success: true, nextBidder };
  }

  // Player passes (doesn't bid)
  pass(player) {
    if (!this.isActive) return { success: false, reason: 'No active auction' };
    if (this.passedPlayers.has(player.id)) return { success: false, reason: 'Already passed' };
    
    this.passedPlayers.add(player.id);
    
    eventBus.emit('auction:pass', { 
      player,
      position: this.propertyPosition
    });
    
    // Check if auction should end
    const remainingBidders = this.participants.filter(p => !this.passedPlayers.has(p.id));
    
    if (remainingBidders.length === 0) {
      // Everyone passed - no sale
      return { success: true, auctionEnded: true, winner: null };
    }
    
    if (remainingBidders.length === 1 && this.currentBid > 0) {
      // Only one bidder left and there's a bid - they win
      return { success: true, auctionEnded: true, winner: this.currentBidder };
    }
    
    const nextBidder = this.getNextBidder();
    return { success: true, nextBidder };
  }

  /**
   * Rebuild an in-progress auction from a host snapshot. Multiplayer clients
   * only need this to render the bid dialog; the host still runs the auction.
   * @param {Object|null} data serialized auction (GameState.toJSON output)
   * @param {Player[]} players players to resolve ids against
   */
  restore(data, players) {
    if (!data || !data.isActive) {
      this.isActive = false;
      this.propertyPosition = null;
      this.currentBid = 0;
      this.currentBidder = null;
      this.participants = [];
      this.passedPlayers.clear();
      return;
    }

    const byId = (id) => players.find(p => p.id === id) || null;
    this.isActive = true;
    this.propertyPosition = data.propertyPosition;
    this.currentBid = data.currentBid || 0;
    this.currentBidder = byId(data.currentBidder);
    this.participants = (data.participants || []).map(byId).filter(Boolean);
    this.passedPlayers = new Set(data.passedPlayers || []);
  }

  // End the auction
  end() {
    const result = {
      propertyPosition: this.propertyPosition,
      winner: this.currentBidder,
      winningBid: this.currentBid
    };
    
    this.isActive = false;
    this.propertyPosition = null;
    this.currentBid = 0;
    this.currentBidder = null;
    this.participants = [];
    this.passedPlayers.clear();
    
    eventBus.emit('auction:ended', result);
    
    return result;
  }

  // Get current auction state
  getState() {
    return {
      isActive: this.isActive,
      propertyPosition: this.propertyPosition,
      currentBid: this.currentBid,
      currentBidder: this.currentBidder,
      passedPlayers: Array.from(this.passedPlayers)
    };
  }
}

export default Auction;
