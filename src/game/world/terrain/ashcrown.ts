import { clamp, smoothstep } from "../../core/math";
import { VOLCANO } from "../mainlandLayout";
import { ASHCROWN_RIM as RIM, ASHCROWN_SITES, ashcrownPlan, ashcrownProfile as newProfile, type AshcrownPlan } from "../roads/ashcrownPlan";

/**
 * Mount Ashcrown's terrain for the summit road (world/roads/ashcrown.ts):
 *
 *  - `ashcrownShape`: the volcano's radial profile, re-shaped so the road
 *    can climb it. The original cone was concave all the way up (80% slopes
 *    under the crater rim, a 1,300 m wall in the top kilometre); this one is
 *    a fuller stratovolcano — the same 1,450 m rim and crater, ≤ ~60% on the
 *    flanks, gentler foothills — so hairpin stacks fit on the upper slopes.
 *    Applied to the volcano layer itself (before the river valley is carved),
 *    gullies and the crater are kept.
 *  - `ashcrownGround`: the road bench. Along the climb, the back road and
 *    the Wf link the ground is graded to the road's design profile (cut into
 *    the hillside on one side, built up on the other, the hairpins' insides
 *    levelled), blending back into the hillside over a batter. Between the
 *    legs of a hairpin stack the ground is interpolated between them (inverse
 *    distance over every leg in reach), so stacked legs never fight.
 *
 * Pure and deterministic; cheap early-outs by bounding box.
 */

/** Original radial profile of world/mainland.ts `volcano` (before gullies). */
const oldProfile = (r: number) => (r < RIM ? 1 : Math.exp(-(((r - RIM) / 1450) ** 1.3)));

/** Share of the original radial gullies kept (they were up to ~200 m deep on the upper flanks). */
const GULLY_KEEP = 0.55;

/** Volcano layer `v` (m) at (x, z), re-shaped (see above). */
export function ashcrownShape(x: number, z: number, v: number): number {
  if (v <= 0) return v;
  const dx = (x - VOLCANO.x) / VOLCANO.rx;
  const dz = (z - VOLCANO.z) / VOLCANO.rz;
  const r = Math.hypot(dx, dz);
  if (r <= RIM) return v;
  const o = oldProfile(r) * VOLCANO.height;
  if (o < 1e-3) return v;
  // Gully factor of the original (1 = no gully), softened.
  const g = 1 - (1 - clamp(v / o, 0, 1)) * GULLY_KEEP;
  return newProfile(r) * VOLCANO.height * g;
}

// ---------------------------------------------------------------------------
// Road bench
// ---------------------------------------------------------------------------

/** How far (m) the bench reaches from a road centreline. */
export const BENCH_REACH = 64;

/** The bench's own (decimated) copy of the centreline: every other plan vertex (~8 m), design elevations. */
type Bench = {
  xs: Float64Array;
  zs: Float64Array;
  ys: Float32Array;
  flat: Float32Array;
  fade: Float32Array;
  /** Spatial grid of segments (i → i + 1). */
  cell: number;
  gx0: number;
  gz0: number;
  gw: number;
  gh: number;
  start: Int32Array;
  items: Int32Array;
};

let bench: Bench | null = null;

function getBench(base: (x: number, z: number) => number): Bench {
  if (bench) return bench;
  const plan = ashcrownPlan();
  const design = plan.design(base);
  const keep: number[] = [];
  for (let i = 0; i < plan.xs.length; i += 2) keep.push(i);
  if (keep[keep.length - 1] !== plan.xs.length - 1) keep.push(plan.xs.length - 1);
  const pick = <T extends Float64Array | Float32Array>(src: T, out: T) => {
    keep.forEach((i, k) => (out[k] = src[i]));
    return out;
  };
  const n = keep.length;
  const xs = pick(plan.xs, new Float64Array(n));
  const zs = pick(plan.zs, new Float64Array(n));
  const ys = pick(design, new Float32Array(n));
  const flat = pick(plan.flat, new Float32Array(n));
  const fade = pick(plan.fade, new Float32Array(n));
  const cell = 48;
  const { minX, maxX, minZ, maxZ } = plan.bounds;
  const gx0 = Math.floor((minX - BENCH_REACH) / cell);
  const gz0 = Math.floor((minZ - BENCH_REACH) / cell);
  const gw = Math.floor((maxX + BENCH_REACH) / cell) - gx0 + 1;
  const gh = Math.floor((maxZ + BENCH_REACH) / cell) - gz0 + 1;
  const lists: number[][] = Array.from({ length: gw * gh }, () => []);
  for (let i = 0; i + 1 < n; i += 1) {
    const ax = Math.min(xs[i], xs[i + 1]) - BENCH_REACH;
    const bx = Math.max(xs[i], xs[i + 1]) + BENCH_REACH;
    const az = Math.min(zs[i], zs[i + 1]) - BENCH_REACH;
    const bz = Math.max(zs[i], zs[i + 1]) + BENCH_REACH;
    for (let cx = Math.floor(ax / cell) - gx0; cx <= Math.floor(bx / cell) - gx0; cx += 1)
      for (let cz = Math.floor(az / cell) - gz0; cz <= Math.floor(bz / cell) - gz0; cz += 1) lists[cx * gh + cz].push(i);
  }
  const start = new Int32Array(gw * gh + 1);
  for (let c = 0; c < gw * gh; c += 1) start[c + 1] = start[c] + lists[c].length;
  const items = new Int32Array(start[gw * gh]);
  for (let c = 0; c < gw * gh; c += 1) items.set(lists[c], start[c]);
  bench = { xs, zs, ys, flat, fade, cell, gx0, gz0, gw, gh, start, items };
  return bench;
}

