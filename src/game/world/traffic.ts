import { clamp, createRng, smoothstep, wrap } from "../core/math";
import type { Route } from "../core/route";
import { getWorld } from "./island";
import { LEDGE_MARGIN, type RouteRoad } from "./routeRoads";

/**
 * Live public roads crossing the island, separate from the closed race route.
 *
 * The centrepiece is a grade-separated junction in the valley after the
 * descent: the race route crosses a dual carriageway on an overbridge, the
 * carriageway runs in a cutting from a tunnel in the western hill, under the
 * bridge, across a causeway to a rocky islet with a second tunnel. Two slip
 * roads link the race route to the carriageway; they are closed for the event.
 *
 * Everything is pure / deterministic: geometry is derived from the route and
 * fixed numbers, vehicle positions are a pure function of world time.
 */

export const PATH_STEP = 2;

/** Route distance (m) where the race route crosses the carriageway. */
export const JUNCTION_ROUTE_D = 4900;
/** Vertical distance from the race road surface down to the carriageway. */
export const JUNCTION_CLEARANCE = 7.6;

export const LANE_WIDTH = 3.5;
/** Paved half width of the carriageway: 2 lanes each way + median + hard strips. */
export const HIGHWAY_HALF = 8.6;
export const RAMP_HALF = 3.4;
export const TRACK_HALF = 1.7;

export const ISLET = { x: -745, z: -1150, peak: 31, k: 0.0056 };

export type PathKind = "highway" | "ramp" | "track" | "road";

export type CorridorPath = {
  id: string;
  kind: PathKind;
  closed: boolean;
  count: number;
  length: number;
  xs: Float32Array;
  zs: Float32Array;
  ys: Float32Array;
  txs: Float32Array;
  tzs: Float32Array;
  half: number;
  /** Terrain is graded to this path only between these along-path distances. */
  carveFrom: number;
  carveTo: number;
  /** Extra flat margin beyond `half` before the cut/fill slope starts. */
  flat: number;
  /** Spans (along-path m) on a deck over water: no grading there. */
  noCarve?: [number, number][];
  /** A feature kit draws this path's deck and its surroundings (RouteRoad.hidden): its spans aren't kept clear either. */
  hidden?: boolean;
  /** Per sample 0..1: grading narrowed to the bed + `LEDGE_MARGIN` (cliff / ledge roads, see RouteRoad.ledge). */
  ledge?: Float32Array;
  /** Spans (along-path m) inside a tunnel: the hill over them is left alone (not kept clear of the road). */
  tunnels?: [number, number][];
  /** Per sample: 1 where the path doubles back on itself within a terrain lattice cell (hairpins); see `clearRoads`. */
  folds?: Uint8Array;
};

/** Samples (each way) a hairpin's other leg is looked for in (80 m of road). */
const FOLD_SPAN = 40;

/** Per sample: 1 if, within `FOLD_SPAN` samples, the path comes back within reach (2 half widths + `reach`) by a much shorter way across than along. */
function foldsOf(p: CorridorPath, reach: number) {
  const out = new Uint8Array(p.count);
  const near = 2 * p.half + reach;
  for (let i = 0; i < p.count; i += 1) {
    for (let j = i + 4; j <= Math.min(p.count - 1, i + FOLD_SPAN); j += 1) {
      const d = Math.hypot(p.xs[j] - p.xs[i], p.zs[j] - p.zs[i]);
      if (d < near && (j - i) * PATH_STEP > 1.3 * d) {
        for (let k = i; k <= j; k += 1) out[k] = 1;
        break;
      }
    }
  }
  return out;
}

export type PathSample = { x: number; y: number; z: number; tx: number; tz: number; grade: number };

export type Portal = { pathS: number; x: number; y: number; z: number; tx: number; tz: number; facing: 1 | -1 };

export type TrafficNetwork = {
  highway: CorridorPath;
  ramps: CorridorPath[];
  track: CorridorPath;
  /** Rideable route roads (world/routeRoads.ts): graded in, kept clear of scenery, no traffic. */
  roads: CorridorPath[];
  junction: { routeD: number; highwayS: number; x: number; z: number; routeY: number; highwayY: number };
  /** Tunnel portals on the highway: facing = +1 if the open side faces increasing s. */
  portals: Portal[];
  /** Grade the terrain: natural/base height → final height. */
  carve(x: number, z: number, base: number): number;
  /**
   * Distance to the nearest corridor edge (negative = on the pavement).
   * Infinity if far. `live`: only the public roads (no route roads).
   */
  edgeDistance(x: number, z: number, maxDistance?: number, live?: boolean): number;
  /** Route roads within `maxDistance` of their edge: id, nearest distance along it, edge distance. */
  roadsNear(x: number, z: number, maxDistance: number): { id: string; s: number; edge: number }[];
};

