import type { PathXZ, SiteContext } from "@/game/render/mainland/types";

/**
 * Fabricated site for the castle / market-town dev page: a cone-ish castle
 * hill (summit plateau at (60, −552)), a market square at (0, 300) on the
 * flat, an east–west road through the town and an ~860 m winding climb to a
 * summit loop. Terrain is carved to the roads like the real foundation will.
 */

export const SQUARE = { x: 0, z: 300 };
export const SUMMIT = { x: 60, z: -552 };
export const LOOP_R = 30;

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function rawHeight(x: number, z: number) {
  const r = Math.hypot(x - SUMMIT.x, z - SUMMIT.z);
  const t = clamp((r - 52) / 800, 0, 1);
  const hill = 85 * (1 - (0.7 * t + 0.3 * smooth(t)));
  const roll = 1.8 * Math.sin(x / 90) * Math.cos(z / 110) + 1.2 * Math.sin((x + z) / 47);
  const flat = clamp(Math.hypot(x - SQUARE.x, z - SQUARE.z) / 140 - 0.5, 0, 1);
  return 8 + hill + roll * flat * (1 - smooth(1 - t));
}

/** Centripetal-ish Catmull-Rom resample of control points every `step` m. */
function spline(ctrl: [number, number][], step = 3): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  const P = [ctrl[0], ...ctrl, ctrl[ctrl.length - 1]];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(2, Math.ceil(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0[0], p1[0], p2[0], p3[0]), z: f(p0[1], p1[1], p2[1], p3[1]) });
    }
  }
  const last = ctrl[ctrl.length - 1];
  out.push({ x: last[0], z: last[1] });
  return out;
}

const ROAD_A = spline([
  [-520, 340],
  [-300, 334],
  [-150, 334],
  [-40, 332],
  [40, 332],
  [160, 334],
  [300, 334],
  [520, 350],
]);

const CLIMB_XZ = spline([
  [38, 332],
  [40, 290],
  [40, 262],
  [26, 215],
  [40, 150],
  [22, 60],
  [-28, -36],
  [0, -150],
  [58, -250],
  [40, -350],
  [70, -440],
  [62, -505],
  [SUMMIT.x, SUMMIT.z + LOOP_R],
]);

const LOOP_XZ = Array.from({ length: 64 }, (_, i) => {
  const a = Math.PI / 2 + (i / 64) * Math.PI * 2;
  return { x: SUMMIT.x + Math.cos(a) * LOOP_R, z: SUMMIT.z + Math.sin(a) * LOOP_R };
});

// Road elevations: raw terrain along the line, lightly smoothed.
function elevate(pts: { x: number; z: number }[], closed = false): { x: number; y: number; z: number }[] {
  const ys = pts.map((p) => rawHeight(p.x, p.z));
  for (let pass = 0; pass < 6; pass++) {
    const c = ys.slice();
    for (let i = 0; i < ys.length; i++) {
      const a = closed ? (i - 1 + ys.length) % ys.length : Math.max(0, i - 1);
      const b = closed ? (i + 1) % ys.length : Math.min(ys.length - 1, i + 1);
      ys[i] = (c[a] + c[i] * 2 + c[b]) / 4;
    }
  }
  if (closed) {
    const m = Math.max(...ys);
    for (let i = 0; i < ys.length; i++) ys[i] = m;
  }
  return pts.map((p, i) => ({ x: p.x, y: ys[i], z: p.z }));
}

export const ROAD_TOWN: PathXZ = elevate(ROAD_A);
export const CLIMB: PathXZ = elevate(CLIMB_XZ);
export const LOOP: PathXZ = elevate(LOOP_XZ, true);

// ---------------------------------------------------------------- carving grid

const X0 = -560;
const Z0 = -700;
const CELL = 2;
const NX = 560;
const NZ = 560;
const carveY = new Float32Array(NX * NZ).fill(NaN);
const carveD = new Float32Array(NX * NZ).fill(1e9);
const CARVE_IN = 6.2; // flat to the road edge + shoulder
const CARVE_OUT = 16; // blend back to the hill

function stamp(path: PathXZ) {
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i];
    const b = path[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(len / 1));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      const y = a.y! + (b.y! - a.y!) * t;
      const ci = Math.floor((x - X0) / CELL);
      const cj = Math.floor((z - Z0) / CELL);
      const R = Math.ceil(CARVE_OUT / CELL) + 1;
      for (let dj = -R; dj <= R; dj++) {
        for (let di = -R; di <= R; di++) {
          const ii = ci + di;
          const jj = cj + dj;
          if (ii < 0 || jj < 0 || ii >= NX || jj >= NZ) continue;
          const px = X0 + (ii + 0.5) * CELL;
          const pz = Z0 + (jj + 0.5) * CELL;
          const d = Math.hypot(px - x, pz - z);
          const idx = jj * NX + ii;
          if (d < carveD[idx]) {
            carveD[idx] = d;
            carveY[idx] = y;
          }
        }
      }
    }
  }
}
stamp(ROAD_TOWN);
stamp(CLIMB);
stamp(LOOP);

function carved(x: number, z: number) {
  const raw = rawHeight(x, z);
  const fi = (x - X0) / CELL - 0.5;
  const fj = (z - Z0) / CELL - 0.5;
  const i = Math.floor(fi);
  const j = Math.floor(fj);
  if (i < 0 || j < 0 || i + 1 >= NX || j + 1 >= NZ) return raw;
  const u = fi - i;
  const v = fj - j;
  let acc = 0;
  for (const [di, dj, w] of [
    [0, 0, (1 - u) * (1 - v)],
    [1, 0, u * (1 - v)],
    [0, 1, (1 - u) * v],
    [1, 1, u * v],
  ] as const) {
    const idx = (j + dj) * NX + (i + di);
    const d = carveD[idx];
    const h = d > CARVE_OUT ? raw : (() => {
      const k = d <= CARVE_IN ? 1 : 1 - smooth((d - CARVE_IN) / (CARVE_OUT - CARVE_IN));
      return raw + (carveY[idx] - 0.02 - raw) * k;
    })();
    acc += h * w;
  }
  // Summit plateau: flatten the courtyard.
  const rs = Math.hypot(x - SUMMIT.x, z - SUMMIT.z);
  if (rs < 64) {
    const k = rs < 54 ? 1 : 1 - smooth((rs - 54) / 10);
    acc += ((LOOP[0].y ?? acc) - 0.02 - acc) * k;
  }
  // Market square: flat.
  const dx = Math.abs(x - SQUARE.x) - 30;
  const dz = Math.abs(z - SQUARE.z) - 22;
  const ds = Math.max(dx, dz);
  if (ds < 12) {
    const k = ds < 2 ? 1 : 1 - smooth((ds - 2) / 10);
    acc += (rawHeight(SQUARE.x, SQUARE.z) - acc) * k;
  }
  return acc;
}

export const SITE: SiteContext = { heightAt: carved, seed: 4242 };
export const BOUNDS = { x0: X0, z0: Z0, x1: X0 + NX * CELL, z1: Z0 + NZ * CELL };