/** The plan with the road's design elevation per plan vertex (`ys`; for tests / kits). */
export function ashcrownDesign(base: (x: number, z: number) => number): AshcrownPlan & { ys: Float32Array } {
  const plan = ashcrownPlan();
  return { ...plan, ys: plan.design(base) };
}

/**
 * Ground `h` at (x, z) graded to the Ashcrown roads' bench. `base` is the
 * mainland's height before this layer (used once, lazily, to fit the design
 * profile to the hillside).
 */
export function ashcrownGround(x: number, z: number, h: number, base: (x: number, z: number) => number): number {
  const plan = ashcrownPlan();
  const b0 = plan.bounds;
  if (x < b0.minX - BENCH_REACH || x > b0.maxX + BENCH_REACH || z < b0.minZ - BENCH_REACH || z > b0.maxZ + BENCH_REACH) return h;
  // Pads first: the road bench wins where the plaza meets the final ramp.
  return roadBench(x, z, sitePads(x, z, h, base), base);
}

type SitePad = { x: number; z: number; r: number; blend: number; y: number };
let pads: SitePad[] | null = null;

/** Summit plaza (at the road's summit level) and the observatory's platform on the rim. */
function sitePads(x: number, z: number, h: number, base: (x: number, z: number) => number) {
  if (!pads) {
    const plan = ashcrownPlan();
    const design = plan.design(base);
    const S = ASHCROWN_SITES;
    pads = [
      { x: S.plaza.at[0], z: S.plaza.at[1], r: S.plaza.r, blend: S.plaza.blend, y: design[plan.summit] - 0.35 },
      { x: S.observatory.at[0], z: S.observatory.at[1], r: S.observatory.r, blend: S.observatory.blend, y: base(S.observatory.at[0], S.observatory.at[1]) + 1 },
    ];
  }
  for (const p of pads) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d >= p.r + p.blend) continue;
    h += (p.y - h) * (1 - smoothstep(p.r, p.r + p.blend, d));
  }
  return h;
}

/** Flat summit sites (centre, radius, platform height) once the terrain is built. */
export function ashcrownSitePads() {
  return pads;
}

function roadBench(x: number, z: number, h: number, base: (x: number, z: number) => number): number {
  const B = getBench(base);
  const cx = Math.floor(x / B.cell) - B.gx0;
  const cz = Math.floor(z / B.cell) - B.gz0;
  if (cx < 0 || cz < 0 || cx >= B.gw || cz >= B.gh) return h;
  const c = cx * B.gh + cz;
  let wsum = 0;
  let ysum = 0;
  let dmin = Infinity;
  let flat = 0;
  let fade = 1;
  for (let k = B.start[c]; k < B.start[c + 1]; k += 1) {
    const i = B.items[k];
    const ax = B.xs[i];
    const az = B.zs[i];
    const ex = B.xs[i + 1] - ax;
    const ez = B.zs[i + 1] - az;
    const l2 = ex * ex + ez * ez || 1;
    const t = clamp(((x - ax) * ex + (z - az) * ez) / l2, 0, 1);
    const px = ax + ex * t - x;
    const pz = az + ez * t - z;
    const d2 = px * px + pz * pz;
    if (d2 > BENCH_REACH * BENCH_REACH) continue;
    const y = B.ys[i] + (B.ys[i + 1] - B.ys[i]) * t;
    const w = 1 / (d2 + 9) ** 2;
    wsum += w;
    ysum += w * y;
    if (d2 < dmin) {
      dmin = d2;
      flat = B.flat[i];
      fade = B.fade[i] + (B.fade[i + 1] - B.fade[i]) * t;
    }
  }
  if (wsum === 0) return h;
  const d = Math.sqrt(dmin);
  // The bed sits a little under the road surface (the road graph grades its own 0.3 m).
  const target = ysum / wsum - 0.3;
  const slopeW = clamp(Math.abs(h - target) * 1.1 + 5, 5, BENCH_REACH - flat);
  const k = (1 - smoothstep(flat, flat + slopeW, d)) * fade;
  return h + (target - h) * k;
}
