import type { XZ } from "../mainlandLayout";
import { MAINLAND_ROADS } from "../mainlandRoads";
import type { RoadSection, RouteRoadSpec } from "../routeRoads";
import { ashcrownPlan, LINK_END, PART, SUMMIT, WF } from "./ashcrownPlan";
import { NODE } from "../mainlandLayout";

/**
 * Mount Ashcrown's roads (plan: world/roads/ashcrownPlan.ts; ground:
 * world/terrain/ashcrown.ts), as one route-road chain:
 *
 *  V ──climb── KOM ──plateau── summit ──back road── Wf ──link── Hollowpine road
 *
 *  - The Ashcrown Climb: from V (south foot) a long traverse east across the
 *    south flank and the lava field, a stack of ten hairpins up the east
 *    flank, a balcony sweep round the north side, nine more hairpins up the
 *    north-west flank and a last ramp to the KOM line (~16 km at ~8.6%,
 *    legs ≤ 12%, hairpins ≤ 7.5%).
 *  - The plateau (the climb's last section): ~550 m of near-level sweeping
 *    road past the crater viewpoint and the summit buildings, joining the
 *    back road tangentially in plan and grade.
 *  - The back road: narrower and steeper (≤ 14.5%), a ladder of tight
 *    hairpins down the scree under the rim, a wider one through the forest of
 *    the west flank, out to Wf (~12 km).
 *  - Wildfoot Lane (the Wf link): Wf to the Hollowpine road. Once provisional,
 *    kept now the Hollowpine Narrows Bridge tees on at Wf (world/roads/
 *    hollowpine.ts) — it is the way home from Wf that doesn't cross the summit.
 *
 * Every hairpin leg is its own section (cut at the hairpin apexes): the road
 * graph grades the ground per edge from its nearest centreline sample, and
 * stacked legs of one edge would fight over the ground between them.
 *
 * Node degrees: V gets its fourth road (west road through + river-valley road
 * + climb: even); the summit is a section joint (degree 2); Wf is 3 (back
 * road → lane through, the Narrows Bridge tee) and the lane's tee on the
 * Hollowpine road is 3 — the north-west's one odd pair, the lane's two ends.
 */

export const ASHCROWN_ROADS = {
  chain: "ashcrown-road",
  /** Section ids are `${climb}-NN` / `${back}-NN` (NN from 00 at the bottom of the climb / the summit). */
  climb: "ashcrown-climb",
  back: "ashcrown-back",
  link: "wf-link",
} as const;

/** Route ids (definitions: world/routes/ashcrown.ts). */
export const ASHCROWN_ROUTE_IDS = {
  ascent: "ashcrown-ascent",
  ascentReverse: "ashcrown-ascent-reverse",
  loop: "ashcrown-loop",
  loopReverse: "ashcrown-loop-reverse",
} as const;

/** Places the routes refer to. */
export const ASHCROWN_PLACES = {
  V: NODE.V as XZ,
  summit: SUMMIT,
  wf: WF,
  linkEnd: LINK_END,
};

/** Spacing (m) of the via points handed to the road builder (it splines through them). */
const VIA_STEP = 8;
/** Plan vertices skipped at each attached end (the builder adds its own straight lead). */
const END_SKIP = 18;

export function ashcrownRoadSpecs(): RouteRoadSpec[] {
  const plan = ashcrownPlan();
  const n = plan.xs.length;
  const L = plan.cum[n - 1];
  // Cut points: hairpin apexes, the KOM line, the summit joint and Wf.
  const cuts = new Set<number>([...plan.hairpins.map((h) => h.apex), plan.kom, plan.summit, plan.wf]);
  const via: XZ[] = [];
  const sections: RoadSection[] = [];
  let next = 0;
  const nearPin = (i: number) => {
    for (let j = Math.max(0, i - 8); j <= Math.min(n - 1, i + 8); j += 1) if (plan.hairpin[j]) return true;
    return false;
  };
  const counters = [0, 0, 0];
  for (let i = 0; i < n; i += 1) {
    const s = plan.cum[i];
    if (s < END_SKIP || s > L - END_SKIP) continue;
    const cut = cuts.has(i);
    if (s >= next || cut) {
      via.push([plan.xs[i], plan.zs[i]]);
      // Every plan vertex round the hairpins (the spline holds their radius), sparser elsewhere.
      next = s + (nearPin(i) ? 0 : VIA_STEP);
    }
    if (cut) {
      const part = plan.part[i];
      const k = counters[part]++;
      sections.push({ ...sectionStyle(part, k), to: via.length - 1 });
    }
  }
  sections.push({ ...sectionStyle(PART.link, 0) });
  return [
    {
      id: ASHCROWN_ROADS.chain,
      name: "Ashcrown Road",
      style: "route",
      from: { edge: MAINLAND_ROADS.west, at: NODE.V },
      to: { edge: MAINLAND_ROADS.west, at: LINK_END },
      via,
      sections,
      // The ground is already graded to the design profile (world/terrain/ashcrown.ts): follow it closely.
      minElevation: 3,
      maxGrade: 0.15,
      smoothing: 16,
      lead: 16,
    },
  ];
}

function sectionStyle(part: number, k: number): Omit<RoadSection, "to"> {
  const nn = String(k).padStart(2, "0");
  if (part === PART.climb) return { id: `${ASHCROWN_ROADS.climb}-${nn}`, name: "Ashcrown Climb", style: "route" };
  if (part === PART.back) return { id: `${ASHCROWN_ROADS.back}-${nn}`, name: "Ashcrown Back Road", style: "lane" };
  // Kept as a real road now the Narrows Bridge lands at Wf (world/roads/hollowpine.ts): it is the way home from Wf without the summit.
  return { id: ASHCROWN_ROADS.link, name: "Wildfoot Lane", style: "lane" };
}

/** Section ids of the climb (bottom → summit) and the back road (summit → Wf). */
export function ashcrownSectionIds() {
  const specs = ashcrownRoadSpecs()[0].sections!;
  return {
    climb: specs.filter((s) => s.id.startsWith(ASHCROWN_ROADS.climb)).map((s) => s.id),
    back: specs.filter((s) => s.id.startsWith(ASHCROWN_ROADS.back)).map((s) => s.id),
  };
}
