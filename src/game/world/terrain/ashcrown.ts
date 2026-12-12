import { clamp, smoothstep } from "../../core/math";
import { VOLCANO } from "../mainlandLayout";
import {
  ACT,
  nearestOnLine,
  ASHCROWN_RIM as RIM,
  RAVINE,
  TORRENT,
  TUNNEL_BORE,
  ashcrownPlan,
  ashcrownProfile as newProfile,
  getRavine,
  getTorrent,
  plateauDistance,
  plateauY,
  polar,
  type AshcrownPlan,
  type Line2,
} from "../roads/ashcrownPlan";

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
  /** 1 where a bridge carries the road: no bench there. */
  free: Uint8Array;
  /** 0..1: retained (steep, narrow) cut / fill. */
  steep: Float32Array;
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
  const pick = <T extends Float64Array | Float32Array | Uint8Array>(src: T, out: T) => {
    keep.forEach((i, k) => (out[k] = src[i]));
    return out;
  };
  const n = keep.length;
  const xs = pick(plan.xs, new Float64Array(n));
  const zs = pick(plan.zs, new Float64Array(n));
  const ys = pick(design, new Float32Array(n));
  const flat = pick(plan.flat, new Float32Array(n));
  const fade = pick(plan.fade, new Float32Array(n));
  const free = pick(plan.free, new Uint8Array(n));
  const steep = pick(plan.steep, new Float32Array(n));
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
  bench = { xs, zs, ys, flat, fade, free, steep, cell, gx0, gz0, gw, gh, start, items };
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
  // The mountain's own features (torrent, Force, tarn, ravine, lava fronts), the plateau, then the road bench over them.
  const f = features(x, z, h, base);
  const b = tunnelCover(x, z, liftPad(x, z, roadBench(x, z, plateau(x, z, f), base), base), base);
  // The Force's pool and gorge stay open under and beside the road (a bridge carries it over them).
  return Math.min(b, forceHole(x, z, base));
}

// ---------------------------------------------------------------------------
// The Ridge Tunnel: the mountain over the bore
// ---------------------------------------------------------------------------

/** How far (m) either side of the bore's axis the cover is full, and where it has blended back into the hillside. */
const COVER_FULL = 11;
const COVER_REACH = 36;

let bore: { xs: Float64Array; zs: Float64Array; ys: Float32Array; minX: number; maxX: number; minZ: number; maxZ: number } | null = null;

function getBore(base: (x: number, z: number) => number) {
  if (bore) return bore;
  const plan = ashcrownPlan();
  const design = plan.design(base);
  const sp = plan.spans.find((p) => p.kind === "tunnel");
  const idx: number[] = [];
  if (sp) {
    for (let i = sp.i0; i < sp.i1; i += 3) idx.push(i);
    idx.push(sp.i1);
  }
  const xs = Float64Array.from(idx, (i) => plan.xs[i]);
  const zs = Float64Array.from(idx, (i) => plan.zs[i]);
  const ys = Float32Array.from(idx, (i) => design[i]);
  bore = { xs, zs, ys, minX: Math.min(...xs) - COVER_REACH, maxX: Math.max(...xs) + COVER_REACH, minZ: Math.min(...zs) - COVER_REACH, maxZ: Math.max(...zs) + COVER_REACH };
  return bore;
}

/**
 * Ground over the Ridge Tunnel: the mountain stands at least the bore's crown
 * plus `TUNNEL_BORE.cover` over the road along the whole bore (a real tunnel:
 * the drawn hillside is its roof), blending back into the natural hillside
 * either side. It stops square at the portals (the approach cuttings are the
 * bench's); the drawn lattice's ramp there is cut away round the bore by the
 * terrain shader (render/tunnelClip.ts), the portal's cut face hides the rest.
 * At the window galleries the valley side drops away instead (`galleryGround`).
 */
function tunnelCover(x: number, z: number, h: number, base: (x: number, z: number) => number) {
  return galleryGround(x, z, h, coverOver(x, z, h, base), base);
}

/** `h` raised to the cover over the bore (blending back to `h` by COVER_REACH from its axis). */
function coverOver(x: number, z: number, h: number, base: (x: number, z: number) => number) {
  const B = getBore(base);
  if (B.xs.length < 2 || x < B.minX || x > B.maxX || z < B.minZ || z > B.maxZ) return h;
  let best = COVER_REACH * COVER_REACH;
  let y = 0;
  let found = false;
  for (let i = 0; i + 1 < B.xs.length; i += 1) {
    const ax = B.xs[i];
    const az = B.zs[i];
    const ex = B.xs[i + 1] - ax;
    const ez = B.zs[i + 1] - az;
    const l2 = ex * ex + ez * ez || 1;
    const tr = ((x - ax) * ex + (z - az) * ez) / l2;
    // Square ends at the portals.
    if ((i === 0 && tr < 0) || (i + 2 === B.xs.length && tr > 1)) continue;
    const t = clamp(tr, 0, 1);
    const d2 = (ax + ex * t - x) ** 2 + (az + ez * t - z) ** 2;
    if (d2 < best) {
      best = d2;
      y = B.ys[i] + (B.ys[i + 1] - B.ys[i]) * t;
      found = true;
    }
  }
  if (!found) return h;
  const top = y + TUNNEL_BORE.spring + TUNNEL_BORE.r + TUNNEL_BORE.cover;
  const w = 1 - smoothstep(COVER_FULL, COVER_REACH, Math.sqrt(best));
  return top <= h ? h : h + (top - h) * w;
}

