import { createNoise2D } from "../core/noise";
import { smoothstep } from "../core/math";
import { MOUNTAIN, SEA_LEVEL, WORLD_SEED, WORLD_SIZE, naturalHeight } from "./island";
import { getLandscape, landAt, type LandUse } from "./landscape";

/**
 * Biome map for Cycloop Island.
 *
 * Pure, deterministic functions of (x, z): every client derives the same
 * biome layout. Built from natural terrain height, slope, distance to the
 * coast and a few seeded noise fields. Other areas (fauna, props, audio…)
 * can query `biomeAt` to decide what belongs where.
 */

export type Biome =
  /** Open water deeper than ~3 m */
  | "sea"
  /** Shallow water near the coast (seagrass, kelp, lily pads in calm coves) */
  | "shallows"
  /** Sand above the waterline */
  | "beach"
  /** Marshy shoreline with reeds and cattails */
  | "wetland"
  /** Harbour village around the start/finish */
  | "village"
  /** Planned farm parcels: fields, orchards, pasture, farmyards (see `fieldAt` / world/landscape.ts) */
  | "farmland"
  /** Open grassy meadow with wildflowers and lone trees */
  | "meadow"
  /** Terraced olive groves on gentle hillsides */
  | "olive"
  /** Mixed broadleaf / conifer forest */
  | "forest"
  /** Upper mountain: silver birch, autumn maples, pines */
  | "highland"
  /** Bamboo grove on the upper mountain */
  | "bamboo"
  /** Rocky, windswept summit dome */
  | "alpine";

export type FieldKind = LandUse;

export type FieldInfo = {
  kind: FieldKind;
  /** Stable parcel id (hash of the parcel cell). */
  id: number;
  /** Parcel centre (world). */
  cx: number;
  cz: number;
  /** Unit vector along the crop rows (world XZ). */
  rowX: number;
  rowZ: number;
  /** Distance between rows in metres (0 = no rows). */
  spacing: number;
  /** Distance to the nearest parcel edge in metres (hedgerows / margins). */
  edge: number;
};

const forestNoise = createNoise2D(WORLD_SEED + 12);
const meadowNoise = createNoise2D(WORLD_SEED + 13);
const farmNoise = createNoise2D(WORLD_SEED + 401);
const oliveNoise = createNoise2D(WORLD_SEED + 402);
const marshNoise = createNoise2D(WORLD_SEED + 403);
const bambooNoise = createNoise2D(WORLD_SEED + 404);
const highNoise = createNoise2D(WORLD_SEED + 405);

/** Harbour village centre (start/finish straight). */
export const VILLAGE = { x: -120, z: 800, rx: 330, rz: 120 };


// ---------------------------------------------------------------------------
// Coast distance (lazy grid + chamfer distance transform)
// ---------------------------------------------------------------------------

const CELL = 16;
const N = Math.ceil(WORLD_SIZE / CELL) + 1;
let coastGrid: Float32Array | null = null;

function buildCoastGrid() {
  const half = WORLD_SIZE / 2;
  const land = new Uint8Array(N * N);
  for (let j = 0; j < N; j += 1) {
    for (let i = 0; i < N; i += 1) {
      land[j * N + i] = naturalHeight(-half + i * CELL, -half + j * CELL) > SEA_LEVEL ? 1 : 0;
    }
  }
  // Two chamfer passes: distance (in cells) to the nearest cell of the other kind.
  const INF = 1e6;
  const d = new Float32Array(N * N);
  for (let k = 0; k < N * N; k += 1) {
    const i = k % N;
    const j = (k - i) / N;
    const me = land[k];
    let border = false;
    if (i > 0 && land[k - 1] !== me) border = true;
    else if (i < N - 1 && land[k + 1] !== me) border = true;
    else if (j > 0 && land[k - N] !== me) border = true;
    else if (j < N - 1 && land[k + N] !== me) border = true;
    d[k] = border ? 0.5 : INF;
  }
  const D = Math.SQRT2;
  for (let j = 0; j < N; j += 1) {
    for (let i = 0; i < N; i += 1) {
      const k = j * N + i;
      let v = d[k];
      if (i > 0) v = Math.min(v, d[k - 1] + 1);
      if (j > 0) {
        v = Math.min(v, d[k - N] + 1);
        if (i > 0) v = Math.min(v, d[k - N - 1] + D);
        if (i < N - 1) v = Math.min(v, d[k - N + 1] + D);
      }
      d[k] = v;
    }
  }
  for (let j = N - 1; j >= 0; j -= 1) {
    for (let i = N - 1; i >= 0; i -= 1) {
      const k = j * N + i;
      let v = d[k];
      if (i < N - 1) v = Math.min(v, d[k + 1] + 1);
      if (j < N - 1) {
        v = Math.min(v, d[k + N] + 1);
        if (i < N - 1) v = Math.min(v, d[k + N + 1] + D);
        if (i > 0) v = Math.min(v, d[k + N - 1] + D);
      }
      d[k] = v;
    }
  }
  for (let k = 0; k < N * N; k += 1) d[k] = (land[k] ? 1 : -1) * Math.min(d[k], 400) * CELL;
  return d;
}

