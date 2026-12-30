// 3D Dice Renderer with animation

import * as THREE from 'three';
import eventBus from '../utils/EventBus.js';
import { BOARD_TOP_Y } from './boardLayout.js';

export class DiceRenderer {
  constructor(scene) {
    this.scene = scene;
    this.dice = [];
    this.isRolling = false;
    this.rollDuration = 1.5; // seconds
    this.rollProgress = 0;
    this.targetValues = [1, 1];
    this.onRollComplete = null;
    // Resting height so the die's bottom sits on the printed board surface
    this.restY = BOARD_TOP_Y + 0.15;
    
    this.createDice();
  }

  createDice() {
    // Create two dice
    for (let i = 0; i < 2; i++) {
      const die = this.createDie();
      die.position.set(i * 0.8 - 0.4, this.restY, 2); // Position in front of board center
      die.name = `die-${i}`;
      this.dice.push(die);
      this.scene.add(die);
    }
  }

  createDie() {
    const size = 0.3;
    
    // Create die geometry
    const geometry = new THREE.BoxGeometry(size, size, size);
    
    // Create materials for each face with pips
    const materials = [];
    const faceValues = [1, 6, 2, 5, 3, 4]; // Standard die arrangement
    
    for (let i = 0; i < 6; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      
      // White background
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 128, 128);
      
      // Draw pips
      ctx.fillStyle = '#1a1a1a';
      this.drawPips(ctx, faceValues[i]);
      
      const texture = new THREE.CanvasTexture(canvas);
      texture.needsUpdate = true;
      
      materials.push(new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 0.4,
        metalness: 0.1
      }));
    }
    
    const die = new THREE.Mesh(geometry, materials);
    die.castShadow = true;
    die.receiveShadow = true;
    
    // Round edges slightly with scale trick
    die.userData = {
      velocity: new THREE.Vector3(),
      angularVelocity: new THREE.Euler()
    };
    
    return die;
  }

  drawPips(ctx, value) {
    const pipRadius = 12;
    const positions = this.getPipPositions(value);
    
    positions.forEach(pos => {
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, pipRadius, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  getPipPositions(value) {
    const c = 64; // center
    const o = 30; // offset from center
    
    const patterns = {
      1: [{ x: c, y: c }],
      2: [{ x: c - o, y: c - o }, { x: c + o, y: c + o }],
      3: [{ x: c - o, y: c - o }, { x: c, y: c }, { x: c + o, y: c + o }],
      4: [{ x: c - o, y: c - o }, { x: c + o, y: c - o }, { x: c - o, y: c + o }, { x: c + o, y: c + o }],
      5: [{ x: c - o, y: c - o }, { x: c + o, y: c - o }, { x: c, y: c }, { x: c - o, y: c + o }, { x: c + o, y: c + o }],
      6: [{ x: c - o, y: c - o }, { x: c + o, y: c - o }, { x: c - o, y: c }, { x: c + o, y: c }, { x: c - o, y: c + o }, { x: c + o, y: c + o }]
    };
    
    return patterns[value] || [];
  }

  // Start rolling animation
  roll(value1, value2, callback) {
    this.targetValues = [value1, value2];
    this.isRolling = true;
    this.rollProgress = 0;
    this.onRollComplete = callback;
    
    // Set initial random velocities
    this.dice.forEach(die => {
      die.userData.angularVelocity.set(
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20
      );
    });
    
    eventBus.emit('dice:animationStarted');
  }

  // Update dice animation
  update(delta) {
    if (!this.isRolling) return;
    
    this.rollProgress += delta / this.rollDuration;
    
    if (this.rollProgress >= 1) {
      // Animation complete - snap to final values
      this.isRolling = false;
      this.snapToValues();
      
      if (this.onRollComplete) {
        this.onRollComplete();
        this.onRollComplete = null;
      }
      
      eventBus.emit('dice:animationComplete');
      return;
    }
    
    // Animate dice
    const easeOut = 1 - Math.pow(1 - this.rollProgress, 3);
    const spinMultiplier = 1 - easeOut;
    
    this.dice.forEach((die, index) => {
      // Spinning
      die.rotation.x += die.userData.angularVelocity.x * delta * spinMultiplier;
      die.rotation.y += die.userData.angularVelocity.y * delta * spinMultiplier;
      die.rotation.z += die.userData.angularVelocity.z * delta * spinMultiplier;
      
      // Bouncing
      const bounce = Math.sin(this.rollProgress * Math.PI * 3) * (1 - easeOut);
      die.position.y = this.restY + bounce * 0.5;
      
      // Slight horizontal movement
      const wobble = Math.sin(this.rollProgress * Math.PI * 5) * (1 - easeOut) * 0.1;
      die.position.x = (index * 0.8 - 0.4) + wobble;
    });
  }

  // Snap dice to show target values
  snapToValues() {
    // Rotation angles to show each face
    const rotations = {
      1: { x: 0, z: 0 },           // 1 is on +Y face by default
      2: { x: -Math.PI / 2, z: 0 }, // Rotate to show 2
      3: { x: 0, z: -Math.PI / 2 }, // Rotate to show 3
      4: { x: 0, z: Math.PI / 2 },  // Rotate to show 4
      5: { x: Math.PI / 2, z: 0 },  // Rotate to show 5
      6: { x: Math.PI, z: 0 }       // Rotate to show 6
    };
    
    this.dice.forEach((die, index) => {
      const value = this.targetValues[index];
      const rot = rotations[value];
      
      die.rotation.x = rot.x;
      die.rotation.y = 0;
      die.rotation.z = rot.z;
      die.position.y = this.restY;
      die.position.x = index * 0.8 - 0.4;
    });
  }

  // Show specific values instantly (no animation)
  showValues(value1, value2) {
    this.targetValues = [value1, value2];
    this.isRolling = false;
    this.snapToValues();
  }

  // Reset dice position
  reset() {
    this.isRolling = false;
    this.showValues(1, 1);
  }

  // Cleanup
  dispose() {
    this.dice.forEach(die => {
      this.scene.remove(die);
      die.geometry.dispose();
      die.material.forEach(m => {
        if (m.map) m.map.dispose();
        m.dispose();
      });
    });
    this.dice = [];
  }
}

export default DiceRenderer;
