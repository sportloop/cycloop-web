import { clamp, smoothstep } from "../core/math";
import type { Route } from "../core/route";

/**
 * Rideable roads added to the road graph beside the island loop: the harbour
 * front, the farm gravel and the north road. Each is an open centreline that
 * starts and/or ends on another edge's centreline (a T-junction — see
 * `TeeNode` in world/roadNetwork.ts), so a route can turn off one road onto
 * the next through a proper junction.
 *
 * Geometry is hand-planned over the island: the harbour front follows the
 * shore and quays, the gravel runs along the farm estates' lanes and field
 * edges (world/landscape.ts keeps fields, walls and yards clear of it) and the
 * north road links three old estate lanes to the north coast.
 *
 * Elevations follow the natural terrain, smoothed and gradient-capped like
 * the loop, pinned to the parent road's level where they join it.
 *
 * Pure and deterministic (no three.js, no world access).
 */

export type SurfaceKind = "asphalt" | "gravel";
/** Cross-section style (see EDGE_STYLES in roadNetwork.ts). */
export type RouteRoadStyle = "route" | "lane" | "gravel";

/** Where a road end sits on another edge: that edge's id and distance along it. */
export type RoadAttach = { edge: string; s: number };

export type RouteRoadSpec = {
  id: string;
  /** Display name (lobby / debugging). */
  name: string;
  style: RouteRoadStyle;
  /** The road starts on this edge's centreline … */
  from?: RoadAttach;
  /** … and ends on this one. */
  to?: RoadAttach;
  /** Ground-plane control points between the ends. */
  via: [number, number][];
  /** Straight run (m) off each attached end before the spline takes over. */
  lead?: number;
  minElevation?: number;
  maxGrade?: number;
  /** Elevation smoothing window (m). */
  smoothing?: number;
};

/** A built road: an open centreline sampled every `step` m. */
export type RouteRoad = {
  id: string;
  name: string;
  style: RouteRoadStyle;
  surface: SurfaceKind;
  half: number;
  from?: RoadAttach;
  to?: RoadAttach;
  count: number;
  length: number;
  xs: Float32Array;
  zs: Float32Array;
  ys: Float32Array;
  txs: Float32Array;
  tzs: Float32Array;
};

export const ROAD_STEP = 2;

/** Paved half widths (m) per style; keep in sync with EDGE_STYLES. */
export const STYLE_HALF: Record<RouteRoadStyle, number> = { route: 4, lane: 3.5, gravel: 3 };

export const HARBOUR_FRONT = "harbour-front";
export const FARM_GRAVEL = "farm-gravel";
export const NORTH_ROAD = "north-road";

/** Loop-road distances of the junctions (the routes' legs refer to them). */
export const JUNCTIONS = {
  /** Coast road east of the village → harbour front. */
  harbourEast: 702,
  /** Harbour front back up onto the loop below the west ridge. */
  harbourWest: 5900,
  /** The orchard farm's lane (estate lane at 1536.7) → farm gravel. */
  gravelEast: 1536.67,
  /** Farm gravel down a village side street. */
  gravelWest: 6330,
  /** The hill farm's lane off the descent (estate lane at 4444.8) → north road. */
  northValley: 4444.83,
  /** The east-coast farm lane (estate lane at 1783.4) → north road's end. */
  northEast: 1783.42,
} as const;