// ---------------------------------------------------------------------------
// Path construction
// ---------------------------------------------------------------------------

type V2 = [number, number];

function catmullOpen(points: V2[], sub = 24): V2[] {
  const n = points.length;
  const out: V2[] = [];
  const get = (i: number) => points[clamp(i, 0, n - 1)];
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    for (let s = 0; s < sub; s += 1) {
      const t = s / sub;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(points[n - 1]);
  return out;
}

function bezier(p0: V2, p1: V2, p2: V2, p3: V2, n = 120): V2[] {
  const out: V2[] = [];
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return out;
}

/** Arc-length resample a dense polyline at PATH_STEP. */
function makePath(id: string, kind: PathKind, dense: V2[], half: number, closed: boolean): CorridorPath {
  const pts = closed ? [...dense, dense[0]] : dense;
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const raw = cum[cum.length - 1];
  const count = closed ? Math.round(raw / PATH_STEP) : Math.round(raw / PATH_STEP) + 1;
  const length = closed ? count * PATH_STEP : (count - 1) * PATH_STEP;
  const scale = raw / length;
  const xs = new Float32Array(count);
  const zs = new Float32Array(count);
  let j = 0;
  for (let i = 0; i < count; i += 1) {
    const d = Math.min(raw, i * PATH_STEP * scale);
    while (j < cum.length - 2 && cum[j + 1] < d) j += 1;
    const f = (d - cum[j]) / (cum[j + 1] - cum[j] || 1);
    xs[i] = pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f;
    zs[i] = pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f;
  }
  const txs = new Float32Array(count);
  const tzs = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const a = closed ? (i - 1 + count) % count : Math.max(0, i - 1);
    const b = closed ? (i + 1) % count : Math.min(count - 1, i + 1);
    const dx = xs[b] - xs[a];
    const dz = zs[b] - zs[a];
    const l = Math.hypot(dx, dz) || 1;
    txs[i] = dx / l;
    tzs[i] = dz / l;
  }
  return {
    id,
    kind,
    closed,
    count,
    length,
    xs,
    zs,
    ys: new Float32Array(count),
    txs,
    tzs,
    half,
    carveFrom: 0,
    carveTo: length,
    flat: 5,
  };
}

export function samplePath(p: CorridorPath, s: number, out: PathSample): PathSample {
  const d = p.closed ? wrap(s, p.length) / PATH_STEP : clamp(s, 0, p.length) / PATH_STEP;
  let i = Math.floor(d);
  if (!p.closed && i >= p.count - 1) i = p.count - 2;
  const f = d - i;
  i %= p.count;
  const n = (i + 1) % p.count;
  out.x = p.xs[i] + (p.xs[n] - p.xs[i]) * f;
  out.y = p.ys[i] + (p.ys[n] - p.ys[i]) * f;
  out.z = p.zs[i] + (p.zs[n] - p.zs[i]) * f;
  let tx = p.txs[i] + (p.txs[n] - p.txs[i]) * f;
  let tz = p.tzs[i] + (p.tzs[n] - p.tzs[i]) * f;
  const l = Math.hypot(tx, tz) || 1;
  tx /= l;
  tz /= l;
  out.tx = tx;
  out.tz = tz;
  out.grade = (p.ys[n] - p.ys[i]) / PATH_STEP;
  return out;
}

function nearestIndex(p: CorridorPath, x: number, z: number) {
  let best = Infinity;
  let bi = 0;
  for (let i = 0; i < p.count; i += 1) {
    const d = (p.xs[i] - x) ** 2 + (p.zs[i] - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return bi;
}

function blur(values: Float32Array, radius: number) {
  const n = values.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    let c = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const j = clamp(i + k, 0, n - 1);
      sum += values[j];
      c += 1;
    }
    out[i] = sum / c;
  }
  return out;
}

