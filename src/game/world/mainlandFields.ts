import { createNoise2D } from "../core/noise";
import { smoothstep } from "../core/math";
import { coastDistanceAt, createZones, getPads, mainlandHeight, mainlandZones, type MainlandZones, type Pad } from "./mainland";
import { CASTLE } from "./mainlandLayout";

/**
 * Mainland farmland patchwork: a jittered Voronoi quilt of fields, painted
 * per fragment by the streamed terrain (GLSL below) and queried on the CPU
 * (same hash, float32-rounded) by scatter code that must keep off fields.
 *
 * Cells are ~FIELD_CELL m across; each picks a crop from its district's set
 * and a row direction. The terrain supplies the per-vertex "farm" weight
 * (where fields are allowed at all) and "kind" (lowland / plateau / vineyard).
 */

export const FIELD_CELL = 150;
export const FIELD_JITTER = 0.8;

/** Crop ids (index into FIELD_LOOKS / the shader's tables). */
export const FIELD_USES = ["hay", "pasture", "wheat", "ploughed", "sunflower", "lavender", "vineyard", "stubble"] as const;
export type FieldUse = (typeof FIELD_USES)[number];

/** Row colour, gap colour, stripe strength, headland width (m), cover, row spacing (m). */
export const FIELD_LOOKS: Record<FieldUse, { row: string; gap: string; stripes: number; headland: number; cover: number; spacing: number }> = {
  hay: { row: "#c4e37a", gap: "#94cf55", stripes: 0.55, headland: 2, cover: 0.9, spacing: 7 },
  pasture: { row: "#9ee05a", gap: "#9ee05a", stripes: 0, headland: 0, cover: 0.45, spacing: 1 },
  wheat: { row: "#f0d47a", gap: "#d9b552", stripes: 0.45, headland: 3, cover: 0.95, spacing: 1.6 },
  ploughed: { row: "#b98656", gap: "#8a5c3a", stripes: 0.8, headland: 3, cover: 0.95, spacing: 1.3 },
  sunflower: { row: "#e3c832", gap: "#6f9a38", stripes: 0.6, headland: 3, cover: 0.95, spacing: 1.1 },
  lavender: { row: "#a284e6", gap: "#7f9468", stripes: 0.75, headland: 3, cover: 0.95, spacing: 1.8 },
  vineyard: { row: "#8fb04f", gap: "#c4a676", stripes: 0.75, headland: 3.5, cover: 0.92, spacing: 2.4 },
  stubble: { row: "#e6cf8e", gap: "#cdb26a", stripes: 0.35, headland: 2.5, cover: 0.9, spacing: 3 },
};

/** Crops per district kind (0 lowland, 1 plateau, 2 vineyard): 8 slots each, picked by cell hash. */
export const FIELD_SETS: [FieldUse[], FieldUse[], FieldUse[]] = [
  ["hay", "pasture", "wheat", "ploughed", "sunflower", "pasture", "hay", "lavender"],
  ["wheat", "stubble", "ploughed", "sunflower", "wheat", "hay", "stubble", "ploughed"],
  ["vineyard", "vineyard", "vineyard", "vineyard", "vineyard", "pasture", "vineyard", "vineyard"],
];

const f32 = Math.fround;
const fract = (v: number) => f32(v - Math.floor(v));

/** Hash without sine (Hoskins), float32 like the GPU: vec2 → vec2 in [0,1). */
export function fieldHash(px: number, py: number): [number, number] {
  let x = fract(f32(px * 0.1031));
  let y = fract(f32(py * 0.103));
  let z = fract(f32(px * 0.0973));
  const d = f32(f32(x * f32(y + 33.33)) + f32(y * f32(z + 33.33)) + f32(z * f32(x + 33.33)));
  x = f32(x + d);
  y = f32(y + d);
  z = f32(z + d);
  return [fract(f32(f32(x + y) * z)), fract(f32(f32(x + z) * y))];
}

export type FieldHit = { cellX: number; cellZ: number; use: FieldUse; angle: number; edge: number };

