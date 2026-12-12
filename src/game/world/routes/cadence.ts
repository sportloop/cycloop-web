import type { Route } from "../../core/route";
import type { SegmentDefinition } from "../../core/segments";
import { MAINLAND_JUNCTIONS as MJ, MAINLAND_ROADS as MR } from "../mainlandRoads";
import { CRIT_COURSE } from "../cadenceLayout";
import { CADENCE_JUNCTIONS as J, CADENCE_ROADS as CR, CRIT_BRICK, velodromeLine } from "../roads/cadence";
import type { RoadNetwork } from "../roadNetwork";
import { along, mirrorLegs, pickClimb, pickSprint, round, type BuiltLeg, type RouteDefinition, type RouteLeg } from "../routes";

/**
 * Port Cadence routes (registered in world/routes.ts):
 *  - Port Cadence Crit: laps of the city circuit (world/cadenceLayout.ts):
 *    the harbour quay finish, the lighthouse hairpin, the market arcade, the
 *    Cathedral's brick climb (the prime), the square, the canal descent and
 *    chicane, the business rollers and the flag turn — both ways round.
 *  - Harbour Hill: up the switchbacks above the city to the viewpoint, down
 *    to the docks, over the drawbridge and flat out along the promenade;
 *    reversed it's the 12% ramp up from the docks.
 *  - Stadium Finish: from the velodrome out along the sea and the south
 *    coast, up the river valley past the castle town, across the plateau
 *    villages, back into the city and through the tunnel for 1½ laps of the
 *    banked track to the line.
 *
 * Everything is a function (no module-level state): routes.ts builds its
 * registry at load and this module imports it back.
 */

/** The quay sprints: flag turn → line (forward), lighthouse hairpin → line (reverse). */
const CRIT_SPRINT = 200;
const CRIT_SPRINT_REV = 230;

/** Route distance of the sample nearest (x, z) within [lo, hi). */
function routeAt(route: Route, x: number, z: number, lo = 0, hi = route.length): number {
  let best = lo;
  let bd = Infinity;
  for (let k = Math.max(0, Math.floor(lo / route.step)); k < Math.min(route.count, Math.ceil(hi / route.step)); k++) {
    const d = (route.xs[k] - x) ** 2 + (route.zs[k] - z) ** 2;
    if (d < bd) {
      bd = d;
      best = k * route.step;
    }
  }
  return best;
}

/** Second pass of the riders' line over the velodrome finish line, on the track edge (m). */
function velodromeFinish(roads: RoadNetwork): number {
  const e = roads.edge(CR.velodromeTrack);
  if (!e) throw new Error("No velodrome track edge");
  const [fx, fz] = velodromeLine(0);
  const L = e.line;
  const passes: number[] = [];
  let best = -1;
  for (let i = 0; i < L.count; i += 1) {
    const d = Math.hypot(L.xs[i] - fx, L.zs[i] - fz);
    if (d < 4) {
      if (best < 0 || d < Math.hypot(L.xs[best] - fx, L.zs[best] - fz)) best = i;
    } else if (best >= 0) {
      passes.push(best);
      best = -1;
    }
  }
  if (best >= 0) passes.push(best);
  if (passes.length < 2) throw new Error("Velodrome loop doesn't pass the finish twice");
  return passes[1] * L.step;
}

function edgeLength(roads: RoadNetwork, id: string) {
  const L = roads.edge(id)!.line;
  return L.closed ? L.count * L.step : (L.count - 1) * L.step;
}

/** Laps of the crit from the line on the north street (dir +1: eastward past the line). */
const critLegs = (roads: RoadNetwork, dir: 1 | -1): RouteLeg[] => [round(roads, MR.crit, J.critFinish, J.critFinish, dir)];

/** Harbour Hill loop from the middle of the promenade (southbound). */
function harbourHill(roads: RoadNetwork): RouteLeg[] {
  return [
    ...along(roads, CR.harbour, J.promenade, "end"),
    round(roads, MR.crit, J.stadium, J.hill, 1),
    ...along(roads, CR.harbour, "start", J.promenade),
  ];
}

