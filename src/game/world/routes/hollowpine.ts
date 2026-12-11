import type { Route } from "../../core/route";
import type { SegmentDefinition } from "../../core/segments";
import { MAINLAND_JUNCTIONS as MJ, MAINLAND_ROADS as MR } from "../mainlandRoads";
import type { RoadNetwork } from "../roadNetwork";
import { ASHCROWN_ROADS as AR } from "../roads/ashcrown";
import { HOLLOWPINE_JUNCTIONS as HJ, HOLLOWPINE_ROADS as HR } from "../roads/hollowpine";
import { along, mirrorLegs, pickSprint, type BuiltLeg, type RouteDefinition, type RouteLeg } from "../routes";

/**
 * Hollowpine's routes (roads: world/roads/hollowpine.ts):
 *
 *  - Hollowpine Lakes (paved, ~3.8 km): from the village crossroads down the
 *    Shore Road past Mirror Tarn and along the south-east clifftops, Pine
 *    Lake's south shore, back along its north shore under the waterfall and
 *    up into the village.
 *  - Logging Trail (gravel, ~8.3 km): north out of the village up Hollow
 *    Fell's flank, past the sawmill and the clear-cut, over Sawtooth Knoll,
 *    round Hollow Water, over the knoll in Hollow Gap and home past the falls.
 *  - Bridge to Bridge (~12.8 km): from the West Road east of A over the
 *    suspension bridge, through the forest and the village, over the Narrows
 *    Bridge to the volcano's west foot and down Wildfoot Lane home.
 *
 * Every route has a reverse with its own segments (climbs from the terrain in
 * its direction; flat sprints mirrored).
 */

export const HOLLOWPINE_ROUTE_IDS = {
  lakes: "hollowpine-lakes",
  lakesReverse: "hollowpine-lakes-reverse",
  logging: "logging-trail",
  loggingReverse: "logging-trail-reverse",
  bridges: "bridge-to-bridge",
  bridgesReverse: "bridge-to-bridge-reverse",
} as const;
const ID = HOLLOWPINE_ROUTE_IDS;

/** Bridge to Bridge starts / finishes on the West Road ~700 m east of A (the Hollowpine Road). */
const B2B_START: [number, number] = [-2360, -9470];

/** Where the Narrows Bridge leaves the Ashcrown chain (the chain's first sample). */
function narrowsTee(roads: RoadNetwork): [number, number] {
  const L = roads.edge(HR.narrows)!.line;
  return [L.xs[0], L.zs[0]];
}

function lakes(roads: RoadNetwork): RouteLeg[] {
  return [...along(roads, HR.shore, "start", "end"), ...along(roads, HR.chain, HJ.JW, HJ.H2)];
}

function logging(roads: RoadNetwork): RouteLeg[] {
  return [...along(roads, HR.loop, "start", "end"), ...along(roads, HR.chain, HJ.JW, HJ.H2)];
}

function bridges(roads: RoadNetwork): RouteLeg[] {
  return [
    ...along(roads, MR.west, B2B_START, MJ.A),
    ...along(roads, HR.chain, "end", "start"),
    ...along(roads, AR.chain, narrowsTee(roads), "end"),
    ...along(roads, MR.west, linkEnd(roads), B2B_START),
  ];
}

/** Wildfoot Lane's end on the West Road. */
function linkEnd(roads: RoadNetwork): [number, number] {
  const L = roads.edge(AR.link)!.line;
  return [L.xs[L.count - 1], L.zs[L.count - 1]];
}

// ---------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------

/** Route ranges of every leg on edges starting with `prefix` (merged when consecutive). */
function rangeOf(legs: BuiltLeg[], ...edges: string[]): [number, number] | null {
  let a = Infinity;
  let b = -Infinity;
  for (const l of legs) {
    if (!edges.includes(l.edge)) continue;
    a = Math.min(a, l.routeFrom);
    b = Math.max(b, l.routeTo);
  }
  return a < b ? [a, b] : null;
}

/** The biggest climb inside [a, b] (lowest point before the highest), ≥ 250 m long and `minGain` m. */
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
  return best && best.end - best.start > 250 ? { start: best.start, end: best.end } : null;
}

