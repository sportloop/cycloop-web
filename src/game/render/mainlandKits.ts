import { WORLD_SIZE, type World } from "../world/island";
import { RIVER_LENGTH, RIVER_LINE, TUNNEL_PORTAL_IN, channelHalf, getRailway, riverAt, riverWaterAt } from "../world/mainland";
import { CITY, STRAND, TOWN } from "../world/mainlandLayout";
import { MAINLAND_ROADS as MR } from "../world/mainlandRoads";
import { getMainlandSites, type MainlandSites } from "../world/mainlandSites";
import type { RoadEdge, RoadNetwork } from "../world/roadNetwork";
import type { SignagePlan } from "../world/signage";
import type { SegmentDefinition } from "../core/segments";
import { castleClimbSteps, marketTownSteps, type KitLamp } from "./mainland/castle";
import { buildHotSprings, lavaFieldSteps, buildRailTrack, buildRailTunnelPortal, railwayViaductSteps, buildVineyardTerraces, buildWindFarm, buildWinery } from "./mainland/foothills";
import { airfieldSteps, buildLevelCrossing, buildStadium, buildStradeDressing, type VillageStyle } from "./mainland/plateau";
import { villageSteps } from "./mainland/plateau/village";
import { expectWalkable } from "./walkable";
import { buildBridge, buildWatermill, buildWeir, planTowpath, riverSteps, towpathSteps } from "./mainland/river";
import { buildSegmentFurniture, signageSteps } from "./mainland/signage";
import { causewayKit } from "./mainland/causeway";
import { featureKitFactories, featureRiverClear } from "./mainland/features";
import { crossingSchedule, gapsFieldKits, gapsRailwayKits } from "./mainland/gaps";
import { AIRFIELD_ROAD_OFFSET } from "../world/roads/gaps";
import { GRAND_TOUR_ROADS } from "../world/roads/grandTour";
import { velodrome } from "../world/roads/cadence";
import { cadenceKits } from "./mainland/cadence";
import { ashcrownKitFactories } from "./mainland/ashcrown";
import { spokesKitFactories } from "./mainland/spokes";
import { hollowpineKitFactories } from "./mainland/hollowpine";
import type { KitSteps } from "./mainland/steps";
import { mainlandSignagePlan, mainlandSignagePlanSteps } from "./workers/signagePlan";
import { streamWorkers } from "./workers/pool";
import type { KitBuild, SiteContext } from "./mainland/types";
import { bridgeName } from "./roadBridges";
import { guarded, roadDistanceOf, trimmed } from "./roadClearance";
import { uniqueSegments } from "./event/plan";

/**
 * Every mainland feature kit, placed from the world's site descriptors
 * (world/mainlandSites.ts) and road graph. `mainlandScene.ts` builds them
 * lazily as the camera approaches (`at` + `reach` + `view`) and hides them
 * beyond their draw distance.
 */

type P3 = { x: number; y: number; z: number };

export type MainlandKitFactory = {
  id: string;
  /**
   * The kit. May be sliced: return a generator (mainland/steps.ts) that
   * yields between bounded pieces of work and returns the KitBuild — the
   * scene then runs it a few ms per frame instead of in one go.
   */
  build: (ctx: SiteContext) => KitBuild | KitSteps<KitBuild>;
  /** Anchor (world XZ) and extent (m) — omitted: the whole mainland (always drawn once near it). */
  at?: { x: number; z: number };
  reach?: number;
  /** Draw distance beyond `reach` (m). */
  view?: number;
  /** Generic bridge meshes (`bridge:<edge>:<i>`) this kit replaces (shown again while the kit is hidden). */
  hides?: string[];
  /** Also built / drawn while the camera is on Cycloop Island (default: only off it). */
  onIsland?: boolean;
  /** Distance (m) from a point to the kit's extent — overrides `at` / `reach` for long, thin kits. */
  dist?: (x: number, z: number) => number;
};