export function isletHeight(x: number, z: number) {
  const d2 = (x - ISLET.x) ** 2 + (z - ISLET.z) ** 2;
  return ISLET.peak - ISLET.k * d2 + Math.sin(x * 0.07) * Math.cos(z * 0.06) * 2.2;
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

export function buildTrafficNetwork(
  route: Route,
  naturalHeight: (x: number, z: number) => number,
  routeRoads: RouteRoad[] = []
): TrafficNetwork {
  const J = route.sample(JUNCTION_ROUTE_D);
  // Highway direction: route's right-hand normal (points roughly -z, towards the north coast).
  const D: V2 = [-J.tz, J.tx];
  const at = (k: number): V2 => [J.x + D[0] * k, J.z + D[1] * k];

  // --- Highway: hill tunnel (+z) → junction → coast → causeway → islet tunnel (-z)
  const hwDense = catmullOpen([
    [-724, 60],
    at(-205),
    at(-120),
    at(-45),
    [J.x, J.z],
    at(45),
    at(120),
    [-690, -540],
    [-702, -690],
    [-716, -840],
    [-730, -985],
    [-741, -1095],
    [-747, -1200],
  ]);
  const highway = makePath("highway", "highway", hwDense, HIGHWAY_HALF, false);
  highway.flat = 5;
  const sJ = nearestIndex(highway, J.x, J.z) * PATH_STEP;
  const routeY = J.y;
  const eJ = routeY - JUNCTION_CLEARANCE;

  // Elevation profile: follow the land (min 3.2 m over the sea), pinned below the bridge.
  {
    const n = highway.count;
    let e = new Float32Array(n);
    for (let i = 0; i < n; i += 1) e[i] = Math.max(3.4, naturalHeight(highway.xs[i], highway.zs[i]));
    e = blur(blur(e, 12), 12);
    const g = 0.04;
    for (let i = 0; i < n; i += 1) {
      const dist = Math.max(0, Math.abs(i * PATH_STEP - sJ) - 24);
      e[i] = clamp(e[i], eJ - g * dist, eJ + g * dist);
      e[i] = Math.max(3.4, e[i]);
    }
    // Slope limit (upper/lower envelopes averaged), then soften.
    const rise = 0.05 * PATH_STEP;
    const up = Float32Array.from(e);
    const lo = Float32Array.from(e);
    for (let i = 1; i < n; i += 1) {
      up[i] = Math.min(up[i], up[i - 1] + rise);
      lo[i] = Math.max(lo[i], lo[i - 1] - rise);
    }
    for (let i = n - 2; i >= 0; i -= 1) {
      up[i] = Math.min(up[i], up[i + 1] + rise);
      lo[i] = Math.max(lo[i], lo[i + 1] - rise);
    }
    for (let i = 0; i < n; i += 1) e[i] = (up[i] + lo[i]) / 2;
    e = blur(e, 6);
    // Re-pin exactly under the bridge.
    for (let i = 0; i < n; i += 1) {
      const w = 1 - smoothstep(20, 60, Math.abs(i * PATH_STEP - sJ));
      e[i] = e[i] + (eJ - e[i]) * w;
    }
    highway.ys.set(e);
  }

  // Tunnel portals: hill side where the land rises well above the road, islet side by distance.
  let sHill = 0;
  for (let i = Math.round(sJ / PATH_STEP); i >= 0; i -= 1) {
    if (naturalHeight(highway.xs[i], highway.zs[i]) - highway.ys[i] > 19) {
      sHill = i * PATH_STEP;
      break;
    }
  }
  let sIslet = highway.length;
  for (let i = Math.round(sJ / PATH_STEP); i < highway.count; i += 1) {
    if (Math.hypot(highway.xs[i] - ISLET.x, highway.zs[i] - ISLET.z) < 52) {
      sIslet = i * PATH_STEP;
      break;
    }
  }
  highway.carveFrom = sHill;
  highway.carveTo = sIslet;
  const tmp: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  const portal = (s: number, facing: 1 | -1): Portal => {
    samplePath(highway, s, tmp);
    return { pathS: s, x: tmp.x, y: tmp.y, z: tmp.z, tx: tmp.tx, tz: tmp.tz, facing };
  };
  const portals = [portal(sHill, 1), portal(sIslet, -1)];

  // --- Slip roads (closed for the event): a half-diamond on the coast (-z) side.
  // West: leaves the route after the bridge, joins the carriageway's west edge.
  // East: leaves the route on the descent before the bridge, joins the east edge.
  const ramps: CorridorPath[] = [];
  const hs: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  const rampSpecs = [
    { id: "ramp-west", startD: JUNCTION_ROUTE_D + 125, back: -1, lateral: -1 },
    { id: "ramp-east", startD: JUNCTION_ROUTE_D - 125, back: 1, lateral: 1 },
  ];
  for (const spec of rampSpecs) {
    const S = route.sample(spec.startD);
    const rn: V2 = [-S.tz, S.tx]; // route right normal (-z side here)
    const off = 4 + RAMP_HALF + 0.2;
    const p0: V2 = [S.x + rn[0] * off, S.z + rn[1] * off];
    // Leave the route heading towards the junction, peeling away to the right.
    const p1: V2 = [p0[0] + S.tx * 50 * spec.back + rn[0] * 7, p0[1] + S.tz * 50 * spec.back + rn[1] * 7];
    const mergeS = sJ + 150;
    const runSteps = 12;
    samplePath(highway, mergeS, hs);
    const hn: V2 = [-hs.tz, hs.tx];
    const lat = spec.lateral * (HIGHWAY_HALF + RAMP_HALF - 0.6);
    const p3: V2 = [hs.x + hn[0] * lat, hs.z + hn[1] * lat];
    const p2: V2 = [p3[0] - hs.tx * 70 + hn[0] * lat * 0.9, p3[1] - hs.tz * 70 + hn[1] * lat * 0.9];
    const dense = bezier(p0, p1, p2, p3);
    // Run-out alongside the carriageway (the merge taper).
    for (let k = 1; k <= runSteps; k += 1) dense.push([p3[0] + hs.tx * k * 5, p3[1] + hs.tz * k * 5]);
    const ramp = makePath(spec.id, "ramp", dense, RAMP_HALF, false);
    ramp.flat = 2.5;
    const e0 = route.elevationAt(spec.startD);
    const runout = runSteps * 5;
    for (let i = 0; i < ramp.count; i += 1) {
      const s = i * PATH_STEP;
      const t = clamp(s / (ramp.length - runout - 20), 0, 1);
      // Carriageway level at the sample's projection onto it (flush where they meet).
      const j = nearestIndex(highway, ramp.xs[i], ramp.zs[i]);
      const along = (ramp.xs[i] - highway.xs[j]) * highway.txs[j] + (ramp.zs[i] - highway.zs[j]) * highway.tzs[j];
      samplePath(highway, j * PATH_STEP + along, hs);
      const e1 = hs.y;
      const k = 0.55 * t + 0.45 * smoothstep(0, 1, t);
      ramp.ys[i] = e0 + (e1 - e0) * k;
    }
    // Hold the route's own level for the first metres (they share the verge).
    for (let i = 0; i < ramp.count; i += 1) {
      const s = i * PATH_STEP;
      if (s > 24) break;
      const near = route.nearest(ramp.xs[i], ramp.zs[i], 20);
      if (!near) continue;
      // Route level at the ramp sample's projection onto the route (the flat
      // route deck there), so the slip road's start meets the route exactly.
      const j = near.index;
      const along = (ramp.xs[i] - route.xs[j]) * route.txs[j] + (ramp.zs[i] - route.zs[j]) * route.tzs[j];
      const level = route.elevationAt(j * route.step + along);
      ramp.ys[i] += (level - ramp.ys[i]) * (1 - smoothstep(8, 24, s));
    }
    ramps.push(ramp);
  }

  // --- Farm track: a field loop inland of the south-coast section of the route.
  const trackPts: V2[] = [];
  {
    const d0 = 430;
    const d1 = 830;
    const near = 24;
    const far = 78;
    const s: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
    const left = (d: number, o: number): V2 => {
      route.sample(d, s);
      return [s.x + s.tz * o, s.z - s.tx * o];
    };
    for (let d = d0; d <= d1; d += 20) trackPts.push(left(d, near));
    // rounded end
    for (let k = 1; k < 6; k += 1) {
      const a = (k / 6) * Math.PI;
      const o = (near + far) / 2 - Math.cos(a) * ((far - near) / 2);
      trackPts.push(left(d1 + Math.sin(a) * 26, o));
    }
    for (let d = d1; d >= d0; d -= 20) trackPts.push(left(d, far));
    for (let k = 1; k < 6; k += 1) {
      const a = (k / 6) * Math.PI;
      const o = (near + far) / 2 + Math.cos(a) * ((far - near) / 2);
      trackPts.push(left(d0 - Math.sin(a) * 26, o));
    }
  }
  const trackDense: V2[] = [];
  {
    const n = trackPts.length;
    for (let i = 0; i < n; i += 1) {
      const p0 = trackPts[(i - 1 + n) % n];
      const p1 = trackPts[i];
      const p2 = trackPts[(i + 1) % n];
      const p3 = trackPts[(i + 2) % n];
      for (let k = 0; k < 8; k += 1) {
        const t = k / 8;
        const t2 = t * t;
        const t3 = t2 * t;
        const f = (a: number, b: number, c: number, d: number) =>
          0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        trackDense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
  }
  const track = makePath("farm-track", "track", trackDense, TRACK_HALF, true);
  track.carveFrom = track.carveTo = 0; // follows the ground

  // --- Route roads: graded like the slip roads (bed under the surface, cut/fill slopes).
  const roads: CorridorPath[] = routeRoads.map((r) => ({
    id: r.id,
    kind: "road" as const,
    closed: r.closed,
    count: r.count,
    length: r.length,
    xs: r.xs,
    zs: r.zs,
    ys: r.ys,
    txs: r.txs,
    tzs: r.tzs,
    half: r.half,
    carveFrom: 0,
    carveTo: r.closed ? r.count * PATH_STEP : r.length,
    flat: 3.2,
    // Bridges, and roads benched by their own terrain grading (RouteRoad.benched).
    noCarve: r.bridges.length || r.benched ? [...r.bridges, ...(r.benched ? [r.benched] : [])] : undefined,
    hidden: r.hidden,
    ledge: r.ledge,
    tunnels: r.tunnels,
  }));

  // --- Spatial grid over every path sample for carve / proximity queries.
  const paths = [highway, ...ramps, track, ...roads];
  for (const p of roads) p.folds = foldsOf(p, (3200 / 360) * Math.SQRT2);
  /** Public roads first: highway, slip roads, farm track. */
  const liveCount = 2 + ramps.length;
  // Dense CSR bucket grid (built once): cell → packed (pathIndex << 16 | sampleIndex),
  // in path order then sample order (the visiting order the results depend on).
  const CELL = 24;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of paths) {
    for (let i = 0; i < p.count; i += 1) {
      minX = Math.min(minX, p.xs[i]);
      maxX = Math.max(maxX, p.xs[i]);
      minZ = Math.min(minZ, p.zs[i]);
      maxZ = Math.max(maxZ, p.zs[i]);
    }
  }
  const gx0 = Math.floor(minX / CELL);
  const gz0 = Math.floor(minZ / CELL);
  const gw = Math.floor(maxX / CELL) - gx0 + 1;
  const gh = Math.floor(maxZ / CELL) - gz0 + 1;
  const cellStart = new Int32Array(gw * gh + 1);
  const cellOf = (p: CorridorPath, i: number) => (Math.floor(p.xs[i] / CELL) - gx0) * gh + (Math.floor(p.zs[i] / CELL) - gz0);
  for (const p of paths) for (let i = 0; i < p.count; i += 1) cellStart[cellOf(p, i) + 1] += 1;
  for (let c = 0; c < gw * gh; c += 1) cellStart[c + 1] += cellStart[c];
  const cellItems = new Int32Array(cellStart[gw * gh]);
  {
    const fillAt = cellStart.slice(0, gw * gh);
    paths.forEach((p, pi) => {
      for (let i = 0; i < p.count; i += 1) cellItems[fillAt[cellOf(p, i)]++] = (pi << 16) | i;
    });
  }

  const bestD = new Float32Array(paths.length).fill(Infinity);
  const bestI = new Int32Array(paths.length).fill(-1);
  /** Paths hit by the last query, ascending (callers iterate only these). */
  const hit = new Int32Array(paths.length);
  let hitCount = 0;
  const query = (x: number, z: number, maxDistance: number) => {
    for (let k = 0; k < hitCount; k += 1) {
      bestD[hit[k]] = Infinity;
      bestI[hit[k]] = -1;
    }
    hitCount = 0;
    if (x < minX - maxDistance || x > maxX + maxDistance || z < minZ - maxDistance || z > maxZ + maxDistance) return false;
    const cells = Math.ceil(maxDistance / CELL);
    const cx = Math.floor(x / CELL) - gx0;
    const cz = Math.floor(z / CELL) - gz0;
    const ix0 = Math.max(0, cx - cells);
    const ix1 = Math.min(gw - 1, cx + cells);
    const iz0 = Math.max(0, cz - cells);
    const iz1 = Math.min(gh - 1, cz + cells);
    for (let ix = ix0; ix <= ix1; ix += 1) {
      for (let iz = iz0; iz <= iz1; iz += 1) {
        const c = ix * gh + iz;
        const end = cellStart[c + 1];
        for (let k = cellStart[c]; k < end; k += 1) {
          const v = cellItems[k];
          const pi = v >> 16;
          const i = v & 0xffff;
          const p = paths[pi];
          const d2 = (p.xs[i] - x) ** 2 + (p.zs[i] - z) ** 2;
          if (d2 < bestD[pi]) {
            if (bestI[pi] < 0) hit[hitCount++] = pi;
            bestD[pi] = d2;
            bestI[pi] = i;
          }
        }
      }
    }
    // Ascending path order (carve's sequential blend depends on it); hit lists are tiny.
    for (let a = 1; a < hitCount; a += 1) {
      const v = hit[a];
      let b = a - 1;
      while (b >= 0 && hit[b] > v) {
        hit[b + 1] = hit[b];
        b -= 1;
      }
      hit[b + 1] = v;
    }
    return hitCount > 0;
  };

  /** Diagonal (m) of a leaf terrain cell (render/workers/terrainNode.ts). */
  const LATTICE_DIAGONAL = (3200 / 360) * Math.SQRT2;

  const carve = (x: number, z: number, base: number) => {
    // Islet (the far end of the causeway).
    const id2 = (x - ISLET.x) ** 2 + (z - ISLET.z) ** 2;
    if (id2 < 160 * 160) base = Math.max(base, isletHeight(x, z));
    if (!query(x, z, 62)) return base;
    let h = base;
    // Ramps after the highway so their beds win where they run close together; route roads last.
    for (let k = 0; k < hitCount; k += 1) {
      const pi = hit[k];
      if (paths[pi].kind === "track") continue;
      const i = bestI[pi];
      const p = paths[pi];
      const s = i * PATH_STEP;
      if (s < p.carveFrom - 4 || s > p.carveTo + 4) continue;
      let along = smoothstep(p.carveFrom - 4, p.carveFrom + 2, s) * (1 - smoothstep(p.carveTo - 2, p.carveTo + 4, s));
      if (p.noCarve) for (const [a, b] of p.noCarve) along *= smoothstep(a + 6, a, s) + smoothstep(b - 6, b, s);
      if (along <= 0) continue;
      // Perpendicular distance to the centreline (better than nearest-sample distance).
      const lat = Math.abs((x - p.xs[i]) * -p.tzs[i] + (z - p.zs[i]) * p.txs[i]);
      if (!p.closed && (i === 0 || i === p.count - 1)) {
        const lon = Math.abs((x - p.xs[i]) * p.txs[i] + (z - p.zs[i]) * p.tzs[i]);
        if (lon > 3) continue;
      }
      const bed = p.ys[i] - 0.3;
      const ledge = p.ledge ? p.ledge[i] : 0;
      let flat = p.half + p.flat;
      // Near tunnel portals the cutting is retained by the wing walls: steep and narrow.
      const steep = p.kind === "highway" ? 1 - smoothstep(0, 60, Math.min(s - p.carveFrom, p.carveTo - s)) : 0;
      let slopeW = Math.min(48, Math.abs(h - bed) * (1.35 - 1.05 * steep) + 4 - 2 * steep);
      if (ledge > 0) {
        // Cliff / ledge road: only the bed + a narrow margin, then a near-vertical cut / fill.
        flat += (p.half + LEDGE_MARGIN - flat) * ledge;
        slopeW += (Math.min(slopeW, 2.5) - slopeW) * ledge;
      }
      const t = smoothstep(0, 1, (lat - flat) / slopeW);
      const w = (1 - t) * along;
      h = h + (bed - h) * w;
    }
    return clearRoads(x, z, h);
  };

  /**
   * Keep the *drawn* ground off the roads: terrain is meshed on a ~8.9 m
   * lattice, so a steep bank just past a road's shoulder would be pulled over
   * the tarmac by the triangles that span it. Within a lattice diagonal of a
   * road's edge the ground may only rise so far that no such triangle reaches
   * the road (exact bound for a bed 0.3 m down). A road's own bed is never cut
   * away for a lower neighbour. Uses the hits of the last `query`.
   */
  const clearRoads = (x: number, z: number, h: number) => {
    let cap = Infinity;
    let own = Infinity;
    for (let k = 0; k < hitCount; k += 1) {
      const pi = hit[k];
      const p = paths[pi];
      if (p.kind === "track") continue;
      if (bestD[pi] > (p.half + LATTICE_DIAGONAL) ** 2) continue;
      const i = bestI[pi];
      const s = i * PATH_STEP;
      if (s < p.carveFrom || s > p.carveTo) continue;
      // Decks aren't graded under, but nothing may poke through one either (a
      // bank or headland at a bridge's end): the same cap holds on the span.
      if (p.hidden && p.noCarve && p.noCarve.some(([a, b]) => s > a && s < b)) continue;
      // Tunnels: the mountain over the bore is the road's roof (the terrain shader cuts the portals open).
      if (p.tunnels && p.tunnels.some(([a, b]) => s > a && s < b)) continue;
      // Past an open path's end the ground is the next road's (or none's): not this one's to cap
      // (a section ending at a tunnel portal would otherwise shave the mountain over the bore).
      if (!p.closed && (i === 0 || i === p.count - 1)) {
        const lon = (x - p.xs[i]) * p.txs[i] + (z - p.zs[i]) * p.tzs[i];
        if ((i === 0 && lon < -1) || (i === p.count - 1 && lon > 1)) continue;
      }
      const d = Math.sqrt(bestD[pi]) - p.half;
      const bed = p.ys[i] - 0.3;
      if (d < 1) own = Math.min(own, bed);
      cap = Math.min(cap, bed + (d <= 0 ? 0 : (0.3 * d) / Math.max(1e-3, LATTICE_DIAGONAL - d)));
      // A hairpin: the nearest sample is on one leg, but the other leg (metres
      // lower) is within a lattice diagonal too — bound the ground by it as
      // well, or the cell spanning the bend's inside covers the lower leg.
      if (d >= 1 && p.folds && p.folds[i]) {
        for (let j = Math.max(0, i - FOLD_SPAN); j <= Math.min(p.count - 1, i + FOLD_SPAN); j += 1) {
          const dj = Math.hypot(x - p.xs[j], z - p.zs[j]) - p.half;
          if (dj >= LATTICE_DIAGONAL) continue;
          if (p.tunnels && p.tunnels.some(([a, b]) => j * PATH_STEP > a && j * PATH_STEP < b)) continue;
          cap = Math.min(cap, p.ys[j] - 0.3 + (dj <= 0 ? 0 : (0.3 * dj) / Math.max(1e-3, LATTICE_DIAGONAL - dj)));
        }
      }
    }
    return Math.min(h, own < Infinity ? own : cap);
  };

  const edgeDistance = (x: number, z: number, maxDistance = 40, live = false) => {
    if (!query(x, z, maxDistance + HIGHWAY_HALF)) return Infinity;
    let best = Infinity;
    const n = live ? liveCount : paths.length;
    for (let k = 0; k < hitCount; k += 1) {
      const pi = hit[k];
      if (pi >= n) break;
      best = Math.min(best, Math.sqrt(bestD[pi]) - paths[pi].half);
    }
    return best;
  };

  const roadsNear = (x: number, z: number, maxDistance: number) => {
    const out: { id: string; s: number; edge: number }[] = [];
    if (!roads.length || !query(x, z, maxDistance + 8)) return out;
    for (let k = 0; k < hitCount; k += 1) {
      const pi = hit[k];
      if (pi < liveCount) continue;
      const i = bestI[pi];
      const p = paths[pi];
      // Perpendicular distance (not just to the nearest sample).
      const lat = Math.abs((x - p.xs[i]) * -p.tzs[i] + (z - p.zs[i]) * p.txs[i]);
      const lon = (x - p.xs[i]) * p.txs[i] + (z - p.zs[i]) * p.tzs[i];
      const endCap = (i === 0 && lon < 0) || (i === p.count - 1 && lon > 0);
      const d = (endCap ? Math.sqrt(bestD[pi]) : lat) - p.half;
      if (d < maxDistance) out.push({ id: p.id, s: clamp(i * PATH_STEP + lon, 0, p.length), edge: d });
    }
    return out;
  };

  return {
    highway,
    ramps,
    track,
    roads,
    junction: { routeD: JUNCTION_ROUTE_D, highwayS: sJ, x: J.x, z: J.z, routeY, highwayY: eJ },
    portals,
    carve,
    edgeDistance,
    roadsNear,
  };
}

/** Fill the farm track's elevation from the final terrain. */
export function settleTrack(net: TrafficNetwork, heightAt: (x: number, z: number) => number) {
  const t = net.track;
  for (let i = 0; i < t.count; i += 1) t.ys[i] = heightAt(t.xs[i], t.zs[i]);
  const smooth = blur(t.ys, 2);
  t.ys.set(smooth);
}

// ---------------------------------------------------------------------------
// Public helper for scenery placement
// ---------------------------------------------------------------------------

let registered: TrafficNetwork | null = null;
/** Called by the world builder; lets `isOnTrafficCorridor` work without importing the world. */
export function registerTrafficNetwork(net: TrafficNetwork) {
  registered = net;
}

/**
 * True if (x, z) is on (or within `margin` metres of) a live road, slip road,
 * the farm track, a tunnel portal or the junction bridge. Props/flora should
 * skip such spots — they are placed avoiding only the race route.
 */
export function isOnTrafficCorridor(x: number, z: number, margin = 2): boolean {
  const net = registered ?? getWorld().traffic;
  for (const p of net.portals) {
    if ((x - p.x) ** 2 + (z - p.z) ** 2 < (22 + margin) ** 2) return true;
  }
  const j = net.junction;
  if ((x - j.x) ** 2 + (z - j.z) ** 2 < (32 + margin) ** 2) return true;
  return net.edgeDistance(x, z, margin + 4) < margin;
}

/** `isOnTrafficCorridor` for the public roads only (ignores the rideable route roads). */
export function isOnLiveTraffic(x: number, z: number, margin = 2): boolean {
  const net = registered ?? getWorld().traffic;
  for (const p of net.portals) {
    if ((x - p.x) ** 2 + (z - p.z) ** 2 < (22 + margin) ** 2) return true;
  }
  const j = net.junction;
  if ((x - j.x) ** 2 + (z - j.z) ** 2 < (32 + margin) ** 2) return true;
  return net.edgeDistance(x, z, margin + 4, true) < margin;
}

/**
 * True if (x, z) is within `margin` m of a road that route `routeId` does
 * not ride there: live roads, other route roads, the parts of the loop and
 * of route roads it doesn't use (junction arms). For route-specific dressing
 * (crowds, barriers, billboards) — the route's own road is checked by its
 * callers against the route centreline.
 */
export function isOnOtherRoad(x: number, z: number, margin: number, routeId: string): boolean {
  if (isOnLiveTraffic(x, z, margin)) return true;
  return getWorld().roadNear(x, z, margin, routeId);
}

// ---------------------------------------------------------------------------
// Traffic schedule — pure function of world time
// ---------------------------------------------------------------------------

export type VehicleType = "car" | "hatch" | "van" | "bus" | "truck" | "scooter";
export const VEHICLE_TYPES: VehicleType[] = ["car", "hatch", "van", "bus", "truck", "scooter"];
export const VEHICLE_LENGTH: Record<VehicleType, number> = {
  car: 4.5,
  hatch: 3.8,
  van: 5.2,
  bus: 11.5,
  truck: 10.5,
  scooter: 1.9,
};

export type Lane = {
  /** +1: travels towards increasing highway s; -1: decreasing. */
  dir: 1 | -1;
  /** Lateral offset from the centreline along the right-hand normal. */
  offset: number;
  speed: number;
  /** Virtual loop length (≥ highway length) — the extra is "off the island". */
  loop: number;
};

export type Vehicle = {
  lane: number;
  type: VehicleType;
  colour: number;
  base: number;
  wobbleAmp: number;
  wobbleFreq: number;
  wobblePhase: number;
};

export type TrafficSchedule = { lanes: Lane[]; vehicles: Vehicle[]; length: number };

export function buildTrafficSchedule(net: TrafficNetwork, seed = 4242): TrafficSchedule {
  const rng = createRng(seed);
  const L = net.highway.length;
  // Right-hand traffic: +s travels on the right of the centreline (right normal = (-tz, tx)).
  const lanes: Lane[] = [
    { dir: 1, offset: 0.6 + LANE_WIDTH * 0.5 + 0.2, speed: 25, loop: L + 900 },
    { dir: 1, offset: 0.6 + LANE_WIDTH * 1.5 + 0.2, speed: 18.5, loop: L + 700 },
    { dir: -1, offset: -(0.6 + LANE_WIDTH * 0.5 + 0.2), speed: 24, loop: L + 1100 },
    { dir: -1, offset: -(0.6 + LANE_WIDTH * 1.5 + 0.2), speed: 17.5, loop: L + 800 },
  ];
  const vehicles: Vehicle[] = [];
  lanes.forEach((lane, li) => {
    const slow = li % 2 === 1;
    let pos = rng() * 30;
    while (pos < lane.loop - 40) {
      let type: VehicleType;
      const r = rng();
      if (slow) type = r < 0.38 ? "car" : r < 0.58 ? "hatch" : r < 0.7 ? "van" : r < 0.79 ? "truck" : r < 0.86 ? "bus" : "scooter";
      else type = r < 0.6 ? "car" : r < 0.88 ? "hatch" : "van";
      const len = VEHICLE_LENGTH[type];
      // Platoons: mostly short headways with occasional long gaps.
      const gap = (rng() < 0.25 ? 90 + rng() * 140 : 22 + rng() * 34) + len;
      vehicles.push({
        lane: li,
        type,
        colour: Math.floor(rng() * 1000),
        base: pos,
        wobbleAmp: 0,
        wobbleFreq: 0.05 + rng() * 0.08,
        wobblePhase: rng() * Math.PI * 2,
      });
      pos += gap;
    }
    // Car-following safety: wobble amplitude bounded by the free headway to neighbours.
    const own = vehicles.filter((v) => v.lane === li);
    for (let k = 0; k < own.length; k += 1) {
      const v = own[k];
      const next = own[(k + 1) % own.length];
      const prev = own[(k - 1 + own.length) % own.length];
      const ahead = wrap(next.base - v.base, lane.loop) - VEHICLE_LENGTH[next.type];
      const behind = wrap(v.base - prev.base, lane.loop) - VEHICLE_LENGTH[v.type];
      const free = Math.min(ahead, behind) - 8;
      v.wobbleAmp = clamp(free * 0.45, 0, 14);
    }
  });
  return { lanes, vehicles, length: L };
}

/** Along-highway distance of a vehicle's centre at time t (may lie outside [0, L] = hidden). */
export function vehicleS(sched: TrafficSchedule, v: Vehicle, t: number) {
  const lane = sched.lanes[v.lane];
  const travelled = v.base + lane.speed * t + v.wobbleAmp * Math.sin(v.wobbleFreq * t + v.wobblePhase);
  const p = wrap(travelled, lane.loop);
  // Hidden stretch (off the island) comes first; then the visible run [0, L].
  const s = p - (lane.loop - sched.length);
  return lane.dir > 0 ? s : sched.length - s;
}
