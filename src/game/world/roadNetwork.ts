import { smoothstep } from "../core/math";
import type { Route } from "../core/route";
import { TAPER_LENGTH, type RouteRoad, type SurfaceKind } from "./routeRoads";
import { regionAt, type RegionId } from "./regions";
import type { CorridorPath, TrafficNetwork } from "./traffic";

/**
 * The paved road network as a graph: every paved surface (race route, dual
 * carriageway, slip roads, lane bell-mouths) and every marking is generated
 * from it, so roads that join share their boundary points by construction.
 *
 * - An **edge** is a centreline (the route / a traffic path) with a style:
 *   half width, tint bands (tyre polish, median), centre lines, an edge-line
 *   spec and a shoulder. Its surface is a run of cross-section **rows**, one
 *   per centreline sample, each a list of lateral stations.
 * - A **gore node** joins a branch (slip road) to a parent edge at a diverge
 *   or merge. Each parent row near the branch's end is intersected with the
 *   branch's two boundary polylines and classified, walking away from the
 *   branch end: *taper* rows before it (the parent's width profile widens on
 *   that side along a Hermite curve, tangent to the parent edge, meeting the
 *   branch's outer boundary at its angle); *absorbed* rows where the branch is
 *   flush with the parent (one wider carriageway); *gore* rows once the two
 *   separate (stations: parent edge, branch inner, branch outer; the gore
 *   between is paved). Once the gap reaches `NOSE_GAP` a kerbed grass nose
 *   rounds out of the gore; `NOSE_LEN` later the branch takes over with a
 *   slanted first row made of the very same two boundary points.
 * - A **bell-mouth** (lane ↔ paved road T-junction): the lane's boundary
 *   lines are intersected with the road edge and the corners filleted with
 *   arcs; the polygon is triangulated as rows parallel to the road edge.
 *
 * Markings come from the same rows: edge lines are offsets of the boundary
 * chains (a branch's outer line runs on from the parent's taper boundary
 * through the branch to the other node), the parent's edge line turns into a
 * lane-drop dash across the taper, the gore gets a painted nose and chevrons,
 * edge lines follow the fillets round bell-mouths.
 *
 * Pure and deterministic (no three.js); render/roads.ts builds the meshes.
 */

export const ROAD_LIFT = 0.06;
const TAPER = 40;
/** Gap below which a branch is flush with its parent (one surface, no gore). */
const FLUSH_GAP = 0.3;
const NOSE_GAP = 2.0;
const NOSE_LEN = 5;
const ISLAND_END_GAP = 9;
const ISLAND_BLEND = 10;
const KERB_H = 0.13;
const KERB_W = 0.22;
const FILLET_R = 4.5;

export type V3 = [number, number, number];
export type Tint =
  | "asphalt"
  | "tyre"
  | "highway"
  | "highwayTyre"
  | "median"
  | "dirt"
  | "rut"
  | "crown"
  | "cobble"
  | "cobbleWorn"
  | "strade"
  | "stradeRut"
  | "towpath"
  | "towpathRut"
  | "plank"
  | "plankWorn";
export type PaintColour = "white" | "yellow";
export type EdgeKind =
  | "route"
  | "highway"
  | "ramp"
  | "road"
  | "lane"
  | "gravel"
  | "cobble"
  | "strade"
  | "towpath"
  | "causeway"
  | "bridge-wood"
  | "bridge-stone";

export type Centreline = {
  closed: boolean;
  count: number;
  step: number;
  length: number;
  xs: ArrayLike<number>;
  zs: ArrayLike<number>;
  ys: ArrayLike<number>;
  txs: ArrayLike<number>;
  tzs: ArrayLike<number>;
};

type LineSpec = { lat: number; width: number; paint: PaintColour; dash?: [number, number] };

export type EdgeStyle = {
  half: number;
  tint: Tint;
  bands: [number, number, Tint][];
  centreLines: LineSpec[];
  edgeLine: { inset: number; width: number };
  shoulder: { width: number; top: number; drop: number };
};

const tyreBands = (lanes: number[], spread: number, w: number, tint: Tint): [number, number, Tint][] =>
  lanes.flatMap((l) => [-1, 1].flatMap((s) => [-1, 1].map((k) => [s * l + k * spread - w / 2, s * l + k * spread + w / 2, tint] as [number, number, Tint])));

/** Matches the old textures (render/textures.ts route texture, corridor textures). */
export const EDGE_STYLES: Record<EdgeKind, EdgeStyle> = {
  /** Route roads (world/routeRoads.ts): a race-width road like the loop … */
  get road() {
    return EDGE_STYLES.route;
  },
  /** … a narrower harbour / village street … */
  lane: {
    half: 3.5,
    tint: "asphalt",
    bands: [
      [-2.3, -1.5, "tyre"],
      [1.5, 2.3, "tyre"],
    ],
    centreLines: [{ lat: 0, width: 0.15, paint: "white", dash: [3, 5] }],
    edgeLine: { inset: 0.35, width: 0.2 },
    shoulder: { width: 1.2, top: -0.01, drop: -0.45 },
  },
  /** … and farm gravel: dirt, two worn wheel ruts and a grass crown, no paint. */
  gravel: {
    half: 3,
    tint: "dirt",
    bands: [
      [-2.15, -1.25, "rut"],
      [-0.5, 0.5, "crown"],
      [1.25, 2.15, "rut"],
    ],
    centreLines: [],
    edgeLine: { inset: 0, width: 0 },
    shoulder: { width: 0.7, top: -0.02, drop: -0.3 },
  },
  /** Setts: a cobbled lane (pattern drawn by the renderer), worn smooth down the wheel lines. */
  cobble: {
    half: 3.5,
    tint: "cobble",
    bands: [
      [-2.2, -1.4, "cobbleWorn"],
      [1.4, 2.2, "cobbleWorn"],
    ],
    centreLines: [],
    edgeLine: { inset: 0, width: 0 },
    shoulder: { width: 0.9, top: -0.01, drop: -0.4 },
  },
  /** Strade bianche: white limestone gravel, two pale-grey ruts and a faint crown. */
  strade: {
    half: 3.2,
    tint: "strade",
    bands: [
      [-2.3, -1.35, "stradeRut"],
      [1.35, 2.3, "stradeRut"],
    ],
    centreLines: [],
    edgeLine: { inset: 0, width: 0 },
    shoulder: { width: 0.8, top: -0.02, drop: -0.3 },
  },
  /** Canal towpath: narrow packed gravel with a worn centre line. */
  towpath: {
    half: 2.2,
    tint: "towpath",
    bands: [[-0.7, 0.7, "towpathRut"]],
    centreLines: [],
    edgeLine: { inset: 0, width: 0 },
    shoulder: { width: 0.5, top: -0.02, drop: -0.25 },
  },
  /** The causeway: a full road on a stone-faced embankment (the embankment is graded terrain + render/bridges.ts). */
  get causeway() {
    return EDGE_STYLES.route;
  },
  /** Timber deck: planks across the road (pattern drawn by the renderer). */
  "bridge-wood": {
    half: 3.5,
    tint: "plank",
    bands: [
      [-2.3, -1.5, "plankWorn"],
      [1.5, 2.3, "plankWorn"],
    ],
    centreLines: [],
    edgeLine: { inset: 0, width: 0 },
    shoulder: { width: 0, top: 0, drop: 0 },
  },
  /** Stone bridge: a cobbled deck between parapets. */
  "bridge-stone": {
    half: 4,
    tint: "cobble",
    bands: [
      [-2.5, -1.6, "cobbleWorn"],
      [1.6, 2.5, "cobbleWorn"],
    ],
    centreLines: [],
    edgeLine: { inset: 0, width: 0 },
    shoulder: { width: 0, top: 0, drop: 0 },
  },
  route: {
    half: 4,
    tint: "asphalt",
    bands: [
      [-2.625, -1.625, "tyre"],
      [1.625, 2.625, "tyre"],
    ],
    centreLines: [{ lat: 0, width: 0.25, paint: "yellow", dash: [4.5, 4.5] }],
    edgeLine: { inset: 0.42, width: 0.28 },
    shoulder: { width: 1.4, top: -0.01, drop: -0.51 },
  },
  highway: {
    half: 8.6,
    tint: "highway",
    bands: [[-0.6, 0.6, "median"] as [number, number, Tint], ...tyreBands([2.55, 6.05], 0.8, 0.7, "highwayTyre")].sort((a, b) => a[0] - b[0]),
    centreLines: [
      { lat: -0.75, width: 0.15, paint: "white" },
      { lat: 0.75, width: 0.15, paint: "white" },
      { lat: -4.3, width: 0.15, paint: "white", dash: [4, 8] },
      { lat: 4.3, width: 0.15, paint: "white", dash: [4, 8] },
    ],
    edgeLine: { inset: 0.8, width: 0.2 },
    shoulder: { width: 1.4, top: -0.01, drop: -0.5 },
  },
  ramp: {
    half: 3.4,
    tint: "asphalt",
    bands: [],
    centreLines: [{ lat: 0, width: 0.15, paint: "white", dash: [3, 3] }],
    edgeLine: { inset: 0.45, width: 0.18 },
    shoulder: { width: 1.4, top: -0.01, drop: -0.5 },
  },
};

export type RoadEdge = {
  id: string;
  kind: EdgeKind;
  line: Centreline;
  style: EdgeStyle;
  /** Closed to traffic for the event (slip roads). */
  closed: boolean;
  /** Riding surface (rolling resistance, look). */
  surface: SurfaceKind;
  /** Spans (edge distance) carried on a deck over water: no terrain grading under them. */
  bridges: [number, number][];
  /** Region the edge belongs to (by its midpoint). */
  region: RegionId;
  /** Display name. */
  name: string;
  /** Chain (multi-section road) the edge belongs to. */
  chain?: string;
  /** Temporary connection, to be replaced in a later round. */
  provisional?: boolean;
  /** A feature kit draws this edge's riding surface (no surface / markings / junction mouths here). */
  hidden?: boolean;
  /** Spans (edge distance) inside a tunnel: the hill over them is left alone (RoadSection.tunnel). */
  tunnels?: [number, number][];
  /** Half width the drawn surface starts at, easing to `style.half` over `TAPER_LENGTH` m (RoadSection.taperFrom). */
  taperFrom?: number;
  /** Cross slope per centreline sample (rise per metre to the right of the edge's direction); absent = flat. */
  bank?: Float32Array;
  /** Along-track level per centreline sample, banking taken out (NaN = use the elevation); see RouteRoad.level. */
  level?: Float32Array;
  /** Runs (edge m) ridden on another surface than `surface` (see RouteRoad.surfaceRuns). */
  surfaceRuns?: RouteRoad["surfaceRuns"];
  /** Where the edge's ends attach to other edges (route roads' T-junctions; see world/grandTour.ts). */
  from?: RouteRoad["from"];
  to?: RouteRoad["to"];
};