// ---------------------------------------------------------------------------
// The Ridge Tunnel's window galleries
// ---------------------------------------------------------------------------

/**
 * Window galleries along the Ridge Tunnel's valley side. Where the hillside
 * falls away beside the bore (it runs close under the ridge's flank), the
 * valley-side wall opens between piers onto daylight, Axenstrasse-style: a
 * sheer face with big openings in it, a narrow bench at its foot, the
 * hillside dropping away below. Coordinates are a gallery's own (`t` along
 * the road from its first pier, `u` out towards the valley from the road's
 * centreline, `v` up from the road): each gallery is a circular arc (or a
 * straight) fitted to the road, exact to a few mm, so the terrain, the
 * terrain shader's clip (render/tunnelClip.ts) and the kit
 * (render/mainland/ashcrown/tunnel.ts) all agree on where the face is.
 */
export const TUNNEL_WINDOW = {
  /** Inner face of the gallery wall (the bore's wall line), and its outer face. */
  wall: TUNNEL_BORE.r,
  face: TUNNEL_BORE.r + 1.4,
  /** Sill and head of the openings (over the road). */
  sill: 1.2,
  head: 6.6,
  /** Piers every this many m along the road; their width. */
  bay: 12,
  pier: 1.8,
  /** Solid wall past the first / last pier, then the face tapers back into the hillside over `blend` m. */
  end: 3,
  blend: 12,
  /** The bench at the face's foot: its width and level (over the road); the ground then rises at 1:1 if it must. */
  bench: 2.5,
  benchY: -0.8,
  /** Keep this far from either portal (their cut faces and clip volumes). */
  portal: 48,
} as const;

/**
 * One gallery: a → b along the road's centreline (y = road), `d` its
 * direction and `s` the unit lateral towards the valley at a; `k` the signed
 * curvature (1 / m, + = bending towards the valley; 0 = straight), `L` its
 * length along the road, `grade` the road's rise per m.
 */
export type RidgeWindow = { ax: number; ay: number; az: number; bx: number; by: number; bz: number; dx: number; dz: number; sx: number; sz: number; k: number; L: number; grade: number };

let windows: RidgeWindow[] | null = null;
const MAX_WINDOWS = 8;
/** A gallery (m: four bays), and the dark bore between galleries. */
const WINDOW_GROUP = 4 * TUNNEL_WINDOW.bay;
const WINDOW_GAP = 110;
/** Below this curvature (1 / m) a gallery is taken as straight. */
const STRAIGHT_K = 2e-5;

/** The Ridge Tunnel's window galleries, where the valley side falls away. */
export function ridgeWindows(base: (x: number, z: number) => number): RidgeWindow[] {
  if (windows) return windows;
  const plan = ashcrownPlan();
  const sp = plan.spans.find((p) => p.kind === "tunnel");
  windows = [];
  if (!sp) return windows;
  const ys = plan.design(base);
  const W = TUNNEL_WINDOW;
  const sAt = (i: number) => plan.cum[i] - plan.cum[sp.i0];
  const len = sAt(sp.i1);
  const lat = (i: number) => {
    const j = Math.min(sp.i1, i + 1);
    const k = Math.max(sp.i0, j - 1);
    const tx = plan.xs[j] - plan.xs[k];
    const tz = plan.zs[j] - plan.zs[k];
    const l = Math.hypot(tx, tz) || 1;
    return [-tz / l, tx / l] as const;
  };
  const sides: RidgeWindow[][] = [];
  for (const sd of [1, -1]) {
    windows = [];
    let run: number[] = [];
    const flush = () => {
      if (run.length > 1 && sAt(run[run.length - 1]) - sAt(run[0]) >= 30) {
        // Galleries evenly spread along the run: daylight every so often.
        const r0 = sAt(run[0]) + 3;
        const r1 = sAt(run[run.length - 1]) - 3;
        const n = Math.max(1, Math.floor((r1 - r0 + WINDOW_GAP) / (WINDOW_GROUP + WINDOW_GAP)));
        const spare = r1 - r0 - n * WINDOW_GROUP - (n - 1) * WINDOW_GAP;
        const at = (s: number) => {
          let i = run[0];
          while (i < run[run.length - 1] && sAt(i + 1) < s) i += 1;
          const t = clamp((s - sAt(i)) / Math.max(1e-6, sAt(i + 1) - sAt(i)), 0, 1);
          return [plan.xs[i] + (plan.xs[i + 1] - plan.xs[i]) * t, ys[i] + (ys[i + 1] - ys[i]) * t, plan.zs[i] + (plan.zs[i + 1] - plan.zs[i]) * t] as const;
        };
        const [px, pz] = lat(run[0]);
        for (let p = 0; p < n && windows!.length < MAX_WINDOWS; p += 1) {
          const s0 = r0 + spare / 2 + p * (WINDOW_GROUP + WINDOW_GAP);
          windows!.push(fitGallery(at(s0), at(s0 + WINDOW_GROUP / 2), at(s0 + WINDOW_GROUP), px * sd, pz * sd));
        }
      }
      run = [];
    };
    for (let i = sp.i0; i <= sp.i1; i += 1) {
      const s = sAt(i);
      const [rx, rz] = lat(i);
      const ok =
        s >= W.portal &&
        s <= len - W.portal &&
        base(plan.xs[i] + rx * sd * 20, plan.zs[i] + rz * sd * 20) - ys[i] < 4 &&
        base(plan.xs[i] + rx * sd * 26, plan.zs[i] + rz * sd * 26) - ys[i] < 0;
      if (ok) run.push(i);
      else flush();
    }
    flush();
    sides.push(windows);
  }
  // Only the valley side (the one with the most daylight).
  windows = sides.reduce((m, l) => (l.length > m.length ? l : m), [] as RidgeWindow[]);
  return windows;
}

