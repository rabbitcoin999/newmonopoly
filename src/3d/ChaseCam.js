// Chase camera - smoothly follows the current player's token while the free
// orbit camera stays one key press (or one popover click) away.
//
// In chase mode this class owns the camera: OrbitControls are disabled and
// the camera glides to a pose behind the token's direction of travel. In
// free mode OrbitControls own the camera exactly as before.

import * as THREE from 'three';
import eventBus from '../utils/EventBus.js';

export const CAMERA_MODES = {
  FREE: 'free',
  CHASE: 'chase'
};

const STORAGE_KEY = 'monopoly_camera_mode';

const FOLLOW_DISTANCE = 2.4;   // horizontal distance behind the token
const FOLLOW_HEIGHT = 1.5;     // camera height above the token
const MIN_CAMERA_Y = 0.55;     // never dip below the board surface
const POSITION_DAMPING = 4.5;  // how fast the camera glides to its pose
const LOOK_DAMPING = 7;        // how fast the look point catches the token
const IDLE_SPEED = 0.05;       // world units/s below which the token rests

export function getPreferredCameraMode(storage = null) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  try {
    return store?.getItem(STORAGE_KEY) === CAMERA_MODES.CHASE
      ? CAMERA_MODES.CHASE
      : CAMERA_MODES.FREE;
  } catch {
    return CAMERA_MODES.FREE;
  }
}

export function setPreferredCameraMode(mode, storage = null) {
  const normalized = mode === CAMERA_MODES.CHASE ? CAMERA_MODES.CHASE : CAMERA_MODES.FREE;
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  try {
    store?.setItem(STORAGE_KEY, normalized);
  } catch {
    // storage unavailable (private mode) - still apply for this session
  }
  eventBus.emit('camera:modeChanged', { mode: normalized });
  return normalized;
}

export class ChaseCam {
  constructor(camera, controls) {
    this.camera = camera;
    this.controls = controls;
    this.mode = getPreferredCameraMode();
    this.targetProvider = null;

    // Where the camera sits relative to the token. Starts in front of the
    // default overview so the first chase frame glides in naturally.
    this.camOffset = new THREE.Vector3(0, FOLLOW_HEIGHT, FOLLOW_DISTANCE);
    this.lastTargetPos = new THREE.Vector3();
    this.hasLastTargetPos = false;

    this.unsubscribe = eventBus.on('camera:modeChanged', ({ mode }) => {
      this.setMode(mode, { persist: false });
    });
    if (this.mode === CAMERA_MODES.CHASE) this.applyMode();
  }

  /** Register the callback returning the THREE.Object3D to follow (or null). */
  setTargetProvider(provider) {
    this.targetProvider = provider;
  }

  setMode(mode, { persist = true } = {}) {
    const normalized = mode === CAMERA_MODES.CHASE ? CAMERA_MODES.CHASE : CAMERA_MODES.FREE;
    const changed = normalized !== this.mode;
    this.mode = normalized;
    if (persist && changed) setPreferredCameraMode(normalized);
    this.applyMode();
    return this.mode;
  }

  toggleMode() {
    return this.setMode(
      this.mode === CAMERA_MODES.CHASE ? CAMERA_MODES.FREE : CAMERA_MODES.CHASE
    );
  }

  applyMode() {
    const chase = this.mode === CAMERA_MODES.CHASE;
    if (this.controls) {
      // OrbitControls own the camera in free mode; the chase cam otherwise
      this.controls.enabled = !chase;
      if (!chase) this.controls.update(); // re-sync orbit from the current pose
    }
    this.hasLastTargetPos = false;
  }

  /**
   * Per-frame chase update (called from the render loop, chase mode only).
   * @param {number} delta seconds since the last frame
   */
  update(delta) {
    if (this.mode !== CAMERA_MODES.CHASE) return;

    const target = this.targetProvider ? this.targetProvider() : null;
    if (!target) return; // nothing to follow - hold the current pose

    const dt = Math.min(Math.max(delta || 0, 0), 0.1); // clamp tab-back spikes
    const targetPos = target.position;

    // Track the token's velocity to sit behind its direction of travel
    const velocity = new THREE.Vector3();
    if (this.hasLastTargetPos) {
      velocity.subVectors(targetPos, this.lastTargetPos).divideScalar(Math.max(dt, 1e-4));
    }
    this.lastTargetPos.copy(targetPos);
    this.hasLastTargetPos = true;

    if (velocity.length() > IDLE_SPEED) {
      const flat = new THREE.Vector3(velocity.x, 0, velocity.z);
      if (flat.lengthSq() < 1e-6) flat.set(0, 0, 1);
      flat.normalize();
      this.camOffset.copy(flat).multiplyScalar(-FOLLOW_DISTANCE);
      this.camOffset.y = FOLLOW_HEIGHT;
    }
    // While the token rests, the offset stays where the walk left it - the
    // camera settles behind the piece and keeps watching it.

    const desired = new THREE.Vector3(
      targetPos.x + this.camOffset.x,
      Math.max(targetPos.y + this.camOffset.y, MIN_CAMERA_Y),
      targetPos.z + this.camOffset.z
    );
    this.camera.position.lerp(desired, 1 - Math.exp(-POSITION_DAMPING * dt));

    const lookPoint = new THREE.Vector3(
      targetPos.x, targetPos.y + 0.15, targetPos.z
    );
    if (this.controls) {
      this.controls.target.lerp(lookPoint, 1 - Math.exp(-LOOK_DAMPING * dt));
      this.camera.lookAt(this.controls.target);
    } else {
      this.camera.lookAt(lookPoint);
    }
  }

  dispose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }
}

export default ChaseCam;
