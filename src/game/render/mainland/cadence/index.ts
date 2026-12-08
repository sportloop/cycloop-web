import type { World } from "../../../world/island";
import type { MainlandKitFactory } from "../../mainlandKits";
import { CRIT_CORNERS } from "../../../world/mainlandLayout";
import { CADENCE_JUNCTIONS, CADENCE_ROADS, DECK_Y, DOCKS, MARINA_MOUTH, QUAY_Y, SEA_WALL } from "../../../world/roads/cadence";
import { HARBOUR_HILL, MARINA } from "../../../world/terrain/cadence";
import type { PathXZ } from "../types";
import { harbourSteps, promenadeSteps } from "./waterfront";
import { hillSteps } from "./hill";
import { CITY_MAX_H } from "./plan";
import { cityTileSteps } from "./city";
import { critSteps } from "./crit";
import { CITY_ZONE, TILE, tileCentre, type CityRoad } from "./plan";

/**
 * Port Cadence kits (registered from render/mainlandKits.ts with one line):
 * the city fabric in 500 m tiles, the crit dressing, the waterfront (sea
 * wall promenade, docks, marina + drawbridge, lido pier) and Harbour Hill.
 */

const SEED = 88_404;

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

export function cadenceKits(world: World): MainlandKitFactory[] {
  const kits: MainlandKitFactory[] = [];
  const Z = CITY_ZONE;
  for (let tx = Math.floor(Z.x0 / TILE); tx <= Math.floor(Z.x1 / TILE); tx++) {
    for (let tz = Math.floor(Z.z0 / TILE); tz <= Math.floor(Z.z1 / TILE); tz++) {
      const tile = `${tx},${tz}`;
      const at = tileCentre(tile);
      kits.push({
        id: `cadence-city:${tile}`,
        at,
        reach: TILE * 0.72,
        view: 2600,
        build: (ctx) => cityTileSteps(ctx, { tile, roads: cityRoads(world), seed: SEED }),
      });
    }
  }
  // Crit dressing (anchored on the circuit's middle).
  const corners = CRIT_CORNERS;
  const cx = corners.reduce((a, c) => a + c[0], 0) / corners.length;
  const cz = corners.reduce((a, c) => a + c[1], 0) / corners.length;
  const [B, C] = [corners[1], corners[2]];
  kits.push({
    id: "cadence-crit",
    at: { x: cx, z: cz },
    reach: 560,
    view: 1500,
    build: (ctx) =>
      critSteps(ctx, {
        roads: cityRoads(world),
        seed: SEED,
        crit: "cadence-crit",
        corners,
        finish: { x: CADENCE_JUNCTIONS.critFinish[0], z: CADENCE_JUNCTIONS.critFinish[1] },
        // The cobbled east street (B → C), clear of the corners.
        cobbles: [
          [
            [B[0], B[1] + 26],
            [C[0], C[1] - 22],
          ],
        ],
        name: "Port Cadence Crit",
      }),
  });
  // Waterfront: the sea-wall esplanade + Lido pier, and the harbour (docks, marina, drawbridge).
  const prom = edgePath(world, CADENCE_ROADS.promenade);
  const pier = edgePath(world, "cadence-lido-pier-deck");
  kits.push({
    id: "cadence-promenade",
    at: { x: SEA_WALL.x - 10, z: (SEA_WALL.z0 + SEA_WALL.z1) / 2 },
    reach: 720,
    view: 2200,
    build: (ctx) =>
      promenadeSteps(ctx, {
        road: prom,
        half: edgeHalf(world, CADENCE_ROADS.promenade),
        wall: SEA_WALL,
        quayY: QUAY_Y,
        pier,
        pierZ: [CADENCE_JUNCTIONS.velodromeIn[1], CADENCE_JUNCTIONS.velodromeOut[1]],
        seed: SEED + 3,
      }),
  });
  kits.push({
    id: "cadence-harbour",
    at: { x: (DOCKS.x0 + DOCKS.x1) / 2, z: (DOCKS.z0 + MARINA.z1) / 2 },
    reach: 480,
    view: 3000,
    build: (ctx) =>
      harbourSteps(ctx, {
        docks: DOCKS,
        marina: MARINA,
        mouth: MARINA_MOUTH,
        wallX: SEA_WALL.x,
        quayY: QUAY_Y,
        deckY: DECK_Y,
        bridge: edgePath(world, CADENCE_ROADS.drawbridge),
        half: edgeHalf(world, CADENCE_ROADS.drawbridge),
        dockRoad: edgePath(world, CADENCE_ROADS.docks),
        seed: SEED + 4,
      }),
  });
  // Harbour Hill suburb + Belvédère.
  kits.push({
    id: "cadence-hill",
    at: { x: HARBOUR_HILL.x, z: HARBOUR_HILL.z },
    reach: HARBOUR_HILL.r,
    view: 2600,
    build: (ctx) =>
      hillSteps(ctx, {
        centre: { x: HARBOUR_HILL.x, z: HARBOUR_HILL.z },
        radius: HARBOUR_HILL.r,
        roads: [
          { path: edgePath(world, CADENCE_ROADS.hillClimb), half: edgeHalf(world, CADENCE_ROADS.hillClimb), lamps: true },
          { path: edgePath(world, CADENCE_ROADS.hillDescent), half: edgeHalf(world, CADENCE_ROADS.hillDescent), lamps: true },
          { path: edgePath(world, CADENCE_ROADS.docks), half: edgeHalf(world, CADENCE_ROADS.docks), lamps: false },
        ],
        // The Belvédère sits on the knoll top, just north of the road's summit.
        summit: { x: HARBOUR_HILL.x, z: HARBOUR_HILL.z - 4 },
        minY: CITY_MAX_H + 0.5,
        seed: SEED + 9,
      }),
  });
  return kits;
}

/** An edge's centreline as a PathXZ (with the riding ys). */
function edgePath(world: World, id: string): PathXZ {
  const e = world.roads.edges.find((q) => q.id === id);
  if (!e) return [];
  const out: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < e.line.count; i++) out.push({ x: e.line.xs[i], y: e.line.ys[i], z: e.line.zs[i] });
  return out;
}

function edgeHalf(world: World, id: string) {
  return world.roads.edges.find((q) => q.id === id)?.style.half ?? 4;
}
