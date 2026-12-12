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

export type SurfaceKind = "asphalt" | "gravel" | "cobble" | "strade" | "towpath" | "wood";
/** Cross-section style (see EDGE_STYLES in roadNetwork.ts). */
export type RouteRoadStyle = "route" | "lane" | "gravel" | "cobble" | "strade" | "towpath" | "causeway" | "bridge-wood" | "bridge-stone";

/**
 * Where a road end sits on another edge: that edge's id and distance along
 * it — or a world point `at`, resolved to the nearest spot of the edge (or of
 * a chain: see `RouteRoadSpec.sections`) when the road is built.
 */
export type RoadAttach = { edge: string; s?: number; at?: [number, number] };
/** A resolved attachment (edge id + distance). */
export type ResolvedAttach = { edge: string; s: number };

/**
 * One section of a chained road: the spec's centreline and profile are built
 * once and cut into consecutive edges (so a bridge, a cobbled climb or a
 * causeway can sit inside a longer road with its own style / surface).
 */
export type RoadSection = {
  id: string;
  name?: string;
  style: RouteRoadStyle;
  /** The section ends at this `via` index (the last section runs to the road's end). */
  to?: number;
  /** Temporary connection (see mainlandRoads.ts), to be replaced in a later round. */
  provisional?: boolean;
  /**
   * The road network draws no surface / markings for this section (a feature
   * kit draws the riding surface — e.g. the velodrome's banked track) and
   * the terrain isn't graded under it.
   */
  hidden?: boolean;
  /** Cliff / ledge road: the terrain is graded only under the road bed + `LEDGE_MARGIN` (see `RouteRoad.ledge`). */
  ledge?: boolean;
  /**
   * The section runs through a tunnel (a kit builds the bore and portals): the
   * road is drawn, but the hill over it is left alone (no grading / clearing).
   */
  tunnel?: boolean;
  /**
   * Paved half width (m) the section starts at, easing to its own over its
   * first `TAPER_LENGTH` m — a narrower road running on from a wider one
   * without a step in the edges at the joint (`RouteRoad.taperFrom`).
   */
  taperFrom?: number;
};

/** Run (m) at a benched road's open ends still carved by the traffic network (`RouteRoadSpec.benched`). */
const BENCH_JOIN = 24;

/** Length (m) of a section's width taper (`RoadSection.taperFrom`). */
export const TAPER_LENGTH = 40;

export type RouteRoadSpec = {
  id: string;
  /** Display name (lobby / debugging). */
  name: string;
  style: RouteRoadStyle;
  /** The road starts on this edge's centreline … */
  from?: RoadAttach;
  /** … and ends on this one. */
  to?: RoadAttach;
  /** Ground-plane control points between the ends (a closed loop's control points when `closed`). */
  via: [number, number][];
  /** A closed loop (crit circuits, courtyard loops): no attachments; other roads tee onto it. */
  closed?: boolean;
  /** Cut the road into separate edges (ids per section; the spec id names the chain). */
  sections?: RoadSection[];
  /** Straight run (m) off each attached end before the spline takes over. */
  lead?: number;
  minElevation?: number;
  /** Extra clearance floor (m) per point (bridges over rivers): the profile is lifted to it with gentle ramps. */
  minAt?: (x: number, z: number) => number;
  /** Detect bridge decks (water under the road): returns the water level at (x, z), or null for dry ground. */
  waterAt?: (x: number, z: number) => number | null;
  maxGrade?: number;
  /** Elevation smoothing window (m). */
  smoothing?: number;
  provisional?: boolean;
  /**
   * Exact riding-surface height where a feature kit owns the surface (null
   * elsewhere): overrides the graded profile there, and its cross slope is
   * the road's banking (`RouteRoad.bank`).
   */
  surfaceAt?: (x: number, z: number) => number | null;
  /**
   * Open roads whose `surfaceAt` leaves the ends to the builder (junction
   * mouths): ease each free end run up to this long (m) from the junction's
   * level onto the pinned surface (a Hermite matching the surface's grade),
   * so there is no step where the pinning starts.
   */
  surfaceEase?: number;
  /**
   * The road has a terrain bench of its own (graded in world/terrain, e.g.
   * Mount Ashcrown's): the traffic network doesn't carve the ground along it
   * (`RouteRoad.benched`), except over `BENCH_JOIN` m at the open ends where
   * it meets other roads. Two benched legs of a switchback then don't drag
   * each other's shoulders down.
   */
  benched?: boolean;
  /**
   * Cliff / ledge stretches (true where the road runs on a ledge): grading
   * there is limited to the road bed + `LEDGE_MARGIN`, so a cliff beside the
   * road stays a cliff instead of being cut back into a long grassy slope.
   */
  ledgeAt?: (x: number, z: number) => boolean;
  /**
   * Along-track level where `surfaceAt`'s banking would otherwise read as
   * grade (the velodrome: the inner edge's height), null elsewhere. Routes
   * take their grade from it there (`RouteRoad.level`).
   */
  levelAt?: (x: number, z: number) => number | null;
  /**
   * Stretches ridden on another surface than the style's (a kit draws it —
   * e.g. the crit's cobbled pavé on an asphalt loop): the surface at (x, z),
   * or null for the style's own. Rolling resistance + rumble follow it.
   */
  surfaceOverride?: (x: number, z: number) => SurfaceKind | null;
};

