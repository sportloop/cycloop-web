import { createRng } from "../core/math";
import type { World } from "./island";
import { RIVER_LENGTH, channelHalf, getPads, getRailway, riverAt, riverPoint, riverWaterAt, MAINLAND_DEBUG } from "./mainland";
import { AIRFIELD, CASTLE, COURTYARD_R, HOT_SPRINGS, LAVA, LEVEL_CROSSING, STADIUM, TOWN, VILLAGES, VILLAGE_NAMES, WINERY, WIND_RIDGE, type XZ } from "./mainlandLayout";
import { catmull, resample } from "./polyIndex";
import type { RoadEdge } from "./roadNetwork";

/**
 * Deterministic placement descriptors for the mainland feature kits
 * (render/mainland/**). Everything here is derived from the layout, the
 * terrain and the built road graph — kits read positions, headings, levels and
 * road spans from here and never guess. The terrain already cooperates: pads
 * are flat, the river channel is carved, road decks span the crossings, the
 * railway bed is graded (viaduct / tunnel spans marked), the level crossing
 * is at grade.
 *
 * Conventions: metres, world XZ (+z = south), `y` = world height;
 * `heading` = atan2(dx, dz) of the direction named (as road / rider headings).
 */

export type V2 = { x: number; z: number };
export type SitePoint = { x: number; y: number; z: number };

/** A stretch of a road-graph edge (edge distance, metres). */
export type EdgeSpan = { edge: string; s0: number; s1: number };

/** A climb on the road graph: span, length and gradients (in the edge's direction, start → end). */
export type ClimbSpan = EdgeSpan & { length: number; rise: number; avgGrade: number; maxGrade: number; foot: SitePoint; top: SitePoint };

export type TownSquareSite = {
  id: "town-square";
  name: string;
  centre: SitePoint;
  /** Flat paved radius (m); the pad blends out over another `blend` m. */
  radius: number;
  blend: number;
  /** Road edges with an end inside the square's blend ring. */
  streets: string[];
};

export type CastleSite = {
  id: "castle";
  /** Hill top (courtyard centre, courtyard level). */
  top: SitePoint;
  /** Height of the hill above the town floor (m). */
  rise: number;
  courtyard: { centre: SitePoint; radius: number; loop: EdgeSpan; loopLength: number };
  /** The cobbled climb from the valley road up to the courtyard loop (a real road edge). */
  climb: ClimbSpan;
};

export type RiverCrossingSite = {
  id: string;
  name: string;
  /** Road edge and its deck span (edge distance). */
  edge: string;
  span: [number, number];
  /** Deck midpoint (y = road surface). */
  position: SitePoint;
  /** Road heading over the deck (atan2(tx, tz)). */
  heading: number;
  /** Deck end points (y = road surface). */
  start: SitePoint;
  end: SitePoint;
  /** River water-surface width (m) and level at the crossing. */
  width: number;
  waterLevel: number;
  /** River flow heading at the crossing. */
  flowHeading: number;
  /** Arc length along the river (m from the source). */
  riverS: number;
  roadWidth: number;
  /** Suggested look (render/mainland/river BridgeKind). */
  kind: "stone-arch" | "covered-wood" | "iron-truss";
};

export type TowpathSite = {
  id: "canal-towpath";
  edge: string;
  length: number;
  /** Bank the path follows, seen looking downstream. */
  bank: "right" | "left";
  /** River stretch alongside (river arc length). */
  riverS: [number, number];
  /** Path centreline every ~10 m (y = path surface). */
  path: SitePoint[];
};

export type WatermillSite = {
  id: "watermill";
  /** Mill house beside the weir, on the bank opposite the towpath. */
  mill: { position: V2; heading: number; waterLevel: number; wheelSide: "left" | "right" };
  /** Weir across the river (heading = flow direction). */
  weir: { position: V2; heading: number; width: number; crestY: number; drop: number; riverS: number };
};

