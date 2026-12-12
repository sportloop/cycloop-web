import type { World } from "./island";
import type { RoadEdge } from "./roadNetwork";
import { HOLLOWPINE_ROADS } from "./roads/hollowpine";
import { spokesBridges } from "./roads/spokes";

/**
 * What stands beside a road where it is carried on a bridge deck (edge
 * `bridges` spans): spectators, gantry legs, flags and billboards must not
 * take the ground height there (it is the water / valley far below) nor
 * stand inside a parapet. Decks with a raised footway declare it here (the
 * kit that draws the deck uses the same numbers); everywhere else on a deck
 * there is no footing beside the carriageway.
 */

export type Footway = {
  /** Lateral offsets (m from the centreline) of the footway's kerb and outer edge (railing). */
  inner: number;
  outer: number;
  /** Footway top above the road surface (m). */
  top: number;
};

/** The suspension bridge's walkways (render/mainland/hollowpine/bridges.ts draws them). */
export const SUSPENSION_FOOTWAY: Footway = { inner: 5.2, outer: 7.4, top: 0.18 };

const FOOTWAYS: Record<string, Footway> = {
  [HOLLOWPINE_ROADS.bridge]: SUSPENSION_FOOTWAY,
};

/** Granite parapets (Spokes stone bridges, the Narrows): inner face this far outside the road's half width, thickness, coping top over the road. */
export const STONE_PARAPET = { inset: 0.35, width: 0.55, top: 1.26 };

let parapetEdges: Set<string> | null = null;
const parapetOf = (e: RoadEdge): Footway | null => {
  parapetEdges ??= new Set([HOLLOWPINE_ROADS.narrows, ...spokesBridges().filter((b) => b.kind === "stone").map((b) => b.edge)]);
  if (!parapetEdges.has(e.id)) return null;
  const inner = e.style.half + STONE_PARAPET.inset;
  return { inner, outer: inner + STONE_PARAPET.width, top: STONE_PARAPET.top };
};

const edgeMaps = new WeakMap<World, Map<string, RoadEdge>>();
function edgeById(world: World, id: string) {
  let m = edgeMaps.get(world);
  if (!m) {
    m = new Map(world.roads.edges.map((e) => [e.id, e]));
    edgeMaps.set(world, m);
  }
  return m.get(id);
}

/** Within this far (m) of a deck span's end the deck rules still apply (abutments, joints). */
const END_MARGIN = 4;

/** The deck under route `routeId` at distance `d`, or null on the ground. */
export function bridgeDeckAt(world: World, routeId: string, d: number): { edge: string; footway: Footway | null; parapet: Footway | null } | null {
  const at = world.toEdge(routeId, d);
  if (!at) return null;
  const e = edgeById(world, at.edge);
  if (!e || e.hidden || !e.bridges.some(([a, b]) => at.s > a - END_MARGIN && at.s < b + END_MARGIN)) return null;
  return { edge: e.id, footway: FOOTWAYS[e.id] ?? null, parapet: parapetOf(e) };
}

/**
 * Where a gantry's legs stand on a deck: mid-footway on its top, else on the
 * parapet coping; null off any deck (or on a deck with neither: the legs
 * stand beside it as on the ground).
 */
export function deckLegFooting(world: World, routeId: string, d: number): { lat: number; y: number } | null {
  const deck = bridgeDeckAt(world, routeId, d);
  const f = deck?.footway ?? deck?.parapet;
  return f ? { lat: (f.inner + f.outer) / 2, y: f.top } : null;
}
