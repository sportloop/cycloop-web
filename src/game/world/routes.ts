import { wrap } from "../core/math";
import { Route, SURFACE_CODES, type RoutePath } from "../core/route";
import type { SegmentDefinition } from "../core/segments";
import { LOOP_ROAD, type RoadNetwork } from "./roadNetwork";
import { FARM_GRAVEL, HARBOUR_FRONT, JUNCTIONS, NORTH_ROAD } from "./routeRoads";
import { MAINLAND_JUNCTIONS as MJ, MAINLAND_ROADS as MR } from "./mainlandRoads";
import { cadenceRoutes } from "./routes/cadence";
import { ashcrownRoutes } from "./routes/ashcrown";
import { featureRoutes } from "./routes/features";
import { spokesRoutes } from "./routes/spokes";
import { hollowpineRoutes } from "./routes/hollowpine";
import { tourRoutes } from "./routes/tour";

/**
 * Routes are data over the road graph (world/roadNetwork.ts): an ordered,
 * closed walk through edges, each ridden in a direction. A route's centreline
 * (the `Route` sampler riders, cameras and HUDs use) is assembled from those
 * edges, so several routes can share roads — including the same road ridden
 * the other way — and positions map between them through the shared edges.
 *
 * Every route has its own distance axis (0 = its start line) and its own
 * timed segments, picked for the terrain in *its* direction of travel.
 */

/** One stretch of road: part (or all) of an edge, ridden one way. */
export type RouteLeg = {
  /** Road graph edge id. */
  edge: string;
  /** +1 = along the edge's sample order, −1 = against it. */
  dir: 1 | -1;
  /** Edge distance (m) the leg starts at; default: the edge's start (dir +1) or end (dir −1). */
  from?: number;
  /** Edge distance (m) the leg ends at; default: the other end (or once round, for a closed edge). */
  to?: number;
};

export type RouteDefinition = {
  id: string;
  name: string;
  description: string;
  /** Closed loop through the road graph, in riding order (or built from the graph: junctions named by place). */
  path: RouteLeg[] | ((roads: RoadNetwork) => RouteLeg[]);
  /** The same roads the other way round (the U-turn target). */
  oppositeId?: string;
  /** This is the "other way round" of a course (UI: direction toggle, `&dir=reverse`). */
  reverse?: boolean;
  /** Timed segments in this route's distance axis (a function when derived from its built profile). */
  segments: SegmentDefinition[] | ((route: Route, legs: BuiltLeg[]) => SegmentDefinition[]);
  /**
   * Flat sprints of the opposite route (`of`: its segment id) reused here,
   * ridden the other way over the same stretch of road (they finish at the
   * other end, hence their own id / name). Only flat sprints work both ways;
   * climbs stay with their direction.
   */
  mirrorSprints?: MirrorSprint[];
  /**
   * Also reuse every other route's segments this route rides the same way
   * over the same road (after every route's own segments exist; overlaps:
   * climbs first, then sprints, `SEGMENT_GAP` apart). The Tour of Cycloopia
   * rides every road once, so it collects the island's and mainland's
   * classic climbs and sprints.
   */
  borrowSegments?: boolean;
};

export type MirrorSprint = { of: string; id: string; name: string };

/** A sprint is "flat" (fair both ways) at or under this average grade. */
export const FLAT_SPRINT_GRADE = 0.012;
/** Minimum road between two segments of a route (m). */
export const SEGMENT_GAP = 150;

/** Sample step (m) of assembled routes. */
const ROUTE_STEP = 2;

/** Highest point, and the lowest point within 3 km before it — a lap's main climb. */
export function findClimb(route: Route): { start: number; end: number } {
  let summit = 0;
  for (let i = 0; i < route.count; i += 1) {
    if (route.elevations[i] > route.elevations[summit]) summit = i;
  }
  const window = Math.round(3000 / route.step);
  let low = summit;
  for (let k = 1; k < window; k += 1) {
    const i = (summit - k + route.count) % route.count;
    if (route.elevations[i] < route.elevations[low]) low = i;
  }
  return { start: low * route.step, end: summit * route.step };
}

export const ISLAND_LOOP_ID = "island-loop";
export const ISLAND_LOOP_REVERSE_ID = "island-loop-reverse";
export const HARBOUR_LOOP_ID = "harbour-loop";
export const HARBOUR_LOOP_REVERSE_ID = "harbour-loop-reverse";
export const GRAVEL_ID = "farm-gravel";
export const GRAVEL_REVERSE_ID = "farm-gravel-reverse";
export const ISLAND_TOUR_ID = "island-tour";
export const ISLAND_TOUR_REVERSE_ID = "island-tour-reverse";
export const CAUSEWAY_CASTLE_ID = "causeway-castle";
export const CAUSEWAY_CASTLE_REVERSE_ID = "causeway-castle-reverse";
export const GRAND_LOOP_ID = "grand-cycloop";
export const GRAND_LOOP_REVERSE_ID = "grand-cycloop-reverse";
export const SALTWIND_TT_ID = "saltwind-tt";
export const SALTWIND_TT_REVERSE_ID = "saltwind-tt-reverse";

/**
 * Causeway to Castle: out of the harbour, up the island's east coast and
 * along the cliffs, over the lagoon bridge to the mainland, up the river
 * valley to the market town and the cobbled castle climb (a lap of the
 * courtyard), back down the valley, west along the lagoon road, the long
 * causeway home and down through the hill farms to the harbour.
 */
function causewayCastle(roads: RoadNetwork): RouteLeg[] {
  return [
    { edge: LOOP_ROAD, dir: 1, from: 0, to: JUNCTIONS.northEast },
    ...along(roads, NORTH_ROAD, "end", MJ.bridgeC),
    ...along(roads, MR.lagoon, "start", "end"),
    ...along(roads, MR.valley, "end", MJ.town),
    ...along(roads, MR.castleClimb, "start", "end"),
    round(roads, MR.courtyard, MJ.courtyard, MJ.courtyard, 1),
    ...along(roads, MR.castleClimb, "end", "start"),
    ...along(roads, MR.valley, MJ.town, "end"),
    ...along(roads, MR.coast, MJ.D, "start"),
    ...along(roads, MR.west, MJ.B, "end"),
    ...along(roads, NORTH_ROAD, MJ.causewayC, "start"),
    { edge: LOOP_ROAD, dir: 1, from: JUNCTIONS.northValley, to: LOOP_L },
  ];
}

/** The mainland ring: west along the lagoon road, up Saltwind Strand, along the volcano's foot to Port Cadence and back by the south coast. */
function grandLoop(roads: RoadNetwork): RouteLeg[] {
  return [
    ...along(roads, MR.coast, MJ.D, "start"),
    ...along(roads, MR.west, MJ.B, "start"),
    round(roads, MR.crit, MJ.critNorth, MJ.critSouth, 1),
    ...along(roads, MR.coast, "end", MJ.D),
  ];
}

/** Saltwind TT: south down the dead-straight strand, a short link and back north on the dune road. */
function saltwindTT(roads: RoadNetwork): RouteLeg[] {
  const mid: [number, number] = [MJ.A[0], (MJ.A[1] + MJ.B[1]) / 2 - 1500];
  return [
    ...along(roads, MR.west, mid, MJ.B),
    ...along(roads, MR.coast, "start", MJ.duneSouth),
    ...along(roads, MR.dune, "end", "start"),
    ...along(roads, MR.west, MJ.A, mid),
  ];
}

/** Mainland segments from the built profile: the biggest climb, then sprints away from it. */
function plannedSegments(prefix: string, names: { climb: string; sprints: string[] }) {
  return (route: Route): SegmentDefinition[] => {
    const out: SegmentDefinition[] = [];
    const climb = pickClimb(route);
    const taken: [number, number][] = [];
    if (climb) {
      out.push({ id: `${prefix}-kom`, name: names.climb, kind: "climb", ...climb });
      taken.push([climb.start, climb.end]);
    }
    names.sprints.forEach((name, k) => {
      const sp = pickSprint(route, taken);
      if (!sp) return;
      out.push({ id: `${prefix}-sprint-${k + 1}`, name, kind: "sprint", ...sp });
      taken.push([sp.start, sp.end]);
    });
    return out.sort((a, b) => a.start - b.start);
  };
}


