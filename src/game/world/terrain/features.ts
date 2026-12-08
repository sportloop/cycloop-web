import { createNoise2D, fbm } from "../../core/noise";
import { lerp, smoothstep } from "../../core/math";
import { coastDistanceAt, mainlandHeight, riverAt, riverPoint, riverWaterAt, type MainlandZones } from "../mainland";
import type { XZ } from "../mainlandLayout";

/**
 * Terrain for the second batch of mainland features (pure, deterministic,
 * cheap bounding-box early-outs; no world / road access):
 *
 *  - **Cadence Gorge**: a limestone ridge thrown across the river valley north
 *    of the market town; the river cuts a narrow gorge through it with a
 *    ledge on the east bank for the valley road (galleries / a short tunnel
 *    are kit meshes: render/mainland/features/gorge.ts).
 *  - **Ashcrown Reservoir**: the river's upper canyon dammed (the dam is the
 *    road's graded embankment; its crest road is world/roads/features.ts).
 *    No terrain change — `LAKE` describes the water and the zones hook keeps
 *    trees / grass out of it.
 *  - **White cliffs**: the south coast between D and E raised into chalk
 *    downs with a sheer cliff to a shingle strip, dropping into a fishing cove
 *    (a little harbour bay) half way along.
 *  - **Saltings**: salt-marsh flats with tidal creeks south of the lagoon road
 *    (the boardwalk crosses them).
 *
 * world/mainland.ts calls `featuresTerrain` last in `mainlandHeight` and
 * `featuresZones` at the end of `mainlandZones`.
 */

const nF = createNoise2D(7331 + 9000 + 71);
const nG = createNoise2D(7331 + 9000 + 72);

// ---------------------------------------------------------------------------
// Gorge
// ---------------------------------------------------------------------------

/** Limestone ridge across the valley: centreline z (world) wobbling about `z`, x extent, half thickness + blend. */
export const GORGE = {
  z: -6060,
  x0: -1500,
  x1: 1700,
  core: 250,
  blend: 300,
  /** Ridge top (absolute, m) before noise. */
  top: 62,
  /** River arc lengths (m from the source) of the gorge proper (where the walls are full height). */
  t0: 6420,
  t1: 7330,
  /** Road ledge: offset of the valley road's centreline east of the river (m) and the ledge height over the water. */
  roadLat: 29,
  ledge: 3.9,
  /** Where the east wall starts (m from the river), the west wall. */
  eastWall: 40,
  westWall: 23,
  /** Kit features (river arc lengths): a short tunnel through a spur, a rock gallery. */
  tunnel: { t: 6700, half: 24 },
  gallery: { t: 7080, half: 48 },
};

const ridgeZ = (x: number) => GORGE.z + 60 * Math.sin((x + 300) / 650);

/** 0..1 ridge mask. */
export function gorgeRidge(x: number, z: number) {
  if (x < GORGE.x0 || x > GORGE.x1) return 0;
  const dz = Math.abs(z - ridgeZ(x));
  if (dz > GORGE.core * 1.4 + GORGE.blend) return 0;
  // Thickness wanders along the ridge (spurs and saddles); the ends round off.
  const core = GORGE.core * (1 + 0.35 * nF(x / 520, 17.3));
  const e = smoothstep(GORGE.x0, GORGE.x0 + 700, x) * (1 - smoothstep(GORGE.x1 - 700, GORGE.x1, x));
  return e * (1 - smoothstep(core * e, core * e + GORGE.blend, dz));
}

/** Ridge top (absolute m) at (x, z). */
export const gorgeTop = (x: number, z: number) => GORGE.top + 9 * fbm(nF, x / 420, z / 420, 3) + 4 * nG(x / 90, z / 90);

/** Wall offset (m from the river) either side, wobbling along the river (spurs and bays). */
export function gorgeWall(t: number, east: boolean) {
  const n = nG(t / 160, east ? 3.1 : 8.7);
  return east ? GORGE.eastWall + 4 + 4 * n : GORGE.westWall + 4 + 5 * n;
}