export type VineyardSite = {
  id: "vineyards";
  /** Terraced slopes round the winery hill (rows follow the contours: `contourStep` m apart in height). */
  terraces: { centre: V2; innerRadius: number; outerRadius: number; contourStep: number };
  /** Winery on its flattened hilltop. */
  winery: SitePoint & { radius: number };
  /** Cobbled climb up to it (a real road edge). */
  climb: ClimbSpan;
};

export type ViaductSite = {
  id: string;
  /** Rail arc-length span carried on the viaduct. */
  span: [number, number];
  start: SitePoint;
  end: SitePoint;
  /** Rail-bed (deck) points every ~10 m and pier feet every ~32 m (y = ground). */
  deck: SitePoint[];
  piers: SitePoint[];
  /** The road it strides over (if any): edge, distance and clearance (m). */
  crosses: { edge: string; s: number; position: SitePoint; clearance: number } | null;
};

export type WindFarmSite = {
  id: "wind-farm";
  ridge: SitePoint[];
  /** Turbine bases on the crest; `heading` = rotor facing (into the prevailing wind). */
  turbines: (SitePoint & { heading: number })[];
};

export type LavaFieldSite = {
  id: "lava-field";
  centreline: V2[];
  halfWidth: number;
  /** Closed outline (counter-clockwise), ~25 m spacing. */
  polygon: V2[];
};

export type HotSpringsSite = {
  id: "hot-springs";
  centre: SitePoint;
  radius: number;
  pools: (SitePoint & { r: number })[];
};

export type StradeLoopSite = {
  id: "strade-loop";
  /** White-gravel edges (in loop order) and the short paved links between them. */
  gravel: string[];
  links: string[];
  length: number;
  gravelLength: number;
};

export type VillageSite = { id: string; name: string; centre: SitePoint; radius: number; blend: number; index: number };

export type AirfieldSite = {
  id: "airfield";
  centre: SitePoint;
  /** Runway heading (atan2(dx, dz) along its length). */
  heading: number;
  length: number;
  width: number;
  ends: [SitePoint, SitePoint];
};

export type LevelCrossingSite = {
  id: "level-crossing";
  position: SitePoint;
  road: { edge: string; s: number; heading: number };
  rail: { s: number; heading: number; y: number };
};

export type StadiumSite = { id: "stadium"; centre: SitePoint; radius: number; heading: number };

export type RailwaySite = {
  /** Rail-bed centreline every ~10 m (y = bed). */
  path: SitePoint[];
  viaducts: [number, number][];
  tunnels: [number, number][];
};

export type MainlandSites = {
  townSquare: TownSquareSite;
  castle: CastleSite;
  riverCrossings: RiverCrossingSite[];
  towpath: TowpathSite;
  watermill: WatermillSite;
  vineyards: VineyardSite;
  railway: RailwaySite;
  viaduct: ViaductSite;
  windFarm: WindFarmSite;
  lavaField: LavaFieldSite;
  hotSprings: HotSpringsSite;
  stradeLoop: StradeLoopSite;
  villages: VillageSite[];
  airfield: AirfieldSite;
  levelCrossing: LevelCrossingSite;
  stadium: StadiumSite;
};

// ---------------------------------------------------------------------------

const heading = (dx: number, dz: number) => Math.atan2(dx, dz);

function edgeOf(world: World, id: string): RoadEdge {
  const e = world.roads.edges.find((r) => r.id === id);
  if (!e) throw new Error(`mainlandSites: no road edge "${id}"`);
  return e;
}

function edgePoint(e: RoadEdge, s: number): SitePoint & { tx: number; tz: number } {
  const L = e.line;
  const f = Math.max(0, Math.min(L.count - 1, s / L.step));
  const i = Math.min(L.count - 2, Math.floor(f));
  const t = f - i;
  const lerp = (a: ArrayLike<number>) => a[i] + (a[i + 1] - a[i]) * t;
  return { x: lerp(L.xs), y: lerp(L.ys), z: lerp(L.zs), tx: L.txs[i], tz: L.tzs[i] };
}

const pt = (p: { x: number; y: number; z: number }): SitePoint => ({ x: p.x, y: p.y, z: p.z });

