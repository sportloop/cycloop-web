import { createNoise2D, fbm } from "../../core/noise";
import { clamp, lerp, smoothstep } from "../../core/math";
import { NODE } from "../mainlandLayout";
import type { MainlandZones } from "../mainland";
import { catmull, PolyIndex, resample } from "../polyIndex";

/**
 * Hollowpine: the forest island north-west of the mainland (planning map
 * node H / H2, docs/cycloopia-map.py; placed at the mainland's 0.7× scale
 * with `mapToWorld`). A rolling, densely wooded upland (~40–100 m) on rocky
 * cliffs where it faces the mainland and long shelving shores to the west and
 * north, with:
 *
 *  - Hollow Fell, a 250 m ski hill above the village (cleared runs, a summer
 *    chairlift), Sawtooth Knoll and the knoll in Hollow Gap (the gravel
 *    loop's punchy climbs), scattered rocky knolls;
 *  - Hollow Water (big lake, the gravel loop's lakeside), Pine Lake (the
 *    paved loop's lake, a waterfall off the escarpment on its north shore)
 *    and Mirror Tarn by the shore road;
 *  - the east headland reaching for the volcano's west foot across the
 *    Narrows (the stone-arch bridge), and Bridgehead Point on the south coast
 *    where the suspension bridge from node A lands.
 *
 * Roads: world/roads/hollowpine.ts. Dressing: render/mainland/hollowpine.
 * Pure, deterministic, cheap bounding-box early-out (`hollowpineTerrain` is
 * composed into world/mainland.ts `mainlandHeight` with `max`, zones via
 * `hollowpineZones`).
 */

export type XZ = [number, number];

const SEED = 7331 + 9000 + 171;
const nCoast = createNoise2D(SEED + 1);
const nUp = createNoise2D(SEED + 2);
const nDet = createNoise2D(SEED + 3);
const nKnoll = createNoise2D(SEED + 4);
const nKnollMask = createNoise2D(SEED + 5);
const nRock = createNoise2D(SEED + 6);

export const HP_SEA_FLOOR = -22;

// ---------------------------------------------------------------------------
// Layout (world XZ, metres)
// ---------------------------------------------------------------------------

/** Suspension bridge: from node A on the mainland (west road) north-north-west to H on Bridgehead Point. */
const SUS_DIR: XZ = (() => {
  // Towards the map's H (332, 300) at the mainland scale.
  const dx = -3953.3 - NODE.A[0];
  const dz = -12166.7 - NODE.A[1];
  const l = Math.hypot(dx, dz);
  return [dx / l, dz / l];
})();

/**
 * The suspension crossing, by distance `s` (m) from A along `dir`: the
 * approach viaduct climbs off the beach to the south anchorage, side span,
 * 1,200 m main span between the towers, side span, north anchorage set into
 * the cliff of Bridgehead Point, and H on the clifftop.
 */
export const SUSPENSION = {
  a: [NODE.A[0], NODE.A[1]] as XZ,
  dir: SUS_DIR,
  /** Approach viaduct begins (off the beach). */
  approach: 70,
  southAnchor: 950,
  southTower: 1250,
  northTower: 2450,
  northAnchor: 2760,
  /** Cliff edge of Bridgehead Point. */
  cliff: 2835,
  /** H: the bridge's end on the island (forest road beyond). */
  end: 3150,
  /** Deck level at the anchorages / towers and the hump at mid-span. */
  deck: 40,
  hump: 6.5,
  /** Tower top above the sea. */
  towerTop: 178,
  /** Main-cable low point above the deck at mid-span. */
  sag: 4,
};

export const susPoint = (s: number): XZ => [SUSPENSION.a[0] + SUSPENSION.dir[0] * s, SUSPENSION.a[1] + SUSPENSION.dir[1] * s];