/** Field at (x, z) for a district kind: its crop, row angle and distance to the field edge (m). */
export function fieldAt(x: number, z: number, kind: 0 | 1 | 2): FieldHit {
  const gx = x / FIELD_CELL;
  const gz = z / FIELD_CELL;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  let best = 1e9;
  let bx = 0;
  let bz = 0;
  let sx = 0;
  let sz = 0;
  for (let j = -1; j <= 1; j += 1)
    for (let i = -1; i <= 1; i += 1) {
      const h = fieldHash(ix + i, iz + j);
      const cx = ix + i + 0.5 + (h[0] - 0.5) * FIELD_JITTER;
      const cz = iz + j + 0.5 + (h[1] - 0.5) * FIELD_JITTER;
      const d = (cx - gx) ** 2 + (cz - gz) ** 2;
      if (d < best) {
        best = d;
        bx = ix + i;
        bz = iz + j;
        sx = cx;
        sz = cz;
      }
    }
  let edge = 1e9;
  for (let j = -1; j <= 1; j += 1)
    for (let i = -1; i <= 1; i += 1) {
      const cx0 = bx + i;
      const cz0 = bz + j;
      if (cx0 === bx && cz0 === bz) continue;
      const h = fieldHash(cx0, cz0);
      const cx = cx0 + 0.5 + (h[0] - 0.5) * FIELD_JITTER;
      const cz = cz0 + 0.5 + (h[1] - 0.5) * FIELD_JITTER;
      const mx = (sx + cx) / 2;
      const mz = (sz + cz) / 2;
      const nx = cx - sx;
      const nz = cz - sz;
      const l = Math.hypot(nx, nz);
      edge = Math.min(edge, ((mx - gx) * nx + (mz - gz) * nz) / l);
    }
  const h = fieldHash(bx + 71, bz - 37);
  const set = FIELD_SETS[kind];
  return { cellX: bx, cellZ: bz, use: set[Math.min(7, Math.floor(h[0] * 8))], angle: h[1] * Math.PI, edge: edge * FIELD_CELL };
}

/** GLSL twin of `fieldHash` / `fieldAt` (cell, edge distance in m, crop slot, row angle). */
export const FIELD_GLSL = /* glsl */ `
vec2 fieldHash(vec2 p) {
  vec3 p3 = fract(vec3(p.x * 0.1031, p.y * 0.103, p.x * 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract(vec2((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y));
}
// xy: cell id, z: distance to the field edge (m), w: unused.
vec4 fieldCell(vec2 w) {
  vec2 g = w / ${FIELD_CELL.toFixed(1)};
  vec2 ip = floor(g);
  float best = 1e9;
  vec2 bc = vec2(0.0);
  vec2 bs = vec2(0.0);
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 c = ip + vec2(float(i), float(j));
      vec2 s = c + 0.5 + (fieldHash(c) - 0.5) * ${FIELD_JITTER.toFixed(2)};
      vec2 d = s - g;
      float dd = dot(d, d);
      if (dd < best) { best = dd; bc = c; bs = s; }
    }
  float edge = 1e9;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 c = bc + vec2(float(i), float(j));
      if (i == 0 && j == 0) continue;
      vec2 s = c + 0.5 + (fieldHash(c) - 0.5) * ${FIELD_JITTER.toFixed(2)};
      vec2 n = s - bs;
      edge = min(edge, dot((bs + s) * 0.5 - g, n) / length(n));
    }
  return vec4(bc, edge * ${FIELD_CELL.toFixed(1)}, 0.0);
}
`;

// ---------------------------------------------------------------------------
// Land cover shared by the terrain painter and scatter (woods / farmland)
// ---------------------------------------------------------------------------


const WORLD_SEED = 7331; // = island.ts WORLD_SEED (not imported: island imports the mainland)
const forestNoise = createNoise2D(WORLD_SEED + 12);
const farmNoise = createNoise2D(WORLD_SEED + 913);

export type MainlandCover = {
  /** Woodland density 0..1. */
  woods: number;
  /** Farmland weight 0..1 (fields painted where > ~0.5). */
  farm: number;
  /** Field district: 0 lowland, 1 plateau, 2 vineyard. */
  kind: 0 | 1 | 2;
};

function woodsAt(x: number, z: number, h: number, Z: MainlandZones) {
  const f = forestNoise(x / 220, z / 220);
  let woods = smoothstep(0.15, 0.55, f) * (1 - Z.plateau * 0.6) * (1 - Z.city) * (1 - Z.pad) * (1 - Z.dune * 0.7) * (1 - Z.vineyard);
  // Ashcrown's pine skirts.
  if (Z.volcR < 5200) woods = Math.max(woods, (1 - smoothstep(2600, 5000, Z.volcR)) * (1 - smoothstep(380, 640, h)) * smoothstep(-0.5, 0.2, f));
  // Hollowpine's pinewoods (world/terrain/hollowpine.ts): near-continuous, glades from the noise.
  if (Z.forest > 0) woods = Math.max(woods, Z.forest * smoothstep(-0.8, -0.25, f));
  return woods * (1 - Z.lava);
}