/**
 * Route distance where the route rides `edge` at edge distance `s` — the
 * `pass`-th time it does (0 = first), in riding order. Segments of routes
 * built from several roads are defined on the roads (so they stay on the
 * same stretch of tarmac if a junction moves) and mapped through this.
 */
export function routeDistanceOn(legs: BuiltLeg[], edge: string, s: number, pass = 0): number {
  let k = pass;
  for (const leg of legs) {
    if (leg.edge !== edge) continue;
    const u = leg.closed ? wrap(leg.dir * (s - leg.edgeFrom), leg.edgeLength) : leg.dir * (s - leg.edgeFrom);
    if (u < 0 || u > leg.span) continue;
    if (k > 0) {
      k -= 1;
      continue;
    }
    return leg.routeFrom + (u / (leg.span || 1)) * (leg.routeTo - leg.routeFrom);
  }
  throw new Error(`Route doesn't ride ${edge} at ${s} (pass ${pass})`);
}

/** A segment over an edge span [s0 → s1] in riding order (s1 < s0 when ridden against the edge). */
function segmentOn(legs: BuiltLeg[], seg: Omit<SegmentDefinition, "start" | "end">, edge: string, s0: number, s1: number, pass = 0): SegmentDefinition {
  return { ...seg, start: routeDistanceOn(legs, edge, s0, pass), end: routeDistanceOn(legs, edge, s1, pass) };
}

/** The causeway sprint starts past Gull Rock, the islet half way across (m along the causeway). */
const CAUSEWAY_SPRINT_FROM = 2050;

/** Loop legs from the start/finish line out to a junction and back from another (forward), or mirrored (reverse). */
const LOOP_L = 6448;
function viaRoad(edge: string, out: number, back: number, reverse: boolean): RouteLeg[] {
  const fwd: RouteLeg[] = [
    { edge: LOOP_ROAD, dir: 1, from: 0, to: out },
    { edge, dir: 1 },
    { edge: LOOP_ROAD, dir: 1, from: back, to: LOOP_L },
  ];
  return reverse ? fwd.reverse().map((l) => ({ edge: l.edge, dir: -l.dir as 1 | -1, from: l.to, to: l.from })) : fwd;
}

// ---------------------------------------------------------------------------
// Graph walking helpers (mainland routes name their junctions by place)
// ---------------------------------------------------------------------------

type Place = readonly [number, number] | "start" | "end";

/** Edge ids of a chain (or the edge itself) with each one's offset along the chain. */
function chainParts(roads: RoadNetwork, id: string) {
  let at = 0;
  return (roads.chains.get(id) ?? [id]).map((eid) => {
    const e = roads.edge(eid);
    if (!e) throw new Error(`No road "${eid}"`);
    const L = e.line.closed ? e.line.count * e.line.step : (e.line.count - 1) * e.line.step;
    const part = { id: eid, from: at, length: L, closed: e.line.closed };
    at += L;
    return part;
  });
}

/** Chain distance of a place on chain / edge `id`. */
function chainPos(roads: RoadNetwork, id: string, p: Place) {
  const parts = chainParts(roads, id);
  if (p === "start") return 0;
  if (p === "end") return parts[parts.length - 1].from + parts[parts.length - 1].length;
  const at = roads.locate(id, p[0], p[1]);
  return parts.find((q) => q.id === at.edge)!.from + at.s;
}

/** Legs riding chain (or edge) `id` from place `a` to place `b` (direction follows). */
export function along(roads: RoadNetwork, id: string, a: Place, b: Place): RouteLeg[] {
  const parts = chainParts(roads, id);
  const ca = chainPos(roads, id, a);
  const cb = chainPos(roads, id, b);
  const dir: 1 | -1 = cb >= ca ? 1 : -1;
  const lo = Math.min(ca, cb);
  const hi = Math.max(ca, cb);
  const legs: RouteLeg[] = [];
  for (const q of parts) {
    const s0 = Math.max(lo, q.from) - q.from;
    const s1 = Math.min(hi, q.from + q.length) - q.from;
    if (s1 - s0 < 0.5) continue;
    legs.push(dir > 0 ? { edge: q.id, dir, from: s0, to: s1 } : { edge: q.id, dir, from: s1, to: s0 });
  }
  return dir > 0 ? legs : legs.reverse();
}

/** Round a closed edge from place `a` to place `b` (a full lap when they're the same) in direction `dir`. */
export function round(roads: RoadNetwork, id: string, a: readonly [number, number], b: readonly [number, number], dir: 1 | -1): RouteLeg {
  const sa = roads.locate(id, a[0], a[1]).s;
  const sb = roads.locate(id, b[0], b[1]).s;
  return { edge: id, dir, from: sa, to: sb };
}

/** The same legs ridden the other way round. */
export const mirrorLegs = (legs: RouteLeg[]): RouteLeg[] =>
  [...legs].reverse().map((l) => ({ edge: l.edge, dir: -l.dir as 1 | -1, from: l.to, to: l.from }));

/**
 * Segments picked from a built route's profile: the biggest sustained climb
 * (no 100 m descending inside, ≥ 3.5% average, `minLen`–`maxLen` m) and the
 * flattest, straightest 400 m stretches for sprints (kept apart from the climb
 * and from each other). For routes whose terrain is generated.
 */
export function pickClimb(route: Route, minLen = 500, maxLen = 3200, exclude: [number, number][] = []) {
  const step = route.step;
  const n = route.count;
  const e = route.elevations;
  // falls[k]: samples (prefix count) where the road doesn't gain over the next 100 m.
  const w100 = Math.round(100 / step);
  const falls = new Int32Array(n + 1);
  for (let k = 0; k < n; k += 1) falls[k + 1] = falls[k] + (k + w100 < n && e[k + w100] <= e[k] ? 1 : 0);
  let best: { start: number; end: number; score: number } | null = null;
  for (let i = 0; i < n; i += 5) {
    for (let len = minLen; len <= maxLen; len += 50) {
      const j = i + Math.round(len / step);
      if (j >= n - 5) break;
      const gain = e[j] - e[i];
      const avg = gain / len;
      if (avg < 0.04 || gain < 45) continue;
      const a = i * step;
      const b = j * step;
      if (exclude.some(([x, y]) => a < y && b > x)) continue;
      if (falls[Math.max(i, j - w100) + 1] - falls[i] > 0) continue;
      const score = gain * Math.sqrt(avg);
      if (!best || score > best.score) best = { start: a, end: b, score };
    }
  }
  return best ? { start: best.start, end: best.end } : null;
}

export function pickSprint(route: Route, exclude: [number, number][] = [], len = 400, within?: [number, number]) {
  const step = route.step;
  const n = route.count;
  const w = Math.round(len / step);
  // Prefix sums of heading change and |grade|.
  const turn = new Float64Array(n + 1);
  const rough = new Float64Array(n + 1);
  for (let k = 0; k < n; k += 1) {
    const p = k > 0 ? k - 1 : n - 1;
    turn[k + 1] = turn[k] + Math.abs(route.txs[k] * route.tzs[p] - route.tzs[k] * route.txs[p]);
    rough[k + 1] = rough[k] + Math.abs(route.grades[k]);
  }
  let best: { start: number; score: number } | null = null;
  for (let i = 0; i + w < n - 2; i += 10) {
    const a = i * step;
    const b = a + len;
    if (within && (a < within[0] || b > within[1])) continue;
    if (exclude.some(([x, y]) => a < y + 300 && b > x - 300)) continue;
    const avg = (route.elevations[i + w] - route.elevations[i]) / len;
    if (Math.abs(avg) > 0.03) continue;
    const score = (turn[i + w] - turn[i + 1]) * 4 + ((rough[i + w] - rough[i]) / 5) * 0.4 + Math.abs(avg) * 20;
    if (!best || score < best.score) best = { start: a, score };
  }
  return best ? { start: best.start, end: best.start + len } : null;
}

