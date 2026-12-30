// Renders property improvements and ownership signs directly on the board:
//  - 3D green houses / red hotels sitting on each street's colour band
//  - A billboarded pill sign showing the owning player (colour + token) and
//    the current number of houses (or HOTEL) for every owned property.

import * as THREE from 'three';
import { BOARD_SPACES, SPACE_TYPES } from '../core/Board.js';
import { getPlayerColor } from '../utils/Constants.js';
import eventBus from '../utils/EventBus.js';
import {
  BOARD_TOP_Y,
  getHouseAnchor,
  getSignAnchor
} from './boardLayout.js';

const SIGN_W = 256;
const SIGN_H = 128;
const SIGN_Y = BOARD_TOP_Y + 0.27;
const HOUSE_SPACING = 0.17;

const OWNED_TYPES = new Set([SPACE_TYPES.PROPERTY, SPACE_TYPES.RAILROAD, SPACE_TYPES.UTILITY]);
const SINGLE_EVENTS = [
  'property:bought',
  'house:built',
  'house:sold',
  'property:mortgaged',
  'property:unmortgaged'
];
const FULL_SYNC_EVENTS = ['trade:executed', 'player:bankrupt', 'game:started'];

function roundedRect(ctx, x, y, w, h, r) {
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

// Simple white house pictogram centred at (cx, cy), about 34 px wide/tall.
function drawHouseGlyph(ctx, cx, cy, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  // Roof
  ctx.beginPath();
  ctx.moveTo(0, -20);
  ctx.lineTo(20, 0);
  ctx.lineTo(-20, 0);
  ctx.closePath();
  ctx.fill();
  // Body
  ctx.fillRect(-14, 0, 28, 17);
  // Door cut-out
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(-4, 6, 8, 11);
  ctx.restore();
}

// Simple white hotel pictogram centred at (cx, cy), about 30 px wide/tall.
function drawHotelGlyph(ctx, cx, cy, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.fillRect(-15, -16, 30, 34);
  // Roof crown
  ctx.beginPath();
  ctx.moveTo(-18, -16);
  ctx.lineTo(0, -26);
  ctx.lineTo(18, -16);
  ctx.closePath();
  ctx.fill();
  // Windows
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 3; col++) {
      ctx.fillRect(-10 + col * 8, -10 + row * 10, 4.5, 5.5);
    }
  }
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(-4, 8, 8, 10);
  ctx.restore();
}

export class PropertyRenderer {
  constructor(scene, boardRenderer, getGameState) {
    this.scene = scene;
    this.boardRenderer = boardRenderer;
    this.getGameState = getGameState || (() => null);

    this.container = new THREE.Group();
    this.container.name = 'property-visuals';
    this.scene.add(this.container);

    this.buildings = new Map(); // position -> { group, count }
    this.signs = new Map();     // position -> Sprite
    this.signCache = new Map(); // texture key -> { material, scale }
    this.pops = [];
    this.unsubs = [];

    this.initSharedResources();
    this.setupListeners();
  }

  initSharedResources() {
    this.houseBodyGeo = new THREE.BoxGeometry(0.115, 0.085, 0.135);
    this.houseRoofGeo = new THREE.ConeGeometry(0.105, 0.075, 4);
    this.houseDoorGeo = new THREE.BoxGeometry(0.032, 0.048, 0.012);
    this.houseWindowGeo = new THREE.BoxGeometry(0.024, 0.024, 0.012);

    this.houseBodyMat = new THREE.MeshStandardMaterial({
      color: 0x2f9e44, roughness: 0.52, metalness: 0.02, envMapIntensity: 0.35
    });
    this.houseRoofMat = new THREE.MeshStandardMaterial({
      color: 0x1c7a33, roughness: 0.58, metalness: 0.02, envMapIntensity: 0.35
    });
    this.trimMat = new THREE.MeshStandardMaterial({
      color: 0xf2e8d2, roughness: 0.6, metalness: 0.0, envMapIntensity: 0.3
    });

    this.hotelBodyGeo = new THREE.BoxGeometry(0.26, 0.12, 0.16);
    this.hotelRoofGeo = new THREE.BoxGeometry(0.295, 0.03, 0.195);
    this.hotelTowerGeo = new THREE.BoxGeometry(0.08, 0.07, 0.08);
    this.hotelDoorGeo = new THREE.BoxGeometry(0.048, 0.07, 0.012);
    this.hotelWindowGeo = new THREE.BoxGeometry(0.022, 0.026, 0.012);

    this.hotelBodyMat = new THREE.MeshStandardMaterial({
      color: 0xc92a2a, roughness: 0.5, metalness: 0.02, envMapIntensity: 0.35
    });
    this.hotelRoofMat = new THREE.MeshStandardMaterial({
      color: 0x8f1d1d, roughness: 0.55, metalness: 0.02, envMapIntensity: 0.35
    });
  }

