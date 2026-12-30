// Cozy wood-paneled study: plank floor, wallpaper + wainscot walls, patterned
// rug, upgraded table, fireplace with animated flames, night window, bookshelf,
// armchair + lamp, plants, paintings and tabletop props.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import eventBus from '../utils/EventBus.js';
import { getQuality } from './GraphicsQuality.js';
import {
  createSeededRandom,
  cloneTexture,
  createFloorTexture,
  createWallpaperTexture,
  createWainscotTexture,
  createBrickTexture,
  createRugTexture,
  createNightSkyTexture,
  createPaintingTexture,
  createFlameTexture,
  createCurtainTexture,
  createFabricTexture,
  createTableTopTexture,
  createWoodTexture
} from './ProceduralTextures.js';

const HALF = 15;          // room half size
const FLOOR_Y = -2;
const WALL_TOP_Y = 7.4;
const CHAIR_RAIL_Y = 0.1;
const TABLE_SIZE = 12;

export class Room {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'room';

    this.textures = [];
    this.flames = [];
    this.decorExtras = []; // hidden in the Performance preset
    this.unsubs = [];
    this.time = 0;
    this.quality = getQuality();
    this.fireLight = null;
    this.fireBaseIntensity = 12;
    this.lampLight = null;

    this.createRoom();
    this.scene.add(this.group);