function gorge(x: number, z: number, h: number) {
  const m = gorgeRidge(x, z);
  if (m <= 0) return h;
  const top = gorgeTop(x, z);
  const ridged = Math.max(h, lerp(h, top, m));
  const r = riverAt(x, z, 160);
  if (!r) return ridged;
  const lat = (x - r.x) * r.tz - (z - r.z) * r.tx;
  const east = lat > 0;
  const d = Math.abs(lat);
  const t = r.t;
  const half = r.half;
  const water = r.water;
  let g: number;
  if (d < half + 3)
    g = h; // the channel the valley carved
  else {
    const ws = gorgeWall(t, east);
    const ledge = water + (east ? GORGE.ledge : 2.2);
    const shelf = lerp(Math.min(h, ledge), ledge, smoothstep(half + 3, half + 7, d));
    g = lerp(shelf, top, smoothstep(ws, ws + 9, d));
  }
  return lerp(ridged, Math.min(ridged, g), smoothstep(0.02, 0.3, m));
}

// ---------------------------------------------------------------------------
// Reservoir
// ---------------------------------------------------------------------------

export type Lake = {
  /** River arc length of the dam axis. */
  t: number;
  /** Dam axis centre (on the river) and its unit direction (west → east across the valley). */
  centre: XZ;
  across: XZ;
  /** Unit vector downstream (the river's tangent at the dam). */
  down: XZ;
  /** Crest (road) level and still-water level (m). */
  crest: number;
  level: number;
  /** Half length of the crest (m either side of the river). */
  half: number;
  /** Water region: upstream of the axis, within `reach` of the river, `up` m of river upstream. */
  reach: number;
  up: number;
  /** Bounding box of the water region. */
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
};

let lake: Lake | null = null;
let lakeBusy = false;
/** The Ashcrown reservoir: dam across the upper canyon, the lake behind it. */
export function getLake(): Lake {
  if (lake) return lake;
  lakeBusy = true;
  const t = 1250;
  const p = riverPoint(t);
  const water = riverWaterAt(t);
  const crest = water + 37;
  const across: XZ = [p.tz, -p.tx];
  // Crest from abutment to abutment: where the canyon walls reach the crest (+ an embedded end).
  let half = 120;
  for (const s of [-1, 1]) {
    let o = 30;
    while (o < 420 && mainlandHeight(p.x + across[0] * o * s, p.z + across[1] * o * s) < crest + 1) o += 4;
    half = Math.max(half, o + 14);
  }
  const reach = 520;
  const up = t + 400;
  const pts: XZ[] = [];
  for (let k = 0; k <= 20; k += 1) {
    const q = riverPoint(t - (up * k) / 20);
    pts.push([q.x, q.z]);
  }
  const xs = pts.map((q) => q[0]);
  const zs = pts.map((q) => q[1]);
  lake = {
    t,
    centre: [p.x, p.z],
    across,
    down: [p.tx, p.tz],
    crest,
    level: crest - 2.6,
    half,
    reach,
    up,
    box: {
      minX: Math.min(...xs) - reach,
      maxX: Math.max(...xs) + reach,
      minZ: Math.min(...zs) - reach,
      maxZ: Math.max(...zs) + reach,
    },
  };
  lakeBusy = false;
  return lake;
}

/** Dam body: crest half width (m) and the faces' run per metre of drop (downstream / upstream). */
export const DAM = { crestHalf: 7.5, down: 1.15, up: 1.9 };

/** Dam body height at local (u across, v downstream) — the embankment's surface (absolute m), or −∞ off it. */
export function damSurface(u: number, v: number): number {
  const L = getLake();
  if (Math.abs(u) > L.half + 12) return -Infinity;
  const top = L.crest - 0.35;
  const off = Math.abs(v) - DAM.crestHalf;
  if (off <= 0) return top;
  return top - off / (v > 0 ? DAM.down : DAM.up);
}

/** The dam: an embankment across the canyon (its crest carries the dam road). */
function dam(x: number, z: number, h: number) {
  if (lakeBusy) return h;
  const L = getLake();
  const dx = x - L.centre[0];
  const dz = z - L.centre[1];
  const u = dx * L.across[0] + dz * L.across[1];
  const v = dx * L.down[0] + dz * L.down[1];
  if (Math.abs(v) > 120 || Math.abs(u) > L.half + 12) return h;
  const d = damSurface(u, v);
  // Abutments: the body's ends key into the walls (fade over the last 12 m).
  const end = 1 - smoothstep(L.half, L.half + 12, Math.abs(u));
  return Math.max(h, lerp(h, d, end));
}