/** A built road: an open centreline sampled every `step` m. */
export type RouteRoad = {
  id: string;
  name: string;
  style: RouteRoadStyle;
  surface: SurfaceKind;
  half: number;
  from?: ResolvedAttach;
  to?: ResolvedAttach;
  /** Closed loop (the last sample joins the first). */
  closed: boolean;
  /** Chain this road is a section of (and where the section starts on it, m). */
  chain?: string;
  chainFrom?: number;
  /** Spans (m along this road) carried on a deck over water: no terrain grading there. */
  bridges: [number, number][];
  provisional?: boolean;
  /** No surface / markings from the road network (see `RoadSection.hidden`). */
  hidden?: boolean;
  /** Spans (m) inside a tunnel (see `RoadSection.tunnel`): no terrain grading over them. */
  tunnels?: [number, number][];
  /** Half width at the start, easing to `half` (see `RoadSection.taperFrom`). */
  taperFrom?: number;
  /** Span (m along this road) graded by its own terrain bench, not carved by the traffic network (`RouteRoadSpec.benched`). */
  benched?: [number, number];
  /** Cross slope per sample (rise per metre to the right of the road's direction); absent = flat. */
  bank?: Float32Array;
  /** Runs (m along this road) ridden on another surface than `surface` (see `RouteRoadSpec.surfaceOverride`). */
  surfaceRuns?: { from: number; to: number; surface: SurfaceKind }[];
  /** Along-track level per sample with banking taken out (NaN where the elevation's own grade holds; see `RouteRoadSpec.levelAt`). */
  level?: Float32Array;
  /** Per sample 0..1: how far grading is narrowed to the road bed + `LEDGE_MARGIN` (cliff / ledge roads); absent = normal grading. */
  ledge?: Float32Array;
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
export const STYLE_HALF: Record<RouteRoadStyle, number> = {
  route: 4,
  lane: 3.5,
  gravel: 3,
  cobble: 3.5,
  strade: 3.2,
  towpath: 2.2,
  causeway: 4,
  "bridge-wood": 3.5,
  "bridge-stone": 4,
};

/** Riding surface per style. */
export const STYLE_SURFACE: Record<RouteRoadStyle, SurfaceKind> = {
  route: "asphalt",
  lane: "asphalt",
  gravel: "gravel",
  cobble: "cobble",
  strade: "strade",
  towpath: "towpath",
  causeway: "asphalt",
  "bridge-wood": "wood",
  "bridge-stone": "cobble",
};

export const HARBOUR_FRONT = "harbour-front";
export const FARM_GRAVEL = "farm-gravel";
export const NORTH_ROAD = "north-road";

/** Loop-road distances of the junctions (the routes' legs refer to them). */
export const JUNCTIONS = {
  /** Coast road east of the village → harbour front. */
  harbourEast: 702,
  /** Harbour front back up onto the loop below the west ridge (crossroads with the farm gravel's end). */
  harbourWest: 5900,
  /** The orchard farm's lane (estate lane at 1536.7) → farm gravel. */
  gravelEast: 1536.67,
  /** Farm gravel down off the west ridge onto the loop, opposite the harbour front (crossroads). */
  gravelWest: 5900,
  /** The hill farm's lane off the descent (estate lane at 4444.8) → north road. */
  northValley: 4444.83,
  /** North road's end: down the east coast onto the loop opposite the farm gravel's start (crossroads). */
  northEast: 1536.67,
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
      [-690, 440],
      [-735, 490],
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
      [1150, 100],
      [1125, 235],
      [1086, 343],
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

/** Built roads and chains so far (attachments resolve against them). */
type Built = { roads: RouteRoad[]; byId: Map<string, RouteRoad>; chains: Map<string, RouteRoad[]> };

function sampleRoad(r: RouteRoad, s: number) {
  const L = r.closed ? r.count * ROAD_STEP : r.length;
  const g = r.closed ? (((s % L) + L) % L) / ROAD_STEP : clamp(s / ROAD_STEP, 0, r.count - 1);
  const i = Math.min(r.closed ? r.count - 1 : r.count - 2, Math.floor(g));
  const j = r.closed ? (i + 1) % r.count : i + 1;
  const t = g - i;
  return {
    x: r.xs[i] + (r.xs[j] - r.xs[i]) * t,
    z: r.zs[i] + (r.zs[j] - r.zs[i]) * t,
    y: r.ys[i] + (r.ys[j] - r.ys[i]) * t,
    tx: r.txs[i],
    tz: r.tzs[i],
  };
}

function nearestOn(r: RouteRoad, x: number, z: number) {
  let best = Infinity;
  let bi = 0;
  for (let i = 0; i < r.count; i += 1) {
    const d = (r.xs[i] - x) ** 2 + (r.zs[i] - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return { i: bi, d: Math.sqrt(best) };
}

/**
 * Build every road in `specs` (in order: a road may attach to one built
 * before it). `edgeAt` resolves attachments on existing edges (the loop);
 * `locate` finds the nearest distance on them for attachments by point.
 */
export function buildRouteRoads(
  naturalHeight: (x: number, z: number) => number,
  edgeAt: EdgeLookup,
  specs: RouteRoadSpec[] = ROUTE_ROAD_SPECS,
  locate?: (edge: string, x: number, z: number) => number | null
): RouteRoad[] {
  naturalHeightRef = naturalHeight;
  const built: Built = { roads: [], byId: new Map(), chains: new Map() };
  const resolve = (a: RoadAttach | undefined, who: string): ResolvedAttach | undefined => {
    if (!a) return undefined;
    const chain = built.chains.get(a.edge);
    const own = built.byId.get(a.edge);
    if (a.at) {
      const [x, z] = a.at;
      if (chain || own) {
        let best: { r: RouteRoad; i: number; d: number } | null = null;
        for (const r of chain ?? [own!]) {
          const n = nearestOn(r, x, z);
          if (!best || n.d < best.d) best = { r, ...n };
        }
        // Keep clear of a section's very ends (a tee needs the parent on both sides).
        const i = best!.r.closed ? best!.i : clamp(best!.i, Math.min(10, best!.r.count - 1), Math.max(0, best!.r.count - 11));
        return { edge: best!.r.id, s: i * ROAD_STEP };
      }
      const s = locate?.(a.edge, x, z);
      if (s === null || s === undefined) throw new Error(`Road ${who}: can't locate ${a.edge}`);
      return { edge: a.edge, s };
    }
    if (a.s === undefined) throw new Error(`Road ${who}: attachment on ${a.edge} needs s or at`);
    if (chain) {
      for (const r of chain) {
        const s0 = r.chainFrom ?? 0;
        if (a.s >= s0 && a.s <= s0 + r.length) return { edge: r.id, s: a.s - s0 };
      }
      throw new Error(`Road ${who}: ${a.s} is off chain ${a.edge}`);
    }
    return { edge: a.edge, s: a.s };
  };
  const lookup: EdgeLookup = (edge, s) => {
    const r = built.byId.get(edge);
    if (!r) return edgeAt(edge, s);
    return sampleRoad(r, s);
  };
  for (const spec of specs) {
    const from = resolve(spec.from, spec.id);
    const to = resolve(spec.to, spec.id);
    const road = spec.closed ? buildClosedRoad(spec, naturalHeight) : buildRoad(spec, naturalHeight, lookup, from, to);
    const parts = spec.sections?.length ? cutSections(spec, road.road, road.marks) : [road.road];
    parts.forEach((r, k) => {
      markLedge(r, spec.ledgeAt, !!spec.sections?.[k]?.ledge);
      // Carved only where the chain meets other roads (its first / last BENCH_JOIN m).
      if (spec.benched) r.benched = [k === 0 && !spec.closed ? BENCH_JOIN : -20, k === parts.length - 1 && !spec.closed ? r.length - BENCH_JOIN : r.length + 20];
      markSurfaceRuns(r, spec.surfaceOverride);
    });
    for (const r of parts) {
      built.roads.push(r);
      built.byId.set(r.id, r);
    }
    if (spec.sections?.length) built.chains.set(spec.id, parts);
  }
  return built.roads;
}

/** Fill `road.surfaceRuns` from a spec's `surfaceOverride`. */
function markSurfaceRuns(road: RouteRoad, at: RouteRoadSpec["surfaceOverride"]) {
  if (!at) return;
  const runs: NonNullable<RouteRoad["surfaceRuns"]> = [];
  let cur: (typeof runs)[number] | null = null;
  for (let i = 0; i < road.count; i += 1) {
    const k = at(road.xs[i], road.zs[i]);
    const s = i * ROAD_STEP;
    if (cur && k === cur.surface) cur.to = s;
    else {
      cur = k && k !== road.surface ? { from: s, to: s, surface: k } : null;
      if (cur) runs.push(cur);
    }
  }
  if (runs.length) road.surfaceRuns = runs;
}

/** Flat margin (m) graded beside a ledge road's edge before the (near-vertical) cut / fill. */
export const LEDGE_MARGIN = 2;

/** Fill `road.ledge` from a spec's `ledgeAt` / a section's `ledge` flag, eased in / out over ~24 m. */
function markLedge(road: RouteRoad, ledgeAt: RouteRoadSpec["ledgeAt"], whole: boolean) {
  if (!ledgeAt && !whole) return;
  const n = road.count;
  const raw = new Float32Array(n);
  let any = false;
  for (let i = 0; i < n; i += 1) if ((raw[i] = whole || ledgeAt!(road.xs[i], road.zs[i]) ? 1 : 0)) any = true;
  if (!any) return;
  // Box blur (±12 m) so the cut narrows gradually rather than stepping.
  const r = Math.round(12 / ROAD_STEP);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let a = 0;
    let c = 0;
    for (let k = i - r; k <= i + r; k += 1) {
      const j = road.closed ? ((k % n) + n) % n : k;
      if (j < 0 || j >= n) continue;
      a += raw[j];
      c += 1;
    }
    out[i] = whole ? 1 : a / c;
  }
  road.ledge = out;
}

/** Close the profile with a gradient cap (raise-only when `raiseOnly`). */
function gradeCap(ys: Float32Array, rise: number, closed: boolean, raiseOnly = false) {
  const n = ys.length;
  const up = Float32Array.from(ys);
  const lo = Float32Array.from(ys);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let k = 1; k <= (closed ? n : n - 1); k += 1) {
      const i = k % n;
      const p = k - 1;
      up[i] = Math.min(up[i], up[p] + rise);
      lo[i] = Math.max(lo[i], lo[p] - rise);
    }
    for (let k = closed ? n - 1 : n - 2; k >= 0; k -= 1) {
      const q = (k + 1) % n;
      up[k] = Math.min(up[k], up[q] + rise);
      lo[k] = Math.max(lo[k], lo[q] - rise);
    }
  }
  for (let i = 0; i < n; i += 1) ys[i] = raiseOnly ? lo[i] : (up[i] + lo[i]) / 2;
}

/** Spans (m) where the deck is over water (sea or river) — no grading under them. */
function findBridges(spec: RouteRoadSpec, xs: Float32Array, zs: Float32Array, ys: Float32Array, naturalHeight: (x: number, z: number) => number) {
  const out: [number, number][] = [];
  if (!spec.waterAt) return out;
  const n = xs.length;
  let s0 = -1;
  for (let i = 0; i <= n; i += 1) {
    let wet = false;
    if (i < n) {
      const w = spec.waterAt(xs[i], zs[i]);
      wet = w !== null && naturalHeight(xs[i], zs[i]) < w + 0.4 && ys[i] > w + 1.5;
    }
    if (wet && s0 < 0) s0 = i;
    if (!wet && s0 >= 0) {
      const a = Math.max(0, (s0 - 5) * ROAD_STEP);
      const b = Math.min((n - 1) * ROAD_STEP, (i + 4) * ROAD_STEP);
      if (out.length && a - out[out.length - 1][1] < 30) out[out.length - 1][1] = b;
      else out.push([a, b]);
      s0 = -1;
    }
  }
  return out;
}

function tangents(xs: Float32Array, zs: Float32Array, closed: boolean) {
  const count = xs.length;
  const txs = new Float32Array(count);
  const tzs = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const p = closed ? (i - 1 + count) % count : Math.max(0, i - 1);
    const n = closed ? (i + 1) % count : Math.min(count - 1, i + 1);
    const dx = xs[n] - xs[p];
    const dz = zs[n] - zs[p];
    const l = Math.hypot(dx, dz) || 1;
    txs[i] = dx / l;
    tzs[i] = dz / l;
  }
  return { txs, tzs };
}

