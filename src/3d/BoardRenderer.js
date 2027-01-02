// 3D Monopoly Board Renderer: wooden slab + frame with a single printed
// canvas texture covering all 40 spaces, plus the two card decks.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createBoardTexture } from './BoardTexture.js';
import {
  createWoodTexture,
  createCardDeckTexture,
  createPaperTexture
} from './ProceduralTextures.js';
import {
  SPACE_LAYOUT,
  BOARD_SIZE,
  BOARD_TOP_Y,
  TOKEN_Y,
  HALF_BOARD,
  getTokenSlotOffset
} from './boardLayout.js';

export class BoardRenderer {
  constructor(scene, { goSalary = 200 } = {}) {
    this.scene = scene;
    this.goSalary = goSalary;
    this.group = new THREE.Group();
    this.group.name = 'board';
    this.textures = [];
    this.geometries = [];
    this.materials = [];

    // Backwards-compatible per-space center list
    this.spacePositions = SPACE_LAYOUT.map(space => ({
      x: space.x,
      z: space.z,
      rotation: space.rotation
    }));

    this.createBoard();
    this.scene.add(this.group);
  }

  trackTexture(texture) {
    this.textures.push(texture);
    return texture;
  }

  trackGeometry(geometry) {
    this.geometries.push(geometry);
    return geometry;
  }

  trackMaterial(material) {
    this.materials.push(material);
    return material;
  }

  createBoard() {
    this.createBoardSlab();
    this.createPrintedSurface();
    this.createFrame();
    this.createCardDecks();
  }

  createBoardSlab() {
    // Thick board body sitting on the table (table top is y = 0)
    const slabHeight = 0.108;
    const geometry = this.trackGeometry(new THREE.BoxGeometry(BOARD_SIZE, slabHeight, BOARD_SIZE));
    const material = this.trackMaterial(new THREE.MeshStandardMaterial({
      color: 0x2f2016,
      roughness: 0.7,
      metalness: 0.05,
      envMapIntensity: 0.3
    }));
    const slab = new THREE.Mesh(geometry, material);
    slab.name = 'board-slab';
    slab.position.y = slabHeight / 2;
    slab.castShadow = true;
    slab.receiveShadow = true;
    this.group.add(slab);
  }

  createPrintedSurface() {
    const boardTexture = this.trackTexture(createBoardTexture({ goSalary: this.goSalary }));
    const material = this.trackMaterial(new THREE.MeshStandardMaterial({
      map: boardTexture,
      roughness: 0.84,
      metalness: 0.0,
      envMapIntensity: 0.22
    }));
    const geometry = this.trackGeometry(new THREE.PlaneGeometry(BOARD_SIZE, BOARD_SIZE));
    const surface = new THREE.Mesh(geometry, material);
    surface.name = 'board-print';
    surface.rotation.x = -Math.PI / 2;
    surface.position.y = BOARD_TOP_Y;
    surface.receiveShadow = true;
    this.group.add(surface);
  }

  createFrame() {
    const woodMap = this.trackTexture(createWoodTexture({
      size: 512,
      base: '#5c3b20',
      dark: '#2f1c0d',
      light: '#8a603a',
      seed: 31,
      streaks: 200,
      knots: 2
    }));
    // Rails run along X on top/bottom, so rotate the texture on the side rails
    const railMaterialX = this.trackMaterial(new THREE.MeshStandardMaterial({
      map: woodMap,
      roughness: 0.5,
      metalness: 0.06,
      envMapIntensity: 0.4
    }));
    const sideWoodMap = this.trackTexture(createWoodTexture({
      size: 512,
      base: '#5c3b20',
      dark: '#2f1c0d',
      light: '#8a603a',
      seed: 31,
      streaks: 200,
      knots: 2
    }));
    sideWoodMap.center.set(0.5, 0.5);
    sideWoodMap.rotation = Math.PI / 2;
    const railMaterialZ = this.trackMaterial(new THREE.MeshStandardMaterial({
      map: sideWoodMap,
      roughness: 0.5,
      metalness: 0.06,
      envMapIntensity: 0.4
    }));

    const railWidth = 0.38;
    const railHeight = 0.22;
    const outer = BOARD_SIZE + railWidth * 2; // 10.76
    const railCenter = HALF_BOARD + railWidth / 2; // 5.19

    const longGeo = this.trackGeometry(new RoundedBoxGeometry(outer, railHeight, railWidth, 2, 0.035));
    const shortGeo = this.trackGeometry(new RoundedBoxGeometry(railWidth, railHeight, BOARD_SIZE, 2, 0.035));

    const rails = [
      { geo: longGeo, mat: railMaterialX, pos: [0, railHeight / 2, railCenter] },
      { geo: longGeo, mat: railMaterialX, pos: [0, railHeight / 2, -railCenter] },
      { geo: shortGeo, mat: railMaterialZ, pos: [railCenter, railHeight / 2, 0] },
      { geo: shortGeo, mat: railMaterialZ, pos: [-railCenter, railHeight / 2, 0] }
    ];

    rails.forEach((r, i) => {
      const mesh = new THREE.Mesh(r.geo, r.mat);
      mesh.name = `board-rail-${i}`;
      mesh.position.set(...r.pos);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    });
  }

