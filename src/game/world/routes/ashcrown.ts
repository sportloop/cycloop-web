import type { Route } from "../../core/route";
import type { SegmentDefinition } from "../../core/segments";
import {
  MAINLAND_JUNCTIONS as MJ,
  MAINLAND_ROADS as MR,
} from "../mainlandRoads";
import type { RoadNetwork } from "../roadNetwork";
import {
  ASHCROWN_PLACES as AP,
  ASHCROWN_ROADS as AR,
  ASHCROWN_ROUTE_IDS as ID,
} from "../roads/ashcrown";
import {
  along,
  mirrorLegs,
  pickSprint,
  routeDistanceOn,
  type BuiltLeg,
  type RouteDefinition,
  type RouteLeg,
} from "../routes";

/**
 * Mount Ashcrown's routes (roads: world/roads/ashcrown.ts).
 *
 *  - Ashcrown Ascent: from the market town up the river valley to V, the
 *    whole summit climb, down the back road to Wf, the Wf link onto the
 *    Hollowpine road, east to V and back down the valley. Reverse: out west
 *    first, up the back road from Wf, down the climb.
 *  - Ashcrown Loop: just the mountain, from the Hollowpine road west of V:
 *    up the climb, down the back road, home along the foot. Reverse likewise.
 *
 * Segments per direction from the built roads: the KOM is the climb from V
 * (forward) or the back road from Wf (reverse); the flat Hollowpine road
 * sprint is mirrored.
 *
 * Definitions are built lazily (world/routes.ts registers `ashcrownRoutes()`).
 */

/** Start / finish of the loops: on the Hollowpine road, ~700 m west of V. */
const LOOP_START: [number, number] = [AP.V[0] - 700, AP.V[1] - 60];

function ascent(roads: RoadNetwork): RouteLeg[] {
  return [
    ...along(roads, MR.valley, MJ.town, "start"),
    ...along(roads, AR.chain, "start", "end"),
    ...along(roads, MR.west, AP.linkEnd, MJ.V),
    ...along(roads, MR.valley, "start", MJ.town),
  ];
}

function loop(roads: RoadNetwork): RouteLeg[] {
  return [
    ...along(roads, MR.west, LOOP_START, MJ.V),
    ...along(roads, AR.chain, "start", "end"),
    ...along(roads, MR.west, AP.linkEnd, LOOP_START),
  ];
}

const legOf = (legs: BuiltLeg[], id: string) => legs.find((l) => l.edge === id);

/** The climb from V to the summit (forward) or the back road from Wf to the summit (reverse). */
function kom(legs: BuiltLeg[], reverse: boolean): SegmentDefinition | null {
  const climb = legs.filter((l) => l.edge.startsWith(`${AR.climb}-`));
  const back = legs.filter((l) => l.edge.startsWith(`${AR.back}-`));
  if (!climb.length || !back.length) return null;
  if (!reverse) {
    const first = legOf(legs, `${AR.climb}-00`)!;
    // The climb's last section is the summit plateau: the KOM line is where it starts.
    const last = climb.slice().sort((a, b) => (a.edge < b.edge ? -1 : 1))[climb.length - 2];
    return {
      id: "ashcrown-kom",
      name: "Ashcrown KOM",
      kind: "climb",
      start: routeDistanceOn(legs, first.edge, 30),
      end: routeDistanceOn(legs, last.edge, last.edgeLength - 1),
    };
  }
  const bottom = back.reduce((a, b) => (b.edge > a.edge ? b : a));
  const top = legOf(legs, `${AR.back}-00`)!;
  return {
    id: "westface-kom",
    name: "Ashcrown West Face KOM",
    kind: "climb",
    start: routeDistanceOn(legs, bottom.edge, bottom.edgeLength - 1),
    end: routeDistanceOn(legs, top.edge, 1),
  };
}

/**
 * The flattest 400 m on the Hollowpine road (the foot road west of V). The
 * road has room for one flat sprint: the forward routes pick it, the
 * reverses race the same stretch mirrored (`mirrorSprints`).
 */
function footSprint(route: Route, legs: BuiltLeg[], taken: [number, number][]) {
  const foot = legs
    .filter((l) => l.edge === MR.hollowpineRoad)
    .sort((a, b) => b.routeTo - b.routeFrom - (a.routeTo - a.routeFrom))[0];
  if (!foot) return null;
  return pickSprint(route, taken, 400, [
    foot.routeFrom + 120,
    foot.routeTo - 120,
  ]);
}

function segments(reverse: boolean, sprint?: { id: string; name: string }) {
  return (route: Route, legs: BuiltLeg[]): SegmentDefinition[] => {
    const out: SegmentDefinition[] = [];
    const k = kom(legs, reverse);
    if (k) out.push(k);
    const sp =
      sprint &&
      footSprint(
        route,
        legs,
        out.map((s) => [s.start, s.end] as [number, number]),
      );
    if (sprint && sp)
      out.push({ id: sprint.id, name: sprint.name, kind: "sprint", ...sp });
    return out.sort((a, b) => a.start - b.start);
  };
}

export function ashcrownRoutes(): RouteDefinition[] {
  return [
    {
      id: ID.ascent,
      name: "Ashcrown Ascent",
      description:
        "The big one: up the river valley to the foot of Mount Ashcrown and 17 km to the summit plateau at 1,440 m — olive groves, the torrent gorge under the Ashfall Force, the lava cutting, six forest hairpins, the alpine meadow, the Ridge Tunnel out into the snow, the north balcony over the Ravine Arch, and the Wall — then down the snow bowl and the west-face cliff to Wildfoot and home along the foot.",
      path: ascent,
      oppositeId: ID.ascentReverse,
      segments: segments(false, {
        id: "hollowpine-sprint",
        name: "Hollowpine Sprint",
      }),
    },
    {
      id: ID.ascentReverse,
      name: "Ashcrown Ascent Reverse",
      description:
        "Ashcrown the hard way: west along the foot to Wildfoot, then 15 km up the back road — long forest sweepers, six cliff hairpins, the snow bowl — to the crater rim, and the long descent of the main climb through the tunnel, the gorge and the orchards.",
      path: (roads) => mirrorLegs(ascent(roads)),
      oppositeId: ID.ascent,
      reverse: true,
      segments: segments(true),
      mirrorSprints: [
        {
          of: "hollowpine-sprint",
          id: "hollowpine-west-sprint",
          name: "Hollowpine West Sprint",
        },
      ],
    },
    {
      id: ID.loop,
      name: "Ashcrown Loop",
      description:
        "Just the mountain: from the foot road up the main climb in eight acts — orchards, torrent gorge, lava cutting, forest hairpins, meadow, Ridge Tunnel, north balcony, the Wall — to the summit plateau, down the west face to Wildfoot and home along the foot.",
      path: loop,
      oppositeId: ID.loopReverse,
      segments: segments(false, { id: "cinder-sprint", name: "Cinder Sprint" }),
    },
    {
      id: ID.loopReverse,
      name: "Ashcrown Loop Reverse",
      description:
        "The mountain the other way: west along the foot, up the west face from Wildfoot — forest sweepers, the cliff hairpins, the snow bowl — to the rim, and down the main climb.",
      path: (roads) => mirrorLegs(loop(roads)),
      oppositeId: ID.loop,
      reverse: true,
      segments: segments(true),
      mirrorSprints: [
        {
          of: "cinder-sprint",
          id: "cinder-west-sprint",
          name: "Cinder West Sprint",
        },
      ],
    },
  ];
}