/**
 * The registry. The first route is the default (scenery placement, lobby
 * default, anything that "just needs the main loop").
 */
export const ROUTE_DEFINITIONS: RouteDefinition[] = [
  {
    id: ISLAND_LOOP_ID,
    name: "Island Loop",
    description: "Harbour start, the long spiral climb to the summit, a fast descent and the west coast back to a sprint into the harbour.",
    path: [{ edge: LOOP_ROAD, dir: 1 }],
    oppositeId: ISLAND_LOOP_REVERSE_ID,
    segments: (route) => [
      { id: "kom", name: "Summit KOM", kind: "climb", ...findClimb(route) },
      { id: "sprint", name: "Harbour Sprint", kind: "sprint", start: route.length - 450, end: route.length - 50 },
    ],
  },
  {
    id: ISLAND_LOOP_REVERSE_ID,
    name: "Island Loop Reverse",
    description: "The loop the other way: over the west coast hills, up the steep south-west wall to the summit, down the spiral and along the coast into the village.",
    path: [{ edge: LOOP_ROAD, dir: -1 }],
    oppositeId: ISLAND_LOOP_ID,
    reverse: true,
    /**
     * Picked from the reversed profile (6448 m lap):
     * - West Wall KOM: from just past the carriageway junction, where the
     *   valley floor (14 m) kicks up, to the summit (121 m): 1038 m at 10.0%,
     *   a 300 m wall at 14% in the middle (forward descent ridden uphill).
     * - Quayside Sprint: fast run-in off the coast road dropping into the
     *   harbour village, flattening and dragging up ~2.5% to a line 50 m
     *   short of the start/finish gantry: 400 m, −2.2% average.
     */
    segments: [
      { id: "west-wall-kom", name: "West Wall KOM", kind: "climb", start: 1590, end: 2628 },
      { id: "quayside-sprint", name: "Quayside Sprint", kind: "sprint", start: 5998, end: 6398 },
    ],
  },
  {
    id: HARBOUR_LOOP_ID,
    name: "Harbour Loop",
    description: "Flat and fast: out along the coast road, down to the shore, round the quays and the harbour mole, then the shoreline west and back into the village.",
    path: viaRoad(HARBOUR_FRONT, JUNCTIONS.harbourEast, JUNCTIONS.harbourWest, false),
    oppositeId: HARBOUR_LOOP_REVERSE_ID,
    /**
     * Picked from the forward profile (flat: 61 m of climbing in 3.1 km):
     * - Harbour Front Sprint: dead flat along the quays between the two
     *   bays (2–6 m above the water), 400 m.
     * - Harbour Sprint: the loop's own finish — the coast road dropping into
     *   the village to a line 50 m short of the gantry.
     */
    segments: (_route, legs) => [
      segmentOn(legs, { id: "harbour-front-sprint", name: "Harbour Front Sprint", kind: "sprint" }, HARBOUR_FRONT, 600, 1000),
      segmentOn(legs, { id: "sprint", name: "Harbour Sprint", kind: "sprint" }, LOOP_ROAD, 5998, 6398),
    ],
  },
  {
    id: HARBOUR_LOOP_REVERSE_ID,
    name: "Harbour Loop Reverse",
    description: "The harbour circuit the other way: out of the village's west end down to the shore, along the quays and back on the coast road.",
    path: viaRoad(HARBOUR_FRONT, JUNCTIONS.harbourEast, JUNCTIONS.harbourWest, true),
    oppositeId: HARBOUR_LOOP_ID,
    reverse: true,
    /**
     * - Harbour Wall Sprint: the forward loop's dead-flat Harbour Front
     *   Sprint ridden the other way (it used to have its own Beach Road
     *   Sprint on the stretch just after it, 50 m away — the flat quays are
     *   now one sprint, raced both ways).
     * - Quayside Sprint: the reverse loop's finish off the coast road into
     *   the village (−2% average).
     */
    segments: (_route, legs) => [segmentOn(legs, { id: "quayside-sprint", name: "Quayside Sprint", kind: "sprint" }, LOOP_ROAD, 450, 50)],
    mirrorSprints: [{ of: "harbour-front-sprint", id: "harbour-wall-sprint", name: "Harbour Wall Sprint" }],
  },
  {
    id: GRAVEL_ID,
    name: "Farm Gravel",
    description: "Off the tarmac onto the estate lanes: gravel past the orchards and farmsteads, a punchy climb to the mountain's foot and rolling farm tracks back down into the village.",
    path: viaRoad(FARM_GRAVEL, JUNCTIONS.gravelEast, JUNCTIONS.gravelWest, false),
    oppositeId: GRAVEL_REVERSE_ID,
    /**
     * Picked from the forward profile:
     * - Foothill Lane Sprint: the dead-straight, flat estate lane along the
     *   mountain's southern foot (35–36 m), 240 m of gravel.
     * - Mountain Foot climb: the punchy gravel ramp straight after it, off
     *   the lane up the shoulder: 480 m at ~14% (36 → 103 m).
     */
    segments: (_route, legs) => [
      segmentOn(legs, { id: "foothill-lane-sprint", name: "Foothill Lane Sprint", kind: "sprint" }, FARM_GRAVEL, 360, 600),
      segmentOn(legs, { id: "mountain-foot", name: "Mountain Foot", kind: "climb" }, FARM_GRAVEL, 640, 1120),
    ],
  },
  {
    id: GRAVEL_REVERSE_ID,
    name: "Farm Gravel Reverse",
    description: "The gravel loop the other way: straight up a steep farm track out of the village, over the hill farms and down the mountain's foot to the orchards.",
    path: viaRoad(FARM_GRAVEL, JUNCTIONS.gravelEast, JUNCTIONS.gravelWest, true),
    oppositeId: GRAVEL_ID,
    reverse: true,
    /**
     * Picked from the reversed profile:
     * - Village Wall: up the village street (the loop) and straight on up
     *   the farm track behind the village, ~8% for 690 m (12 → 67 m) — the
     *   forward descent.
     * - Pasture Climb: up across the open pasture to the mountain's foot,
     *   810 m at ~9% (29 → 103 m) — the forward route's fast descent.
     */
    segments: (_route, legs) => [
      {
        id: "village-wall",
        name: "Village Wall",
        kind: "climb",
        start: routeDistanceOn(legs, LOOP_ROAD, 6330),
        end: routeDistanceOn(legs, FARM_GRAVEL, 2900),
      },
      segmentOn(legs, { id: "pasture-climb", name: "Pasture Climb", kind: "climb" }, FARM_GRAVEL, 1930, 1120),
    ],
    /** The flat estate lane at the mountain's foot, towards the orchards (the forward Foothill Lane Sprint backwards). */
    mirrorSprints: [{ of: "foothill-lane-sprint", id: "orchard-lane-sprint", name: "Orchard Lane Sprint" }],
  },
  {
    id: ISLAND_TOUR_ID,
    name: "Island Tour",
    description: "The big one: the summit climb, the north road along the cliffs and round the headland, down the east coast and over the summit a second time.",
    path: viaRoad(NORTH_ROAD, JUNCTIONS.northValley, JUNCTIONS.northEast, false),
    oppositeId: ISLAND_TOUR_REVERSE_ID,
    /**
     * Picked from the forward profile (the summit is ridden twice; the KOM
     * is the full first ascent):
     * - Summit KOM: the loop's own climb, 2.9 km to the summit.
     * - Cliff Road Sprint: the north coast road, gently downhill along the
     *   cliffs, 400 m.
     * - Harbour Sprint: the loop's finish into the village.
     */
    segments: (_route, legs) => [
      segmentOn(legs, { id: "kom", name: "Summit KOM", kind: "climb" }, LOOP_ROAD, 874, 3820),
      segmentOn(legs, { id: "cliff-road-sprint", name: "Cliff Road Sprint", kind: "sprint" }, NORTH_ROAD, 1810, 2210),
      segmentOn(legs, { id: "sprint", name: "Harbour Sprint", kind: "sprint" }, LOOP_ROAD, 5998, 6398),
    ],
  },
  {
    id: ISLAND_TOUR_REVERSE_ID,
    name: "Island Tour Reverse",
    description: "The tour the other way: the west coast and the west wall, the east coast north and the cliff road, then the summit from the north side.",
    path: viaRoad(NORTH_ROAD, JUNCTIONS.northValley, JUNCTIONS.northEast, true),
    oppositeId: ISLAND_TOUR_ID,
    reverse: true,
    /**
     * Picked from the reversed profile:
     * - West Wall KOM: the reverse loop's climb (first pass), 1 km at 10%.
     * - East Coast Sprint: the coast road heading north, slightly downhill,
     *   400 m.
     * - Cliff Climb: up from the north coast along the old estate lane,
     *   565 m at ~7.6% (8 → 51 m).
     */
    segments: (_route, legs) => [
      segmentOn(legs, { id: "west-wall-kom", name: "West Wall KOM", kind: "climb" }, LOOP_ROAD, 4858, 3820),
      segmentOn(legs, { id: "east-coast-sprint", name: "East Coast Sprint", kind: "sprint" }, NORTH_ROAD, 2748, 2348),
      segmentOn(legs, { id: "cliff-climb", name: "Cliff Climb", kind: "climb" }, NORTH_ROAD, 1262, 697),
    ],
  },
  {
    id: CAUSEWAY_CASTLE_ID,
    name: "Causeway to Castle",
    description:
      "Over the lagoon bridge to the mainland, up the river valley to the market town and the cobbled castle climb, then home along the lagoon road and the long causeway.",
    path: causewayCastle,
    oppositeId: CAUSEWAY_CASTLE_REVERSE_ID,
    /**
     * - Castle Cobbles: the climb through the walls to the courtyard (~860 m, ~9%, max 13%).
     * - Causeway Sprint: flat out over the water on the causeway's last
     *   stretch, past Gull Rock to the island, 400 m.
     * - Valley Sprint: the flattest straight on the river-valley road, 400 m.
     * - Lagoon West Sprint: the reverse's Lagoon Road Sprint, westbound.
     */
    segments: (route, legs) => {
      const L = legs.find((l) => l.edge === MR.castleClimb)!;
      const cob = segmentOn(legs, { id: "castle-cobbles", name: "Castle Cobbles", kind: "climb" }, MR.castleClimb, 16, L.edgeLength - 14);
      const cw = legs.find((l) => l.edge === MR.causeway)!;
      const sprint = pickSprint(route, [[cob.start, cob.end]], 400, [cw.routeFrom + CAUSEWAY_SPRINT_FROM, cw.routeTo - 300]);
      const out: SegmentDefinition[] = [cob];
      if (sprint) out.push({ id: "causeway-sprint", name: "Causeway Sprint", kind: "sprint", ...sprint });
      const vl = legs.filter((l) => l.edge === MR.valley);
      const v = vl[vl.length - 1];
      const vs = pickSprint(route, out.map((s) => [s.start, s.end] as [number, number]), 400, [v.routeFrom + 100, v.routeTo - 200]);
      if (vs) out.push({ id: "valley-sprint", name: "Valley Sprint", kind: "sprint", ...vs });
      return out.sort((a, b) => a.start - b.start);
    },
    mirrorSprints: [{ of: "lagoon-road-sprint", id: "lagoon-west-sprint", name: "Lagoon West Sprint" }],
  },
  {
    id: CAUSEWAY_CASTLE_REVERSE_ID,
    name: "Causeway to Castle Reverse",
    description:
      "The causeway first: down through the hill farms, out over the water to the mainland, along the lagoon road and up the valley to the castle cobbles, home over the lagoon bridge.",
    path: (roads) => mirrorLegs(causewayCastle(roads)),
    oppositeId: CAUSEWAY_CASTLE_ID,
    reverse: true,
    /**
     * - Castle Cobbles: ridden up both ways (the courtyard lap turns you round).
     * - Lagoon Road Sprint: eastward along the lagoon road, 400 m.
     * - Causeway Outbound Sprint / Upstream Sprint: the forward route's flat
     *   Causeway and Valley sprints, ridden the other way.
     */
    segments: (route, legs) => {
      const L = legs.filter((l) => l.edge === MR.castleClimb)[0];
      const cob = segmentOn(legs, { id: "castle-cobbles", name: "Castle Cobbles", kind: "climb" }, MR.castleClimb, 16, L.edgeLength - 14);
      const out: SegmentDefinition[] = [cob];
      const lr = legs.find((l) => l.edge === MR.lagoonRoad)!;
      const s1 = pickSprint(route, [[cob.start, cob.end]], 400, [lr.routeFrom + 200, lr.routeTo - 100]);
      if (s1) out.push({ id: "lagoon-road-sprint", name: "Lagoon Road Sprint", kind: "sprint", ...s1 });
      return out.sort((a, b) => a.start - b.start);
    },
    mirrorSprints: [
      { of: "causeway-sprint", id: "causeway-out-sprint", name: "Causeway Outbound Sprint" },
      { of: "valley-sprint", id: "upstream-sprint", name: "Upstream Sprint" },
    ],
  },
  {
    id: GRAND_LOOP_ID,
    name: "Grand Cycloop Loop",
    description:
      "The mainland ring: the lagoon road west, Saltwind Strand's 6 km straight, along the foot of Mount Ashcrown to Port Cadence, round the crit circuit and home by the south coast.",
    path: grandLoop,
    oppositeId: GRAND_LOOP_REVERSE_ID,
    segments: plannedSegments("grand", { climb: "Ashcrown Foothills", sprints: ["Strand Sprint", "Coast Sprint"] }),
  },
  {
    id: GRAND_LOOP_REVERSE_ID,
    name: "Grand Cycloop Loop Reverse",
    description:
      "The ring the other way: the south coast to Port Cadence, the foothill road under the volcano, down Saltwind Strand and back along the lagoon.",
    path: (roads) => mirrorLegs(grandLoop(roads)),
    oppositeId: GRAND_LOOP_ID,
    reverse: true,
    segments: plannedSegments("grand-rev", { climb: "Cadence Climb", sprints: ["Foothill Sprint", "Strand Sprint"] }),
  },
  {
    id: SALTWIND_TT_ID,
    name: "Saltwind TT",
    description: "Flat and fast: 6 km dead straight down Saltwind Strand with the sea on your right, back north through the dunes.",
    path: saltwindTT,
    oppositeId: SALTWIND_TT_REVERSE_ID,
    segments: (route, legs) => {
      const st = legs.find((l) => l.edge === MR.strand)!;
      const sp = pickSprint(route, [], 400, [st.routeTo - 900, st.routeTo - 200]);
      const d = legs.find((l) => l.edge === MR.dune)!;
      const sp2 = pickSprint(route, sp ? [[sp.start, sp.end]] : [], 400, [d.routeFrom + 300, d.routeTo - 300]);
      return [
        ...(sp ? [{ id: "strand-sprint", name: "Strand Sprint", kind: "sprint" as const, ...sp }] : []),
        ...(sp2 ? [{ id: "dune-sprint", name: "Dune Road Sprint", kind: "sprint" as const, ...sp2 }] : []),
      ];
    },
    mirrorSprints: [
      { of: "dune-sprint", id: "sandpiper-sprint", name: "Sandpiper Sprint" },
      { of: "strand-sprint", id: "breakers-sprint", name: "Breakers Sprint" },
    ],
  },
  {
    id: SALTWIND_TT_REVERSE_ID,
    name: "Saltwind TT Reverse",
    description: "South through the dunes, then 6 km dead straight up Saltwind Strand with the sea on your left.",
    path: (roads) => mirrorLegs(saltwindTT(roads)),
    oppositeId: SALTWIND_TT_ID,
    reverse: true,
    segments: (route, legs) => {
      const st = legs.find((l) => l.edge === MR.strand)!;
      const sp = pickSprint(route, [], 400, [st.routeTo - 1200, st.routeTo - 500]);
      const d = legs.find((l) => l.edge === MR.dune)!;
      const sp2 = pickSprint(route, sp ? [[sp.start, sp.end]] : [], 400, [d.routeFrom + 500, d.routeTo - 900]);
      return [
        ...(sp2 ? [{ id: "dune-sprint", name: "Dune Road Sprint", kind: "sprint" as const, ...sp2 }] : []),
        ...(sp ? [{ id: "strand-sprint", name: "Strand Sprint", kind: "sprint" as const, ...sp }] : []),
      ];
    },
    mirrorSprints: [
      { of: "strand-sprint", id: "tideline-sprint", name: "Tideline Sprint" },
      { of: "dune-sprint", id: "marram-sprint", name: "Marram Sprint" },
    ],
  },
  // Port Cadence: crit, Harbour Hill, Stadium Finish (world/routes/cadence.ts).
  ...cadenceRoutes(),
  // Mount Ashcrown: Ashcrown Ascent / Loop and their reverses (world/routes/ashcrown.ts).
  ...ashcrownRoutes(),
  // Gorge & Dam, Clifftop Classic, Saltwind & Saltings and their reverses (world/routes/features.ts).
  ...featureRoutes(),
  // The Spokes: Spokes Island Hop and its reverse (world/routes/spokes.ts).
  ...spokesRoutes(),
  // Hollowpine: Hollowpine Lakes, Logging Trail, Bridge to Bridge and reverses (world/routes/hollowpine.ts).
  ...hollowpineRoutes(),
  // Tour of Cycloopia: every road once (world/routes/tour.ts, world/grandTour.ts).
  ...tourRoutes(),
];

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

