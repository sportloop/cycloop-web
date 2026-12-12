import { createNoise2D, fbm } from "../core/noise";
import { clamp, lerp, smoothstep } from "../core/math";
import {
  AIRFIELD,
  BRIDGE_VIA,
  CASTLE,
  CASTLE_RISE,
  CAUSEWAY_ARCH,
  CAUSEWAY_FLATS,
  CAUSEWAY_ISLETS,
  CAUSEWAY_SANDBARS,
  CAUSEWAY_VIA,
  CITY,
  GULL_ROCK,
  COAST,
  COURTYARD_R,
  HOT_SPRINGS,
  LAVA,
  LEVEL_CROSSING,
  NODE,
  RAILWAY,
  RIVER,
  STADIUM,
  STRAND,
  TOWN,
  VILLAGES,
  VOLCANO,
  WINERY,
  WIND_RIDGE,
  px,
  type XZ,
} from "./mainlandLayout";
import { catmull, PolyIndex, resample } from "./polyIndex";
import { mapToWorld } from "./regions";
import { gapsPads, pinRailEnds } from "./terrain/gaps";
import { cadenceTerrain, cadenceZones } from "./terrain/cadence";
import { ashcrownGround, ashcrownShape } from "./terrain/ashcrown";
import { featuresTerrain, featuresZones } from "./terrain/features";
import { spokesTerrain, spokesZones } from "./terrain/spokes";
import { HOLLOWPINE_BOUNDS, hollowpineTerrain, hollowpineZones } from "./terrain/hollowpine";

/**
 * Grand Cycloop terrain: an analytic, deterministic height function (no
 * grids, nothing precomputed over the 200 km² beyond a few 1-D profiles), so
 * terrain chunks, roads and props can sample any point lazily.
 *
 * Layers, in order:
 *  - land / sea from the planned coastline (signed distance, a little wobble
 *    except along the dead-straight strand), a shelving sea floor;
 *  - coastal ramp, rolling farmland, dunes behind Saltwind Strand;
 *  - the eastern plateau (with cypress ridges), Port Cadence's flat plain;
 *  - Mount Ashcrown: a 1,450 m stratovolcano with radial gullies and a crater;
 *  - the river valley carved through it all (a flood plain that widens
 *    downstream, a graded channel — `riverAt` gives the water level);
 *  - castle hill raised above the market town;
 *  - the wind-farm ridge, the lava field's rough crust;
 *  - flat pads for the kit sites (town square, villages, winery, airfield,
 *    stadium, hot springs) and the railway's graded bed (cuttings, fills;
 *    viaducts / tunnels where it'd be too deep — see `RAILWAY_PROFILE`);
 *  - shallow banks under the causeway and the lagoon bridge.
 *
 * Returns absolute heights (sea level 0). Far from the mainland it returns
 * the open-sea floor (−22 m), so `max(island, mainland)` composes cleanly.
 */

const SEED = 7331 + 9000;
const nRoll = createNoise2D(SEED + 1);
const nDetail = createNoise2D(SEED + 2);
const nDune = createNoise2D(SEED + 3);
const nRidge = createNoise2D(SEED + 4);
const nGully = createNoise2D(SEED + 5);
const nCoast = createNoise2D(SEED + 6);
const nLava = createNoise2D(SEED + 7);

export const SEA_FLOOR = -22;

// ---------------------------------------------------------------------------
// Coast
// ---------------------------------------------------------------------------

const COAST_REACH = 2200;
const coastLine = resample(catmull(COAST, true, 10), 45, true);
const coast = new PolyIndex(coastLine, true, COAST_REACH, 600);
/** Which `side` (of the polyline's travel direction) is land. */
const LAND_SIDE: 1 | -1 = (() => {
  const [x, z] = mapToWorld(640, 450);
  const h = coast.nearest(x, z, 1e6);
  // Inland point: take the side it reports (falls back to +1).
  return h ? h.side : 1;
})();
const insideCache = new Map<number, boolean>();
function insideFar(x: number, z: number) {
  const cx = Math.floor(x / 400);
  const cz = Math.floor(z / 400);
  const k = (cx + 1000) * 4000 + cz + 1000;
  let v = insideCache.get(k);
  if (v === undefined) {
    v = coast.contains((cx + 0.5) * 400, (cz + 0.5) * 400);
    insideCache.set(k, v);
  }
  return v;
}

const BOUNDS = { minX: coast.minX - 1500, maxX: coast.maxX + 1500, minZ: coast.minZ - 1500, maxZ: coast.maxZ + 1500 };

/** Signed distance (m) to the planned coastline: + inland, − offshore (clamped to ±reach). */
export function coastSD(x: number, z: number) {
  const h = coast.nearest(x, z);
  if (h) return h.side === LAND_SIDE ? h.d : -h.d;
  return insideFar(x, z) ? COAST_REACH : -COAST_REACH;
}