function buildRoad(
  spec: RouteRoadSpec,
  naturalHeight: (x: number, z: number) => number,
  edgeAt: EdgeLookup,
  from?: ResolvedAttach,
  to?: ResolvedAttach
): { road: RouteRoad; marks: number[] } {
  const lead = spec.lead ?? 14;
  const a = from ? edgeAt(from.edge, from.s) : null;
  const b = to ? edgeAt(to.edge, to.s) : null;
  if (from && !a) throw new Error(`Road ${spec.id}: unknown edge ${from.edge}`);
  if (to && !b) throw new Error(`Road ${spec.id}: unknown edge ${to.edge}`);
  // Control polygon: attached ends leave straight towards their first / last via point.
  const pts: V2[] = [];
  const toward = (p: { x: number; z: number }, q: V2, d: number): V2 => {
    const l = Math.hypot(q[0] - p.x, q[1] - p.z) || 1;
    return [p.x + ((q[0] - p.x) / l) * d, p.z + ((q[1] - p.z) / l) * d];
  };
  if (a) pts.push([a.x, a.z], toward(a, spec.via[0], lead * 0.5), toward(a, spec.via[0], lead));
  const viaStart = pts.length;
  pts.push(...spec.via);
  if (b) pts.push(toward(b, spec.via[spec.via.length - 1], lead), toward(b, spec.via[spec.via.length - 1], lead * 0.5), [b.x, b.z]);
  const SUB = 24;
  const dense = catmullOpen(pts, SUB);

  // Arc-length resample.
  const cum = [0];
  for (let i = 1; i < dense.length; i += 1) cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const raw = cum[cum.length - 1];
  const count = Math.round(raw / ROAD_STEP) + 1;
  const length = (count - 1) * ROAD_STEP;
  const scale = raw / length;
  // Sample index of each via point (section cuts).
  const marks = spec.via.map((_, k) => Math.round(cum[Math.min(cum.length - 1, (viaStart + k) * SUB)] / scale / ROAD_STEP));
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
  const { txs, tzs } = tangents(xs, zs, false);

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
  gradeCap(ys, maxGrade * ROAD_STEP, false);
  ys = blurOpen(ys, 2);
  if (spec.minAt) {
    // Clearance (bridge decks): lift, then ramp the neighbours up gently.
    let lifted = false;
    for (let i = 0; i < count; i += 1) {
      const m = spec.minAt(xs[i], zs[i]);
      if (m > ys[i]) {
        ys[i] = m;
        lifted = true;
      }
    }
    if (lifted) {
      gradeCap(ys, maxGrade * 0.55 * ROAD_STEP, false, true);
      ys = blurOpen(ys, 3);
    }
  }
  // The junction mouth is flat: the parent's level across its carriageway.
  // The floor gives way to the pin there: a parent below `minElevation` (the
  // Lido pier off the promenade, the Hollowpine bridge's landing) would
  // otherwise leave a step at the mouth (world/__tests__/routeInspection.test.ts
  // checks every route for steps), and the ease off the floor is lengthened by
  // the drop so it stays a gentle grade.
  const ease = (p: { y: number } | null | undefined) => (p && p.y < minE ? 16 + Math.min(24, (minE - p.y) * 60) : 16);
  const ea = ease(a);
  const eb = ease(b);
  for (let i = 0; i < count; i += 1) {
    const s = i * ROAD_STEP;
    ys[i] = Math.max(minE, ys[i]);
    if (a) ys[i] += (a.y - ys[i]) * (1 - smoothstep(10, ea, s));
    if (b) ys[i] += (b.y - ys[i]) * (1 - smoothstep(10, eb, length - s));
  }
  const bank = pinSurface(spec, xs, zs, ys, txs, tzs);
  const level = levelOf(spec, xs, zs);
  const road: RouteRoad = {
    id: spec.id,
    name: spec.name,
    style: spec.style,
    surface: STYLE_SURFACE[spec.style],
    half: STYLE_HALF[spec.style],
    from,
    to,
    closed: false,
    bridges: spec.sections ? [] : findBridges(spec, xs, zs, ys, naturalHeight),
    provisional: spec.provisional,
    bank,
    level,
    count,
    length,
    xs,
    zs,
    ys,
    txs,
    tzs,
  };
  return { road, marks };
}