/** Stadium Finish: from the velodrome finish line round the south of the mainland and back to it. */
function stadiumFinish(roads: RoadNetwork): RouteLeg[] {
  const fin = velodromeFinish(roads);
  return [
    { edge: CR.velodromeTrack, dir: 1, from: fin, to: edgeLength(roads, CR.velodromeTrack) },
    { edge: CR.velodromeOut, dir: 1 },
    ...along(roads, CR.harbour, J.velodromeOut, "end"),
    round(roads, MR.crit, J.stadium, J.south, 1),
    ...along(roads, MR.coast, "end", MJ.D),
    ...along(roads, MR.valley, "end", MJ.plateauWest),
    ...along(roads, MR.plateau, "start", "end"),
    ...along(roads, MR.west, MJ.plateauEast, "start"),
    round(roads, MR.crit, J.north, J.stadium, 1),
    ...along(roads, CR.harbour, "end", J.velodromeIn),
    { edge: CR.velodromeIn, dir: 1 },
    { edge: CR.velodromeTrack, dir: 1, from: 0, to: fin },
  ];
}

/** Last `len` m of a route (its finish straight) as a sprint. */
const finishSprint = (route: Route, id: string, name: string, len: number): SegmentDefinition => ({ id, name, kind: "sprint", start: route.length - len - 8, end: route.length - 8 });

/** A climb picked from the profile, named. */
function climbSeg(route: Route, id: string, name: string, minLen = 400, exclude: [number, number][] = []): SegmentDefinition[] {
  const c = pickClimb(route, minLen, 3200, exclude);
  return c ? [{ id, name, kind: "climb", ...c }] : [];
}

/** The route's span over a leg of `edge` (its `pass`-th leg there). */
function legSpan(legs: BuiltLeg[], edge: string, pass = 0): [number, number] {
  const l = legs.filter((g) => g.edge === edge)[pass];
  return l ? [l.routeFrom, l.routeTo] : [0, 0];
}