/** Distance from (x, z) to a polyline's samples (every `stride`-th point; long kits like the river). */
function polylineDistance(pts: ReadonlyArray<readonly [number, number]>, stride: number) {
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i < pts.length; i += stride) {
    xs.push(pts[i][0]);
    zs.push(pts[i][1]);
  }
  const last = pts[pts.length - 1];
  xs.push(last[0]);
  zs.push(last[1]);
  return (x: number, z: number) => {
    let d = Infinity;
    for (let i = 0; i < xs.length; i++) d = Math.min(d, (xs[i] - x) ** 2 + (zs[i] - z) ** 2);
    return Math.sqrt(d);
  };
}

/** Lamps a kit exposes for the night light field. */
export function kitLamps(kit: KitBuild): KitLamp[] {
  const k = kit as KitBuild & { lamps?: KitLamp[]; floodlights?: { x: number; y: number; z: number }[] };
  const out: KitLamp[] = [...(k.lamps ?? [])];
  for (const f of k.floodlights ?? []) out.push({ id: "floodlight", x: f.x, y: f.y, z: f.z, yaw: 0, head: { x: f.x, y: f.y, z: f.z }, range: 95, intensity: 2.6 });
  return out;
}

// ---------------------------------------------------------------------------
// Road helpers
// ---------------------------------------------------------------------------

function edgeOf(world: World, id: string): RoadEdge {
  const e = world.roads.edges.find((r) => r.id === id);
  if (!e) throw new Error(`mainland kits: no road edge "${id}"`);
  return e;
}

/** Edge centreline (y = road surface) between edge distances s0..s1, every ~`step` m. */
function edgePath(world: World, id: string, s0 = 0, s1 = Infinity, step = 4): P3[] {
  const L = edgeOf(world, id).line;
  const len = L.closed ? L.count * L.step : (L.count - 1) * L.step;
  const a = Math.max(0, s0);
  const b = Math.min(len, s1);
  const out: P3[] = [];
  const at = (s: number): P3 => {
    const f = s / L.step;
    const i = Math.min(Math.floor(f), L.closed ? L.count - 1 : L.count - 2);
    const j = L.closed ? (i + 1) % L.count : i + 1;
    const t = f - i;
    return { x: L.xs[i] + (L.xs[j] - L.xs[i]) * t, y: L.ys[i] + (L.ys[j] - L.ys[i]) * t, z: L.zs[i] + (L.zs[j] - L.zs[i]) * t };
  };
  const n = Math.max(1, Math.round((b - a) / step));
  for (let k = 0; k <= n; k += 1) {
    if (L.closed && k === n && b >= len) break;
    out.push(at(a + ((b - a) * k) / n));
  }
  return out;
}

/** Nearest sample on an edge to (x, z): edge distance + point. */
function nearestOn(world: World, id: string, x: number, z: number) {
  const L = edgeOf(world, id).line;
  let best = { d: Infinity, s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1 };
  for (let i = 0; i < L.count; i += 1) {
    const d = Math.hypot(L.xs[i] - x, L.zs[i] - z);
    if (d < best.d) best = { d, s: i * L.step, x: L.xs[i], y: L.ys[i], z: L.zs[i], tx: L.txs[i], tz: L.tzs[i] };
  }
  return best;
}

/** Nearest point on any road edge. */
function nearestRoad(world: World, x: number, z: number) {
  let best = { d: Infinity, id: "", x: 0, z: 0 };
  for (const e of world.roads.edges) {
    const L = e.line;
    for (let i = 0; i < L.count; i += 2) {
      const d = Math.hypot(L.xs[i] - x, L.zs[i] - z);
      if (d < best.d) best = { d, id: e.id, x: L.xs[i], z: L.zs[i] };
    }
  }
  return best;
}

const centroid = (pts: ReadonlyArray<{ x: number; z: number }>) => {
  let x = 0;
  let z = 0;
  for (const p of pts) {
    x += p.x;
    z += p.z;
  }
  return { x: x / pts.length, z: z / pts.length };
};
const extent = (pts: ReadonlyArray<{ x: number; z: number }>, c: { x: number; z: number }) => pts.reduce((m, p) => Math.max(m, Math.hypot(p.x - c.x, p.z - c.z)), 0);