/** A gallery's arc through three road points (a, mid, b); `vx, vz` roughly towards the valley. */
function fitGallery(a: readonly number[], m: readonly number[], b: readonly number[], vx: number, vz: number): RidgeWindow {
  const [x1, y1, z1] = a;
  const [x2, , z2] = m;
  const [x3, y3, z3] = b;
  const cl = Math.hypot(x3 - x1, z3 - z1) || 1;
  let dx = (x3 - x1) / cl;
  let dz = (z3 - z1) / cl;
  let k = 0;
  let L = cl;
  const D = 2 * (x1 * (z2 - z3) + x2 * (z3 - z1) + x3 * (z1 - z2));
  if (Math.abs(D) > 1e-9) {
    const q1 = x1 * x1 + z1 * z1;
    const q2 = x2 * x2 + z2 * z2;
    const q3 = x3 * x3 + z3 * z3;
    const cx = (q1 * (z2 - z3) + q2 * (z3 - z1) + q3 * (z1 - z2)) / D;
    const cz = (q1 * (x3 - x2) + q2 * (x1 - x3) + q3 * (x2 - x1)) / D;
    const R = Math.hypot(x1 - cx, z1 - cz);
    if (1 / R > STRAIGHT_K) {
      // Tangent at a: square to the radius, along the chord.
      let tx = -(z1 - cz) / R;
      let tz = (x1 - cx) / R;
      if (tx * dx + tz * dz < 0) {
        tx = -tx;
        tz = -tz;
      }
      dx = tx;
      dz = tz;
      L = 2 * R * Math.asin(Math.min(1, cl / (2 * R)));
      // + when the centre is on the valley side.
      const sx0 = -dz;
      const sz0 = dx;
      const sg = Math.sign(sx0 * vx + sz0 * vz) || 1;
      k = (Math.sign((cx - x1) * sx0 * sg + (cz - z1) * sz0 * sg) || 1) / R;
    }
  }
  const sg = Math.sign(-dz * vx + dx * vz) || 1;
  return { ax: x1, ay: y1, az: z1, bx: x3, by: y3, bz: z3, dx, dz, sx: -dz * sg, sz: dx * sg, k, L, grade: (y3 - y1) / L };
}

/** Where (x, z) is in a gallery's frame: `t` along it (m, may run past either end), `u` out towards the valley, `y` the road's level at `t`. */
export function ridgeWindowAt(w: RidgeWindow, x: number, z: number) {
  const px = x - w.ax;
  const pz = z - w.az;
  const lx = px * w.dx + pz * w.dz;
  const ly = px * w.sx + pz * w.sz;
  let t = lx;
  let u = ly;
  if (w.k !== 0) {
    const rho = 1 / w.k;
    const sg = Math.sign(rho);
    u = rho - sg * Math.hypot(lx, ly - rho);
    t = Math.abs(rho) * Math.atan2(lx, sg * (rho - ly));
  }
  return { t, u, y: w.ay + w.grade * t, L: w.L };
}

/** The world point (x, z) at (t, u) in a gallery's frame, and the frame's unit along / out directions there. */
export function ridgeWindowPoint(w: RidgeWindow, t: number, u: number) {
  let lx = t;
  let ly = u;
  let ca = 1;
  let sa = 0;
  if (w.k !== 0) {
    const rho = 1 / w.k;
    const sg = Math.sign(rho);
    const th = t / Math.abs(rho);
    const r = Math.abs(rho) - sg * u;
    lx = r * Math.sin(th);
    ly = rho - sg * r * Math.cos(th);
    ca = Math.cos(th);
    sa = sg * Math.sin(th);
  }
  // Along: (ca, sa) in (d, s); out: (−sa, ca).
  return {
    x: w.ax + w.dx * lx + w.sx * ly,
    z: w.az + w.dz * lx + w.sz * ly,
    tx: w.dx * ca + w.sx * sa,
    tz: w.dz * ca + w.sz * sa,
    ox: -w.dx * sa + w.sx * ca,
    oz: -w.dz * sa + w.sz * ca,
  };
}

/** How much of the gallery's cut there is at `t`: 1 along the face, easing to 0 over `blend` past its solid ends. */
export function ridgeWindowZone(w: RidgeWindow, t: number) {
  const W = TUNNEL_WINDOW;
  const out = t < -W.end ? -W.end - t : t > w.L + W.end ? t - w.L - W.end : 0;
  return 1 - smoothstep(0, W.blend, out);
}

