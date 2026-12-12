import type { World } from "../../../world/island";
import type { MainlandKitFactory } from "../../mainlandKits";
import { CRIT_COURSE, cityWaterSD, fillets } from "../../../world/cadenceLayout";
import { bridgeName } from "../../roadBridges";
import { CADENCE_JUNCTIONS, CADENCE_ROADS, CRIT_BRICK, DECK_Y, DOCKS, MARINA_MOUTH, QUAY_Y, SEA_WALL } from "../../../world/roads/cadence";
import { HARBOUR_HILL, MARINA } from "../../../world/terrain/cadence";
import type { PathXZ } from "../types";
import { harbourSteps, promenadeSteps } from "./waterfront";
import { hillSteps } from "./hill";
import { walkableOf, walkableReady } from "../../walkable";
import { CITY_MAX_H } from "./plan";
import { cityTileSteps } from "./city";
import { critSteps } from "./crit";
import { oldPortSteps, type CanalBridge } from "./oldport";
import { CITY_ZONE, TILE, tileCentre } from "./plan";
import { CITY_SEED, cityRoads } from "./cityRoads";
export { cityRoads };

/**
 * Port Cadence kits (registered from render/mainlandKits.ts with one line):
 * the city fabric in 500 m tiles, the crit dressing, the waterfront (sea
 * wall promenade, docks, marina + drawbridge, lido pier) and Harbour Hill.
 */

const SEED = CITY_SEED;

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
  // Crit dressing (anchored on the circuit's middle). Hay bales go on the real corners only (≥ 40° of turn).
  const corners = CRIT_COURSE.filter((_, k) => Math.abs(fillets(CRIT_COURSE)[k].turn) >= (40 * Math.PI) / 180);
  const cx = corners.reduce((a, c) => a + c[0], 0) / corners.length;
  const cz = corners.reduce((a, c) => a + c[1], 0) / corners.length;
  kits.push({
    id: "cadence-crit",
    at: { x: cx, z: cz },
    reach: 620,
    view: 1500,
    build: (ctx) =>
      critSteps(ctx, {
        roads: cityRoads(world),
        seed: SEED,
        crit: "cadence-crit",
        corners,
        finish: { x: CADENCE_JUNCTIONS.critFinish[0], z: CADENCE_JUNCTIONS.critFinish[1] },
        // The Cathedral climb's brick setts (ridden as cobbles: world/roads/cadence.ts).
        cobbles: [CRIT_BRICK],
        cobbleTint: "#d98a6a",
        name: "Port Cadence Crit",
      }),
  });
  // The Vieux Port: quay walls, lighthouse, boats, and stone bridges in place of the generic decks over the canal and basin.
  const spans = cityBridges(world);
  kits.push({
    id: "cadence-oldport",
    at: { x: 9200, z: -7450 },
    reach: 760,
    view: 2600,
    hides: spans.map((b) => b.name),
    build: (ctx) => oldPortSteps(ctx, { seed: SEED + 11, bridges: spans }),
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
      afterCityWalk(world, HARBOUR_HILL, HARBOUR_HILL.r, () => hillSteps(ctx, {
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
      })),
  });
  return kits;
}

/** Run a kit's build once the city's pavement it stands on is planned (render/walkable.ts). */
function* afterCityWalk<T>(world: World, at: { x: number; z: number }, r: number, build: () => Generator<void, T, void>): Generator<void, T, void> {
  walkableOf(world);
  yield* walkableReady(at.x, at.z, r);
  return yield* build();
}

/** Bridge spans over the city's water (canal + basin), with a few metres of approach either side for the abutments. */
function cityBridges(world: World): CanalBridge[] {
  const out: CanalBridge[] = [];
  for (const e of world.roads.edges) {
    if (e.hidden) continue;
    const L = e.line;
    e.bridges.forEach(([s0, s1], k) => {
      const mid = Math.min(L.count - 1, Math.round((s0 + s1) / 2 / L.step));
      if (cityWaterSD(L.xs[mid], L.zs[mid]) > 4) return;
      const i0 = Math.max(0, Math.floor((s0 - 6) / L.step));
      const i1 = Math.min(L.count - 1, Math.ceil((s1 + 6) / L.step));
      const path: CanalBridge["path"] = [];
      for (let i = i0; i <= i1; i++) path.push({ x: L.xs[i], y: L.ys[i], z: L.zs[i] });
      out.push({ name: bridgeName(e.id, k), path, half: e.style.half });
    });
  }
  return out;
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
