import type { Route } from "../../core/route";
import type { SegmentDefinition } from "../../core/segments";
import { ROAD_WIDTH, type World } from "../../world/island";
import { FARM_GRAVEL, NORTH_ROAD } from "../../world/routeRoads";
import { isOnOtherRoad } from "../../world/traffic";

/**
 * Where race-day dressing goes, derived from a route's segment definitions so
 * it follows the course — and its direction of travel — on every route.
 * Distances and sides (+1 = right of travel) are in that route's own axis.
 *
 * Two kinds of layout:
 * - `eventLayout(world, route)`: everything tied to a route's segments (KOM /
 *   sprint crowds, barriers, gantries, approach billboards, road slogans,
 *   the hairpin crowd after the summit). Only the followed rider's route is
 *   shown: the two island directions share roads (both KOMs top out at the
 *   same summit), so showing both would stack gantries facing each other.
 * - `sharedEventLayout(world)`: world-anchored village dressing (café
 *   terrace crowd, bunting), the same whichever way you ride.
 *
 * Pure functions of the world.
 */

export const BARRIER_LATERAL = ROAD_WIDTH / 2 + 0.75;

export type CrowdZone = {
  id: string;
  /** Ad / targeting area. */
  area: "kom" | "sprint" | "village" | "roadside";
  from: number;
  to: number;
  /** Spectators per metre per side. */
  density: number;
  /** +1 right of travel, -1 left. */
  sides: (1 | -1)[];
  near: number;
  far: number;
  barrier: boolean;
  /** Crowd RNG seed index (stable when zones move between layouts). */
  seed: number;
};

export type EventLayout = {
  /** Route whose distance axis (and direction) everything here is in. */
  route: Route;
  /** Prefix for ad-slot ids ("" on the default route) so each route's slots stay distinct. */
  idPrefix: string;
  kom: SegmentDefinition | undefined;
  sprint: SegmentDefinition | undefined;
  zones: CrowdZone[];
  /** Distances to keep clear (arch legs). */
  arches: number[];
  /** Barrier runs: [from, to] distances, both sides. */
  barriers: { area: "kom" | "sprint"; from: number; to: number }[];
  /** Painted road slogans on the climb. */
  roadWriting: { from: number; to: number };
  /** Bunting strung across the village street. */
  bunting: number[];
  /** Approach billboards: distance + side. */
  billboards: { d: number; side: 1 | -1 }[];
  hairpin: { d: number; outside: 1 | -1 } | null;
};

/** Sharpest bend in [from, to]; returns the outside of the turn. */
function findHairpin(r: Route, from: number, to: number) {
  let best = { d: from, curv: 0, outside: 1 as 1 | -1 };
  for (let d = from; d < to; d += 5) {
    const a = r.sample(d - 15);
    const b = r.sample(d + 15);
    const cross = a.tx * b.tz - a.tz * b.tx;
    const curv = Math.abs(cross);
    const c = r.sample(d);
    if (curv > best.curv && !isOnOtherRoad(c.x, c.z, 25, r.id)) {
      // Turning toward the right-hand normal (-tz, tx) means the inside is +1.
      const towardsRight = b.tx * -a.tz + b.tz * a.tx > 0;
      best = { d, curv, outside: towardsRight ? -1 : 1 };
    }
  }
  return best.curv > 0.2 ? { d: best.d, outside: best.outside } : null;
}

type ZoneSpec = Omit<CrowdZone, "seed">;

/** Route roads out in the country (thinner crowds). */
const REMOTE_ROADS = new Set<string>([FARM_GRAVEL, NORTH_ROAD]);