/** The gallery's ground outside the face at `u` (absolute; road level `y`): the bench, then 1:1 up to the hillside. */
export function ridgeWindowCut(u: number, y: number) {
  const W = TUNNEL_WINDOW;
  return y + W.benchY + Math.max(0, u - W.face - W.bench);
}

/**
 * The ground on the valley side of a gallery: the hillside itself (the
 * mountain's cover is the bore's roof only: it stops at the face), cut down
 * to the bench in front of the openings, back to the cover past its ends.
 * A sheer step at the face: the drawn lattice can't draw that — the terrain
 * shader clips the gallery's ground and the kit draws it (tunnel.ts).
 */
function galleryGround(x: number, z: number, h: number, covered: number, base: (x: number, z: number) => number) {
  for (const w of ridgeWindows(base)) {
    const r = ridgeWindowAt(w, x, z);
    if (r.u <= TUNNEL_WINDOW.face || r.u > COVER_REACH + 4) continue;
    const k = ridgeWindowZone(w, r.t);
    if (k <= 0) continue;
    const g = Math.min(h, ridgeWindowCut(r.u, r.y));
    return covered + (g - covered) * k;
  }
  return covered;
}

/** The Ashcrown ground at (x, z) without the tunnel's cover (the hillside a gallery's face stands in; for the kit). */
export function ashcrownBareGround(x: number, z: number, base: (x: number, z: number) => number): number {
  const h = base(x, z);
  return Math.min(liftPad(x, z, roadBench(x, z, plateau(x, z, features(x, z, h, base)), base), base), forceHole(x, z, base));
}

/** The ground at (x, z) before the tunnel's cover (`bare`) and with it, without the galleries' cut (`covered`): for the kit. */
export function ridgeGround(x: number, z: number, base: (x: number, z: number) => number) {
  const bare = ashcrownBareGround(x, z, base);
  return { bare, covered: coverOver(x, z, bare, base) };
}

/** The plunge pool's basin at distance `d` from its centre: a deep flat floor, then a near-sheer rock wall. */
function poolBasin(P: { y: number }, d: number) {
  return d < FORCE.poolR ? P.y - FORCE.floor : P.y - FORCE.floor + (d - FORCE.poolR) * 4;
}

/** The Ashfall Force's plunge pool and its gorge from the pool to past the road crossing (Infinity elsewhere). */
function forceHole(x: number, z: number, base: (x: number, z: number) => number) {
  const F = getFeatures(base);
  const P = F.force.pool;
  let v = Infinity;
  const d = Math.hypot(x - P.x, z - P.z);
  if (d < FORCE.poolR + 12) v = poolBasin(P, d);
  // Under Ashfall Crag: down to the basin floor (the crag's mesh stands in it, its faces down past the floor).
  const C = F.force.crag;
  if ((x - C.x) ** 2 + (z - C.z) ** 2 < (C.r - 2) ** 2) v = Math.min(v, P.y - FORCE.floor);
  const t = onChannel(F.torrent, x, z);
  if (t && !t.end && t.s > F.force.s && t.s < F.force.cross + 40) v = Math.min(v, t.bed + Math.max(0, t.lat - 6) * 3.2);
  return v;
}

// ---------------------------------------------------------------------------
// Features: the Ashfall torrent (gorge, Force, tarn), the balcony ravine, the lava flow fronts
// ---------------------------------------------------------------------------

/** A line with a segment grid and a bed profile (m) per vertex. */
type Channel = {
  L: Line2;
  bed: Float32Array;
  /** Reach (m) of the channel's influence either side. */
  reach: number;
  cell: number;
  gx0: number;
  gz0: number;
  gw: number;
  gh: number;
  start: Int32Array;
  items: Int32Array;
};

function channelGrid(L: Line2, bed: Float32Array, reach: number): Channel {
  const cell = 64;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < L.xs.length; i += 1) {
    minX = Math.min(minX, L.xs[i]);
    maxX = Math.max(maxX, L.xs[i]);
    minZ = Math.min(minZ, L.zs[i]);
    maxZ = Math.max(maxZ, L.zs[i]);
  }
  const gx0 = Math.floor((minX - reach) / cell);
  const gz0 = Math.floor((minZ - reach) / cell);
  const gw = Math.floor((maxX + reach) / cell) - gx0 + 1;
  const gh = Math.floor((maxZ + reach) / cell) - gz0 + 1;
  const lists: number[][] = Array.from({ length: gw * gh }, () => []);
  for (let i = 0; i + 1 < L.xs.length; i += 1) {
    for (let cx = Math.floor((Math.min(L.xs[i], L.xs[i + 1]) - reach) / cell) - gx0; cx <= Math.floor((Math.max(L.xs[i], L.xs[i + 1]) + reach) / cell) - gx0; cx += 1)
      for (let cz = Math.floor((Math.min(L.zs[i], L.zs[i + 1]) - reach) / cell) - gz0; cz <= Math.floor((Math.max(L.zs[i], L.zs[i + 1]) + reach) / cell) - gz0; cz += 1) lists[cx * gh + cz].push(i);
  }
  const start = new Int32Array(gw * gh + 1);
  for (let c = 0; c < gw * gh; c += 1) start[c + 1] = start[c] + lists[c].length;
  const items = new Int32Array(start[gw * gh]);
  for (let c = 0; c < gw * gh; c += 1) items.set(lists[c], start[c]);
  return { L, bed, reach, cell, gx0, gz0, gw, gh, start, items };
}