/** 0..1: how much (x, z) belongs to the strand's dead-straight beach (no coast wobble there). */
function strandMask(x: number, z: number) {
  const along = smoothstep(STRAND.z0 - 700, STRAND.z0 + 300, z) * (1 - smoothstep(STRAND.z1 - 300, STRAND.z1 + 500, z));
  return along * (1 - smoothstep(600, 1600, Math.abs(x - STRAND.x)));
}

/** Coastline with its wobble (the shape everything else sees). */
export function coastDistanceAt(x: number, z: number) {
  const sd = coastSD(x, z);
  if (sd <= -COAST_REACH || sd >= COAST_REACH) return sd;
  const sm = strandMask(x, z);
  const wob = fbm(nCoast, x / 1500, z / 1500, 3) * 170 * (1 - sm);
  // Along the strand the shore is a ruler-straight line ~85 m west of the road.
  return lerp(sd + wob, x - (STRAND.x - 85), sm);
}

// ---------------------------------------------------------------------------
// River
// ---------------------------------------------------------------------------

const RIVER_REACH = 1300;
const riverLine = resample(catmull(RIVER, false, 10), 20);
export const RIVER_LINE: ReadonlyArray<XZ> = riverLine;
const river = new PolyIndex(riverLine, false, RIVER_REACH, 400);
export const RIVER_LENGTH = river.length;
/** Profile sample spacing (m) of the river floor. */
const RP = 20;
const RN = Math.ceil(RIVER_LENGTH / RP) + 1;
/** Valley floor elevation along the river (filled lazily, monotonic downstream). */
let riverFloor: Float32Array | null = null;

/** Flood-plain half width (m) at fraction u (0 = source, 1 = mouth). */
const plainHalf = (u: number) => 70 + 230 * smoothstep(0.12, 0.55, u);
/** Side-slope width (m) from the plain up to the surrounding land. */
const sideWidth = (u: number) => 260 + 560 * smoothstep(0.1, 0.5, u);
/** Channel half width (m). */
export const channelHalf = (u: number) => 7 + 13 * smoothstep(0, 1, u);

function floorProfile() {
  if (riverFloor) return riverFloor;
  const f = new Float32Array(RN);
  const p = { x: 0, z: 0, tx: 1, tz: 0 };
  // Pre-valley land along the river, minus a little, then forced downhill.
  for (let i = 0; i < RN; i += 1) {
    river.at(i * RP, p);
    let lo = Infinity;
    for (const o of [-60, 0, 60]) lo = Math.min(lo, preValley(p.x - p.tz * o, p.z + p.tx * o));
    f[i] = lo - 6;
  }
  // Smooth, then a running minimum from the source, a gentle downstream grade and the mouth pinned at 1 m.
  const s = Float32Array.from(f);
  const r = 12;
  for (let i = 0; i < RN; i += 1) {
    let a = 0;
    let n = 0;
    for (let k = -r; k <= r; k += 1) {
      const j = clamp(i + k, 0, RN - 1);
      a += f[j];
      n += 1;
    }
    s[i] = a / n;
  }
  for (let i = 1; i < RN; i += 1) s[i] = Math.min(s[i], s[i - 1] - RP * 0.0008);
  for (let i = 0; i < RN; i += 1) {
    const u = i / (RN - 1);
    // Lower reaches ease down to the lagoon.
    const mouth = 1 + 34 * smoothstep(0.98, 0.45, u);
    s[i] = Math.max(1, Math.min(s[i], mouth + (1 - u) * 6));
  }
  for (let i = RN - 2; i >= 0; i -= 1) s[i] = Math.max(s[i], s[i + 1]);
  riverFloor = s;
  return s;
}

function floorAt(t: number) {
  const f = floorProfile();
  const g = clamp(t / RP, 0, RN - 1);
  const i = Math.min(RN - 2, Math.floor(g));
  return f[i] + (f[i + 1] - f[i]) * (g - i);
}

/** River water level (m) at arc length `t` from the source. */
export const riverWaterAt = (t: number) => Math.max(0.05, floorAt(t) - 1.1);

export type RiverHit = { d: number; t: number; u: number; water: number; half: number; x: number; z: number; tx: number; tz: number };
const riverHit: RiverHit = { d: 0, t: 0, u: 0, water: 0, half: 0, x: 0, z: 0, tx: 1, tz: 0 };

/** Nearest river point within `maxD` (object reused), or null. */
export function riverAt(x: number, z: number, maxD = 200): RiverHit | null {
  const h = river.nearest(x, z, maxD);
  if (!h) return null;
  const u = h.t / RIVER_LENGTH;
  riverHit.d = h.d;
  riverHit.t = h.t;
  riverHit.u = u;
  riverHit.water = riverWaterAt(h.t);
  riverHit.half = channelHalf(u);
  riverHit.x = h.x;
  riverHit.z = h.z;
  riverHit.tx = h.tx;
  riverHit.tz = h.tz;
  return riverHit;
}

/** Point and tangent on the river at arc length `t`. */
export const riverPoint = (t: number) => river.at(t);

// ---------------------------------------------------------------------------
// Polylines used by layers
// ---------------------------------------------------------------------------

