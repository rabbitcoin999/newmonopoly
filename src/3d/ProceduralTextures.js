// Procedural canvas textures for the board and the cozy room.
// Everything is generated at runtime with Canvas2D - no image assets, no network.

import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Canvas helpers
// ---------------------------------------------------------------------------

export function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, ctx: canvas.getContext('2d') };
}

export function canvasToTexture(canvas, options = {}) {
  const {
    repeat = null,
    anisotropy = 8,
    srgb = true,
    mipmaps = true
  } = options;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = anisotropy;
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat[0], repeat[1]);
  }
  if (!mipmaps) {
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
  }
  texture.needsUpdate = true;
  return texture;
}

// Clone a texture object (shares the image source, own repeat/offset).
export function cloneTexture(texture, repeatX, repeatY) {
  const t = texture.clone();
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  t.needsUpdate = true;
  return t;
}

// Deterministic PRNG so the room looks identical on every load.
export function createSeededRandom(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function speckle(ctx, w, h, rand, count, colors, alphaRange = [0.03, 0.1], sizeRange = [0.5, 1.8]) {
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const r = sizeRange[0] + rand() * (sizeRange[1] - sizeRange[0]);
    ctx.globalAlpha = alphaRange[0] + rand() * (alphaRange[1] - alphaRange[0]);
    ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawWoodGrain(ctx, w, h, rand, opts = {}) {
  const {
    base = '#7a4e2d',
    dark = '#4f3019',
    light = '#9a6a41',
    streaks = 180,
    knots = 3
  } = opts;

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // Broad tonal bands
  for (let i = 0; i < 12; i++) {
    const y = rand() * h;
    const bh = h * (0.04 + rand() * 0.12);
    ctx.globalAlpha = 0.05 + rand() * 0.07;
    ctx.fillStyle = rand() < 0.5 ? dark : light;
    ctx.fillRect(0, y, w, bh);
  }
  ctx.globalAlpha = 1;

  // Wavy grain streaks
  for (let i = 0; i < streaks; i++) {
    const y = rand() * h;
    const amp = 1 + rand() * 6;
    ctx.strokeStyle = rand() < 0.55 ? dark : light;
    ctx.globalAlpha = 0.03 + rand() * 0.09;
    ctx.lineWidth = 0.6 + rand() * 1.8;
    ctx.beginPath();
    ctx.moveTo(0, y);
    const segs = 4;
    for (let s = 1; s <= segs; s++) {
      const x = (w / segs) * s;
      ctx.quadraticCurveTo(
        x - w / segs / 2,
        y + (rand() - 0.5) * amp * 2,
        x,
        y + (rand() - 0.5) * amp
      );
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Knots
  for (let k = 0; k < knots; k++) {
    const cx = rand() * w;
    const cy = rand() * h;
    const baseR = 3 + rand() * 5;
    for (let r = 1; r <= 5; r++) {
      ctx.strokeStyle = dark;
      ctx.globalAlpha = 0.05 + 0.05 * (5 - r);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, baseR * r * 1.8, baseR * r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  speckle(ctx, w, h, rand, 500, [dark, light], [0.03, 0.08], [0.4, 1.2]);
}

// ---------------------------------------------------------------------------
// Wood
// ---------------------------------------------------------------------------

export function createWoodTexture(opts = {}) {
  const {
    size = 512,
    base = '#7a4e2d',
    dark = '#4f3019',
    light = '#9a6a41',
    planks = 0,
    seed = 11,
    repeat = null,
    knots = 3,
    streaks = 180
  } = opts;

  const { canvas, ctx } = makeCanvas(size, size);
  const rand = createSeededRandom(seed);
  drawWoodGrain(ctx, size, size, rand, { base, dark, light, streaks, knots });

  if (planks > 0) {
    const ph = size / planks;
    for (let p = 0; p < planks; p++) {
      // Tone variation per plank
      ctx.globalAlpha = 0.06 + rand() * 0.08;
      ctx.fillStyle = rand() < 0.5 ? dark : light;
      ctx.fillRect(0, p * ph, size, ph);
      // Seam
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = dark;
      ctx.fillRect(0, p * ph, size, 2);
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, p * ph + 2, size, 1.5);
    }
    ctx.globalAlpha = 1;
  }

  return canvasToTexture(canvas, { repeat });
}

// Rich single-piece tabletop wood (planks run along X).
export function createTableTopTexture() {
  const { canvas, ctx } = makeCanvas(1024, 1024);
  const rand = createSeededRandom(41);
  drawWoodGrain(ctx, 1024, 1024, rand, {
    base: '#6e4526',
    dark: '#3f2613',
    light: '#95673d',
    streaks: 420,
    knots: 5
  });

  // Plank seams (6 boards)
  const planks = 6;
  const ph = 1024 / planks;
  for (let p = 0; p < planks; p++) {
    ctx.globalAlpha = 0.05 + rand() * 0.07;
    ctx.fillStyle = rand() < 0.5 ? '#3f2613' : '#b07c4c';
    ctx.fillRect(0, p * ph, 1024, ph);
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = '#24150a';
    ctx.fillRect(0, p * ph, 1024, 2.2);
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = '#ffe6c4';
    ctx.fillRect(0, p * ph + 2.2, 1024, 1.6);
  }
  ctx.globalAlpha = 1;

  // Subtle edge vignette (worn polish)
  const grad = ctx.createRadialGradient(512, 512, 220, 512, 512, 740);
  grad.addColorStop(0, 'rgba(255,220,170,0.10)');
  grad.addColorStop(0.6, 'rgba(255,220,170,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  return canvasToTexture(canvas, { anisotropy: 8 });
}

// Paneled wainscoting: one tile is one recessed wood panel.
export function createWainscotTexture() {
  const { canvas, ctx } = makeCanvas(512, 512);
  const rand = createSeededRandom(23);
  drawWoodGrain(ctx, 512, 512, rand, {
    base: '#6a4526',
    dark: '#3d2614',
    light: '#8f6238',
    streaks: 160,
    knots: 1
  });

  // Recessed panel
  ctx.strokeStyle = 'rgba(30,16,8,0.55)';
  ctx.lineWidth = 7;
  ctx.strokeRect(70, 58, 372, 396);
  ctx.strokeStyle = 'rgba(255,225,185,0.16)';
  ctx.lineWidth = 2;
  ctx.strokeRect(78, 66, 356, 380);
  ctx.fillStyle = 'rgba(20,10,4,0.10)';
  ctx.fillRect(80, 68, 352, 376);

  // Vertical board seams behind the panel (stiles)
  ctx.fillStyle = 'rgba(30,16,8,0.35)';
  ctx.fillRect(0, 0, 3, 512);
  ctx.fillRect(509, 0, 3, 512);

  return canvasToTexture(canvas);
}

// ---------------------------------------------------------------------------
// Floor, wallpaper, brick, rug
// ---------------------------------------------------------------------------

export function createFloorTexture() {
  const size = 1024;
  const { canvas, ctx } = makeCanvas(size, size);
  const rand = createSeededRandom(57);
  const rows = 8;
  const rowH = size / rows;
  const tones = ['#7b5131', '#865a38', '#71482a', '#8f6340', '#6b4327'];

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    // Each row: 2-3 boards with staggered joints
    const splits = [0];
    const jointCount = 2;
    for (let j = 0; j < jointCount; j++) {
      splits.push(Math.floor((j + 0.35 + rand() * 0.4) * size / jointCount));
    }
    splits.push(size);

    for (let s = 0; s < splits.length - 1; s++) {
      const x0 = splits[s];
      const w = splits[s + 1] - x0;

      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y, w, rowH);
      ctx.clip();
      ctx.translate(x0, y);
      drawWoodGrain(ctx, w, rowH, createSeededRandom(100 + r * 31 + s * 7), {
        base: tones[(r * 3 + s * 2) % tones.length],
        dark: '#3b2413',
        light: '#a7784d',
        streaks: Math.max(22, Math.round(w / 5)),
        knots: rand() < 0.35 ? 1 : 0
      });
      ctx.restore();

      // Joint
      ctx.fillStyle = 'rgba(25,13,6,0.55)';
      ctx.fillRect(x0, y, 2.5, rowH);
    }

    // Horizontal seam + bevel highlight
    ctx.fillStyle = 'rgba(25,13,6,0.6)';
    ctx.fillRect(0, y, size, 2.5);
    ctx.fillStyle = 'rgba(255,220,180,0.10)';
    ctx.fillRect(0, y + 2.5, size, 2);
  }

  // Micro-scratches / dust
  speckle(ctx, size, size, rand, 1600, ['#2a1a0e', '#e0b98a'], [0.02, 0.07], [0.5, 1.5]);

  return canvasToTexture(canvas, { repeat: [3, 3] });
}

export function createWallpaperTexture() {
  const size = 512;
  const { canvas, ctx } = makeCanvas(size, size);
  const rand = createSeededRandom(71);

  ctx.fillStyle = '#d3c7ad';
  ctx.fillRect(0, 0, size, size);

  // Subtle vertical stripes
  for (let x = 0; x < size; x += 128) {
    ctx.fillStyle = 'rgba(120,104,72,0.10)';
    ctx.fillRect(x, 0, 46, size);
    ctx.fillStyle = 'rgba(255,248,228,0.08)';
    ctx.fillRect(x + 46, 0, 10, size);
  }

  // Damask-like diamond motif grid (seamless)
  const drawMotif = (cx, cy) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(112,94,62,0.22)';
    ctx.fillStyle = 'rgba(112,94,62,0.10)';
    ctx.lineWidth = 2.4;
    // Diamond
    ctx.beginPath();
    ctx.moveTo(0, -26);
    ctx.lineTo(20, 0);
    ctx.lineTo(0, 26);
    ctx.lineTo(-20, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Inner leaf
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.quadraticCurveTo(11, -6, 0, 12);
    ctx.quadraticCurveTo(-11, -6, 0, -12);
    ctx.fillStyle = 'rgba(112,94,62,0.20)';
    ctx.fill();
    // Small dots
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,246,224,0.35)';
    ctx.fill();
    ctx.restore();
  };
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const cx = col * 128 + 64 + (row % 2) * 64;
      const cy = row * 128 + 64;
      drawMotif(cx % size, cy);
      // Wrap duplicates across the horizontal seam
      if (cx % size > size - 64) drawMotif(cx % size - size, cy);
    }
  }

  // Canvas / paper grain
  speckle(ctx, size, size, rand, 1400, ['#5d5140', '#fff7e4'], [0.02, 0.05], [0.4, 1.4]);
  // Gentle tone variation
  for (let i = 0; i < 10; i++) {
    ctx.globalAlpha = 0.035;
    ctx.fillStyle = rand() < 0.5 ? '#6f6148' : '#fff3d8';
    ctx.fillRect(rand() * size, 0, 20 + rand() * 60, size);
  }
  ctx.globalAlpha = 1;

  return canvasToTexture(canvas);
}

export function createBrickTexture() {
  const size = 512;
  const { canvas, ctx } = makeCanvas(size, size);
  const rand = createSeededRandom(93);

  ctx.fillStyle = '#b7a58e'; // mortar
  ctx.fillRect(0, 0, size, size);

  const rows = 8;
  const cols = 4;
  const bh = size / rows;
  const bw = size / cols;
  const tones = ['#8a4a34', '#96543c', '#7c4130', '#a05c42', '#864531'];

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (bw / 2);
    for (let c = -1; c <= cols; c++) {
      const x = c * bw + offset;
      const y = r * bh;
      const m = 4;
      ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
      ctx.fillRect(x + m, y + m, bw - m * 2, bh - m * 2);
      // Bevel highlight/shadow
      ctx.fillStyle = 'rgba(255,220,190,0.10)';
      ctx.fillRect(x + m, y + m, bw - m * 2, 3);
      ctx.fillStyle = 'rgba(30,12,8,0.18)';
      ctx.fillRect(x + m, y + bh - m - 3, bw - m * 2, 3);
    }
  }

  // Brick surface speckle
  speckle(ctx, size, size, rand, 1800, ['#3a1a10', '#e2b999'], [0.03, 0.09], [0.5, 1.6]);

  return canvasToTexture(canvas);
}

