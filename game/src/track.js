// Starlight Speedway: a closed circuit defined by control points, smoothed with a
// Catmull-Rom spline and sampled into an arc-length table. Everything that needs to
// know "where am I on the lap" (progress, laps, AI steering, minimap) reads this table.

export const TRACK_WIDTH = 168;
export const WORLD = { w: 2760, h: 1860 };

// Control points run counter-clockwise; index 0 sits on the start/finish straight
// along the bottom of the world, heading east. The loop has a fast bottom straight,
// a sweeping right-hander, an S-bend across the top, a tight left hairpin on the
// west side and a downhill kink back onto the straight.
const CONTROL = [
  [950, 1520], [1520, 1520], [1930, 1400], [2220, 1120], [2300, 760],
  [1980, 470], [1540, 580], [1300, 300], [880, 250], [540, 420],
  [640, 770], [430, 1080], [450, 1360], [630, 1495],
];

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

const SAMPLES_PER_SEGMENT = 56;
export const centerline = [];
{
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i - 1 + n) % n], p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n], p3 = CONTROL[(i + 2) % n];
    for (let j = 0; j < SAMPLES_PER_SEGMENT; j++) {
      const [x, y] = catmull(p0, p1, p2, p3, j / SAMPLES_PER_SEGMENT);
      centerline.push({ x, y, s: 0, angle: 0, curve: 0 });
    }
  }
  // Arc lengths, headings and a curvature estimate (heading change per unit length,
  // smoothed) that the AI uses to brake for corners.
  let total = 0;
  const m = centerline.length;
  for (let i = 0; i < m; i++) {
    const a = centerline[i], b = centerline[(i + 1) % m];
    a.s = total;
    total += Math.hypot(b.x - a.x, b.y - a.y);
    a.angle = Math.atan2(b.y - a.y, b.x - a.x);
  }
  for (let i = 0; i < m; i++) {
    let turn = 0;
    for (let k = -6; k <= 6; k++) {
      const a = centerline[(i + k + m) % m].angle;
      const b = centerline[(i + k + 1 + m) % m].angle;
      let d = b - a;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      turn += d;
    }
    centerline[i].curve = Math.abs(turn);
  }
  centerline.totalLength = total;
}
export const TRACK_LENGTH = centerline.totalLength;
const N = centerline.length;

/** Point (and heading) at arc length s, offset laterally by `lat` (positive = right of travel). */
export function pointAt(s, lat = 0) {
  const wrapped = ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH;
  // Binary search the sample table.
  let lo = 0, hi = N - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (centerline[mid].s <= wrapped) lo = mid; else hi = mid - 1;
  }
  const a = centerline[lo], b = centerline[(lo + 1) % N];
  const segLen = ((b.s - a.s) + TRACK_LENGTH) % TRACK_LENGTH || 1;
  const t = Math.min(1, (wrapped - a.s) / segLen);
  const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
  const nx = -Math.sin(a.angle), ny = Math.cos(a.angle);
  return { x: x + nx * lat, y: y + ny * lat, angle: a.angle, curve: a.curve, index: lo };
}

/**
 * Nearest centerline sample to (x, y), searching a window around `hint` so a kart
 * that cuts across the infield cannot teleport its progress to a far-off stretch.
 * Returns arc length s, signed lateral offset and distance from the centerline.
 */
export function nearestOnTrack(x, y, hint = 0) {
  let best = hint, bestD2 = Infinity;
  for (let k = -70; k <= 70; k += 2) {
    const i = ((hint + k) % N + N) % N;
    const p = centerline[i];
    const d2 = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d2 < bestD2) { bestD2 = d2; best = i; }
  }
  for (let k = -2; k <= 2; k++) {
    const i = ((best + k) % N + N) % N;
    const p = centerline[i];
    const d2 = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d2 < bestD2) { bestD2 = d2; best = i; }
  }
  const p = centerline[best];
  const dx = x - p.x, dy = y - p.y;
  const along = dx * Math.cos(p.angle) + dy * Math.sin(p.angle);
  const lat = -dx * Math.sin(p.angle) + dy * Math.cos(p.angle);
  return { index: best, s: p.s + along, lat, dist: Math.hypot(dx, dy), angle: p.angle, curve: p.curve };
}

/** Signed shortest difference a-b along the loop, in (-L/2, L/2]. */
export function wrapDelta(a, b) {
  let d = a - b;
  while (d > TRACK_LENGTH / 2) d -= TRACK_LENGTH;
  while (d <= -TRACK_LENGTH / 2) d += TRACK_LENGTH;
  return d;
}

/** Sharpest curvature in the next stretch ahead of arc length s (AI braking). */
export function maxCurveAhead(s) {
  let worst = 0;
  for (const ahead of [60, 140, 230, 330]) {
    worst = Math.max(worst, pointAt(s + ahead).curve);
  }
  return worst;
}

// Checkpoint fractions of a lap. Progress is accumulated from clamped per-frame
// deltas (see main.js), so these are informational: they mark where item rows and
// sector splits sit, and document that a lap must pass every quarter of the loop.
export const CHECKPOINT_FRACTIONS = [0.25, 0.5, 0.75, 1.0];

/** Deterministic RNG so scenery and screenshot staging are stable. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
