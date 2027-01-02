// 3D Dice Renderer - toss, tumble, bounce and settle with the rolled face up

import * as THREE from 'three';
import eventBus from '../utils/EventBus.js';
import { BOARD_TOP_Y } from './boardLayout.js';
import { faceUpRotation } from './diceMath.js';

const DIE_SIZE = 0.3;
const BOUNCE_DURATION = 0.16;  // seconds per landing bounce
const BOUNCE_HEIGHT = 0.16;
const SETTLE_SPEED = 12;       // quaternion slerp rate while settling
const MAX_ROLL_TIME = 1.5;     // hard completion guard (seconds)
const DICE_FOCUS_HOLD = 0.5;   // seconds the chase cam lingers on the result

function randomUnitVector() {
  const v = new THREE.Vector3(
    Math.random() * 2 - 1,
    Math.random() * 2 - 1,
    Math.random() * 2 - 1
  );
  if (v.lengthSq() < 1e-6) v.set(0, 1, 0);
  return v.normalize();
}

export class DiceRenderer {
  constructor(scene) {
    this.scene = scene;
    this.dice = [];
    this.isRolling = false;
    this.rollTime = 0;
    this.targetValues = [1, 1];
    this.onRollComplete = null;
    // Seconds the dice stay in focus for the chase cam after settling
    this.focusHold = 0;
    // Resting height so the die's bottom sits on the printed board surface
    this.restY = BOARD_TOP_Y + 0.15;

    this.createDice();
  }

  createDice() {
    // Create two dice
    for (let i = 0; i < 2; i++) {
      const die = this.createDie();
      die.position.copy(this.baseRestPosition(i));
      die.name = `die-${i}`;
      this.dice.push(die);
      this.scene.add(die);
    }
  }

  baseRestPosition(index) {
    // Side by side in front of the board center
    return new THREE.Vector3(index * 0.8 - 0.4, this.restY, 2);
  }

  createDie() {
    // Create die geometry
    const geometry = new THREE.BoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE);

    // Create materials for each face with pips
    const materials = [];
    const faceValues = [3, 4, 1, 6, 2, 5]; // +X, -X, +Y, -Y, +Z, -Z (1 up at rest)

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

  // Start the toss animation
  roll(value1, value2, callback) {
    this.targetValues = [value1, value2];
    this.isRolling = true;
    this.rollTime = 0;
    this.onRollComplete = callback;

    this.dice.forEach((die, index) => {
      const rest = this.baseRestPosition(index);

      // Each throw arrives from a random direction and height
      const angle = Math.random() * Math.PI * 2;
      const reach = 0.9 + Math.random() * 0.5;
      const start = new THREE.Vector3(
        rest.x + Math.cos(angle) * reach,
        this.restY + 1.8 + Math.random() * 0.7,
        rest.z + Math.sin(angle) * reach
      );

      // Final orientation: rolled face up, plus a random yaw so the same
      // value does not always land in the same orientation
      const faceRot = faceUpRotation(this.targetValues[index]);
      const finalQuat = new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * Math.PI * 2)
        .multiply(new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(faceRot.axis[0], faceRot.axis[1], faceRot.axis[2]),
          faceRot.angle
        ));

      die.userData.animation = {
        phase: 'fly',
        t: 0,
        flyDuration: 0.5 + Math.random() * 0.12,
        start,
        rest,
        spinAxis: randomUnitVector(),
        spinSpeed: 16 + Math.random() * 10,
        finalQuat,
        bounced: false
      };

      die.position.copy(start);
      die.quaternion.setFromAxisAngle(randomUnitVector(), Math.random() * Math.PI);
    });

    eventBus.emit('dice:animationStarted');
  }

  // Tumble the die around its random spin axis
  spin(die, anim, delta, scale = 1) {
    const step = new THREE.Quaternion().setFromAxisAngle(
      anim.spinAxis, anim.spinSpeed * scale * delta
    );
    die.quaternion.multiply(step);
  }

  // Update the toss animation
  update(delta) {
    // Keep the post-roll dice focus alive for the chase cam
    if (this.focusHold > 0) {
      this.focusHold = Math.max(0, this.focusHold - delta);
    }

    if (!this.isRolling) return;

    this.rollTime += delta;
    let allSettled = true;

    this.dice.forEach(die => {
      const anim = die.userData.animation;
      if (!anim || anim.phase === 'done') return;
      allSettled = false;
      anim.t += delta;

      if (anim.phase === 'fly') {
        // Gravity-like fall onto the resting spot
        const p = Math.min(anim.t / anim.flyDuration, 1);
        die.position.x = anim.start.x + (anim.rest.x - anim.start.x) * p;
        die.position.z = anim.start.z + (anim.rest.z - anim.start.z) * p;
        die.position.y = anim.rest.y + (anim.start.y - anim.rest.y) * (1 - p * p);
        this.spin(die, anim, delta);

        if (p >= 1) {
          die.position.copy(anim.rest);
          if (!anim.bounced) {
            anim.bounced = true;
            anim.phase = 'bounce';
            anim.t = 0;
          } else {
            anim.phase = 'settle';
            anim.t = 0;
          }
        }
      } else if (anim.phase === 'bounce') {
        // One small landing hop with the tumble winding down
        const p = Math.min(anim.t / BOUNCE_DURATION, 1);
        die.position.y = anim.rest.y + Math.sin(p * Math.PI) * BOUNCE_HEIGHT;
        this.spin(die, anim, delta, 0.35);
        if (p >= 1) {
          die.position.y = anim.rest.y;
          anim.phase = 'settle';
          anim.t = 0;
        }
      } else if (anim.phase === 'settle') {
        // Roll the last wobble out and ease into the exact face-up pose
        die.quaternion.slerp(anim.finalQuat, 1 - Math.exp(-SETTLE_SPEED * delta));
        if (die.quaternion.angleTo(anim.finalQuat) < 0.01) {
          die.quaternion.copy(anim.finalQuat);
          die.position.copy(anim.rest);
          anim.phase = 'done';
        }
      }
    });

    if (allSettled || this.rollTime >= MAX_ROLL_TIME) {
      this.isRolling = false;
      this.focusHold = DICE_FOCUS_HOLD; // let the chase cam show the result
      this.snapToValues(); // exact final pose (also the watchdog path)

      if (this.onRollComplete) {
        this.onRollComplete();
        this.onRollComplete = null;
      }

      eventBus.emit('dice:animationComplete');
    }
  }

  /**
   * Framing point for the chase camera while the dice deserve the spotlight:
   * the midpoint between both dice while rolling, and for a short hold after
   * they settle. Null when the camera should follow the tokens instead.
   * @returns {THREE.Vector3|null}
   */
  getDiceFocus() {
    if (!this.isRolling && this.focusHold <= 0) return null;
    if (this.dice.length === 0) return null;
    const center = new THREE.Vector3();
    this.dice.forEach(die => center.add(die.position));
    center.divideScalar(this.dice.length);
    return center;
  }

  // Snap dice to show the rolled values (correct face up)
  snapToValues() {
    this.dice.forEach((die, index) => {
      const anim = die.userData.animation;
      const rest = anim?.rest || this.baseRestPosition(index);
      const faceRot = faceUpRotation(this.targetValues[index]);

      die.position.copy(rest);
      die.quaternion.setFromAxisAngle(
        new THREE.Vector3(faceRot.axis[0], faceRot.axis[1], faceRot.axis[2]),
        faceRot.angle
      );
      die.userData.animation = null;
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