export function createRugTexture() {
  const w = 1024;
  const h = 768;
  const { canvas, ctx } = makeCanvas(w, h);
  const rand = createSeededRandom(131);

  // Field
  ctx.fillStyle = '#6a2430';
  ctx.fillRect(0, 0, w, h);

  // Outer border
  ctx.fillStyle = '#24324f';
  ctx.fillRect(0, 0, w, 44);
  ctx.fillRect(0, h - 44, w, 44);
  ctx.fillRect(0, 0, 44, h);
  ctx.fillRect(w - 44, 0, 44, h);

  const goldLine = (inset, width) => {
    ctx.strokeStyle = '#c9a24b';
    ctx.lineWidth = width;
    ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  };
  goldLine(52, 5);
  goldLine(66, 2);
  goldLine(26, 2);

  // Border diamonds
  ctx.fillStyle = '#d9c08a';
  const diamond = (cx, cy, s) => {
    ctx.beginPath();
    ctx.moveTo(cx, cy - s);
    ctx.lineTo(cx + s, cy);
    ctx.lineTo(cx, cy + s);
    ctx.lineTo(cx - s, cy);
    ctx.closePath();
    ctx.fill();
  };
  for (let x = 100; x < w - 60; x += 88) {
    diamond(x, 78, 15);
    diamond(x, h - 78, 15);
  }
  for (let y = 140; y < h - 100; y += 88) {
    diamond(78, y, 15);
    diamond(w - 78, y, 15);
  }

  // Central medallion
  const cx = w / 2;
  const cy = h / 2;
  const ell = (rx, ry, fill) => {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  ell(300, 220, '#24324f');
  ell(280, 202, '#c9a24b');
  ell(262, 186, '#6a2430');
  ell(210, 148, '#d9c08a');
  ell(196, 136, '#24324f');
  ell(122, 84, '#6a2430');
  ell(102, 68, '#c9a24b');

  // Medallion star points
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#d9c08a';
  for (let i = 0; i < 8; i++) {
    ctx.rotate(Math.PI / 4);
    ctx.beginPath();
    ctx.moveTo(0, -205);
    ctx.lineTo(26, -150);
    ctx.lineTo(0, -168);
    ctx.lineTo(-26, -150);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Corner motifs
  const corners = [[140, 130], [w - 140, 130], [140, h - 130], [w - 140, h - 130]];
  for (const [qx, qy] of corners) {
    ctx.save();
    ctx.translate(qx, qy);
    ctx.fillStyle = '#c9a24b';
    diamond(0, 0, 26);
    ctx.fillStyle = '#24324f';
    diamond(0, 0, 14);
    ctx.restore();
  }

  // Woven pile texture
  for (let i = 0; i < 9000; i++) {
    ctx.globalAlpha = 0.02 + rand() * 0.05;
    ctx.fillStyle = rand() < 0.5 ? '#000000' : '#f4e2c0';
    ctx.fillRect(rand() * w, rand() * h, 1.5, 2.5);
  }
  ctx.globalAlpha = 1;

  // Soft vignette
  const grad = ctx.createRadialGradient(cx, cy, 240, cx, cy, 640);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  return canvasToTexture(canvas, { anisotropy: 8 });
}

// ---------------------------------------------------------------------------
// Window, paintings, flame, cards, fabric
// ---------------------------------------------------------------------------

export function createNightSkyTexture() {
  const size = 512;
  const { canvas, ctx } = makeCanvas(size, size);
  const rand = createSeededRandom(211);

  const sky = ctx.createLinearGradient(0, 0, 0, size);
  sky.addColorStop(0, '#081127');
  sky.addColorStop(0.5, '#172b52');
  sky.addColorStop(0.82, '#31456f');
  sky.addColorStop(1, '#4a5678');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, size, size);

  // Stars
  for (let i = 0; i < 220; i++) {
    const x = rand() * size;
    const y = rand() * size * 0.78;
    const r = 0.6 + rand() * 1.6;
    ctx.globalAlpha = 0.35 + rand() * 0.6;
    ctx.fillStyle = rand() < 0.2 ? '#ffe9b8' : '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Moon with soft glow
  const mx = 360;
  const my = 120;
  const glow = ctx.createRadialGradient(mx, my, 20, mx, my, 130);
  glow.addColorStop(0, 'rgba(255,244,214,0.55)');
  glow.addColorStop(0.4, 'rgba(255,244,214,0.16)');
  glow.addColorStop(1, 'rgba(255,244,214,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(mx - 140, my - 140, 280, 280);
  ctx.fillStyle = '#f5eccf';
  ctx.beginPath();
  ctx.arc(mx, my, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(190,175,140,0.35)';
  ctx.beginPath();
  ctx.arc(mx - 11, my - 8, 8, 0, Math.PI * 2);
  ctx.arc(mx + 13, my + 10, 5.5, 0, Math.PI * 2);
  ctx.arc(mx + 4, my - 16, 4, 0, Math.PI * 2);
  ctx.fill();

  // Distant roof / tree silhouettes
  ctx.fillStyle = '#0a101f';
  ctx.beginPath();
  ctx.moveTo(0, size);
  for (let x = 0; x <= size; x += 32) {
    const h = 60 + Math.sin(x * 0.022) * 26 + rand() * 22;
    ctx.lineTo(x, size - h);
  }
  ctx.lineTo(size, size);
  ctx.closePath();
  ctx.fill();

  // A couple of lit windows on the skyline
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = 'rgba(255,205,120,0.85)';
    ctx.fillRect(40 + i * 52 + rand() * 10, size - 62 - rand() * 22, 6, 8);
  }

  return canvasToTexture(canvas, { anisotropy: 4 });
}

export function createPaintingTexture(variant = 0) {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const rand = createSeededRandom(300 + variant * 17);

  if (variant === 0) {
    // Warm sunset landscape
    const sky = ctx.createLinearGradient(0, 0, 0, 170);
    sky.addColorStop(0, '#f3d29b');
    sky.addColorStop(0.55, '#e8a768');
    sky.addColorStop(1, '#c46a4b');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#f7e6b6';
    ctx.beginPath();
    ctx.arc(170, 96, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7a4f3a';
    ctx.beginPath();
    ctx.moveTo(0, 180);
    ctx.quadraticCurveTo(80, 130, 170, 175);
    ctx.quadraticCurveTo(220, 160, 256, 150);
    ctx.lineTo(256, 256);
    ctx.lineTo(0, 256);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#3f5335';
    ctx.beginPath();
    ctx.moveTo(0, 210);
    ctx.quadraticCurveTo(90, 185, 190, 205);
    ctx.quadraticCurveTo(230, 200, 256, 190);
    ctx.lineTo(256, 256);
    ctx.lineTo(0, 256);
    ctx.closePath();
    ctx.fill();
  } else if (variant === 1) {
    // Blue mountain lake
    const sky = ctx.createLinearGradient(0, 0, 0, size);
    sky.addColorStop(0, '#cfe1ea');
    sky.addColorStop(0.55, '#e9e3cf');
    sky.addColorStop(1, '#7c97a8');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#5f7488';
    ctx.beginPath();
    ctx.moveTo(0, 150);
    ctx.lineTo(70, 78);
    ctx.lineTo(120, 128);
    ctx.lineTo(175, 60);
    ctx.lineTo(256, 142);
    ctx.lineTo(256, 170);
    ctx.lineTo(0, 170);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#8ea4b5';
    ctx.beginPath();
    ctx.moveTo(175, 60);
    ctx.lineTo(205, 102);
    ctx.lineTo(186, 96);
    ctx.lineTo(170, 112);
    ctx.lineTo(152, 94);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#4a6478';
    ctx.fillRect(0, 170, size, 86);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    for (let i = 0; i < 18; i++) {
      ctx.fillRect(20 + rand() * 180, 180 + rand() * 60, 26 + rand() * 30, 2);
    }
  } else {
    // Still life / flowers
    ctx.fillStyle = '#5c4432';
    ctx.fillRect(0, 0, size, size);
    const glow = ctx.createRadialGradient(128, 120, 20, 128, 128, 170);
    glow.addColorStop(0, 'rgba(255,214,160,0.35)');
    glow.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#2f4a4c';
    ctx.beginPath();
    ctx.moveTo(96, 220);
    ctx.quadraticCurveTo(88, 160, 108, 128);
    ctx.lineTo(148, 128);
    ctx.quadraticCurveTo(168, 160, 160, 220);
    ctx.closePath();
    ctx.fill();
    const blooms = ['#d94f4f', '#f0b24a', '#e8d5b5', '#c95a8a', '#e07b4a'];
    for (let i = 0; i < 12; i++) {
      const a = rand() * Math.PI * 2;
      const r = 12 + rand() * 42;
      ctx.fillStyle = blooms[i % blooms.length];
      ctx.beginPath();
      ctx.arc(128 + Math.cos(a) * r, 104 + Math.sin(a) * r * 0.7, 9 + rand() * 8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Subtle canvas weave + vignette
  for (let i = 0; i < 1400; i++) {
    ctx.globalAlpha = 0.03;
    ctx.fillStyle = rand() < 0.5 ? '#000' : '#fff';
    ctx.fillRect(rand() * size, rand() * size, 2, 1);
  }
  ctx.globalAlpha = 1;
  const vig = ctx.createRadialGradient(128, 128, 80, 128, 128, 190);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, size, size);

  return canvasToTexture(canvas, { anisotropy: 4 });
}

export function createFlameTexture() {
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);

  // Outer glow/flame body
  const outer = ctx.createRadialGradient(64, 88, 4, 64, 78, 58);
  outer.addColorStop(0, 'rgba(255,246,196,1)');
  outer.addColorStop(0.25, 'rgba(255,201,88,0.95)');
  outer.addColorStop(0.55, 'rgba(255,120,30,0.72)');
  outer.addColorStop(0.82, 'rgba(220,50,10,0.25)');
  outer.addColorStop(1, 'rgba(180,20,0,0)');
  ctx.fillStyle = outer;
  ctx.beginPath();
  ctx.moveTo(64, 6);
  ctx.bezierCurveTo(96, 44, 112, 78, 96, 104);
  ctx.bezierCurveTo(86, 120, 42, 120, 32, 104);
  ctx.bezierCurveTo(16, 78, 36, 46, 64, 6);
  ctx.closePath();
  ctx.fill();

  // Hot core
  const core = ctx.createRadialGradient(64, 96, 2, 64, 92, 30);
  core.addColorStop(0, 'rgba(255,255,235,1)');
  core.addColorStop(0.5, 'rgba(255,230,140,0.85)');
  core.addColorStop(1, 'rgba(255,170,60,0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.ellipse(64, 94, 22, 28, 0, 0, Math.PI * 2);
  ctx.fill();

  return canvasToTexture(canvas, { anisotropy: 2, srgb: true });
}

export function createCardDeckTexture(kind) {
  const w = 256;
  const h = 384;
  const { canvas, ctx } = makeCanvas(w, h);
  const isChance = kind === 'chance';
  const accent = isChance ? '#e0762b' : '#2f6fb5';
  const dark = isChance ? '#a94d12' : '#1e4d85';

  // Card stock
  ctx.fillStyle = '#f8f2e4';
  ctx.fillRect(0, 0, w, h);
  roundedRectPath(ctx, 8, 8, w - 16, h - 16, 14);
  ctx.fillStyle = '#fbf7ec';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = dark;
  ctx.stroke();
  roundedRectPath(ctx, 20, 20, w - 40, h - 40, 10);
  ctx.lineWidth = 2;
  ctx.strokeStyle = accent;
  ctx.stroke();

  // Header band
  roundedRectPath(ctx, 26, 26, w - 52, 70, 8);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.fillStyle = '#fffaf0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${isChance ? 34 : 21}px Georgia, 'Times New Roman', serif`;
  ctx.fillText(isChance ? 'CHANCE' : 'COMMUNITY', w / 2, 50);
  if (!isChance) ctx.fillText('CHEST', w / 2, 76);

  // Center artwork
  if (isChance) {
    ctx.fillStyle = accent;
    ctx.font = `bold 168px Georgia, 'Times New Roman', serif`;
    ctx.fillText('?', w / 2, 218);
  } else {
    // Simple treasure chest
    const cx = w / 2;
    const cy = 214;
    ctx.fillStyle = '#8a5a2b';
    roundedRectPath(ctx, cx - 62, cy - 20, 124, 70, 8);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - 62, cy - 20);
    ctx.quadraticCurveTo(cx, cy - 82, cx + 62, cy - 20);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#d8a94b';
    ctx.lineWidth = 6;
    ctx.strokeRect(cx - 62, cy - 20, 124, 70);
    ctx.beginPath();
    ctx.moveTo(cx - 62, cy - 20);
    ctx.quadraticCurveTo(cx, cy - 82, cx + 62, cy - 20);
    ctx.stroke();
    ctx.fillStyle = '#e8c15a';
    ctx.fillRect(cx - 12, cy - 6, 24, 26);
    ctx.fillStyle = '#4a2e12';
    ctx.beginPath();
    ctx.arc(cx, cy + 4, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Footer lines
  ctx.strokeStyle = 'rgba(60,40,24,0.35)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(56 + i * 10, 302 + i * 16);
    ctx.lineTo(w - 56 - i * 10, 302 + i * 16);
    ctx.stroke();
  }

  return canvasToTexture(canvas, { anisotropy: 8, mipmaps: false });
}

export function createCurtainTexture(base = '#7a2f33') {
  const w = 128;
  const h = 256;
  const { canvas, ctx } = makeCanvas(w, h);
  const rand = createSeededRandom(401);

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // Vertical folds: alternating light/dark gradients
  for (let x = 0; x < w; x += 16) {
    const fold = ctx.createLinearGradient(x, 0, x + 16, 0);
    fold.addColorStop(0, 'rgba(0,0,0,0.30)');
    fold.addColorStop(0.35, 'rgba(255,220,205,0.16)');
    fold.addColorStop(0.6, 'rgba(255,200,180,0.05)');
    fold.addColorStop(1, 'rgba(0,0,0,0.32)');
    ctx.fillStyle = fold;
    ctx.fillRect(x, 0, 16, h);
  }
  // Weave noise
  speckle(ctx, w, h, rand, 700, ['#000000', '#ffd9c8'], [0.02, 0.06], [0.5, 1.4]);

  return canvasToTexture(canvas, { anisotropy: 4 });
}

export function createFabricTexture(base = '#3f5f4b') {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const rand = createSeededRandom(307);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  // Woven cross-hatch
  for (let i = 0; i < size; i += 4) {
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = i % 8 === 0 ? '#ffffff' : '#000000';
    ctx.fillRect(0, i, size, 1.5);
    ctx.fillRect(i, 0, 1.5, size);
  }
  ctx.globalAlpha = 1;
  speckle(ctx, size, size, rand, 800, ['#000000', '#ffffff'], [0.02, 0.06], [0.5, 1.2]);
  return canvasToTexture(canvas, { repeat: [2, 2], anisotropy: 4 });
}

// Simple cream paper texture for card stacks / labels
export function createPaperTexture() {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const rand = createSeededRandom(509);
  ctx.fillStyle = '#efe6d2';
  ctx.fillRect(0, 0, size, size);
  speckle(ctx, size, size, rand, 900, ['#b7a98a', '#fff9ec'], [0.03, 0.09], [0.5, 1.5]);
  return canvasToTexture(canvas, { anisotropy: 4, repeat: [2, 2] });
}
