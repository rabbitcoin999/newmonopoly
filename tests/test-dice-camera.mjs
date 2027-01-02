// Headless tests for the dice face math and the chase camera.
// diceMath is pure; ChaseCam runs against real three.js math objects with a
// stubbed OrbitControls - no DOM and no WebGL.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DIE_FACE_VALUES, faceUpRotation, rotateVector } from '../src/3d/diceMath.js';
import {
  ChaseCam,
  CAMERA_MODES,
  getPreferredCameraMode,
  setPreferredCameraMode
} from '../src/3d/ChaseCam.js';
import eventBus from '../src/utils/EventBus.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

const closeTo = (v, target, eps = 1e-6) =>
  Math.abs(v - target) <= eps;

// === Dice face math ==========================================================

console.log('--- dice face math ---');

check('six faces defined', DIE_FACE_VALUES.length === 6);
check('opposite faces sum to 7',
  DIE_FACE_VALUES[0] + DIE_FACE_VALUES[1] === 7 &&
  DIE_FACE_VALUES[2] + DIE_FACE_VALUES[3] === 7 &&
  DIE_FACE_VALUES[4] + DIE_FACE_VALUES[5] === 7);
check('1 is up at rest (+Y slot)', DIE_FACE_VALUES[2] === 1);

const UP = [0, 1, 0];
for (let value = 1; value <= 6; value++) {
  const rotation = faceUpRotation(value);
  // The face normal for `value`, rotated by the mapping, must point up
  const slot = DIE_FACE_VALUES.indexOf(value);
  const normals = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]
  ];
  const rotated = rotateVector(normals[slot], rotation);
  check(`face ${value} ends up pointing +Y`,
    closeTo(rotated[0], 0, 1e-9) && closeTo(rotated[1], 1, 1e-9) && closeTo(rotated[2], 0, 1e-9));
  // ...and stays a unit rotation axis
  const axisLength = Math.hypot(...rotation.axis);
  check(`face ${value} axis is unit length`,
    closeTo(axisLength, 1, 1e-9) || closeTo(axisLength, 0, 1e-9));
}

check('1 needs no rotation', faceUpRotation(1).angle === 0);
check('6 is a half turn', closeTo(faceUpRotation(6).angle, Math.PI));
check('invalid value falls back to identity', faceUpRotation(9).angle === 0);

// === Chase cam ===============================================================

console.log('--- chase camera ---');

function makeFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key)
  };
}

function makeCameraRig() {
  const camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 200);
  camera.position.set(0, 11, 7.8);
  camera.lookAt(0, 0, 0);
  const controls = {
    target: new THREE.Vector3(0, 0.15, 0.2),
    enabled: true,
    updates: 0,
    update() { this.updates++; }
  };
  const token = { position: new THREE.Vector3(0, 0.2, 0) };
  const cam = new ChaseCam(camera, controls);
  cam.setTargetProvider(() => token);
  return { camera, controls, token, cam };
}

{
  // Persistence + events
  const storage = makeFakeStorage();
  const modes = [];
  const unsub = eventBus.on('camera:modeChanged', ({ mode }) => modes.push(mode));
  try {
    check('default camera mode is free', getPreferredCameraMode(storage) === CAMERA_MODES.FREE);
    const applied = setPreferredCameraMode('chase', storage);
    check('setPreferredCameraMode returns the normalized mode', applied === CAMERA_MODES.CHASE);
    check('chase mode persists', getPreferredCameraMode(storage) === CAMERA_MODES.CHASE);
    check('mode change is announced', modes[modes.length - 1] === CAMERA_MODES.CHASE);
    setPreferredCameraMode('nonsense', storage);
    check('unknown mode normalizes to free', getPreferredCameraMode(storage) === CAMERA_MODES.FREE);
  } finally {
    unsub();
  }
}

{
  // Chase mode owns the camera and glides to the token
  const { camera, controls, token, cam } = makeCameraRig();
  cam.setMode(CAMERA_MODES.CHASE, { persist: false });

  check('chase mode disables orbit controls', controls.enabled === false);

  // Converge onto a resting token
  for (let i = 0; i < 90; i++) cam.update(1 / 60);
  const distance = camera.position.distanceTo(token.position);
  check('camera settles at a follow distance behind the token',
    distance > 1.5 && distance < 4.5);
  check('camera looks at the token',
    controls.target.distanceTo(token.position) < 0.35);

  // Follow a walk along +X: the camera must end up BEHIND the movement
  for (let step = 0; step < 40; step++) {
    token.position.x += 0.12; // ~7.2 units/s walk
    cam.update(1 / 60);
  }
  check('camera sits behind the direction of travel',
    camera.position.x < token.position.x);
  check('camera look point trails the walk slightly',
    controls.target.x < token.position.x &&
    token.position.x - controls.target.x < 2);
  // ...and converges once the token stops
  for (let i = 0; i < 90; i++) cam.update(1 / 60);
  check('camera converges on the resting token',
    controls.target.distanceTo(token.position) < 0.3);

  // Back to free: controls re-enabled and driven again
  cam.setMode(CAMERA_MODES.FREE, { persist: false });
  check('free mode re-enables orbit controls', controls.enabled === true);
  const posBefore = camera.position.clone();
  token.position.set(5, 0.2, 5);
  cam.update(1 / 60);
  check('free mode ignores the chase update',
    camera.position.equals(posBefore) && controls.updates > 0);
  cam.dispose();
}

