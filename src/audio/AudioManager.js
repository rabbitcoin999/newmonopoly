// AudioManager - procedural sound effects via Web Audio API
// No audio files needed: all sounds are synthesized, keeping the bundle tiny
// and avoiding asset loading. Wire-in is purely event-bus based.

import eventBus from '../utils/EventBus.js';

class AudioManager {
  constructor() {
    this.ctx = null;            // lazily created AudioContext
    this.enabled = true;
    this.volume = 0.5;          // master volume 0..1
    this.lastPlay = new Map();  // sound name -> timestamp (rate limiting)

    this.loadSettings();
    this.setupEventListeners();

    // Browsers require a user gesture before audio can start.
    // Resume/create the context on the first interaction.
    const unlock = () => {
      this.ensureContext();
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    };
    document.addEventListener('pointerdown', unlock, { once: true });
    document.addEventListener('keydown', unlock, { once: true });
  }

  // === Settings (persisted) ===

  loadSettings() {
    try {
      const raw = localStorage.getItem('monopoly3d_audio');
      if (raw) {
        const s = JSON.parse(raw);
        if (typeof s.enabled === 'boolean') this.enabled = s.enabled;
        if (typeof s.volume === 'number') this.volume = Math.min(1, Math.max(0, s.volume));
      }
    } catch (e) { /* corrupted settings - use defaults */ }
  }

  saveSettings() {
    try {
      localStorage.setItem('monopoly3d_audio', JSON.stringify({
        enabled: this.enabled,
        volume: this.volume
      }));
    } catch (e) { /* storage unavailable */ }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    this.saveSettings();
  }

  setVolume(volume) {
    this.volume = Math.min(1, Math.max(0, volume));
    if (this.masterGain) this.masterGain.gain.value = this.volume;
    this.saveSettings();
  }