/** Junctions and places on the island. */
export const HP = {
  centre: [-4000, -14150] as XZ,
  /** H: the suspension bridge's island end (section joint: bridge → forest road). */
  H: susPoint(SUSPENSION.end),
  /** H2: Hollowpine village crossroads (headland road / forest road through, Logging Trail north, Shore Road south). */
  H2: [-2620, -13640] as XZ,
  /** Pine Lake's west end: forest road through, the Logging Trail back from the west, the Shore Road from the east. */
  JW: [-3925, -13262] as XZ,
  /** The Narrows Bridge's west abutment on the headland. */
  abutment: [-1965, -13660] as XZ,
  /** Village square (south-east quadrant of the crossroads). */
  square: [-2560, -13570] as XZ,
  church: [-2700, -13560] as XZ,
  /** Sawmill yard on the Logging Trail. */
  sawmill: [-2925, -14905] as XZ,
  /** Logging clear-cut (log piles, stumps) north-west of the sawmill. */
  clearcut: [-3330, -15220] as XZ,
};

/** The Narrows Bridge's centreline from the volcano's west foot (Wf) over the strait to the headland. */
export const NARROWS_VIA: XZ[] = [
  [-1180, -13540],
  [-1390, -13605],
  [-1600, -13640],
  [-1800, -13656],
];

export type Lake = { id: string; name: string; x: number; z: number; rx: number; rz: number; yaw: number; level: number; depth: number; seed: number };

export const LAKES: Lake[] = [
  { id: "hollow-water", name: "Hollow Water", x: -4720, z: -14860, rx: 640, rz: 360, yaw: -0.2, level: 36, depth: 9, seed: 1 },
  { id: "pine-lake", name: "Pine Lake", x: -3420, z: -13385, rx: 400, rz: 170, yaw: 0.08, level: 50, depth: 7, seed: 2 },
  { id: "mirror-tarn", name: "Mirror Tarn", x: -2365, z: -13225, rx: 130, rz: 85, yaw: 0.5, level: 38, depth: 4, seed: 3 },
];
export const lakeById = (id: string) => LAKES.find((l) => l.id === id)!;

/**
 * Pine Lake waterfall: a stream off the upland drops over the escarpment on
 * the lake's north shore into a plunge pool beside the forest road, then
 * runs under the road into the lake.
 */
export const FALLS = {
  /** Lip of the falls (top) and the plunge pool's centre. */
  lip: [-3380, -13704] as XZ,
  pool: [-3381, -13676] as XZ,
  top: 80.5,
  poolLevel: 52.4,
  poolR: 15,
  /** The escarpment (W → E) and its heights below / above. */
  scarp: [
    [-3640, -13688],
    [-3130, -13708],
  ] as [XZ, XZ],
  low: 56,
  high: 83,
  /** The stream above the lip (from the fell) and below the pool (to the lake). */
  upper: [
    [-3330, -14080],
    [-3365, -13900],
    [-3372, -13790],
    [-3380, -13710],
  ] as XZ[],
  lower: [
    [-3381, -13670],
    [-3384, -13630],
    [-3390, -13585],
    [-3396, -13548],
  ] as XZ[],
};

/** Hills: Hollow Fell (ski hill), Sawtooth Knoll, the knoll in Hollow Gap, western downs. */
const HILLS: { x: number; z: number; h: number; rx: number; rz: number }[] = [
  { x: -2950, z: -14230, h: 205, rx: 430, rz: 380 },
  { x: -3680, z: -15420, h: 78, rx: 300, rz: 260 },
  { x: -4170, z: -13880, h: 52, rx: 280, rz: 240 },
  { x: -5350, z: -13950, h: 38, rx: 520, rz: 420 },
  { x: -4250, z: -12650, h: 26, rx: 420, rz: 300 },
];
export const SKI_HILL = { x: HILLS[0].x, z: HILLS[0].z, top: 0 };

/**
 * Ski runs on Hollow Fell's south-east face (cleared of trees; the summer
 * chairlift runs up beside the middle one): top → bottom, half width (m).
 */
export const SKI_RUNS: { pts: XZ[]; half: number }[] = [
  { pts: [[-2960, -14190], [-2900, -14040], [-2830, -13930], [-2760, -13840]], half: 22 },
  { pts: [[-2990, -14170], [-3060, -14030], [-3010, -13900], [-2930, -13800]], half: 18 },
  { pts: [[-2915, -14200], [-2760, -14120], [-2650, -14010], [-2600, -13900]], half: 16 },
];
/** Chairlift: valley station (by the Logging Trail out of the village) → top station. */
export const CHAIRLIFT = { bottom: [-2742, -13800] as XZ, top: [-2935, -14168] as XZ };