// ---------------------------------------------------------------------------
// Whole-field decisions
//
// Fields used to be masked by a smooth per-vertex weight (coast distance,
// slope, woods, districts) thresholded per fragment, so the mask's contour cut
// straight through Voronoi fields: slivers and spikes along the shore, lumpy
// part-fields against woods, and — on the coarse streamed LODs (71 m vertex
// spacing) — triangle-shaped teeth. Now every cell is accepted or rejected as a
// whole from its site (+ probes round its outline for the coast), and the
// per-vertex weight encodes the signed distance to the border between
// accepted and rejected cells, which linear interpolation reproduces exactly
// along the (straight) Voronoi edges. Only river banks and steep cuttings still
// trim fields per vertex.
// ---------------------------------------------------------------------------

/** Shore buffer: every probe round a field must be at least this far inland (m). */
const COAST_BUFFER = 170;
/** Metres of signed edge distance per unit of farm weight (> leaf vertex spacing × √2 × 2). */
const EDGE_SCALE = 30;
/** Farm weight on an accepted/rejected border (the terrain shader's coverage threshold). */
const EDGE_WEIGHT = 0.51;

type CellInfo = { ok: boolean; kind: 0 | 1 | 2 };
const cellCache = new Map<number, CellInfo>();
const siteZones = createZones();

function cellSite(ix: number, iz: number): [number, number] {
  const h = fieldHash(ix, iz);
  return [(ix + 0.5 + (h[0] - 0.5) * FIELD_JITTER) * FIELD_CELL, (iz + 0.5 + (h[1] - 0.5) * FIELD_JITTER) * FIELD_CELL];
}

function cellInfo(ix: number, iz: number): CellInfo {
  const key = (ix + 20000) * 40000 + (iz + 20000);
  const hit = cellCache.get(key);
  if (hit) return hit;
  const [sx, sz] = cellSite(ix, iz);
  const Z = mainlandZones(sx, sz, siteZones);
  const kind: 0 | 1 | 2 = Z.vineyard > 0.5 ? 2 : Z.plateau > 0.4 ? 1 : 0;
  const info: CellInfo = { ok: false, kind };
  cellCache.set(key, info);
  if (Z.sd < COAST_BUFFER + 40) return info;
  const district = smoothstep(-0.35, 0.05, farmNoise(sx / 1400, sz / 1400)) * (1 - Z.city) + Z.plateau * 0.8 + Z.vineyard;
  if (district < 0.5) return info;
  if (Z.dune > 0.15 || Z.pad > 0.15 || Z.lava > 0.02 || Z.castle > 0.3 || Z.city > 0.5 || Z.channel < 3 || Z.forest > 0.2) return info;
  const h = mainlandHeight(sx, sz);
  if (h < 3.5 || h > 360) return info;
  if (woodsAt(sx, sz, h, Z) > 0.45) return info;
  // Probe the outline: shore buffer, site clearance, and the broad slope.
  const maxGrade = kind === 2 ? 0.3 : 0.1;
  const g = Math.hypot(mainlandHeight(sx + 20, sz) - h, mainlandHeight(sx, sz + 20) - h) / 20;
  if (g > maxGrade || !siteClear(sx, sz)) return info;
  const R = FIELD_CELL * 0.55;
  for (let k = 0; k < 6; k += 1) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    const px = sx + Math.cos(a) * R;
    const pz = sz + Math.sin(a) * R;
    if (coastDistanceAt(px, pz) < COAST_BUFFER || !siteClear(px, pz)) return info;
    if (Math.abs(mainlandHeight(px, pz) - h) / R > maxGrade) return info;
  }
  info.ok = true;
  return info;
}

/** Margin (m) kept between fields and the castle hill / any site pad's blend ring. */
const SITE_MARGIN = 70;
/** Castle hill (climb, walls, courtyard): its zone fades out at 420 m. */
const CASTLE_CLEAR = 420 + SITE_MARGIN;