/** A closed loop road (crit circuit, courtyard): circular spline, smoothing and grade cap. */
function buildClosedRoad(spec: RouteRoadSpec, naturalHeight: (x: number, z: number) => number): { road: RouteRoad; marks: number[] } {
  const SUB = 24;
  const dense = catmullOpen([...spec.via, spec.via[0], spec.via[1], spec.via[2]], SUB).slice(SUB, SUB * (spec.via.length + 1) + 1);
  const cum = [0];
  for (let i = 1; i < dense.length; i += 1) cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const raw = cum[cum.length - 1];
  const count = Math.max(8, Math.round(raw / ROAD_STEP));
  const scale = raw / (count * ROAD_STEP);
  const xs = new Float32Array(count);
  const zs = new Float32Array(count);
  let j = 0;
  for (let i = 0; i < count; i += 1) {
    const d = i * ROAD_STEP * scale;
    while (j < cum.length - 2 && cum[j + 1] < d) j += 1;
    const f = (d - cum[j]) / (cum[j + 1] - cum[j] || 1);
    xs[i] = dense[j][0] + (dense[j + 1][0] - dense[j][0]) * f;
    zs[i] = dense[j][1] + (dense[j + 1][1] - dense[j][1]) * f;
  }
  const { txs, tzs } = tangents(xs, zs, true);
  const minE = spec.minElevation ?? 3;
  let ys: Float32Array = new Float32Array(count);
  for (let i = 0; i < count; i += 1) ys[i] = Math.max(minE, naturalHeight(xs[i], zs[i]));
  const r = Math.max(1, Math.min(Math.floor(count / 3), Math.round((spec.smoothing ?? 100) / ROAD_STEP / 2)));
  const circ = (v: Float32Array) => {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      let a = 0;
      for (let k = -r; k <= r; k += 1) a += v[(((i + k) % count) + count) % count];
      out[i] = a / (2 * r + 1);
    }
    return out;
  };
  ys = circ(circ(circ(ys)));
  gradeCap(ys, (spec.maxGrade ?? 0.12) * ROAD_STEP, true);
  if (spec.minAt) {
    // Clearance (bridge decks): lift, then ramp the neighbours up gently — a
    // cone from the lifted samples only (the rest of the profile keeps its grades).
    const cone = new Float32Array(count).fill(-Infinity);
    let lifted = false;
    for (let i = 0; i < count; i += 1) {
      const m = spec.minAt(xs[i], zs[i]);
      if (m > ys[i]) {
        cone[i] = m;
        lifted = true;
      }
    }
    if (lifted) {
      const rise = (spec.maxGrade ?? 0.12) * 0.55 * ROAD_STEP;
      for (let pass = 0; pass < 2; pass += 1) {
        for (let k = 1; k <= count; k += 1) cone[k % count] = Math.max(cone[k % count], cone[k - 1] - rise);
        for (let k = count - 1; k >= 0; k -= 1) cone[k] = Math.max(cone[k], cone[(k + 1) % count] - rise);
      }
      for (let i = 0; i < count; i += 1) ys[i] = Math.max(ys[i], cone[i]);
      const r3 = 3;
      const out = new Float32Array(count);
      for (let i = 0; i < count; i += 1) {
        let a = 0;
        for (let k = -r3; k <= r3; k += 1) a += ys[(((i + k) % count) + count) % count];
        out[i] = a / (2 * r3 + 1);
      }
      ys = out;
    }
  }
  const bank = pinSurface(spec, xs, zs, ys, txs, tzs);
  const level = levelOf(spec, xs, zs);
  const road: RouteRoad = {
    id: spec.id,
    name: spec.name,
    style: spec.style,
    surface: STYLE_SURFACE[spec.style],
    half: STYLE_HALF[spec.style],
    closed: true,
    bridges: findBridges(spec, xs, zs, ys, naturalHeight),
    provisional: spec.provisional,
    bank,
    level,
    count,
    length: count * ROAD_STEP,
    xs,
    zs,
    ys,
    txs,
    tzs,
  };
  return { road, marks: [] };
}

