// 3D Monopoly Board Renderer

import * as THREE from 'three';
import { BOARD_SPACES, SPACE_TYPES } from '../core/Board.js';
import { COLOR_GROUPS } from '../utils/Constants.js';

export class BoardRenderer {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'board';
    this.spacePositions = []; // Store 3D positions for each space
    
    this.boardSize = 10; // Board is 10x10 units
    this.spaceWidth = 0.9; // Width of each space
    this.cornerSize = 1.2; // Corner spaces are larger
    
    this.createBoard();
    this.scene.add(this.group);
  }

  createBoard() {
    // Create board base
    this.createBoardBase();
    
    // Create all 40 spaces
    this.createSpaces();
    
    // Create center area
    this.createCenterArea();
  }

  createBoardBase() {
    // Main board surface
    const boardGeometry = new THREE.BoxGeometry(this.boardSize, 0.1, this.boardSize);
    const boardMaterial = new THREE.MeshStandardMaterial({
      color: 0xc8e6c9, // Light green (classic Monopoly color)
      roughness: 0.8,
      metalness: 0
    });
    
    const board = new THREE.Mesh(boardGeometry, boardMaterial);
    board.position.y = 0.05;
    board.receiveShadow = true;
    board.castShadow = true;
    
    this.group.add(board);

    // Board border
    const borderGeometry = new THREE.BoxGeometry(this.boardSize + 0.2, 0.15, this.boardSize + 0.2);
    const borderMaterial = new THREE.MeshStandardMaterial({
      color: 0x1a1a1a,
      roughness: 0.5,
      metalness: 0.2
    });
    
    const border = new THREE.Mesh(borderGeometry, borderMaterial);
    border.position.y = -0.025;
    border.receiveShadow = true;
    
    this.group.add(border);
  }

  createSpaces() {
    // Calculate positions for all 40 spaces
    const halfBoard = this.boardSize / 2;
    const edgeStart = halfBoard - this.cornerSize / 2;
    const spaceStep = (this.boardSize - this.cornerSize * 2) / 9;

    for (let i = 0; i < 40; i++) {
      let x, z, rotation;
      const space = BOARD_SPACES[i];
      const isCorner = [0, 10, 20, 30].includes(i);
      
      if (i === 0) {
        // GO - bottom right corner
        x = edgeStart;
        z = edgeStart;
        rotation = 0;
      } else if (i < 10) {
        // Bottom edge (right to left)
        x = edgeStart - this.cornerSize / 2 - spaceStep * i + spaceStep / 2;
        z = edgeStart;
        rotation = 0;
      } else if (i === 10) {
        // Jail - bottom left corner
        x = -edgeStart;
        z = edgeStart;
        rotation = Math.PI / 2;
      } else if (i < 20) {
        // Left edge (bottom to top)
        x = -edgeStart;
        z = edgeStart - this.cornerSize / 2 - spaceStep * (i - 10) + spaceStep / 2;
        rotation = Math.PI / 2;
      } else if (i === 20) {
        // Free Parking - top left corner
        x = -edgeStart;
        z = -edgeStart;
        rotation = Math.PI;
      } else if (i < 30) {
        // Top edge (left to right)
        x = -edgeStart + this.cornerSize / 2 + spaceStep * (i - 20) - spaceStep / 2;
        z = -edgeStart;
        rotation = Math.PI;
      } else if (i === 30) {
        // Go to Jail - top right corner
        x = edgeStart;
        z = -edgeStart;
        rotation = -Math.PI / 2;
      } else {
        // Right edge (top to bottom)
        x = edgeStart;
        z = -edgeStart + this.cornerSize / 2 + spaceStep * (i - 30) - spaceStep / 2;
        rotation = -Math.PI / 2;
      }

      // Store position for token placement
      this.spacePositions[i] = { x, z, rotation };
      
      // Create visual space
      this.createSpaceVisual(space, x, z, rotation, isCorner);
    }
  }

  createSpaceVisual(space, x, z, rotation, isCorner) {
    const spaceGroup = new THREE.Group();
    spaceGroup.position.set(x, 0.11, z);
    spaceGroup.rotation.y = rotation;

    const width = isCorner ? this.cornerSize : this.spaceWidth;
    const depth = isCorner ? this.cornerSize : this.spaceWidth * 0.6;

    // Space base
    const baseGeometry = new THREE.PlaneGeometry(width * 0.95, depth * 0.95);
    const baseMaterial = new THREE.MeshStandardMaterial({
      color: 0xf5f5dc, // Beige
      roughness: 0.9,
      metalness: 0
    });
    
    const base = new THREE.Mesh(baseGeometry, baseMaterial);
    base.rotation.x = -Math.PI / 2;
    base.receiveShadow = true;
    spaceGroup.add(base);

    // Add color bar for properties
    if (space.colorGroup && COLOR_GROUPS[space.colorGroup]) {
      const colorBarGeometry = new THREE.PlaneGeometry(width * 0.95, depth * 0.25);
      const colorBarMaterial = new THREE.MeshStandardMaterial({
        color: COLOR_GROUPS[space.colorGroup].color,
        roughness: 0.7,
        metalness: 0.1
      });
      
      const colorBar = new THREE.Mesh(colorBarGeometry, colorBarMaterial);
      colorBar.rotation.x = -Math.PI / 2;
      colorBar.position.y = 0.001;
      colorBar.position.z = -depth * 0.35;
      spaceGroup.add(colorBar);
    }

    // Add special indicators for corners and special spaces
    if (space.type === SPACE_TYPES.GO) {
      this.addGoIndicator(spaceGroup, width);
    } else if (space.type === SPACE_TYPES.JAIL) {
      this.addJailIndicator(spaceGroup, width);
    } else if (space.type === SPACE_TYPES.FREE_PARKING) {
      this.addFreeParkingIndicator(spaceGroup, width);
    } else if (space.type === SPACE_TYPES.GO_TO_JAIL) {
      this.addGoToJailIndicator(spaceGroup, width);
    } else if (space.type === SPACE_TYPES.RAILROAD) {
      this.addRailroadIndicator(spaceGroup, width);
    } else if (space.type === SPACE_TYPES.UTILITY) {
      this.addUtilityIndicator(spaceGroup, width);
    } else if (space.type === SPACE_TYPES.CHANCE) {
      this.addChanceIndicator(spaceGroup, width);
    } else if (space.type === SPACE_TYPES.COMMUNITY_CHEST) {
      this.addCommunityChestIndicator(spaceGroup, width);
    } else if (space.type === SPACE_TYPES.TAX) {
      this.addTaxIndicator(spaceGroup, width);
    }

    this.group.add(spaceGroup);
  }

  addGoIndicator(group, size) {
    // Red arrow for GO
    const arrowGeometry = new THREE.ConeGeometry(size * 0.15, size * 0.3, 4);
    const arrowMaterial = new THREE.MeshStandardMaterial({ color: 0xff0000 });
    const arrow = new THREE.Mesh(arrowGeometry, arrowMaterial);
    arrow.rotation.x = Math.PI / 2;
    arrow.rotation.z = Math.PI / 4;
    arrow.position.y = 0.1;
    group.add(arrow);
  }

  addJailIndicator(group, size) {
    // Gray bars for jail
    const barGeometry = new THREE.CylinderGeometry(0.02, 0.02, size * 0.4, 8);
    const barMaterial = new THREE.MeshStandardMaterial({ color: 0x666666 });
    
    for (let i = 0; i < 3; i++) {
      const bar = new THREE.Mesh(barGeometry, barMaterial);
      bar.position.set((i - 1) * 0.15, 0.2, 0);
      group.add(bar);
    }
  }

  addFreeParkingIndicator(group, size) {
    // "P" shape (simple box for now)
    const pGeometry = new THREE.BoxGeometry(size * 0.3, 0.1, size * 0.3);
    const pMaterial = new THREE.MeshStandardMaterial({ color: 0x228B22 });
    const p = new THREE.Mesh(pGeometry, pMaterial);
    p.position.y = 0.1;
    group.add(p);
  }

  addGoToJailIndicator(group, size) {
    // Police badge (orange/yellow indicator)
    const badgeGeometry = new THREE.OctahedronGeometry(size * 0.15, 0);
    const badgeMaterial = new THREE.MeshStandardMaterial({ color: 0xffa500 });
    const badge = new THREE.Mesh(badgeGeometry, badgeMaterial);
    badge.position.y = 0.15;
    badge.rotation.x = Math.PI / 2;
    group.add(badge);
  }

  addRailroadIndicator(group, size) {
    // Simple train track
    const trackGeometry = new THREE.BoxGeometry(size * 0.4, 0.02, size * 0.3);
    const trackMaterial = new THREE.MeshStandardMaterial({ color: 0x333333 });
    const track = new THREE.Mesh(trackGeometry, trackMaterial);
    track.position.y = 0.02;
    group.add(track);
  }

  addUtilityIndicator(group, size) {
    // Lightbulb/water drop shape (sphere for now)
    const sphereGeometry = new THREE.SphereGeometry(size * 0.1, 16, 16);
    const sphereMaterial = new THREE.MeshStandardMaterial({ 
      color: 0xffff00,
      emissive: 0x444400
    });
    const sphere = new THREE.Mesh(sphereGeometry, sphereMaterial);
    sphere.position.y = 0.15;
    group.add(sphere);
  }

  addChanceIndicator(group, size) {
    // Question mark (simple box with ? color)
    const qGeometry = new THREE.BoxGeometry(size * 0.25, 0.05, size * 0.25);
    const qMaterial = new THREE.MeshStandardMaterial({ color: 0xff6600 });
    const q = new THREE.Mesh(qGeometry, qMaterial);
    q.position.y = 0.05;
    group.add(q);
  }

  addCommunityChestIndicator(group, size) {
    // Chest (box)
    const chestGeometry = new THREE.BoxGeometry(size * 0.3, 0.1, size * 0.2);
    const chestMaterial = new THREE.MeshStandardMaterial({ color: 0x0066ff });
    const chest = new THREE.Mesh(chestGeometry, chestMaterial);
    chest.position.y = 0.1;
    group.add(chest);
  }

  addTaxIndicator(group, size) {
    // Diamond (tax)
    const diamondGeometry = new THREE.OctahedronGeometry(size * 0.12, 0);
    const diamondMaterial = new THREE.MeshStandardMaterial({ color: 0x006600 });
    const diamond = new THREE.Mesh(diamondGeometry, diamondMaterial);
    diamond.position.y = 0.15;
    diamond.rotation.y = Math.PI / 4;
    group.add(diamond);
  }

  createCenterArea() {
    // Monopoly logo area in center
    const centerGeometry = new THREE.PlaneGeometry(5, 5);
    const centerMaterial = new THREE.MeshStandardMaterial({
      color: 0xe8f5e9,
      roughness: 0.9,
      metalness: 0
    });
    
    const center = new THREE.Mesh(centerGeometry, centerMaterial);
    center.rotation.x = -Math.PI / 2;
    center.position.y = 0.11;
    center.receiveShadow = true;
    
    this.group.add(center);

    // Add "MONOPOLY" text indicator (simple box for now)
    const logoGeometry = new THREE.BoxGeometry(3, 0.05, 0.6);
    const logoMaterial = new THREE.MeshStandardMaterial({ color: 0xcc0000 });
    const logo = new THREE.Mesh(logoGeometry, logoMaterial);
    logo.position.y = 0.14;
    this.group.add(logo);
  }

  // Get 3D position for a board space
  getSpacePosition(spaceIndex) {
    const pos = this.spacePositions[spaceIndex % 40];
    return new THREE.Vector3(pos.x, 0.2, pos.z);
  }

  // Get offset position for multiple tokens on same space
  getTokenPosition(spaceIndex, tokenIndex = 0, totalTokens = 1) {
    const basePos = this.getSpacePosition(spaceIndex);
    
    if (totalTokens === 1) {
      return basePos;
    }

    // Offset tokens so they don't overlap
    const offsetX = (tokenIndex % 2 - 0.5) * 0.25;
    const offsetZ = (Math.floor(tokenIndex / 2) - 0.5) * 0.25;
    
    return new THREE.Vector3(
      basePos.x + offsetX,
      basePos.y,
      basePos.z + offsetZ
    );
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
    this.scene.remove(this.group);
  }
}

export default BoardRenderer;