// ---------------------------------------------------------------------------
// Railway helpers
// ---------------------------------------------------------------------------

/** Rail top above the graded bed (the terrain sits 0.25 m under the bed; the track kit adds 0.45). */
const RAIL_TOP = 0.2;

function railAt(s: number) {
  const R = getRailway();
  const f = Math.max(0, Math.min(R.xs.length - 1, s / R.step));
  const i = Math.min(R.xs.length - 2, Math.floor(f));
  const t = f - i;
  const dx = R.xs[i + 1] - R.xs[i];
  const dz = R.zs[i + 1] - R.zs[i];
  const l = Math.hypot(dx, dz) || 1;
  return { x: R.xs[i] + dx * t, y: R.ys[i] + (R.ys[i + 1] - R.ys[i]) * t + RAIL_TOP, z: R.zs[i] + dz * t, tx: dx / l, tz: dz / l };
}

function railPath(s0: number, s1: number, step = 8): P3[] {
  const n = Math.max(1, Math.round(Math.abs(s1 - s0) / step));
  const out: P3[] = [];
  for (let k = 0; k <= n; k += 1) {
    const p = railAt(s0 + ((s1 - s0) * k) / n);
    out.push({ x: p.x, y: p.y, z: p.z });
  }
  return out;
}

/** Level-crossing kit's own track, each side of the road (m). */
const CROSSING_RAIL = 320;

// ---------------------------------------------------------------------------
// Kits
// ---------------------------------------------------------------------------

/** Kits made of long strips beside roads: cut where (other) roads run through them (render/roadClearance.ts). */
const TRIMMED = /^(airfield$|bridge:|spokes:.*bridge|hollowpine:.*bridge|feature:(pier-head|cove|gorge)|cadence-city:|cadence-hill|cadence-waterfront|winery$)/;