const ridgeLine = new PolyIndex(resample(catmull(WIND_RIDGE, false, 8), 25), false, 700, 400);
const lavaLine = new PolyIndex(resample(catmull(LAVA.line, false, 8), 25), false, LAVA.half + 200, 300);
const banks = [CAUSEWAY_VIA, BRIDGE_VIA].map((v) => new PolyIndex(resample(catmull(v, false, 8), 25), false, 420, 300));
const railLine = resample(catmull(RAILWAY, false, 10), 10);
const rail = new PolyIndex(railLine, false, 120, 200);

const PLATEAU = { c: mapToWorld(705, 568), rx: px(165), rz: px(150) };
const CITY_R = px(62);

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

function volcano(x: number, z: number) {
  const dx = (x - VOLCANO.x) / VOLCANO.rx;
  const dz = (z - VOLCANO.z) / VOLCANO.rz;
  const r = Math.hypot(dx, dz);
  if (r > 9000) return 0;
  const rim = 260;
  let h: number;
  if (r < rim) h = lerp(VOLCANO.height - 130, VOLCANO.height, (r / rim) ** 2.2);
  else h = VOLCANO.height * Math.exp(-(((r - rim) / 1450) ** 1.3));
  // Radial gullies (streaks that wander a little with distance).
  const a = Math.atan2(dz, dx);
  const g = nGully(Math.cos(a) * 4.2 + r / 1700, Math.sin(a) * 4.2 - r / 2300);
  const g2 = nGully(Math.cos(a) * 11 + 40, Math.sin(a) * 11 + r / 900);
  h *= 1 - (0.1 * Math.abs(g) + 0.05 * Math.abs(g2)) * smoothstep(180, 900, r);
  return h;
}

/** Land before the river valley is carved (also used to grade the river floor). */
function preValley(x: number, z: number): number {
  const sd = coastDistanceAt(x, z);
  let h: number;
  if (sd < 0) {
    h = SEA_FLOOR + 20.6 * Math.exp(sd / 430);
  } else {
    const beach = 0.35 + 2.9 * smoothstep(0, 120, sd);
    let land =
      3.2 +
      24 * smoothstep(150, 2600, sd) +
      fbm(nRoll, x / 2600, z / 2600, 3) * 26 * smoothstep(120, 1600, sd) +
      fbm(nDetail, x / 640, z / 640, 3) * 7 * smoothstep(60, 700, sd);
    // Dunes behind the strand: low hummocks, lined up with the wind.
    const west = 1 - smoothstep(STRAND.x + 900, STRAND.x + 1600, x);
    if (west > 0) {
      const dw = (1 - smoothstep(420, 1100, sd)) * west * smoothstep(STRAND.z0 - 900, STRAND.z0 + 200, z);
      const dune = 3 + 5.5 * Math.abs(nDune(x / 110, z / 330)) + 2 * nDune(x / 40 + 9, z / 70);
      land = lerp(land, dune, dw);
    }
    // Rolling noise never dips the coastal strip into marsh.
    land = Math.max(land, 2.4 + sd * 0.004);
    h = lerp(beach, land, smoothstep(50, 260, sd));
  }
  // Plateau.
  const pr = Math.hypot((x - PLATEAU.c[0]) / PLATEAU.rx, (z - PLATEAU.c[1]) / PLATEAU.rz);
  if (pr < 1.15) {
    const m = 1 - smoothstep(0.62, 1.12, pr);
    const ridges = (1 - Math.abs(nRidge(x / 1500, z / 950))) ** 2;
    h += m * smoothstep(-100, 500, sd) * (52 + 26 * ridges + fbm(nRoll, x / 900 + 7, z / 900, 2) * 10);
  }
  // Port Cadence: flat coastal plain.
  const cd = Math.hypot(x - CITY[0], z - CITY[1]);
  if (cd < CITY_R * 1.8 && sd > 0) h = lerp(h, 5.5 + nDetail(x / 400, z / 400) * 1.2, 1 - smoothstep(CITY_R, CITY_R * 1.8, cd));
  // Mount Ashcrown (lifts the sea floor near the north coast into cliffs).
  h += ashcrownShape(x, z, volcano(x, z)) * smoothstep(-900, 300, sd); // re-shaped for the summit road (world/terrain/ashcrown.ts)
  return h;
}