type EdgeLine = RoadNetwork["edges"][number]["line"];

/** A leg resolved against the graph: edge span and where it sits on the route. */
export type BuiltLeg = {
  edge: string;
  dir: 1 | -1;
  closed: boolean;
  edgeLength: number;
  /** Edge distance the leg starts at, and how far it runs along the edge (m, ≥ 0). */
  edgeFrom: number;
  span: number;
  /** Route distance range [routeFrom, routeTo). */
  routeFrom: number;
  routeTo: number;
};

function resolveLeg(leg: RouteLeg, line: EdgeLine) {
  const L = line.closed ? line.count * line.step : (line.count - 1) * line.step;
  const from = leg.from ?? (leg.dir > 0 || line.closed ? 0 : L);
  let span: number;
  if (leg.to === undefined) span = line.closed ? L : leg.dir > 0 ? L - from : from;
  else span = line.closed ? wrap(leg.dir * (leg.to - from), L) || L : Math.abs(leg.to - from);
  return { L, from, span };
}

/** Elevation-aware point on an edge at edge distance `s`. */
function edgePoint(line: EdgeLine, L: number, s: number, out: [number, number, number]) {
  const f = (line.closed ? wrap(s, L) : Math.max(0, Math.min(L, s))) / line.step;
  const i = Math.min(Math.floor(f), line.closed ? line.count - 1 : line.count - 2);
  const n = line.closed ? (i + 1) % line.count : i + 1;
  const t = f - i;
  out[0] = line.xs[i] + (line.xs[n] - line.xs[i]) * t;
  out[1] = line.zs[i] + (line.zs[n] - line.zs[i]) * t;
  out[2] = line.ys[i] + (line.ys[n] - line.ys[i]) * t;
  return out;
}

