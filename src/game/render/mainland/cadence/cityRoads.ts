import type { World } from "../../../world/island";
import { CADENCE_ROADS } from "../../../world/roads/cadence";
import { CITY_ZONE, type CityRoad } from "./plan";

/** Port Cadence's seed (city plan, kits). */
export const CITY_SEED = 88_404;


/** Pavement widths by road (m each side). */
const WALKS: Record<string, number> = {
  "cadence-crit": 6,
  [CADENCE_ROADS.boulevard]: 7,
  [CADENCE_ROADS.stadiumBoulevard]: 8,
  [CADENCE_ROADS.promenade]: 6,
};

let roadCache: { world: World; roads: CityRoad[] } | null = null;

/** The rideable roads through the city (non-hidden edges touching the city zone). */
export function cityRoads(world: World): CityRoad[] {
  if (roadCache?.world === world) return roadCache.roads;
  const roads: CityRoad[] = [];
  const Z = CITY_ZONE;
  for (const e of world.roads.edges) {
    if (e.hidden) continue;
    const L = e.line;
    let touches = false;
    for (let i = 0; i < L.count; i += 4) {
      if (L.xs[i] > Z.x0 - 60 && L.xs[i] < Z.x1 + 60 && L.zs[i] > Z.z0 - 60 && L.zs[i] < Z.z1 + 60) {
        touches = true;
        break;
      }
    }
    if (!touches || e.id === "cadence-lido-pier-deck") continue;
    const n = L.count + (L.closed ? 1 : 0);
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    const zs = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const j = i % L.count;
      xs[i] = L.xs[j];
      ys[i] = L.ys[j];
      zs[i] = L.zs[j];
    }
    roads.push({
      id: e.id,
      xs,
      ys,
      zs,
      half: e.style.half,
      walk: WALKS[e.id] ?? 4.5,
      closed: L.closed,
      // The promenade only has the town on its right (west); the sea is on the left.
      side: e.id === CADENCE_ROADS.promenade ? 1 : undefined,
    });
  }
  roadCache = { world, roads };
  return roads;
}