/** Nearest point of a channel within its reach: arc length, |lateral| and bed there; or null. */
function onChannel(C: Channel, x: number, z: number) {
  const cx = Math.floor(x / C.cell) - C.gx0;
  const cz = Math.floor(z / C.cell) - C.gz0;
  if (cx < 0 || cz < 0 || cx >= C.gw || cz >= C.gh) return null;
  const c = cx * C.gh + cz;
  let best = C.reach * C.reach;
  let bi = -1;
  let bt = 0;
  for (let k = C.start[c]; k < C.start[c + 1]; k += 1) {
    const i = C.items[k];
    const ax = C.L.xs[i];
    const az = C.L.zs[i];
    const ex = C.L.xs[i + 1] - ax;
    const ez = C.L.zs[i + 1] - az;
    const l2 = ex * ex + ez * ez || 1;
    const t = clamp(((x - ax) * ex + (z - az) * ez) / l2, 0, 1);
    const d2 = (ax + ex * t - x) ** 2 + (az + ez * t - z) ** 2;
    if (d2 < best) {
      best = d2;
      bi = i;
      bt = t;
    }
  }
  if (bi < 0) return null;
  // Past the ends: no channel (the lateral distance would be a radial one).
  const s = C.L.cum[bi] + bt * (C.L.cum[bi + 1] - C.L.cum[bi]);
  return { s, lat: Math.sqrt(best), bed: C.bed[bi] + (C.bed[bi + 1] - C.bed[bi]) * bt, end: (bi === 0 && bt === 0) || (bi === C.L.xs.length - 2 && bt === 1) };
}

/** Ground along a line, blurred (±r m) and made to fall monotonically downstream. */
function groundAlong(L: Line2, base: (x: number, z: number) => number, r: number) {
  const n = L.xs.length;
  const g = new Float32Array(n);
  for (let i = 0; i < n; i += 1) g[i] = base(L.xs[i], L.zs[i]);
  const k = Math.max(1, Math.round(r / 6));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let a = 0;
    let c = 0;
    for (let j = Math.max(0, i - k); j <= Math.min(n - 1, i + k); j += 1) {
      a += g[j];
      c += 1;
    }
    out[i] = a / c;
  }
  for (let i = 1; i < n; i += 1) out[i] = Math.min(out[i], out[i - 1] - 0.05);
  return out;
}

/**
 * The Ashfall Force: the torrent runs out along a rock spur and drops off the
 * road-facing side of its end crag (Ashfall Crag, a kit mesh: render/mainland/
 * ashcrown/falls.ts) in two falls into a plunge pool beside the road; the
 * torrent leaves the pool under the road (a stone bridge) and on down its
 * gorge. `poolBack`: torrent arc length (m) from the pool's centre to the road
 * crossing; `lipBack`: from the lip (the
 * crag's face) to the pool's centre; `drop`: lip height over the road; `pool`:
 * the pool's water level under the road; `poolR` its radius; `bed`: the gorge
 * floor under the road; `floor`: the basin's depth under the water; `cragR`:
 * the crag's radius (the ground under it is sunk to the basin floor, so the
 * coarse drawn terrain never pokes out through its faces).
 */
export const FORCE = { poolBack: 7, lipBack: 5, drop: 12, pool: 9, poolR: 9.6, bed: 9.9, floor: 4, cragR: 12 };


type Features = {
  torrent: Channel;
  /** Torrent arc length of the Force's lip, the lip's bed level, and how far the rock step's raise reaches upstream / sideways. */
  force: {
    s: number;
    y: number;
    road: number;
    cross: number;
    pool: { s: number; x: number; z: number; y: number };
    /** Ashfall Crag: centre, radius and the direction its face looks (towards the pool). */
    crag: { x: number; z: number; r: number; fx: number; fz: number };
  };
  tarn: { x: number; z: number; r: number; level: number };
  ravine: Channel;
  lava: { x: number; z: number; tx: number; tz: number }[];
};
let feats: Features | null = null;

/** Water level of Ashfall Tarn and the Force's lip (for the kits). */
export function ashcrownWater(base: (x: number, z: number) => number) {
  const F = getFeatures(base);
  return { tarn: F.tarn, force: F.force, torrent: F.torrent.L, torrentBed: F.torrent.bed, ravine: F.ravine.L, ravineBed: F.ravine.bed };
}

