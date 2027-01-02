// Renders the entire printed Monopoly board surface to a single canvas texture.
// Text, colour bands and icons are drawn in each space's local frame so they
// line up exactly with the 3D layout in boardLayout.js.

import { BOARD_SPACES, SPACE_TYPES } from '../core/Board.js';
import { COLOR_GROUPS } from '../utils/Constants.js';
import {
  SPACE_LAYOUT,
  BOARD_SIZE,
  HALF_BOARD,
  INNER_HALF,
  COLOR_BAND_DEPTH
} from './boardLayout.js';
import { makeCanvas, canvasToTexture, createSeededRandom } from './ProceduralTextures.js';

const TEX_SIZE = 2048;
const SCALE = TEX_SIZE / BOARD_SIZE;

const INK = '#231f1c';
const SERIF = "Georgia, 'Times New Roman', serif";
const CONDENSED = "'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
const DISPLAY = "'Arial Black', 'Arial Bold', Impact, Arial, sans-serif";

const sx = (x) => (x + HALF_BOARD) * SCALE;
const sz = (z) => (z + HALF_BOARD) * SCALE;

function wrapLines(ctx, text, maxWidth) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !line) {
      line = test;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Pick the largest font size that wraps into maxLines lines and fits maxWidth.
function fitWrappedText(ctx, text, maxWidth, maxLines, startPx, minPx, family, weight) {
  let best = null;
  for (let size = startPx; size >= minPx; size--) {
    ctx.font = `${weight} ${size}px ${family}`;
    const lines = wrapLines(ctx, text, maxWidth);
    const fitsWidth = lines.every(l => ctx.measureText(l).width <= maxWidth);
    if (lines.length <= maxLines && fitsWidth) {
      best = { size, lines };
      break;
    }
  }
  if (!best) {
    ctx.font = `${weight} ${minPx}px ${family}`;
    best = { size: minPx, lines: wrapLines(ctx, text, maxWidth).slice(0, maxLines) };
  }
  return best;
}

function drawCenteredLines(ctx, lines, cx, centerY, size, lineFactor = 1.08) {
  const lineHeight = size * lineFactor;
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => {
    ctx.fillText(line, cx, startY + i * lineHeight);
  });
}

// ---------------------------------------------------------------------------
// Icons (drawn at local origin, around a ~100x70 box)
// ---------------------------------------------------------------------------

function drawLocomotive(ctx) {
  ctx.save();
  ctx.fillStyle = INK;
  // Boiler
  ctx.beginPath();
  ctx.roundRect(-46, -14, 62, 28, 8);
  ctx.fill();
  // Cab
  ctx.beginPath();
  ctx.roundRect(12, -34, 28, 50, 4);
  ctx.fill();
  // Cab window
  ctx.fillStyle = '#f8f2e3';
  ctx.fillRect(19, -26, 14, 14);
  // Chimney + dome
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.roundRect(-36, -32, 13, 20, 3);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-10, -16, 7, Math.PI, 0);
  ctx.fill();
  // Cowcatcher
  ctx.beginPath();
  ctx.moveTo(-46, 8);
  ctx.lineTo(-58, 18);
  ctx.lineTo(-42, 18);
  ctx.closePath();
  ctx.fill();
  // Wheels
  const wheel = (x, y, r) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = '#f8f2e3';
    ctx.fill();
  };
  wheel(-30, 20, 11);
  wheel(0, 20, 11);
  wheel(26, 18, 9);
  // Rails
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-52, 34);
  ctx.lineTo(40, 34);
  ctx.moveTo(-40, 38);
  ctx.lineTo(32, 38);
  ctx.stroke();
  ctx.restore();
}