/**
 * Assemble a route's centreline from its legs. A route that is exactly one
 * closed edge (either way round) reuses the edge's samples verbatim — so the
 * forward loop is bit-identical to its road, and the reverse loop's sample j
 * is the road's sample (N − j) mod N. Anything else is walked edge by edge
 * and arc-length resampled.
 */
function assemble(def: RouteDefinition & { path: RouteLeg[] }, roads: RoadNetwork): { path: RoutePath; legs: BuiltLeg[] } {
  const lines = def.path.map((leg) => {
    const e = roads.edge(leg.edge);
    if (!e) throw new Error(`Route ${def.id}: unknown road edge "${leg.edge}"`);
    return e.line;
  });

  if (def.path.length === 1 && lines[0].closed) {
    const leg = def.path[0];
    const line = lines[0];
    const { L, from, span } = resolveLeg(leg, line);
    if (span === L && from % line.step === 0) {
      const N = line.count;
      const k0 = from / line.step;
      const xs = new Float32Array(N);
      const zs = new Float32Array(N);
      const elevations = new Float32Array(N);
      for (let j = 0; j < N; j += 1) {
        const i = wrap(k0 + leg.dir * j, N);
        xs[j] = line.xs[i];
        zs[j] = line.zs[i];
        elevations[j] = line.ys[i];
      }
      const legs: BuiltLeg[] = [
        { edge: leg.edge, dir: leg.dir, closed: true, edgeLength: L, edgeFrom: from, span: L, routeFrom: 0, routeTo: L },
      ];
      return { path: { step: line.step, xs, zs, elevations }, legs };
    }
  }

  // General walk: dense polyline through every leg, corners at junctions
  // rounded off (the turn across the junction mouth), then resampled.
  type Pt = { x: number; z: number; y: number };
  const p: [number, number, number] = [0, 0, 0];
  const resolved = def.path.map((leg, li) => ({ leg, line: lines[li], ...resolveLeg(leg, lines[li]) }));
  const legPts: Pt[][] = resolved.map(({ leg, line, L, from, span }) => {
    const n = Math.max(1, Math.ceil(span / (line.step / 2)));
    const pts: Pt[] = [];
    for (let k = 0; k <= n; k += 1) {
      edgePoint(line, L, from + (leg.dir * (span * k)) / n, p);
      pts.push({ x: p[0], z: p[1], y: p[2] });
    }
    return pts;
  });
  const arcAt = (pts: Pt[], fromEnd: boolean, r: number) => {
    // Point `r` m along the polyline from its start (or end), its index and the tangent there.
    let left = r;
    const n = pts.length;
    for (let k = 0; k + 1 < n; k += 1) {
      const a = fromEnd ? pts[n - 1 - k] : pts[k];
      const b = fromEnd ? pts[n - 2 - k] : pts[k + 1];
      const l = Math.hypot(b.x - a.x, b.z - a.z);
      if (left <= l || k + 2 === n) {
        const t = l > 0 ? Math.min(1, left / l) : 0;
        const q = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t };
        const tl = l || 1;
        return { q, k: fromEnd ? n - 1 - k : k + 1, tx: ((b.x - a.x) / tl) * (fromEnd ? -1 : 1), tz: ((b.z - a.z) / tl) * (fromEnd ? -1 : 1) };
      }
      left -= l;
    }
    return { q: pts[fromEnd ? 0 : n - 1], k: fromEnd ? 0 : n - 1, tx: 1, tz: 0 };
  };
  const polyLen = (pts: Pt[]) => {
    let l = 0;
    for (let k = 1; k < pts.length; k += 1) l += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
    return l;
  };
  /** Fillet points replacing the corner between leg k's end and leg k+1's start (null = straight on). */
  const fillets: (Pt[] | null)[] = [];
  const trims: { head: number; tail: number }[] = legPts.map(() => ({ head: 0, tail: 0 }));
  for (let k = 0; k + 1 < legPts.length; k += 1) {
    const A = legPts[k];
    const B = legPts[k + 1];
    const ta = arcAt(A, true, 1);
    const tb = arcAt(B, false, 1);
    const turn = Math.abs(Math.atan2(ta.tx * tb.tz - ta.tz * tb.tx, ta.tx * tb.tx + ta.tz * tb.tz));
    if (turn < 0.12) {
      fillets.push(null);
      continue;
    }
    // Cut-back: ~10 m for a right-angle turn (keeps the line inside the mouth).
    const r = Math.min(4 + 8 * Math.sin(turn / 2), polyLen(A) * 0.4, polyLen(B) * 0.4);
    const ea = arcAt(A, true, r);
    const sb = arcAt(B, false, r);
    trims[k].tail = A.length - ea.k;
    trims[k + 1].head = sb.k;
    const c = r * 0.55;
    const P0 = ea.q;
    const P1 = { x: P0.x + ea.tx * c, z: P0.z + ea.tz * c };
    const P3 = sb.q;
    const P2 = { x: P3.x - sb.tx * c, z: P3.z - sb.tz * c };
    const m = Math.max(4, Math.ceil(r));
    const pts: Pt[] = [];
    for (let i = 0; i <= m; i += 1) {
      const t = i / m;
      const u = 1 - t;
      pts.push({
        x: u * u * u * P0.x + 3 * u * u * t * P1.x + 3 * u * t * t * P2.x + t * t * t * P3.x,
        z: u * u * u * P0.z + 3 * u * u * t * P1.z + 3 * u * t * t * P2.z + t * t * t * P3.z,
        y: P0.y + (P3.y - P0.y) * t,
      });
    }
    fillets.push(pts);
  }
  const px: number[] = [];
  const pz: number[] = [];
  const py: number[] = [];
  const cum: number[] = [];
  const push = (q: Pt) => {
    if (px.length) {
      const d = Math.hypot(q.x - px[px.length - 1], q.z - pz[pz.length - 1]);
      if (d < 1e-6) return;
      cum.push(cum[cum.length - 1] + d);
    } else cum.push(0);
    px.push(q.x);
    pz.push(q.z);
    py.push(q.y);
  };
  /** Route (raw) distance where each leg starts: the middle of the fillet before it. */
  const legStart: number[] = [0];
  legPts.forEach((pts, k) => {
    const lo = trims[k].head;
    const hi = pts.length - 1 - trims[k].tail;
    for (let i = lo; i <= hi; i += 1) push(pts[i]);
    const f = fillets[k];
    if (k + 1 < legPts.length) {
      if (f) {
        const base = cum[cum.length - 1];
        f.forEach((q) => push(q));
        legStart.push((base + cum[cum.length - 1]) / 2);
      } else legStart.push(cum[cum.length - 1]);
    }
  });
  // Close the loop back to the first point.
  const close = Math.hypot(px[0] - px[px.length - 1], pz[0] - pz[pz.length - 1]);
  const raw = cum[cum.length - 1] + close;
  px.push(px[0]);
  pz.push(pz[0]);
  py.push(py[0]);
  cum.push(raw);
  legStart.push(raw);
  const N = Math.max(3, Math.round(raw / ROUTE_STEP));
  const scale = raw / (N * ROUTE_STEP);
  const xs = new Float32Array(N);
  const zs = new Float32Array(N);
  const elevations = new Float32Array(N);
  let j = 0;
  for (let i = 0; i < N; i += 1) {
    const d = i * ROUTE_STEP * scale;
    while (j < cum.length - 2 && cum[j + 1] < d) j += 1;
    const f = (d - cum[j]) / (cum[j + 1] - cum[j] || 1);
    xs[i] = px[j] + (px[j + 1] - px[j]) * f;
    zs[i] = pz[j] + (pz[j + 1] - pz[j]) * f;
    elevations[i] = py[j] + (py[j + 1] - py[j]) * f;
  }
  const legs: BuiltLeg[] = resolved.map((e, k) => ({
    edge: e.leg.edge,
    dir: e.leg.dir,
    closed: e.line.closed,
    edgeLength: e.L,
    edgeFrom: e.from,
    span: e.span,
    routeFrom: legStart[k] / scale,
    routeTo: legStart[k + 1] / scale,
  }));
  return { path: { step: ROUTE_STEP, xs, zs, elevations }, legs };
}