function getFeatures(base: (x: number, z: number) => number): Features {
  if (feats) return feats;
  const plan = ashcrownPlan();
  const design = plan.design(base);
  // --- Torrent: where the road crosses it (the Force above, the bridge below).
  const T = getTorrent();
  const g = groundAlong(T, base, 30);
  const crossS = (id: string) => {
    const sp = plan.spans.find((p) => p.id === id);
    if (!sp) return null;
    // The plan vertex nearest the torrent inside the span, and the torrent's arc length there.
    let best = Infinity;
    let bs = 0;
    let bi = (sp.i0 + sp.i1) >> 1;
    for (let i = sp.i0; i <= sp.i1; i += 1) {
      const q = nearestOnLine(T, plan.xs[i], plan.zs[i]);
      if (q.d < best) {
        best = q.d;
        bs = q.s;
        bi = i;
      }
    }
    return { s: bs, y: design[bi] };
  };
  const fc = crossS("ashfall-force") ?? { s: 250, y: g[0] };
  // The pool's centre on a lattice node near its nominal place; the lip just upstream of it.
  const p0 = lineAt2(T, fc.s - FORCE.poolBack);
  // On the torrent at its nominal place (the basin is wider than the drawn lattice's cell, so its nodes there are all deep).
  const pc = { x: p0.x, z: p0.z };
  const poolS = nearestOnLine(T, pc.x, pc.z).s;
  const lipS = poolS - FORCE.lipBack;
  const lp = lineAt2(T, lipS);
  const fl = Math.hypot(pc.x - lp.x, pc.z - lp.z) || 1;
  const crag = { x: 0, z: 0, r: FORCE.cragR, fx: (pc.x - lp.x) / fl, fz: (pc.z - lp.z) / fl };
  crag.x = lp.x - crag.fx * FORCE.cragR * 0.85;
  crag.z = lp.z - crag.fz * FORCE.cragR * 0.85;
  const lipY = fc.y + FORCE.drop;
  const bed = new Float32Array(T.xs.length);
  for (let i = 0; i < T.xs.length; i += 1) {
    const s = T.cum[i];
    // Depth of the gorge under the (blurred) hillside: shallow off the spring, deep under the bridge, shallow again into the tarn.
    const depth = 2 + 5 * smoothstep(0, 160, s) + 4 * smoothstep(lipS, lipS + 300, s) * (1 - smoothstep(T.length - 700, T.length - 150, s)) - 4 * smoothstep(T.length - 400, T.length, s);
    if (s <= lipS) {
      // Above the Force: the stream runs in a shallow notch on the rock step, out to the lip.
      const up = smoothstep(lipS - 230, lipS, s);
      bed[i] = Math.max(g[i] - depth, g[i] + (lipY - g[i]) * up);
    } else bed[i] = g[i] - depth;
  }
  // Below the lip: the plunge pool and the gorge under the road, well below the road (it bridges them).
  for (let i = 0; i < T.xs.length; i += 1) {
    const s = T.cum[i];
    if (s > lipS && s < fc.s + 60) bed[i] = Math.min(bed[i], fc.y - FORCE.bed - (s > fc.s ? (s - fc.s) * 0.08 : 0));
  }
  for (let i = 1; i < bed.length; i += 1) bed[i] = Math.min(bed[i], bed[i - 1] - 0.02);
  const torrent = channelGrid(T, bed, 150);
  const pool = { s: poolS, x: pc.x, z: pc.z, y: fc.y - FORCE.pool };
  const tc = polar(TORRENT.tarn.deg, TORRENT.tarn.d);
  const tarn = { x: tc[0], z: tc[1], r: TORRENT.tarn.r, level: Math.min(base(tc[0], tc[1]), bed[bed.length - 1]) - 0.6 };
  // --- Ravine: a slot under the arch bridge, deepest at the road, shallowing up and down the flank.
  const R = getRavine();
  const rg = groundAlong(R, base, 40);
  const rbed = new Float32Array(R.xs.length);
  for (let i = 0; i < R.xs.length; i += 1) {
    const s = R.cum[i];
    const D = RAVINE.depth * smoothstep(0, 320, s) * (1 - smoothstep(R.length - 260, R.length, s));
    rbed[i] = rg[i] - D;
  }
  const ravine = channelGrid(R, rbed, RAVINE.half + 30);
  // --- Lava flow fronts: three tongues across the lava cutting.
  const lava: Features["lava"] = [];
  const a0 = plan.actStart[ACT.lava];
  const a1 = plan.actStart[ACT.forest];
  if (a0 > 0 && a1 > a0) {
    for (const f of [0.22, 0.5, 0.78]) {
      const s = plan.cum[a0] + (plan.cum[a1] - plan.cum[a0]) * f;
      let i = a0;
      while (i < a1 && plan.cum[i] < s) i += 1;
      const tx = plan.xs[i + 1] - plan.xs[i - 1];
      const tz = plan.zs[i + 1] - plan.zs[i - 1];
      const l = Math.hypot(tx, tz) || 1;
      lava.push({ x: plan.xs[i], z: plan.zs[i], tx: tx / l, tz: tz / l });
    }
  }
  feats = { torrent, force: { s: lipS, y: lipY, road: fc.y, cross: fc.s, pool, crag }, tarn, ravine, lava };
  return feats;
}

/** Point at arc length `s` on a line. */
function lineAt2(L: Line2, s: number) {
  let i = 0;
  while (i + 2 < L.xs.length && L.cum[i + 1] < s) i += 1;
  const t = clamp((s - L.cum[i]) / Math.max(1e-6, L.cum[i + 1] - L.cum[i]), 0, 1);
  return { x: L.xs[i] + (L.xs[i + 1] - L.xs[i]) * t, z: L.zs[i] + (L.zs[i + 1] - L.zs[i]) * t };
}

/** Height of a lava flow front's raise (m). */
const LAVA_FRONT = 9;