const clear = (out: SegmentDefinition[], c: { start: number; end: number }) => !out.some((s) => c.start < s.end + 150 && c.end > s.start - 150);
const spans = (out: SegmentDefinition[]) => out.map((s) => [s.start, s.end] as [number, number]);

type Seg = { id: string; name: string };
/** A climb inside a range, if it clears the segments so far. */
function addClimb(out: SegmentDefinition[], route: Route, r: [number, number] | null, seg: Seg, minGain = 12) {
  const c = r && climbIn(route, r[0], r[1], minGain);
  if (c && clear(out, c)) out.push({ ...seg, kind: "climb", ...c });
}
/** A flat 400 m sprint inside a range. */
function addSprint(out: SegmentDefinition[], route: Route, r: [number, number] | null, seg: Seg, pad = 60) {
  const s = r && pickSprint(route, spans(out), 400, [r[0] + pad, r[1] - pad]);
  if (s) out.push({ ...seg, kind: "sprint", ...s });
}

const sorted = (out: SegmentDefinition[]) => out.sort((a, b) => a.start - b.start);

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

/** Hollowpine's routes (a function: world/routes.ts spreads them into its registry; no init-order cycle). */
export function hollowpineRoutes(): RouteDefinition[] {
  return [
    {
      id: ID.lakes,
      name: "Hollowpine Lakes",
      description:
        "A paved loop from Hollowpine village: down the Shore Road past Mirror Tarn and along the clifftops, Pine Lake's south shore, then back along its north shore under the waterfall and up into the village.",
      path: lakes,
      oppositeId: ID.lakesReverse,
      /**
       * - Lakeshore Sprint: Pine Lake's north shore (flat, under the falls).
       * - Village Rise: from the lake up Pinewood Road into the village.
       */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        const pw = rangeOf(legs, HR.pinewood);
        addSprint(out, route, pw, { id: "lakeshore-sprint", name: "Lakeshore Sprint" }, 80);
        addClimb(out, route, pw, { id: "village-rise", name: "Village Rise" });
        addClimb(out, route, rangeOf(legs, HR.shore), { id: "clifftop-rise", name: "Clifftop Rise" });
        return sorted(out);
      },
    },
    {
      id: ID.lakesReverse,
      name: "Hollowpine Lakes Reverse",
      description: "Out of the village west along Pine Lake's north shore under the waterfall, back along its south shore and over the clifftops past Mirror Tarn, climbing into the village.",
      path: (roads) => mirrorLegs(lakes(roads)),
      oppositeId: ID.lakes,
      reverse: true,
      /** Tarn Climb: off the clifftops up past Mirror Tarn into the village; the shore sprint mirrored. */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        addClimb(out, route, rangeOf(legs, HR.shore), { id: "tarn-climb", name: "Tarn Climb" });
        return sorted(out);
      },
      mirrorSprints: [{ of: "lakeshore-sprint", id: "lakeshore-sprint-east", name: "Lakeshore Sprint East" }],
    },
    {
      id: ID.logging,
      name: "Logging Trail",
      description:
        "Forest gravel: north out of Hollowpine village up the flank of Hollow Fell, past the sawmill and the clear-cut, over Sawtooth Knoll, round the shores of Hollow Water, over the knoll in Hollow Gap and home past the Pine Lake falls.",
      path: logging,
      oppositeId: ID.loggingReverse,
      /**
       * - Fell Ramp: the punchy gravel climb out of the village up Hollow Fell's flank.
       * - Sawtooth Knoll: the second ramp, out of the clear-cut.
       * - Hollow Water Sprint: flat gravel along the lake.
       */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        const lg = rangeOf(legs, HR.logging);
        if (lg) {
          addClimb(out, route, [lg[0], lg[0] + 900], { id: "fell-ramp", name: "Fell Ramp" }, 25);
          addClimb(out, route, [lg[0] + 1300, lg[1]], { id: "sawtooth-knoll", name: "Sawtooth Knoll" }, 25);
        }
        const lt = rangeOf(legs, HR.lakeTrack);
        if (lt) addSprint(out, route, [lt[0], lt[0] + 0.6 * (lt[1] - lt[0])], { id: "hollow-water-sprint", name: "Hollow Water Sprint" });
        if (lt) addClimb(out, route, [lt[0] + 0.5 * (lt[1] - lt[0]), lt[1]], { id: "gap-knoll", name: "Gap Knoll" }, 25);
        return sorted(out);
      },
    },
    {
      id: ID.loggingReverse,
      name: "Logging Trail Reverse",
      description: "Past the falls and over Hollow Gap first, round Hollow Water, over Sawtooth Knoll from the lake, through the clear-cut and the sawmill and down Hollow Fell into the village.",
      path: (roads) => mirrorLegs(logging(roads)),
      oppositeId: ID.logging,
      reverse: true,
      /** Gap Knoll West, Sawtooth from the lake, the sawmill side of the Fell: from this direction's profile; the lake sprint mirrored. */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        const lt = rangeOf(legs, HR.lakeTrack);
        if (lt) addClimb(out, route, [lt[0], lt[0] + 0.45 * (lt[1] - lt[0])], { id: "gap-knoll-west", name: "Gap Knoll West" }, 25);
        const lg = rangeOf(legs, HR.logging);
        if (lg) {
          addClimb(out, route, [lg[0], lg[0] + 1500], { id: "sawtooth-west", name: "Sawtooth from the Lake" }, 25);
          addClimb(out, route, [lg[0] + 1500, lg[1]], { id: "sawmill-climb", name: "Sawmill Climb" }, 25);
        }
        return sorted(out);
      },
      mirrorSprints: [{ of: "hollow-water-sprint", id: "hollow-water-sprint-east", name: "Hollow Water Sprint East" }],
    },
    {
      id: ID.bridges,
      name: "Bridge to Bridge",
      description:
        "Cycloopia's two great crossings: from the foot road over the 3 km Hollowpine suspension bridge, through the pinewoods past the falls and Hollowpine village, over the stone arches of the Narrows Bridge to the volcano's west foot and home down Wildfoot Lane.",
      path: bridges,
      oppositeId: ID.bridgesReverse,
      /**
       * - Bridge Ramp: up the approach viaduct off the beach to the towers.
       * - Bridge Sprint: across the main span between the towers.
       * - Headland Drag: out of the village up onto the headland to the Narrows.
       */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        const br = rangeOf(legs, HR.bridge);
        if (br) {
          // Ridden from A: the ramp first, then the main span.
          addClimb(out, route, [br[0], br[0] + 1300], { id: "bridge-ramp", name: "Bridge Ramp" }, 20);
          addSprint(out, route, [br[0] + 1250, br[1] - 700], { id: "bridge-sprint", name: "Bridge Sprint" }, 0);
        }
        const pw = rangeOf(legs, HR.pinewood);
        if (pw) addClimb(out, route, [pw[1] - 900, pw[1]], { id: "headland-drag", name: "Headland Drag" }, 15);
        return sorted(out);
      },
    },
    {
      id: ID.bridgesReverse,
      name: "Bridge to Bridge Reverse",
      description: "Up Wildfoot Lane to the volcano's west foot, over the Narrows Bridge into Hollowpine village, through the pinewoods past the falls and home over the suspension bridge.",
      path: (roads) => mirrorLegs(bridges(roads)),
      oppositeId: ID.bridges,
      reverse: true,
      /** Wildfoot Climb (up the lane to Wf), Pinewood Rise (forest road towards Bridgehead Point); the span sprint mirrored. */
      segments: (route, legs) => {
        const out: SegmentDefinition[] = [];
        addClimb(out, route, rangeOf(legs, AR.link), { id: "wildfoot-climb", name: "Wildfoot Climb" }, 30);
        addClimb(out, route, rangeOf(legs, HR.pinewood), { id: "pinewood-rise", name: "Pinewood Rise" }, 12);
        return sorted(out);
      },
      mirrorSprints: [{ of: "bridge-sprint", id: "bridge-sprint-south", name: "Bridge Sprint South" }],
    },
  ];
}
