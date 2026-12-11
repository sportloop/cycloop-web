import type { Route } from "../../core/route";
import type { SegmentDefinition } from "../../core/segments";
import { MAINLAND_JUNCTIONS as MJ, MAINLAND_ROADS as MR } from "../mainlandRoads";
import type { RoadNetwork } from "../roadNetwork";
import { FEATURE_JUNCTIONS as FJ, FEATURE_ROADS as FR, STRAND_GANTRIES } from "../roads/features";
import { along, mirrorLegs, pickSprint, type BuiltLeg, type RouteDefinition, type RouteLeg } from "../routes";

/**
 * Routes showing off the second batch of mainland features (world/roads/features.ts):
 *
 *  - Gorge & Dam: the market town north through Cadence Gorge, over the
 *    reservoir dam, west under the volcano and home through the dunes.
 *  - Clifftop Classic: D east over the white cliffs (fishing cove,
 *    lighthouse), the winery cobbles, the dead-straight Via Recta and the
 *    valley road back.
 *  - Saltwind & Saltings: from the TT start house down Saltwind Strand (pier
 *    loop), along the lagoon, the saltings boardwalk, the towpath and the
 *    dune road.
 *
 * Each has a reverse with its own segments (climbs from the real terrain in
 * its direction; flat sprints mirrored).
 */

export const GORGE_DAM_ID = "gorge-dam";
export const GORGE_DAM_REVERSE_ID = "gorge-dam-reverse";
export const CLIFFTOP_ID = "clifftop-classic";
export const CLIFFTOP_REVERSE_ID = "clifftop-classic-reverse";
export const SALTINGS_ID = "saltwind-saltings";
export const SALTINGS_REVERSE_ID = "saltwind-saltings-reverse";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

function gorgeDam(roads: RoadNetwork): RouteLeg[] {
  return [
    ...along(roads, MR.valley, MJ.town, "start"),
    ...along(roads, MR.west, MJ.V, FJ.damEast),
    ...along(roads, FR.dam, "end", "start"),
    ...along(roads, MR.west, FJ.damWest, MJ.A),
    ...along(roads, MR.dune, "start", MJ.farmWest),
    ...along(roads, MR.farmRoad, "end", "start"),
  ];
}

function clifftop(roads: RoadNetwork): RouteLeg[] {
  return [
    ...along(roads, MR.coast, MJ.D, MJ.winerySouth),
    ...along(roads, MR.winery, "start", FJ.romanEast),
    ...along(roads, FR.roman, "end", "start"),
    ...along(roads, MR.valley, FJ.romanWest, "end"),
  ];
}

function saltings(roads: RoadNetwork): RouteLeg[] {
  return [
    ...along(roads, MR.west, FJ.ttStart, FJ.pierNorth),
    ...along(roads, FR.pier, "start", "end"),
    ...along(roads, MR.west, FJ.pierSouth, MJ.B),
    ...along(roads, MR.coast, "start", FJ.boardwalkWest),
    // The saltings lane comes out at the towpath's foot (Grand Tour: world/roads/grandTour.ts).
    ...along(roads, FR.boardwalk, "start", "end"),
    ...along(roads, MR.towpath, "end", "start"),
    ...along(roads, MR.farmRoad, MJ.towpathNorth, "end"),
    ...along(roads, MR.dune, MJ.farmWest, "start"),
    ...along(roads, MR.west, MJ.A, FJ.ttStart),
  ];
}

// ---------------------------------------------------------------------------
// Segment helpers
// ---------------------------------------------------------------------------

/** Route range of the `pass`-th leg on `edge` (merged with the legs straight after it on the same edge). */
function legRange(legs: BuiltLeg[], edge: string, pass = 0): [number, number] | null {
  let k = pass;
  for (const l of legs) {
    if (l.edge !== edge) continue;
    if (k-- > 0) continue;
    return [l.routeFrom, l.routeTo];
  }
  return null;
}

/** The biggest climb inside [a, b]: highest point, and the lowest point before it (min gain `minGain` m). */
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

const spans = (segs: SegmentDefinition[]) => segs.map((s) => [s.start, s.end] as [number, number]);

/** The flattest, straightest 400 m on the gorge ledge (the valley leg's stretch through the ridge). */
function gorgeSprint(route: Route, legs: BuiltLeg[], taken: SegmentDefinition[]) {
  const r = legRange(legs, MR.valley);
  if (!r) return null;
  // Route distances where the leg is inside the gorge (river arc lengths GORGE.t0..t1 ≈ world z −6560..−5560).
  let a = Infinity;
  let b = -Infinity;
  for (let i = Math.round(r[0] / route.step); i <= Math.round(r[1] / route.step); i += 1) {
    if (route.zs[i] > -6500 && route.zs[i] < -5600 && Math.abs(route.xs[i] - 120) < 120) {
      a = Math.min(a, i * route.step);
      b = Math.max(b, i * route.step);
    }
  }
  if (!(b - a > 450)) return null;
  return pickSprint(route, spans(taken), 400, [a, b]);
}

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

