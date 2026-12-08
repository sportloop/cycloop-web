import { WORLD_SIZE, type World } from "../world/island";
import { RIVER_LENGTH, RIVER_LINE, TUNNEL_PORTAL_IN, channelHalf, getRailway, riverAt, riverWaterAt } from "../world/mainland";
import { CITY, STRAND, TOWN } from "../world/mainlandLayout";
import { MAINLAND_ROADS as MR } from "../world/mainlandRoads";
import { getMainlandSites, type MainlandSites } from "../world/mainlandSites";
import type { RoadEdge, RoadNetwork } from "../world/roadNetwork";
import { planSignage, signGraphFromRoadNetwork, type SignPlace } from "../world/signage";
import type { SegmentDefinition } from "../core/segments";
import { buildCastleClimb, buildMarketTown, type KitLamp } from "./mainland/castle";
import { buildHotSprings, buildLavaField, buildRailTrack, buildRailTunnelPortal, buildRailwayViaduct, buildVineyardTerraces, buildWindFarm, buildWinery } from "./mainland/foothills";
import { buildAirfield, buildLevelCrossing, buildStadium, buildStradeDressing, buildVillage, type VillageStyle } from "./mainland/plateau";
import { buildBridge, buildRiver, buildTowpath, buildWatermill, buildWeir, planTowpath } from "./mainland/river";
import { buildSegmentFurniture, buildSignage } from "./mainland/signage";
import { causewayKit } from "./mainland/causeway";
import type { KitBuild, SiteContext } from "./mainland/types";
import { bridgeName } from "./roadBridges";

/**
 * Every mainland feature kit, placed from the world's site descriptors
 * (world/mainlandSites.ts) and road graph. `mainlandScene.ts` builds them
 * lazily as the camera approaches (`at` + `reach` + `view`) and hides them
 * beyond their draw distance.
 */

type P3 = { x: number; y: number; z: number };