export function cadenceRoutes(): RouteDefinition[] {
  return [
    {
      id: "port-cadence-crit",
      name: "Port Cadence Crit",
      description:
        "City circuit from the harbour quay: round the lighthouse hairpin, under the market's glass roof, up the Cathedral's brick climb to the square, down past the canal and over the bridge, three rollers between the towers and the flag turn to a flat-out quay sprint under the gantry.",
      path: (roads) => critLegs(roads, 1),
      oppositeId: "port-cadence-crit-reverse",
      segments: (route) => {
        const fin = finishSprint(route, "crit-sprint", "Quai Sprint", CRIT_SPRINT);
        // The prime: the Cathedral climb's brick setts, foot to the square.
        const a = routeAt(route, CRIT_BRICK[0][0], CRIT_BRICK[0][1]);
        const b = routeAt(route, CRIT_BRICK[1][0], CRIT_BRICK[1][1]);
        const prime: SegmentDefinition = { id: "crit-prime", name: "Cathedral Prime", kind: "climb", start: Math.min(a, b), end: Math.max(a, b) };
        return [prime, fin].sort((x, y) => x.start - y.start);
      },
      // The flat quay both ways: the reverse's run-in (line → lighthouse here) is this lap's opening drag.
      mirrorSprints: [{ of: "crit-sprint-rev", id: "crit-quay-drag", name: "Quai Drag" }],
    },
    {
      id: "port-cadence-crit-reverse",
      name: "Port Cadence Crit Reverse",
      description:
        "The circuit the other way: out round the flag turn, over the rollers, up from the canal to the square, down the Cathedral's bricks, through the market and round the lighthouse to the line on the quay.",
      path: (roads) => critLegs(roads, -1),
      oppositeId: "port-cadence-crit",
      reverse: true,
      segments: (route) => {
        const fin = finishSprint(route, "crit-sprint-rev", "Quai Sprint North", CRIT_SPRINT_REV);
        // The prime: up from the canal chicane to the top of the Old Town (the descent the other way).
        const start = routeAt(route, CRIT_COURSE[7][0], CRIT_COURSE[7][1]);
        let end = start;
        for (let d = 0; d <= 400; d += route.step) {
          const k = Math.round((start + d) / route.step);
          if (route.elevations[k] > route.elevations[Math.round(end / route.step)]) end = start + d;
        }
        const prime: SegmentDefinition = { id: "crit-prime-rev", name: "Canal Prime", kind: "climb", start: start + 10, end };
        return [prime, fin].sort((x, y) => x.start - y.start);
      },
      mirrorSprints: [{ of: "crit-sprint", id: "crit-quay-drag-rev", name: "Quai Drag South" }],
    },
    {
      id: "harbour-hill",
      name: "Harbour Hill",
      description: "Out of the city up the hairpins of Harbour Hill to the viewpoint, a steep drop to the docks, over the drawbridge and flat out along the promenade.",
      path: harbourHill,
      oppositeId: "harbour-hill-reverse",
      segments: (route) => {
        // The promenade run-in from the drawbridge to the line, dead flat by the sea.
        const sp = finishSprint(route, "promenade-sprint", "Promenade Sprint", 380);
        return [...climbSeg(route, "harbour-hill-kom", "Harbour Hill Hairpins", 500, [[sp.start - 200, route.length]]), sp];
      },
      mirrorSprints: [{ of: "seawall-sprint", id: "seawall-sprint-south", name: "Sea Wall Sprint South" }],
    },
    {
      id: "harbour-hill-reverse",
      name: "Harbour Hill Reverse",
      description: "North along the sea, over the drawbridge and straight up the 12% ramp from the docks to the viewpoint, down the hairpins into the city.",
      path: (roads) => mirrorLegs(harbourHill(roads)),
      oppositeId: "harbour-hill",
      reverse: true,
      segments: (route, legs) => {
        const kom = climbSeg(route, "dockside-wall", "Dockside Wall", 300);
        const [p0, p1] = legSpan(legs, CR.promenade, 1);
        const sp = pickSprint(route, kom.map((k) => [k.start, k.end] as [number, number]), 400, [p0, p1 - 10]);
        return [...kom, ...(sp ? [{ id: "seawall-sprint", name: "Sea Wall Sprint", kind: "sprint" as const, ...sp }] : [])].sort((a, b) => a.start - b.start);
      },
      mirrorSprints: [{ of: "promenade-sprint", id: "promenade-sprint-north", name: "Promenade Sprint North" }],
    },
    {
      id: "stadium-finish",
      name: "Stadium Finish",
      description:
        "From the velodrome along the sea and the south coast, up the river valley past the castle town, across the plateau villages, back through Port Cadence and into the stadium for 1½ laps of the banked track to the line.",
      path: stadiumFinish,
      oppositeId: "stadium-finish-reverse",
      segments: (route) => {
        const out: SegmentDefinition[] = [finishSprint(route, "velodrome-sprint", "Velodrome Sprint", 250)];
        out.push(...climbSeg(route, "plateau-climb", "Plateau Climb", 800, [[out[0].start - 300, route.length]]));
        const sp = pickSprint(route, out.map((s) => [s.start, s.end] as [number, number]), 400);
        if (sp) out.push({ id: "coast-sprint", name: "Coast Sprint", kind: "sprint", ...sp });
        return out.sort((a, b) => a.start - b.start);
      },
      mirrorSprints: [{ of: "velodrome-sprint-rev", id: "velodrome-flying-lap", name: "Flying Lap" }],
    },
    {
      id: "stadium-finish-reverse",
      name: "Stadium Finish Reverse",
      description: "The other way: out of the velodrome tunnel along the sea, through the city, over the plateau and down the valley past the castle town, home along the south coast to the track.",
      path: (roads) => mirrorLegs(stadiumFinish(roads)),
      oppositeId: "stadium-finish",
      reverse: true,
      segments: (route) => {
        const out: SegmentDefinition[] = [finishSprint(route, "velodrome-sprint-rev", "Velodrome Sprint", 250)];
        out.push(...climbSeg(route, "valley-climb", "Valley Climb", 800, [[out[0].start - 300, route.length]]));
        return out.sort((a, b) => a.start - b.start);
      },
      mirrorSprints: [
        { of: "coast-sprint", id: "coast-sprint-rev", name: "Coast Sprint East" },
        { of: "velodrome-sprint", id: "velodrome-flying-lap-rev", name: "Flying Lap Reverse" },
      ],
    },
  ];
}