  createCardDecks() {
    const paperTexture = this.trackTexture(createPaperTexture());
    const deckMaterial = this.trackMaterial(new THREE.MeshStandardMaterial({
      map: paperTexture,
      color: 0xf2e8d5,
      roughness: 0.85,
      envMapIntensity: 0.2
    }));
    const deckGeo = this.trackGeometry(new THREE.BoxGeometry(0.52, 0.085, 0.74));

    const decks = [
      { kind: 'chance', x: -2.55, z: 0.32, rot: 0.14 },
      { kind: 'community', x: 2.55, z: 0.32, rot: -0.14 }
    ];

    for (const deck of decks) {
      const group = new THREE.Group();
      group.name = `deck-${deck.kind}`;

      // Slightly offset bottom cards to read as a stack
      const underGeo = this.trackGeometry(new THREE.BoxGeometry(0.52, 0.006, 0.74));
      for (let i = 0; i < 2; i++) {
        const under = new THREE.Mesh(underGeo, deckMaterial);
        under.position.set(0, 0.004 + i * 0.007, 0);
        under.rotation.y = (i === 0 ? 0.05 : -0.035);
        under.castShadow = true;
        under.receiveShadow = true;
        group.add(under);
      }

      const body = new THREE.Mesh(deckGeo, deckMaterial);
      body.position.y = 0.018 + 0.0425;
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);

      const faceTexture = this.trackTexture(createCardDeckTexture(deck.kind));
      const faceMaterial = this.trackMaterial(new THREE.MeshStandardMaterial({
        map: faceTexture,
        roughness: 0.78,
        metalness: 0,
        envMapIntensity: 0.25
      }));
      const face = new THREE.Mesh(this.trackGeometry(new THREE.PlaneGeometry(0.50, 0.71)), faceMaterial);
      face.rotation.x = -Math.PI / 2;
      face.position.y = 0.018 + 0.085 + 0.0015;
      face.receiveShadow = true;
      group.add(face);

      group.position.set(deck.x, BOARD_TOP_Y, deck.z);
      group.rotation.y = deck.rot;
      this.group.add(group);
    }
  }

  // Get 3D position for a board space (token resting height)
  getSpacePosition(spaceIndex) {
    const pos = SPACE_LAYOUT[((spaceIndex % 40) + 40) % 40];
    return new THREE.Vector3(pos.x, TOKEN_Y, pos.z);
  }

  // Get offset position for multiple tokens on same space
  getTokenPosition(spaceIndex, tokenIndex = 0, totalTokens = 1) {
    const index = ((spaceIndex % 40) + 40) % 40;
    const base = SPACE_LAYOUT[index];
    const offset = getTokenSlotOffset(index, tokenIndex, totalTokens);
    return new THREE.Vector3(base.x + offset.x, TOKEN_Y, base.z + offset.z);
  }

  // Nearest board space index for a world position (used to tidy token stacks)
  getNearestSpaceIndex(x, z) {
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < SPACE_LAYOUT.length; i++) {
      const s = SPACE_LAYOUT[i];
      const d = (s.x - x) * (s.x - x) + (s.z - z) * (s.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  // Cleanup
  dispose() {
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

export default BoardRenderer;