  setupListeners() {
    for (const evt of SINGLE_EVENTS) {
      this.unsubs.push(eventBus.on(evt, (data) => {
        const pos = this.resolvePosition(data);
        if (pos >= 0) {
          this.updateProperty(pos, { animate: evt === 'house:built' });
        } else {
          this.syncAll();
        }
      }));
    }
    for (const evt of FULL_SYNC_EVENTS) {
      this.unsubs.push(eventBus.on(evt, () => this.syncAll()));
    }
    this.unsubs.push(eventBus.on('scene:update', ({ delta }) => this.update(delta)));
  }

  resolvePosition(data) {
    if (!data) return -1;
    if (typeof data.position === 'number') return data.position;
    if (typeof data.space?.position === 'number') return data.space.position;
    if (data.space?.name) {
      return BOARD_SPACES.findIndex(s => s.name === data.space.name);
    }
    return -1;
  }

  getOwner(state, ownerId) {
    if (!state || !Array.isArray(state.players)) return null;
    return state.players.find(p => p.id === ownerId) || null;
  }

  // Rebuild every property from the current game state (used on load/trades/bankruptcy)
  syncAll() {
    for (let i = 0; i < BOARD_SPACES.length; i++) {
      if (OWNED_TYPES.has(BOARD_SPACES[i].type)) {
        this.updateProperty(i, { animate: false });
      }
    }
  }

  updateProperty(position, { animate = false } = {}) {
    const space = BOARD_SPACES[position];
    if (!space || !OWNED_TYPES.has(space.type)) return;

    const state = this.getGameState();
    const prop = state?.propertyManager?.properties?.get(position);
    const owner = prop && prop.owner !== null && prop.owner !== undefined
      ? this.getOwner(state, prop.owner)
      : null;

    if (!owner) {
      this.removeBuildings(position);
      this.removeSign(position);
      return;
    }

    const houses = space.type === SPACE_TYPES.PROPERTY ? (prop.houses || 0) : 0;
    this.renderBuildings(position, houses, animate, state);
    this.renderSign(position, owner, houses, !!prop.mortgaged);
  }

  // -------------------------------------------------------------------------
  // Houses & hotels
  // -------------------------------------------------------------------------

  createHouseMesh() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(this.houseBodyGeo, this.houseBodyMat);
    body.position.y = 0.0425;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const roof = new THREE.Mesh(this.houseRoofGeo, this.houseRoofMat);
    roof.position.y = 0.085 + 0.0375;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    g.add(roof);

    const door = new THREE.Mesh(this.houseDoorGeo, this.trimMat);
    door.position.set(0, 0.026, 0.068);
    g.add(door);

    const winL = new THREE.Mesh(this.houseWindowGeo, this.trimMat);
    winL.position.set(-0.034, 0.055, 0.068);
    g.add(winL);
    const winR = new THREE.Mesh(this.houseWindowGeo, this.trimMat);
    winR.position.set(0.034, 0.055, 0.068);
    g.add(winR);