type NodeRowKind = "taper" | "flush" | "gore";
type NodeRow = {
  /** Parent sample index. */
  i: number;
  /** Distance along the parent away from the branch's end (0 = its end's projection). */
  u: number;
  kind: NodeRowKind;
  /** Lateral stations on `side` (m from the parent centre) and their heights. */
  inner: number;
  outer: number;
  yIn: number;
  yOut: number;
  sIn: number;
  sOut: number;
};

export type GoreNode = {
  id: string;
  /** "diverge": the branch leaves the parent's traffic; "merge": joins it. */
  kind: "diverge" | "merge";
  parent: RoadEdge;
  branch: RoadEdge;
  /** Which end of the branch meets the parent. */
  attach: "start" | "end";
  /** Parent side (+1 = right of the parent's direction). */
  side: 1 | -1;
  /** Branch side (+1 = its right) facing the parent. */
  inner: 1 | -1;
  /** +1 if `u` grows with the parent's sample index. */
  away: 1 | -1;
  iA: number;
  alongA: number;
  /** Parent rows from the taper's start to the hand-over row (last), ordered by `u`. */
  rows: NodeRow[];
  /** u of the painted nose tip (gore lines meet), grass nose, hand-over, island end. */
  uTip: number;
  uNose: number;
  uFull: number;
  uEnd: number;
  /** Branch distance of the island's end along its inner edge. */
  sIslandEnd: number;
};

/**
 * T-junction: a branch edge's end sits on a parent edge's centreline. The
 * branch leaves the parent's edge line at `m` heading `u`; the mouth between
 * them (fillets, one triangulated surface) is built with the geometry, and
 * the branch's own surface starts `sMouth` m from its attached end.
 */
export type TeeNode = {
  id: string;
  parent: RoadEdge;
  branch: RoadEdge;
  attach: "start" | "end";
  /** Parent side the branch leaves on (+1 = right of the parent's direction). */
  side: 1 | -1;
  /** Parent distance of the junction. */
  sParent: number;
  /** Mouth centre on the parent's edge line and the branch direction there (away from the parent). */
  mx: number;
  mz: number;
  ux: number;
  uz: number;
  /** Branch distance (from the attached end) of the mouth centre, and where the branch's own rows start. */
  sEdge: number;
  sMouth: number;
  /** Fillet radius and the mouth's depth (fillet ends) from the parent's edge line. */
  radius: number;
  wTop: number;
};

export type RoadNetwork = {
  edges: RoadEdge[];
  nodes: GoreNode[];
  tees: TeeNode[];
  edge(id: string): RoadEdge | undefined;
  /** Section edge ids of each chained road (in order). */
  chains: Map<string, string[]>;
  /**
   * Nearest spot on an edge — or on a chain's sections — to (x, z): the edge
   * id, its distance there and the gap (m). For route definitions that name
   * junctions by place rather than by distance.
   */
  locate(edgeOrChain: string, x: number, z: number): { edge: string; s: number; d: number };
  /** Terrain must stay below this under/around junction surfaces (Infinity elsewhere). */
  groundCap(x: number, z: number): number;
};

// ---------------------------------------------------------------------------
// Centreline helpers
// ---------------------------------------------------------------------------

type Frame = { x: number; z: number; y: number; tx: number; tz: number; s: number };

function idx(line: Centreline, i: number) {
  return line.closed ? ((i % line.count) + line.count) % line.count : Math.max(0, Math.min(line.count - 1, i));
}

/** Frame at fractional sample index `f` (linear between samples, as meshed). */
function frameAt(line: Centreline, f: number): Frame {
  let i = Math.floor(f);
  let t = f - i;
  if (!line.closed && i >= line.count - 1) {
    i = line.count - 2;
    t = 1;
  }
  if (!line.closed && i < 0) {
    i = 0;
    t = 0;
  }
  const a = idx(line, i);
  const b = idx(line, i + 1);
  let tx = line.txs[a] + (line.txs[b] - line.txs[a]) * t;
  let tz = line.tzs[a] + (line.tzs[b] - line.tzs[a]) * t;
  const l = Math.hypot(tx, tz) || 1;
  tx /= l;
  tz /= l;
  return {
    x: line.xs[a] + (line.xs[b] - line.xs[a]) * t,
    z: line.zs[a] + (line.zs[b] - line.zs[a]) * t,
    y: line.ys[a] + (line.ys[b] - line.ys[a]) * t + ROAD_LIFT,
    tx,
    tz,
    s: (i + t) * line.step,
  };
}

/** Point `lat` m to the right of a frame (negative = left). */
const lateral = (f: Frame, lat: number, y = f.y): V3 => [f.x - f.tz * lat, y, f.z + f.tx * lat];