/** Where a route position sits on the road graph. */
export type EdgePosition = { edge: string; s: number; dir: 1 | -1 };

/**
 * Resolve a requested route + direction (URL params, saved settings): unknown
 * ids fall back to the default route; `dir` picks that course's forward or
 * reverse route when it has one.
 */
export function resolveRouteId(
  routes: { routeById(id: string): Route; hasRoute(id: string): boolean },
  id: string | null | undefined,
  dir?: string | null
): string {
  let route = routes.routeById(id && routes.hasRoute(id) ? id : "");
  const want = dir === "reverse" ? true : dir === "forward" ? false : null;
  if (want !== null && route.reverse !== want && route.oppositeId && routes.hasRoute(route.oppositeId)) {
    route = routes.routeById(route.oppositeId);
  }
  return route.id;
}

export type RouteRegistry = {
  routes: Route[];
  routeById(id: string): Route;
  hasRoute(id: string): boolean;
  /** Route position (any lap) → edge + edge distance + the way the route rides it there. */
  toEdge(routeId: string, pos: number): EdgePosition | null;
  /**
   * Position on `ontoId` at the same spot of road (either direction), or null
   * if it doesn't ride there. Where `ontoId` rides that road more than once,
   * the pass nearest `near` (a position on `ontoId`) wins; the same route
   * maps onto itself.
   */
  project(routeId: string, pos: number, ontoId: string, near?: number): number | null;
  /** Does `routeId` ride edge `edge` at edge distance `s` (either way)? */
  rides(routeId: string, edge: string, s: number): boolean;
  /** The route's legs as built (route distance ranges per edge span). */
  legs(routeId: string): BuiltLeg[];
  /** U-turn: the opposite-direction route and the position on it at the same spot. */
  uTurn(routeId: string, pos: number): { routeId: string; pos: number } | null;
};

/** Is `b` exactly `a` ridden the other way round (same legs, reversed)? */
function isMirror(a: { path: RouteLeg[] }, b: { path: RouteLeg[] }) {
  const n = a.path.length;
  if (b.path.length !== n) return false;
  return a.path.every((l, k) => {
    const m = b.path[n - 1 - k];
    return m.edge === l.edge && m.dir === -l.dir && m.from === l.to && m.to === l.from;
  });
}

/** Route position of an edge position (the pass nearest `near`), or null if `legs` don't ride there. */
function onLegs(legs: BuiltLeg[], length: number, edge: string, s: number, near: number): number | null {
  let best: number | null = null;
  let gap = Infinity;
  for (const leg of legs) {
    if (leg.edge !== edge) continue;
    const raw = leg.dir * (s - leg.edgeFrom);
    const u = leg.closed ? wrap(raw, leg.edgeLength) : raw;
    if (u < -1e-6 || u > leg.span + 1e-6) continue;
    const p = wrap(leg.routeFrom + (u / (leg.span || 1)) * (leg.routeTo - leg.routeFrom), length);
    const g = Math.abs(wrap(p - near + length / 2, length) - length / 2);
    if (g < gap) {
      gap = g;
      best = p;
    }
  }
  return best;
}

/** Route positions where `legs` ride `edge` at `s` in direction `dir`. */
function onLegsDir(legs: BuiltLeg[], length: number, edge: string, s: number, dir: 1 | -1): number[] {
  const out: number[] = [];
  for (const leg of legs) {
    if (leg.edge !== edge || leg.dir !== dir) continue;
    const raw = leg.dir * (s - leg.edgeFrom);
    const u = leg.closed ? wrap(raw, leg.edgeLength) : raw;
    if (u < -1e-6 || u > leg.span + 1e-6) continue;
    out.push(wrap(leg.routeFrom + (u / (leg.span || 1)) * (leg.routeTo - leg.routeFrom), length));
  }
  return out;
}

/**
 * `src` (a segment of `other`) on `route`: the same stretch of road ridden
 * the same way (start, middle and end on the same edges, same direction, about
 * the same length). Null if `route` doesn't ride it so.
 */
function borrowSegment(route: Route, legs: BuiltLeg[], other: Route, otherLegs: BuiltLeg[], src: SegmentDefinition): SegmentDefinition | null {
  const len = src.end - src.start;
  if (!(len > 0)) return null;
  const a = edgeAtRoute(otherLegs, other.length, src.start);
  const m = edgeAtRoute(otherLegs, other.length, (src.start + src.end) / 2);
  const b = edgeAtRoute(otherLegs, other.length, src.end);
  if (!a || !m || !b) return null;
  for (const start of onLegsDir(legs, route.length, a.edge, a.s, a.dir)) {
    for (const end of onLegsDir(legs, route.length, b.edge, b.s, b.dir)) {
      if (end <= start || Math.abs(end - start - len) > 0.1 * len) continue;
      const mid = edgeAtRoute(legs, route.length, (start + end) / 2);
      if (!mid || mid.edge !== m.edge || mid.dir !== m.dir || Math.abs(mid.s - m.s) > 0.1 * len + 20) continue;
      return { id: src.id, name: src.name, kind: src.kind, start, end };
    }
  }
  return null;
}

