import { createNoise2D, fbm } from "../core/noise";
import { smoothstep } from "../core/math";
import { buildLoopPath, Route, type LoopSpline } from "../core/route";
import type { SegmentDefinition } from "../core/segments";
import { mainlandAffects, mainlandHeight } from "./mainland";
import { buildRoadNetwork, LOOP_ROAD, type RoadNetwork } from "./roadNetwork";
import { buildRouteRoads, loopLookup, ROUTE_ROAD_SPECS, type RouteRoad } from "./routeRoads";
import { mainlandRoadSpecs } from "./mainlandRoads";
import { buildRoutes, ISLAND_LOOP_ID, type RouteRegistry } from "./routes";
import { buildTrafficNetwork, PATH_STEP, registerTrafficNetwork, settleTrack, type TrafficNetwork } from "./traffic";

/**
 * "Cycloop Island" — a compact, hand-shaped island world.
 *
 * Everything here is deterministic (seeded) so that every client — and,
 * later, a multiplayer server — derives the exact same terrain and road.
 */

export const WORLD_SEED = 7331;
export const WORLD_SIZE = 3200; // metres, square, centred on origin
export const SEA_LEVEL = 0;
export const ROAD_WIDTH = 8;

const noise = createNoise2D(WORLD_SEED);
const coastNoise = createNoise2D(WORLD_SEED + 1);
const ridgeNoise = createNoise2D(WORLD_SEED + 2);

const gauss = (x: number, z: number, cx: number, cz: number, sigma: number) =>
  Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (2 * sigma * sigma));

export const MOUNTAIN = { x: 380, z: -480, height: 150, sigma: 420 };

/**
 * Natural terrain height before road corridors are carved in, for the whole
 * archipelago: Cycloop Island composed with the mainland (world/mainland.ts).
 * The island's own shape is untouched wherever it is higher (all its land);
 * the mainland only reaches into the island's square as shallow banks.
 */
export function naturalHeight(x: number, z: number): number {
  const h = islandNaturalHeight(x, z);
  // Island land is never overlapped by the mainland (a strait in between; its banks are below sea level).
  if (h > 0) return h;
  return mainlandAffects(x, z) ? Math.max(h, mainlandHeight(x, z)) : h;
}

/** Cycloop Island's natural height on its own (open sea floor beyond its shelf). */
export function islandNaturalHeight(x: number, z: number): number {
  const r =
    Math.hypot(x * 0.92, z * 1.08) + fbm(coastNoise, x / 520, z / 520, 3) * 260;
  const land = 1 - smoothstep(950, 1350, r);
  let h = -22 + land * 30;
  h += fbm(noise, x / 380, z / 380, 5) * 16 * land;

  // Main mountain with a ridged texture
  const ridge = 1 - Math.abs(fbm(ridgeNoise, x / 260, z / 260, 4));
  h +=
    MOUNTAIN.height *
    gauss(x, z, MOUNTAIN.x, MOUNTAIN.z, MOUNTAIN.sigma) *
    (0.75 + 0.35 * ridge);
  // Secondary rolling hills
  h += 55 * gauss(x, z, -700, 260, 260);
  h += 35 * gauss(x, z, 150, 350, 220);
  return h;
}

/** Points on a spiral around the mountain: angle in degrees (0 = east, 90 = north). */
function spiral(
  fromDeg: number,
  toDeg: number,
  fromR: number,
  toR: number,
  steps: number
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const a = ((fromDeg + (toDeg - fromDeg) * t) * Math.PI) / 180;
    const r = fromR + (toR - fromR) * t;
    pts.push([MOUNTAIN.x + Math.cos(a) * r, MOUNTAIN.z - Math.sin(a) * r]);
  }
  return pts;
}

/** The island's race road: a closed loop (routes ride it either way — see world/routes.ts). */
export const ISLAND_LOOP: LoopSpline = {
  id: LOOP_ROAD,
  name: "Island loop road",
  controlPoints: [
    // Harbour village & south coast, heading east
    [-300, 780],
    [80, 830],
    [480, 790],
    [820, 640],
    [1010, 380],
    // Climb: spiral up the north face, above the sea cliffs
    ...spiral(-35, 175, 720, 250, 9),
    // Descent: sweeping down the south-west flank
    [40, -330],
    [-120, -120],
    [-420, -60],
    [-700, -260],
    [-920, -120],
    // West coast forest & rolling hills back to the harbour
    [-980, 200],
    [-820, 470],
    [-600, 680],
  ],
};

