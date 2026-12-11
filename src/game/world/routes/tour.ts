import { buildRoadGraph, tourLegs } from "../grandTour";
import { LOOP_ROAD, type RoadNetwork } from "../roadNetwork";
import { mirrorLegs, type RouteDefinition, type RouteLeg } from "../routes";

/**
 * The Tour of Cycloopia: every road in Cycloopia exactly once, from the
 * island's start line back to it (an Euler circuit of the road network,
 * built at load time by world/grandTour.ts — every junction is even, see
 * world/roads/grandTour.ts). Its segments are the other routes' classic
 * climbs and sprints wherever the tour rides them their way
 * (`borrowSegments`).
 */

export const TOUR_ID = "tour-of-cycloopia";
export const TOUR_REVERSE_ID = "tour-of-cycloopia-reverse";

let cached: { roads: RoadNetwork; legs: RouteLeg[] } | null = null;

/** The tour's legs (memoised per road network: the circuit is deterministic). */
export function tourPath(roads: RoadNetwork): RouteLeg[] {
  if (cached?.roads === roads) return cached.legs;
  const graph = buildRoadGraph(roads, [{ edge: LOOP_ROAD, s: 0 }]);
  const start = graph.cutAt(LOOP_ROAD, 0);
  if (!start) throw new Error("Tour of Cycloopia: no start line on the loop road");
  const legs = tourLegs(graph, start.k);
  cached = { roads, legs };
  return legs;
}

/** The tour and its reverse (a function: world/routes.ts spreads them into its registry; no init-order cycle). */
export function tourRoutes(): RouteDefinition[] {
  return [
    {
      id: TOUR_ID,
      name: "Tour of Cycloopia",
      description:
        "Every road in Cycloopia, each exactly once: the island, the causeway and the lagoon, the castle, the gorge and the dam, Mount Ashcrown, Hollowpine, the plateau villages and the strade bianche, the vineyards, the cliffs, The Spokes and Port Cadence — and home to the island's start line.",
      path: tourPath,
      oppositeId: TOUR_REVERSE_ID,
      segments: [],
      borrowSegments: true,
    },
    {
      id: TOUR_REVERSE_ID,
      name: "Tour of Cycloopia Reverse",
      description: "The whole of Cycloopia the other way round: every road once, every climb from its other side.",
      path: (roads) => mirrorLegs(tourPath(roads)),
      oppositeId: TOUR_ID,
      reverse: true,
      segments: [],
      borrowSegments: true,
    },
  ];
}
