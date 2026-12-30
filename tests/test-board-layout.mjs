// Headless tests for the shared board layout math and graphics presets
import {
  SPACE_LAYOUT,
  BOARD_SIZE,
  HALF_BOARD,
  RING_DEPTH,
  CORNER_SIZE,
  COLOR_BAND_DEPTH,
  INNER_HALF,
  EDGE_PITCH,
  HOUSE_LOCAL_Y,
  SIGN_LOCAL_Y,
  spaceLocalToWorld,
  getHouseAnchor,
  getSignAnchor,
  getTokenSlotOffset
} from '../src/3d/boardLayout.js';
import { BOARD_SPACES, SPACE_TYPES } from '../src/core/Board.js';
import {
  QUALITY_PRESETS,
  QUALITY_ORDER,
  DEFAULT_QUALITY,
  getQualityId,
  setQuality
} from '../src/3d/GraphicsQuality.js';
import eventBus from '../src/utils/EventBus.js';
import { PLAYER_COLORS, getPlayerColor } from '../src/utils/Constants.js';

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// --- Layout counts & coverage ---
check('layout has 40 spaces', SPACE_LAYOUT.length === 40);
check('every space has position data', SPACE_LAYOUT.every(s =>
  Number.isFinite(s.x) && Number.isFinite(s.z) && s.width > 0 && s.depth > 0
));
check('9 edge spaces + 2 corners span the board side',
  near(EDGE_PITCH * 9 + CORNER_SIZE * 2, BOARD_SIZE, 1e-9));
check('corners are square 1.2 x 1.2', SPACE_LAYOUT
  .filter(s => s.isCorner)
  .every(s => s.width === CORNER_SIZE && s.depth === CORNER_SIZE));
check('edge spaces are 9 per side', SPACE_LAYOUT.filter(s => !s.isCorner).length === 36);
check('inner arena ±3.8', near(INNER_HALF, 3.8, 1e-9));

// All space extents stay inside the board and don't overlap adjacent spaces
function spaceCorners(space) {
  const dx = space.width / 2;
  const dz = space.depth / 2;
  return [
    spaceLocalToWorld(space, -dx, -dz),
    spaceLocalToWorld(space, dx, -dz),
    spaceLocalToWorld(space, dx, dz),
    spaceLocalToWorld(space, -dx, dz)
  ];
}
let boundsOk = true;
let areaSum = 0;
for (const s of SPACE_LAYOUT) {
  areaSum += s.width * s.depth;
  for (const c of spaceCorners(s)) {
    if (Math.abs(c.x) > HALF_BOARD + 1e-9 || Math.abs(c.z) > HALF_BOARD + 1e-9) boundsOk = false;
  }
}
check('all space corners within ±5 board bounds', boundsOk);
check('total space area equals ring area (100 - 7.6²)',
  near(areaSum, BOARD_SIZE * BOARD_SIZE - (2 * INNER_HALF) * (2 * INNER_HALF), 1e-6));

// Local frame orthonormality & orientation per side
const frames = {
  bottom: { right: [1, 0], down: [0, 1] },
  left: { right: [0, 1], down: [-1, 0] },
  top: { right: [-1, 0], down: [0, -1] },
  right: { right: [0, -1], down: [1, 0] }
};
const sideOf = i => (i >= 1 && i <= 9) ? 'bottom'
  : (i >= 11 && i <= 19) ? 'left'
  : (i >= 21 && i <= 29) ? 'top' : 'right';
let framesOk = true;
let yawOk = true;
for (let i = 1; i <= 39; i++) {
  if (i % 10 === 0) continue;
  const s = SPACE_LAYOUT[i];
  const f = frames[sideOf(i)];
  if (s.right.x !== f.right[0] || s.right.z !== f.right[1] ||
      s.down.x !== f.down[0] || s.down.z !== f.down[1]) framesOk = false;
  // yaw must rotate local +x onto right and local +z onto down
  const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
  if (!near(rx, s.right.x) || !near(rz, s.right.z) ||
      !near(fx, s.down.x) || !near(fz, s.down.z)) yawOk = false;
}
check('edge frames match board sides', framesOk);
check('yaw maps local +x/+z to right/down', yawOk);

// Corners follow the expected frames
check('corner 0 GO reads from bottom', SPACE_LAYOUT[0].right.x === 1 && SPACE_LAYOUT[0].down.z === 1);
check('corner 10 Jail reads from left', SPACE_LAYOUT[10].right.z === 1 && SPACE_LAYOUT[10].down.x === -1);
check('corner 20 Free Parking reads from top', SPACE_LAYOUT[20].right.x === -1 && SPACE_LAYOUT[20].down.z === -1);
check('corner 30 Go To Jail reads from right', SPACE_LAYOUT[30].right.z === -1 && SPACE_LAYOUT[30].down.x === 1);