export type World = {
  /**
   * The default route (island-loop, forward) — for code that just needs the
   * main loop's road (scenery placement, terrain blending, landmarks). Riders
   * are on their own routes: look them up with `routeById(state.routeId)`.
   */
  route: Route;
  /** The default route's segments. Each route carries its own (`route.segments`). */
  segments: SegmentDefinition[];
  /** Every rideable route (registry order; the first is the default). */
  routes: Route[];
  /** Route by id (unknown ids fall back to the default route). */
  routeById: (id: string) => Route;
  hasRoute: (id: string) => boolean;
  /** Position on `ontoId` at the same spot of road (either direction), or null. */
  project: RouteRegistry["project"];
  /** The opposite-direction route and position at the same spot, or null. */
  uTurn: RouteRegistry["uTurn"];
  heightAt: (x: number, z: number) => number;
  /** Live public roads (dual carriageway, closed slip roads, farm track) — see world/traffic.ts. */
  traffic: TrafficNetwork;
  /** Road graph (loop, carriageway, slip roads, route roads, their junctions) — see world/roadNetwork.ts. */
  roads: RoadNetwork;
  /** Rideable roads beyond the loop (harbour front, farm gravel, north road) — see world/routeRoads.ts. */
  routeRoads: RouteRoad[];
  /** Does route `routeId` ride edge `edge` at edge distance `s`? */
  rides: RouteRegistry["rides"];
  /** Route position → road graph edge position. */
  toEdge: RouteRegistry["toEdge"];
  /** A route's legs as built (edge spans and their route distance ranges). */
  legs: RouteRegistry["legs"];
  /**
   * True if (x, z) is within `margin` m of the edge of the loop road or a
   * route road where route `routeId` doesn't ride it (other roads, junction
   * arms). Live roads: see `isOnLiveTraffic` (world/traffic.ts).
   */
  roadNear(x: number, z: number, margin: number, routeId: string): boolean;
};

let cached: World | null = null;

/** Time spent building each part of the world (ms) — dev / perf stats. */
export const WORLD_BUILD_MS: Record<string, number> = {};

export function getWorld(): World {
  if (cached) return cached;
  let tMark = typeof performance !== "undefined" ? performance.now() : 0;
  const lap = (k: string) => {
    if (typeof performance === "undefined") return;
    const now = performance.now();
    WORLD_BUILD_MS[k] = (WORLD_BUILD_MS[k] ?? 0) + now - tMark;
    tMark = now;
  };
  // The loop road's centreline (the graph edge both island-loop routes ride).
  const road = new Route({
    id: LOOP_ROAD,
    name: ISLAND_LOOP.name,
    path: buildLoopPath(ISLAND_LOOP, naturalHeight, {
      step: 2,
      smoothing: 160,
      minElevation: 3,
      maxGrade: 0.14,
    }),
  });
  lap("loop");

  /**
   * Final terrain height: natural terrain blended into the road corridor so
   * the road sits on a graded bed with embankments/cuttings either side.
   */
  // Live roads are graded in after the race route (the route itself is
  // built from natural terrain, so its profile is unaffected).
  const specs = [...ROUTE_ROAD_SPECS, ...mainlandRoadSpecs(naturalHeight)];
  lap("specs");
  const routeRoads = buildRouteRoads(naturalHeight, loopLookup(road, LOOP_ROAD), specs);
  lap("routeRoads");
  const traffic = buildTrafficNetwork(road, naturalHeight, routeRoads);
  registerTrafficNetwork(traffic);
  lap("traffic");
  const roads = buildRoadNetwork(road, traffic, PATH_STEP, routeRoads);
  lap("roadNetwork");
  // Rideable routes are assembled from the road graph.
  const registry = buildRoutes(roads);
  lap("routes");
  const route = registry.routeById(ISLAND_LOOP_ID);
  const segments = route.segments;

  const heightAt = (x: number, z: number) => {
    const natural = naturalHeight(x, z);
    const near = route.nearest(x, z, 60);
    let h = natural;
    if (near) {
      const roadY = route.elevations[near.index];
      const t = smoothstep(ROAD_WIDTH / 2 + 10, 60, near.distance);
      h = roadY - 0.35 + (natural - (roadY - 0.35)) * t;
    }
    h = traffic.carve(x, z, h);
    // Where a slip road's bed is graded in beside the route, keep the ground
    // under the route's tarmac / inner shoulder below it (no terrain poking through).
    if (near && near.distance < ROAD_WIDTH / 2 + 2.5) {
      const cap = route.elevations[near.index] - 0.35 + Math.max(0, near.distance - ROAD_WIDTH / 2 - 0.3) * 0.5;
      h = Math.min(h, cap);
    }
    // Junction surfaces (tapers, gores): keep the ground just below them.
    return Math.min(h, roads.groundCap(x, z));
  };
  settleTrack(traffic, heightAt);
  lap("settle");

  cached = {
    route,
    segments,
    routes: registry.routes,
    routeById: registry.routeById,
    hasRoute: registry.hasRoute,
    project: registry.project,
    uTurn: registry.uTurn,
    heightAt,
    traffic,
    roads,
    routeRoads,
    rides: registry.rides,
    toEdge: registry.toEdge,
    legs: registry.legs,
    roadNear(x, z, margin, routeId) {
      const n = road.nearest(x, z, ROAD_WIDTH / 2 + margin);
      if (n && !registry.rides(routeId, LOOP_ROAD, n.index * road.step)) return true;
      for (const r of traffic.roadsNear(x, z, margin)) if (!registry.rides(routeId, r.id, r.s)) return true;
      return false;
    },
  };
  return cached;
}