/** Cut a chain's centreline into its sections (consecutive edges sharing their end samples). */
function cutSections(spec: RouteRoadSpec, road: RouteRoad, marks: number[]): RouteRoad[] {
  const secs = spec.sections!;
  const out: RouteRoad[] = [];
  let i0 = 0;
  secs.forEach((sec, k) => {
    const last = k === secs.length - 1;
    const i1 = last ? road.count - 1 : clamp(marks[sec.to!], i0 + 8, road.count - 9);
    const slice = (v: Float32Array) => v.slice(i0, i1 + 1);
    const xs = slice(road.xs);
    const zs = slice(road.zs);
    const ys = slice(road.ys);
    const count = i1 - i0 + 1;
    const part: RouteRoad = {
      id: sec.id,
      name: sec.name ?? spec.name,
      style: sec.style,
      surface: STYLE_SURFACE[sec.style],
      half: STYLE_HALF[sec.style],
      from: k === 0 ? road.from : undefined,
      to: last ? road.to : undefined,
      closed: false,
      chain: spec.id,
      chainFrom: i0 * ROAD_STEP,
      bridges: [],
      provisional: sec.provisional ?? spec.provisional,
      hidden: sec.hidden,
      taperFrom: sec.taperFrom,
      bank: road.bank?.slice(i0, i1 + 1),
      level: road.level?.slice(i0, i1 + 1),
      count,
      length: (count - 1) * ROAD_STEP,
      xs,
      zs,
      ys,
      txs: slice(road.txs),
      tzs: slice(road.tzs),
    };
    if (sec.style === "bridge-wood" || sec.style === "bridge-stone") part.bridges = [[0, part.length]];
    // Hidden sections: a kit's structure carries them (no grading anywhere along them, ends included).
    else if (sec.hidden) part.bridges = [[-20, part.length + 20]];
    else part.bridges = findBridges(spec, xs, zs, ys, naturalHeightRef!); // causeways: only where `waterAt` says (boat channels)
    if (sec.tunnel) part.tunnels = [[0, part.length]];
    out.push(part);
    i0 = i1;
  });
  return out;
}

