// Pure dice face math - no DOM and no three.js, so it can be unit tested
// headless. DiceRenderer builds its visuals from this.

// Which face value is printed on each material slot of a BoxGeometry, in
// three.js material order: +X, -X, +Y, -Y, +Z, -Z.
// A western die: opposite faces sum to 7 and the 1 sits on top (+Y) at rest.
export const DIE_FACE_VALUES = [3, 4, 1, 6, 2, 5];

const FACE_NORMALS = [
  [1, 0, 0],   // +X
  [-1, 0, 0],  // -X
  [0, 1, 0],   // +Y
  [0, -1, 0],  // -Y
  [0, 0, 1],   // +Z
  [0, 0, -1]   // -Z
];

/**
 * Axis + angle that rotates a die so the face `value` points up (+Y).
 * The identity rotation shows the 1, matching DIE_FACE_VALUES.
 * @param {number} value 1-6
 * @returns {{axis: number[], angle: number}}
 */
export function faceUpRotation(value) {
  const index = DIE_FACE_VALUES.indexOf(value);
  if (index === -1) return { axis: [0, 1, 0], angle: 0 };

  const normal = FACE_NORMALS[index];
  // Axis = normal x up; angle = angle between normal and up.
  const axis = [
    normal[1] * 0 - normal[2] * 1,
    normal[2] * 0 - normal[0] * 0,
    normal[0] * 1 - normal[1] * 0
  ];
  const length = Math.hypot(axis[0], axis[1], axis[2]);
  const dot = normal[1]; // normal . (0,1,0)

  if (length < 1e-6) {
    // Normal is parallel to up: either already up (identity) or directly
    // down (flip half a turn around any horizontal axis).
    if (dot < 0) return { axis: [1, 0, 0], angle: Math.PI };
    return { axis: [0, 1, 0], angle: 0 };
  }

  return {
    axis: [axis[0] / length, axis[1] / length, axis[2] / length],
    angle: Math.acos(Math.min(1, Math.max(-1, dot)))
  };
}

/**
 * Rotate a direction vector around an axis by an angle (Rodrigues formula) -
 * used by tests to verify the face-up mapping.
 * @param {number[]} v direction to rotate
 * @param {{axis: number[], angle: number}} rotation
 * @returns {number[]}
 */
export function rotateVector(v, { axis, angle }) {
  const [kx, ky, kz] = axis;
  const [vx, vy, vz] = v;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dot = kx * vx + ky * vy + kz * vz;
  const cross = [
    ky * vz - kz * vy,
    kz * vx - kx * vz,
    kx * vy - ky * vx
  ];
  return [
    vx * cos + cross[0] * sin + kx * dot * (1 - cos),
    vy * cos + cross[1] * sin + ky * dot * (1 - cos),
    vz * cos + cross[2] * sin + kz * dot * (1 - cos)
  ];
}