/** Edge position of a route position. */
function edgeAtRoute(legs: BuiltLeg[], length: number, pos: number) {
  const p = wrap(pos, length);
  for (const leg of legs) {
    if (p < leg.routeFrom || p >= leg.routeTo) continue;
    const u = ((p - leg.routeFrom) / (leg.routeTo - leg.routeFrom || 1)) * leg.span;
    const raw = leg.edgeFrom + leg.dir * u;
    return { edge: leg.edge, s: leg.closed ? wrap(raw, leg.edgeLength) : raw, dir: leg.dir };
  }
  return null;
}

/**
 * `src` (a flat sprint of `opp`) ridden the other way on `route`: the same
 * stretch of road, start and end swapped. Null if `route` doesn't ride the
 * whole stretch against `opp`'s direction, or it isn't flat.
 */
function mirrorSegment(route: Route, legs: BuiltLeg[], opp: Route, oppLegs: BuiltLeg[], src: SegmentDefinition, m: MirrorSprint): SegmentDefinition | null {
  const avg = (opp.elevationAt(src.end) - opp.elevationAt(src.start)) / (src.end - src.start);
  if (Math.abs(avg) > FLAT_SPRINT_GRADE) return null;
  const a = edgeAtRoute(oppLegs, opp.length, src.end);
  const b = edgeAtRoute(oppLegs, opp.length, src.start);
  if (!a || !b) return null;
  // Same-length loops ridden backwards: the stretch is near L − d (picks the right pass on roads ridden twice).
  const guess = (d: number) => (Math.abs(route.length - opp.length) < 1 ? route.length - d : d);
  const start = onLegs(legs, route.length, a.edge, a.s, guess(src.end));
  const end = onLegs(legs, route.length, b.edge, b.s, guess(src.start));
  if (start === null || end === null || end <= start) return null;
  // Against the source's direction, over the same length of road.
  const here = edgeAtRoute(legs, route.length, (start + end) / 2);
  const there = edgeAtRoute(oppLegs, opp.length, (src.start + src.end) / 2);
  if (!here || !there || here.edge !== there.edge || here.dir !== -there.dir) return null;
  if (Math.abs(end - start - (src.end - src.start)) > 0.1 * (src.end - src.start)) return null;
  return { id: m.id, name: m.name, kind: "sprint", start, end };
}