/** Height before pads / railway / banks (river carved, castle hill raised). */
function baseHeight(x: number, z: number): number {
  let h = preValley(x, z);
  // River valley.
  const rv = river.nearest(x, z);
  if (rv) {
    const u = rv.t / RIVER_LENGTH;
    const floor = floorAt(rv.t);
    const half = plainHalf(u);
    const plain = floor + Math.max(0, rv.d - half * 0.6) * 0.012 + nDetail(x / 180, z / 180) * 0.6;
    const side = smoothstep(half, half + sideWidth(u), rv.d);
    const valley = lerp(plain, h, side);
    if (valley < h) h = valley;
    const w = channelHalf(u);
    if (rv.d < w + 14) {
      const water = riverWaterAt(rv.t);
      const bed = water - 2 - 1.2 * u;
      const ch = lerp(bed, Math.min(h, floor), smoothstep(w - 4, w + 10, rv.d));
      if (ch < h) h = ch;
    }
  }
  // Castle hill.
  const cd = Math.hypot((x - CASTLE[0]) * 0.92, (z - CASTLE[1]) * 1.08);
  if (cd < 1000) {
    const top = castleTop();
    const hill = top - CASTLE_RISE * smoothstep(COURTYARD_R + 22, 930, cd) + (cd > 90 ? nDetail(x / 70, z / 70) * 2.2 : 0);
    if (hill > h) h = hill;
  }
  // Wind-farm ridge.
  const rg = ridgeLine.nearest(x, z);
  if (rg) h += 42 * Math.exp(-((rg.d / 300) ** 2));
  // Lava field: a rough, slightly raised crust.
  const lv = lavaLine.nearest(x, z);
  if (lv && lv.d < LAVA.half + 60) {
    const m = 1 - smoothstep(LAVA.half - 40, LAVA.half + 60, lv.d);
    h += m * (2.5 + 2.5 * Math.abs(nLava(x / 35, z / 35)) + 1.5 * nLava(x / 9, z / 9));
  }
  return h;
}

let castleTopH: number | null = null;
function castleTop() {
  if (castleTopH === null) {
    castleTopH = 0;
    // The town's floor (no hill yet) plus the rise.
    castleTopH = townFloor() + CASTLE_RISE;
  }
  return castleTopH;
}
let townFloorH: number | null = null;
function townFloor() {
  if (townFloorH === null) {
    let h = preValley(TOWN[0], TOWN[1]);
    const rv = river.nearest(TOWN[0], TOWN[1]);
    if (rv) {
      const u = rv.t / RIVER_LENGTH;
      const half = plainHalf(u);
      const floor = floorAt(rv.t) + Math.max(0, rv.d - half * 0.6) * 0.012;
      h = Math.min(h, lerp(floor, h, smoothstep(half, half + sideWidth(u), rv.d)));
    }
    townFloorH = h;
  }
  return townFloorH;
}

// ---------------------------------------------------------------------------
// Pads (flattened sites) and the railway bed
// ---------------------------------------------------------------------------

export type Pad = {
  id: string;
  x: number;
  z: number;
  /** Flat radius / blend width (m). For rect pads: half extents along / across `angle`. */
  r: number;
  blend: number;
  /** Rectangular pad (airfield): half length, half width, heading (radians). */
  rect?: { hl: number; hw: number; angle: number };
  /** Target height (m), or derived from the terrain at the centre (+ `lift`). */
  y?: number;
  lift?: number;
};

const PAD_SPECS: Pad[] = [
  { id: "town-square", x: TOWN[0], z: TOWN[1], r: 120, blend: 120 },
  { id: "village-0", x: VILLAGES[0][0], z: VILLAGES[0][1], r: 90, blend: 140 },
  { id: "village-1", x: VILLAGES[1][0], z: VILLAGES[1][1], r: 90, blend: 140 },
  { id: "village-2", x: VILLAGES[2][0], z: VILLAGES[2][1], r: 90, blend: 140 },
  { id: "winery", x: WINERY[0], z: WINERY[1], r: 55, blend: 160, lift: 14 },
  { id: "hot-springs", x: HOT_SPRINGS[0], z: HOT_SPRINGS[1], r: 110, blend: 150 },
  { id: "stadium", x: STADIUM[0], z: STADIUM[1], r: 170, blend: 120 },
  {
    id: "airfield",
    x: AIRFIELD.centre[0],
    z: AIRFIELD.centre[1],
    r: 0,
    blend: 180,
    rect: { hl: AIRFIELD.length / 2 + 80, hw: 70, angle: AIRFIELD.angle },
  },
  // Railway termini + the lavender distillery's yard (world/terrain/gaps.ts).
  ...gapsPads(),
];

let pads: Pad[] | null = null;
/** Flattened site pads (target heights resolved). */
export function getPads(): Pad[] {
  if (pads) return pads;
  pads = PAD_SPECS.map((p) => {
    let y = p.y;
    if (y === undefined) {
      if (p.rect) {
        // Average along the runway.
        let a = 0;
        const n = 9;
        for (let k = 0; k < n; k += 1) {
          const t = (k / (n - 1) - 0.5) * 2 * p.rect.hl;
          a += baseHeight(p.x + Math.cos(p.rect.angle) * t, p.z + Math.sin(p.rect.angle) * t);
        }
        y = a / n;
      } else y = baseHeight(p.x, p.z);
      y += p.lift ?? 0;
    }
    return { ...p, y };
  });
  return pads;
}

function padWeight(p: Pad, x: number, z: number) {
  let d: number;
  if (p.rect) {
    const c = Math.cos(p.rect.angle);
    const s = Math.sin(p.rect.angle);
    const lx = (x - p.x) * c + (z - p.z) * s;
    const lz = -(x - p.x) * s + (z - p.z) * c;
    d = Math.hypot(Math.max(0, Math.abs(lx) - p.rect.hl), Math.max(0, Math.abs(lz) - p.rect.hw));
  } else d = Math.max(0, Math.hypot(x - p.x, z - p.z) - p.r);
  return 1 - smoothstep(0, p.blend, d);
}

