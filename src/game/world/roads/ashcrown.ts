import type { XZ } from "../mainlandLayout";
import { MAINLAND_ROADS } from "../mainlandRoads";
import { STYLE_HALF, type RoadSection, type RouteRoadSpec } from "../routeRoads";
import { ashcrownLedgeAt, ashcrownPlan, LINK_END, PART, spanSurface, SUMMIT, WF, type AshcrownSpan } from "./ashcrownPlan";
import { NODE } from "../mainlandLayout";
import { mainlandPadded } from "../mainland";
import { ashcrownWater } from "../terrain/ashcrown";

/**
 * Mount Ashcrown's roads (plan: world/roads/ashcrownPlan.ts; ground:
 * world/terrain/ashcrown.ts), as one route-road chain:
 *
 *  V ──climb── KOM ──plateau── summit ──back road── Wf ──link── Hollowpine road
 *
 *  - The Ashcrown Climb: from V (south foot) ~17 km at ~8% in eight acts
 *    (world/roads/ashcrownPlan.ts ACT): the orchard road, the torrent gorge
 *    (Ashfall Bridge, then under the Ashfall Force), the lava cutting, six
 *    forest hairpins, the alpine meadow, the Ridge Tunnel (out into the
 *    snow), the north balcony (the Ravine Arch, avalanche galleries, a dip)
 *    and the Wall's five hairpins to the KOM line.
 *  - The plateau (the climb's last section): ~500 m of near-level sweeping
 *    road past the crater viewpoint and the summit buildings, joining the
 *    back road tangentially in plan and grade.
 *  - The back road: narrower and steeper (≤ 14.5%): sweepers down the snow
 *    bowl, six hairpins down the west-face cliff, long forest sweepers out to
 *    Wf (~15 km).
 *  - Wildfoot Lane (the Wf link): Wf to the Hollowpine road. Once provisional,
 *    kept now the Hollowpine Narrows Bridge tees on at Wf (world/roads/
 *    hollowpine.ts) — it is the way home from Wf that doesn't cross the summit.
 *
 * The road rides its design profile exactly (`surfaceAt`); the ground is
 * benched to it (world/terrain/ashcrown.ts). The bridges and the tunnel are
 * their own sections (style bridge-stone / `tunnel`), their kits in
 * render/mainland/ashcrown/structures.ts.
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
  // Cut points: hairpin apexes, the KOM line, the summit joint, Wf, and both ends of every bridge / the tunnel.
  const structures = plan.spans.filter((p) => p.kind === "bridge" || p.kind === "tunnel");
  const cuts = new Set<number>([...plan.hairpins.map((h) => h.apex), plan.kom, plan.summit, plan.wf, ...structures.flatMap((p) => [p.i0, p.i1])]);
  const via: XZ[] = [];
  const sections: RoadSection[] = [];
  let next = 0;
  const nearPin = (i: number) => {
    for (let j = Math.max(0, i - 8); j <= Math.min(n - 1, i + 8); j += 1) if (plan.hairpin[j]) return true;
    return false;
  };
  const counters = [0, 0, 0];
  /** The structure a section ending at vertex `i` covers (it started at the structure's first vertex). */
  const structureEndingAt = (i: number) => structures.find((p) => p.i1 === i);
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
      sections.push({ ...sectionStyle(part, k, structureEndingAt(i)), to: via.length - 1 });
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
      // The road rides the design profile itself (the ground is benched to it; on the bridges there is no ground under it).
      surfaceAt: spanSurface,
      // …and eases on to it from the junction mouths at V and on the Hollowpine road (no step where the pinning starts).
      surfaceEase: 80,
    benched: true,
      // The Ashfall Force's gorge under the road (the pool beside it): a bridge span (render/mainland/ashcrown/structures.ts dresses it).
      waterAt: forceWaterAt,
      // The tunnel, its portal cuttings and the lava cutting: retained walls, not batters.
      ledgeAt: ashcrownLedgeAt,
    },
  ];
}

/**
 * `RouteRoadSpec.waterAt` for the climb's crossing below the Ashfall Force:
 * a notional level 2 m under the road within 22 m of the crossing (the road
 * builder bridges wherever the ground is below it), else null.
 */
function forceWaterAt(x: number, z: number): number | null {
  const c = forceCrossing();
  if (!c || (x - c.x) ** 2 + (z - c.z) ** 2 > 22 * 22) return null;
  const y = spanSurface(x, z);
  return y === null ? null : y - 2;
}

let crossing: { x: number; z: number } | null | undefined;
/** Where the climb crosses the torrent below the Force (world). */
export function forceCrossing(): { x: number; z: number } | null {
  if (crossing !== undefined) return crossing;
  const W = ashcrownWater(mainlandPadded);
  const L = W.torrent;
  const s = W.force.cross;
  let i = 0;
  while (i + 2 < L.xs.length && L.cum[i + 1] < s) i += 1;
  const t = Math.min(1, Math.max(0, (s - L.cum[i]) / Math.max(1e-6, L.cum[i + 1] - L.cum[i])));
  crossing = { x: L.xs[i] + (L.xs[i + 1] - L.xs[i]) * t, z: L.zs[i] + (L.zs[i + 1] - L.zs[i]) * t };
  return crossing;
}

function sectionStyle(part: number, k: number, structure?: AshcrownSpan): Omit<RoadSection, "to"> {
  const nn = String(k).padStart(2, "0");
  if (part === PART.climb) {
    const id = `${ASHCROWN_ROADS.climb}-${nn}`;
    // Stone bridges (render/mainland/ashcrown builds them and hides the generic deck).
    if (structure?.kind === "bridge") return { id, name: structure.id === "torrent-bridge" ? "Ashfall Bridge" : "Ravine Arch", style: "bridge-stone" };
    if (structure?.kind === "tunnel") return { id, name: "Ridge Tunnel", style: "route", tunnel: true };
    return { id, name: "Ashcrown Climb", style: "route" };
  }
  // The back road is narrower: its first section eases in from the plateau's width (no step in the edges at the summit joint).
  if (part === PART.back) return { id: `${ASHCROWN_ROADS.back}-${nn}`, name: "Ashcrown Back Road", style: "lane", taperFrom: k === 0 ? STYLE_HALF.route : undefined };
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