/** True where (x, z) is in the reservoir's region (upstream of the dam axis, near the canyon) — not whether it's wet. */
export function inLakeRegion(x: number, z: number) {
  const L = getLake();
  if (x < L.box.minX || x > L.box.maxX || z < L.box.minZ || z > L.box.maxZ) return false;
  const along = (x - L.centre[0]) * L.down[0] + (z - L.centre[1]) * L.down[1];
  if (along > -2) return false;
  const r = riverAt(x, z, L.reach);
  return !!r && r.t < L.t + 40;
}

// ---------------------------------------------------------------------------
// White cliffs + fishing cove
// ---------------------------------------------------------------------------

export const CLIFFS = {
  /** x range of the clifftop downs (ramps in / out over the ends). */
  x0: 1250,
  x1: 6650,
  /** Fishing cove (bay head centre x) and its harbour bay: half width, depth (m inland of the old shore). */
  cove: { x: 3150, half: 175, depth: 115 },
  /** Shingle strip at the cliff foot, cliff face width (m of coast distance). */
  beach: 22,
  face: 13,
  /** Clifftop road's distance from the (cove-adjusted) shore (m). */
  roadSd: 112,
  /** Lighthouse headland x. */
  lighthouseX: 4380,
};

/** Cliff strength along x (0 at the ends). */
export const cliffEnds = (x: number) => smoothstep(CLIFFS.x0, CLIFFS.x0 + 550, x) * (1 - smoothstep(CLIFFS.x1 - 500, CLIFFS.x1, x));
/** 1 in the cove (the downs fall to the harbour), 0 on the cliffs. */
export const coveFactor = (x: number) => 1 - smoothstep(170, 720, Math.abs(x - CLIFFS.cove.x));
/** How far the harbour bay pushes the shore inland (m). */
export const bayDepth = (x: number) => CLIFFS.cove.depth * (1 - smoothstep(CLIFFS.cove.half * 0.45, CLIFFS.cove.half * 1.35, Math.abs(x - CLIFFS.cove.x)));
/** Clifftop height (absolute m) along the coast before the cove. */
const downsHeight = (x: number) => 41 + 9 * Math.sin(x / 870 + 1) + 5 * nF(x / 520, 41.3);

/** Coast distance with the harbour bay cut in (+ inland). */
export function cliffSd(x: number, z: number) {
  return coastDistanceAt(x, z) - bayDepth(x);
}

/** Clifftop ground height at a coast distance (before blending inland). */
function cliffProfile(x: number, z: number, sd: number) {
  const k = coveFactor(x);
  const top = downsHeight(x) * (1 - 0.94 * k) + 2.6 * k;
  const C = CLIFFS;
  if (sd < 0) return -2.2 + sd * 0.035 * (1 - 0.6 * k);
  if (sd < C.beach) return lerp(0.35, 1.5, sd / C.beach);
  // Rolling downs: long swells along the coast, softer inland.
  const roll = (6 * fbm(nG, x / 650, z / 650, 2) + 2.5 * nF(x / 210, z / 210)) * (1 - k) * smoothstep(C.beach + C.face, C.beach + C.face + 60, sd);
  const face = smoothstep(C.beach, C.beach + C.face * (1 + 3 * k) + 40 * k, sd);
  return lerp(1.5, top + roll, face);
}

function cliffs(x: number, z: number, h: number) {
  if (x < CLIFFS.x0 - 50 || x > CLIFFS.x1 + 50 || z < -4600 || z > -1200) return h;
  const e = cliffEnds(x);
  if (e <= 0) return h;
  const sd = cliffSd(x, z);
  if (sd < -400 || sd > 1500) return h;
  const prof = cliffProfile(x, z, sd);
  // Inland the downs fall back to the farmland (never below it).
  const inland = smoothstep(380, 1300, sd);
  const target = sd > CLIFFS.beach + CLIFFS.face ? Math.max(lerp(prof, h, inland), h) : prof;
  return lerp(h, target, e);
}

/** Lighthouse spot on the clifftop headland (world XZ) and the sea direction there. */
export function lighthouseSpot(): { x: number; z: number; sea: XZ } {
  const x = CLIFFS.lighthouseX;
  const z = sdLine(x, CLIFFS.beach + CLIFFS.face + 22);
  const z2 = sdLine(x, 0);
  return { x, z, sea: [0, Math.sign(z2 - z) || 1] };
}