export function mainlandKitFactories(world: World): MainlandKitFactory[] {
  const S = getMainlandSites(world);
  const kits: MainlandKitFactory[] = [];
  const add = (k: MainlandKitFactory) => kits.push(k);

  // --- River + bridges, weir, mill, towpath ---------------------------------------
  add({
    id: "river-cadence",
    onIsland: true,
    // The river only draws its stretch within `viewRadius` of the camera: build it once that's near.
    dist: polylineDistance(RIVER_LINE, 8),
    view: 1100,
    build: (ctx) =>
      riverSteps(ctx, {
        path: RIVER_LINE.map(([x, z]) => ({ x, z })),
        width: (s) => channelHalf(Math.min(1, s / RIVER_LENGTH)) * 1.8,
        level: (s) => riverWaterAt(Math.min(RIVER_LENGTH, s)),
        speed: 0.8,
        viewRadius: 1100,
        step: 3,
        clear: featureRiverClear(),
      }),
  });

  for (const c of S.riverCrossings) {
    const k = Number(c.id.split(":").pop());
    add({
      id: `bridge:${c.kind}:${c.edge}`,
      at: c.position,
      reach: 50,
      view: 1800,
      hides: [bridgeName(c.edge, k)],
      build: (ctx) =>
        buildBridge(ctx, {
          kind: c.kind,
          start: c.start,
          end: c.end,
          deckY: [c.start.y, c.end.y],
          roadWidth: c.roadWidth,
          riverWidth: c.width,
          waterLevel: c.waterLevel,
          rise: 0,
          surface: false,
          centreline: edgePath(world, c.edge, 0, Infinity, 1),
        }),
    });
  }

  {
    const w = S.watermill;
    add({
      id: "weir",
      at: w.weir.position,
      reach: 30,
      view: 1200,
      build: (ctx) => buildWeir(ctx, { position: w.weir.position, heading: w.weir.heading, width: w.weir.width, crestY: w.weir.crestY, drop: 0.35, water: true }),
    });
    add({
      id: "watermill",
      at: w.mill.position,
      reach: 30,
      view: 1600,
      build: (ctx) => buildWatermill(ctx, { position: w.mill.position, heading: w.mill.heading, wheelSide: w.mill.wheelSide, waterLevel: w.mill.waterLevel }),
    });
  }

  {
    const t = S.towpath;
    const c = centroid(t.path);
    add({
      id: "towpath",
      at: c,
      reach: extent(t.path, c),
      view: 900,
      build: function* (ctx) {
        const levelAt = (x: number, z: number) => {
          const r = riverAt(x, z, 120);
          return r ? r.water : riverWaterAt(t.riverS[0]);
        };
        // Water on the river side: the towpath runs downstream on the right bank, so the river is on its left.
        const spec = {
          path: t.path,
          side: (t.bank === "right" ? "left" : "right") as "left" | "right",
          width: 4.4,
          water: { levelAt, edge: 14, boats: 5 },
          benches: 3,
        };
        const plan = planTowpath(ctx, spec);
        const b = yield* towpathSteps(ctx, spec, plan);
        // The road network draws the towpath's running surface (towpath material); drop the kit's own.
        const surf = b.object.getObjectByName("towpath-surface");
        surf?.parent?.remove(surf);
        return b;
      },
    });
  }

  // --- Market town + castle climb ------------------------------------------------
  {
    const town = S.townSquare;
    const climb = edgePath(world, MR.castleClimb, 0, Infinity, 3);
    const loop = edgePath(world, MR.courtyard, 0, Infinity, 3);
    // Castle Ridge Road (Grand Tour) leaves the courtyard by a postern gate.
    const ridge = world.roads.edge(GRAND_TOUR_ROADS.castleRidge) ? [edgePath(world, GRAND_TOUR_ROADS.castleRidge, 0, 400, 3)] : [];
    const valleyAt = nearestOn(world, MR.valley, town.centre.x, town.centre.z);
    const valley = edgePath(world, MR.valley, valleyAt.s - 420, valleyAt.s + 420, 3);
    const farm = edgePath(world, MR.farmRoad, 0, 420, 3);
    // Square beside the junction, on the side away from the climb (south-east), aligned with the valley road.
    const yaw = Math.atan2(valleyAt.tz, -valleyAt.tx) + Math.PI / 2;
    const rx = -valleyAt.tz;
    const rz = valleyAt.tx;
    const off = 4 + 1.4 + 2.6 + 22 + 2;
    const sideSign = rx * 1 + rz * 0.4 > 0 ? 1 : -1;
    const centre = { x: town.centre.x + rx * off * sideSign + valleyAt.tx * 26, z: town.centre.z + rz * off * sideSign + valleyAt.tz * 26 };
    expectWalkable({ id: "market-town", x0: centre.x - 190, x1: centre.x + 190, z0: centre.z - 190, z1: centre.z + 190 });
    add({
      id: "market-town",
      at: centre,
      reach: 220,
      view: 2600,
      build: (ctx) => marketTownSteps(ctx, { center: centre, size: { w: 44, d: 60 }, yaw, roads: [valley, farm, climb.slice(0, 120)], roadWidth: 8, radius: 175 }),
    });
    add({
      id: "castle",
      at: S.castle.top,
      reach: 420,
      view: 3200,
      build: (ctx) => castleClimbSteps(ctx, { climb, summitLoop: loop, exits: ridge, roadWidth: 7, gateAt: 300, housesFrom: 200, housesTo: 360 }),
    });
  }

  // --- Vineyards & winery ------------------------------------------------------
  {
    const v = S.vineyards;
    const climb = edgePath(world, MR.wineryClimb, 0, Infinity, 4);
    const lane = edgePath(world, MR.wineryLane, 0, 400, 4);
    const wc = v.winery;
    // Terraces on the slope the climb comes up (south of the winery), a ~9 ha wedge either side of the road.
    const top = v.climb.top;
    const aRoad = Math.atan2(v.climb.foot.z - top.z, v.climb.foot.x - top.x);
    const poly: { x: number; z: number }[] = [];
    const r0 = v.winery.radius + 45;
    const r1 = 330;
    for (let k = 0; k <= 12; k += 1) {
      const a = aRoad - 0.8 + (1.6 * k) / 12;
      poly.push({ x: wc.x + Math.cos(a) * r1, z: wc.z + Math.sin(a) * r1 });
    }
    for (let k = 12; k >= 0; k -= 1) {
      const a = aRoad - 0.8 + (1.6 * k) / 12;
      poly.push({ x: wc.x + Math.cos(a) * r0, z: wc.z + Math.sin(a) * r0 });
    }
    const pc = centroid(poly);
    add({
      id: "vineyard-terraces",
      at: pc,
      reach: extent(poly, pc),
      view: 1500,
      build: (ctx) => buildVineyardTerraces(ctx, { polygon: poly, keepClear: [climb, lane], clearance: 6.5 }),
    });
    // Winery faces the arriving climb (its forecourt opens towards the road's end).
    // Winery Lane runs on over the hilltop: stand the buildings beside the roads, at the nearest spot that fits.
    const roadDistance = roadDistanceOf(world, 60);
    const spot = { x: wc.x, z: wc.z };
    let score = -Infinity;
    for (let r = 0; r <= 60; r += 4)
      for (let k = 0; k < 24; k += 1) {
        const x = wc.x + Math.cos((k / 24) * Math.PI * 2) * r;
        const z = wc.z + Math.sin((k / 24) * Math.PI * 2) * r;
        const s = Math.min(34, roadDistance(x, z)) * 2 - r;
        if (s > score) {
          score = s;
          spot.x = x;
          spot.z = z;
        }
      }
    const near = nearestRoad(world, spot.x, spot.z);
    const heading = Math.atan2(near.x - spot.x, near.z - spot.z);
    add({
      id: "winery",
      at: spot,
      reach: 60,
      view: 2600,
      build: (ctx) => buildWinery(ctx, { position: spot, heading, keepClear: [...climb.slice(-60), ...lane.slice(0, 60)] }),
    });
  }

  // --- Railway: viaduct (+ steam train), tunnel portals, track ---------------------
  {
    const R = getRailway();
    const vd = S.viaduct;
    const tunnels = R.tunnels;
    // The steam shuttle works the whole line on its own timetable (render/mainland/gaps).
    const deck = railPath(vd.span[0], vd.span[1], 6);
    const vc = centroid(deck);
    add({
      id: "railway-viaduct",
      at: vc,
      reach: extent(deck, vc) + 200,
      view: 3200,
      build: (ctx) => railwayViaductSteps(ctx, { path: deck, train: false }),
    });
    // Termini, the shuttle, the city-side viaduct.
    for (const k of gapsRailwayKits(world, S)) add(k);
    for (const [a, b] of tunnels) {
      for (const [s, dir] of [
        [a + TUNNEL_PORTAL_IN, -1],
        [b - TUNNEL_PORTAL_IN, 1],
      ] as const) {
        const p = railAt(s);
        add({
          id: `tunnel-portal:${Math.round(s)}`,
          at: p,
          reach: 20,
          view: 1400,
          build: (ctx) => buildRailTunnelPortal(ctx, { position: { x: p.x, z: p.z }, heading: Math.atan2(p.tx * dir, p.tz * dir), deckY: p.y }),
        });
      }
    }
    // Ground track in ~700 m pieces (each culled on its own), skipping tunnels, the viaduct and the crossing's own track.
    const lc = S.levelCrossing.rail.s;
    const skip: [number, number][] = [...tunnels.map(([a, b]) => [a + TUNNEL_PORTAL_IN, b - TUNNEL_PORTAL_IN] as [number, number]), ...R.viaducts.map(([a, b]) => [a + 2, b - 2] as [number, number]), [lc - CROSSING_RAIL + 2, lc + CROSSING_RAIL - 2]];
    skip.sort((p, q) => p[0] - q[0]);
    const open: [number, number][] = [];
    let s = 0;
    for (const [a, b] of skip) {
      if (b <= s) continue;
      if (a > s) open.push([s, a]);
      s = Math.max(s, b);
    }
    if (s < R.length) open.push([s, R.length]);
    for (const [a, b] of open) {
      const n = Math.max(1, Math.round((b - a) / 700));
      for (let k = 0; k < n; k += 1) {
        const s0 = a + ((b - a) * k) / n;
        const s1 = a + ((b - a) * (k + 1)) / n;
        const path = railPath(s0, s1, 8);
        const c = centroid(path);
        add({ id: `rail-track:${Math.round(s0)}`, at: c, reach: extent(path, c), view: 1300, build: (ctx) => buildRailTrack(ctx, { path, disused: false, poles: 45 }) });
      }
    }
  }

  // --- Wind farm, lava field, hot springs ----------------------------------------
  {
    const wf = S.windFarm;
    const c = centroid(wf.ridge);
    add({
      id: "wind-farm",
      at: c,
      reach: extent(wf.ridge, c),
      view: 6000,
      build: (ctx) => buildWindFarm(ctx, { ridge: wf.ridge, count: wf.turbines.length, positions: wf.turbines, facing: wf.turbines[0]?.heading }),
    });
    const lf = S.lavaField;
    const lc = centroid(lf.polygon);
    add({ id: "lava-field", at: lc, reach: extent(lf.polygon, lc), view: 2500, build: (ctx) => lavaFieldSteps(ctx, { polygon: lf.polygon, cell: 5, bouldersPerHa: 14, shrubsPerHa: 6, roadDistance: (x, z) => world.traffic.edgeDistance(x, z, 40) }) });
    const hs = S.hotSprings;
    const road = nearestRoad(world, hs.centre.x, hs.centre.z);
    add({
      id: "hot-springs",
      at: hs.centre,
      reach: hs.radius,
      view: 2000,
      build: (ctx) => buildHotSprings(ctx, { position: { x: hs.centre.x, z: hs.centre.z }, heading: Math.atan2(road.x - hs.centre.x, road.z - hs.centre.z) }),
    });
  }

  // --- Plateau: strade, villages, airfield, crossing, stadium, fields --------------
  {
    const sectors: Record<string, { name: string; stars: number; number: number }> = {
      [MR.stradeOne]: { name: "Ostrella", stars: 3, number: 1 },
      [MR.stradeTwo]: { name: "Le Crete", stars: 4, number: 2 },
      [MR.stradeThree]: { name: "Cipressi", stars: 5, number: 3 },
    };
    for (const id of S.stradeLoop.gravel) {
      const e = edgeOf(world, id);
      const path = edgePath(world, id, 0, Infinity, 4);
      const c = centroid(path);
      const sec = sectors[id] ?? { name: e.name, stars: 3, number: 1 };
      add({
        id: `strade:${id}`,
        at: c,
        reach: extent(path, c),
        view: 1500,
        build: (ctx) => buildStradeDressing(ctx, { path, roadWidth: e.style.half * 2, sectors: [{ name: sec.name, stars: sec.stars, start: 8, end: e.line.length - 8, number: sec.number }] }),
      });
    }

    const styles: VillageStyle[] = ["tuscan", "provencal", "flemish"];
    const sprints: SegmentDefinition[] = [];
    for (const v of S.villages) {
      const at = nearestOn(world, MR.plateau, v.centre.x, v.centre.z);
      const roadPath = edgePath(world, MR.plateau, at.s - 360, at.s + 360, 3);
      // Piazza on the side away from any road branching off here (the strade loop starts / ends in two of them).
      let piazzaSide: 1 | -1 | undefined;
      for (const e of world.roads.edges) {
        if (e.id === MR.plateau || e.line.closed) continue;
        const L = e.line;
        for (const [i, j] of [
          [0, Math.min(L.count - 1, 15)],
          [L.count - 1, Math.max(0, L.count - 16)],
        ]) {
          if (Math.hypot(L.xs[i] - v.centre.x, L.zs[i] - v.centre.z) > 40) continue;
          const side = (L.xs[j] - L.xs[i]) * -at.tz + (L.zs[j] - L.zs[i]) * at.tx;
          piazzaSide = side > 0 ? -1 : 1;
        }
      }
      // Its pavements are the walkable surface there (render/walkable.ts): placers nearby wait for the kit.
      expectWalkable({ id: `village:${v.name}`, x0: v.centre.x - 240, x1: v.centre.x + 240, z0: v.centre.z - 240, z1: v.centre.z + 240 });
      add({
        id: `village:${v.name}`,
        at: v.centre,
        reach: 160,
        view: 2400,
        build: (ctx) => villageSteps(ctx, { centre: v.centre, roadPath, style: styles[v.index % 3], name: v.name, roadWidth: 8, piazzaSide }),
      });
      // Village sprint: the line just past the piazza (the kit's sprint-marker spot), 300 m long.
      const line = at.s + 40;
      sprints.push({ id: `sprint:${v.name}`, name: `${v.name} Sprint`, kind: "sprint", start: line - 300, end: line });
    }
    {
      const path = edgePath(world, MR.plateau, 0, Infinity, 4);
      const c = centroid(path);
      add({
        id: "village-sprints",
        at: c,
        reach: extent(path, c),
        view: 900,
        build: (ctx) => buildSegmentFurniture(ctx, { path, segments: sprints, half: 4, countdown: [500, 200] }),
      });
    }

    const af = S.airfield;
    add({
      id: "airfield",
      at: af.centre,
      reach: af.length / 2,
      view: 2800,
      // Airfield Lane runs along the east side (world/roads/gaps.ts); the gate faces it.
      build: (ctx) => airfieldSteps(ctx, { strip: { start: af.ends[0], end: af.ends[1] }, roadSide: 1, roadOffset: AIRFIELD_ROAD_OFFSET, roadWidth: 7, stripWidth: af.width }),
    });

    const lc = S.levelCrossing;
    add({
      id: "level-crossing",
      at: lc.position,
      reach: CROSSING_RAIL,
      view: 1300,
      build: (ctx) =>
        buildLevelCrossing(ctx, {
          position: lc.position,
          roadHeading: lc.road.heading,
          railHeading: lc.rail.heading,
          roadWidth: edgeOf(world, lc.road.edge).style.half * 2,
          railLength: CROSSING_RAIL,
          schedule: crossingSchedule(lc.rail.s),
        }),
    });

    const st = S.stadium;
    const crit = nearestOn(world, MR.crit, st.centre.x, st.centre.z);
    add({
      id: "stadium",
      at: st.centre,
      reach: 130,
      view: 3400,
      build: (ctx) => buildStadium(ctx, { centre: st.centre, heading: st.heading, entranceFrom: { x: crit.x, z: crit.z }, tunnels: velodrome().tunnels.map((t) => ({ x: t.x, z: t.z })), crowd: 0.22, name: "Port Cadence", roadY: (x, z) => roadSurfaceY(world, x, z) }),
    });
  }

  // --- Field dressing on the real fields + the lavender distillery (render/mainland/gaps) ---
  for (const k of gapsFieldKits(world)) add(k);

  // --- Countdown boards / banners for every mainland segment (both directions) ----
  for (const k of segmentFurnitureKits(world)) add(k);

  // --- Signage (mainland + the crossings from the island) ----------------------------
  add({
    id: "signage",
    // The plan (the whole network's signs) is worked out in a stream worker; the signs are built in slices.
    build: function* (ctx) {
      let plan: SignagePlan | null = null;
      const pool = streamWorkers();
      if (pool) {
        let done = false;
        pool.run<SignagePlan>({ kind: "signage-plan" }, () => 0).promise.then(
          (p) => ((plan = p), (done = true)),
          () => (done = true)
        );
        while (!done) yield;
      }
      plan ??= yield* mainlandSignagePlanSteps(world, S);
      yield;
      return yield* signageSteps(ctx, plan);
    },
  });

  // --- The causeway's dressing (riprap, parapet, lamps, arch, Gull Rock) ------------
  add(causewayKit(world));

  // --- Gorge, dam + reservoir, Via Recta, white cliffs + fishing cove, saltings, strand (render/mainland/features) ---
  for (const k of featureKitFactories(world)) add(k);

  // --- Port Cadence: city fabric, crit dressing, waterfront, docks, drawbridge, hill (render/mainland/cadence) ---
  for (const k of cadenceKits(world)) add(k);

  // --- Mount Ashcrown: road dressing, hairpins, boards, summit (render/mainland/ashcrown) ---
  for (const k of ashcrownKitFactories(world)) add(k);

  // --- The Spokes: stone viaducts, timber trestles, islet dressing (render/mainland/spokes) ---
  for (const k of spokesKitFactories(world)) add(k);

  // --- Hollowpine: suspension bridge, Narrows viaduct, lakes, falls, village, logging, signage (render/mainland/hollowpine) ---
  for (const k of hollowpineKitFactories(world)) add(k);

  // Railings, parapets, fences and pavements stop where a road passes through them.
  for (const k of kits)
    if (TRIMMED.test(k.id)) {
      const build = k.build;
      k.build = (ctx) => trimmed(world, build(ctx));
    }
  // Last guard for every kit: nothing instanced stands on a carriageway.
  for (const k of kits) {
    const build = k.build;
    k.build = (ctx) => guarded(world, build(ctx));
  }
  return kits;
}