/** Coastline (closed). */
const COAST_PTS: XZ[] = [
  [-2050, -14620],
  [-2140, -14150],
  [-2010, -13880],
  [-1820, -13800],
  [-1748, -13665],
  [-1790, -13520],
  [-2000, -13460],
  [-2190, -13330],
  [-2330, -13060],
  [-2640, -12760],
  [-3050, -12430],
  [-3460, -12120],
  [-3870, -11930],
  [-4290, -12040],
  [-4800, -12260],
  [-5350, -12610],
  [-5800, -13160],
  [-6060, -13810],
  [-6110, -14460],
  [-5910, -15160],
  [-5510, -15760],
  [-4910, -16160],
  [-4150, -16310],
  [-3400, -16190],
  [-2800, -15860],
  [-2350, -15260],
];

const COAST_REACH = 900;
const coastLine = resample(catmull(COAST_PTS, true, 10), 20, true);
const coast = new PolyIndex(coastLine, true, COAST_REACH, 300);
const LAND_SIDE: 1 | -1 = (() => {
  const h = coast.nearest(HP.centre[0], HP.centre[1], 1e6);
  return h ? h.side : 1;
})();

/** World bounds of everything the island's terrain touches (land, cliffs, shelf). */
export const HOLLOWPINE_BOUNDS = {
  minX: coast.minX - 700,
  maxX: coast.maxX + 400,
  minZ: coast.minZ - 700,
  maxZ: coast.maxZ + 450,
};

const inBox = (x: number, z: number) => x > HOLLOWPINE_BOUNDS.minX && x < HOLLOWPINE_BOUNDS.maxX && z > HOLLOWPINE_BOUNDS.minZ && z < HOLLOWPINE_BOUNDS.maxZ;

/** Rocky-cliff coasts: the shores facing the mainland, the headland and Bridgehead Point. */
function cliffMask(x: number, z: number) {
  const g = (cx: number, cz: number, r: number) => Math.exp(-(((x - cx) ** 2 + (z - cz) ** 2) / (r * r)));
  // Bearing from the centre: the south-east half is cliff-bound.
  const dx = x - HP.centre[0];
  const dz = z - HP.centre[1];
  const l = Math.hypot(dx, dz) || 1;
  const se = smoothstep(-0.15, 0.45, (dx / l) * 0.62 + (dz / l) * 0.78);
  return clamp(Math.max(se * 0.85, g(-1850, -13665, 420), g(SUSPENSION_CLIFF[0], SUSPENSION_CLIFF[1], 520)), 0, 1);
}
const SUSPENSION_CLIFF = susPoint(SUSPENSION.cliff);

/** No coast wobble where the bridges land (they need the cliff exactly where it's planned). */
function wobbleMask(x: number, z: number) {
  const d1 = Math.hypot(x - -1760, z - -13665);
  const d2 = Math.hypot(x - SUSPENSION_CLIFF[0], z - SUSPENSION_CLIFF[1]);
  return smoothstep(200, 600, Math.min(d1, d2));
}

/** Signed distance (m) to Hollowpine's coast, with its wobble: + inland. */
export function hollowpineCoastSD(x: number, z: number) {
  const h = coast.nearest(x, z);
  let sd: number;
  if (h) sd = h.side === LAND_SIDE ? h.d : -h.d;
  else sd = coast.contains(x, z) ? COAST_REACH : -COAST_REACH;
  if (Math.abs(sd) >= COAST_REACH) return sd;
  return sd + fbm(nCoast, x / 900, z / 900, 3) * 75 * wobbleMask(x, z);
}

// ---------------------------------------------------------------------------
// Height
// ---------------------------------------------------------------------------