export function eventLayout(world: World, route: Route, segments: SegmentDefinition[] = route.segments): EventLayout {
  const L = route.length;
  const climbs = segments.filter((s) => s.kind === "climb");
  const sprints = segments.filter((s) => s.kind === "sprint");
  const kom = climbs[0];
  const sprint = sprints[0];
  const zones: ZoneSpec[] = [];
  const both: (1 | -1)[] = [-1, 1];
  const barriers: EventLayout["barriers"] = [];
  const arches = [0];
  for (const s of segments) arches.push(s.start, s.end);
  let roadWriting = { from: 0, to: 0 };
  let hairpin: EventLayout["hairpin"] = null;
  // Fewer spectators out in the farmland / on the remote coast than in the village or on the island's big climb.
  const crowdScale = (seg: SegmentDefinition) => {
    const at = world.toEdge(route.id, (seg.start + seg.end) / 2);
    return at && REMOTE_ROADS.has(at.edge) ? 0.6 : 1;
  };
  const push = (z: ZoneSpec, lo: number, k: number) => {
    // Short climbs: keep the zones on the climb.
    const from = Math.max(z.from, lo);
    if (z.to - from < 12) return;
    zones.push({ ...z, from, density: z.density * k });
  };

  climbs.forEach((c, i) => {
    const E = c.end;
    const id = (name: string) => (i === 0 ? `kom-${name}` : `kom${i + 1}-${name}`);
    const k = crowdScale(c);
    const lo = c.start + 30;
    push({ id: id("steep"), area: "kom", from: E - 770, to: E - 400, density: 0.42, sides: both, near: 4.6, far: 8.5, barrier: false }, lo, k);
    push({ id: id("upper"), area: "kom", from: E - 400, to: E - 170, density: 0.22, sides: both, near: 4.6, far: 8, barrier: false }, lo, k);
    push(
      { id: id("summit"), area: "kom", from: E - 170, to: E + 45, density: 0.62, sides: both, near: BARRIER_LATERAL + 0.6, far: BARRIER_LATERAL + 3.6, barrier: true },
      c.start + 20,
      k
    );
    push({ id: id("start"), area: "kom", from: c.start - 15, to: c.start + 25, density: 0.3, sides: [1], near: 4.8, far: 7.5, barrier: false }, -Infinity, k);
    const mid = c.start + (E - c.start) * 0.65;
    push({ id: id("mid"), area: "kom", from: mid, to: mid + 30, density: 0.35, sides: [-1], near: 4.6, far: 7, barrier: false }, -Infinity, k);
    barriers.push({ area: "kom", from: Math.max(E - 165, c.start + 25), to: E + 40 });
    if (i === 0) {
      const from = Math.max(E - 760, c.start + 20);
      // Painted slogans on tarmac only.
      if (E - 380 - from > 60 && !route.surfaceAt((from + E - 380) / 2)) roadWriting = { from, to: E - 380 };
      hairpin = findHairpin(route, E + 400, E + 1400);
      if (hairpin) {
        zones.push({ id: "hairpin", area: "roadside", from: hairpin.d - 20, to: hairpin.d + 20, density: 0.7 * k, sides: [hairpin.outside], near: 5, far: 9, barrier: false });
      }
    }
  });
  sprints.forEach((sp, i) => {
    const F = sp.end;
    const k = crowdScale(sp);
    push(
      {
        id: i === 0 ? "sprint-finish" : `sprint${i + 1}-finish`,
        area: "sprint",
        from: F - 250,
        to: F + 25,
        density: 0.62,
        sides: both,
        near: BARRIER_LATERAL + 0.6,
        far: BARRIER_LATERAL + 3.6,
        barrier: true,
      },
      sp.start,
      k
    );
    barriers.push({ area: "sprint", from: Math.max(F - 255, sp.start + 5), to: F + 30 });
  });
  // Approach billboards on the run-in to the sprint (the harbour village).
  const runIn = (sprint ? sprint.start : L - 450) - 20;
  const billboards: EventLayout["billboards"] = [
    { d: runIn - 260, side: 1 },
    { d: runIn - 175, side: -1 },
    { d: runIn - 90, side: 1 },
  ];

  const idPrefix = route.id === world.route.id ? "" : `${route.id}:`;
  return {
    route,
    idPrefix,
    kom,
    sprint,
    zones: zones.map((z, seed) => ({ ...z, seed })),
    arches,
    barriers,
    roadWriting,
    bunting: [],
    billboards,
    hairpin,
  };
}

/**
 * Village dressing that doesn't depend on the direction of travel: the café
 * terrace crowd and the bunting across the street. Laid out on the default
 * route (whose start/finish is the harbour), shown on every route.
 */
export function sharedEventLayout(world: World): EventLayout {
  const route = world.route;
  const L = route.length;
  const main = eventLayout(world, route);
  const zones: CrowdZone[] = [
    // Village café terrace (just past the start line).
    { id: "village-cafe", area: "village", from: 135, to: 165, density: 0.55, sides: [-1], near: 5, far: 9, barrier: false, seed: main.zones.length },
  ];
  const villageStart = L - 470;
  const bunting: number[] = [];
  for (let d = villageStart + 40; d < L + 280; d += 55) {
    if (main.arches.some((a) => Math.abs(((d - a + L * 1.5) % L) - L / 2) < 12)) continue;
    bunting.push(d % L);
  }
  return {
    route,
    idPrefix: "",
    kom: undefined,
    sprint: undefined,
    zones,
    arches: main.arches,
    barriers: [],
    roadWriting: { from: 0, to: 0 },
    bunting,
    billboards: [],
    hairpin: null,
  };
}