export type MainlandKitFactory = {
  id: string;
  build: (ctx: SiteContext) => KitBuild;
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

/**
 * The railway east of here (s < RAIL_FROM) is a 25 m high viaduct across the
 * Port Cadence plain that ends in mid-air (the line has no terminus yet), so
 * the built line starts on the ground at the first tunnel's approach.
 */
const RAIL_FROM = 1200;
/** Level-crossing kit's own track, each side of the road (m). */
const CROSSING_RAIL = 320;

// ---------------------------------------------------------------------------
// Kits
// ---------------------------------------------------------------------------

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
      buildRiver(ctx, {
        path: RIVER_LINE.map(([x, z]) => ({ x, z })),
        width: (s) => channelHalf(Math.min(1, s / RIVER_LENGTH)) * 1.8,
        level: (s) => riverWaterAt(Math.min(RIVER_LENGTH, s)),
        speed: 0.8,
        viewRadius: 1100,
        step: 3,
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
      build: (ctx) => {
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
        const b = buildTowpath(ctx, spec, plan);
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
    add({
      id: "market-town",
      at: centre,
      reach: 220,
      view: 2600,
      build: (ctx) => buildMarketTown(ctx, { center: centre, size: { w: 44, d: 60 }, yaw, roads: [valley, farm, climb.slice(0, 120)], roadWidth: 8, radius: 175 }),
    });
    add({
      id: "castle",
      at: S.castle.top,
      reach: 420,
      view: 3200,
      build: (ctx) => buildCastleClimb(ctx, { climb, summitLoop: loop, roadWidth: 7, gateAt: 300, housesFrom: 200, housesTo: 360 }),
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
    const end = climb[climb.length - 1];
    const heading = Math.atan2(end.x - wc.x, end.z - wc.z);
    add({
      id: "winery",
      at: wc,
      reach: 60,
      view: 2600,
      build: (ctx) => buildWinery(ctx, { position: { x: wc.x, z: wc.z }, heading, keepClear: [...climb.slice(-60), ...lane.slice(0, 60)] }),
    });
  }

  // --- Railway: viaduct (+ steam train), tunnel portals, track ---------------------
  {
    const R = getRailway();
    const vd = S.viaduct;
    const tunnels = R.tunnels;
    // The steam train comes out of the nearest tunnel east of the viaduct and runs on to the line's west end.
    const east = tunnels.filter(([, b]) => b < vd.span[0]).pop();
    const before = east ? railPath(east[1] - TUNNEL_PORTAL_IN, vd.span[0], 8) : undefined;
    const after = railPath(vd.span[1], R.length - 20, 8);
    const deck = railPath(vd.span[0], vd.span[1], 6);
    const totalRun = (before ? vd.span[0] - east![1] : 0) + (vd.span[1] - vd.span[0]) + (R.length - vd.span[1]);
    const vc = centroid(deck);
    add({
      id: "railway-viaduct",
      at: vc,
      reach: extent(deck, vc) + 200,
      view: 3200,
      build: (ctx) => buildRailwayViaduct(ctx, { path: deck, train: { speed: 12, period: Math.round(totalRun / 12 + 90), extend: { before, after } } }),
    });
    for (const [a, b] of tunnels) {
      for (const [s, dir] of [
        [a + TUNNEL_PORTAL_IN, -1],
        [b - TUNNEL_PORTAL_IN, 1],
      ] as const) {
        if (s < RAIL_FROM) continue;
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
    const skip: [number, number][] = [...tunnels.map(([a, b]) => [a + TUNNEL_PORTAL_IN, b - TUNNEL_PORTAL_IN] as [number, number]), [vd.span[0] + 2, vd.span[1] - 2], [lc - CROSSING_RAIL + 2, lc + CROSSING_RAIL - 2]];
    skip.sort((p, q) => p[0] - q[0]);
    const open: [number, number][] = [];
    let s = RAIL_FROM;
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
    add({ id: "lava-field", at: lc, reach: extent(lf.polygon, lc), view: 2500, build: (ctx) => buildLavaField(ctx, { polygon: lf.polygon, cell: 5, bouldersPerHa: 14, shrubsPerHa: 6 }) });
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
      add({
        id: `village:${v.name}`,
        at: v.centre,
        reach: 160,
        view: 2400,
        build: (ctx) => buildVillage(ctx, { centre: v.centre, roadPath, style: styles[v.index % 3], name: v.name, roadWidth: 8, piazzaSide }),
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
      build: (ctx) => buildAirfield(ctx, { strip: { start: af.ends[0], end: af.ends[1] }, roadSide: 1, roadOffset: 60, stripWidth: af.width }),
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
        }),
    });

    const st = S.stadium;
    const crit = nearestOn(world, MR.crit, st.centre.x, st.centre.z);
    add({
      id: "stadium",
      at: st.centre,
      reach: 130,
      view: 3400,
      build: (ctx) => buildStadium(ctx, { centre: st.centre, heading: st.heading, entranceFrom: { x: crit.x, z: crit.z }, crowd: 0.22, name: "Port Cadence" }),
    });
  }

  // --- Signage (mainland + the crossings from the island) ----------------------------
  add({
    id: "signage",
    build: (ctx) => {
      return buildSignage(ctx, mainlandSignagePlan(world, S));
    },
  });

  // --- The causeway's dressing (riprap, parapet, lamps, arch, Gull Rock) ------------
  add(causewayKit(world));

  return kits;
}

// ---------------------------------------------------------------------------
// Route furniture
// ---------------------------------------------------------------------------

/**
 * Countdown boards, banners and flags for a route's segments that finish on
 * the mainland (the island's segments have their own props), or null.
 */
export function mainlandRouteFurniture(world: World, routeId: string, ctx: SiteContext): KitBuild | null {
  if (!world.hasRoute?.(routeId)) return null;
  const route = world.routeById(routeId);
  const island = WORLD_SIZE / 2 + 50;
  const segments = route.segments.filter((sg) => {
    const i = Math.min(route.count - 1, Math.max(0, Math.round(sg.end / route.step)));
    return Math.abs(route.xs[i]) > island || Math.abs(route.zs[i]) > island;
  });
  if (!segments.length) return null;
  const path: P3[] = [];
  for (let i = 0; i < route.count; i += 2) path.push({ x: route.xs[i], y: route.elevations[i], z: route.zs[i] });
  const last = route.count - 1;
  if ((route.count - 1) % 2) path.push({ x: route.xs[last], y: route.elevations[last], z: route.zs[last] });
  return buildSegmentFurniture(ctx, { path, segments, half: 4 });
}

// ---------------------------------------------------------------------------
// Signage
// ---------------------------------------------------------------------------

/** The mainland's (+ causeway / lagoon crossing's) road signs. */
export function mainlandSignagePlan(world: World, sites: MainlandSites = getMainlandSites(world)) {
  return planSignage(mainlandSignGraph(world, sites), signPlaces(sites), { maxKm: 40 });
}

const SIGN_EDGES = new Set<string>([MR.causeway, MR.lagoonApproach, MR.lagoonBridge, MR.lagoonNorth]);

function mainlandSignGraph(world: World, s: MainlandSites) {
  const keep = (e: RoadEdge) => e.region === "mainland" || SIGN_EDGES.has(e.id);
  const net = { ...world.roads, edges: world.roads.edges.filter(keep), tees: world.roads.tees.filter((t) => keep(t.parent) && keep(t.branch)) } as RoadNetwork;
  const kindsPresent = [...new Set(net.edges.map((e) => e.kind))];
  const roadClass: Record<string, "major" | "minor" | "track"> = {};
  for (const e of net.edges) {
    if (e.kind === "strade" || e.kind === "towpath") roadClass[e.id] = "track";
    else if (e.kind === "cobble" || e.kind === "lane" || e.kind === "bridge-wood") roadClass[e.id] = "minor";
  }
  const ref = (r: string, origin?: string) => ({ ref: r, origin });
  const graph = signGraphFromRoadNetwork(net, {
    kinds: kindsPresent,
    roadClass,
    roads: {
      [MR.cadenceRoad]: ref("D1", "Port Cadence"),
      [MR.ashcrownFoot]: ref("D1", "Port Cadence"),
      [MR.hollowpineRoad]: ref("D1", "Port Cadence"),
      [MR.strand]: ref("D1"),
      [MR.causeway]: ref("D1"),
      [MR.lagoonRoad]: ref("D2"),
      [MR.southCoast]: ref("D2"),
      [MR.cadenceCoast]: ref("D2"),
      [MR.valley]: ref("D3"),
      [MR.plateau]: ref("D4"),
      [MR.dune]: ref("D5"),
      [MR.farmRoad]: ref("C1"),
      [MR.wineryLane]: ref("C2"),
    },
    features: { [s.levelCrossing.road.edge]: [{ kind: "level-crossing", s: s.levelCrossing.road.s }] },
  });
  // Surface warnings: cobbles / gravel at each end of those edges.
  const surfaceOf: Record<string, string | undefined> = {};
  for (const e of net.edges) surfaceOf[e.id] = e.kind === "cobble" ? "cobbles" : e.kind === "strade" || e.kind === "towpath" ? "gravel" : undefined;
  for (const e of graph.edges) e.surface = surfaceOf[e.id.split("#")[0]];
  // Crossroads are two tees at the same spot of the through road (town square,
  // D): merge their nodes and drop the zero-length piece between them.
  const canon = new Map<string, string>();
  for (const n of graph.nodes) {
    const twin = graph.nodes.find((m) => m !== n && canon.get(m.id) === m.id && Math.hypot(m.x - n.x, m.z - n.z) < 4);
    canon.set(n.id, twin ? twin.id : n.id);
  }
  graph.nodes = graph.nodes.filter((n) => canon.get(n.id) === n.id);
  graph.edges = graph.edges
    .map((e) => ({ ...e, from: canon.get(e.from) ?? e.from, to: canon.get(e.to) ?? e.to }))
    .filter((e) => {
      let len = 0;
      for (let i = 1; i < e.xs.length; i += 1) len += Math.hypot(e.xs[i] - e.xs[i - 1], e.zs[i] - e.zs[i - 1]);
      return len > 2;
    });
  return graph;
}

function signPlaces(s: MainlandSites): SignPlace[] {
  return [
    { name: "Cadence Market", kind: "town", x: TOWN[0], z: TOWN[1], radius: 230 },
    { name: "Castle", kind: "landmark", x: s.castle.top.x, z: s.castle.top.z, radius: 80 },
    ...s.villages.map((v): SignPlace => ({ name: v.name, kind: "village", x: v.centre.x, z: v.centre.z, radius: 120 })),
    { name: "Port Cadence", kind: "city", x: CITY[0], z: CITY[1], radius: 900 },
    { name: "Winery", kind: "landmark", x: s.vineyards.winery.x, z: s.vineyards.winery.z, radius: 60 },
    { name: "Hot Springs", kind: "landmark", x: s.hotSprings.centre.x, z: s.hotSprings.centre.z, radius: 100 },
    { name: "Stadium", kind: "landmark", x: s.stadium.centre.x, z: s.stadium.centre.z, radius: 130 },
    { name: "Cycloop Island", kind: "island", x: 0, z: 0, radius: 1500 },
    { name: "Saltwind Strand", kind: "landmark", x: STRAND.x, z: (STRAND.z0 + STRAND.z1) / 2, radius: 200 },
  ];
}