/** Rolling upland before lakes / scarp (absolute m). */
function upland(x: number, z: number, sd: number) {
  let h = 40 + 22 * smoothstep(150, 1100, sd) + fbm(nUp, x / 1150, z / 1150, 3) * 24 + fbm(nDet, x / 260, z / 260, 2) * 6;
  // Rocky knolls: ridged bumps in patches.
  const mask = smoothstep(0.0, 0.45, nKnollMask(x / 1300, z / 1300));
  if (mask > 0) {
    const k = 1 - Math.abs(nKnoll(x / 300, z / 300));
    h += k ** 6 * 46 * mask;
  }
  for (const H of HILLS) {
    const q = ((x - H.x) / H.rx) ** 2 + ((z - H.z) / H.rz) ** 2;
    if (q < 9) h += H.h * Math.exp(-q) * (1 + 0.06 * nRock(x / 90, z / 90));
  }
  // The headland: a rocky plateau reaching east to the Narrows (92 m at the cliff, ~72 m at the village).
  {
    const [ax, az] = [-1760, -13662];
    const [bx, bz] = HP.H2;
    const vx = bx - ax;
    const vz = bz - az;
    const L2 = vx * vx + vz * vz;
    const t = clamp(((x - ax) * vx + (z - az) * vz) / L2, 0, 1);
    const d = Math.hypot(x - (ax + vx * t), z - (az + vz * t));
    const top = lerp(92, 72, smoothstep(0.15, 1, t)) + nDet(x / 70, z / 70) * 1.2;
    const w = 1 - smoothstep(150 + 60 * t, 360 + 120 * t, d);
    if (w > 0) h = Math.max(h, lerp(h, top, w));
  }
  // Bridgehead Point: a level clifftop where the suspension bridge lands (~41 m).
  {
    const p = SUSPENSION_CLIFF;
    const d = Math.hypot(x - p[0], z - p[1]);
    const w = 1 - smoothstep(140, 420, d);
    if (w > 0) h = lerp(h, 41.5 + nDet(x / 60, z / 60) * 0.6, w);
  }
  return h;
}

function lakeDist(L: Lake, x: number, z: number) {
  const c = Math.cos(L.yaw);
  const s = Math.sin(L.yaw);
  const u = (x - L.x) * c + (z - L.z) * s;
  const v = -(x - L.x) * s + (z - L.z) * c;
  const a = Math.atan2(v / L.rz, u / L.rx);
  const r = Math.hypot(u / L.rx, v / L.rz) / (1 + 0.07 * Math.sin(3 * a + L.seed * 1.7) + 0.04 * Math.sin(5 * a + L.seed));
  // Approximate metres from the shore (+ outside).
  return (r - 1) * Math.sqrt(L.rx * L.rz) * (r > 1 ? 1 : 1);
}

/** Lake surface at (x, z) if (x, z) is over one of the lakes (shoreline + `margin` m), else null. */
export function hollowpineLakeAt(x: number, z: number, margin = 0): Lake | null {
  for (const L of LAKES) {
    if (Math.abs(x - L.x) > L.rx * 1.4 + margin || Math.abs(z - L.z) > L.rx * 1.4 + margin) continue;
    if (lakeDist(L, x, z) < margin) return L;
  }
  return null;
}

/** Distance (m) from (x, z) to a polyline (open). */
function polyDist(pts: XZ[], x: number, z: number) {
  let best = Infinity;
  let bt = 0;
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const vx = bx - ax;
    const vz = bz - az;
    const L = Math.hypot(vx, vz) || 1;
    const t = clamp(((x - ax) * vx + (z - az) * vz) / (L * L), 0, 1);
    const d = Math.hypot(x - (ax + vx * t), z - (az + vz * t));
    if (d < best) {
      best = d;
      bt = acc + t * L;
    }
    acc += L;
  }
  return { d: best, t: bt, length: acc };
}