function climbOf(world: World, id: string): ClimbSpan {
  const e = edgeOf(world, id);
  const L = e.line;
  let maxGrade = 0;
  const w = Math.max(1, Math.round(10 / L.step));
  for (let i = w; i < L.count; i += 1) maxGrade = Math.max(maxGrade, Math.abs(L.ys[i] - L.ys[i - w]) / (w * L.step));
  const foot = edgePoint(e, 0);
  const top = edgePoint(e, L.length);
  const rise = top.y - foot.y;
  return { edge: id, s0: 0, s1: L.length, length: L.length, rise, avgGrade: rise / L.length, maxGrade, foot: pt(foot), top: pt(top) };
}

function padOf(id: string) {
  const p = getPads().find((q) => q.id === id);
  if (!p) throw new Error(`mainlandSites: no pad "${id}"`);
  return p;
}

let cached: { world: World; sites: MainlandSites } | null = null;

/** Every mainland site descriptor (deterministic; cached per world). */
export function getMainlandSites(world: World): MainlandSites {
  if (cached && cached.world === world) return cached.sites;
  const H = world.heightAt;
  const sp = (x: number, z: number): SitePoint => ({ x, y: H(x, z), z });

  // --- Town square & castle ------------------------------------------------
  const town = padOf("town-square");
  const streets = world.roads.edges
    .filter((e) => {
      const L = e.line;
      const ends = [0, L.count - 1];
      return ends.some((i) => Math.hypot(L.xs[i] - town.x, L.zs[i] - town.z) < town.r + town.blend);
    })
    .map((e) => e.id);
  const townSquare: TownSquareSite = {
    id: "town-square",
    name: "Cadence Market",
    centre: { x: town.x, y: town.y!, z: town.z },
    radius: town.r,
    blend: town.blend,
    streets,
  };
  const loop = edgeOf(world, "castle-courtyard");
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < loop.line.count; i += 1) {
    cx += loop.line.xs[i];
    cz += loop.line.zs[i];
  }
  cx /= loop.line.count;
  cz /= loop.line.count;
  const castle: CastleSite = {
    id: "castle",
    top: { x: CASTLE[0], y: MAINLAND_DEBUG.castleTop(), z: CASTLE[1] },
    rise: MAINLAND_DEBUG.castleTop() - MAINLAND_DEBUG.townFloor(),
    courtyard: { centre: { x: cx, y: loop.line.ys[0], z: cz }, radius: COURTYARD_R, loop: { edge: loop.id, s0: 0, s1: loop.line.length }, loopLength: loop.line.length },
    climb: climbOf(world, "castle-climb"),
  };

  // --- River crossings (road decks over the river) ---------------------------
  const riverCrossings: RiverCrossingSite[] = [];
  const NAMES: Record<string, [string, RiverCrossingSite["kind"]]> = {
    "ashcrown-foot-road": ["Ashcrown Ford Bridge", "iron-truss"],
    "town-farm-road": ["Market Bridge", "stone-arch"],
    "lagoon-road": ["Rivermouth Bridge", "covered-wood"],
    "weir-lane": ["Weir Lane Bridge", "stone-arch"],
    "town-mill-lane-east": ["Mill Bridge", "stone-arch"],
  };
  for (const e of world.roads.edges) {
    e.bridges.forEach(([s0, s1], k) => {
      const mid = edgePoint(e, (s0 + s1) / 2);
      const r = riverAt(mid.x, mid.z, 80);
      if (!r) return; // not a river crossing (lagoon bridge, etc.)
      const [name, kind] = NAMES[e.id] ?? [`${e.name} Bridge`, "stone-arch"];
      const fl = riverPoint(r.t);
      riverCrossings.push({
        id: `crossing:${e.id}:${k}`,
        name,
        edge: e.id,
        span: [s0, s1],
        position: pt(mid),
        heading: heading(mid.tx, mid.tz),
        start: pt(edgePoint(e, s0)),
        end: pt(edgePoint(e, s1)),
        width: channelHalf(r.u) * 1.8,
        waterLevel: r.water,
        flowHeading: heading(fl.tx, fl.tz),
        riverS: r.t,
        roadWidth: e.style.half * 2,
        kind,
      });
    });
  }
  riverCrossings.sort((a, b) => a.riverS - b.riverS);

  // --- Towpath, weir & watermill ------------------------------------------
  const tow = edgeOf(world, "canal-towpath");
  const towPath: SitePoint[] = [];
  for (let s = 0; s <= tow.line.length; s += 10) towPath.push(pt(edgePoint(tow, s)));
  const ra = riverAt(towPath[0].x, towPath[0].z, 400);
  const rs0 = ra?.t ?? 0;
  const rb = riverAt(towPath[towPath.length - 1].x, towPath[towPath.length - 1].z, 400);
  const rs1 = rb?.t ?? 0;
  // Which bank: the side of the river the path's midpoint is on (looking downstream).
  const midTow = towPath[Math.floor(towPath.length / 2)];
  const rm = riverAt(midTow.x, midTow.z, 400)!;
  const rmp = riverPoint(rm.t);
  const side = (midTow.x - rmp.x) * -rmp.tz + (midTow.z - rmp.z) * rmp.tx; // + = right of flow (−tz, tx)
  const towpath: TowpathSite = {
    id: "canal-towpath",
    edge: tow.id,
    length: tow.line.length,
    bank: side > 0 ? "right" : "left",
    riverS: [Math.min(rs0, rs1), Math.max(rs0, rs1)],
    path: towPath,
  };
  // Weir a third of the way along the towpath stretch, mill on the far bank.
  const weirS = towpath.riverS[0] + (towpath.riverS[1] - towpath.riverS[0]) * 0.35;
  const wp = riverPoint(weirS);
  const wu = weirS / RIVER_LENGTH;
  const whalf = channelHalf(wu);
  const millSide = towpath.bank === "right" ? -1 : 1;
  const millOff = whalf * 0.9 + 7;
  const watermill: WatermillSite = {
    id: "watermill",
    weir: { position: { x: wp.x, z: wp.z }, heading: heading(wp.tx, wp.tz), width: whalf * 1.8, crestY: riverWaterAt(weirS), drop: 0.9, riverS: weirS },
    mill: {
      position: { x: wp.x - wp.tz * millSide * millOff, z: wp.z + wp.tx * millSide * millOff },
      heading: heading(wp.tx, wp.tz),
      waterLevel: riverWaterAt(weirS),
      wheelSide: millSide > 0 ? "left" : "right",
    },
  };

  // --- Vineyards & winery ---------------------------------------------------
  const winery = padOf("winery");
  const vineyards: VineyardSite = {
    id: "vineyards",
    terraces: { centre: { x: WINERY[0], z: WINERY[1] }, innerRadius: winery.r + 40, outerRadius: 620, contourStep: 2.2 },
    winery: { x: winery.x, y: winery.y!, z: winery.z, radius: winery.r },
    climb: climbOf(world, "winery-climb"),
  };

  // --- Railway, viaduct, level crossing ----------------------------------------
  const R = getRailway();
  const railAt = (s: number): SitePoint & { tx: number; tz: number } => {
    const f = Math.max(0, Math.min(R.xs.length - 1, s / R.step));
    const i = Math.min(R.xs.length - 2, Math.floor(f));
    const t = f - i;
    const dx = R.xs[i + 1] - R.xs[i];
    const dz = R.zs[i + 1] - R.zs[i];
    const l = Math.hypot(dx, dz) || 1;
    return { x: R.xs[i] + dx * t, y: R.ys[i] + (R.ys[i + 1] - R.ys[i]) * t, z: R.zs[i] + dz * t, tx: dx / l, tz: dz / l };
  };
  const railPath: SitePoint[] = [];
  for (let s = 0; s <= R.length; s += 10) railPath.push(pt(railAt(s)));
  const railway: RailwaySite = { path: railPath, viaducts: R.viaducts, tunnels: R.tunnels };
  /** Rail ∩ road edges: [edge, edge s, rail s]. */
  const crossings: { edge: RoadEdge; s: number; rs: number }[] = [];
  for (const e of world.roads.edges) {
    const L = e.line;
    for (let i = 0; i + 1 < L.count; i += 1) {
      const ax = L.xs[i];
      const az = L.zs[i];
      const bx = L.xs[i + 1];
      const bz = L.zs[i + 1];
      for (let k = 0; k + 1 < R.xs.length; k += 1) {
        const cx2 = R.xs[k];
        const cz2 = R.zs[k];
        const r1x = bx - ax;
        const r1z = bz - az;
        const r2x = R.xs[k + 1] - cx2;
        const r2z = R.zs[k + 1] - cz2;
        const den = r1x * r2z - r1z * r2x;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((cx2 - ax) * r2z - (cz2 - az) * r2x) / den;
        const u = ((cx2 - ax) * r1z - (cz2 - az) * r1x) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) crossings.push({ edge: e, s: (i + t) * L.step, rs: (k + u) * R.step });
      }
    }
  }
  // The valley viaduct: the viaduct span that strides over a road.
  let viaduct: ViaductSite | null = null;
  for (const [a, b] of R.viaducts) {
    const over = crossings.find((c) => c.rs >= a && c.rs <= b);
    if (!over && viaduct) continue;
    const deck: SitePoint[] = [];
    for (let s = a; s <= b; s += 10) deck.push(pt(railAt(s)));
    const piers: SitePoint[] = [];
    for (let s = a + 16; s < b - 8; s += 32) {
      const p = railAt(s);
      piers.push(sp(p.x, p.z));
    }
    const roadP = over ? edgePoint(over.edge, over.s) : null;
    viaduct = {
      id: `viaduct:${Math.round(a)}`,
      span: [a, b],
      start: pt(railAt(a)),
      end: pt(railAt(b)),
      deck,
      piers,
      crosses: over && roadP ? { edge: over.edge.id, s: over.s, position: pt(roadP), clearance: railAt(over.rs).y - roadP.y } : null,
    };
    if (over) break;
  }
  const lc = crossings.reduce((best, c) => {
    const d = Math.hypot(edgePoint(c.edge, c.s).x - LEVEL_CROSSING[0], edgePoint(c.edge, c.s).z - LEVEL_CROSSING[1]);
    return !best || d < best.d ? { c, d } : best;
  }, null as null | { c: (typeof crossings)[number]; d: number })!.c;
  const lcRoad = edgePoint(lc.edge, lc.s);
  const lcRail = railAt(lc.rs);
  const levelCrossing: LevelCrossingSite = {
    id: "level-crossing",
    position: pt(lcRoad),
    road: { edge: lc.edge.id, s: lc.s, heading: heading(lcRoad.tx, lcRoad.tz) },
    rail: { s: lc.rs, heading: heading(lcRail.tx, lcRail.tz), y: lcRail.y },
  };

  // --- Wind farm --------------------------------------------------------------
  const ridgeLine = resample(catmull(WIND_RIDGE, false, 8), 20);
  const ridge = ridgeLine.filter((_, i) => i % 5 === 0).map(([x, z]) => sp(x, z));
  const windHeading = heading(-Math.cos(0.64), -Math.sin(0.64));
  const turbines: WindFarmSite["turbines"] = [];
  {
    let acc = 0;
    for (let i = 1; i < ridgeLine.length; i += 1) {
      acc += Math.hypot(ridgeLine[i][0] - ridgeLine[i - 1][0], ridgeLine[i][1] - ridgeLine[i - 1][1]);
      if (acc >= 230) {
        acc = 0;
        // Sit on the crest: the highest point within 40 m across.
        const [x, z] = ridgeLine[i];
        const dx = ridgeLine[i][0] - ridgeLine[i - 1][0];
        const dz = ridgeLine[i][1] - ridgeLine[i - 1][1];
        const l = Math.hypot(dx, dz) || 1;
        let best = sp(x, z);
        for (let o = -40; o <= 40; o += 10) {
          const q = sp(x - (dz / l) * o, z + (dx / l) * o);
          if (q.y > best.y) best = q;
        }
        if (world.roadNear(best.x, best.z, 14, "")) continue;
        turbines.push({ ...best, heading: windHeading });
      }
    }
  }
  const windFarm: WindFarmSite = { id: "wind-farm", ridge, turbines };

  // --- Lava field ---------------------------------------------------------------
  const lavaLine = resample(catmull(LAVA.line, false, 8), 25);
  const off = (sgn: number) =>
    lavaLine.map(([x, z], i) => {
      const a = lavaLine[Math.max(0, i - 1)];
      const b = lavaLine[Math.min(lavaLine.length - 1, i + 1)];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const l = Math.hypot(dx, dz) || 1;
      return { x: x - (dz / l) * LAVA.half * sgn, z: z + (dx / l) * LAVA.half * sgn };
    });
  const lavaField: LavaFieldSite = {
    id: "lava-field",
    centreline: lavaLine.map(([x, z]) => ({ x, z })),
    halfWidth: LAVA.half,
    polygon: [...off(1), ...off(-1).reverse()],
  };

  // --- Hot springs ---------------------------------------------------------------
  const spr = padOf("hot-springs");
  const rng = createRng(4242);
  const pools: HotSpringsSite["pools"] = [];
  for (let k = 0; k < 5; k += 1) {
    const a = (k / 5) * Math.PI * 2 + rng() * 0.6;
    const d = 22 + rng() * 45;
    const x = HOT_SPRINGS[0] + Math.cos(a) * d;
    const z = HOT_SPRINGS[1] + Math.sin(a) * d;
    pools.push({ ...sp(x, z), r: 5 + rng() * 6 });
  }
  const hotSprings: HotSpringsSite = { id: "hot-springs", centre: { x: spr.x, y: spr.y!, z: spr.z }, radius: spr.r, pools };

  // --- Strade loop ---------------------------------------------------------------
  const chain = world.roads.chains.get("strade-loop") ?? [];
  const gravel = chain.filter((id) => edgeOf(world, id).kind === "strade");
  const links = chain.filter((id) => edgeOf(world, id).kind !== "strade");
  const stradeLoop: StradeLoopSite = {
    id: "strade-loop",
    gravel,
    links,
    length: chain.reduce((a, id) => a + edgeOf(world, id).line.length, 0),
    gravelLength: gravel.reduce((a, id) => a + edgeOf(world, id).line.length, 0),
  };

  // --- Villages, airfield, stadium ----------------------------------------------
  const villages: VillageSite[] = VILLAGES.map((v: XZ, i: number) => {
    const p = padOf(`village-${i}`);
    return { id: `village-${i}`, name: VILLAGE_NAMES[i], centre: { x: p.x, y: p.y!, z: p.z }, radius: p.r, blend: p.blend, index: i };
  });
  const air = padOf("airfield");
  const ax = Math.cos(AIRFIELD.angle);
  const az = Math.sin(AIRFIELD.angle);
  const airfield: AirfieldSite = {
    id: "airfield",
    centre: { x: air.x, y: air.y!, z: air.z },
    heading: heading(ax, az),
    length: AIRFIELD.length,
    width: AIRFIELD.width,
    ends: [
      { x: air.x - (ax * AIRFIELD.length) / 2, y: air.y!, z: air.z - (az * AIRFIELD.length) / 2 },
      { x: air.x + (ax * AIRFIELD.length) / 2, y: air.y!, z: air.z + (az * AIRFIELD.length) / 2 },
    ],
  };
  const st = padOf("stadium");
  const stadium: StadiumSite = { id: "stadium", centre: { x: STADIUM[0], y: st.y!, z: STADIUM[1] }, radius: st.r, heading: heading(1, 0) };

  if (!viaduct) throw new Error("mainlandSites: no railway viaduct");
  const sites: MainlandSites = {
    townSquare,
    castle,
    riverCrossings,
    towpath,
    watermill,
    vineyards,
    railway,
    viaduct,
    windFarm,
    lavaField,
    hotSprings,
    stradeLoop,
    villages,
    airfield,
    levelCrossing,
    stadium,
  };
  cached = { world, sites };
  return sites;
}

/** Town centre (for kits that only need the anchor). */
export const TOWN_CENTRE: V2 = { x: TOWN[0], z: TOWN[1] };