function features(x: number, z: number, h: number, base: (x: number, z: number) => number): number {
  const F = getFeatures(base);
  // Lava tongues: a ridge of black rock across the road (along-road half 28 m, crosswise ±130 m), the cutting blasts through it.
  for (const f of F.lava) {
    const dx = x - f.x;
    const dz = z - f.z;
    const along = dx * f.tx + dz * f.tz;
    const across = -dx * f.tz + dz * f.tx;
    if (Math.abs(along) > 40 || Math.abs(across) > 160) continue;
    const a = 1 - smoothstep(14, 38, Math.abs(along));
    const c = 1 - smoothstep(90, 160, Math.abs(across));
    h += LAVA_FRONT * a * c;
  }
  // Torrent: the rock step of the Force (a raised shelf upstream of the lip), then the gorge.
  const t = onChannel(F.torrent, x, z);
  if (t && !t.end) {
    const ds = t.s - F.force.s;
    if (ds < 0 && ds > -260) {
      // The spur: up to the lip level across ±16 m (tapering out by ±34 m), and upstream into the hillside; it ends in the crag.
      const lift = Math.max(0, F.force.y + 1 - h) * smoothstep(-260, -60, ds) * (1 - smoothstep(-3, 0, ds)) * (1 - smoothstep(16, 34, t.lat));
      h += lift;
    }
    // The gorge: a V with a narrow floor, banks ~45° (steeper under the bridges; near-sheer from the Force under the road).
    const nearForce = ds > 0 && t.s < F.force.cross + 40;
    const steep = nearForce ? 3.2 : ds > 0 && ds < 700 ? 1.5 : 1;
    const v = t.bed + Math.max(0, t.lat - (nearForce ? 6 : 3)) * steep;
    if (v < h) h = v;
  }
  {
    // The plunge pool: a round basin at the Force's foot.
    const P = F.force.pool;
    const d = Math.hypot(x - P.x, z - P.z);
    if (d < FORCE.poolR + 12) {
      const v = poolBasin(P, d);
      if (v < h) h = v;
    }
  }
  // Ashfall Tarn: a round basin.
  const td = Math.hypot(x - F.tarn.x, z - F.tarn.z);
  if (td < F.tarn.r + 40) {
    const floor = F.tarn.level - 2.5 * (1 - (td / F.tarn.r) ** 2);
    const v = td < F.tarn.r ? floor : F.tarn.level + (td - F.tarn.r) * 0.25;
    if (v < h) h = v;
  }
  // The ravine: a deep slot with steep walls.
  const r = onChannel(F.ravine, x, z);
  if (r && !r.end) {
    const v = r.bed + Math.max(0, r.lat - 5) * 1.7;
    if (v < h) h = v;
  }
  return h;
}

/** Farthest (m) the plateau's blend reaches beyond its edge. */
const PLATEAU_BLEND = 72;

/**
 * The summit plateau (world/roads/ashcrownPlan.ts): one smooth shelf at the
 * road's level, blending into the rim above it, the crater and the outer
 * slope — the bigger the cut or fill, the longer the blend.
 */
function plateau(x: number, z: number, h: number) {
  const d = plateauDistance(x, z);
  if (d >= PLATEAU_BLEND) return h;
  const y = plateauY(x, z) - 0.3;
  const blend = clamp(Math.abs(h - y) * 2.2 + 14, 14, PLATEAU_BLEND);
  return h + (y - h) * (1 - smoothstep(0, blend, d));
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
  let steep = 0;
  /** Distance² to the nearest bridge segment (under a bridge the benched approaches don't reach). */
  let dfree = Infinity;
  for (let k = B.start[c]; k < B.start[c + 1]; k += 1) {
    const i = B.items[k];
    // Bridges: the structure carries the road, the ground stays as it is.
    if (B.free[i] && B.free[i + 1]) {
      const ex = B.xs[i + 1] - B.xs[i];
      const ez = B.zs[i + 1] - B.zs[i];
      const t = clamp(((x - B.xs[i]) * ex + (z - B.zs[i]) * ez) / (ex * ex + ez * ez || 1), 0, 1);
      dfree = Math.min(dfree, (B.xs[i] + ex * t - x) ** 2 + (B.zs[i] + ez * t - z) ** 2);
      continue;
    }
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
      steep = B.steep[i] + (B.steep[i + 1] - B.steep[i]) * t;
    }
  }
  if (wsum === 0) return h;
  const d = Math.sqrt(dmin);
  // The bed sits a little under the road surface (the road graph grades its own 0.3 m).
  const target = ysum / wsum - 0.3;
  // Retained cuts (the tunnel, its portal approaches, the lava cutting): a narrow bed and a near-vertical face (fills batter as usual).
  if (h < target) steep = 0;
  if (steep > 0) flat += (5.6 - flat) * steep;
  const slopeW = clamp(Math.abs(h - target) * 1.1 + 5, 5, BENCH_REACH - flat) * (1 - steep) + 3 * steep;
  // Under / beside a bridge: the abutments' batters stop short of the gap it spans.
  const gap = dfree < Infinity ? 1 - smoothstep(0, 14, d - Math.sqrt(dfree)) : 1;
  const k = (1 - smoothstep(flat, flat + slopeW, d)) * fade * gap;
  return h + (target - h) * k;
}

