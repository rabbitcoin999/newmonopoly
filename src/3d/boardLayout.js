// Shared board geometry: the single source of truth for where every space,
// property color band, house/hotel slot, token and ownership sign lives.
// Pure math (no Three.js import) so it can be unit-tested in Node.

export const BOARD_SIZE = 10;
export const HALF_BOARD = BOARD_SIZE / 2;          // 5
export const RING_DEPTH = 1.2;                     // outer ring width (corners + spaces)
export const CORNER_SIZE = RING_DEPTH;
export const COLOR_BAND_DEPTH = 0.24;              // printed property colour bar
export const INNER_HALF = HALF_BOARD - RING_DEPTH; // 3.8 - inner playing arena edge
export const CORNER_CENTER = HALF_BOARD - RING_DEPTH / 2; // 4.4
export const EDGE_PITCH = (BOARD_SIZE - RING_DEPTH * 2) / 9; // 0.8444...
export const BOARD_TOP_Y = 0.11;                   // printed surface height
export const TOKEN_Y = 0.2;                        // token resting centre height
export const HOUSE_LOCAL_Y = -(RING_DEPTH / 2 - COLOR_BAND_DEPTH / 2); // on colour band
export const SIGN_LOCAL_Y = RING_DEPTH / 2 - 0.22; // near outer edge, clear of tokens

// Text / local frame orientation per side.
// right = direction of local +x along the space width, down = local +y pointing
// OUTWARD from the board centre. "up" for upright text is therefore -down.
const SIDE_FRAMES = {
  bottom: { right: { x: 1, z: 0 }, down: { x: 0, z: 1 } },
  left:   { right: { x: 0, z: 1 }, down: { x: -1, z: 0 } },
  top:    { right: { x: -1, z: 0 }, down: { x: 0, z: -1 } },
  right:  { right: { x: 0, z: -1 }, down: { x: 1, z: 0 } }
};

function makeSpace(index, x, z, width, depth, frame, isCorner) {
  const right = { ...frame.right };
  const down = { ...frame.down };
  // Yaw so a group's local +x maps to `right` and local +z maps to `down`.
  const yaw = Math.atan2(-right.z, right.x);
  return {
    index, x, z, width, depth, isCorner,
    right, down,
    inward: { x: -down.x, z: -down.z },
    rotation: yaw,
    yaw
  };
}

function buildLayout() {
  const layout = new Array(40);
  const half = EDGE_PITCH / 2;

  // Corner 0: GO (bottom-right) - reads from the bottom side
  layout[0] = makeSpace(0, CORNER_CENTER, CORNER_CENTER, CORNER_SIZE, CORNER_SIZE, SIDE_FRAMES.bottom, true);

  // 1..9 bottom edge, right to left
  for (let i = 1; i <= 9; i++) {
    const x = INNER_HALF - (i - 0.5) * EDGE_PITCH;
    layout[i] = makeSpace(i, x, CORNER_CENTER, EDGE_PITCH, RING_DEPTH, SIDE_FRAMES.bottom, false);
  }

  // Corner 10: Jail (bottom-left) - reads from the left side
  layout[10] = makeSpace(10, -CORNER_CENTER, CORNER_CENTER, CORNER_SIZE, CORNER_SIZE, SIDE_FRAMES.left, true);

  // 11..19 left edge, bottom to top
  for (let i = 11; i <= 19; i++) {
    const z = INNER_HALF - (i - 11 + 0.5) * EDGE_PITCH;
    layout[i] = makeSpace(i, -CORNER_CENTER, z, EDGE_PITCH, RING_DEPTH, SIDE_FRAMES.left, false);
  }

  // Corner 20: Free Parking (top-left) - reads from the top side
  layout[20] = makeSpace(20, -CORNER_CENTER, -CORNER_CENTER, CORNER_SIZE, CORNER_SIZE, SIDE_FRAMES.top, true);

  // 21..29 top edge, left to right
  for (let i = 21; i <= 29; i++) {
    const x = -INNER_HALF + (i - 21 + 0.5) * EDGE_PITCH;
    layout[i] = makeSpace(i, x, -CORNER_CENTER, EDGE_PITCH, RING_DEPTH, SIDE_FRAMES.top, false);
  }

  // Corner 30: Go To Jail (top-right) - reads from the right side
  layout[30] = makeSpace(30, CORNER_CENTER, -CORNER_CENTER, CORNER_SIZE, CORNER_SIZE, SIDE_FRAMES.right, true);

  // 31..39 right edge, top to bottom
  for (let i = 31; i <= 39; i++) {
    const z = -INNER_HALF + (i - 31 + 0.5) * EDGE_PITCH;
    layout[i] = makeSpace(i, CORNER_CENTER, z, EDGE_PITCH, RING_DEPTH, SIDE_FRAMES.right, false);
  }

  // Unused var guard (kept for clarity of pitch math)
  void half;
  return layout;
}

export const SPACE_LAYOUT = buildLayout();

// Convert local space coordinates (lx along `right`, ly along `down`) to world XZ.
export function spaceLocalToWorld(space, lx, ly) {
  return {
    x: space.x + lx * space.right.x + ly * space.down.x,
    z: space.z + lx * space.right.z + ly * space.down.z
  };
}

// World XZ of the colour-band anchor (where houses/hotels go) for a space.
export function getHouseAnchor(spaceIndex, offsetAlong = 0) {
  const space = SPACE_LAYOUT[spaceIndex];
  const pos = spaceLocalToWorld(space, offsetAlong, HOUSE_LOCAL_Y);
  return { x: pos.x, z: pos.z, yaw: space.yaw, width: space.width };
}

// World XZ where the billboard ownership sign is anchored.
export function getSignAnchor(spaceIndex) {
  const space = SPACE_LAYOUT[spaceIndex];
  const pos = spaceLocalToWorld(space, 0, SIGN_LOCAL_Y);
  return { x: pos.x, z: pos.z, yaw: space.yaw };
}

// Token slot offsets (local x along the space width, y outward) so up to six
// tokens fit on one space without stacking.
const TOKEN_SLOTS = {
  1: [[0, 0]],
  2: [[-0.17, 0], [0.17, 0]],
  3: [[-0.22, 0], [0, 0], [0.22, 0]],
  4: [[-0.16, -0.14], [-0.16, 0.14], [0.16, -0.14], [0.16, 0.14]],
  5: [[-0.22, -0.13], [0, -0.13], [0.22, -0.13], [-0.11, 0.13], [0.11, 0.13]],
  6: [[-0.22, -0.13], [0, -0.13], [0.22, -0.13], [-0.22, 0.13], [0, 0.13], [0.22, 0.13]]
};

export function getTokenSlotOffset(spaceIndex, tokenIndex, totalTokens) {
  const slots = TOKEN_SLOTS[Math.max(1, Math.min(6, totalTokens))];
  if (!slots) return { x: 0, z: 0 };
  const slot = slots[tokenIndex % slots.length];
  const space = SPACE_LAYOUT[spaceIndex];
  const dx = slot[0] * space.right.x + slot[1] * space.down.x;
  const dz = slot[0] * space.right.z + slot[1] * space.down.z;
  return { x: dx, z: dz };
}