{
  // Missing target and toggling never crash
  const { camera, controls, cam } = makeCameraRig();
  cam.setTargetProvider(() => null);
  cam.setMode(CAMERA_MODES.CHASE, { persist: false });
  camera.position.set(3, 2, 4);
  cam.update(1 / 60);
  check('no target holds the pose', camera.position.x === 3);
  const mode = cam.toggleMode();
  check('toggle switches to free', mode === CAMERA_MODES.FREE && controls.enabled === true);
  cam.dispose();
}

{
  // Switching back to free restores the exact free-camera pose
  const { camera, controls, token, cam } = makeCameraRig();
  const savedPosition = new THREE.Vector3(4.2, 9.1, -3.3);
  const savedTarget = new THREE.Vector3(1.5, 0.15, 0.4);
  camera.position.copy(savedPosition);
  controls.target.copy(savedTarget);

  cam.setMode(CAMERA_MODES.CHASE, { persist: false });
  for (let i = 0; i < 90; i++) cam.update(1 / 60); // chase pulls the camera away
  check('chase actually moved the camera away from the saved pose',
    camera.position.distanceTo(savedPosition) > 0.5);

  cam.setMode(CAMERA_MODES.FREE, { persist: false });
  check('free mode restores the saved camera position',
    camera.position.distanceTo(savedPosition) < 1e-6);
  check('free mode restores the saved orbit target',
    controls.target.distanceTo(savedTarget) < 1e-6);

  // And a second cycle saves/restores again from the restored pose
  cam.setMode(CAMERA_MODES.CHASE, { persist: false });
  for (let i = 0; i < 30; i++) cam.update(1 / 60);
  cam.setMode(CAMERA_MODES.FREE, { persist: false });
  check('repeated toggles keep restoring the free pose',
    camera.position.distanceTo(savedPosition) < 1e-6);
  cam.dispose();
}

{
  // A game that loads straight into chase mode returns to the default
  // overview when switching to free (nothing was saved)
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = makeFakeStorage({ monopoly_camera_mode: 'chase' });
  try {
    const camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 200);
    camera.position.set(3, 3, 3);
    const controls = { target: new THREE.Vector3(1, 1, 1), enabled: true, update() {} };
    const token = { position: new THREE.Vector3(0, 0.2, 0) };
    const cam = new ChaseCam(camera, controls);
    cam.setTargetProvider(() => token);

    check('fresh session honours the persisted chase mode', cam.mode === CAMERA_MODES.CHASE);
    cam.setMode(CAMERA_MODES.FREE, { persist: false });
    check('free falls back to the default overview position',
      camera.position.distanceTo(new THREE.Vector3(0, 11, 7.8)) < 1e-6);
    check('free falls back to the default overview target',
      controls.target.distanceTo(new THREE.Vector3(0, 0.15, 0.2)) < 1e-6);
    cam.dispose();
  } finally {
    globalThis.localStorage = previousStorage;
  }
}

{
  // While the dice roll the camera frames them, then resumes the token
  const { camera, controls, token, cam } = makeCameraRig();
  const diceCenter = new THREE.Vector3(0, 0.26, 2);
  let diceActive = false;
  cam.setMode(CAMERA_MODES.CHASE, { persist: false });
  cam.setDiceFocusProvider(() => (diceActive ? diceCenter.clone() : null));

  // Let the chase settle on the token first
  for (let i = 0; i < 90; i++) cam.update(1 / 60);
  const beforeDice = controls.target.clone();

  diceActive = true;
  for (let i = 0; i < 90; i++) cam.update(1 / 60);
  const distanceToDice = camera.position.distanceTo(diceCenter);
  check('dice focus pulls the camera in close to the dice',
    distanceToDice > 1.2 && distanceToDice < 2.6);
  check('dice focus aims the view at the dice',
    controls.target.distanceTo(diceCenter) < 0.3);
  check('dice focus moved the view away from the token',
    controls.target.distanceTo(beforeDice) > 0.5);

  diceActive = false; // roll over + hold elapsed
  for (let i = 0; i < 90; i++) cam.update(1 / 60);
  check('camera resumes following the token after the dice',
    controls.target.distanceTo(token.position) < 0.3);
  cam.dispose();
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
