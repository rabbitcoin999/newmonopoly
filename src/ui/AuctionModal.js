// Auction Modal UI

import { BOARD_SPACES } from '../core/Board.js';
import { COLOR_GROUPS, TOKENS } from '../utils/Constants.js';
import { formatMoney } from '../utils/Helpers.js';
import eventBus from '../utils/EventBus.js';

// Seconds before a human's auction turn is auto-passed (prevents the game
// appearing to stall when the player doesn't respond to the bid prompt)
const AUTO_PASS_SECONDS = 15;

export class AuctionModal {
  constructor() {
    this.createModal();
    this.isActive = false;
    this.currentPosition = null;
    this.currentBidder = null;
    this.currentBid = 0;
    this.aiTurnTimer = null;
    this.countdownTimer = null;
    this.hideTimer = null;
    this.disableAILogic = false; // true on multiplayer clients: host drives AI
    
    this.setupEventListeners();
  }

  createModal() {
    // Create modal container
    this.modal = document.createElement('div');
    this.modal.id = 'auction-modal';
    this.modal.className = 'modal hidden';
    this.modal.innerHTML = `
      <div class="modal-content auction-content">
        <h2>🔨 AUCTION</h2>
        <div id="auction-property-info" class="auction-property">
          <div id="auction-color-bar" class="color-bar"></div>
          <div id="auction-property-name" class="property-name"></div>
          <div id="auction-property-price" class="property-price"></div>
        </div>
        <div class="auction-status">
          <div class="current-bid">
            <span>Current Bid:</span>
            <span id="auction-current-bid">$0</span>
          </div>
          <div class="current-bidder">
            <span>Leading:</span>
            <span id="auction-leading-bidder">-</span>
          </div>
        </div>
        <div class="auction-bidder-info">
          <div id="auction-bidder-name" class="bidder-name"></div>
          <div id="auction-bidder-money" class="bidder-money"></div>
        </div>
        <div class="auction-controls">
          <div class="bid-input-group">
            <button id="auction-bid-down" class="bid-adjust" aria-label="Decrease bid">-10</button>
            <input type="number" id="auction-bid-input" aria-label="Bid amount" value="1" min="1">
            <button id="auction-bid-up" class="bid-adjust" aria-label="Increase bid">+10</button>
          </div>
          <div class="bid-buttons">
            <button id="auction-bid-btn" class="action-btn primary">Place Bid</button>
            <button id="auction-pass-btn" class="action-btn">Pass</button>
          </div>
        </div>
        <div id="auction-ai-status" class="auction-ai-status hidden">
          <span>AI is thinking...</span>
        </div>
      </div>
    `;
    
    document.body.appendChild(this.modal);
    
    // Get element references
    this.colorBar = document.getElementById('auction-color-bar');
    this.propertyName = document.getElementById('auction-property-name');
    this.propertyPrice = document.getElementById('auction-property-price');
    this.currentBidEl = document.getElementById('auction-current-bid');
    this.leadingBidder = document.getElementById('auction-leading-bidder');
    this.bidderName = document.getElementById('auction-bidder-name');
    this.bidderMoney = document.getElementById('auction-bidder-money');
    this.bidInput = document.getElementById('auction-bid-input');
    this.bidBtn = document.getElementById('auction-bid-btn');
    this.passBtn = document.getElementById('auction-pass-btn');
    this.bidUpBtn = document.getElementById('auction-bid-up');
    this.bidDownBtn = document.getElementById('auction-bid-down');
    this.aiStatus = document.getElementById('auction-ai-status');
  }

  setupEventListeners() {
    // Listen for auction events
    eventBus.on('auction:started', (data) => this.onAuctionStarted(data));
    eventBus.on('auction:turn', (data) => this.onAuctionTurn(data));
    eventBus.on('auction:bid', (data) => this.onBidPlaced(data));
    eventBus.on('auction:pass', (data) => this.onPlayerPassed(data));
    eventBus.on('auction:ended', (data) => this.onAuctionEnded(data));

    // Button clicks
    this.bidBtn.addEventListener('click', () => this.placeBid());
    this.passBtn.addEventListener('click', () => this.pass());
    this.bidUpBtn.addEventListener('click', () => this.adjustBid(10));
    this.bidDownBtn.addEventListener('click', () => this.adjustBid(-10));

    // Bid input validation
    this.bidInput.addEventListener('change', () => this.validateBidInput());
  }