/** The feature routes (a function: world/routes.ts spreads them into its registry; no init-order cycle). */
export function featureRoutes(): RouteDefinition[] {
  return [
    {
      id: GORGE_DAM_ID,
      name: "Gorge & Dam",
      description:
        "Out of the market town and up the valley through Cadence Gorge (cliff ledge, rock gallery and tunnel), across the Ashcrown dam above the reservoir, west under the volcano and home through the dunes.",
      path: gorgeDam,
      oppositeId: GORGE_DAM_REVERSE_ID,
      /**
       * - Gorge Sprint: dead flat on the ledge through the gorge (northbound).
       * - Dam Wall: up the canyon's east side from the foot road to the dam crest.
       * - Dune Sprint: the flattest 400 m on the dune road.
       */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        const g = gorgeSprint(route, legs, out);
        if (g)
          out.push({
            id: "gorge-sprint",
            name: "Gorge Sprint",
            kind: "sprint",
            ...g,
          });
        const d = legRange(legs, FR.damEast);
        const c = d && climbIn(route, d[0], d[1]);
        if (c) out.push({ id: "dam-wall", name: "Dam Wall", kind: "climb", ...c });
        const dn = legRange(legs, MR.dune);
        const ds = dn && pickSprint(route, spans(out), 400, [dn[0] + 200, dn[1] - 200]);
        if (ds)
          out.push({
            id: "dune-sprint",
            name: "Dune Sprint",
            kind: "sprint",
            ...ds,
          });
        return out.sort((a, b) => a.start - b.start);
      },
      mirrorSprints: [],
    },
    {
      id: GORGE_DAM_REVERSE_ID,
      name: "Gorge & Dam Reverse",
      description: "Through the dunes first, east under the volcano to the reservoir, over the dam crest and down through Cadence Gorge into the market town.",
      path: (roads) => mirrorLegs(gorgeDam(roads)),
      oppositeId: GORGE_DAM_ID,
      reverse: true,
      /**
       * - Hollowpine Drag: the long rise from the strand corner east along the
       *   foot road towards the dam (its biggest climb this way).
       * - Dam Approach: up the canyon's west wall to the crest.
       * - Gorge / dune sprints: the forward ones the other way.
       */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        const w = legRange(legs, FR.damWest);
        const c = w && climbIn(route, w[0], w[1]);
        if (c)
          out.push({
            id: "dam-approach",
            name: "Dam Approach",
            kind: "climb",
            ...c,
          });
        // From the strand corner to the dam road's tee (stopping short of the Dam Approach).
        const hp = legs.find((l) => l.edge === "hollowpine-road");
        if (hp && w) {
          const h = climbIn(route, hp.routeFrom, w[0] - 160, 20);
          if (h && !out.some((s) => h.start < s.end + 150 && h.end > s.start - 150))
            out.push({
              id: "hollowpine-drag",
              name: "Hollowpine Drag",
              kind: "climb",
              ...h,
            });
        }
        return out.sort((a, b) => a.start - b.start);
      },
      mirrorSprints: [
        {
          of: "gorge-sprint",
          id: "gorge-sprint-south",
          name: "Gorge Sprint South",
        },
        {
          of: "dune-sprint",
          id: "dune-sprint-north",
          name: "Dune Sprint North",
        },
      ],
    },
    {
      id: CLIFFTOP_ID,
      name: "Clifftop Classic",
      description:
        "East from the lagoon over the white cliffs: rolling clifftop road, down to the fishing cove's harbour and up past the lighthouse, the winery cobbles, then the dead-straight Via Recta across the plateau and the valley road home.",
      path: clifftop,
      oppositeId: CLIFFTOP_REVERSE_ID,
      /**
       * - Cove Climb: out of the fishing cove's harbour up onto the eastern cliffs.
       * - Winery Cobbles: the cobbled climb to the winery.
       * - Via Recta Sprint: the flattest 400 m of the Roman road.
       */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        const sc = legRange(legs, MR.southCoast);
        if (sc) {
          // The cove is the low point of the clifftop road; climb out of it eastwards.
          const i0 = Math.round(sc[0] / route.step);
          const i1 = Math.round(sc[1] / route.step);
          let low = i0;
          for (let i = i0; i <= i1; i += 1) if (route.elevations[i] < route.elevations[low]) low = i;
          const c = climbIn(route, low * route.step, Math.min(sc[1], low * route.step + 1600));
          if (c)
            out.push({
              id: "cove-climb",
              name: "Cove Climb",
              kind: "climb",
              ...c,
            });
        }
        const wc = legRange(legs, MR.wineryClimb);
        const w = wc && climbIn(route, wc[0], wc[1]);
        if (w && !out.some((s) => w.start < s.end + 150))
          out.push({
            id: "winery-cobbles",
            name: "Winery Cobbles",
            kind: "climb",
            ...w,
          });
        const rr = legRange(legs, FR.roman);
        // On the plateau half (east, ridden first): the reverse climbs the western half.
        const rs = rr && pickSprint(route, spans(out), 400, [rr[0] + 300, rr[0] + 0.42 * (rr[1] - rr[0])]);
        if (rs)
          out.push({
            id: "via-recta-sprint",
            name: "Via Recta Sprint",
            kind: "sprint",
            ...rs,
          });
        return out.sort((a, b) => a.start - b.start);
      },
    },
    {
      id: CLIFFTOP_REVERSE_ID,
      name: "Clifftop Classic Reverse",
      description:
        "Up the valley and east along the Via Recta, down past the winery to the sea, then west over the white cliffs: the lighthouse, the drop to the fishing cove and the climb out of it.",
      path: (roads) => mirrorLegs(clifftop(roads)),
      oppositeId: CLIFFTOP_ID,
      reverse: true,
      /**
       * - Via Recta Climb: from the valley floor up onto the plateau, dead straight.
       * - Harbour Climb: out of the fishing cove westwards onto the cliffs.
       */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        const rr = legRange(legs, FR.roman);
        // The climb off the valley floor: the western half (the forward route's sprint is on the eastern half).
        const rc = rr && climbIn(route, rr[0], rr[0] + 0.52 * (rr[1] - rr[0]), 30);
        if (rc)
          out.push({
            id: "via-recta-climb",
            name: "Via Recta Climb",
            kind: "climb",
            ...rc,
          });
        const sc = legRange(legs, MR.southCoast);
        if (sc) {
          const i0 = Math.round(sc[0] / route.step);
          const i1 = Math.round(sc[1] / route.step);
          let low = i0;
          for (let i = i0; i <= i1; i += 1) if (route.elevations[i] < route.elevations[low]) low = i;
          const c = climbIn(route, low * route.step, Math.min(sc[1], low * route.step + 1600));
          if (c)
            out.push({
              id: "harbour-climb",
              name: "Harbour Climb",
              kind: "climb",
              ...c,
            });
        }
        return out.sort((a, b) => a.start - b.start);
      },
      mirrorSprints: [
        {
          of: "via-recta-sprint",
          id: "via-recta-sprint-east",
          name: "Via Recta Sprint East",
        },
      ],
    },
    {
      id: SALTINGS_ID,
      name: "Saltwind & Saltings",
      description:
        "From the time-trial start house down Saltwind Strand, round the pier loop over the sea, east along the lagoon and over the saltings boardwalk, up the canal towpath and back north through the dunes.",
      path: saltings,
      oppositeId: SALTINGS_REVERSE_ID,
      /**
       * - Strand TT: start house to the first timing gantry (~2.85 km dead flat).
       * - Lagoon Sprint: the flattest 400 m of the lagoon road before the saltings.
       * - Towpath Sprint: flat gravel beside the river.
       */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        const tt = ttSplit(route);
        if (tt)
          out.push({
            id: "strand-tt",
            name: "Strand TT",
            kind: "sprint",
            ...tt,
          });
        const lr = legRange(legs, MR.lagoonRoad);
        const ls = lr && pickSprint(route, spans(out), 400, [lr[0] + 150, lr[1] - 150]);
        if (ls)
          out.push({
            id: "lagoon-sprint",
            name: "Lagoon Sprint",
            kind: "sprint",
            ...ls,
          });
        const tp = legRange(legs, MR.towpath);
        const ts = tp && pickSprint(route, spans(out), 400, [tp[0] + 150, tp[1] - 150]);
        if (ts)
          out.push({
            id: "towpath-sprint",
            name: "Towpath Sprint",
            kind: "sprint",
            ...ts,
          });
        return out.sort((a, b) => a.start - b.start);
      },
    },
    {
      id: SALTINGS_REVERSE_ID,
      name: "Saltwind & Saltings Reverse",
      description:
        "South through the dunes, down the towpath to the lagoon, over the saltings boardwalk, then north up Saltwind Strand past the pier to the start house.",
      path: (roads) => mirrorLegs(saltings(roads)),
      oppositeId: SALTINGS_ID,
      reverse: true,
      segments: [],
      mirrorSprints: [
        { of: "strand-tt", id: "strand-tt-north", name: "Strand TT North" },
        {
          of: "lagoon-sprint",
          id: "lagoon-sprint-west",
          name: "Lagoon Sprint West",
        },
        {
          of: "towpath-sprint",
          id: "towpath-sprint-north",
          name: "Towpath Sprint North",
        },
      ],
    },
  ];
}

/** The strand's first timed split: from the start house gantry south to the next gantry (route distances). */
function ttSplit(route: Route) {
  // The route leaves the start house heading south (+z) down the strand.
  const at = (z: number) => {
    for (let i = 0; i < route.count; i += 1) if (route.zs[i] >= z && Math.abs(route.xs[i] - FJ.ttStart[0]) < 6) return i * route.step;
    return null;
  };
  const a = at(STRAND_GANTRIES[0] + 40);
  const b = at(STRAND_GANTRIES[1]);
  return a !== null && b !== null && b - a > 1000 ? { start: a, end: b } : null;
}