function nearestSample(line: Centreline, x: number, z: number) {
  let best = Infinity;
  let bi = 0;
  for (let i = 0; i < line.count; i += 1) {
    const d = (line.xs[i] - x) ** 2 + (line.zs[i] - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return bi;
}

/** Fractional sample index of the projection of (x, z) onto the centreline near sample `i`. */
function projectIndex(line: Centreline, x: number, z: number, i: number) {
  let f = i;
  for (let it = 0; it < 3; it += 1) {
    const fr = frameAt(line, f);
    f += ((x - fr.x) * fr.tx + (z - fr.z) * fr.tz) / line.step;
  }
  return f;
}

type BoundaryPt = { x: number; z: number; y: number; s: number };

/**
 * Intersect the cross-section line through `f` (along its normal) with a
 * boundary polyline ordered from the branch's end; first hit on the `side`.
 */
function crossBoundary(f: Frame, side: number, poly: BoundaryPt[]): { lat: number; y: number; s: number } | null {
  let prev = (poly[0].x - f.x) * f.tx + (poly[0].z - f.z) * f.tz;
  for (let k = 0; k + 1 < poly.length; k += 1) {
    const a = poly[k];
    const b = poly[k + 1];
    const next = (b.x - f.x) * f.tx + (b.z - f.z) * f.tz;
    if ((prev <= 0 && next >= 0) || (prev >= 0 && next <= 0)) {
      const t = prev === next ? 0 : prev / (prev - next);
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      const lat = ((x - f.x) * -f.tz + (z - f.z) * f.tx) * side;
      if (lat > 0 && lat < 40) return { lat, y: a.y + (b.y - a.y) * t, s: a.s + (b.s - a.s) * t };
    }
    prev = next;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

function corridorLine(p: CorridorPath, step: number): Centreline {
  return { closed: p.closed, count: p.count, step, length: p.length, xs: p.xs, zs: p.zs, ys: p.ys, txs: p.txs, tzs: p.tzs };
}

/** Id of the island loop road's edge (both island-loop routes ride it, one each way). */
export const LOOP_ROAD = "loop-road";

/**
 * `loopRoad` is the closed race road (its centreline: x/z/elevation); routes
 * riders follow are built *from* this graph (see world/routes.ts).
 */
export function buildRoadNetwork(loopRoad: Route, traffic: TrafficNetwork, pathStep: number, routeRoads: RouteRoad[] = []): RoadNetwork {
  const route = loopRoad;
  const edges: RoadEdge[] = [
    {
      id: LOOP_ROAD,
      name: "Island loop road",
      region: "cycloop",
      bridges: [],
      kind: "route",
      closed: false,
      surface: "asphalt",
      style: EDGE_STYLES.route,
      line: {
        closed: true,
        count: route.count,
        step: route.step,
        length: route.length,
        xs: route.xs,
        zs: route.zs,
        ys: route.elevations,
        txs: route.txs,
        tzs: route.tzs,
      },
    },
    {
      id: traffic.highway.id,
      name: "Carriageway",
      region: "cycloop" as const,
      bridges: [],
      kind: "highway",
      closed: false,
      surface: "asphalt",
      style: EDGE_STYLES.highway,
      line: corridorLine(traffic.highway, pathStep),
    },
    ...traffic.ramps.map((r) => ({
      id: r.id,
      name: "Slip road",
      region: "cycloop" as const,
      bridges: [],
      kind: "ramp" as const,
      closed: true,
      surface: "asphalt" as const,
      style: EDGE_STYLES.ramp,
      line: corridorLine(r, pathStep),
    })),
    ...routeRoads.map((r): RoadEdge => {
      const kind: EdgeKind = r.style === "route" ? "road" : r.style;
      const m = Math.floor(r.count / 2);
      return {
        id: r.id,
        name: r.name,
        region: regionAt(r.xs[m], r.zs[m])?.id ?? "cycloop",
        bridges: r.bridges,
        chain: r.chain,
        provisional: r.provisional,
        hidden: r.hidden,
        tunnels: r.tunnels,
        taperFrom: r.taperFrom,
        bank: r.bank,
        level: r.level,
        surfaceRuns: r.surfaceRuns,
        from: r.from,
        to: r.to,
        kind,
        closed: false,
        surface: r.surface,
        style: EDGE_STYLES[kind],
        line: {
          closed: r.closed,
          count: r.count,
          step: pathStep,
          length: r.closed ? r.count * pathStep : r.length,
          xs: r.xs,
          zs: r.zs,
          ys: r.ys,
          txs: r.txs,
          tzs: r.tzs,
        },
      };
    }),
  ];
  const byId = new Map(edges.map((e) => [e.id, e]));
  const nodes: GoreNode[] = [];
  const routeEdge = edges[0];
  const highway = edges[1];
  for (const r of traffic.ramps) {
    const branch = byId.get(r.id)!;
    // Slip roads leave the race route (route traffic: +d) and join the carriageway.
    for (const [parent, attach] of [
      [routeEdge, "start"],
      [highway, "end"],
    ] as const) {
      const n = buildGoreNode(parent, branch, attach);
      if (n) nodes.push(n);
    }
  }
  const tees: TeeNode[] = [];
  for (const r of routeRoads) {
    const branch = byId.get(r.id)!;
    for (const [at, attach] of [
      [r.from, "start"],
      [r.to, "end"],
    ] as const) {
      const parent = at && byId.get(at.edge);
      if (!parent) continue;
      const t = buildTee(parent, branch, attach, at.s);
      if (t) tees.push(t);
    }
  }
  const nodeCap = makeGroundCap(nodes);
  const teeCap = makeTeeCap(tees);
  const chains = new Map<string, string[]>();
  for (const r of routeRoads) {
    if (!r.chain) continue;
    const c = chains.get(r.chain);
    if (c) c.push(r.id);
    else chains.set(r.chain, [r.id]);
  }
  const locate = (id: string, x: number, z: number) => {
    let best = { edge: id, s: 0, d: Infinity };
    for (const eid of chains.get(id) ?? [id]) {
      const e = byId.get(eid);
      if (!e) continue;
      const i = nearestSample(e.line, x, z);
      const d = Math.hypot(e.line.xs[i] - x, e.line.zs[i] - z);
      if (d < best.d) best = { edge: eid, s: i * e.line.step, d };
    }
    if (!Number.isFinite(best.d)) throw new Error(`No road "${id}"`);
    return best;
  };
  return { edges, nodes, tees, chains, locate, edge: (id) => byId.get(id), groundCap: (x, z) => Math.min(nodeCap(x, z), teeCap(x, z)) };
}

/** Signed lateral offset of (x, z) from a centreline near sample `i` (+ = right), and its fractional index. */
function lateralOf(line: Centreline, x: number, z: number, i: number) {
  const f = projectIndex(line, x, z, i);
  const fr = frameAt(line, f);
  return { f, lat: (x - fr.x) * -fr.tz + (z - fr.z) * fr.tx };
}

function buildTee(parent: RoadEdge, branch: RoadEdge, attach: "start" | "end", sParent: number): TeeNode | null {
  const P = parent.line;
  const B = branch.line;
  const halfP = parent.style.half;
  const iP = Math.round(sParent / P.step);
  const at = (k: number) => (attach === "start" ? k : B.count - 1 - k);
  // Walk the branch off the parent until it crosses the parent's edge line.
  let prev = { lat: 0, x: B.xs[at(0)], z: B.zs[at(0)] };
  for (let k = 1; k < Math.min(B.count, 40); k += 1) {
    const j = at(k);
    const { lat } = lateralOf(P, B.xs[j], B.zs[j], iP);
    if (Math.abs(lat) >= halfP) {
      const t = (halfP - Math.abs(prev.lat)) / (Math.abs(lat) - Math.abs(prev.lat) || 1);
      const mx = prev.x + (B.xs[j] - prev.x) * t;
      const mz = prev.z + (B.zs[j] - prev.z) * t;
      const dir = attach === "start" ? 1 : -1;
      const ux = B.txs[j] * dir;
      const uz = B.tzs[j] * dir;
      const sEdge = (k - 1 + t) * B.step;
      const radius = branch.surface === "gravel" ? FILLET_R : 6;
      const g = mouthFrame(P, iP, mx, mz, lat >= 0 ? 1 : -1, ux, uz, branch.style.half, radius);
      if (!g) return null;
      return {
        id: `${branch.id}@${parent.id}:${attach}`,
        parent,
        branch,
        attach,
        side: lat >= 0 ? 1 : -1,
        sParent,
        mx,
        mz,
        ux,
        uz,
        sEdge,
        sMouth: sEdge + (g.wTop + 1) / g.un,
        radius,
        wTop: g.wTop,
      };
    }
    prev = { lat, x: B.xs[j], z: B.zs[j] };
  }
  return null;
}

/** Keep the terrain just under junction mouths (a flat bed, then a cut slope). */
/** Uniform grid of item indices by bounding box (ground-cap lookups). */
class CapGrid {
  private cells = new Map<number, number[]>();
  private static readonly SIZE = 128;
  constructor(boxes: { minX: number; maxX: number; minZ: number; maxZ: number }[]) {
    const S = CapGrid.SIZE;
    boxes.forEach((b, k) => {
      if (!(b.minX <= b.maxX && b.minZ <= b.maxZ)) return;
      for (let i = Math.floor(b.minX / S); i <= Math.floor(b.maxX / S); i += 1)
        for (let j = Math.floor(b.minZ / S); j <= Math.floor(b.maxZ / S); j += 1) {
          const key = CapGrid.key(i, j);
          const l = this.cells.get(key);
          if (l) l.push(k);
          else this.cells.set(key, [k]);
        }
    });
  }
  private static key(i: number, j: number) {
    return (i + 1024) * 2048 + (j + 1024);
  }
  at(x: number, z: number) {
    return this.cells.get(CapGrid.key(Math.floor(x / CapGrid.SIZE), Math.floor(z / CapGrid.SIZE)));
  }
}

function makeTeeCap(tees: TeeNode[]) {
  const caps = tees.map((t) => {
    const P = t.parent.line;
    const f = frameAt(P, t.sParent / P.step);
    return { x: t.mx, z: t.mz, y: f.y - ROAD_LIFT, r: t.branch.style.half + t.radius + 4 };
  });
  // Bucket the caps on a coarse grid: a lookup only visits the few near it
  // (min over the same candidates — bit-identical to scanning them all).
  const grid = new CapGrid(caps.map((c) => ({ minX: c.x - c.r - 30, maxX: c.x + c.r + 30, minZ: c.z - c.r - 30, maxZ: c.z + c.r + 30 })));
  return (x: number, z: number) => {
    let cap = Infinity;
    const list = grid.at(x, z);
    if (!list) return cap;
    for (let q = 0; q < list.length; q++) {
      const c = caps[list[q]];
      const dx = x - c.x;
      const dz = z - c.z;
      const R = c.r + 30;
      if (dx > R || dx < -R || dz > R || dz < -R) continue;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > R) continue;
      cap = Math.min(cap, c.y - 0.4 + Math.max(0, d - c.r) * 0.45);
    }
    return cap;
  };
}

/** Right-hand traffic: which way the parent's traffic on `side` travels (+1 = increasing s). */
function travelDir(edge: RoadEdge, side: number): 1 | -1 {
  if (edge.kind === "route") return 1;
  return side > 0 ? 1 : -1;
}

function buildGoreNode(parent: RoadEdge, branch: RoadEdge, attach: "start" | "end"): GoreNode | null {
  const P = parent.line;
  const B = branch.line;
  const halfP = parent.style.half;
  const halfB = branch.style.half;
  const kEnd = attach === "start" ? 0 : B.count - 1;
  const iA = nearestSample(P, B.xs[kEnd], B.zs[kEnd]);
  const fA = frameAt(P, iA);
  const side: 1 | -1 = (B.xs[kEnd] - fA.x) * -fA.tz + (B.zs[kEnd] - fA.z) * fA.tx >= 0 ? 1 : -1;
  // Branch tangent pointing away from its attached end.
  const bt = attach === "start" ? 1 : -1;
  const btx = B.txs[kEnd] * bt;
  const btz = B.tzs[kEnd] * bt;
  const away: 1 | -1 = btx * fA.tx + btz * fA.tz >= 0 ? 1 : -1;
  // Branch side facing the parent: its right normal (-tz, tx) vs the direction to the parent.
  const inner: 1 | -1 = (-B.tzs[kEnd] * -fA.tz + B.txs[kEnd] * fA.tx) * side < 0 ? 1 : -1;
  const alongA = (B.xs[kEnd] - fA.x) * fA.tx + (B.zs[kEnd] - fA.z) * fA.tz;
  // Branch boundary polylines from its attached end, ~100 m in.
  const innerPoly: BoundaryPt[] = [];
  const outerPoly: BoundaryPt[] = [];
  const reach = Math.min(B.count, Math.ceil(100 / B.step));
  for (let k = 0; k < reach; k += 1) {
    const j = attach === "start" ? k : B.count - 1 - k;
    const f = frameAt(B, j);
    const pi = lateral(f, inner * halfB);
    const po = lateral(f, -inner * halfB);
    innerPoly.push({ x: pi[0], z: pi[2], y: f.y, s: f.s });
    outerPoly.push({ x: po[0], z: po[2], y: f.y, s: f.s });
  }
  const fIdx = (u: number) => iA + (alongA + away * u) / P.step;
  const uOf = (i: number) => ((i - iA) * P.step - alongA) * away;
  const section = (u: number) => {
    const f = frameAt(P, fIdx(u));
    return { f, cin: crossBoundary(f, side, innerPoly), cout: crossBoundary(f, side, outerPoly) };
  };

  // Rows with the branch, walking away from its end.
  type Hit = { i: number; u: number; inner: number; outer: number; yIn: number; yOut: number; sIn: number; sOut: number; gap: number };
  const hits: Hit[] = [];
  const kMax = Math.ceil(120 / P.step);
  for (let k = -4; k <= kMax; k += 1) {
    const i = Math.round(fIdx(0)) + away * k;
    const u = uOf(i);
    const f = frameAt(P, i);
    const cin = crossBoundary(f, side, innerPoly);
    const cout = crossBoundary(f, side, outerPoly);
    if (!cin || !cout) {
      if (hits.length) break;
      continue;
    }
    hits.push({ i: idx(P, i), u, inner: cin.lat, outer: cout.lat, yIn: cin.y, yOut: cout.y, sIn: cin.s, sOut: cout.s, gap: cin.lat - halfP });
  }
  if (hits.length < 4) return null;
  const crossing = (g: number) => {
    for (let k = 1; k < hits.length; k += 1) {
      if (hits[k].gap >= g && hits[k - 1].gap < g) return hits[k - 1].u + ((g - hits[k - 1].gap) / (hits[k].gap - hits[k - 1].gap)) * (hits[k].u - hits[k - 1].u);
    }
    return null;
  };
  const uNose = crossing(NOSE_GAP);
  let uEnd = crossing(ISLAND_END_GAP);
  if (uNose == null) return null;
  const uFull = uNose + NOSE_LEN;
  if (uEnd == null) uEnd = hits[hits.length - 1].u;
  const rows: NodeRow[] = [];
  // Taper: before the branch's end, Hermite from zero to the branch's outer boundary.
  const h0 = hits[0];
  const h1 = hits[1];
  const W0 = h0.outer - halfP;
  const slope = Math.max(0, Math.min(0.4, (h1.outer - h0.outer) / (h1.u - h0.u || 1)));
  for (let k = Math.ceil(TAPER / P.step) + 1; k >= 1; k -= 1) {
    const i = idx(P, h0.i - away * k);
    const u = h0.u - k * P.step;
    if (u < h0.u - TAPER - 0.01) continue;
    const t = (u - (h0.u - TAPER)) / TAPER;
    const w = Math.max(0, W0 * (3 * t * t - 2 * t * t * t) + slope * TAPER * (t * t * t - t * t));
    const y = P.ys[i] + ROAD_LIFT;
    rows.push({ i, u, kind: "taper", inner: halfP, outer: halfP + w, yIn: y, yOut: y, sIn: 0, sOut: 0 });
  }
  let uTip = h0.u;
  for (const h of hits) {
    const flush = h.gap <= FLUSH_GAP;
    const y = P.ys[h.i] + ROAD_LIFT;
    rows.push({
      i: h.i,
      u: h.u,
      kind: flush ? "flush" : "gore",
      inner: flush ? halfP : h.inner,
      outer: h.outer,
      yIn: flush ? y : h.yIn,
      yOut: flush ? y : h.yOut,
      sIn: h.sIn,
      sOut: h.sOut,
    });
    if (flush) uTip = h.u;
    if (h.u >= uFull) break;
  }
  if (rows[rows.length - 1].kind !== "gore") return null;
  const endSec = section(uEnd);
  const kind = travelDir(parent, side) * away > 0 ? "diverge" : "merge";
  return {
    id: `${branch.id}@${parent.id}`,
    kind,
    parent,
    branch,
    attach,
    side,
    inner,
    away,
    iA,
    alongA,
    rows,
    uTip,
    uNose,
    uFull: rows[rows.length - 1].u,
    uEnd,
    sIslandEnd: endSec.cin?.s ?? (attach === "start" ? 0 : B.length),
  };
}

/** Node-local helpers (sections at any u). */
function nodeSection(n: GoreNode, u: number) {
  const P = n.parent.line;
  const f = frameAt(P, n.iA + (n.alongA + n.away * u) / P.step);
  return f;
}

const CAP_REACH = 30;

function makeGroundCap(nodes: GoreNode[]) {
  type Box = { n: GoreNode; minX: number; maxX: number; minZ: number; maxZ: number };
  const boxes: Box[] = nodes.map((n) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const r of n.rows) {
      const f = frameAt(n.parent.line, r.i);
      for (const lat of [0, r.outer + CAP_REACH]) {
        const p = lateral(f, lat * n.side);
        minX = Math.min(minX, p[0]);
        maxX = Math.max(maxX, p[0]);
        minZ = Math.min(minZ, p[2]);
        maxZ = Math.max(maxZ, p[2]);
      }
    }
    return { n, minX, maxX, minZ, maxZ };
  });
  const grid = new CapGrid(boxes);
  return (x: number, z: number) => {
    let cap = Infinity;
    const list = grid.at(x, z);
    if (!list) return cap;
    for (let q = 0; q < list.length; q++) {
      const b = boxes[list[q]];
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const P = b.n.parent.line;
      for (const r of b.n.rows) {
        const f = frameAt(P, r.i);
        const along = (x - f.x) * f.tx + (z - f.z) * f.tz;
        if (Math.abs(along) > P.step * 0.6) continue;
        const lat = ((x - f.x) * -f.tz + (z - f.z) * f.tx) * b.n.side;
        if (lat < b.n.parent.style.half - 0.5 || lat > r.outer + CAP_REACH) continue;
        const y = Math.min(r.yIn, r.yOut, f.y);
        // A flat bed under the widened surface and its shoulder, then a cut
        // slope: wide enough that the ~9 m terrain grid stays below the edge.
        cap = Math.min(cap, y - 0.4 + Math.max(0, lat - r.outer - 3) * 0.35);
      }
    }
    return cap;
  };
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export type SurfaceRow = {
  /** Stations left → right. */
  pts: V3[];
  /** Tint of each band between stations. */
  tints: Tint[];
  /** Blend of the asphalt bands towards the carriageway's darker asphalt. */
  dark: number;
  /** Shoulder on the left / right of this row, and whether it joins the next row's. */
  shoulder: [boolean, boolean];
  join: [boolean, boolean];
  /** Bands not joined to the next row (a junction's widening ends: the slip road takes over). */
  cut: number[];
  /** Outward unit normals (x, z) at the left / right station. */
  out: [[number, number], [number, number]];
};

export type RoadSurface = { id: string; closed: boolean; rows: SurfaceRow[]; shoulder: EdgeStyle["shoulder"] };

export type Stroke = { pts: V3[]; widths: number[]; paint: PaintColour };

/** One cross-section of a kerbed grass island: kerb foot/top on each side, grass between. */
export type IslandSection = { footA: V3; topA: V3; topA2: V3; grass: V3[]; topB2: V3; topB: V3; footB: V3; fade: number };

export type Placement = { x: number; y: number; z: number; dx: number; dz: number };

export type Closure = {
  node: GoreNode;
  cones: V3[];
  /** Board centres (facing dx, dz) and widths. */
  boards: (Placement & { w: number })[];
  marshal: Placement;
  police: Placement;
  /** Advance warning sign on the open road's verge (diverges only). */
  sign: Placement | null;
};

/** Bell-mouth: a dirt lane meeting a paved edge. */
export type LaneMouth = { x: number; z: number; ux: number; uz: number; on: string };

/** Verge skirt along a bell-mouth's fillet / lane boundary: top edge (on the apron) and outward normal. */
export type Skirt = { pts: V3[]; out: [number, number][] };

export type RoadGeometry = {
  surfaces: RoadSurface[];
  strokes: Stroke[];
  islands: IslandSection[][];
  skirts: Skirt[];
  closures: Closure[];
};

type EdgeLineMask = { from: number; to: number; style: "dashed" | "none" }[];

const norm2 = (x: number, z: number): [number, number] => {
  const l = Math.hypot(x, z) || 1;
  return [x / l, z / l];
};

/**
 * Surfaces, markings, islands and closures for the whole network. `lanes`
 * are the dirt-lane junctions (world/landscape.ts); `ground` is the rendered
 * terrain height (bell-mouths drape down onto it).
 */
export function buildRoadGeometry(full: RoadNetwork, lanes: LaneMouth[], ground: (x: number, z: number) => number, laneHalf: number): RoadGeometry {
  // Hidden edges (a kit draws their surface) and junctions on them contribute nothing.
  const net: RoadNetwork = full.edges.some((e) => e.hidden)
    ? { ...full, edges: full.edges.filter((e) => !e.hidden), tees: full.tees.filter((t) => !t.parent.hidden && !t.branch.hidden) }
    : full;
  const surfaces: RoadSurface[] = [];
  const strokes: Stroke[] = [];
  const islands: IslandSection[][] = [];
  const skirts: Skirt[] = [];
  const closures: Closure[] = [];
  /** Per edge & side: edge-line masks in edge distance. */
  const masks = new Map<string, EdgeLineMask>();
  const maskOf = (id: string, side: number) => {
    const k = `${id}:${side}`;
    let m = masks.get(k);
    if (!m) masks.set(k, (m = []));
    return m;
  };

  // --- Bell-mouths first (they cut the parents' edge lines).
  for (const lane of lanes) {
    const parent = net.edge(lane.on);
    if (!parent) continue;
    bellMouth(parent, lane, laneHalf, ground, surfaces, strokes, skirts, maskOf);
  }
  // --- T-junction mouths (they cut the parents' edge lines too).
  for (const t of net.tees) teeMouth(t, ground, surfaces, strokes, skirts, maskOf);

  // --- Node data per parent row, and branch trims.
  const extByEdge = new Map<string, Map<number, { node: GoreNode; row: NodeRow; last: boolean }>[]>();
  /** Per edge & side: sample index whose pair to the next sample must not join (hand-over → past it). */
  const breaks = new Map<string, Set<number>>();
  const islandRows = new Map<string, Set<number>>(); // `${edge}:${side}` → parent rows without that shoulder
  for (const n of net.nodes) {
    const sideIdx = n.side > 0 ? 1 : 0;
    let per = extByEdge.get(n.parent.id);
    if (!per) extByEdge.set(n.parent.id, (per = [new Map(), new Map()]));
    n.rows.forEach((r, k) => per![sideIdx].set(r.i, { node: n, row: r, last: k === n.rows.length - 1 }));
    {
      const hand = n.rows[n.rows.length - 1].i;
      const key = `${n.parent.id}:${n.side}`;
      let b = breaks.get(key);
      if (!b) breaks.set(key, (b = new Set()));
      b.add(idx(n.parent.line, n.away > 0 ? hand : hand - 1));
    }
    // Parent rows past the hand-over and up to the island's end: no shoulder (the island is there).
    const key = `${n.parent.id}:${n.side}`;
    let set = islandRows.get(key);
    if (!set) islandRows.set(key, (set = new Set()));
    const P = n.parent.line;
    for (let k = 1; k < 200; k += 1) {
      const i = n.rows[n.rows.length - 1].i + n.away * k;
      const u = n.rows[n.rows.length - 1].u + k * P.step;
      if (u > n.uEnd + 0.01) break;
      set.add(idx(P, i));
    }
    // Lane-drop line across the taper (and flush part), up to the nose tip.
    const tipRow = n.rows.find((r) => r.u >= n.uTip - 1e-6)!;
    const sA = n.rows[0].i * P.step;
    const sB = tipRow.i * P.step;
    maskOf(n.parent.id, n.side).push({ from: Math.min(sA, sB), to: Math.max(sA, sB), style: "dashed" });
  }

  // --- Edge surfaces.
  for (const e of net.edges) {
    const L = e.line;
    const st = e.style;
    const per = extByEdge.get(e.id);
    const hasExt = [!!per?.[0].size, !!per?.[1].size];
    // Base stations (left → right) and band tints.
    const lats = [-st.half];
    const tints: Tint[] = [];
    let at = -st.half;
    for (const [a, b, t] of st.bands) {
      if (a > at + 1e-6) {
        lats.push(a);
        tints.push(st.tint);
      }
      lats.push(b);
      tints.push(t);
      at = b;
    }
    if (st.half > at + 1e-6) {
      lats.push(st.half);
      tints.push(st.tint);
    }
    // Branch trims: rows only between its nodes' hand-over caps.
    const asBranch = net.nodes.filter((n) => n.branch === e);
    const startNode = asBranch.find((n) => n.attach === "start");
    const endNode = asBranch.find((n) => n.attach === "end");
    const capOf = (n: GoreNode) => n.rows[n.rows.length - 1];
    const teeStart = net.tees.find((t) => t.branch === e && t.attach === "start");
    const teeEnd = net.tees.find((t) => t.branch === e && t.attach === "end");
    const sFrom = startNode ? Math.max(capOf(startNode).sIn, capOf(startNode).sOut) + 0.3 : teeStart ? teeStart.sMouth : -Infinity;
    const sTo = endNode ? Math.min(capOf(endNode).sIn, capOf(endNode).sOut) - 0.3 : teeEnd ? L.length - teeEnd.sMouth : Infinity;
    /** Exact first / last row where a T-junction mouth hands over (shared points). */
    const teeRow = (sv: number): SurfaceRow => {
      const f = frameAt(L, sv / L.step);
      return {
        pts: lats.map((l) => lateral(f, l)),
        tints: tints.slice(),
        dark: 0,
        shoulder: [true, true],
        join: [true, true],
        out: [
          [f.tz, -f.tx],
          [-f.tz, f.tx],
        ],
        cut: [],
      };
    };
    const darkAt = (s: number) => (e.kind === "ramp" ? smoothstep(L.length * 0.25, L.length * 0.75, s) : 0);
    /** Width scale along the edge: 1, or easing from `taperFrom` (a narrower section running on from a wider one). */
    const widthK = (s: number) => (e.taperFrom ? (e.taperFrom + (st.half - e.taperFrom) * smoothstep(0, TAPER_LENGTH, s)) / st.half : 1);
    const rows: SurfaceRow[] = [];
    const innerOpen = (s: number) =>
      (startNode && s <= startNode.sIslandEnd + 0.01) || (endNode && s >= endNode.sIslandEnd - 0.01) ? true : false;
    const capRow = (n: GoreNode): SurfaceRow => {
      const r = capOf(n);
      const fp = frameAt(n.parent.line, r.i);
      const pin = lateral(fp, r.inner * n.side, r.yIn);
      const pout = lateral(fp, r.outer * n.side, r.yOut);
      const fb = frameAt(L, ((r.sIn + r.sOut) / 2) / L.step);
      // Branch-left / branch-right.
      const left = n.inner > 0 ? pout : pin;
      const right = n.inner > 0 ? pin : pout;
      const pts = lats.map((l) => {
        const t = (l + st.half) / (st.half * 2);
        return [left[0] + (right[0] - left[0]) * t, left[1] + (right[1] - left[1]) * t, left[2] + (right[2] - left[2]) * t] as V3;
      });
      const s = (r.sIn + r.sOut) / 2;
      const innerSide = n.inner > 0 ? 1 : 0;
      const sh: [boolean, boolean] = [true, true];
      sh[innerSide] = false;
      const outer = norm2(pout[0] - pin[0], pout[2] - pin[2]);
      const o: [[number, number], [number, number]] = [
        [fb.tz, -fb.tx],
        [-fb.tz, fb.tx],
      ];
      o[innerSide ? 0 : 1] = outer;
      return { pts, tints: tints.slice(), dark: darkAt(s), shoulder: sh, join: [true, true], out: o, cut: [] };
    };
    if (startNode) rows.push(capRow(startNode));
    if (teeStart && sFrom % L.step > 1e-3) rows.push(teeRow(sFrom));
    for (let i = 0; i < L.count; i += 1) {
      const f = frameAt(L, i);
      if (f.s < sFrom || f.s > sTo) continue;
      let pts = lats.map((l) => lateral(f, l * widthK(f.s)));
      let rt = tints.slice();
      const sh: [boolean, boolean] = [true, true];
      const join: [boolean, boolean] = [true, true];
      const cut: number[] = [];
      const out: [[number, number], [number, number]] = [
        [f.tz, -f.tx],
        [-f.tz, f.tx],
      ];
      // Junction widening on either side: [outer, inner] stations beyond the edge.
      for (const sideIdx of [0, 1]) {
        if (!hasExt[sideIdx]) continue;
        const sgn = sideIdx ? 1 : -1;
        const ext = per![sideIdx].get(i);
        const edgePt = pts[sideIdx ? pts.length - 1 : 0];
        let pIn = edgePt;
        let pOut = edgePt;
        if (ext) {
          pIn = lateral(f, sgn * ext.row.inner, ext.row.yIn);
          pOut = lateral(f, sgn * ext.row.outer, ext.row.yOut);
          // Hand-over: the shoulder turns to the slip road's cap direction (its first row shares it).
          if (ext.last) out[sideIdx] = norm2(pOut[0] - pIn[0], pOut[2] - pIn[2]);
        }
        if (sideIdx) {
          pts = [...pts, pIn, pOut];
          rt = [...rt, st.tint, st.tint];
        } else {
          pts = [pOut, pIn, ...pts];
          rt = [st.tint, st.tint, ...rt];
        }
        if (islandRows.get(`${e.id}:${sgn}`)?.has(i)) sh[sideIdx] = false;
        if (breaks.get(`${e.id}:${sgn}`)?.has(i)) {
          join[sideIdx] = false;
          // The two widening bands on this side (outermost first on the left).
          cut.push(...(sideIdx ? [-2, -1] : [0, 1]));
        }
      }
      if (e.kind === "ramp") {
        const innerSide = (startNode ?? endNode)?.inner;
        if (innerSide != null && innerOpen(f.s)) sh[innerSide > 0 ? 1 : 0] = false;
      }
      rows.push({ pts, tints: rt, dark: darkAt(f.s), shoulder: sh, join, out, cut: cut.map((b) => (b < 0 ? pts.length - 1 + b : b)) });
    }
    if (endNode) rows.push(capRow(endNode));
    if (teeEnd && sTo % L.step > 1e-3) rows.push(teeRow(sTo));
    surfaces.push({ id: e.id, closed: L.closed, rows, shoulder: st.shoulder });

    // --- Markings along the edge.
    const sLo = Number.isFinite(sFrom) ? sFrom : 0;
    const sHi = Number.isFinite(sTo) ? sTo : L.closed ? L.length : L.length;
    for (const c of st.centreLines) {
      addStrokes(strokes, L, sLo, sHi, (f) => lateral(f, c.lat), c.width, c.paint, c.dash ? [{ from: -Infinity, to: Infinity, style: "dashed", dash: c.dash }] : []);
    }
    for (const sgn of [-1, 1]) {
      if (e.kind === "ramp") continue; // slip-road edge lines run on through the nodes (chains below)
      if (st.edgeLine.width <= 0) continue; // unpainted (gravel)
      const m = maskOf(e.id, sgn).map((r) => ({ ...r, dash: [1.5, 1.5] as [number, number] }));
      addStrokes(strokes, L, sLo, sHi, (f) => lateral(f, sgn * (st.half * widthK(f.s) - st.edgeLine.inset)), st.edgeLine.width, "white", m);
    }
  }

  // --- Slip-road edge lines as chains through their nodes, gore paint, islands, closures.
  for (const e of net.edges) {
    if (e.kind !== "ramp") continue;
    const L = e.line;
    const nodesOf = net.nodes.filter((n) => n.branch === e);
    const startNode = nodesOf.find((n) => n.attach === "start");
    const endNode = nodesOf.find((n) => n.attach === "end");
    const capOf = (n: GoreNode) => n.rows[n.rows.length - 1];
    const sFrom = startNode ? Math.max(capOf(startNode).sIn, capOf(startNode).sOut) + 0.3 : 0;
    const sTo = endNode ? Math.min(capOf(endNode).sIn, capOf(endNode).sOut) - 0.3 : L.length;
    const innerSgn = (startNode ?? endNode)?.inner ?? 1;
    for (const which of ["outer", "inner"] as const) {
      // Boundary chain: [start node rows] + branch rows + [end node rows reversed].
      const pts: V3[] = [];
      const specs: { inset: number; width: number }[] = [];
      /** Slip-road distance of each chain point (NaN inside the nodes). */
      const ss: number[] = [];
      const lineSide = which === "inner" ? innerSgn : -innerSgn;
      const cuts = maskOf(e.id, lineSide).filter((m) => m.style === "none");
      const nodePart = (n: GoreNode, reverse: boolean) => {
        const ps = n.parent.style.edgeLine;
        const bs = e.style.edgeLine;
        const rows = n.rows.filter((r) => which === "outer" || r.kind === "gore");
        const part: [V3, { inset: number; width: number }][] = rows.map((r) => {
          const f = frameAt(n.parent.line, r.i);
          const t = which === "inner" ? 1 : Math.max(0, Math.min(1, (r.u - n.rows[0].u) / (n.uFull - n.rows[0].u || 1)));
          const p = which === "outer" ? lateral(f, r.outer * n.side, r.yOut) : lateral(f, r.inner * n.side, r.yIn);
          return [p, { inset: ps.inset + (bs.inset - ps.inset) * t, width: ps.width + (bs.width - ps.width) * t }];
        });
        if (reverse) part.reverse();
        for (const [p, sp] of part) {
          pts.push(p);
          specs.push(sp);
          ss.push(NaN);
        }
      };
      if (startNode) nodePart(startNode, false);
      // Branch samples plus the ends of any cuts (bell-mouths), so lines stop exactly at the fillets.
      const sList = new Set<number>();
      for (let i = 0; i < L.count; i += 1) sList.add(i * L.step);
      for (const m of cuts) for (const v of [m.from, m.to]) sList.add(v);
      for (const sv of [...sList].sort((a, b) => a - b)) {
        if (sv < sFrom || sv > sTo) continue;
        pts.push(lateral(frameAt(L, sv / L.step), lineSide * e.style.half));
        specs.push(e.style.edgeLine);
        ss.push(sv);
      }
      if (endNode) nodePart(endNode, true);
      // Offset inwards (towards the slip road's centre) along the chain normal.
      const mid = frameAt(L, L.count / 2);
      const refIn = which === "outer" ? innerSgn : -innerSgn; // from the boundary towards the centre, in branch-right units
      const ref = [-mid.tz * refIn, mid.tx * refIn];
      const midK = pts.findIndex((p) => Math.hypot(p[0] - mid.x, p[2] - mid.z) < e.style.half + 0.5);
      const normals = pts.map((_, k) => {
        const a = pts[Math.max(0, k - 1)];
        const b = pts[Math.min(pts.length - 1, k + 1)];
        const d = norm2(b[0] - a[0], b[2] - a[2]);
        return [-d[1], d[0]] as [number, number];
      });
      const k0 = midK >= 0 ? midK : Math.floor(pts.length / 2);
      const sign = normals[k0][0] * ref[0] + normals[k0][1] * ref[1] >= 0 ? 1 : -1;
      const centre: V3[] = pts.map((p, k) => [p[0] + normals[k][0] * sign * specs[k].inset, p[1], p[2] + normals[k][1] * sign * specs[k].inset]);
      const widths = specs.map((s) => s.width);
      // Inner line: starts / ends at the nose tip on the parent's edge line.
      if (which === "inner") {
        for (const [n, front] of [
          [startNode, true],
          [endNode, false],
        ] as const) {
          if (!n) continue;
          const tipF = nodeSection(n, n.uTip);
          const ps = n.parent.style;
          const tip = lateral(tipF, n.side * (ps.half - ps.edgeLine.inset));
          if (front) {
            centre.unshift(tip);
            widths.unshift(ps.edgeLine.width);
          } else {
            centre.push(tip);
            widths.push(ps.edgeLine.width);
          }
        }
      }
      // Split where the line is cut (indices shift by one if the tip was prepended).
      const shift = which === "inner" && startNode ? 1 : 0;
      const hidden = (k: number) => {
        const a = ss[k - shift];
        const b = ss[k + 1 - shift];
        if (!(Number.isFinite(a) && Number.isFinite(b))) return false;
        const m = (a + b) / 2;
        return cuts.some((c) => m > c.from && m < c.to);
      };
      let run: number[] = [0];
      const emit = () => {
        if (run.length > 1) strokes.push({ pts: run.map((k) => centre[k]), widths: run.map((k) => widths[k]), paint: "white" });
      };
      for (let k = 0; k + 1 < centre.length; k += 1) {
        if (hidden(k)) {
          emit();
          run = [k + 1];
        } else run.push(k + 1);
      }
      emit();
    }
    for (const n of nodesOf) {
      gorePaint(n, strokes);
      islands.push(islandSections(n, ground));
      if (e.closed) closures.push(closureFor(n));
    }
  }
  return { surfaces, strokes, islands, skirts, closures };
}

/** Painted nose (solid fill) and chevrons in the paved gore. */
function gorePaint(n: GoreNode, strokes: Stroke[]) {
  const ps = n.parent.style.edgeLine;
  const bs = n.branch.style.edgeLine;
  const B = n.branch.line;
  const innerPoly: BoundaryPt[] = [];
  const reach = Math.min(B.count, Math.ceil(100 / B.step));
  for (let k = 0; k < reach; k += 1) {
    const j = n.attach === "start" ? k : B.count - 1 - k;
    const f = frameAt(B, j);
    const p = lateral(f, n.inner * n.branch.style.half);
    innerPoly.push({ x: p[0], z: p[2], y: f.y, s: f.s });
  }
  const half = n.parent.style.half;
  const at = (u: number) => {
    const f = nodeSection(n, u);
    const c = crossBoundary(f, n.side, innerPoly);
    const inner = c && c.lat > half ? c.lat : half;
    const yIn = c && c.lat > half ? c.y : f.y;
    // Gore-facing edges of the parent's edge line and of the slip road's inner line.
    const l1 = half - ps.inset + ps.width / 2;
    const l2 = inner + bs.inset - bs.width / 2;
    const y = (l: number) => f.y + (yIn - f.y) * Math.max(0, Math.min(1, (l - half) / Math.max(0.01, inner - half)));
    return { B1: lateral(f, n.side * l1, y(l1)), B2: lateral(f, n.side * Math.max(l1, l2), y(l2)), sep: l2 - l1 };
  };
  // Fill from the tip until the lines are ~0.9 m apart.
  const L: V3[] = [];
  const R: V3[] = [];
  for (let u = n.uTip; u < n.uNose; u += 0.5) {
    const g = at(u);
    L.push(g.B1);
    R.push(g.B2);
    if (g.sep > 0.9) break;
  }
  for (let k = 0; k + 1 < L.length; k += 1) {
    // A two-point stroke per slice would be wasteful; emit as a filled strip via centre + width.
    const c0: V3 = [(L[k][0] + R[k][0]) / 2, (L[k][1] + R[k][1]) / 2, (L[k][2] + R[k][2]) / 2];
    const c1: V3 = [(L[k + 1][0] + R[k + 1][0]) / 2, (L[k + 1][1] + R[k + 1][1]) / 2, (L[k + 1][2] + R[k + 1][2]) / 2];
    const w0 = Math.hypot(R[k][0] - L[k][0], R[k][2] - L[k][2]) + 0.04;
    const w1 = Math.hypot(R[k + 1][0] - L[k + 1][0], R[k + 1][2] - L[k + 1][2]) + 0.04;
    strokes.push({ pts: [c0, c1], widths: [w0, w1], paint: "white" });
  }
  // Chevrons: apex towards the tip.
  let u = n.uTip + 0.5;
  while (u < n.uNose && at(u).sep < 1.1) u += 0.25;
  for (u += 0.6; u < n.uNose - 0.4; u += 2.4) {
    const g = at(u);
    const len = 0.5 * g.sep + 0.4;
    if (u + len > n.uNose + 0.6) break;
    const h = at(u + len);
    const apex: V3 = [(g.B1[0] + g.B2[0]) / 2, (g.B1[1] + g.B2[1]) / 2, (g.B1[2] + g.B2[2]) / 2];
    strokes.push({ pts: [apex, h.B1], widths: [0.32, 0.32], paint: "white" });
    strokes.push({ pts: [apex, h.B2], widths: [0.32, 0.32], paint: "white" });
  }
}

/** Kerbed grass island from the nose to where it fades into the verges. */
function islandSections(n: GoreNode, ground: (x: number, z: number) => number): IslandSection[] {
  const B = n.branch.line;
  const innerPoly: BoundaryPt[] = [];
  const reach = Math.min(B.count, Math.ceil(100 / B.step));
  for (let k = 0; k < reach; k += 1) {
    const j = n.attach === "start" ? k : B.count - 1 - k;
    const f = frameAt(B, j);
    const p = lateral(f, n.inner * n.branch.style.half);
    innerPoly.push({ x: p[0], z: p[2], y: f.y, s: f.s });
  }
  const half = n.parent.style.half;
  const out: IslandSection[] = [];
  const N = 10;
  for (let u = n.uNose; u <= n.uEnd + 1e-6; u += 0.5) {
    const f = nodeSection(n, u);
    const c = crossBoundary(f, n.side, innerPoly);
    if (!c) continue;
    const g = c.lat - half;
    const tn = Math.max(0, Math.min(1, (u - n.uNose) / NOSE_LEN));
    // Round nose: inset from both edges, a half-circle opening to the full gap.
    const a = (g / 2) * (1 - Math.sqrt(Math.max(0, 1 - (1 - tn) ** 2)));
    const e = smoothstep(n.uEnd - ISLAND_BLEND, n.uEnd, u);
    const kh = KERB_H * (1 - e);
    const at = (l: number, dy: number): V3 => {
      const p = lateral(f, n.side * (half + l));
      return [p[0], f.y + (c.y - f.y) * (l / (g || 1)) + dy, p[2]];
    };
    const lo = a;
    const hi = g - a;
    const mid = (lo + hi) / 2;
    const kw = Math.min(KERB_W, (hi - lo) / 2);
    const grass: V3[] = [];
    for (let k = 0; k <= N; k += 1) {
      const l = lo + kw + ((hi - lo - 2 * kw) * k) / N;
      const dEdge = Math.min(l - lo, hi - l);
      // Kerb level (a little below in the middle); fades to verge slopes at the far end.
      const dip = Math.min(0.04 + 3 * e, (0.3 + 0.05 * e) * Math.max(0, dEdge - kw - 0.25 * (1 - e)));
      const p = at(l, kh - dip);
      p[1] = Math.max(p[1], ground(p[0], p[2]) + 0.04);
      grass.push(p);
    }
    out.push({
      footA: at(lo, -0.03),
      topA: at(lo, kh),
      topA2: at(Math.min(lo + kw, mid), kh),
      grass,
      topB2: at(Math.max(hi - kw, mid), kh),
      topB: at(hi, kh),
      footB: at(hi, -0.03),
      fade: e,
    });
  }
  return out;
}

/** Event closure of a slip road at its gore, placed from the node's rows. */
function closureFor(n: GoreNode): Closure {
  const half = n.parent.style.half;
  const yAt = (f: Frame) => f.y - ROAD_LIFT;
  const cones: V3[] = [];
  // Cone taper along the lane-drop line (on the slip lane side), up to the tip.
  const uStart = n.rows[0].u;
  for (let u = uStart + 4; u <= n.uTip + 0.01; u += 3.5) {
    const f = nodeSection(n, u);
    cones.push(lateral(f, n.side * (half + 0.35), yAt(f)));
  }
  // Mouth: full width, parent edge → outer boundary, just past the tip.
  const rowAt = (u: number) => {
    const f = nodeSection(n, u);
    // Interpolate the node rows' outer station.
    let k = 0;
    while (k + 1 < n.rows.length - 1 && n.rows[k + 1].u < u) k += 1;
    const r0 = n.rows[k];
    const r1 = n.rows[Math.min(n.rows.length - 1, k + 1)];
    const t = r1.u > r0.u ? Math.max(0, Math.min(1, (u - r0.u) / (r1.u - r0.u))) : 0;
    return { f, outer: r0.outer + (r1.outer - r0.outer) * t, inner: r0.inner + (r1.inner - r0.inner) * t, y: r0.yOut + (r1.yOut - r0.yOut) * t - ROAD_LIFT };
  };
  const mouth = rowAt(n.uTip + 1);
  const span = mouth.outer - half - 0.6;
  const nc = Math.max(2, Math.round(span / 1.1));
  for (let k = 0; k <= nc; k += 1) {
    const l = half + 0.3 + (span * k) / nc;
    cones.push(lateral(mouth.f, n.side * l, yAt(mouth.f) + ((mouth.y - yAt(mouth.f)) * (l - half)) / Math.max(0.1, mouth.outer - half)));
  }
  // Barrier boards right behind, across the full lane width.
  const bRow = rowAt(n.uTip + 2.6);
  const facing = { dx: bRow.f.tx * n.away, dz: bRow.f.tz * n.away };
  const boards: Closure["boards"] = [];
  const b0 = half + 0.25;
  const b1 = bRow.outer - 0.25;
  const nb = Math.max(1, Math.ceil((b1 - b0) / 3.2));
  const bw = (b1 - b0) / nb;
  for (let k = 0; k < nb; k += 1) {
    const p = lateral(bRow.f, n.side * (b0 + bw * (k + 0.5)), (yAt(bRow.f) + bRow.y) / 2);
    boards.push({ x: p[0], y: p[1], z: p[2], dx: facing.dx, dz: facing.dz, w: bw - 0.15 });
  }
  // Marshal on the outer verge beside the barriers, facing the open road.
  const m = lateral(bRow.f, n.side * (bRow.outer + 1.4), bRow.y - 0.15);
  const marshal = { x: m[0], y: m[1], z: m[2], dx: bRow.f.tz * n.side, dz: -bRow.f.tx * n.side };
  // Police car on the closed slip road behind the barriers, angled across the lane.
  const B = n.branch.line;
  const sP = n.attach === "start" ? Math.max(n.rows[n.rows.length - 1].sIn, n.rows[n.rows.length - 1].sOut) + 4 : Math.min(n.rows[n.rows.length - 1].sIn, n.rows[n.rows.length - 1].sOut) - 4;
  const fb = frameAt(B, sP / B.step);
  const dir = n.attach === "start" ? 1 : -1;
  const ang = Math.atan2(fb.tx * dir, fb.tz * dir) + 0.5 * n.inner * dir;
  const police = { x: fb.x, y: fb.y - ROAD_LIFT, z: fb.z, dx: Math.sin(ang), dz: Math.cos(ang) };
  // Advance warning where open traffic could turn in: before the taper, on its verge.
  let sign: Placement | null = null;
  if (n.kind === "diverge") {
    const f = nodeSection(n, uStart - 45);
    const p = lateral(f, n.side * (half + n.parent.style.shoulder.width + 1.2), yAt(f) - 0.3);
    sign = { x: p[0], y: p[1], z: p[2], dx: -f.tx * n.away, dz: -f.tz * n.away };
  }
  return { node: n, cones, boards, marshal, police, sign };
}

/**
 * Strokes of a line `pointAt(frame)` along an edge between distances
 * [s0, s1], solid except where `mask` says dashed (dash pattern in m,
 * phase from s = 0) or none.
 */
function addStrokes(
  out: Stroke[],
  L: Centreline,
  s0: number,
  s1: number,
  pointAt: (f: Frame) => V3,
  width: number,
  paint: PaintColour,
  mask: { from: number; to: number; style: "dashed" | "none"; dash?: [number, number] }[]
) {
  const styleAt = (s: number) => {
    for (const m of mask) {
      if (s >= m.from && s < m.to) {
        if (m.style === "none") return false;
        const [on, off] = m.dash ?? [1.5, 1.5];
        const ph = (((s % (on + off)) + (on + off)) % (on + off));
        return ph < on;
      }
    }
    return true;
  };
  // Breakpoints: samples, mask ends, dash ends.
  const brk = new Set<number>();
  const first = Math.ceil(s0 / L.step);
  const last = Math.floor(s1 / L.step);
  brk.add(s0);
  brk.add(s1);
  for (let i = first; i <= last; i += 1) brk.add(i * L.step);
  for (const m of mask) {
    const a = Math.max(s0, m.from);
    const b = Math.min(s1, m.to);
    if (a >= b) continue;
    brk.add(a);
    brk.add(b);
    if (m.style === "dashed") {
      const [on, off] = m.dash ?? [1.5, 1.5];
      const p = on + off;
      for (let k = Math.floor(a / p); k * p <= b; k += 1) {
        for (const e of [k * p, k * p + on]) if (e > a && e < b) brk.add(e);
      }
    }
  }
  const ss = [...brk].sort((a, b) => a - b);
  const runs: V3[][] = [];
  let cur: V3[] | null = null;
  const flush = () => {
    if (cur && cur.length > 1) runs.push(cur);
    cur = null;
  };
  for (let k = 0; k + 1 < ss.length; k += 1) {
    const a = ss[k];
    const b = ss[k + 1];
    if (b - a < 1e-4) continue;
    if (!styleAt((a + b) / 2)) {
      flush();
      continue;
    }
    if (!cur) cur = [pointAt(frameAt(L, a / L.step))];
    cur.push(pointAt(frameAt(L, b / L.step)));
  }
  flush();
  // Closed loop running through s = 0: join the last run onto the first.
  if (L.closed && runs.length > 1 && s0 <= 0 && s1 >= L.length && styleAt(1e-3) && styleAt(L.length - 1e-3)) {
    const lastRun = runs.pop()!;
    runs[0] = [...lastRun.slice(0, -1), ...runs[0]];
  }
  for (const r of runs) out.push({ pts: r, widths: r.map(() => width), paint });
}

/**
 * Lane ↔ paved edge T-junction: intersect the lane boundaries with the road
 * edge, fillet both corners, and triangulate the bell-mouth polygon as rows
 * parallel to the edge (draping from the road surface onto the terrain).
 * The parent's edge line follows the fillets round instead of crossing.
 */
function bellMouth(
  parent: RoadEdge,
  lane: LaneMouth,
  laneHalf: number,
  ground: (x: number, z: number) => number,
  surfaces: RoadSurface[],
  strokes: Stroke[],
  skirts: Skirt[],
  maskOf: (id: string, side: number) => EdgeLineMask
) {
  const L = parent.line;
  const st = parent.style;
  const i0 = nearestSample(L, lane.x, lane.z);
  const fi = projectIndex(L, lane.x, lane.z, i0);
  const f = frameAt(L, fi);
  const side = (lane.x - f.x) * -f.tz + (lane.z - f.z) * f.tx >= 0 ? 1 : -1;
  // Edge frame: M on the edge, t along it, n outwards, u up the lane.
  const n: [number, number] = [-f.tz * side, f.tx * side];
  const t: [number, number] = [f.tx, f.tz];
  const M = lateral(f, side * st.half);
  const u = norm2(lane.ux, lane.uz);
  const un = u[0] * n[0] + u[1] * n[1];
  if (un < 0.35) return;
  const cross = (a: [number, number], b: [number, number]) => a[0] * b[1] - a[1] * b[0];
  // Perpendicular to the lane, pointing along +t.
  let p: [number, number] = [u[1], -u[0]];
  if (p[0] * t[0] + p[1] * t[1] < 0) p = [-p[0], -p[1]];
  type Corner = { P1: [number, number]; P2: [number, number]; C: [number, number]; r: number; a1: number; a2: number; wP2: number; Lb: [number, number] };
  const corners: Corner[] = [];
  for (const s of [-1, 1]) {
    const Lb: [number, number] = [M[0] + p[0] * s * laneHalf, M[2] + p[1] * s * laneHalf];
    // Corner: lane boundary ∩ road edge line.
    const lam = cross([Lb[0] - M[0], Lb[1] - M[2]], u) / cross(t, u);
    const K: [number, number] = [M[0] + t[0] * lam, M[2] + t[1] * lam];
    const r1: [number, number] = [t[0] * s, t[1] * s];
    const cosT = Math.max(-0.99, Math.min(0.99, r1[0] * u[0] + r1[1] * u[1]));
    const th = Math.acos(cosT);
    const lt = FILLET_R / Math.tan(th / 2);
    const bis = norm2(r1[0] + u[0], r1[1] + u[1]);
    const dc = FILLET_R / Math.sin(th / 2);
    const C: [number, number] = [K[0] + bis[0] * dc, K[1] + bis[1] * dc];
    const P1: [number, number] = [K[0] + r1[0] * lt, K[1] + r1[1] * lt];
    const P2: [number, number] = [K[0] + u[0] * lt, K[1] + u[1] * lt];
    const a1 = Math.atan2(P1[1] - C[1], P1[0] - C[0]);
    let a2 = Math.atan2(P2[1] - C[1], P2[0] - C[0]);
    while (a2 - a1 > Math.PI) a2 -= Math.PI * 2;
    while (a2 - a1 < -Math.PI) a2 += Math.PI * 2;
    corners.push({ P1, P2, C, r: FILLET_R, a1, a2, wP2: (P2[0] - M[0]) * n[0] + (P2[1] - M[2]) * n[1], Lb });
  }
  const wOf = (x: number, z: number) => (x - M[0]) * n[0] + (z - M[2]) * n[1];
  /** Boundary point on corner `c` at distance `w` from the edge line. */
  const boundaryAt = (c: Corner, w: number): [number, number] => {
    if (w >= c.wP2) {
      const k = (w - wOf(c.Lb[0], c.Lb[1])) / un;
      return [c.Lb[0] + u[0] * k, c.Lb[1] + u[1] * k];
    }
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 30; it += 1) {
      const m = (lo + hi) / 2;
      const a = c.a1 + (c.a2 - c.a1) * m;
      if (wOf(c.C[0] + Math.cos(a) * c.r, c.C[1] + Math.sin(a) * c.r) < w) lo = m;
      else hi = m;
    }
    const a = c.a1 + (c.a2 - c.a1) * lo;
    return [c.C[0] + Math.cos(a) * c.r, c.C[1] + Math.sin(a) * c.r];
  };
  const wTop = Math.max(corners[0].wP2, corners[1].wP2);
  const depth = Math.max(wTop + 1.5, 6);
  const ws: number[] = [-0.15];
  for (let k = 1; k <= 10; k += 1) ws.push(wTop * (k / 10) ** 1.5);
  for (let w = wTop + 1; w < depth; w += 1) ws.push(w);
  ws.push(depth);
  // Road surface height at a point: parent's flat cross-section at its projection.
  const roadY = (x: number, z: number) => frameAt(L, projectIndex(L, x, z, i0)).y;
  const sh = st.shoulder;
  const heightAt = (x: number, z: number, w: number) => {
    const top = roadY(x, z);
    if (w <= 0) return top;
    const g = ground(x, z) + 0.03;
    let y = top - 0.01 + (g - (top - 0.01)) * smoothstep(0, 5.5, w);
    y = Math.max(y, g);
    if (w < sh.width + 0.2) y = Math.max(y, top + sh.top + ((sh.drop - sh.top) * Math.min(w, sh.width)) / sh.width + 0.025 * Math.min(1, w / 0.3));
    return y;
  };
  const COLS = 8;
  const rows: SurfaceRow[] = [];
  const skirtL: V3[] = [];
  const skirtR: V3[] = [];
  const outL: [number, number][] = [];
  const outR: [number, number][] = [];
  for (const w of ws) {
    const A = boundaryAt(corners[0], Math.max(0, w));
    const Bp = boundaryAt(corners[1], Math.max(0, w));
    const pts: V3[] = [];
    for (let k = 0; k <= COLS; k += 1) {
      let x = A[0] + (Bp[0] - A[0]) * (k / COLS);
      let z = A[1] + (Bp[1] - A[1]) * (k / COLS);
      if (w <= 0) {
        // On the edge itself: snap onto the parent's (curved) edge, tucked under it.
        const fp = frameAt(L, projectIndex(L, x, z, i0));
        const q = lateral(fp, side * (st.half + w));
        x = q[0];
        z = q[2];
      }
      pts.push([x, heightAt(x, z, w), z]);
    }
    rows.push({ pts, tints: pts.slice(1).map(() => "asphalt" as Tint), dark: 0, shoulder: [false, false], join: [false, false], out: [n, n], cut: [] });
    if (w > 1.0) {
      skirtL.push(pts[0]);
      skirtR.push(pts[COLS]);
      outL.push([-p[0], -p[1]]);
      outR.push([p[0], p[1]]);
    }
  }
  // Order rows left → right relative to the row direction (A → B is along +t... make it consistent).
  surfaces.push({ id: `mouth:${lane.on}:${lane.x.toFixed(0)},${lane.z.toFixed(0)}`, closed: false, rows, shoulder: sh });
  skirts.push({ pts: skirtL, out: outL }, { pts: skirtR, out: outR });
  // Edge line: cut between the fillets' tangent points, then round each fillet.
  const sP1 = corners.map((c) => frameAt(L, projectIndex(L, c.P1[0], c.P1[1], i0)).s);
  maskOf(parent.id, side).push({ from: Math.min(...sP1), to: Math.max(...sP1), style: "none" });
  for (const c of corners) {
    const pts: V3[] = [];
    const rr = c.r + st.edgeLine.inset;
    for (let k = 0; k <= 12; k += 1) {
      const a = c.a1 + ((c.a2 - c.a1) * k) / 12;
      const x = c.C[0] + Math.cos(a) * rr;
      const z = c.C[1] + Math.sin(a) * rr;
      const w = wOf(x, z);
      pts.push([x, heightAt(x, z, w) , z]);
    }
    strokes.push({ pts, widths: pts.map(() => st.edgeLine.width), paint: "white" });
  }
}

// ---------------------------------------------------------------------------
// T-junction mouths
// ---------------------------------------------------------------------------

type MouthCorner = { P1: [number, number]; P2: [number, number]; C: [number, number]; r: number; a1: number; a2: number; wP2: number; Lb: [number, number] };

/**
 * Fillet geometry of a mouth on `L`'s edge (side `side`) at (mx, mz) for a
 * road of half width `half` leaving along (ux, uz) — the bell-mouth
 * construction: road edge ∩ branch boundaries, corners rounded with arcs.
 */
function mouthFrame(L: Centreline, i0: number, mx: number, mz: number, side: 1 | -1, ux: number, uz: number, half: number, radius: number) {
  const fi = projectIndex(L, mx, mz, i0);
  const f = frameAt(L, fi);
  const n: [number, number] = [-f.tz * side, f.tx * side];
  const t: [number, number] = [f.tx, f.tz];
  const M: V3 = [mx, f.y, mz];
  const u = norm2(ux, uz);
  const un = u[0] * n[0] + u[1] * n[1];
  if (un < 0.35) return null;
  const cross = (a: [number, number], b: [number, number]) => a[0] * b[1] - a[1] * b[0];
  let p: [number, number] = [u[1], -u[0]];
  if (p[0] * t[0] + p[1] * t[1] < 0) p = [-p[0], -p[1]];
  const corners: MouthCorner[] = [];
  for (const s of [-1, 1]) {
    const Lb: [number, number] = [M[0] + p[0] * s * half, M[2] + p[1] * s * half];
    const lam = cross([Lb[0] - M[0], Lb[1] - M[2]], u) / cross(t, u);
    const K: [number, number] = [M[0] + t[0] * lam, M[2] + t[1] * lam];
    const r1: [number, number] = [t[0] * s, t[1] * s];
    const cosT = Math.max(-0.99, Math.min(0.99, r1[0] * u[0] + r1[1] * u[1]));
    const th = Math.acos(cosT);
    const lt = radius / Math.tan(th / 2);
    const bis = norm2(r1[0] + u[0], r1[1] + u[1]);
    const dc = radius / Math.sin(th / 2);
    const C: [number, number] = [K[0] + bis[0] * dc, K[1] + bis[1] * dc];
    const P1: [number, number] = [K[0] + r1[0] * lt, K[1] + r1[1] * lt];
    const P2: [number, number] = [K[0] + u[0] * lt, K[1] + u[1] * lt];
    const a1 = Math.atan2(P1[1] - C[1], P1[0] - C[0]);
    let a2 = Math.atan2(P2[1] - C[1], P2[0] - C[0]);
    while (a2 - a1 > Math.PI) a2 -= Math.PI * 2;
    while (a2 - a1 < -Math.PI) a2 += Math.PI * 2;
    corners.push({ P1, P2, C, r: radius, a1, a2, wP2: (P2[0] - M[0]) * n[0] + (P2[1] - M[2]) * n[1], Lb });
  }
  const wOf = (x: number, z: number) => (x - M[0]) * n[0] + (z - M[2]) * n[1];
  const boundaryAt = (c: MouthCorner, w: number): [number, number] => {
    if (w >= c.wP2) {
      const k = (w - wOf(c.Lb[0], c.Lb[1])) / un;
      return [c.Lb[0] + u[0] * k, c.Lb[1] + u[1] * k];
    }
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 30; it += 1) {
      const m = (lo + hi) / 2;
      const a = c.a1 + (c.a2 - c.a1) * m;
      if (wOf(c.C[0] + Math.cos(a) * c.r, c.C[1] + Math.sin(a) * c.r) < w) lo = m;
      else hi = m;
    }
    const a = c.a1 + (c.a2 - c.a1) * lo;
    return [c.C[0] + Math.cos(a) * c.r, c.C[1] + Math.sin(a) * c.r];
  };
  const wTop = Math.max(corners[0].wP2, corners[1].wP2);
  return { f, n, t, u, un, M, corners, wTop, wOf, boundaryAt };
}