/** Hollowpine's own height (absolute m): open-sea floor beyond its shelf. */
export function hollowpineHeight(x: number, z: number): number {
  if (!inBox(x, z)) return HP_SEA_FLOOR;
  const sd = hollowpineCoastSD(x, z);
  const cm = cliffMask(x, z);
  if (sd < 0) {
    // Shelving sea floor: steep off the cliffs, a long sandy shelf elsewhere.
    return HP_SEA_FLOOR + 20.2 * Math.exp(sd / lerp(330, 95, cm));
  }
  const U = upland(x, z, sd);
  const beach = 0.5 + 2.6 * smoothstep(0, 90, sd);
  const t = smoothstep(lerp(45, 0, cm), lerp(420, 24, cm), sd);
  let h = lerp(beach, U, t);
  // Rock bands in the cliffs (a little relief on the faces).
  if (cm > 0.3 && sd < 40) h += nRock(x / 18, z / 18) * 1.6 * cm * smoothstep(2, 10, sd);
  // Lakes: basins below their level, rims just above it, blending into the upland.
  for (const L of LAKES) {
    if (Math.abs(x - L.x) > L.rx + 420 || Math.abs(z - L.z) > L.rx + 420) continue;
    const d = lakeDist(L, x, z);
    if (d > 320) continue;
    if (d < 0) {
      h = L.level - Math.min(L.depth, 0.9 + -d * 0.11) + nDet(x / 25, z / 25) * 0.25;
    } else {
      const rim = L.level + 0.9 + d * 0.035;
      h = lerp(rim, Math.max(h, rim), smoothstep(4, 230, d));
    }
  }
  // The escarpment above Pine Lake's north shore (the waterfall drops off it).
  {
    const [[ax, az], [bx, bz]] = FALLS.scarp;
    const vx = bx - ax;
    const vz = bz - az;
    const L = Math.hypot(vx, vz);
    const u = ((x - ax) * vx + (z - az) * vz) / L;
    if (u > -260 && u < L + 260 && Math.abs(z - (az + (vz * u) / L)) < 260) {
      // North (−z) of the line is the high side; the face wanders a little.
      const nx = vz / L;
      const nz = -vx / L;
      const dn = (x - ax) * nx + (z - az) * nz + nRock(u / 60, 3.1) * 7;
      const along = 1 - smoothstep(L / 2 + 120, L / 2 + 240, Math.abs(u - L / 2));
      const low = Math.min(h, FALLS.low);
      const high = Math.max(h, FALLS.high + nRock(x / 40, z / 40) * 2.5);
      const face = lerp(low, high, smoothstep(-7, 7, dn));
      // Off the ends of the scarp the face merges back into the hillside.
      h = lerp(h, face, along * (1 - smoothstep(120, 240, Math.abs(dn))));
    }
  }
  // The waterfall stream: a notch above the lip, the plunge pool, the run down to the lake.
  {
    const up = polyDist(FALLS.upper, x, z);
    if (up.d < 30) {
      const bed = FALLS.top - 1.1 + (1 - up.t / up.length) * 9;
      h = Math.min(h, lerp(bed, h, smoothstep(3, 22, up.d)));
    }
    const pd = Math.hypot(x - FALLS.pool[0], z - FALLS.pool[1]);
    if (pd < FALLS.poolR + 18) h = Math.min(h, lerp(FALLS.poolLevel - 1.6, h, smoothstep(FALLS.poolR - 5, FALLS.poolR + 14, pd)));
    const lo = polyDist(FALLS.lower, x, z);
    if (lo.d < 24) {
      const bed = lerp(FALLS.poolLevel - 1.2, lakeById("pine-lake").level - 0.6, lo.t / lo.length);
      h = Math.min(h, lerp(bed, h, smoothstep(2.5, 16, lo.d)));
    }
  }
  return h;
}

/**
 * The Narrows: the strait between the headland and Ashcrown's west foot. The
 * volcano's skirt shoals the mainland's sea floor right across it, so the
 * mainland's side is scoured into a channel (~350 m wide at the waterline,
 * steep volcanic cliffs up towards Wf); the headland's own cliffs stand.
 */
export const NARROWS_CHANNEL: XZ[] = [
  [-1430, -14350],
  [-1560, -13660],
  [-1660, -12980],
];
const STRAIT_BOX = { minX: -2000, maxX: -1050, minZ: -14700, maxZ: -12600 };

function straitCarve(x: number, z: number, h: number) {
  if (x < STRAIT_BOX.minX || x > STRAIT_BOX.maxX || z < STRAIT_BOX.minZ || z > STRAIT_BOX.maxZ) return h;
  const c = polyDist(NARROWS_CHANNEL, x, z);
  if (c.d > 330) return h;
  const floor = -9 + nDet(x / 80, z / 80) * 1.5;
  return Math.min(h, lerp(floor, h, smoothstep(110, 320, c.d)));
}