  onAuctionStarted(data) {
    this.currentPosition = data.position;
    this.currentBid = 0;
    this.isActive = true;
    this.clearTimers();
    clearTimeout(this.hideTimer); // previous result may still be on screen
    this.bidderName?.classList.remove('your-turn');
    
    const space = BOARD_SPACES[data.position];
    
    // Set property info
    this.propertyName.textContent = space.name;
    this.propertyPrice.textContent = `Original Price: ${formatMoney(space.price)}`;
    
    // Set color bar
    if (space.colorGroup && COLOR_GROUPS[space.colorGroup]) {
      this.colorBar.style.background = COLOR_GROUPS[space.colorGroup].cssColor;
      this.colorBar.style.display = 'block';
    } else {
      this.colorBar.style.background = '#333';
      this.colorBar.style.display = 'block';
    }
    
    // Reset displays
    this.currentBidEl.textContent = '$0';
    this.leadingBidder.textContent = '-';
    this.bidInput.value = 1;
    
    this.show();
  }

  onAuctionTurn(data) {
    this.currentBidder = data.player;
    this.currentBid = data.currentBid;
    
    // Update current bid display
    this.currentBidEl.textContent = formatMoney(data.currentBid);
    
    // Update bidder info
    const tokenInfo = TOKENS[data.player.token];
    this.bidderName.textContent = `${tokenInfo.emoji} ${data.player.name}'s turn to bid`;
    this.bidderMoney.textContent = `Available: ${formatMoney(data.player.money)}`;
    
    // Update minimum bid
    const minBid = data.currentBid + 1;
    this.bidInput.value = minBid;
    this.bidInput.min = minBid;
    
    // Show/hide controls based on who is bidding: only the human at this
    // browser bids here. An AI bids on this machine, a remote human bids from
    // their own screen.
    this.clearTimers();
    if (!data.player.isHuman()) {
      this.bidBtn.classList.add('hidden');
      this.passBtn.classList.add('hidden');
      this.bidInput.parentElement.classList.add('hidden');
      this.aiStatus.classList.remove('hidden');
      this.bidderName.classList.remove('your-turn');
      
      if (data.player.isAI()) {
        this.aiStatus.innerHTML = '<span>AI is thinking...</span>';
        // Only the host drives AI players; on a client this is a mirror
        if (!this.disableAILogic) {
          // AI makes decision after delay
          this.aiTurnTimer = setTimeout(() => {
            this.handleAITurn(data.player);
          }, 700);
        }
      } else {
        this.aiStatus.innerHTML = `<span>Waiting for ${data.player.name} to bid...</span>`;
      }
    } else {
      this.bidBtn.classList.remove('hidden');
      this.passBtn.classList.remove('hidden');
      this.bidInput.parentElement.classList.remove('hidden');
      this.aiStatus.classList.add('hidden');
      this.bidderName.classList.add('your-turn');
      this.bidderMoney.textContent = `⏰ YOUR TURN — bid or pass (auto-pass in ${AUTO_PASS_SECONDS}s) · Available: ${formatMoney(data.player.money)}`;
      
      // Countdown auto-pass: guarantees the auction can never hang on the human
      let remaining = AUTO_PASS_SECONDS;
      this.countdownTimer = setInterval(() => {
        remaining--;
        if (remaining <= 0) {
          this.clearTimers();
          // Only pass if it is still this human's turn
          if (this.isActive && this.currentBidder?.id === data.player.id) {
            this.pass();
          }
        } else if (this.isActive && this.currentBidder?.id === data.player.id) {
          this.bidderMoney.textContent = `⏰ YOUR TURN — bid or pass (auto-pass in ${remaining}s) · Available: ${formatMoney(data.player.money)}`;
        }
      }, 1000);
    }
  }