// ---------------------------------------------------------------------------
// The cable car's valley station: a level pad beside the meadow road
// ---------------------------------------------------------------------------

/**
 * The valley station's pad (render/mainland/ashcrown/scenes.ts lays the car
 * park, the station, the ticket office and the café on it): `along` m beside
 * the road, from `set` m off its edge to `set + depth`, levelled to the road
 * at its middle (a drive joins them).
 */
export const LIFT_PAD = { along: 50, depth: 32, set: 6, half: 4 };
const PAD_BLEND = 26;

export type LiftPad = {
  /** Plan vertex and arc length of the road point opposite the pad's middle. */
  i: number;
  s: number;
  /** That road point, its unit direction and the unit normal out to the pad (the pad's side). */
  rx: number;
  rz: number;
  ry: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  /** Pad level (its ground; the road surface there is ry). */
  y: number;
};

let padMemo: LiftPad | null | undefined;

/** The pad, fitted once: the straightest stretch of the meadow on its uphill side, least earthworks. */
export function ashcrownLiftPad(base: (x: number, z: number) => number): LiftPad | null {
  if (padMemo !== undefined) return padMemo;
  const plan = ashcrownPlan();
  const ys = plan.design(base);
  const i0 = plan.actStart[ACT.meadow];
  let i1 = i0;
  while (i1 < plan.xs.length - 1 && plan.act[i1] === ACT.meadow) i1 += 1;
  padMemo = null;
  if (i0 < 0 || i1 - i0 < 10) return null;
  const { along: A, depth: D, set: G, half: HW } = LIFT_PAD;
  const s0 = plan.cum[i0];
  const s1 = plan.cum[i1];
  const at = (s: number) => {
    let i = i0;
    while (i + 1 < i1 && plan.cum[i + 1] < s) i += 1;
    return i;
  };
  let best = Infinity;
  for (let s = s0 + (s1 - s0) * 0.2; s <= s0 + (s1 - s0) * 0.8; s += 8) {
    const i = at(s);
    const ia = at(s - A / 2 - 10);
    const ib = at(s + A / 2 + 10);
    if (plan.hairpin.slice(ia, ib + 1).some((h) => h)) continue;
    let tx = plan.xs[i + 1] - plan.xs[i];
    let tz = plan.zs[i + 1] - plan.zs[i];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    // Straight: the road stays within 2 m of the chord along the pad.
    let bend = 0;
    for (let k = ia; k <= ib; k += 1) bend = Math.max(bend, Math.abs((plan.xs[k] - plan.xs[i]) * -tz + (plan.zs[k] - plan.zs[i]) * tx));
    if (bend > 2) continue;
    for (const side of [1, -1]) {
      const nx = -tz * side;
      const nz = tx * side;
      const ry = ys[i];
      // Earthworks: how far the hillside under the pad is off its level; the uphill side (the line climbs from it).
      let cut = 0;
      let up = 0;
      let clash = false;
      for (let u = -A / 2; u <= A / 2; u += 5)
        for (let v = HW + G; v <= HW + G + D; v += 4) {
          const x = plan.xs[i] + tx * u + nx * v;
          const z = plan.zs[i] + tz * u + nz * v;
          const g = base(x, z);
          cut += Math.abs(g - ry);
          up += g - ry;
          // Clear of the chain's other stretches.
          for (let k = 0; k < plan.xs.length; k += 6) {
            if (Math.abs(plan.cum[k] - s) < A / 2 + 30) continue;
            if ((plan.xs[k] - x) ** 2 + (plan.zs[k] - z) ** 2 < 24 * 24) clash = true;
          }
        }
      if (clash || up < 0) continue;
      const score = cut;
      if (score < best) {
        best = score;
        padMemo = { i, s: plan.cum[i], rx: plan.xs[i], rz: plan.zs[i], ry, tx, tz, nx, nz, y: ry - 0.08 };
      }
    }
  }
  return padMemo;
}

/** The ground levelled to the pad (a cut into the hillside behind it, blended back over `PAD_BLEND` m). */
function liftPad(x: number, z: number, h: number, base: (x: number, z: number) => number) {
  const P = ashcrownLiftPad(base);
  if (!P) return h;
  const { along: A, depth: D, set: G, half: HW } = LIFT_PAD;
  const dx = x - P.rx;
  const dz = z - P.rz;
  const u = dx * P.tx + dz * P.tz;
  const v = dx * P.nx + dz * P.nz;
  if (Math.abs(u) > A / 2 + PAD_BLEND || v < HW || v > HW + G + D + PAD_BLEND) return h;
  // Distance outside the pad rectangle (the side to the road reaches the road's edge: the drive's ground).
  const du = Math.max(0, Math.abs(u) - A / 2);
  const dv = Math.max(0, v - (HW + G + D));
  const d = Math.hypot(du, dv);
  const blend = clamp(Math.abs(h - P.y) * 1.2 + 6, 6, PAD_BLEND);
  const w = 1 - smoothstep(0, blend, d);
  // Between the road and the pad, ease from the road bench to the pad level.
  const k = v < HW + G ? smoothstep(HW, HW + G, v) : 1;
  return h + (P.y - h) * w * k;
}