export type RailwayProfile = {
  xs: Float32Array;
  zs: Float32Array;
  /** Rail bed elevation. */
  ys: Float32Array;
  step: number;
  length: number;
  /** Spans (arc length m) where the bed is well above ground (viaducts) / below it (tunnels). */
  viaducts: [number, number][];
  tunnels: [number, number][];
};

let railway: RailwayProfile | null = null;
const RAIL_HALF = 5;
const RAIL_FILL_MAX = 10;
const RAIL_CUT_MAX = 18;
/** The embankment runs this far (m of rail) under each end of a viaduct at full height (its abutment is buried in it). */
export const VIADUCT_BANK_IN = 6;
/** Tunnel portal faces stand this far inside each tunnel span (m of rail). */
export const TUNNEL_PORTAL_IN = 6;
/** Mouth cutting: floor half width, how far behind the face the ground is cut / held at the facade top. */
const MOUTH_FLOOR = 10;
const MOUTH_BACK = 20;
const PORTAL_TOP = 11;

/** The railway's graded bed: heavily smoothed terrain, ≤ 2.2% grade. */
export function getRailway(): RailwayProfile {
  if (railway) return railway;
  const n = railLine.length;
  const step = rail.length / (n - 1);
  const xs = new Float32Array(n);
  const zs = new Float32Array(n);
  const g = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    xs[i] = railLine[i][0];
    zs[i] = railLine[i][1];
    g[i] = Math.max(2, padded(xs[i], zs[i]));
  }
  // Smooth (≈ 700 m window) then grade-cap.
  let ys = Float32Array.from(g);
  const r = Math.round(350 / step);
  for (let pass = 0; pass < 3; pass += 1) {
    const o = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      let a = 0;
      let c = 0;
      for (let k = -r; k <= r; k += 1) {
        a += ys[clamp(i + k, 0, n - 1)];
        c += 1;
      }
      o[i] = a / c;
    }
    ys = o;
  }
  const rise = 0.022 * step;
  const up = Float32Array.from(ys);
  const lo = Float32Array.from(ys);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 1; i < n; i += 1) {
      up[i] = Math.min(up[i], up[i - 1] + rise);
      lo[i] = Math.max(lo[i], lo[i - 1] - rise);
    }
    for (let i = n - 2; i >= 0; i -= 1) {
      up[i] = Math.min(up[i], up[i + 1] + rise);
      lo[i] = Math.max(lo[i], lo[i + 1] - rise);
    }
  }
  for (let i = 0; i < n; i += 1) ys[i] = (up[i] + lo[i]) / 2;
  // Termini at grade (world/terrain/gaps.ts).
  pinRailEnds(ys, step, (i) => g[i]);
  // Level crossing: pin the bed to the ground there, blended in at ≤ 2% extra grade.
  {
    let ip = 0;
    let best = Infinity;
    for (let i = 0; i < n; i += 1) {
      const d = (xs[i] - LEVEL_CROSSING[0]) ** 2 + (zs[i] - LEVEL_CROSSING[1]) ** 2;
      if (d < best) {
        best = d;
        ip = i;
      }
    }
    // Target: the ground the crossing road sees (averaged across the line, as the road's own smoothing does).
    const tx = xs[Math.min(n - 1, ip + 1)] - xs[Math.max(0, ip - 1)];
    const tz = zs[Math.min(n - 1, ip + 1)] - zs[Math.max(0, ip - 1)];
    const tl = Math.hypot(tx, tz) || 1;
    let sum = 0;
    let cnt = 0;
    for (let o = -120; o <= 120; o += 10) {
      sum += padded(xs[ip] - (tz / tl) * o, zs[ip] + (tx / tl) * o);
      cnt += 1;
    }
    const delta = sum / cnt - ys[ip];
    const reach = Math.abs(delta) / 0.02 + 60;
    for (let i = 0; i < n; i += 1) {
      const d = Math.abs(i - ip) * step;
      ys[i] += delta * smoothstep(reach, 30, d);
    }
  }
  const spans = (test: (i: number) => boolean) => {
    const out: [number, number][] = [];
    let s0 = -1;
    for (let i = 0; i <= n; i += 1) {
      const on = i < n && test(i);
      if (on && s0 < 0) s0 = i;
      if (!on && s0 >= 0) {
        out.push([Math.max(0, s0 - 2) * step, Math.min(n - 1, i + 1) * step]);
        s0 = -1;
      }
    }
    return out;
  };
  railway = {
    xs,
    zs,
    ys,
    step,
    length: rail.length,
    viaducts: spans((i) => ys[i] - g[i] > RAIL_FILL_MAX),
    tunnels: spans((i) => g[i] - ys[i] > RAIL_CUT_MAX),
  };
  return railway;
}

/** Mainland height before the Ashcrown road bench (the hillside world/roads/ashcrownPlan.ts pegs its grade lines on). */
export const mainlandPadded = (x: number, z: number) => padded(x, z);