/**
 * Where `spec.surfaceAt` gives a height, the road rides exactly on it; the
 * surface's cross slope there (over the road's width) is the road's bank.
 */
function pinSurface(spec: RouteRoadSpec, xs: Float32Array, zs: Float32Array, ys: Float32Array, txs: Float32Array, tzs: Float32Array): Float32Array | undefined {
  const at = spec.surfaceAt;
  if (!at) return undefined;
  const bank = new Float32Array(xs.length);
  for (let i = 0; i < xs.length; i += 1) {
    const y = at(xs[i], zs[i]);
    if (y === null) continue;
    ys[i] = y;
    // Right of travel: (−tz, tx).
    const rx = -tzs[i];
    const rz = txs[i];
    const r = at(xs[i] + rx * 2, zs[i] + rz * 2);
    const l = at(xs[i] - rx * 2, zs[i] - rz * 2);
    if (r !== null && l !== null) bank[i] = (r - l) / 4;
  }
  if (spec.surfaceEase) easeFreeEnds(at, spec.surfaceEase, xs, zs, ys);
  return bank;
}

/**
 * `RouteRoadSpec.surfaceEase`: the unpinned runs at either end of an open
 * road (≤ `maxLen` m) become a Hermite from the junction mouth's level (flat,
 * the first / last `MOUTH` m kept) to the first pinned sample, matching its grade.
 */