// Houses sit on the inner color band; signs sit on the outer edge
const houseY = -(RING_DEPTH / 2 - COLOR_BAND_DEPTH / 2);
check('HOUSE_LOCAL_Y is on color band', near(HOUSE_LOCAL_Y, houseY));
check('SIGN_LOCAL_Y is on outer edge', SIGN_LOCAL_Y > 0 && SIGN_LOCAL_Y < RING_DEPTH / 2);
check('bottom house anchors on z=3.92', near(getHouseAnchor(1).z, 4.4 + HOUSE_LOCAL_Y));
check('top house anchors on z=-3.92', near(getHouseAnchor(21).z, -4.4 - HOUSE_LOCAL_Y));
check('left house anchors on x=-3.92', near(getHouseAnchor(11).x, -4.4 - HOUSE_LOCAL_Y));
check('right house anchors on x=3.92', near(getHouseAnchor(31).x, 4.4 + HOUSE_LOCAL_Y));
check('bottom sign anchor outer edge z=4.78', near(getSignAnchor(5).z, 4.4 + SIGN_LOCAL_Y));
check('top sign anchor outer edge z=-4.78', near(getSignAnchor(25).z, -4.4 - SIGN_LOCAL_Y));

// Every property has a valid house anchor within its space width
const propertyIndices = BOARD_SPACES
  .filter(s => s.type === SPACE_TYPES.PROPERTY)
  .map(s => s.position);
check('22 property spaces', propertyIndices.length === 22);
let anchorsFit = true;
for (const i of propertyIndices) {
  const s = SPACE_LAYOUT[i];
  // 4 houses span 3*0.17 + 0.115 = 0.625 -> half 0.3125; hotel half 0.13
  if (s.width / 2 < 0.3125 + 0.01) anchorsFit = false;
  const anchor = getHouseAnchor(i, 0);
  const local = spaceLocalToWorld(s, 0, HOUSE_LOCAL_Y);
  if (!near(anchor.x, local.x) || !near(anchor.z, local.z)) anchorsFit = false;
}
check('houses/hotel fit inside every property space', anchorsFit);

// Token slots: at most 6 per space and each slot's nearest space is its own
function nearestSpace(x, z) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < SPACE_LAYOUT.length; i++) {
    const s = SPACE_LAYOUT[i];
    const d = (s.x - x) ** 2 + (s.z - z) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
let slotsOk = true;
for (let i = 0; i < 40; i++) {
  for (let total = 1; total <= 6; total++) {
    const seen = new Set();
    for (let t = 0; t < total; t++) {
      const off = getTokenSlotOffset(i, t, total);
      const x = SPACE_LAYOUT[i].x + off.x;
      const z = SPACE_LAYOUT[i].z + off.z;
      if (nearestSpace(x, z) !== i) slotsOk = false;
      const key = `${off.x.toFixed(3)},${off.z.toFixed(3)}`;
      if (seen.has(key)) slotsOk = false;
      seen.add(key);
    }
  }
}
check('token slots stay inside their space and never stack', slotsOk);

// --- Player colors ---
check('six distinct player colors', PLAYER_COLORS.length === 6 &&
  new Set(PLAYER_COLORS.map(c => c.hex)).size === 6);
check('getPlayerColor wraps safely', getPlayerColor(6).hex === PLAYER_COLORS[0].hex &&
  getPlayerColor(-1).hex === PLAYER_COLORS[5].hex);

// --- Graphics presets ---
check('quality presets ordered', QUALITY_ORDER.join(',') === 'performance,balanced,high');
check('default quality is balanced', DEFAULT_QUALITY === 'balanced' &&
  QUALITY_PRESETS[DEFAULT_QUALITY].pixelRatioCap === 1.5);
check('performance disables shadows/env', !QUALITY_PRESETS.performance.shadows &&
  !QUALITY_PRESETS.performance.environment);
check('high uses 2048 shadows and 2x cap', QUALITY_PRESETS.high.shadowMapSize === 2048 &&
  QUALITY_PRESETS.high.pixelRatioCap === 2);
check('balanced uses 1024 shadows', QUALITY_PRESETS.balanced.shadowMapSize === 1024);
check('node has no stored quality -> default', getQualityId() === 'balanced');
check('setQuality rejects unknown', setQuality('ultra') === null);
let received = null;
const unsub = eventBus.on('graphics:qualityChanged', d => { received = d; });
const ret = setQuality('high');
unsub();
check('setQuality emits graphics:qualityChanged', received && received.id === 'high' && ret === QUALITY_PRESETS.high);
setQuality('balanced');

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