function padded(x: number, z: number) {
  let h = baseHeight(x, z);
  for (const p of getPads()) {
    if (Math.abs(x - p.x) > 1400 || Math.abs(z - p.z) > 1400) continue;
    const w = padWeight(p, x, z);
    if (w > 0) h = lerp(h, p.y!, w);
  }
  return h;
}

// ---------------------------------------------------------------------------
// Public height
// ---------------------------------------------------------------------------

/** True if the mainland (or its causeway / bridge banks) can affect (x, z). */
export function mainlandAffects(x: number, z: number) {
  return (x > BOUNDS.minX && x < BOUNDS.maxX && z > BOUNDS.minZ && z < BOUNDS.maxZ) || inHollowpine(x, z);
}
// Hollowpine, the forest island off the north-west coast (world/terrain/hollowpine.ts).
const inHollowpine = (x: number, z: number) => x > HOLLOWPINE_BOUNDS.minX && x < HOLLOWPINE_BOUNDS.maxX && z > HOLLOWPINE_BOUNDS.minZ && z < HOLLOWPINE_BOUNDS.maxZ;

/** Mainland natural height (absolute). Open sea floor far away. */
export function mainlandHeight(x: number, z: number): number {
  if (!(x > BOUNDS.minX && x < BOUNDS.maxX && z > BOUNDS.minZ && z < BOUNDS.maxZ)) return hollowpineTerrain(x, z, SEA_FLOOR);
  let h = padded(x, z);
  // Port Cadence: Harbour Hill, the sea walls, docks and marina (world/terrain/cadence.ts).
  h = cadenceTerrain(x, z, h);
  h = ashcrownGround(x, z, h, padded); // Ashcrown road bench (world/terrain/ashcrown.ts)
  // Railway bed: cuttings and embankments (not where it bridges / tunnels).
  const rh = rail.nearest(x, z);
  if (rh) {
    const R = getRailway();
    const f = clamp(rh.t / R.step, 0, R.xs.length - 1);
    const i = Math.min(R.xs.length - 2, Math.floor(f));
    const bed = R.ys[i] + (R.ys[i + 1] - R.ys[i]) * (f - i);
    const diff = h - bed;
    // Tunnel mouths: a full-depth cutting up to the portal face (render/mainland
    // railway portals stand `TUNNEL_PORTAL_IN` m inside the tunnel span). The
    // streamed terrain is a ~9 m grid, so the cutting floor is wide (it must
    // show between grid points) and runs one cell past the face (hidden by
    // the facade), then the hill is held at the facade's height for another
    // cell before it rises to its natural level.
    let mouth = 0;
    let u = 0;
    for (const [a, b] of R.tunnels) {
      const ua = a + TUNNEL_PORTAL_IN - rh.t;
      const ub = rh.t - (b - TUNNEL_PORTAL_IN);
      if (ua < -MOUTH_BACK && ub < -MOUTH_BACK) mouth = -1;
      else if (ua >= -MOUTH_BACK && ua < 90) {
        mouth = 1;
        u = ua;
      } else if (ub >= -MOUTH_BACK && ub < 90) {
        mouth = 1;
        u = ub;
      }
    }
    if (mouth > 0 && diff > 0) {
      if (u >= -MOUTH_BACK / 2) {
        const slopeW = Math.min(diff, 30) * 1.3 + 4;
        const w = 1 - smoothstep(MOUTH_FLOOR, MOUTH_FLOOR + slopeW, rh.d);
        h = lerp(h, bed - 0.25, w);
      } else {
        const w = 1 - smoothstep(MOUTH_FLOOR, MOUTH_FLOOR + 8, rh.d);
        h = Math.min(h, lerp(h, bed + PORTAL_TOP, w));
      }
    } else if (mouth >= 0 && diff < RAIL_CUT_MAX) {
      // Cuttings fade out where a tunnel takes over. Embankments run at full
      // height right up to a viaduct and bury its abutment, then die away
      // under its first arches (never a track floating off the end of a viaduct).
      let k = smoothstep(0, 3, RAIL_CUT_MAX - diff);
      if (diff < 0) {
        k = -diff < RAIL_FILL_MAX + 8 ? 1 : 0;
        for (const [a, b] of R.viaducts) if (rh.t > a && rh.t < b) k = 1 - smoothstep(VIADUCT_BANK_IN, VIADUCT_BANK_IN + 12, Math.min(rh.t - a, b - rh.t));
      }
      if (k > 0) {
        const slopeW = Math.abs(diff) * 1.6 + 5;
        const w = 1 - smoothstep(RAIL_HALF, RAIL_HALF + slopeW, rh.d);
        h = lerp(h, bed - 0.25, w * k);
      }
    }
  }
  // Shallow banks under the causeway and the lagoon bridge.
  if (h < -2.2) {
    for (const b of banks) {
      const bh = b.nearest(x, z);
      if (!bh) continue;
      const w = 1 - smoothstep(70, 400, bh.d);
      h = Math.max(h, lerp(h, -2.2 + bh.d * 0.002, w));
    }
  }
  if (x > CW_BOX.minX && x < CW_BOX.maxX && z > CW_BOX.minZ && z < CW_BOX.maxZ) h = causewayShallows(x, z, h);
  // Gorge, white cliffs, saltings (world/terrain/features.ts).
  h = featuresTerrain(x, z, h);
  h = spokesTerrain(x, z, h); // The Spokes: islets, shoal, skerries (world/terrain/spokes.ts)
  h = hollowpineTerrain(x, z, h); // Hollowpine: forest island, lakes, cliffs (world/terrain/hollowpine.ts)
  return h;
}