/** Compose Hollowpine into another height (the mainland's): the higher wins. */
export function hollowpineTerrain(x: number, z: number, h: number): number {
  if (!inBox(x, z)) return h;
  return Math.max(straitCarve(x, z, h), hollowpineHeight(x, z));
}

/** Stream / pool surface under a road near the waterfall (null elsewhere): bridge-deck detection. */
export function hollowpineStreamAt(x: number, z: number): number | null {
  if (Math.abs(x - FALLS.pool[0]) > 120 || Math.abs(z - FALLS.pool[1]) > 220) return null;
  const lo = polyDist(FALLS.lower, x, z);
  if (lo.d < 9) return lerp(FALLS.poolLevel, lakeById("pine-lake").level, lo.t / lo.length);
  return null;
}

// ---------------------------------------------------------------------------
// Zones (terrain colour, flora, props)
// ---------------------------------------------------------------------------

/** Clear-cut / yard areas (few or no trees), and the village. */
const OPENINGS: { x: number; z: number; r: number; forest: number; pad: number }[] = [
  // Village round the crossroads.
  { x: HP.H2[0] + 40, z: HP.H2[1] + 40, r: 190, forest: 0, pad: 0.2 },
  // Sawmill yard and the clear-cut.
  { x: HP.sawmill[0], z: HP.sawmill[1], r: 70, forest: 0, pad: 0.2 },
  { x: HP.clearcut[0], z: HP.clearcut[1], r: 230, forest: 0.12, pad: 0 },
  // Bridgehead Point (the anchorage and the toll / viewpoint lay-by).
  { x: SUSPENSION_CLIFF[0], z: SUSPENSION_CLIFF[1], r: 150, forest: 0, pad: 0.17 },
  // The headland's bare rock by the Narrows.
  { x: -1880, z: -13662, r: 170, forest: 0.15, pad: 0 },
];

function skiRunDist(x: number, z: number) {
  let best = Infinity;
  for (const r of SKI_RUNS) best = Math.min(best, polyDist(r.pts, x, z).d - r.half);
  return best;
}

/**
 * Fill in the island's zones where it is land (it lies off the mainland's
 * coast, so the mainland's zones see open sea there): coast distance, the
 * forest mask, lakes (as water, like the river channel), clearings.
 */
export function hollowpineZones(x: number, z: number, out: MainlandZones) {
  if (!inBox(x, z)) return;
  const sd = hollowpineCoastSD(x, z);
  if (sd <= out.sd) return;
  out.sd = sd;
  out.dune = 0;
  out.plateau = 0;
  out.city = 0;
  out.valley = 0;
  out.vineyard = 0;
  out.ridge = 0;
  out.lava = 0;
  out.volcR = 1e9;
  let forest = smoothstep(25, 110, sd);
  let pad = 0;
  for (const o of OPENINGS) {
    const d = Math.hypot(x - o.x, z - o.z);
    if (d > o.r + 60) continue;
    const w = 1 - smoothstep(o.r * 0.7, o.r + 40, d);
    forest = lerp(forest, Math.min(forest, o.forest), w);
    pad = Math.max(pad, o.pad * w);
  }
  if (Math.abs(x - SKI_HILL.x) < 700 && Math.abs(z - SKI_HILL.z) < 700) {
    const d = skiRunDist(x, z);
    if (d < 12) {
      forest *= smoothstep(-6, 12, d);
      pad = Math.max(pad, 0.17 * (1 - smoothstep(-4, 6, d)));
    }
  }
  out.forest = forest;
  if (pad > out.pad) {
    out.pad = pad;
    out.padId = "hollowpine";
  }
  // Lakes and the falls' pool read as water (no trees, water colour from afar).
  const L = hollowpineLakeAt(x, z, 14);
  if (L) {
    const d = lakeDist(L, x, z);
    out.channel = Math.min(out.channel, d < 0 ? 0.5 : 1.2 + d * 0.05);
  }
  if (Math.hypot(x - FALLS.pool[0], z - FALLS.pool[1]) < FALLS.poolR + 4) out.channel = Math.min(out.channel, 0.8);
}
