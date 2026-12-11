import type { RoadSection } from "../routeRoads";
import { ISLETS, SHORE_E, SHORE_F, isletK, type Islet, type XZ } from "../terrain/spokes";

/**
 * The Spokes' roads (pure data). They are the coast road's eastern end: the
 * coast chain (world/mainlandRoads.ts) runs B → D → E, then — instead of the
 * old provisional E–F link along the mainland shore — out over the islets
 * and back to Port Cadence's crit (F):
 *
 *   E ─ Spokes Road ─ Hub Bridge (stone, ~0.6 km) ─ Hubholm ─ Lacewing Bridge
 *   (timber, ~0.3 km) ─ Lacewing Isle ─ Truer's Bridge (timber) ─ Truer's Rock
 *   ─ Rimhead Bridge (timber) ─ Rimhead (lighthouse) ─ The Long Spoke (stone,
 *   ~0.75 km) ─ Cadence Coast Road ─ F (crit south).
 *
 * Every bridge is a straight span between abutments a few metres inside the
 * shore; the islet lanes bend across the crowns between them. Decks are
 * ordinary chain sections (styles bridge-stone / bridge-wood: rideable road
 * edges, no terrain grading under them); `spokesDeckAt` lifts the profile to
 * the deck level over the water. The dressing kit (render/mainland/spokes)
 * hides the generic bridge meshes and builds the arches / trestles itself.
 *
 * Graph: the chain passes straight through E (degree 2: south coast road in,
 * Spokes Road out) and still ends at F's crit-south tee (F stays 4: crit ×2,
 * West Road, coast chain). The islets add only degree-2 section joins.
 */

export const SPOKES_ROADS = {
  approach: "spokes-road",
  hubBridge: "spokes-hub-bridge",
  hubholm: "spokes-hubholm",
  lacewingBridge: "spokes-lacewing-bridge",
  lacewing: "spokes-lacewing",
  truersBridge: "spokes-truers-bridge",
  truers: "spokes-truers",
  rimheadBridge: "spokes-rimhead-bridge",
  rimhead: "spokes-rimhead",
  longSpoke: "spokes-long-spoke",
  /** Kept from the old provisional link: Rimhead landfall → the crit (now a real road). */
  cadenceCoast: "cadence-coast-road",
} as const;
const R = SPOKES_ROADS;

/** Deck levels above the sea (m). */
export const WOOD_DECK = 6.2;
export const STONE_DECK = 9.4;

export type SpokesBridge = {
  /** Edge id (a chain section) and its name. */
  edge: string;
  name: string;
  kind: "stone" | "wood";
  /** Abutments (world XZ), in chain order. */
  a: XZ;
  b: XZ;
  deck: number;
};

/** Where the line from islet `i`'s centre towards `to` crosses its shore bluff (k = `k`). */
function shorePoint(i: Islet, to: XZ, k = 0.95): XZ {
  const dx = to[0] - i.x;
  const dz = to[1] - i.z;
  const L = Math.hypot(dx, dz);
  let s = 0;
  while (s < L && isletK(i, i.x + (dx / L) * s, i.z + (dz / L) * s).k < k) s += 2;
  return [i.x + (dx / L) * s, i.z + (dz / L) * s];
}

const towards = (a: XZ, b: XZ, d: number): XZ => {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [a[0] + ((b[0] - a[0]) / L) * d, a[1] + ((b[1] - a[1]) / L) * d];
};

/** Lateral lane offsets across each islet (m, + = right of travel): the lanes skirt the chapel, huts, lighthouse. */
const LANE_BEND = [18, -26, 22, -16];

const BRIDGE_NAMES: [string, string, "stone" | "wood"][] = [
  [R.hubBridge, "Hub Bridge", "stone"],
  [R.lacewingBridge, "Lacewing Bridge", "wood"],
  [R.truersBridge, "Truer's Bridge", "wood"],
  [R.rimheadBridge, "Rimhead Bridge", "wood"],
  [R.longSpoke, "The Long Spoke", "stone"],
];