// ---------------------------------------------------------------------------
// Causeway shallows: tidal flats, sandbars, rocky islets, Gull Rock, the boat channel
// ---------------------------------------------------------------------------

const CW_BOX = { minX: -3450, maxX: -520, minZ: -3050, maxZ: -1150 };
const ARCH_N: XZ = [-CAUSEWAY_ARCH.dir[1], CAUSEWAY_ARCH.dir[0]];

function causewayShallows(x: number, z: number, h: number) {
  // Tidal flats off the mainland end: rippled sand just awash, threaded by channels.
  {
    const f = CAUSEWAY_FLATS;
    const d = Math.hypot(x - f.x, z - f.z);
    if (d < f.r) {
      const w = 1 - smoothstep(f.r * 0.45, f.r, d);
      const n = fbm(nDetail, x / 140, z / 140, 3);
      // Banks of firm sand ~0.4 m proud of the water, cut by channels (a narrow wet margin between).
      const flat = lerp(-1.7, 0.42 + n * 0.3, smoothstep(0.1, 0.24, n)) + Math.sin(x / 9 + z / 13) * 0.05;
      h = Math.max(h, lerp(h, flat, w));
    }
  }
  // Sandbars: long low whalebacks, just breaking the surface.
  for (const b of CAUSEWAY_SANDBARS) {
    const dx = x - b.x;
    const dz = z - b.z;
    if (Math.abs(dx) > b.rx + 40 || Math.abs(dz) > b.rx + 40) continue;
    const c = Math.cos(b.yaw);
    const s = Math.sin(b.yaw);
    const u = (dx * c + dz * s) / b.rx;
    const v = (-dx * s + dz * c) / b.rz;
    const r = Math.hypot(u, v);
    if (r > 1.8) continue;
    const top = 0.45 + nDetail(x / 40, z / 40) * 0.25;
    h = Math.max(h, lerp(-2.2, top, 1 - smoothstep(0.35, 1.6, r)));
  }
  // Rocky islets: knobbly granite with a little grass on top.
  for (const i of CAUSEWAY_ISLETS) {
    const d = Math.hypot(x - i.x, z - i.z);
    if (d > i.r * 2.2) continue;
    const a = Math.atan2(z - i.z, x - i.x);
    const rr = i.r * (1 + 0.22 * Math.sin(a * 3 + i.x) + 0.12 * Math.sin(a * 5 + i.z));
    const k = d / rr;
    const knob = nDetail(x / 7, z / 7) * 0.6 + 0.4;
    const top = i.h * (1 - smoothstep(0.15, 1, k) * 0.9) * (0.75 + knob * 0.35);
    h = Math.max(h, lerp(-2.2, top, 1 - smoothstep(0.9, 1.6, k)));
  }
  // Gull Rock: a low grassy islet with a sandy south beach (the jetty side) and rocky shoulders.
  {
    const g = GULL_ROCK;
    const d = Math.hypot(x - g.x, z - g.z);
    if (d < g.r * 2) {
      const a = Math.atan2(z - g.z, x - g.x);
      const rr = g.r * (1 + 0.14 * Math.sin(a * 2 + 1.3) + 0.08 * Math.sin(a * 5));
      const k = d / rr;
      const top = g.top + nDetail(x / 30, z / 30) * 0.6;
      // South (+z) side shelves into a beach; the rest drops off as rocks.
      const south = smoothstep(0.2, 0.8, (z - g.z) / Math.max(1, d));
      const edge = lerp(0.82, 1.0, south);
      // Grassy crown, a shoulder ~1.3 m above the sea round the rim (the road runs over the north one).
      const crown = top - (top - 1.3) * smoothstep(0.45, edge - 0.04, k);
      const body = lerp(-2.2, crown, 1 - smoothstep(edge - 0.05, edge + 0.25 + south * 0.1, k));
      h = Math.max(h, body);
    }
  }
  // Boat channel under the arch: scoured a little deeper than the banks.
  {
    const A = CAUSEWAY_ARCH;
    const along = (x - A.x) * A.dir[0] + (z - A.z) * A.dir[1];
    const lat = (x - A.x) * ARCH_N[0] + (z - A.z) * ARCH_N[1];
    if (Math.abs(along) < A.half + 30 && Math.abs(lat) < 320) {
      const w = (1 - smoothstep(A.half - 4, A.half + 22, Math.abs(along))) * (1 - smoothstep(160, 320, Math.abs(lat)));
      h = Math.min(h, lerp(h, -3.6, w));
    }
  }
  return h;
}