export const ROUTE_ROAD_SPECS: RouteRoadSpec[] = [
  {
    // Harbour front: off the coast road east of the village, down to the
    // shore, round the peninsula, along the quays of both bays and round the
    // harbour mole, then west along the shore and back up onto the loop.
    id: HARBOUR_FRONT,
    name: "Harbour Front",
    style: "lane",
    from: { edge: "loop-road", s: JUNCTIONS.harbourEast },
    to: { edge: "loop-road", s: JUNCTIONS.harbourWest },
    via: [
      [400, 880],
      [330, 930],
      [250, 975],
      [160, 1000],
      [70, 1070],
      [10, 1040],
      [-20, 960],
      [-70, 900],
      [-150, 885],
      [-235, 900],
      [-275, 955],
      [-330, 1005],
      [-390, 965],
      [-430, 905],
      [-510, 870],
      [-600, 852],
      [-690, 830],
      [-780, 790],
      [-845, 725],
      [-862, 645],
      [-830, 575],
    ],
    minElevation: 2.6,
    maxGrade: 0.08,
    smoothing: 90,
  },
  {
    // Farm gravel: along the orchard farm's lane, over to the long estate
    // lane on the mountain's southern foot, up its shoulder, across the hill
    // farms to the west ridge and down a village side street.
    id: FARM_GRAVEL,
    name: "Farm Gravel",
    style: "gravel",
    from: { edge: "loop-road", s: JUNCTIONS.gravelEast },
    to: { edge: "loop-road", s: JUNCTIONS.gravelWest },
    via: [
      // Estate lane (straight, the fields line it).
      [950, 327.9],
      [920, 325.9],
      [890, 323.9],
      [835, 300],
      // Spine lane of the foot-hill estate.
      [757.3, 209],
      [734.8, 205.4],
      [680, 238.4],
      [600, 286.7],
      [520, 335],
      [463.4, 369.1],
      [442.3, 359.8],
      // Up the shoulder to the mountain's foot …
      [420, 250],
      [400, 100],
      [360, 10],
      [250, -30],
      [150, 20],
      [160, 120],
      [200, 210],
      // … down across the open pasture towards the coast and back up.
      [210, 340],
      [160, 470],
      [60, 540],
      [-40, 520],
      [-40, 430],
      [-80, 330],
      [-130, 240],
      // Spine lane of the hill farm.
      [-191.4, 155.9],
      [-215, 146],
      [-300, 158.7],
      [-420, 176.6],
      [-524.5, 192.1],
      [-538.4, 194.2],
      [-620, 270],
      [-650, 380],
      [-570, 480],
      [-490, 590],
      [-440, 680],
    ],
    minElevation: 3,
    maxGrade: 0.15,
    smoothing: 60,
  },
  {
    // North road: up the hill farm's lane off the descent, along two old
    // estate lanes to the north coast, east along the cliffs, round the
    // north-east headland and down the east coast to a farm lane back onto
    // the loop.
    id: NORTH_ROAD,
    name: "North Road",
    style: "route",
    from: { edge: "loop-road", s: JUNCTIONS.northValley },
    to: { edge: "loop-road", s: JUNCTIONS.northEast },
    via: [
      [-316.5, -117],
      [-326.5, -204],
      [-322, -330],
      [-320.9, -433.6],
      [-316.4, -447],
      [-280, -555],
      [-240, -672],
      [-220, -731],
      [-215.6, -746.3],
      [-143.3, -948.1],
      [-141, -960],
      [-125, -1046],
      [-106, -1150],
      [-20, -1190],
      [150, -1170],
      [450, -1160],
      [650, -1150],
      [950, -990],
      [1060, -820],
      [1120, -620],
      [1150, -420],
      [1160, -220],
      [1158, -60],
      [1120, 62.8],
      [1060, 74.2],
    ],
    minElevation: 3,
    maxGrade: 0.1,
    smoothing: 120,
  },
];

// ---------------------------------------------------------------------------
// Building
// ---------------------------------------------------------------------------

type V2 = [number, number];