// ---------------------------------------------------------------------------
// Route furniture
// ---------------------------------------------------------------------------

/**
 * Countdown boards, banners and flags for every segment that finishes on the
 * mainland (the island's segments have their own props), as world props:
 * one kit per physical segment (event/plan.ts `uniqueSegments`), whichever
 * route or direction is ridden — the boards of the other direction just face
 * the other way. Each kit covers the last ~1.1 km to the line.
 */
export function segmentFurnitureKits(world: World): MainlandKitFactory[] {
  const island = WORLD_SIZE / 2 + 50;
  const out: MainlandKitFactory[] = [];
  const seen = new Map<string, number>();
  for (const { route, seg, ex, ez } of uniqueSegments(world)) {
    if (Math.abs(ex) <= island && Math.abs(ez) <= island) continue;
    const L = route.length;
    // The run-in (1 km board) to a little past the line, in this route's distance.
    const from = seg.end - 1100;
    const to = seg.end + 120;
    const path: P3[] = [];
    for (let d = from; d <= to; d += route.step * 2) {
      const s = route.sample(((d % L) + L) % L);
      path.push({ x: s.x, y: s.y, z: s.z });
    }
    const local: SegmentDefinition = { ...seg, start: Math.max(0, seg.start - from), end: seg.end - from };
    const n = seen.get(seg.id) ?? 0;
    seen.set(seg.id, n + 1);
    const c = centroid(path);
    out.push({
      id: `segment-furniture:${seg.id}${n ? `~${n + 1}` : ""}`,
      at: c,
      reach: extent(path, c),
      view: 900,
      build: (ctx) => buildSegmentFurniture(ctx, { path, segments: [local], half: 4 }),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Signage
// ---------------------------------------------------------------------------

export { mainlandSignagePlan };

/** Lowest drawn road surface (m) over a point, interpolated along the edge; null off the roads (and off the velodrome's own track). */
function roadSurfaceY(world: World, x: number, z: number) {
  let y: number | null = null;
  for (const r of world.traffic.roadsNear(x, z, 0)) {
    const e = world.roads.edge(r.id);
    if (!e || /track$/.test(e.kind)) continue;
    const L = e.line;
    const f = Math.min(L.count - 1, Math.max(0, r.s / L.step));
    const i = Math.min(L.count - 2, Math.floor(f));
    const v = L.ys[i] + (L.ys[i + 1] - L.ys[i]) * (f - i);
    y = y === null ? v : Math.min(y, v);
  }
  return y;
}