  // === Core playback ===

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.volume;
        this.masterGain.connect(this.ctx.destination);
      }
    }
    return this.ctx;
  }

  // Play a named sound. Rate-limited so repeated events don't stack harshly.
  play(name, minIntervalMs = 60) {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = performance.now();
    const last = this.lastPlay.get(name) || 0;
    if (now - last < minIntervalMs) return;
    this.lastPlay.set(name, now);

    try {
      this.sounds[name](ctx, this);
    } catch (e) {
      // Never let audio break gameplay
      console.warn(`Audio error (${name}):`, e);
    }
  }

  // Create an oscillator-based tone with an envelope
  tone(ctx, { freq = 440, type = 'sine', duration = 0.15, gain = 0.2, delay = 0, slideTo = null, attack = 0.005 }) {
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), start + duration);

    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(gain, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(env).connect(this.masterGain || ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  // Short filtered-noise burst (for dice, knocks, slams)
  noiseBurst(ctx, { duration = 0.12, gain = 0.25, filterFreq = 2000, filterQ = 1, delay = 0, type = 'bandpass' }) {
    const start = ctx.currentTime + delay;
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    // Decaying white noise
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterFreq;
    filter.Q.value = filterQ;

    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, start);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    src.connect(filter).connect(env).connect(this.masterGain || ctx.destination);
    src.start(start);
  }

  // === Sound definitions (all synthesized) ===

  sounds = {
    // Rattling dice: several quick noise bursts
    diceRoll(ctx, am) {
      for (let i = 0; i < 6; i++) {
        am.noiseBurst(ctx, {
          duration: 0.06,
          gain: 0.15,
          filterFreq: 1800 + Math.random() * 1200,
          delay: i * 0.09 + Math.random() * 0.03
        });
      }
    },

    // Single die landing clack
    diceLand(ctx, am) {
      am.noiseBurst(ctx, { duration: 0.09, gain: 0.3, filterFreq: 900, filterQ: 2 });
      am.tone(ctx, { freq: 180, type: 'triangle', duration: 0.08, gain: 0.12 });
    },

    // Token step: soft wooden tap
    tokenStep(ctx, am) {
      am.noiseBurst(ctx, { duration: 0.04, gain: 0.12, filterFreq: 1200, filterQ: 3 });
    },

    // Money received: bright coin ding (two-note)
    money(ctx, am) {
      am.tone(ctx, { freq: 1180, type: 'sine', duration: 0.12, gain: 0.15 });
      am.tone(ctx, { freq: 1560, type: 'sine', duration: 0.18, gain: 0.12, delay: 0.07 });
    },

    // Money paid: soft low blip
    pay(ctx, am) {
      am.tone(ctx, { freq: 320, type: 'triangle', duration: 0.12, gain: 0.14, slideTo: 180 });
    },

    // Property purchased: cash register cha-ching
    buy(ctx, am) {
      am.noiseBurst(ctx, { duration: 0.05, gain: 0.18, filterFreq: 3000 });     // drawer
      am.tone(ctx, { freq: 880, type: 'sine', duration: 0.1, gain: 0.15, delay: 0.06 });
      am.tone(ctx, { freq: 1320, type: 'sine', duration: 0.22, gain: 0.15, delay: 0.13 });
    },

    // Card drawn: paper flick
    card(ctx, am) {
      am.noiseBurst(ctx, { duration: 0.08, gain: 0.2, filterFreq: 4000, filterQ: 0.7 });
      am.noiseBurst(ctx, { duration: 0.05, gain: 0.1, filterFreq: 2500, delay: 0.09 });
    },

    // Auction bid: wooden gavel tap
    auctionBid(ctx, am) {
      am.noiseBurst(ctx, { duration: 0.05, gain: 0.25, filterFreq: 700, filterQ: 4 });
      am.tone(ctx, { freq: 220, type: 'square', duration: 0.05, gain: 0.06 });
    },

    // Auction won: double gavel + chime
    auctionWin(ctx, am) {
      am.noiseBurst(ctx, { duration: 0.06, gain: 0.28, filterFreq: 700, filterQ: 4 });
      am.noiseBurst(ctx, { duration: 0.06, gain: 0.28, filterFreq: 700, filterQ: 4, delay: 0.18 });
      am.tone(ctx, { freq: 1040, type: 'sine', duration: 0.3, gain: 0.12, delay: 0.28 });
    },

    // Sent to jail: heavy door slam
    jail(ctx, am) {
      am.noiseBurst(ctx, { duration: 0.18, gain: 0.4, filterFreq: 250, filterQ: 1, type: 'lowpass' });
      am.tone(ctx, { freq: 90, type: 'sine', duration: 0.2, gain: 0.25, slideTo: 50 });
    },

    // Left jail: rising chirp
    jailFree(ctx, am) {
      am.tone(ctx, { freq: 520, type: 'sine', duration: 0.16, gain: 0.14, slideTo: 900 });
    },

    // House built: hammer knocks
    build(ctx, am) {
      am.noiseBurst(ctx, { duration: 0.05, gain: 0.3, filterFreq: 1100, filterQ: 3 });
      am.noiseBurst(ctx, { duration: 0.05, gain: 0.3, filterFreq: 1100, filterQ: 3, delay: 0.14 });
      am.tone(ctx, { freq: 660, type: 'sine', duration: 0.15, gain: 0.1, delay: 0.26 });
    },

    // House sold: reverse-ish descending
    sell(ctx, am) {
      am.tone(ctx, { freq: 660, type: 'sine', duration: 0.12, gain: 0.1, slideTo: 440 });
      am.noiseBurst(ctx, { duration: 0.05, gain: 0.18, filterFreq: 1100, filterQ: 3, delay: 0.12 });
    },

    // Mortgage: paper + coin drop
    mortgage(ctx, am) {
      am.noiseBurst(ctx, { duration: 0.07, gain: 0.15, filterFreq: 3500 });
      am.tone(ctx, { freq: 700, type: 'triangle', duration: 0.1, gain: 0.1, delay: 0.08, slideTo: 500 });
    },

    // Cannot afford: dull error buzz
    error(ctx, am) {
      am.tone(ctx, { freq: 160, type: 'sawtooth', duration: 0.18, gain: 0.1 });
    },

    // Your turn: gentle two-note prompt
    turn(ctx, am) {
      am.tone(ctx, { freq: 660, type: 'sine', duration: 0.12, gain: 0.09 });
      am.tone(ctx, { freq: 880, type: 'sine', duration: 0.2, gain: 0.09, delay: 0.11 });
    },

    // Doubles - extra roll excitement
    doubles(ctx, am) {
      am.tone(ctx, { freq: 780, type: 'sine', duration: 0.1, gain: 0.12 });
      am.tone(ctx, { freq: 990, type: 'sine', duration: 0.1, gain: 0.12, delay: 0.1 });
      am.tone(ctx, { freq: 1240, type: 'sine', duration: 0.18, gain: 0.12, delay: 0.2 });
    },

    // Three doubles: alarm - go to jail
    alarm(ctx, am) {
      for (let i = 0; i < 3; i++) {
        am.tone(ctx, { freq: 880, type: 'square', duration: 0.1, gain: 0.08, delay: i * 0.16 });
        am.tone(ctx, { freq: 660, type: 'square', duration: 0.1, gain: 0.08, delay: i * 0.16 + 0.08 });
      }
    },

    // Game over fanfare: rising arpeggio
    fanfare(ctx, am) {
      const notes = [523, 659, 784, 1047, 1319];
      notes.forEach((f, i) => {
        am.tone(ctx, { freq: f, type: 'triangle', duration: 0.35, gain: 0.14, delay: i * 0.16 });
      });
      am.tone(ctx, { freq: 1047, type: 'sine', duration: 0.8, gain: 0.1, delay: 0.9 });
    }
  };

  // === Event wiring ===

  setupEventListeners() {
    // Dice
    eventBus.on('dice:animationStarted', () => this.play('diceRoll'));
    eventBus.on('dice:animationComplete', () => this.play('diceLand'));

    // Movement
    eventBus.on('token:step', () => this.play('tokenStep', 40));
    eventBus.on('player:passedGo', () => this.play('money'));

    // Money (only fire for significant changes; rent/payment sounds come from dedicated events below)
    eventBus.on('player:moneyChanged', (data) => {
      if (data.amount > 0) this.play('money');
      else if (data.amount < 0) this.play('pay');
    });

    // Property
    eventBus.on('property:bought', () => this.play('buy'));
    eventBus.on('property:mortgaged', () => this.play('mortgage'));
    eventBus.on('property:unmortgaged', () => this.play('buy', 200));
    eventBus.on('player:cannotAfford', () => this.play('error'));

    // Cards
    eventBus.on('card:drawn', () => this.play('card'));

    // Auction
    eventBus.on('auction:bid', () => this.play('auctionBid'));
    eventBus.on('auction:ended', (data) => {
      if (data.winner) this.play('auctionWin');
      else this.play('pay');
    });

    // Jail
    eventBus.on('player:sentToJail', () => this.play('jail'));
    eventBus.on('player:leftJail', () => this.play('jailFree'));
    eventBus.on('player:threeDoubles', () => this.play('alarm'));

    // Houses
    eventBus.on('house:built', () => this.play('build'));
    eventBus.on('house:sold', () => this.play('sell'));

    // Doubles / extra roll
    eventBus.on('turn:extraRoll', () => this.play('doubles'));

    // Turn prompts (only for human players)
    eventBus.on('turn:started', (data) => {
      if (data.player && !data.player.isAI()) this.play('turn');
    });

    // Game over
    eventBus.on('game:over', () => this.play('fanfare'));
  }
}

export default AudioManager;
export const audioManager = new AudioManager();