function catmullOpen(points: V2[], sub: number): V2[] {
  const n = points.length;
  const out: V2[] = [];
  const get = (i: number) => points[clamp(i, 0, n - 1)];
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    // Centripetal parametrisation (no cusps / overshoot on uneven spacing).
    const tj = (t: number, a: V2, b: V2) => t + Math.max(1e-3, Math.hypot(b[0] - a[0], b[1] - a[1])) ** 0.5;
    const t0 = 0;
    const t1 = tj(t0, p0, p1);
    const t2 = tj(t1, p1, p2);
    const t3 = tj(t2, p2, p3);
    for (let s = 0; s < sub; s += 1) {
      const t = t1 + ((t2 - t1) * s) / sub;
      const pt: V2 = [0, 0];
      for (let k = 0; k < 2; k += 1) {
        const a1 = t1 - t0 > 1e-9 ? ((t1 - t) / (t1 - t0)) * p0[k] + ((t - t0) / (t1 - t0)) * p1[k] : p1[k];
        const a2 = ((t2 - t) / (t2 - t1)) * p1[k] + ((t - t1) / (t2 - t1)) * p2[k];
        const a3 = t3 - t2 > 1e-9 ? ((t3 - t) / (t3 - t2)) * p2[k] + ((t - t2) / (t3 - t2)) * p3[k] : p2[k];
        const b1 = ((t2 - t) / (t2 - t0)) * a1 + ((t - t0) / (t2 - t0)) * a2;
        const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3;
        pt[k] = ((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2;
      }
      out.push(pt);
    }
  }
  out.push(points[n - 1]);
  return out;
}

/** Box blur of half-width `r`, ends clamped (running sum). */
function blurOpen(v: Float32Array, r: number) {
  const n = v.length;
  const out = new Float32Array(n);
  const at = (i: number) => v[i < 0 ? 0 : i >= n ? n - 1 : i];
  let s = 0;
  for (let k = -r; k <= r; k += 1) s += at(k);
  for (let i = 0; i < n; i += 1) {
    out[i] = s / (2 * r + 1);
    s += at(i + r + 1) - at(i - r);
  }
  return out;
}

/** Point, tangent and elevation of an edge centreline at distance `s` (closed edges wrap). */
export type EdgeLookup = (edge: string, s: number) => { x: number; z: number; y: number; tx: number; tz: number } | null;

/**
 * Build every road in `specs` (in order: a road may attach to one built
 * before it). `edgeAt` resolves attachments on existing edges (the loop).
 */
export function buildRouteRoads(
  naturalHeight: (x: number, z: number) => number,
  edgeAt: EdgeLookup,
  specs: RouteRoadSpec[] = ROUTE_ROAD_SPECS
): RouteRoad[] {
  const built: RouteRoad[] = [];
  const lookup: EdgeLookup = (edge, s) => {
    const r = built.find((b) => b.id === edge);
    if (!r) return edgeAt(edge, s);
    const f = clamp(s / ROAD_STEP, 0, r.count - 1);
    const i = Math.min(r.count - 2, Math.floor(f));
    const t = f - i;
    return {
      x: r.xs[i] + (r.xs[i + 1] - r.xs[i]) * t,
      z: r.zs[i] + (r.zs[i + 1] - r.zs[i]) * t,
      y: r.ys[i] + (r.ys[i + 1] - r.ys[i]) * t,
      tx: r.txs[i],
      tz: r.tzs[i],
    };
  };
  for (const spec of specs) built.push(buildRoad(spec, naturalHeight, lookup));
  return built;
}

function buildRoad(spec: RouteRoadSpec, naturalHeight: (x: number, z: number) => number, edgeAt: EdgeLookup): RouteRoad {
  const lead = spec.lead ?? 14;
  const a = spec.from ? edgeAt(spec.from.edge, spec.from.s) : null;
  const b = spec.to ? edgeAt(spec.to.edge, spec.to.s) : null;
  if (spec.from && !a) throw new Error(`Road ${spec.id}: unknown edge ${spec.from.edge}`);
  if (spec.to && !b) throw new Error(`Road ${spec.id}: unknown edge ${spec.to.edge}`);
  // Control polygon: attached ends leave straight towards their first / last via point.
  const pts: V2[] = [];
  const toward = (p: { x: number; z: number }, q: V2, d: number): V2 => {
    const l = Math.hypot(q[0] - p.x, q[1] - p.z) || 1;
    return [p.x + ((q[0] - p.x) / l) * d, p.z + ((q[1] - p.z) / l) * d];
  };
  if (a) pts.push([a.x, a.z], toward(a, spec.via[0], lead * 0.5), toward(a, spec.via[0], lead));
  pts.push(...spec.via);
  if (b) pts.push(toward(b, spec.via[spec.via.length - 1], lead), toward(b, spec.via[spec.via.length - 1], lead * 0.5), [b.x, b.z]);
  const dense = catmullOpen(pts, 24);

  // Arc-length resample.
  const cum = [0];
  for (let i = 1; i < dense.length; i += 1) cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const raw = cum[cum.length - 1];
  const count = Math.round(raw / ROAD_STEP) + 1;
  const length = (count - 1) * ROAD_STEP;
  const scale = raw / length;
  const xs = new Float32Array(count);
  const zs = new Float32Array(count);
  let j = 0;
  for (let i = 0; i < count; i += 1) {
    const d = Math.min(raw, i * ROAD_STEP * scale);
    while (j < cum.length - 2 && cum[j + 1] < d) j += 1;
    const f = (d - cum[j]) / (cum[j + 1] - cum[j] || 1);
    xs[i] = dense[j][0] + (dense[j + 1][0] - dense[j][0]) * f;
    zs[i] = dense[j][1] + (dense[j + 1][1] - dense[j][1]) * f;
  }
  // Exact attachment points.
  if (a) {
    xs[0] = a.x;
    zs[0] = a.z;
  }
  if (b) {
    xs[count - 1] = b.x;
    zs[count - 1] = b.z;
  }
  const txs = new Float32Array(count);
  const tzs = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const p = Math.max(0, i - 1);
    const n = Math.min(count - 1, i + 1);
    const dx = xs[n] - xs[p];
    const dz = zs[n] - zs[p];
    const l = Math.hypot(dx, dz) || 1;
    txs[i] = dx / l;
    tzs[i] = dz / l;
  }

  // Elevation: terrain, smoothed, pinned to the parents, gradient-capped.
  const minE = spec.minElevation ?? 3;
  let ys: Float32Array = new Float32Array(count);
  for (let i = 0; i < count; i += 1) ys[i] = Math.max(minE, naturalHeight(xs[i], zs[i]));
  const r = Math.max(1, Math.round((spec.smoothing ?? 100) / ROAD_STEP / 2));
  ys = blurOpen(blurOpen(blurOpen(ys, r), r), r);
  // Pinned to the parents' level at the junctions: keep every sample within
  // the gradient cap's cone of each pin (the cap below then holds the pins).
  const maxGrade = spec.maxGrade ?? 0.12;
  const cone = maxGrade * 0.92;
  for (let i = 0; i < count; i += 1) {
    const s = i * ROAD_STEP;
    if (a) ys[i] = clamp(ys[i], a.y - cone * Math.max(0, s - 12), a.y + cone * Math.max(0, s - 12));
    if (b) ys[i] = clamp(ys[i], b.y - cone * Math.max(0, length - s - 12), b.y + cone * Math.max(0, length - s - 12));
  }
  const rise = maxGrade * ROAD_STEP;
  const up = Float32Array.from(ys);
  const lo = Float32Array.from(ys);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 1; i < count; i += 1) {
      up[i] = Math.min(up[i], up[i - 1] + rise);
      lo[i] = Math.max(lo[i], lo[i - 1] - rise);
    }
    for (let i = count - 2; i >= 0; i -= 1) {
      up[i] = Math.min(up[i], up[i + 1] + rise);
      lo[i] = Math.max(lo[i], lo[i + 1] - rise);
    }
  }
  for (let i = 0; i < count; i += 1) ys[i] = (up[i] + lo[i]) / 2;
  ys = blurOpen(ys, 2);
  // The junction mouth is flat: the parent's level across its carriageway.
  for (let i = 0; i < count; i += 1) {
    const s = i * ROAD_STEP;
    if (a) ys[i] += (a.y - ys[i]) * (1 - smoothstep(10, 16, s));
    if (b) ys[i] += (b.y - ys[i]) * (1 - smoothstep(10, 16, length - s));
    ys[i] = Math.max(minE, ys[i]);
  }
  return {
    id: spec.id,
    name: spec.name,
    style: spec.style,
    surface: spec.style === "gravel" ? "gravel" : "asphalt",
    half: STYLE_HALF[spec.style],
    from: spec.from,
    to: spec.to,
    count,
    length,
    xs,
    zs,
    ys,
    txs,
    tzs,
  };
}

/** Loop-road lookup for `buildRouteRoads` (the loop is a closed `Route`). */
export function loopLookup(loop: Route, loopId: string): EdgeLookup {
  const s0 = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  return (edge, s) => {
    if (edge !== loopId) return null;
    loop.sample(s, s0);
    return { x: s0.x, z: s0.z, y: s0.y, tx: s0.tx, tz: s0.tz };
  };
}