/** World z where the (cove-adjusted) coast distance equals `sd` at x (the south coast; searched from the sea inland). */
export function sdLine(x: number, sd: number) {
  let lo = -1200; // sea side
  let hi = -4200; // inland
  for (let k = 0; k < 40; k += 1) {
    const mid = (lo + hi) / 2;
    if (cliffSd(x, mid) > sd) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------------------
// Salt marsh
// ---------------------------------------------------------------------------

/** Salt-marsh flats south of the lagoon road (world XZ): an elliptic patch. */
export const MARSH = { x: -1150, z: -2010, rx: 760, rz: 230, yaw: -0.1 };

/** 0..1 marsh mask. */
export function marshMask(x: number, z: number) {
  const dx = x - MARSH.x;
  const dz = z - MARSH.z;
  if (Math.abs(dx) > MARSH.rx * 1.4 || Math.abs(dz) > MARSH.rx) return 0;
  const c = Math.cos(MARSH.yaw);
  const s = Math.sin(MARSH.yaw);
  const u = (dx * c + dz * s) / MARSH.rx;
  const v = (-dx * s + dz * c) / MARSH.rz;
  const r = Math.hypot(u, v) + 0.12 * nF(x / 160, z / 160);
  return 1 - smoothstep(0.78, 1.12, r);
}

/** Marsh ground: low flats ~0.7 m with meandering creeks and pans below the water. */
function marshGround(x: number, z: number) {
  const flat = 0.72 + 0.28 * fbm(nG, x / 120, z / 120, 2);
  // Creeks: thin bands where a warped noise crosses zero.
  const wx = x + 40 * nF(x / 90, z / 90);
  const wz = z + 40 * nF(x / 90 + 7, z / 90 - 3);
  const c = Math.abs(nG(wx / 230, wz / 140));
  const creek = 1 - smoothstep(0.035, 0.09, c);
  // Salt pans.
  const pan = smoothstep(0.55, 0.68, nF(x / 70 + 11, z / 70 - 5));
  return flat - creek * 1.4 - pan * 1.0;
}

function marsh(x: number, z: number, h: number) {
  const m = marshMask(x, z);
  if (m <= 0) return h;
  // Lagoon side: raise the shelving floor into flats; land side: lower the coastal grass into them.
  return lerp(h, marshGround(x, z), m);
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

/** Mainland height with this pass's features (called last in `mainlandHeight`). */
export function featuresTerrain(x: number, z: number, h: number): number {
  if (z > -11700 && z < -10700 && x > 1600 && x < 2600) h = dam(x, z, h);
  if (z > -7200 && z < -4900 && x > GORGE.x0 && x < GORGE.x1) h = gorge(x, z, h);
  if (z > -4600 && z < -1200 && x > CLIFFS.x0 - 50 && x < CLIFFS.x1 + 50) h = cliffs(x, z, h);
  if (z > -2600 && z < -1500 && x > -2400 && x < 200) h = marsh(x, z, h);
  return h;
}

/** Land-cover tweaks (called at the end of `mainlandZones`): the reservoir is water, the saltings are reed beds. */
export function featuresZones(x: number, z: number, out: MainlandZones) {
  if (z > -2600 && z < -1500 && x > -2400 && x < 200) {
    const m = marshMask(x, z);
    if (m > 0.35) {
      out.channel = Math.min(out.channel, 1.25);
      out.sd = Math.max(out.sd, 140);
    }
  }
  // The dam body: dressed by its kit (no trees, no river-bed colour on the faces).
  if (x > 1600 && x < 2600 && z > -11700 && z < -10700 && !lakeBusy) {
    const L = getLake();
    const dx = x - L.centre[0];
    const dz = z - L.centre[1];
    const u = dx * L.across[0] + dz * L.across[1];
    const v = dx * L.down[0] + dz * L.down[1];
    if (Math.abs(u) < L.half + 8 && v > -30 && v < 90 && Math.abs(mainlandHeight(x, z) - damSurface(u, v)) < 0.5) {
      out.pad = Math.max(out.pad, 0.3);
      out.channel = Math.max(out.channel, 1.8);
    }
  }
  if (inLakeRegion(x, z)) {
    const L = getLake();
    const h = mainlandHeight(x, z);
    if (h < L.level + 0.3) out.channel = Math.min(out.channel, 0.5);
    else if (h < L.level + 1.6) out.channel = Math.min(out.channel, 1.2);
  }
}
