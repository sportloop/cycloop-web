import type { Route } from "../../core/route";
import type { SegmentDefinition } from "../../core/segments";
import { MAINLAND_JUNCTIONS as MJ, MAINLAND_ROADS as MR } from "../mainlandRoads";
import type { RoadNetwork } from "../roadNetwork";
import { SPOKES_ROADS as SR } from "../roads/spokes";
import { along, mirrorLegs, pickClimb, pickSprint, round, type BuiltLeg, type RouteDefinition, type RouteLeg } from "../routes";

/**
 * Spokes Island Hop: out of Port Cadence south over The Spokes — the Long
 * Spoke, three timber bridges between the islets, the Hub Bridge to E — then
 * west along the clifftop, up the winery cobbles, along the last strade
 * sector to Calcavento, east across the plateau and down the Cadence road
 * back into the city round the crit. Every Spokes bridge once (~19 km).
 *
 * Segments per direction:
 *  - forward: Long Spoke Sprint (the first stone viaduct, dead flat), Winery
 *    Cobbles (the climb off the coast), + the Hub Bridge sprint mirrored;
 *  - reverse: Hub Bridge Sprint (eastbound over the first stone bridge), the
 *    reverse's own climb from its profile, + the Long Spoke sprint mirrored.
 */

export const SPOKES_HOP_ID = "spokes-island-hop";
export const SPOKES_HOP_REVERSE_ID = "spokes-island-hop-reverse";

function islandHop(roads: RoadNetwork): RouteLeg[] {
  return [
    ...along(roads, MR.coast, "end", MJ.winerySouth),
    ...along(roads, MR.winery, "start", "end"),
    ...along(roads, MR.strade, MJ.wineryNorth, "end"),
    ...along(roads, MR.plateau, MJ.stradeEast, "end"),
    ...along(roads, MR.west, MJ.plateauEast, "start"),
    round(roads, MR.crit, MJ.critNorth, MJ.critSouth, 1),
  ];
}

function legRange(legs: BuiltLeg[], edge: string): [number, number] | null {
  const l = legs.find((g) => g.edge === edge);
  return l ? [l.routeFrom, l.routeTo] : null;
}

/** A 400 m sprint in the middle of a bridge leg (the flattest, straightest window on its deck). */
function bridgeSprint(route: Route, legs: BuiltLeg[], edge: string, id: string, name: string): SegmentDefinition[] {
  const r = legRange(legs, edge);
  if (!r) return [];
  const sp = pickSprint(route, [], 400, [r[0] + 20, r[1] - 20]);
  return sp ? [{ id, name, kind: "sprint", ...sp }] : [];
}

/** The biggest climb inside [a, b] (lowest point before the highest), ≥ 300 m and `minGain` m. */
function climbIn(route: Route, a: number, b: number, minGain = 12): { start: number; end: number } | null {
  const i0 = Math.max(0, Math.round(a / route.step));
  const i1 = Math.min(route.count - 1, Math.round(b / route.step));
  let best: { start: number; end: number; gain: number } | null = null;
  let lo = i0;
  for (let i = i0; i <= i1; i += 1) {
    if (route.elevations[i] < route.elevations[lo]) lo = i;
    const gain = route.elevations[i] - route.elevations[lo];
    if (gain > minGain && (!best || gain > best.gain)) best = { start: lo * route.step, end: i * route.step, gain };
  }
  return best && best.end - best.start > 300 ? { start: best.start, end: best.end } : null;
}

const overlaps = (s: { start: number; end: number }, segs: SegmentDefinition[]) => segs.some((q) => s.start < q.end + 150 && s.end > q.start - 150);

export function spokesRoutes(): RouteDefinition[] {
  return [
    {
      id: SPOKES_HOP_ID,
      name: "Spokes Island Hop",
      description:
        "South out of Port Cadence over The Spokes: the Long Spoke viaduct, three timber bridges hopping between granite islets past the lighthouse, the fishing huts and the beach café, the Hub Bridge to the mainland, then the winery cobbles, Sector Cipressi and the plateau road back into the city.",
      path: islandHop,
      oppositeId: SPOKES_HOP_REVERSE_ID,
      segments: (route, legs) => {
        const out: SegmentDefinition[] = bridgeSprint(route, legs, SR.longSpoke, "long-spoke-sprint", "Long Spoke Sprint");
        const w = legRange(legs, MR.wineryClimb);
        const c = w && climbIn(route, w[0], w[1]);
        if (c && !overlaps(c, out)) out.push({ id: "spokes-winery-cobbles", name: "Winery Cobbles", kind: "climb", ...c });
        return out.sort((a, b) => a.start - b.start);
      },
      mirrorSprints: [{ of: "hub-bridge-sprint", id: "hub-bridge-sprint-west", name: "Hub Bridge Sprint West" }],
    },
    {
      id: SPOKES_HOP_REVERSE_ID,
      name: "Spokes Island Hop Reverse",
      description:
        "Out of Port Cadence up the Cadence road onto the plateau, the strade and down the winery cobbles to the coast, then east over the Hub Bridge and island-hop the timber bridges to Rimhead light and the Long Spoke home.",
      path: (roads) => mirrorLegs(islandHop(roads)),
      oppositeId: SPOKES_HOP_ID,
      reverse: true,
      segments: (route, legs) => {
        const out: SegmentDefinition[] = bridgeSprint(route, legs, SR.hubBridge, "hub-bridge-sprint", "Hub Bridge Sprint");
        const c = pickClimb(route, 500, 3200, out.map((s) => [s.start - 150, s.end + 150] as [number, number]));
        if (c && !overlaps(c, out)) out.push({ id: "spokes-plateau-climb", name: "Calcavento Climb", kind: "climb", ...c });
        return out.sort((a, b) => a.start - b.start);
      },
      mirrorSprints: [{ of: "long-spoke-sprint", id: "long-spoke-sprint-north", name: "Long Spoke Sprint North" }],
    },
  ];
}