function padClearance(p: Pad, x: number, z: number) {
  if (p.rect) {
    const c = Math.cos(p.rect.angle);
    const s = Math.sin(p.rect.angle);
    const lx = (x - p.x) * c + (z - p.z) * s;
    const lz = -(x - p.x) * s + (z - p.z) * c;
    return Math.hypot(Math.max(0, Math.abs(lx) - p.rect.hl), Math.max(0, Math.abs(lz) - p.rect.hw)) - p.blend;
  }
  return Math.hypot(x - p.x, z - p.z) - p.r - p.blend;
}

/** Off the castle hill and clear of every site pad (town, villages, winery, springs, stadium, airfield…). */
function siteClear(x: number, z: number) {
  if (Math.hypot((x - CASTLE[0]) * 0.92, (z - CASTLE[1]) * 1.08) < CASTLE_CLEAR) return false;
  for (const p of getPads()) {
    if (Math.abs(x - p.x) > 2500 || Math.abs(z - p.z) > 2500) continue;
    if (padClearance(p, x, z) < SITE_MARGIN) return false;
  }
  return true;
}

/** Field cell at (x, z) and its signed distance (m) to the accepted-field border (+ inside an accepted cell). */
function fieldBorder(x: number, z: number): { sd: number; kind: 0 | 1 | 2 } {
  const gx = x / FIELD_CELL;
  const gz = z / FIELD_CELL;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  let best = 1e9;
  let bx = 0;
  let bz = 0;
  let sx = 0;
  let sz = 0;
  for (let j = -1; j <= 1; j += 1)
    for (let i = -1; i <= 1; i += 1) {
      const h = fieldHash(ix + i, iz + j);
      const cx = ix + i + 0.5 + (h[0] - 0.5) * FIELD_JITTER;
      const cz = iz + j + 0.5 + (h[1] - 0.5) * FIELD_JITTER;
      const d = (cx - gx) ** 2 + (cz - gz) ** 2;
      if (d < best) {
        best = d;
        bx = ix + i;
        bz = iz + j;
        sx = cx;
        sz = cz;
      }
    }
  const own = cellInfo(bx, bz);
  let edge = 1e9;
  for (let j = -1; j <= 1; j += 1)
    for (let i = -1; i <= 1; i += 1) {
      if (i === 0 && j === 0) continue;
      if (cellInfo(bx + i, bz + j).ok === own.ok) continue;
      const h = fieldHash(bx + i, bz + j);
      const cx = bx + i + 0.5 + (h[0] - 0.5) * FIELD_JITTER;
      const cz = bz + j + 0.5 + (h[1] - 0.5) * FIELD_JITTER;
      const nx = cx - sx;
      const nz = cz - sz;
      edge = Math.min(edge, (((sx + cx) / 2 - gx) * nx + ((sz + cz) / 2 - gz) * nz) / Math.hypot(nx, nz));
    }
  edge *= FIELD_CELL;
  return { sd: own.ok ? edge : -edge, kind: own.kind };
}

/** Woods / farmland at a point, given its zones, height and slope (1 − normal.y). */
export function mainlandCover(x: number, z: number, h: number, slope: number, Z: MainlandZones, out: MainlandCover): MainlandCover {
  const woods = woodsAt(x, z, h, Z);
  const border = fieldBorder(x, z);
  let farm = Math.min(1, Math.max(0, EDGE_WEIGHT + border.sd / EDGE_SCALE));
  // Local trims only: river banks and genuinely steep cuttings / banks.
  if (farm > 0) farm = Math.min(farm, (1 - smoothstep(0.16, 0.24, slope)) * smoothstep(1.6, 3, Z.channel));
  out.woods = woods;
  out.farm = farm;
  out.kind = border.kind;
  return out;
}

/**
 * A farmed field cell (whole-cell accept, as the terrain paints it): Voronoi
 * site, district kind, crop and row angle (shader convention: rows run
 * perpendicular to (cos angle, sin angle)) — or null when (ix, iz) isn't a field.
 */
export function fieldCell(ix: number, iz: number): { x: number; z: number; kind: 0 | 1 | 2; use: FieldUse; angle: number } | null {
  const info = cellInfo(ix, iz);
  if (!info.ok) return null;
  const [x, z] = cellSite(ix, iz);
  const h = fieldHash(ix + 71, iz - 37);
  return { x, z, kind: info.kind, use: FIELD_SETS[info.kind][Math.min(7, Math.floor(h[0] * 8))], angle: h[1] * Math.PI };
}