  clearTimers() {
    if (this.aiTurnTimer) { clearTimeout(this.aiTurnTimer); this.aiTurnTimer = null; }
    if (this.countdownTimer) { clearInterval(this.countdownTimer); this.countdownTimer = null; }
  }

  onBidPlaced(data) {
    const tokenInfo = TOKENS[data.player.token];
    this.leadingBidder.textContent = `${tokenInfo.emoji} ${data.player.name}`;
    this.currentBidEl.textContent = formatMoney(data.amount);
  }

  onPlayerPassed(data) {
    // Could show visual feedback
  }

  onAuctionEnded(data) {
    this.isActive = false;
    this.clearTimers();
    this.bidderName?.classList.remove('your-turn');
    // Nothing left to press once the auction is over
    this.bidInput.parentElement.classList.add('hidden');
    this.bidBtn.classList.add('hidden');
    this.passBtn.classList.add('hidden');
    this.aiStatus.classList.add('hidden');
    
    if (data.winner) {
      const tokenInfo = TOKENS[data.winner.token];
      const space = BOARD_SPACES[data.propertyPosition];
      
      // Show result briefly
      this.bidderName.textContent = `${tokenInfo.emoji} ${data.winner.name} wins!`;
      this.bidderMoney.textContent = `Paid: ${formatMoney(data.winningBid)} for ${space.name}`;
      
      this.hideTimer = setTimeout(() => this.hide(), 2000);
    } else {
      this.bidderName.textContent = 'No bids placed';
      this.bidderMoney.textContent = 'Property returns to Bank';
      
      this.hideTimer = setTimeout(() => this.hide(), 2000);
    }
  }

  handleAITurn(player) {
    // A seat may have been handed back to its human while the AI timer ran
    if (!player?.isAI()) return;
    // Simple AI auction logic
    const space = BOARD_SPACES[this.currentPosition];
    const maxWillingToPay = this.getAIMaxBid(player, space);
    
    if (this.currentBid < maxWillingToPay && player.canAfford(this.currentBid + 10)) {
      // AI bids - use meaningful increments so auctions resolve quickly
      const bid = Math.min(
        this.currentBid + Math.floor(Math.random() * 40) + 10,
        maxWillingToPay,
        player.money
      );
      eventBus.emit('ui:auctionBid', { playerId: player.id, amount: bid });
    } else {
      // AI passes
      eventBus.emit('ui:auctionPass', { playerId: player.id });
    }
  }

  getAIMaxBid(player, space) {
    // AI difficulty affects how much they're willing to pay
    const baseValue = space.price;
    
    switch (player.type) {
      case 'ai_easy':
        return Math.floor(baseValue * 0.7);
      case 'ai_medium':
        return Math.floor(baseValue * 0.9);
      case 'ai_hard':
        return Math.floor(baseValue * 1.1);
      case 'ai_expert':
        return Math.floor(baseValue * 1.3);
      default:
        return baseValue;
    }
  }

  placeBid() {
    const bid = parseInt(this.bidInput.value);
    
    if (bid <= this.currentBid) {
      alert('Bid must be higher than current bid!');
      return;
    }
    
    if (!this.currentBidder.canAfford(bid)) {
      alert('Cannot afford this bid!');
      return;
    }
    
    eventBus.emit('ui:auctionBid', { playerId: this.currentBidder.id, amount: bid });
  }

  pass() {
    if (!this.currentBidder) return;
    eventBus.emit('ui:auctionPass', { playerId: this.currentBidder.id });
  }

  adjustBid(amount) {
    const current = parseInt(this.bidInput.value) || 0;
    const newValue = Math.max(this.currentBid + 1, current + amount);
    this.bidInput.value = newValue;
  }

  validateBidInput() {
    const minBid = this.currentBid + 1;
    if (parseInt(this.bidInput.value) < minBid) {
      this.bidInput.value = minBid;
    }
  }

  show() {
    this.modal.classList.remove('hidden');
  }

  hide() {
    this.clearTimers();
    this.modal.classList.add('hidden');
    this.isActive = false;
  }
}

export default AuctionModal;