/** Sea level in the causeway's boat channel (where the road is carried on the arch), else null. */
export function causewayChannelAt(x: number, z: number): number | null {
  const A = CAUSEWAY_ARCH;
  const along = (x - A.x) * A.dir[0] + (z - A.z) * A.dir[1];
  const lat = (x - A.x) * ARCH_N[0] + (z - A.z) * ARCH_N[1];
  return Math.abs(along) < A.half && Math.abs(lat) < 40 ? 0 : null;
}

/** Deck level the causeway is lifted to over the boat channel (−∞ elsewhere). */
export function causewayDeckAt(x: number, z: number): number {
  const A = CAUSEWAY_ARCH;
  const along = (x - A.x) * A.dir[0] + (z - A.z) * A.dir[1];
  const lat = (x - A.x) * ARCH_N[0] + (z - A.z) * ARCH_N[1];
  return Math.abs(along) < A.half + 8 && Math.abs(lat) < 40 ? A.deck : -Infinity;
}

/** Key points (for tests / debugging). */
export const MAINLAND_DEBUG = { NODE, TOWN, CASTLE, castleTop, townFloor };

// ---------------------------------------------------------------------------
// Zones (what the ground is: for terrain colour, flora, props)
// ---------------------------------------------------------------------------

/** Land-cover masks at a point (0..1 unless noted). Filled into a reused object. */
export type MainlandZones = {
  /** Signed distance to the coast (m, + = land). */
  sd: number;
  /** Dunes behind the strand. */
  dune: number;
  /** Eastern plateau (strade country). */
  plateau: number;
  /** Distance from Ashcrown's axis, in its own (elliptic) metres. */
  volcR: number;
  /** Lava field crust. */
  lava: number;
  /** River valley floor (flood plain). */
  valley: number;
  /** Distance from the river centreline over the channel half-width (<1 = in the water). */
  channel: number;
  /** Port Cadence's plain. */
  city: number;
  /** Castle hill. */
  castle: number;
  /** Built / flattened site pads (town, villages, winery, airfield...). */
  pad: number;
  /** Id of the strongest pad, or "". */
  padId: string;
  /** Wind-farm ridge crest. */
  ridge: number;
  /** Winery hill (vineyard terraces). */
  vineyard: number;
  /** Hollowpine's pine forest (0..1; world/terrain/hollowpine.ts). */
  forest: number;
};

export function createZones(): MainlandZones {
  return { sd: 0, dune: 0, plateau: 0, volcR: 1e9, lava: 0, valley: 0, channel: 99, city: 0, castle: 0, pad: 0, padId: "", ridge: 0, vineyard: 0, forest: 0 };
}

export function mainlandZones(x: number, z: number, out: MainlandZones = createZones()): MainlandZones {
  const sd = coastDistanceAt(x, z);
  out.sd = sd;
  const west = 1 - smoothstep(STRAND.x + 900, STRAND.x + 1600, x);
  out.dune = west > 0 ? (1 - smoothstep(420, 1100, sd)) * west * smoothstep(STRAND.z0 - 900, STRAND.z0 + 200, z) : 0;
  const pr = Math.hypot((x - PLATEAU.c[0]) / PLATEAU.rx, (z - PLATEAU.c[1]) / PLATEAU.rz);
  out.plateau = 1 - smoothstep(0.62, 1.12, pr);
  out.volcR = Math.hypot((x - VOLCANO.x) / VOLCANO.rx, (z - VOLCANO.z) / VOLCANO.rz);
  const lv = lavaLine.nearest(x, z);
  out.lava = lv ? 1 - smoothstep(LAVA.half - 40, LAVA.half + 60, lv.d) : 0;
  const rv = river.nearest(x, z);
  if (rv) {
    const u = rv.t / RIVER_LENGTH;
    out.valley = 1 - smoothstep(plainHalf(u) * 0.8, plainHalf(u) + sideWidth(u) * 0.35, rv.d);
    out.channel = rv.d / channelHalf(u);
  } else {
    out.valley = 0;
    out.channel = 99;
  }
  out.city = 1 - smoothstep(CITY_R, CITY_R * 1.8, Math.hypot(x - CITY[0], z - CITY[1]));
  out.castle = 1 - smoothstep(60, 420, Math.hypot((x - CASTLE[0]) * 0.92, (z - CASTLE[1]) * 1.08));
  let pad = 0;
  let padId = "";
  for (const p of getPads()) {
    if (Math.abs(x - p.x) > 1400 || Math.abs(z - p.z) > 1400) continue;
    const w = padWeight(p, x, z);
    if (w > pad) {
      pad = w;
      padId = p.id;
    }
  }
  out.pad = pad;
  out.padId = padId;
  const rg = ridgeLine.nearest(x, z);
  out.ridge = rg ? Math.exp(-((rg.d / 260) ** 2)) : 0;
  out.vineyard = 1 - smoothstep(220, 620, Math.hypot(x - WINERY[0], z - WINERY[1]));
  featuresZones(x, z, out);
  cadenceZones(x, z, out);
  spokesZones(x, z, out);
  out.forest = 0;
  hollowpineZones(x, z, out);
  return out;
}