/**
 * Approximate signed distance to the coastline in metres: positive on land,
 * negative at sea. Resolution ~16 m (bilinear).
 */
export function coastDistance(x: number, z: number): number {
  const g = (coastGrid ??= buildCoastGrid());
  const half = WORLD_SIZE / 2;
  const fx = Math.min(N - 1.001, Math.max(0, (x + half) / CELL));
  const fz = Math.min(N - 1.001, Math.max(0, (z + half) / CELL));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const k = j * N + i;
  const a = g[k] + (g[k + 1] - g[k]) * tx;
  const b = g[k + N] + (g[k + N + 1] - g[k + N]) * tx;
  return a + (b - a) * tz;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function slopeAt(x: number, z: number) {
  const d = 3;
  const dx = naturalHeight(x + d, z) - naturalHeight(x - d, z);
  const dz = naturalHeight(x, z + d) - naturalHeight(x, z - d);
  return Math.hypot(dx, dz) / (2 * d);
}

/** Integer hash → [0, 1). */
export function hash2(a: number, b: number) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ WORLD_SEED;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Forest density noise (shared with terrain colouring). */
export function forestAt(x: number, z: number) {
  return forestNoise(x / 220, z / 220) + meadowNoise(x / 45, z / 45) * 0.25;
}

export function inVillage(x: number, z: number) {
  const dx = (x - VILLAGE.x) / VILLAGE.rx;
  const dz = (z - VILLAGE.z) / VILLAGE.rz;
  return dx * dx + dz * dz < 1;
}

/** Farmland suitability in [0, 1] (low, flat, inland, noise-selected). */
export function farmWeight(x: number, z: number, h: number, coast: number) {
  const n = farmNoise(x / 520, z / 520) + 0.3 + 0.25 * smoothstep(200, 700, z);
  return (
    smoothstep(-0.05, 0.15, n) *
    smoothstep(3, 6, h) *
    (1 - smoothstep(55, 70, h)) *
    smoothstep(35, 70, coast)
  );
}

// ---------------------------------------------------------------------------
// Fields — see world/landscape.ts (the land-use plan)
// ---------------------------------------------------------------------------

/**
 * Farm parcel at (x, z) from the land-use plan, or null. Kind, row direction
 * and spacing come from the parcel; `edge` is the distance to its boundary.
 */
export function fieldAt(x: number, z: number): FieldInfo | null {
  const s = landAt(x, z);
  if (!s.id) return null;
  const p = getLandscape().parcels[s.id - 1];
  return { kind: p.use, id: p.id, cx: p.cx, cz: p.cz, rowX: p.rowX, rowZ: p.rowZ, spacing: p.spacing, edge: s.edge };
}

// ---------------------------------------------------------------------------
// Biome
// ---------------------------------------------------------------------------

/** Height of olive terraces' contour steps, metres. */
export const TERRACE_STEP = 3.2;

/**
 * Biome at a world position. Pure & deterministic. Cost: a handful of noise
 * lookups plus `naturalHeight` (avoid calling it per frame per object).
 */
export function biomeAt(x: number, z: number): Biome {
  const h = naturalHeight(x, z);
  const coast = coastDistance(x, z);
  if (h < SEA_LEVEL) {
    return h > SEA_LEVEL - 3.2 && coast > -70 ? "shallows" : "sea";
  }
  const marsh = marshNoise(x / 160, z / 160);
  if (coast < 34 && h < SEA_LEVEL + 3.5 && marsh > 0.25 && !inVillage(x, z)) return "wetland";
  if (h < SEA_LEVEL + 2.2 || coast < 12) return "beach";
  if (inVillage(x, z)) return "village";
  // Planned farm parcels (fields, orchards, yards…) — see world/landscape.ts.
  if (landAt(x, z).id) return "farmland";

  const slope = slopeAt(x, z);
  const mountain = Math.hypot(x - MOUNTAIN.x, z - MOUNTAIN.z);

  // Upper mountain bands.
  if (h > 150 && slope < 0.5) return "alpine";
  if (h > 84 && mountain < 650) {
    const b = bambooNoise(x / 260, z / 260) + highNoise(x / 60, z / 60) * 0.12;
    if (b > 0.38 && slope < 0.55) return "bamboo";
    return "highland";
  }


  const olive = oliveNoise(x / 300, z / 300) + highNoise(x / 90, z / 90) * 0.15;
  if (olive > 0.3 && h > 12 && h < 84 && slope > 0.05 && slope < 0.4) return "olive";

  if (forestAt(x, z) > 0.18) return "forest";
  return "meadow";
}

/** Cheap 0..1 "autumn-ness" for highland colouring / species mix. */
export function autumnAt(x: number, z: number) {
  return smoothstep(-0.2, 0.5, highNoise(x / 120 + 9, z / 120 - 4));
}