/** Lateral stations (left → right) and band tints of an edge style. */
function styleStations(st: EdgeStyle): { lats: number[]; tints: Tint[] } {
  const lats = [-st.half];
  const tints: Tint[] = [];
  let at = -st.half;
  for (const [a, b, t] of st.bands) {
    if (a > at + 1e-6) {
      lats.push(a);
      tints.push(st.tint);
    }
    lats.push(b);
    tints.push(t);
    at = b;
  }
  if (st.half > at + 1e-6) {
    lats.push(st.half);
    tints.push(st.tint);
  }
  return { lats, tints };
}

/** The branch's cross-section row at its distance `s` (shared with the mouth's last row). */
function branchRow(B: Centreline, st: EdgeStyle, s: number): V3[] {
  const f = frameAt(B, s / B.step);
  return styleStations(st).lats.map((l) => lateral(f, l));
}

/**
 * A T-junction's mouth: rows parallel to the parent's edge from under its
 * edge line out to the fillets' ends, then the branch's first row — one
 * surface, sharing the branch's boundary points. The parent's edge line
 * opens between the fillets and (paved branches) follows them round into the
 * branch's edge lines, with a give-way line across the branch.
 */
function teeMouth(t: TeeNode, ground: (x: number, z: number) => number, surfaces: RoadSurface[], strokes: Stroke[], skirts: Skirt[], maskOf: (id: string, side: number) => EdgeLineMask) {
  const L = t.parent.line;
  const st = t.parent.style;
  const B = t.branch.line;
  const bst = t.branch.style;
  const i0 = Math.round(t.sParent / L.step);
  const g = mouthFrame(L, i0, t.mx, t.mz, t.side, t.ux, t.uz, bst.half, t.radius);
  if (!g) return;
  const { n, u, un, corners, wTop, wOf, boundaryAt } = g;
  const paved = t.branch.surface !== "gravel";
  // Branch distance along its own axis (from s = 0) of the mouth end row.
  const sRow = t.attach === "start" ? t.sMouth : B.length - t.sMouth;
  const last = branchRow(B, bst, sRow);
  const { lats, tints } = styleStations(bst);
  // Branch right in its own direction of increasing s.
  const dir = t.attach === "start" ? 1 : -1;
  const right: [number, number] = [-u[1] * dir, u[0] * dir];
  const side0 = (corners[0].Lb[0] - g.M[0]) * right[0] + (corners[0].Lb[1] - g.M[2]) * right[1];
  const [cl, cr] = side0 < 0 ? [corners[0], corners[1]] : [corners[1], corners[0]];
  const roadY = (x: number, z: number) => frameAt(L, projectIndex(L, x, z, i0)).y;
  const wEnd = wTop + 1;
  const yEnd = (last[0][1] + last[last.length - 1][1]) / 2;
  const ws: number[] = [-0.15];
  for (let k = 1; k <= 10; k += 1) ws.push(wTop * (k / 10) ** 1.5);
  const rows: SurfaceRow[] = [];
  const skirtL: V3[] = [];
  const skirtR: V3[] = [];
  const outL: [number, number][] = [];
  const outR: [number, number][] = [];
  const pOut: [number, number] = [-right[0], -right[1]];
  for (const w of ws) {
    const A = boundaryAt(cl, Math.max(0, w));
    const Bp = boundaryAt(cr, Math.max(0, w));
    const pts: V3[] = lats.map((l) => {
      const k = (l + bst.half) / (2 * bst.half);
      let x = A[0] + (Bp[0] - A[0]) * k;
      let z = A[1] + (Bp[1] - A[1]) * k;
      if (w <= 0) {
        const fp = frameAt(L, projectIndex(L, x, z, i0));
        const q = lateral(fp, t.side * (st.half + w));
        x = q[0];
        z = q[2];
      }
      const y0 = roadY(x, z);
      return [x, y0 + (yEnd - y0) * smoothstep(0, wEnd, w), z] as V3;
    });
    const tint = w < wTop * 0.45 ? t.parent.style.tint : bst.tint;
    rows.push({ pts, tints: pts.slice(1).map(() => tint), dark: 0, shoulder: [false, false], join: [false, false], out: [pOut, right], cut: [] });
    if (w > 1.0) {
      skirtL.push(pts[0]);
      skirtR.push(pts[pts.length - 1]);
      outL.push(pOut);
      outR.push(right);
    }
  }
  rows.push({ pts: last, tints: tints.slice(), dark: 0, shoulder: [false, false], join: [false, false], out: [pOut, right], cut: [] });
  surfaces.push({ id: `tee:${t.id}`, closed: false, rows, shoulder: bst.shoulder });
  skirts.push({ pts: skirtL, out: outL }, { pts: skirtR, out: outR });

  // Parent edge line: open between the fillets' tangent points.
  const sP1 = corners.map((c) => frameAt(L, projectIndex(L, c.P1[0], c.P1[1], i0)).s);
  maskOf(t.parent.id, t.side).push({ from: Math.min(...sP1), to: Math.max(...sP1), style: "none" });
  if (!paved || st.edgeLine.width <= 0) return;
  // Fillet edge lines into the branch's own edge lines.
  const hAt = (x: number, z: number) => {
    const w = wOf(x, z);
    const y0 = roadY(x, z);
    return y0 + (yEnd - y0) * smoothstep(0, wEnd, w);
  };
  for (const c of [cl, cr]) {
    const pts: V3[] = [];
    const rr = c.r + st.edgeLine.inset;
    for (let k = 0; k <= 12; k += 1) {
      const a = c.a1 + ((c.a2 - c.a1) * k) / 12;
      const x = c.C[0] + Math.cos(a) * rr;
      const z = c.C[1] + Math.sin(a) * rr;
      pts.push([x, hAt(x, z), z]);
    }
    // On to the branch's edge line at its first row.
    const fr = frameAt(B, sRow / B.step);
    const sgn = c === cl ? -1 : 1;
    pts.push(lateral(fr, sgn * (bst.half - bst.edgeLine.inset)));
    strokes.push({ pts, widths: pts.map((_, k) => (k < pts.length - 1 ? st.edgeLine.width : bst.edgeLine.width)), paint: "white" });
  }
  // Give-way line across the branch, just off the parent's edge.
  const wG = 1.3;
  const A = boundaryAt(cl, wG);
  const Bp = boundaryAt(cr, wG);
  const span = Math.hypot(Bp[0] - A[0], Bp[1] - A[1]);
  const dash = 0.6;
  for (let d = 0.4; d + dash < span - 0.4; d += dash * 2) {
    const p0: [number, number] = [A[0] + ((Bp[0] - A[0]) * d) / span, A[1] + ((Bp[1] - A[1]) * d) / span];
    const p1: [number, number] = [A[0] + ((Bp[0] - A[0]) * (d + dash)) / span, A[1] + ((Bp[1] - A[1]) * (d + dash)) / span];
    strokes.push({ pts: [[p0[0], hAt(p0[0], p0[1]), p0[1]], [p1[0], hAt(p1[0], p1[1]), p1[1]]], widths: [0.3, 0.3], paint: "white" });
  }
  void ground;
  void un;
  void n;
}