    // Live animation + quality changes
    this.unsubs.push(eventBus.on('scene:update', ({ delta }) => this.update(delta)));
    this.unsubs.push(eventBus.on('graphics:qualityChanged', ({ quality }) => {
      this.applyQuality(quality);
    }));
    this.applyQuality(this.quality);
  }

  // -------------------------------------------------------------------------
  // helpers
  // -------------------------------------------------------------------------

  tex(t) {
    this.textures.push(t);
    return t;
  }

  mat(params) {
    return new THREE.MeshStandardMaterial(params);
  }

  box(w, h, d, material, x, y, z, opts = {}) {
    const {
      parent = this.group,
      castShadow = false,
      receiveShadow = true,
      name = ''
    } = opts;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    if (name) mesh.name = name;
    parent.add(mesh);
    return mesh;
  }

  addExtra(obj) {
    this.decorExtras.push(obj);
    return obj;
  }

  // -------------------------------------------------------------------------
  // room build
  // -------------------------------------------------------------------------

  createRoom() {
    this.createFloorAndRug();
    this.createWalls();
    this.createTable();
    this.createFireplace();
    this.createWindow();
    this.createBookshelf();
    this.createSeating();
    this.createPlants();
    this.createWallArt();
    this.createTabletopProps();
  }

  createFloorAndRug() {
    const floorMap = this.tex(createFloorTexture());
    const floorMat = this.mat({
      map: floorMap,
      roughness: 0.62,
      metalness: 0.02,
      envMapIntensity: 0.28
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    floor.name = 'floor';
    this.group.add(floor);

    const rugMap = this.tex(createRugTexture());
    const rugMat = this.mat({
      map: rugMap,
      roughness: 0.95,
      metalness: 0,
      envMapIntensity: 0.08
    });
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(16.8, 12.4), rugMat);
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, FLOOR_Y + 0.012, 0.3);
    rug.receiveShadow = true;
    rug.name = 'rug';
    this.group.add(rug);
  }

  createWalls() {
    const wallLen = 30;
    const upperH = WALL_TOP_Y - CHAIR_RAIL_Y;
    const lowerH = CHAIR_RAIL_Y - FLOOR_Y;

    // Wallpaper (tile ~2.2 units)
    const wallpaperBase = this.tex(createWallpaperTexture());
    const wallpaperMap = this.tex(cloneTexture(wallpaperBase, wallLen / 2.2, upperH / 2.2));
    const wallpaperMat = this.mat({
      map: wallpaperMap,
      roughness: 0.92,
      metalness: 0,
      envMapIntensity: 0.12
    });

    // Panelled wainscot (one tile per ~1.8 units)
    const wainscotBase = this.tex(createWainscotTexture());
    const wainscotMap = this.tex(cloneTexture(wainscotBase, wallLen / 1.8, 1));
    const wainscotMat = this.mat({
      map: wainscotMap,
      roughness: 0.68,
      metalness: 0.03,
      envMapIntensity: 0.28
    });

    const trimWood = this.tex(createWoodTexture({
      size: 256, base: '#4a2f1a', dark: '#26160a', light: '#6f4a2a', seed: 13, knots: 0, streaks: 70
    }));
    const trimMat = this.mat({
      map: trimWood, roughness: 0.55, metalness: 0.04, envMapIntensity: 0.35
    });
    const baseboardMat = this.mat({
      color: 0x33200f, roughness: 0.6, metalness: 0.03, envMapIntensity: 0.25
    });

    const wallDefs = [
      { name: 'back', pos: [0, 0, -HALF], rotY: 0 },
      { name: 'front', pos: [0, 0, HALF], rotY: Math.PI },
      { name: 'left', pos: [-HALF, 0, 0], rotY: Math.PI / 2 },
      { name: 'right', pos: [HALF, 0, 0], rotY: -Math.PI / 2 }
    ];

    for (const def of wallDefs) {
      const wall = new THREE.Group();
      wall.name = `wall-${def.name}`;
      wall.position.set(...def.pos);
      wall.rotation.y = def.rotY;

      // Upper wallpaper
      const upper = new THREE.Mesh(new THREE.PlaneGeometry(wallLen, upperH), wallpaperMat);
      upper.position.set(0, CHAIR_RAIL_Y + upperH / 2, 0);
      upper.receiveShadow = true;
      wall.add(upper);

      // Lower wainscot
      const lower = new THREE.Mesh(new THREE.PlaneGeometry(wallLen, lowerH), wainscotMat);
      lower.position.set(0, FLOOR_Y + lowerH / 2, 0.015);
      lower.receiveShadow = true;
      wall.add(lower);

      // Chair rail
      this.box(wallLen, 0.16, 0.14, trimMat, 0, CHAIR_RAIL_Y, 0.07, { parent: wall });
      // Baseboard
      this.box(wallLen, 0.24, 0.13, baseboardMat, 0, FLOOR_Y + 0.12, 0.065, { parent: wall });
      // Crown cap at the open top of the walls
      this.box(wallLen, 0.16, 0.16, trimMat, 0, WALL_TOP_Y - 0.08, 0.08, { parent: wall });

      this.group.add(wall);
    }

    // Simple paneled door on the front wall (visible when orbiting)
    const doorGroup = new THREE.Group();
    doorGroup.name = 'front-door';
    doorGroup.position.set(-6.5, FLOOR_Y, HALF - 0.07);
    const doorMat = this.mat({ color: 0x4a2f1a, roughness: 0.55, metalness: 0.03, envMapIntensity: 0.3 });
    this.box(1.7, 3.15, 0.12, doorMat, 0, 1.6, 0, { parent: doorGroup, castShadow: true });
    // Local +z of the rotated door group faces into the room
    const doorInset = this.mat({ color: 0x3a2413, roughness: 0.65, envMapIntensity: 0.2 });
    this.box(1.25, 1.1, 0.04, doorInset, 0, 2.35, 0.07, { parent: doorGroup });
    this.box(1.25, 1.1, 0.04, doorInset, 0, 0.95, 0.07, { parent: doorGroup });
    const frameMat = this.mat({ color: 0x2e1c0e, roughness: 0.55, envMapIntensity: 0.25 });
    this.box(0.16, 3.4, 0.2, frameMat, -0.93, 1.67, 0.03, { parent: doorGroup });
    this.box(0.16, 3.4, 0.2, frameMat, 0.93, 1.67, 0.03, { parent: doorGroup });
    this.box(2.02, 0.18, 0.2, frameMat, 0, 3.32, 0.03, { parent: doorGroup });
    const knobMat = this.mat({ color: 0xc9a24b, roughness: 0.3, metalness: 0.85, envMapIntensity: 0.9 });
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), knobMat);
    knob.position.set(0.62, 1.55, 0.1);
    doorGroup.add(knob);
    // Return door group to face into the room (front wall local +z is world -z)
    doorGroup.rotation.y = Math.PI;
    doorGroup.position.set(6.5, FLOOR_Y, HALF - 0.07);
    this.group.add(doorGroup);
  }

  createTable() {
    const tableGroup = new THREE.Group();
    tableGroup.name = 'table';

    const topMap = this.tex(createTableTopTexture());
    const topMat = this.mat({
      map: topMap,
      roughness: 0.48,
      metalness: 0.04,
      envMapIntensity: 0.45
    });
    const topGeo = new RoundedBoxGeometry(TABLE_SIZE, 0.32, TABLE_SIZE, 3, 0.09);
    const top = new THREE.Mesh(topGeo, topMat);
    top.position.y = -0.16; // top surface at y = 0
    top.castShadow = true;
    top.receiveShadow = true;
    tableGroup.add(top);

    const legMap = this.tex(createWoodTexture({
      size: 256, base: '#4c301b', dark: '#28170b', light: '#6e4a2c', seed: 53, knots: 1, streaks: 60
    }));
    const legMat = this.mat({
      map: legMap, roughness: 0.55, metalness: 0.04, envMapIntensity: 0.35
    });
    const apronMat = this.mat({
      color: 0x3a2413, roughness: 0.6, metalness: 0.03, envMapIntensity: 0.25
    });

    // Apron
    const apronY = -0.45;
    this.box(11.2, 0.24, 0.26, apronMat, 0, apronY, 5.15, { parent: tableGroup, castShadow: true });
    this.box(11.2, 0.24, 0.26, apronMat, 0, apronY, -5.15, { parent: tableGroup, castShadow: true });
    this.box(0.26, 0.24, 11.2, apronMat, 5.15, apronY, 0, { parent: tableGroup, castShadow: true });
    this.box(0.26, 0.24, 11.2, apronMat, -5.15, apronY, 0, { parent: tableGroup, castShadow: true });

    // Turned legs (LatheGeometry from floor to apron)
    const profile = [
      [0.27, 0.0], [0.29, 0.05], [0.22, 0.17], [0.17, 0.36], [0.21, 0.68],
      [0.165, 1.02], [0.215, 1.26], [0.275, 1.4], [0.255, 1.48], [0.2, 1.56],
      [0.01, 1.56]
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const legGeo = new THREE.LatheGeometry(profile, 12);
    for (const [lx, lz] of [[5.15, 5.15], [-5.15, 5.15], [5.15, -5.15], [-5.15, -5.15]]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(lx, FLOOR_Y, lz);
      leg.castShadow = true;
      leg.receiveShadow = true;
      tableGroup.add(leg);
    }

    // Stretchers (H-frame)
    const stretchY = -1.7;
    this.box(10.3, 0.12, 0.12, apronMat, 0, stretchY, 5.15, { parent: tableGroup, castShadow: true });
    this.box(10.3, 0.12, 0.12, apronMat, 0, stretchY, -5.15, { parent: tableGroup, castShadow: true });
    this.box(0.12, 0.12, 10.3, apronMat, 5.15, stretchY, 0, { parent: tableGroup, castShadow: true });
    this.box(0.12, 0.12, 10.3, apronMat, -5.15, stretchY, 0, { parent: tableGroup, castShadow: true });

    this.group.add(tableGroup);
  }

  createFireplace() {
    const fireplace = new THREE.Group();
    fireplace.name = 'fireplace';
    const cx = -8.2;

    // Brick chimney breast against the back wall (front face at z = -14.25)
    const brickBase = this.tex(createBrickTexture());
    const brickMap = this.tex(cloneTexture(brickBase, 1.5, 3.2));
    const brickMat = this.mat({
      map: brickMap, roughness: 0.9, metalness: 0, envMapIntensity: 0.12
    });
    const breastGeo = new THREE.BoxGeometry(3.3, 6.4, 0.75);
    const breast = new THREE.Mesh(breastGeo, brickMat);
    breast.position.set(cx, FLOOR_Y + 3.2, -HALF + 0.375);
    breast.castShadow = true;
    breast.receiveShadow = true;
    fireplace.add(breast);

    // Firebox opening (dark)
    const fireboxMat = this.mat({ color: 0x120d0a, roughness: 1, metalness: 0, envMapIntensity: 0.02 });
    this.box(1.8, 1.6, 0.05, fireboxMat, cx, -1.2, -14.235, { parent: fireplace });
    // Hearth stone
    const hearthMat = this.mat({ color: 0x6f6a63, roughness: 0.85, metalness: 0.02, envMapIntensity: 0.2 });
    this.box(2.9, 0.1, 1.25, hearthMat, cx, FLOOR_Y + 0.05, -13.92, { parent: fireplace, castShadow: true });

    // Mantel shelf
    const mantelMap = this.tex(createWoodTexture({
      size: 256, base: '#4b2e19', dark: '#28170b', light: '#71492a', seed: 67, knots: 1, streaks: 80
    }));
    const mantelMat = this.mat({
      map: mantelMap, roughness: 0.5, metalness: 0.05, envMapIntensity: 0.4
    });
    const mantelGeo = new RoundedBoxGeometry(3.85, 0.22, 1.02, 2, 0.04);
    const mantel = new THREE.Mesh(mantelGeo, mantelMat);
    mantel.position.set(cx, 0.68, -14.56);
    mantel.castShadow = true;
    mantel.receiveShadow = true;
    fireplace.add(mantel);
    // Mantel corbels
    this.box(0.24, 0.34, 0.5, mantelMat, cx - 1.55, 0.46, -14.6, { parent: fireplace, castShadow: true });
    this.box(0.24, 0.34, 0.5, mantelMat, cx + 1.55, 0.46, -14.6, { parent: fireplace, castShadow: true });

    // Logs
    const logMat = this.mat({ color: 0x3a2314, roughness: 0.9, metalness: 0, envMapIntensity: 0.1 });
    const logGeo = new THREE.CylinderGeometry(0.095, 0.095, 1.15, 9);
    const log1 = new THREE.Mesh(logGeo, logMat);
    log1.rotation.z = Math.PI / 2;
    log1.position.set(cx, -1.78, -14.08);
    fireplace.add(log1);
    const log2 = new THREE.Mesh(logGeo, logMat);
    log2.rotation.z = Math.PI / 2;
    log2.rotation.y = 0.35;
    log2.position.set(cx + 0.05, -1.66, -14.0);
    fireplace.add(log2);
    const emberMat = this.mat({
      color: 0xff6a1a, emissive: 0xff5210, emissiveIntensity: 1.6, roughness: 0.8
    });
    const embers = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.07, 0.34), emberMat);
    embers.position.set(cx, -1.87, -14.08);
    fireplace.add(embers);

    // Animated flame sprites
    const flameTex = this.tex(createFlameTexture());
    const flameDefs = [
      { dx: -0.3, y: -1.72, z: -14.0, sx: 0.52, sy: 0.82, phase: 0.0 },
      { dx: 0.02, y: -1.64, z: -13.97, sx: 0.72, sy: 1.12, phase: 1.7 },
      { dx: 0.31, y: -1.73, z: -14.0, sx: 0.48, sy: 0.76, phase: 3.1 }
    ];
    for (const def of flameDefs) {
      const material = new THREE.SpriteMaterial({
        map: flameTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.92
      });
      const sprite = new THREE.Sprite(material);
      const baseX = cx + def.dx;
      sprite.position.set(baseX, def.y, def.z);
      sprite.scale.set(def.sx, def.sy, 1);
      fireplace.add(sprite);
      this.flames.push({
        sprite,
        material,
        baseX,
        baseY: def.y,
        baseZ: def.z,
        baseSX: def.sx,
        baseSY: def.sy,
        phase: def.phase
      });
    }

    // Warm flickering fire light
    this.fireLight = new THREE.PointLight(0xff7a2e, this.fireBaseIntensity, 18, 2);
    this.fireLight.position.set(cx, -0.7, -13.1);
    fireplace.add(this.fireLight);

    // Mantel clock
    const clockMat = this.mat({ color: 0x3a2414, roughness: 0.5, metalness: 0.1, envMapIntensity: 0.4 });
    this.box(0.56, 0.66, 0.26, clockMat, cx + 0.95, 1.13, -14.42, { parent: fireplace, castShadow: true });
    const faceMat = this.mat({ color: 0xf1e7d0, roughness: 0.6, envMapIntensity: 0.15 });
    const face = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 20), faceMat);
    face.rotation.x = Math.PI / 2;
    face.position.set(cx + 0.95, 1.15, -14.285);
    fireplace.add(face);
    const handMat = this.mat({ color: 0x1c1713, roughness: 0.6 });
    this.box(0.02, 0.14, 0.015, handMat, cx + 0.95, 1.19, -14.27, { parent: fireplace });
    this.box(0.1, 0.02, 0.015, handMat, cx + 0.99, 1.14, -14.27, { parent: fireplace });

    this.group.add(fireplace);
  }

  createWindow() {
    const win = new THREE.Group();
    win.name = 'window';
    const cx = 8.2;
    const cy = 3.35;
    const innerW = 3.5;
    const innerH = 2.75;
    const wallZ = -HALF;

    // Night sky pane
    const skyTex = this.tex(createNightSkyTexture());
    const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, toneMapped: true });
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(innerW, innerH), skyMat);
    sky.position.set(cx, cy, wallZ + 0.05);
    win.add(sky);

    // Soft glow frame around the sky
    const frameMap = this.tex(createWoodTexture({
      size: 256, base: '#e6dcc6', dark: '#a89a80', light: '#fbf5e6', seed: 83, knots: 0, streaks: 50
    }));
    const frameMat = this.mat({
      map: frameMap, color: 0xf1e9d8, roughness: 0.6, metalness: 0.02, envMapIntensity: 0.25
    });
    const depth = 0.22;
    const fz = wallZ + 0.11;
    const sideX = innerW / 2 + 0.11;
    const sideY = innerH / 2 + 0.11;
    this.box(0.22, innerH + 0.44, depth, frameMat, cx - sideX, cy, fz, { parent: win, castShadow: true });
    this.box(0.22, innerH + 0.44, depth, frameMat, cx + sideX, cy, fz, { parent: win, castShadow: true });
    this.box(innerW + 0.44, 0.22, depth, frameMat, cx, cy + sideY, fz, { parent: win, castShadow: true });
    this.box(innerW + 0.44, 0.22, depth, frameMat, cx, cy - sideY, fz, { parent: win, castShadow: true });

    // Muntins (6-pane look)
    this.box(0.075, innerH, 0.08, frameMat, cx, cy, wallZ + 0.1, { parent: win });
    this.box(innerW, 0.075, 0.08, frameMat, cx, cy + innerH / 6, wallZ + 0.1, { parent: win });
    this.box(innerW, 0.075, 0.08, frameMat, cx, cy - innerH / 6, wallZ + 0.1, { parent: win });

    // Sill
    const sillMat = this.mat({
      map: frameMap, color: 0xe3d7c0, roughness: 0.55, metalness: 0.02, envMapIntensity: 0.3
    });
    this.box(innerW + 0.85, 0.14, 0.5, sillMat, cx, cy - sideY - 0.03, wallZ + 0.28, { parent: win, castShadow: true });

    // Curtain rod + finials
    const rodMat = this.mat({ color: 0x8a6a2f, roughness: 0.35, metalness: 0.7, envMapIntensity: 0.8 });
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 4.95, 10), rodMat);
    rod.rotation.z = Math.PI / 2;
    rod.position.set(cx, 5.15, wallZ + 0.34);
    win.add(rod);
    for (const side of [-1, 1]) {
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), rodMat);
      finial.position.set(cx + side * 2.5, 5.15, wallZ + 0.34);
      win.add(finial);
    }

    // Curtain panels
    const curtainTex = this.tex(createCurtainTexture('#7a2f33'));
    const curtainMap = this.tex(cloneTexture(curtainTex, 2.6, 1));
    const curtainMat = this.mat({
      map: curtainMap,
      roughness: 0.92,
      metalness: 0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.1
    });
    for (const side of [-1, 1]) {
      const curtain = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 3.2), curtainMat);
      curtain.position.set(cx + side * 1.76, 3.48, wallZ + 0.36);
      curtain.receiveShadow = true;
      win.add(curtain);
    }

    this.group.add(win);
  }

  createBookshelf() {
    const shelf = new THREE.Group();
    shelf.name = 'bookshelf';
    shelf.position.set(HALF - 0.36, FLOOR_Y, -4.2);
    shelf.rotation.y = -Math.PI / 2; // front (+z local) faces into the room (-x)

    const width = 5.4;
    const height = 5.35;
    const depth = 0.62;

    const woodMap = this.tex(createWoodTexture({
      size: 256, base: '#4a2e19', dark: '#29170b', light: '#6d472a', seed: 97, knots: 1, streaks: 60
    }));
    const shelfMat = this.mat({
      map: woodMap, roughness: 0.55, metalness: 0.04, envMapIntensity: 0.35
    });
    const backMat = this.mat({ color: 0x2f1d10, roughness: 0.75, envMapIntensity: 0.15 });

    // Back panel
    this.box(width, height, 0.06, backMat, 0, height / 2, -depth / 2 + 0.03, { parent: shelf });
    // Sides
    this.box(0.14, height, depth, shelfMat, -width / 2 + 0.07, height / 2, 0, { parent: shelf, castShadow: true });
    this.box(0.14, height, depth, shelfMat, width / 2 - 0.07, height / 2, 0, { parent: shelf, castShadow: true });
    // Top + plinth
    this.box(width, 0.16, depth + 0.06, shelfMat, 0, height - 0.08, 0.02, { parent: shelf, castShadow: true });
    this.box(width, 0.26, depth + 0.06, shelfMat, 0, 0.13, 0.02, { parent: shelf, castShadow: true });

    // Interior shelves
    const rows = 4;
    const baseY = 0.26;
    const topY = height - 0.16;
    const rowH = (topY - baseY) / rows;
    for (let i = 1; i < rows; i++) {
      const sy = baseY + i * rowH;
      this.box(width - 0.28, 0.07, depth - 0.04, shelfMat, 0, sy, 0, { parent: shelf });
    }

    // Books as a single InstancedMesh
    const rand = createSeededRandom(777);
    const bookGeo = new THREE.BoxGeometry(1, 1, 1);
    const bookMat = this.mat({
      color: 0xffffff, roughness: 0.82, metalness: 0.0, envMapIntensity: 0.18
    });
    const maxBooks = 260;
    const books = new THREE.InstancedMesh(bookGeo, bookMat, maxBooks);
    books.name = 'books';
    books.receiveShadow = true;
    const palette = [
      '#7a2e2e', '#274b6d', '#3f5b3a', '#8a6a2f', '#5a3a63',
      '#7a4a2a', '#2f5e5e', '#a08a6a', '#243a5a', '#6d2f3e',
      '#4a6a4a', '#8f5a3a'
    ].map(c => new THREE.Color(c));
    const dummy = new THREE.Object3D();
    let count = 0;

    for (let row = 0; row < rows; row++) {
      const rowBottom = baseY + row * rowH + (row === 0 ? 0 : 0.04);
      let x = -width / 2 + 0.28;
      const xMax = width / 2 - 0.28;
      while (x < xMax - 0.05 && count < maxBooks) {
        // Occasional gap
        if (rand() < 0.07) {
          x += 0.1 + rand() * 0.18;
          continue;
        }
        const thickness = 0.075 + rand() * 0.07;
        if (x + thickness > xMax) break;
        const h = (0.62 + rand() * 0.32) * (rowH / 1.24) * 1.0;
        const maxRowH = rowH - 0.2;
        const hh = Math.min(h, maxRowH);
        dummy.position.set(x + thickness / 2, rowBottom + hh / 2, 0.04);
        dummy.scale.set(thickness, hh, 0.42);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        books.setMatrixAt(count, dummy.matrix);
        books.setColorAt(count, palette[Math.floor(rand() * palette.length)]);
        count++;
        x += thickness + 0.008;
        // Occasional stacked / leaning gap
        if (rand() < 0.05) x += 0.06 + rand() * 0.1;
      }
    }
    books.count = count;
    books.instanceMatrix.needsUpdate = true;
    if (books.instanceColor) books.instanceColor.needsUpdate = true;
    shelf.add(books);

    // A small vase on the top shelf for variety
    const vaseMat = this.mat({ color: 0x6c8a8a, roughness: 0.35, metalness: 0.1, envMapIntensity: 0.5 });
    const vase = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.62, 14), vaseMat);
    vase.position.set(-2.0, topY - 0.04 - 0.31 + 0.0, 0.02);
    vase.position.set(-2.0, baseY + 3 * rowH + 0.04 + 0.31, 0.02);
    shelf.add(vase);

    this.group.add(shelf);
  }

  createSeating() {
    const seating = new THREE.Group();
    seating.name = 'seating';

    // ---- Armchair ----
    const chair = new THREE.Group();
    chair.position.set(-10.4, FLOOR_Y, -9.3);
    chair.rotation.y = 0.84;

    const fabricTex = this.tex(createFabricTexture('#3f5f4b'));
    const fabricMat = this.mat({
      map: fabricTex, roughness: 0.92, metalness: 0, envMapIntensity: 0.12
    });
    const cushionMat = this.mat({
      map: fabricTex, color: 0xd8e2d2, roughness: 0.92, metalness: 0, envMapIntensity: 0.12
    });
    const pillowMat = this.mat({
      color: 0xb0803d, roughness: 0.9, metalness: 0, envMapIntensity: 0.1
    });
    const legMat = this.mat({ color: 0x2e1c0e, roughness: 0.55, envMapIntensity: 0.3 });

    const addRounded = (w, h, d, r, material, x, y, z, rx = 0) => {
      const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), material);
      mesh.position.set(x, y, z);
      mesh.rotation.x = rx;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      chair.add(mesh);
      return mesh;
    };

    // Legs
    const legGeo = new THREE.CylinderGeometry(0.055, 0.045, 0.26, 8);
    for (const [lx, lz] of [[-0.75, 0.65], [0.75, 0.65], [-0.75, -0.65], [0.75, -0.65]]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(lx, 0.13, lz);
      chair.add(leg);
    }

    addRounded(1.85, 0.45, 1.7, 0.1, fabricMat, 0, 0.42, 0);
    addRounded(1.5, 0.26, 1.4, 0.1, cushionMat, 0, 0.72, 0.08);
    addRounded(1.85, 1.35, 0.45, 0.13, fabricMat, 0, 1.12, -0.72, -0.14);
    addRounded(0.32, 0.74, 1.75, 0.13, fabricMat, -0.87, 0.82, 0);
    addRounded(0.32, 0.74, 1.75, 0.13, fabricMat, 0.87, 0.82, 0);
    addRounded(1.35, 0.85, 0.22, 0.09, cushionMat, 0, 1.1, -0.45, -0.12);
    addRounded(0.56, 0.52, 0.18, 0.08, pillowMat, 0.28, 0.98, -0.28, -0.22);

    seating.add(chair);

    // ---- Side table ----
    const side = new THREE.Group();
    side.position.set(-12.45, FLOOR_Y, -9.55);
    const tableMap = this.tex(createWoodTexture({
      size: 256, base: '#5a3a20', dark: '#2f1c0d', light: '#82552f', seed: 113, knots: 1, streaks: 60
    }));
    const sideMat = this.mat({ map: tableMap, roughness: 0.5, metalness: 0.05, envMapIntensity: 0.38 });
    const sideTop = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.075, 20), sideMat);
    sideTop.position.y = 1.22;
    sideTop.castShadow = true;
    sideTop.receiveShadow = true;
    side.add(sideTop);
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.11, 1.14, 10), sideMat);
    pedestal.position.y = 0.65;
    side.add(pedestal);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.08, 16), sideMat);
    foot.position.y = 0.04;
    side.add(foot);
    // A couple of books + mug on the side table (detail)
    const bookA = this.box(0.34, 0.055, 0.26, this.mat({ color: 0x6d2f3e, roughness: 0.8 }), -0.12, 1.29, 0.06, { parent: side, castShadow: true });
    bookA.rotation.y = 0.35;
    const bookB = this.box(0.32, 0.05, 0.24, this.mat({ color: 0x274b6d, roughness: 0.8 }), -0.1, 1.345, 0.05, { parent: side });
    bookB.rotation.y = 0.12;
    const sideMugMat = this.mat({ color: 0xe8dcc6, roughness: 0.4, metalness: 0.02, envMapIntensity: 0.4 });
    const sideMug = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.16, 12), sideMugMat);
    sideMug.position.set(0.2, 1.42, -0.16);
    sideMug.castShadow = true;
    side.add(sideMug);
    seating.add(side);
    this.addExtra(side);

    // ---- Floor lamp ----
    const lamp = new THREE.Group();
    lamp.name = 'floor-lamp';
    lamp.position.set(-12.75, FLOOR_Y, -6.8);
    const metalMat = this.mat({ color: 0x2c2622, roughness: 0.4, metalness: 0.65, envMapIntensity: 0.7 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.08, 18), metalMat);
    base.position.y = 0.04;
    base.castShadow = true;
    lamp.add(base);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 3.55, 8), metalMat);
    pole.position.y = 1.81;
    lamp.add(pole);
    const shadeMat = this.mat({
      color: 0xf2d6a2,
      emissive: 0xffb45a,
      emissiveIntensity: 0.95,
      roughness: 0.9,
      metalness: 0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.05
    });
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.58, 0.64, 20, 1, true), shadeMat);
    shade.position.y = 3.78;
    shade.castShadow = true;
    lamp.add(shade);
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe4b0 });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), bulbMat);
    bulb.position.y = 3.62;
    lamp.add(bulb);

    this.lampLight = new THREE.PointLight(0xffc27a, 9, 11, 2);
    this.lampLight.position.set(0, 3.5, 0);
    lamp.add(this.lampLight);

    seating.add(lamp);
    this.group.add(seating);
  }

  createPlant(x, z, scale = 1) {
    const plant = new THREE.Group();
    plant.name = 'plant';
    plant.position.set(x, FLOOR_Y, z);
    plant.scale.setScalar(scale);

    const potMat = this.mat({ color: 0xa0522d, roughness: 0.85, metalness: 0.02, envMapIntensity: 0.2 });
    const soilMat = this.mat({ color: 0x2e2014, roughness: 1 });
    const leafMat = this.mat({ color: 0x3d6b3a, roughness: 0.8, metalness: 0, envMapIntensity: 0.15 });
    const leafMat2 = this.mat({ color: 0x4e7f45, roughness: 0.8, metalness: 0, envMapIntensity: 0.15 });
    const stemMat = this.mat({ color: 0x3a5228, roughness: 0.85 });

    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.31, 0.62, 14), potMat);
    pot.position.y = 0.31;
    pot.castShadow = true;
    pot.receiveShadow = true;
    plant.add(pot);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.1, 14), potMat);
    rim.position.y = 0.62;
    plant.add(rim);
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.05, 14), soilMat);
    soil.position.y = 0.67;
    plant.add(soil);

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 1.55, 7), stemMat);
    stem.position.y = 1.35;
    plant.add(stem);

    const rand = createSeededRandom(Math.round(Math.abs(x * 31 + z * 17)) + 5);
    const leafGeo = new THREE.SphereGeometry(0.3, 8, 6);
    for (let i = 0; i < 9; i++) {
      const angle = (i / 9) * Math.PI * 2 + rand() * 0.4;
      const radius = 0.3 + rand() * 0.3;
      const y = 1.2 + rand() * 1.15;
      const leaf = new THREE.Mesh(leafGeo, i % 2 === 0 ? leafMat : leafMat2);
      leaf.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      leaf.scale.set(0.55, 1.5 + rand() * 0.4, 0.28);
      leaf.rotation.y = -angle;
      leaf.rotation.z = 0.75 + rand() * 0.25;
      leaf.castShadow = true;
      plant.add(leaf);
    }

    this.addExtra(plant);
    this.group.add(plant);
  }

  createPlants() {
    this.createPlant(12.1, -12.2, 1.15);
    this.createPlant(-13.5, 5.6, 1.0);
  }

  createPainting(width, height, variant, x, y, z, rotY = 0) {
    const art = new THREE.Group();
    art.position.set(x, y, z);
    art.rotation.y = rotY;
    art.name = `painting-${variant}`;

    const frameMat = this.mat({
      color: 0x8a6a2f, roughness: 0.38, metalness: 0.45, envMapIntensity: 0.65
    });
    const frameT = 0.11;
    const frameD = 0.08;
    this.box(width + frameT * 2, frameT, frameD, frameMat, 0, height / 2 + frameT / 2, 0, { parent: art, castShadow: true });
    this.box(width + frameT * 2, frameT, frameD, frameMat, 0, -height / 2 - frameT / 2, 0, { parent: art, castShadow: true });
    this.box(frameT, height, frameD, frameMat, -width / 2 - frameT / 2, 0, 0, { parent: art, castShadow: true });
    this.box(frameT, height, frameD, frameMat, width / 2 + frameT / 2, 0, 0, { parent: art, castShadow: true });

    const paintingTex = this.tex(createPaintingTexture(variant));
    const paintingMat = new THREE.MeshStandardMaterial({
      map: paintingTex, roughness: 0.85, metalness: 0, envMapIntensity: 0.1
    });
    const canvas = new THREE.Mesh(new THREE.PlaneGeometry(width, height), paintingMat);
    canvas.position.z = 0.005;
    art.add(canvas);

    this.group.add(art);
    return art;
  }

  createWallArt() {
    // Above the fireplace (on chimney breast front face z = -14.25)
    this.createPainting(1.9, 1.3, 0, -8.2, 2.72, -14.22, 0);
    // Back wall between fireplace and window
    this.createPainting(2.15, 1.5, 1, -0.8, 4.3, -HALF + 0.06, 0);
    // Left wall
    this.createPainting(2.0, 1.45, 2, -HALF + 0.06, 3.1, -4.4, Math.PI / 2);
    // Right wall, front half
    this.createPainting(1.8, 1.3, 1, HALF - 0.06, 3.4, 4.6, -Math.PI / 2);
  }

  createTabletopProps() {
    const props = new THREE.Group();
    props.name = 'table-props';

    // Ceramic mug near the front-right table corner (outside the board frame)
    const mug = new THREE.Group();
    mug.position.set(5.68, 0, 3.9);
    const ceramicMat = this.mat({ color: 0xe9dfcd, roughness: 0.32, metalness: 0.02, envMapIntensity: 0.5 });
    const mugBody = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.115, 0.24, 16), ceramicMat);
    mugBody.position.y = 0.12;
    mugBody.castShadow = true;
    mugBody.receiveShadow = true;
    mug.add(mugBody);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.022, 8, 16, Math.PI * 1.25), ceramicMat);
    handle.position.set(0.14, 0.125, 0);
    handle.rotation.z = -Math.PI * 0.35;
    handle.rotation.y = Math.PI / 2;
    mug.add(handle);
    const coffeeMat = this.mat({ color: 0x3b2414, roughness: 0.3, envMapIntensity: 0.3 });
    const coffee = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.01, 16), coffeeMat);
    coffee.position.y = 0.225;
    mug.add(coffee);
    props.add(mug);

    // Play-money stacks at the front-left table corner
    const stack = new THREE.Group();
    stack.position.set(-5.67, 0, 3.7);
    const billColors = [0xd8d0b8, 0xa9c49a, 0xe3d5a8];
    for (let s = 0; s < 2; s++) {
      for (let i = 0; i < 5; i++) {
        const billMat = this.mat({ color: billColors[(i + s) % billColors.length], roughness: 0.85, envMapIntensity: 0.1 });
        const bill = this.box(0.38, 0.016, 0.2, billMat, s * 0.06 - 0.03, 0.01 + i * 0.018, s * 0.12 - 0.06, { parent: stack, castShadow: true });
        bill.rotation.y = (i % 2 === 0 ? 0.08 : -0.06) + s * 0.25;
      }
    }
    const bandMat = this.mat({ color: 0xc8102e, roughness: 0.7 });
    const band = this.box(0.4, 0.014, 0.055, bandMat, 0, 0.064, 0, { parent: stack });
    band.rotation.y = 0.02;
    props.add(stack);

    this.addExtra(props);
    this.group.add(props);
  }

  // -------------------------------------------------------------------------
  // quality + animation
  // -------------------------------------------------------------------------

  applyQuality(quality) {
    this.quality = quality || getQuality();
    const fullDecor = this.quality.decor === 'full';
    this.decorExtras.forEach(obj => {
      obj.visible = fullDecor;
    });
    if (this.fireLight) this.fireLight.visible = !!this.quality.roomLights;
    if (this.lampLight) this.lampLight.visible = !!this.quality.roomLights;
    if (!this.quality.fireAnimation) this.resetFlames();
  }

  resetFlames() {
    for (const f of this.flames) {
      f.sprite.position.set(f.baseX, f.baseY, f.baseZ);
      f.sprite.scale.set(f.baseSX, f.baseSY, 1);
      f.material.opacity = 0.92;
    }
    if (this.fireLight) this.fireLight.intensity = this.fireBaseIntensity;
  }

  update(delta) {
    if (!this.quality || !this.quality.fireAnimation) return;
    this.time += delta;
    const t = this.time;
    for (const f of this.flames) {
      const p = f.phase;
      const flickerY = 0.86 + 0.14 * Math.sin(t * 9.1 + p) + 0.06 * Math.sin(t * 17.3 + p * 2.1);
      const flickerX = 0.9 + 0.1 * Math.sin(t * 7.3 + p * 1.7);
      f.sprite.scale.set(f.baseSX * flickerX, f.baseSY * flickerY, 1);
      f.sprite.position.set(
        f.baseX + Math.sin(t * 5.5 + p) * 0.035,
        f.baseY + 0.05 * (flickerY - 0.86),
        f.baseZ + Math.cos(t * 4.2 + p) * 0.015
      );
      f.material.opacity = 0.78 + 0.16 * (0.5 + 0.5 * Math.sin(t * 11.4 + p * 1.3));
    }
    if (this.fireLight) {
      this.fireLight.intensity = this.fireBaseIntensity
        + Math.sin(t * 11.3) * 1.6
        + Math.sin(t * 23.1 + 1.3) * 0.9
        + Math.sin(t * 5.7 + 0.4) * 1.1;
    }
  }

  // Cleanup
  dispose() {
    this.unsubs.forEach(fn => fn());
    this.unsubs = [];
    this.flames = [];

    this.group.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        if (Array.isArray(object.material)) {
          object.material.forEach(m => m.dispose());
        } else {
          object.material.dispose();
        }
      }
    });
    this.textures.forEach(t => t.dispose());
    this.textures = [];
    this.scene.remove(this.group);
  }
}

export default Room;