export function buildRoutes(roads: RoadNetwork, input: RouteDefinition[] = ROUTE_DEFINITIONS): RouteRegistry {
  const defs = input.map((d) => ({ ...d, path: typeof d.path === "function" ? d.path(roads) : d.path }));
  const routes: Route[] = [];
  const byId = new Map<string, Route>();
  const legsById = new Map<string, BuiltLeg[]>();
  const defById = new Map(defs.map((d) => [d.id, d]));
  for (const def of defs) {
    if (byId.has(def.id)) throw new Error(`Duplicate route id ${def.id}`);
    const { path, legs } = assemble(def, roads);
    const route = new Route({ id: def.id, name: def.name, path });
    route.description = def.description;
    route.oppositeId = def.oppositeId ?? null;
    route.reverse = !!def.reverse;
    // Riding surface per sample, from the leg's edge.
    const surfaces = new Uint8Array(route.count);
    for (const leg of legs) {
      const code = SURFACE_CODES[roads.edge(leg.edge)?.surface ?? "asphalt"];
      if (!code) continue;
      const i0 = Math.max(0, Math.round(leg.routeFrom / route.step));
      const i1 = Math.min(route.count, Math.round(leg.routeTo / route.step));
      surfaces.fill(code, i0, i1);
    }
    // Stretches of an edge on another surface (the crit's pavé).
    for (const leg of legs) {
      const runs = roads.edge(leg.edge)?.surfaceRuns;
      if (!runs) continue;
      const i0 = Math.max(0, Math.round(leg.routeFrom / route.step));
      const i1 = Math.min(route.count, Math.round(leg.routeTo / route.step));
      for (let i = i0; i < i1; i += 1) {
        const raw = leg.edgeFrom + leg.dir * ((i * route.step - leg.routeFrom) / (leg.routeTo - leg.routeFrom || 1)) * leg.span;
        const s = leg.closed ? wrap(raw, leg.edgeLength) : raw;
        const run = runs.find((r) => s >= r.from && s <= r.to);
        if (run) surfaces[i] = SURFACE_CODES[run.surface];
      }
    }
    route.surfaces = surfaces;
    if (legs.some((l) => (roads.edge(l.edge)?.style.half ?? 4) !== 4)) {
      const halves = new Float32Array(route.count).fill(4);
      for (const leg of legs) {
        const half = roads.edge(leg.edge)?.style.half ?? 4;
        const i0 = Math.max(0, Math.round(leg.routeFrom / route.step));
        const i1 = Math.min(route.count, Math.round(leg.routeTo / route.step));
        halves.fill(half, i0, i1);
      }
      route.halfWidths = halves;
    }
    // Banking (the velodrome): the edge's cross slope, mirrored when ridden against it.
    if (legs.some((l) => roads.edge(l.edge)?.bank)) {
      const banks = new Float32Array(route.count);
      for (const leg of legs) {
        const e = roads.edge(leg.edge);
        if (!e?.bank) continue;
        const i0 = Math.max(0, Math.round(leg.routeFrom / route.step));
        const i1 = Math.min(route.count, Math.round(leg.routeTo / route.step));
        const L = e.line;
        const len = L.closed ? L.count * L.step : (L.count - 1) * L.step;
        for (let i = i0; i < i1; i += 1) {
          const u = ((i * route.step - leg.routeFrom) / (leg.routeTo - leg.routeFrom || 1)) * leg.span;
          let s = leg.edgeFrom + leg.dir * u;
          s = L.closed ? wrap(s, len) : Math.max(0, Math.min(len, s));
          const k = Math.min(L.count - 1, Math.round(s / L.step));
          banks[i] = e.bank[k] * leg.dir;
        }
      }
      route.banks = banks;
    }
    // Banked track (the velodrome): grade along the track from its level, not
    // from the riders' line rising and falling with the banking.
    for (const leg of legs) {
      const e = roads.edge(leg.edge);
      if (!e?.level) continue;
      const L = e.line;
      const len = L.closed ? L.count * L.step : (L.count - 1) * L.step;
      const lv = (s: number) => {
        const f = (L.closed ? wrap(s, len) : Math.max(0, Math.min(len, s))) / L.step;
        const k = Math.min(L.count - 1, Math.floor(f));
        const k1 = L.closed ? (k + 1) % L.count : Math.min(L.count - 1, k + 1);
        return e.level![k] + (e.level![k1] - e.level![k]) * (f - k);
      };
      const i0 = Math.max(0, Math.round(leg.routeFrom / route.step));
      const i1 = Math.min(route.count, Math.round(leg.routeTo / route.step));
      for (let i = i0; i < i1; i += 1) {
        const s = leg.edgeFrom + leg.dir * ((i * route.step - leg.routeFrom) / (leg.routeTo - leg.routeFrom || 1)) * leg.span;
        const a = lv(s - leg.dir * route.step);
        const b = lv(s + leg.dir * route.step);
        if (Number.isFinite(a) && Number.isFinite(b)) route.grades[i] = (b - a) / (2 * route.step);
      }
    }
    route.segments = typeof def.segments === "function" ? def.segments(route, legs) : def.segments.map((s) => ({ ...s }));
    routes.push(route);
    byId.set(def.id, route);
    legsById.set(def.id, legs);
  }
  // Flat sprints reused the other way round (after every route's own segments exist).
  const own = new Map(routes.map((r) => [r.id, r.segments]));
  for (const def of defs) {
    if (!def.mirrorSprints?.length || !def.oppositeId) continue;
    const route = byId.get(def.id)!;
    const opp = byId.get(def.oppositeId);
    const mirrorable = def.oppositeId ? own.get(def.oppositeId) : undefined;
    if (!opp || !mirrorable) continue;
    const added: SegmentDefinition[] = [];
    for (const m of def.mirrorSprints) {
      const src = mirrorable.find((s) => s.id === m.of);
      if (!src || src.kind !== "sprint") continue;
      const seg = mirrorSegment(route, legsById.get(def.id)!, opp, legsById.get(opp.id)!, src, m);
      if (!seg) continue;
      const clash = [...route.segments, ...added].some((t) => seg.start < t.end + SEGMENT_GAP && seg.end > t.start - SEGMENT_GAP);
      if (!clash) added.push(seg);
    }
    if (added.length) route.segments = [...route.segments, ...added].sort((a, b) => a.start - b.start);
  }
  // Other routes' segments over the same road the same way (the Tour of Cycloopia).
  const borrowed = new Map<string, SegmentDefinition[]>();
  for (const def of defs) {
    if (!def.borrowSegments) continue;
    const route = byId.get(def.id)!;
    const legs = legsById.get(def.id)!;
    const ids = new Set(route.segments.map((t) => t.id));
    const found: SegmentDefinition[] = [];
    for (const other of routes) {
      if (other.id === def.id || defById.get(other.id)?.borrowSegments) continue;
      for (const src of other.segments) {
        if (ids.has(src.id)) continue;
        const seg = borrowSegment(route, legs, other, legsById.get(other.id)!, src);
        if (!seg) continue;
        ids.add(src.id);
        found.push(seg);
      }
    }
    borrowed.set(def.id, found);
  }
  for (const def of defs) {
    const found = borrowed.get(def.id);
    if (!found || def.reverse) continue;
    // A borrowing pair (the route and its exact mirror) is picked together, so
    // flat sprints come in twins and no climb is the other one's descent segment.
    const A = byId.get(def.id)!;
    const oppDef = def.oppositeId ? defById.get(def.oppositeId) : undefined;
    const pair = oppDef && borrowed.has(oppDef.id) && isMirror(def, oppDef) ? byId.get(oppDef.id)! : null;
    const L = A.length;
    const flip = (t: SegmentDefinition) => ({ start: L - t.end, end: L - t.start });
    const avg = (r: Route, t: { start: number; end: number }) => (r.elevationAt(t.end) - r.elevationAt(t.start)) / (t.end - t.start);
    const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) => Math.min(a.end, b.end) - Math.max(a.start, b.start);
    const kept = new Map<Route, SegmentDefinition[]>([[A, [...A.segments]]]);
    const pool: { r: Route; seg: SegmentDefinition }[] = found.map((seg) => ({ r: A, seg }));
    if (pair) {
      kept.set(pair, [...pair.segments]);
      for (const seg of borrowed.get(pair.id)!) pool.push({ r: pair, seg });
    }
    const other = (r: Route) => (r === A ? pair : A);
    const fits = (r: Route, t: SegmentDefinition) => !kept.get(r)!.some((u) => t.start < u.end + SEGMENT_GAP && t.end > u.start - SEGMENT_GAP);
    // A segment going down where the other way is a kept climb.
    const undercuts = (r: Route, t: SegmentDefinition) => {
      const o = other(r);
      return !!o && avg(r, t) <= -0.01 && kept.get(o)!.some((c) => c.kind === "climb" && overlap(flip(c), t) > 0.3 * (c.end - c.start));
    };
    const byLength = (a: { seg: SegmentDefinition }, b: { seg: SegmentDefinition }) => b.seg.end - b.seg.start - (a.seg.end - a.seg.start);
    for (const { r, seg } of pool.filter((c) => c.seg.kind === "climb").sort(byLength)) {
      if (fits(r, seg)) kept.get(r)!.push(seg);
    }
    for (const { r, seg } of pool.filter((c) => c.seg.kind === "sprint").sort(byLength)) {
      if (kept.get(r)!.includes(seg) || !fits(r, seg) || undercuts(r, seg)) continue;
      const o = other(r);
      if (o && Math.abs(avg(r, seg)) <= FLAT_SPRINT_GRADE) {
        // Flat: only with its twin the other way round (already kept, or added now).
        const len = seg.end - seg.start;
        const twinOf = (t: SegmentDefinition) => t.kind === "sprint" && overlap(t, flip(seg)) > 0.9 * len && Math.abs(avg(o, t)) <= FLAT_SPRINT_GRADE && (t.id === seg.id || t.name !== seg.name);
        if (kept.get(o)!.some(twinOf)) {
          kept.get(r)!.push(seg);
          continue;
        }
        const twin = pool.find((c) => c.r === o && twinOf(c.seg) && fits(o, c.seg) && !undercuts(o, c.seg));
        if (!twin) continue;
        kept.get(r)!.push(seg);
        kept.get(o)!.push(twin.seg);
      } else kept.get(r)!.push(seg);
    }
    for (const [r, segs] of kept) r.segments = segs.sort((a, b) => a.start - b.start);
  }
  const fallback = routes[0];
  /** U-turns between exact mirrors map d ↔ L − d (exact, even on roads ridden twice). */
  const mirrored = new Set(
    defs.filter((d) => d.oppositeId && defById.has(d.oppositeId) && isMirror(d, defById.get(d.oppositeId)!)).map((d) => d.id)
  );

  const toEdge = (routeId: string, pos: number): EdgePosition | null => {
    const route = byId.get(routeId);
    const legs = legsById.get(routeId);
    if (!route || !legs) return null;
    const p = wrap(pos, route.length);
    for (const leg of legs) {
      if (p < leg.routeFrom || p >= leg.routeTo) continue;
      const u = ((p - leg.routeFrom) / (leg.routeTo - leg.routeFrom || 1)) * leg.span;
      const raw = leg.edgeFrom + leg.dir * u;
      return { edge: leg.edge, s: leg.closed ? wrap(raw, leg.edgeLength) : raw, dir: leg.dir };
    }
    return null;
  };

  const fromEdge = (ontoId: string, at: EdgePosition, near?: number): number | null => {
    const legs = legsById.get(ontoId);
    if (!legs) return null;
    const L = byId.get(ontoId)!.length;
    let best: number | null = null;
    let bestGap = Infinity;
    for (const leg of legs) {
      if (leg.edge !== at.edge) continue;
      const rawU = leg.dir * (at.s - leg.edgeFrom);
      const u = leg.closed ? wrap(rawU, leg.edgeLength) : rawU;
      if (u < -1e-6 || u > leg.span + 1e-6) continue;
      const p = wrap(leg.routeFrom + (u / (leg.span || 1)) * (leg.routeTo - leg.routeFrom), L);
      if (near === undefined) return p;
      const gap = Math.abs(wrap(p - near + L / 2, L) - L / 2);
      if (gap < bestGap) {
        bestGap = gap;
        best = p;
      }
    }
    return best;
  };

  const project = (routeId: string, pos: number, ontoId: string, near?: number) => {
    const at = toEdge(routeId, pos);
    if (!at) return null;
    return fromEdge(ontoId, at, near ?? (routeId === ontoId ? wrap(pos, byId.get(routeId)!.length) : undefined));
  };

  return {
    routes,
    routeById: (id) => byId.get(id) ?? fallback,
    hasRoute: (id) => byId.has(id),
    toEdge,
    project,
    rides(routeId, edge, s) {
      for (const leg of legsById.get(routeId) ?? []) {
        if (leg.edge !== edge) continue;
        const rawU = leg.dir * (s - leg.edgeFrom);
        const u = leg.closed ? wrap(rawU, leg.edgeLength) : rawU;
        if (u >= -1e-6 && u <= leg.span + 1e-6) return true;
      }
      return false;
    },
    legs: (routeId) => legsById.get(routeId) ?? [],
    uTurn(routeId, pos) {
      const route = byId.get(routeId);
      const opp = route?.oppositeId;
      if (!route || !opp || !byId.has(opp)) return null;
      if (mirrored.has(routeId)) return { routeId: opp, pos: wrap(route.length - wrap(pos, route.length), route.length) };
      const p = project(routeId, pos, opp);
      return p === null ? null : { routeId: opp, pos: p };
    },
  };
}