let bridges: SpokesBridge[] | null = null;
/** The five crossings, E → F. */
export function spokesBridges(): SpokesBridge[] {
  if (bridges) return bridges;
  const ends: XZ[] = [SHORE_E, ...ISLETS.map((i): XZ => [i.x, i.z]), SHORE_F];
  const out: SpokesBridge[] = [];
  for (let k = 0; k + 1 < ends.length; k += 1) {
    const from = ends[k];
    const to = ends[k + 1];
    // Land ends: ~12 m inland of the waterline; islet ends: just inside the bluff.
    const a = k === 0 ? towards(SHORE_E, to, -12) : shorePoint(ISLETS[k - 1], to, 0.93);
    const b = k + 1 === ends.length - 1 ? towards(SHORE_F, from, -12) : shorePoint(ISLETS[k], from, 0.93);
    const [edge, name, kind] = BRIDGE_NAMES[k];
    out.push({ edge, name, kind, a, b, deck: kind === "stone" ? STONE_DECK : WOOD_DECK });
  }
  bridges = out;
  return out;
}

/** Deck floor (m) over a Spokes bridge span (−∞ elsewhere): the coast chain's `minAt`. */
export function spokesDeckAt(x: number, z: number): number {
  if (x < 6800 || x > 9800 || z < -5050 || z > -2300) return -Infinity;
  for (const br of spokesBridges()) {
    const dx = br.b[0] - br.a[0];
    const dz = br.b[1] - br.a[1];
    const L = Math.hypot(dx, dz);
    const along = ((x - br.a[0]) * dx + (z - br.a[1]) * dz) / L;
    if (along < -6 || along > L + 6) continue;
    const lat = Math.abs((x - br.a[0]) * -dz + (z - br.a[1]) * dx) / L;
    if (lat < 16) return br.deck;
  }
  return -Infinity;
}

/** Landfall south of Port Cadence → the crit's south tee (world XZ, excluding the tee). */
const CADENCE_COAST_VIA: XZ[] = [
  [9420, -5330],
  [9255, -5800],
  [9040, -6260],
  [8946, -6700],
];

/**
 * The chain's via points after E and its sections. `base` is E's index in
 * the coast chain's `via` (the points returned here follow it).
 */
export function spokesChain(base: number): { via: XZ[]; sections: RoadSection[] } {
  const B = spokesBridges();
  const via: XZ[] = [];
  const sections: RoadSection[] = [];
  const mark = (id: string, name: string, style: RoadSection["style"]) => sections.push({ id, name, style, to: base + via.length });
  const bridge = (br: SpokesBridge) => {
    // Straight: a lead point on land, the abutment, points every ~110 m, the far abutment, a lead on.
    const L = Math.hypot(br.b[0] - br.a[0], br.b[1] - br.a[1]);
    via.push(towards(br.a, br.b, -24), br.a);
    mark(sectionBefore(br), sectionName(br), sectionStyle(br));
    const n = Math.max(1, Math.round(L / 110));
    for (let j = 1; j < n; j += 1) via.push(towards(br.a, br.b, (L * j) / n));
    via.push(br.b);
    mark(br.edge, br.name, br.kind === "stone" ? "bridge-stone" : "bridge-wood");
    via.push(towards(br.b, br.a, -24));
  };
  // Section that ends where bridge `br` starts (the road before it).
  const before: Record<string, [string, string, RoadSection["style"]]> = {
    [R.hubBridge]: [R.approach, "Spokes Road", "lane"],
    [R.lacewingBridge]: [R.hubholm, "Hubholm", "lane"],
    [R.truersBridge]: [R.lacewing, "Lacewing Isle", "lane"],
    [R.rimheadBridge]: [R.truers, "Truer's Rock", "lane"],
    [R.longSpoke]: [R.rimhead, "Rimhead", "lane"],
  };
  const sectionBefore = (br: SpokesBridge) => before[br.edge][0];
  const sectionName = (br: SpokesBridge) => before[br.edge][1];
  const sectionStyle = (br: SpokesBridge) => before[br.edge][2];

  B.forEach((br, k) => {
    if (k > 0) {
      // Across islet k−1: bend round its crown between the two bridges' lead points.
      const i = ISLETS[k - 1];
      const prev = via[via.length - 1];
      const next = towards(br.a, br.b, -24);
      const mx = (prev[0] + next[0]) / 2 * 0.5 + i.x * 0.5;
      const mz = (prev[1] + next[1]) / 2 * 0.5 + i.z * 0.5;
      const dx = next[0] - prev[0];
      const dz = next[1] - prev[1];
      const l = Math.hypot(dx, dz) || 1;
      const o = LANE_BEND[k - 1];
      via.push([mx - (dz / l) * o, mz + (dx / l) * o]);
    }
    bridge(br);
  });
  via.push(...CADENCE_COAST_VIA);
  sections.push({ id: R.cadenceCoast, name: "Cadence Coast Road", style: "route" });
  return { via, sections };
}