function drawBulb(ctx) {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = 5;
  // Glass
  ctx.beginPath();
  ctx.arc(0, -10, 23, Math.PI * 0.72, Math.PI * 0.28, false);
  ctx.quadraticCurveTo(20, 16, 11, 22);
  ctx.lineTo(-11, 22);
  ctx.quadraticCurveTo(-20, 16, -22, -4);
  ctx.stroke();
  // Base
  ctx.beginPath();
  ctx.roundRect(-11, 22, 22, 14, 2);
  ctx.fill();
  // Rays
  ctx.lineWidth = 3.5;
  for (const deg of [-150, -120, -90, -60, -30]) {
    const a = (deg * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 32, -10 + Math.sin(a) * 32);
    ctx.lineTo(Math.cos(a) * 42, -10 + Math.sin(a) * 42);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFaucet(ctx) {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  // Horizontal pipe
  ctx.beginPath();
  ctx.moveTo(-44, -12);
  ctx.lineTo(14, -12);
  ctx.stroke();
  // Spout
  ctx.beginPath();
  ctx.moveTo(14, -12);
  ctx.lineTo(14, 22);
  ctx.stroke();
  // Handle
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(-30, -12);
  ctx.lineTo(-30, -34);
  ctx.moveTo(-46, -34);
  ctx.lineTo(-14, -34);
  ctx.stroke();
  // Water drop
  ctx.beginPath();
  ctx.moveTo(14, 34);
  ctx.quadraticCurveTo(28, 54, 14, 58);
  ctx.quadraticCurveTo(0, 54, 14, 34);
  ctx.fill();
  // Pipe mount
  ctx.fillRect(-54, -24, 10, 26);
  ctx.restore();
}

function drawChest(ctx) {
  ctx.save();
  ctx.fillStyle = INK;
  ctx.strokeStyle = INK;
  // Body
  ctx.beginPath();
  ctx.roundRect(-46, -4, 92, 44, 6);
  ctx.fill();
  // Lid
  ctx.beginPath();
  ctx.moveTo(-46, -4);
  ctx.quadraticCurveTo(0, -52, 46, -4);
  ctx.closePath();
  ctx.fill();
  // Bands / lock (cut out in cream)
  ctx.fillStyle = '#f8f2e3';
  ctx.fillRect(-30, -26, 7, 66);
  ctx.fillRect(23, -26, 7, 66);
  ctx.fillRect(-46, 2, 92, 5);
  ctx.beginPath();
  ctx.roundRect(-11, 6, 22, 22, 4);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(0, 16, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawRing(ctx) {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.fillStyle = '#d9b24a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, -34);
  ctx.lineTo(30, -12);
  ctx.lineTo(20, 26);
  ctx.lineTo(-20, 26);
  ctx.lineTo(-30, -12);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Sparkle lines
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, -24);
  ctx.lineTo(0, 16);
  ctx.moveTo(-15, -8);
  ctx.lineTo(15, -8);
  ctx.stroke();
  ctx.restore();
}

function drawTaxCoins(ctx) {
  ctx.save();
  ctx.fillStyle = '#d9b24a';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.ellipse(0, 18 - i * 14, 36, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = INK;
  ctx.font = `bold 30px ${SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('$', 0, -14);
  ctx.restore();
}

function drawCar(ctx) {
  ctx.save();
  ctx.fillStyle = '#c8102e';
  // Body
  ctx.beginPath();
  ctx.roundRect(-52, 0, 104, 28, 14);
  ctx.fill();
  // Cabin
  ctx.beginPath();
  ctx.moveTo(-28, 2);
  ctx.quadraticCurveTo(-20, -26, 0, -26);
  ctx.quadraticCurveTo(22, -26, 32, 2);
  ctx.closePath();
  ctx.fill();
  // Windows
  ctx.fillStyle = '#f8f2e3';
  ctx.beginPath();
  ctx.moveTo(-18, -2);
  ctx.quadraticCurveTo(-14, -18, -2, -18);
  ctx.lineTo(-2, -2);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(4, -18);
  ctx.quadraticCurveTo(16, -18, 21, -2);
  ctx.lineTo(4, -2);
  ctx.closePath();
  ctx.fill();
  // Wheels
  for (const x of [-28, 28]) {
    ctx.fillStyle = '#231f1c';
    ctx.beginPath();
    ctx.arc(x, 29, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d6d0c4';
    ctx.beginPath();
    ctx.arc(x, 29, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBadge(ctx) {
  ctx.save();
  ctx.translate(0, 0);
  ctx.beginPath();
  const spikes = 5;
  const outer = 34;
  const inner = 15;
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (Math.PI / spikes) * i - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#d9a520';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#f8f2e3';
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = `bold 18px ${SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', 0, 0);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Space drawing
// ---------------------------------------------------------------------------

function drawSpace(ctx, index, goSalary) {
  const layout = SPACE_LAYOUT[index];
  const space = BOARD_SPACES[index];
  const cx = sx(layout.x);
  const cy = sz(layout.z);

  ctx.save();
  ctx.setTransform(layout.right.x, layout.right.z, layout.down.x, layout.down.z, cx, cy);

  const w = layout.width * SCALE;
  const d = layout.depth * SCALE;
  const left = -w / 2;
  const top = -d / 2;

  // Paper
  ctx.fillStyle = '#f8f2e3';
  ctx.fillRect(left, top, w, d);

  if (layout.isCorner) {
    drawCorner(ctx, space, w, d, goSalary);
  } else {
    drawEdgeSpace(ctx, space, w, d);
  }

  // Space border
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.4;
  ctx.strokeRect(left + 1.2, top + 1.2, w - 2.4, d - 2.4);
  ctx.restore();
}

function drawEdgeSpace(ctx, space, w, d) {
  const left = -w / 2;
  const top = -d / 2;
  const priceArea = 36;
  const nameTop = top + 12;
  const nameBottom = top + d - priceArea;
  const nameCenterY = (nameTop + nameBottom) / 2;
  const textMaxW = w - 22;

  const drawName = (text, topY, bottomY, startPx = 29, maxLines = 3) => {
    const fit = fitWrappedText(ctx, text.toUpperCase(), textMaxW, maxLines, startPx, 13, CONDENSED, 'bold');
    ctx.fillStyle = INK;
    drawCenteredLines(ctx, fit.lines, 0, (topY + bottomY) / 2, fit.size, 1.06);
  };

  const drawPrice = (value) => {
    ctx.fillStyle = INK;
    ctx.font = `bold 25px ${SERIF}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`$${value}`, w / 2 - 12, d / 2 - 12);
  };

  switch (space.type) {
    case SPACE_TYPES.PROPERTY: {
      const bandH = COLOR_BAND_DEPTH * SCALE;
      const group = COLOR_GROUPS[space.colorGroup];
      ctx.fillStyle = group ? group.cssColor : '#888888';
      ctx.fillRect(left, top, w, bandH);
      // Subtle sheen/shading on the colour band
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(left, top, w, bandH * 0.32);
      ctx.fillStyle = 'rgba(0,0,0,0.14)';
      ctx.fillRect(left, top + bandH * 0.74, w, bandH * 0.26);
      // Band divider
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(left, top + bandH);
      ctx.lineTo(left + w, top + bandH);
      ctx.stroke();

      drawName(space.name, top + bandH + 8, top + d - priceArea);
      drawPrice(space.price);
      break;
    }

    case SPACE_TYPES.RAILROAD: {
      ctx.save();
      ctx.translate(0, top + 52);
      ctx.scale(0.82, 0.82);
      drawLocomotive(ctx);
      ctx.restore();
      drawName(space.name, top + 96, top + d - priceArea, 26, 3);
      drawPrice(space.price);
      break;
    }

    case SPACE_TYPES.UTILITY: {
      ctx.save();
      ctx.translate(0, top + 50);
      if (space.name.toLowerCase().includes('electric')) drawBulb(ctx);
      else drawFaucet(ctx);
      ctx.restore();
      drawName(space.name, top + 98, top + d - priceArea, 26, 3);
      drawPrice(space.price);
      break;
    }

    case SPACE_TYPES.TAX: {
      ctx.save();
      ctx.translate(0, top + 52);
      ctx.scale(0.86, 0.86);
      if (space.name.toLowerCase().includes('luxury')) drawRing(ctx);
      else drawTaxCoins(ctx);
      ctx.restore();
      const label = space.name.toUpperCase();
      const fit = fitWrappedText(ctx, label, textMaxW, 2, 27, 15, CONDENSED, 'bold');
      ctx.fillStyle = INK;
      drawCenteredLines(ctx, fit.lines, 0, top + 122, fit.size, 1.06);
      ctx.font = `bold 21px ${SERIF}`;
      ctx.fillStyle = INK;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const amount = space.amount ?? (label.includes('LUXURY') ? 100 : 200);
      ctx.fillText(`PAY $${amount}`, 0, top + d - 30);
      break;
    }

    case SPACE_TYPES.CHANCE: {
      // Big orange question mark
      ctx.fillStyle = '#e0762b';
      ctx.font = `bold 124px ${SERIF}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', 0, top + 96);
      const fit = fitWrappedText(ctx, 'CHANCE', textMaxW, 1, 27, 18, CONDENSED, 'bold');
      ctx.fillStyle = '#b5561a';
      drawCenteredLines(ctx, fit.lines, 0, top + d - 34, fit.size + 2, 1.05);
      break;
    }

    case SPACE_TYPES.COMMUNITY_CHEST: {
      ctx.save();
      ctx.translate(0, top + 82);
      ctx.scale(1.0, 1.0);
      ctx.fillStyle = '#2f6fb5';
      ctx.strokeStyle = '#2f6fb5';
      // Chest in blue
      ctx.beginPath();
      ctx.roundRect(-40, 0, 80, 40, 6);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-40, 0);
      ctx.quadraticCurveTo(0, -46, 40, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f8f2e3';
      ctx.fillRect(-26, -22, 6, 62);
      ctx.fillRect(20, -22, 6, 62);
      ctx.fillRect(-40, 4, 80, 5);
      ctx.beginPath();
      ctx.roundRect(-10, 8, 20, 20, 4);
      ctx.fill();
      ctx.fillStyle = '#2f6fb5';
      ctx.beginPath();
      ctx.arc(0, 17, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      const fit = fitWrappedText(ctx, 'COMMUNITY CHEST', textMaxW, 2, 25, 14, CONDENSED, 'bold');
      ctx.fillStyle = '#24568a';
      drawCenteredLines(ctx, fit.lines, 0, top + d - 52, fit.size, 1.06);
      break;
    }

    default:
      break;
  }
}

function drawCorner(ctx, space, w, d, goSalary) {
  const left = -w / 2;
  const top = -d / 2;

  if (space.type === SPACE_TYPES.GO) {
    // Red arrow pointing toward the next space (-x in the bottom frame)
    ctx.fillStyle = '#c8102e';
    ctx.beginPath();
    ctx.moveTo(-92, top + 36);
    ctx.lineTo(-56, top + 16);
    ctx.lineTo(-56, top + 28);
    ctx.lineTo(52, top + 28);
    ctx.lineTo(52, top + 44);
    ctx.lineTo(-56, top + 44);
    ctx.lineTo(-56, top + 56);
    ctx.closePath();
    ctx.fill();

    // GO wordmark
    ctx.font = `900 86px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#fff8e8';
    ctx.lineWidth = 12;
    ctx.strokeText('GO', 0, top + 128);
    ctx.fillStyle = '#c8102e';
    ctx.fillText('GO', 0, top + 128);

    const caption = [`COLLECT $${goSalary}`, 'SALARY AS YOU', 'PASS GO'];
    ctx.fillStyle = INK;
    ctx.font = `bold 19px ${CONDENSED}`;
    caption.forEach((line, i) => {
      ctx.fillText(line, 0, top + 178 + i * 21);
    });
    return;
  }

  if (space.type === SPACE_TYPES.JAIL) {
    // Orange in-jail square with bars (inner/upper part)
    const boxX = left + 20;
    const boxY = top + 18;
    const boxW = w - 40;
    const boxH = 128;
    ctx.fillStyle = '#f0a64a';
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 8);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = INK;
    ctx.font = `bold 23px ${CONDENSED}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('IN JAIL', 0, boxY + 24);

    // Bars
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    for (let i = -2; i <= 2; i++) {
      const bx = i * 27;
      ctx.beginPath();
      ctx.moveTo(bx, boxY + 46);
      ctx.lineTo(bx, boxY + boxH - 12);
      ctx.stroke();
    }

    // Just visiting strip (outer/lower part)
    ctx.fillStyle = INK;
    ctx.font = `bold 25px ${CONDENSED}`;
    ctx.fillText('JUST VISITING', 0, top + 196);
    return;
  }

  if (space.type === SPACE_TYPES.FREE_PARKING) {
    ctx.save();
    ctx.translate(0, top + 66);
    drawCar(ctx);
    ctx.restore();

    ctx.fillStyle = INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold 38px ${SERIF}`;
    ctx.fillText('FREE', 0, top + 148);
    ctx.font = `bold 33px ${SERIF}`;
    ctx.fillText('PARKING', 0, top + 188);
    return;
  }

  if (space.type === SPACE_TYPES.GO_TO_JAIL) {
    ctx.save();
    ctx.translate(0, top + 50);
    drawBadge(ctx);
    ctx.restore();

    ctx.fillStyle = INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold 31px ${CONDENSED}`;
    ctx.fillText('GO TO', 0, top + 114);
    ctx.font = `900 48px ${SERIF}`;
    ctx.fillText('JAIL', 0, top + 160);
    ctx.font = `bold 15px ${CONDENSED}`;
    ctx.fillText('DO NOT PASS GO', 0, top + 200);
  }
}

// ---------------------------------------------------------------------------
// Center arena
// ---------------------------------------------------------------------------

function drawCenter(ctx) {
  const x0 = sx(-INNER_HALF);
  const x1 = sx(INNER_HALF);
  const y0 = sz(-INNER_HALF);
  const y1 = sz(INNER_HALF);

  // Inner arena has a slightly lighter paper tone
  const arenaGrad = ctx.createRadialGradient(TEX_SIZE / 2, TEX_SIZE / 2 - 40, 120, TEX_SIZE / 2, TEX_SIZE / 2, 820);
  arenaGrad.addColorStop(0, 'rgba(255,251,240,0.65)');
  arenaGrad.addColorStop(0.7, 'rgba(255,248,235,0.25)');
  arenaGrad.addColorStop(1, 'rgba(190,170,130,0.10)');
  ctx.fillStyle = arenaGrad;
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);

  // Double decorative border
  ctx.strokeStyle = 'rgba(35,31,28,0.75)';
  ctx.lineWidth = 3;
  ctx.strokeRect(x0 + 9, y0 + 9, x1 - x0 - 18, y1 - y0 - 18);
  ctx.strokeStyle = 'rgba(176,138,62,0.8)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x0 + 20, y0 + 20, x1 - x0 - 40, y1 - y0 - 40);

  // Corner diamonds on the border
  const diamond = (cx, cy, s, color) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = color;
    ctx.fillRect(-s, -s, s * 2, s * 2);
    ctx.restore();
  };
  for (const [px, py] of [[x0 + 20, y0 + 20], [x1 - 20, y0 + 20], [x0 + 20, y1 - 20], [x1 - 20, y1 - 20]]) {
    diamond(px, py, 6, '#b08a3e');
  }

  // --- MONOPOLY wordmark ---
  const word = 'MONOPOLY';
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  const fontSize = 152;
  ctx.font = `italic 900 ${fontSize}px ${DISPLAY}`;

  // Measure per character with tracking
  const tracking = 6;
  const widths = [...word].map(ch => ctx.measureText(ch).width);
  const rawWidth = widths.reduce((a, b) => a + b, 0) + tracking * (word.length - 1);
  const targetWidth = 800;
  const fitScale = Math.min(1, targetWidth / rawWidth);
  const wordY = sz(-0.32);

  ctx.translate(TEX_SIZE / 2, wordY);
  ctx.scale(fitScale, 1);
  // Shadow + cream keyline + crimson fill
  let cursor = -rawWidth / 2;
  ctx.lineJoin = 'round';
  for (let pass = 0; pass < 3; pass++) {
    let x = cursor;
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      if (pass === 0) {
        ctx.fillStyle = 'rgba(40,12,12,0.30)';
        ctx.fillText(ch, x + 5, 6);
      } else if (pass === 1) {
        ctx.strokeStyle = '#fff8e8';
        ctx.lineWidth = 14;
        ctx.strokeText(ch, x, 0);
      } else {
        ctx.fillStyle = '#c8102e';
        ctx.fillText(ch, x, 0);
      }
      x += widths[i] + tracking;
    }
  }
  ctx.restore();

  // Subtitle + rules
  const subY = wordY + 112;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = `bold 30px ${CONDENSED}`;
  const sub = 'PROPERTY TRADING GAME';
  const subTracking = 9;
  const subWidths = [...sub].map(ch => ctx.measureText(ch).width);
  const subTotal = subWidths.reduce((a, b) => a + b, 0) + subTracking * (sub.length - 1);
  ctx.fillStyle = '#3a2f28';
  let cx = TEX_SIZE / 2 - subTotal / 2;
  for (let i = 0; i < sub.length; i++) {
    ctx.fillText(sub[i], cx + subWidths[i] / 2, subY);
    cx += subWidths[i] + subTracking;
  }
  // Rules either side of subtitle
  const ruleY = subY;
  ctx.strokeStyle = 'rgba(58,47,40,0.7)';
  ctx.lineWidth = 2;
  const halfSub = subTotal / 2 + 34;
  ctx.beginPath();
  ctx.moveTo(TEX_SIZE / 2 - halfSub - 210, ruleY);
  ctx.lineTo(TEX_SIZE / 2 - halfSub, ruleY);
  ctx.moveTo(TEX_SIZE / 2 + halfSub, ruleY);
  ctx.lineTo(TEX_SIZE / 2 + halfSub + 210, ruleY);
  ctx.stroke();
  diamond(TEX_SIZE / 2 - halfSub - 222, ruleY, 6, '#c8102e');
  diamond(TEX_SIZE / 2 + halfSub + 222, ruleY, 6, '#c8102e');
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export function createBoardTexture({ goSalary = 200 } = {}) {
  const { canvas, ctx } = makeCanvas(TEX_SIZE, TEX_SIZE);
  const rand = createSeededRandom(97);

  // --- Linen paper base ---
  ctx.fillStyle = '#efe5cf';
  ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Subtle mottled tonal variation
  for (let i = 0; i < 26; i++) {
    const x = rand() * TEX_SIZE;
    const y = rand() * TEX_SIZE;
    const r = 180 + rand() * 420;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const warm = rand() < 0.5;
    g.addColorStop(0, warm ? 'rgba(255,246,224,0.16)' : 'rgba(150,125,85,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Paper fibres
  ctx.lineWidth = 1;
  for (let i = 0; i < 2600; i++) {
    const x = rand() * TEX_SIZE;
    const y = rand() * TEX_SIZE;
    const len = 6 + rand() * 22;
    const a = rand() * Math.PI * 2;
    ctx.strokeStyle = rand() < 0.5 ? 'rgba(110,90,60,0.10)' : 'rgba(255,250,240,0.18)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }

  // Specks
  for (let i = 0; i < 5000; i++) {
    ctx.globalAlpha = 0.03 + rand() * 0.06;
    ctx.fillStyle = rand() < 0.5 ? '#6b583e' : '#fffaf0';
    const r = 0.6 + rand() * 1.6;
    ctx.beginPath();
    ctx.arc(rand() * TEX_SIZE, rand() * TEX_SIZE, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Center arena first, spaces afterwards (spaces define the crisp outer ring)
  drawCenter(ctx);

  for (let i = 0; i < 40; i++) {
    drawSpace(ctx, i, goSalary);
  }

  // Gentle edge vignette / wear
  const edge = ctx.createRadialGradient(
    TEX_SIZE / 2, TEX_SIZE / 2, TEX_SIZE * 0.42,
    TEX_SIZE / 2, TEX_SIZE / 2, TEX_SIZE * 0.74
  );
  edge.addColorStop(0, 'rgba(0,0,0,0)');
  edge.addColorStop(1, 'rgba(60,40,20,0.16)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  return canvasToTexture(canvas, { anisotropy: 8 });
}