function easeFreeEnds(at: (x: number, z: number) => number | null, maxLen: number, xs: Float32Array, zs: Float32Array, ys: Float32Array) {
  const n = xs.length;
  const MOUTH = 12;
  const m = Math.round(MOUTH / ROAD_STEP);
  const pinned = (i: number) => at(xs[i], zs[i]) !== null;
  const ease = (mouth: number, j: number, dir: 1 | -1) => {
    // Samples mouth … j (j pinned), walking in `dir`; slope of the pinned surface at j (per sample).
    const k = Math.abs(j - mouth);
    if (k < 2) return;
    const j2 = j + dir;
    const slope = j2 >= 0 && j2 < n && pinned(j2) ? ys[j2] - ys[j] : 0;
    const p0 = ys[mouth];
    const p1 = ys[j];
    const m1 = slope * k;
    for (let t = 1; t < k; t += 1) {
      const u = t / k;
      const h01 = -2 * u ** 3 + 3 * u * u;
      const h11 = u ** 3 - u * u;
      ys[mouth + dir * t] = p0 + (p1 - p0) * h01 + m1 * h11;
    }
  };
  const lim = Math.round(maxLen / ROAD_STEP);
  let j = 0;
  while (j < n && j <= lim && !pinned(j)) j += 1;
  if (j < n && j <= lim && j > m) ease(m, j, 1);
  j = n - 1;
  while (j >= 0 && n - 1 - j <= lim && !pinned(j)) j -= 1;
  if (j >= 0 && n - 1 - j <= lim && n - 1 - j > m) ease(n - 1 - m, j, -1);
}

/** `spec.levelAt` per sample (NaN where null), or undefined. */
function levelOf(spec: RouteRoadSpec, xs: Float32Array, zs: Float32Array): Float32Array | undefined {
  const at = spec.levelAt;
  if (!at) return undefined;
  const out = new Float32Array(xs.length);
  for (let i = 0; i < xs.length; i += 1) out[i] = at(xs[i], zs[i]) ?? NaN;
  return out;
}

/** Natural height used by `cutSections` (set per build). */
let naturalHeightRef: ((x: number, z: number) => number) | null = null;

/** Loop-road lookup for `buildRouteRoads` (the loop is a closed `Route`). */
export function loopLookup(loop: Route, loopId: string): EdgeLookup {
  const s0 = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  return (edge, s) => {
    if (edge !== loopId) return null;
    loop.sample(s, s0);
    return { x: s0.x, z: s0.z, y: s0.y, tx: s0.tx, tz: s0.tz };
  };
}