    return g;
  }

  createHotelMesh() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(this.hotelBodyGeo, this.hotelBodyMat);
    body.position.y = 0.06;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const roof = new THREE.Mesh(this.hotelRoofGeo, this.hotelRoofMat);
    roof.position.y = 0.135;
    roof.castShadow = true;
    g.add(roof);

    const tower = new THREE.Mesh(this.hotelTowerGeo, this.hotelRoofMat);
    tower.position.y = 0.185;
    tower.castShadow = true;
    g.add(tower);

    const door = new THREE.Mesh(this.hotelDoorGeo, this.trimMat);
    door.position.set(0, 0.036, 0.082);
    g.add(door);

    for (const x of [-0.085, -0.045, 0.045, 0.085]) {
      const win = new THREE.Mesh(this.hotelWindowGeo, this.trimMat);
      win.position.set(x, 0.078, 0.082);
      g.add(win);
    }

    return g;
  }

  removeBuildings(position) {
    const entry = this.buildings.get(position);
    if (!entry) return;
    entry.children.forEach(obj => {
      this.pops = this.pops.filter(p => p.obj !== obj);
    });
    this.container.remove(entry.group);
    this.buildings.delete(position);
  }

  renderBuildings(position, houses, animate, state) {
    const existing = this.buildings.get(position);
    if (existing && existing.count === houses) return;
    this.removeBuildings(position);
    if (houses <= 0) return;

    const group = new THREE.Group();
    group.name = `buildings-${position}`;
    const children = [];
    const anchorInfo = getHouseAnchor(position, 0);

    if (houses === 5) {
      const hotel = this.createHotelMesh();
      hotel.position.set(anchorInfo.x, BOARD_TOP_Y, anchorInfo.z);
      hotel.rotation.y = anchorInfo.yaw;
      group.add(hotel);
      children.push(hotel);
    } else {
      const n = houses;
      for (let i = 0; i < n; i++) {
        const offset = (i - (n - 1) / 2) * HOUSE_SPACING;
        const anchor = getHouseAnchor(position, offset);
        const house = this.createHouseMesh();
        house.position.set(anchor.x, BOARD_TOP_Y, anchor.z);
        house.rotation.y = anchor.yaw;
        group.add(house);
        children.push(house);
      }
    }

    this.container.add(group);
    this.buildings.set(position, { group, children, count: houses });

    if (animate) {
      children.forEach((obj, i) => {
        obj.scale.setScalar(0.01);
        this.pops.push({ obj, t: -i * 0.07 });
      });
    }
    void state;
  }

  // -------------------------------------------------------------------------
  // Ownership signs
  // -------------------------------------------------------------------------

  createSignTexture(owner, houses, mortgaged) {
    const color = getPlayerColor(owner.id);
    const playerLabel = `P${(Number(owner.id) || 0) + 1}`;
    const key = `${owner.id}|${houses}|${mortgaged ? 1 : 0}`;
    const cached = this.signCache.get(key);
    if (cached) return cached;

    const canvas = document.createElement('canvas');
    canvas.width = SIGN_W;
    canvas.height = SIGN_H;
    const ctx = canvas.getContext('2d');

    const x = 6, y = 10, w = SIGN_W - 12, h = SIGN_H - 20, r = h / 2;

    // Pill background
    roundedRect(ctx, x, y, w, h, r);
    ctx.fillStyle = color.css;
    ctx.fill();

    // Subtle top highlight / bottom shade
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, 'rgba(255,255,255,0.26)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.20)');
    ctx.fillStyle = grad;
    ctx.fill();

    // White keyline + dark outer rim for contrast on the cream board
    roundedRect(ctx, x + 3.5, y + 3.5, w - 7, h - 7, r - 3.5);
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.stroke();
    roundedRect(ctx, x + 1, y + 1, w - 2, h - 2, r - 1);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(20,15,10,0.55)';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labelColor = color.text;

    if (houses <= 0) {
      // Unimproved property: owner label only, large and centred
      ctx.font = `900 64px 'Arial Black', Arial, sans-serif`;
      ctx.fillStyle = labelColor;
      ctx.fillText(playerLabel, SIGN_W / 2, SIGN_H / 2 + 3);
    } else {
      // Left: owner label
      ctx.font = `900 54px 'Arial Black', Arial, sans-serif`;
      ctx.fillStyle = labelColor;
      ctx.textAlign = 'center';
      ctx.fillText(playerLabel, 62, SIGN_H / 2 + 3);

      // Divider
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(112, 30);
      ctx.lineTo(112, SIGN_H - 30);
      ctx.stroke();

      if (houses === 5) {
        drawHotelGlyph(ctx, 138, SIGN_H / 2 + 2, labelColor);
        ctx.fillStyle = labelColor;
        ctx.font = `bold 27px 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillText('HOTEL', 160, SIGN_H / 2 + 3);
      } else {
        drawHouseGlyph(ctx, 138, SIGN_H / 2 + 2, labelColor);
        ctx.fillStyle = labelColor;
        ctx.font = `900 50px 'Arial Black', Arial, sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillText(`×${houses}`, 162, SIGN_H / 2 + 3);
      }
    }

    if (mortgaged) {
      // Small "M" mortgage badge at the top-right corner
      ctx.beginPath();
      ctx.arc(SIGN_W - 42, 28, 19, 0, Math.PI * 2);
      ctx.fillStyle = '#3a3a3a';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#f5f5f5';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold 24px Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('M', SIGN_W - 42, 30);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.needsUpdate = true;

    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      alphaTest: 0.05
    });

    const scale = houses <= 0
      ? new THREE.Vector2(0.42, 0.21)
      : (houses === 5 ? new THREE.Vector2(0.72, 0.36) : new THREE.Vector2(0.66, 0.33));

    const entry = { material, texture, scale };
    this.signCache.set(key, entry);
    return entry;
  }

  removeSign(position) {
    const sprite = this.signs.get(position);
    if (!sprite) return;
    this.container.remove(sprite);
    this.signs.delete(position);
  }

  renderSign(position, owner, houses, mortgaged) {
    const anchor = getSignAnchor(position);
    let sprite = this.signs.get(position);
    if (!sprite) {
      sprite = new THREE.Sprite();
      sprite.name = `owner-sign-${position}`;
      sprite.renderOrder = 5;
      this.container.add(sprite);
      this.signs.set(position, sprite);
    }

    const entry = this.createSignTexture(owner, houses, mortgaged);
    sprite.material = entry.material;
    sprite.scale.set(entry.scale.x, entry.scale.y, 1);
    sprite.position.set(anchor.x, SIGN_Y, anchor.z);
  }

  // -------------------------------------------------------------------------
  // Animation loop
  // -------------------------------------------------------------------------

  update(delta) {
    if (this.pops.length === 0) return;
    const remaining = [];
    for (const pop of this.pops) {
      pop.t += delta * 6.5;
      if (pop.t < 0) {
        remaining.push(pop);
        continue;
      }
      if (pop.t >= 1) {
        pop.obj.scale.setScalar(1);
        continue;
      }
      const t = pop.t;
      const c1 = 1.70158;
      const c3 = c1 + 1;
      const s = 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
      pop.obj.scale.setScalar(Math.max(0.01, s));
      remaining.push(pop);
    }
    this.pops = remaining;
  }

  dispose() {
    this.unsubs.forEach(fn => fn());
    this.unsubs = [];
    this.pops = [];

    this.container.traverse(obj => {
      if (obj.isSprite) obj.material = null;
    });

    // Shared geometries / materials
    const geos = [
      this.houseBodyGeo, this.houseRoofGeo, this.houseDoorGeo, this.houseWindowGeo,
      this.hotelBodyGeo, this.hotelRoofGeo, this.hotelTowerGeo, this.hotelDoorGeo, this.hotelWindowGeo
    ];
    geos.forEach(g => g && g.dispose());
    [this.houseBodyMat, this.houseRoofMat, this.trimMat, this.hotelBodyMat, this.hotelRoofMat]
      .forEach(m => m && m.dispose());

    // Sign materials & textures
    this.signCache.forEach(entry => {
      if (entry.material) entry.material.dispose();
      if (entry.texture) entry.texture.dispose();
    });
    this.signCache.clear();
    this.signs.clear();
    this.buildings.clear();

    this.scene.remove(this.container);
  }
}

export default PropertyRenderer;
