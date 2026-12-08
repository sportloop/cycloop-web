import { createRng, loopDelta, smoothstep, wrap } from "../core/math";
import { ROAD_WIDTH, SEA_LEVEL, WORLD_SEED, getWorld, naturalHeight } from "./island";
import { coastDistance, farmWeight, inVillage } from "./biomes";
import { TRACK_HALF, isOnLiveTraffic, isOnTrafficCorridor } from "./traffic";
import { LOOP_ROAD } from "./roadNetwork";

/**
 * Land-use plan for the countryside — a pure, seeded, cached description of
 * farms that terrain, flora, props, fauna and traffic all read, so fields,
 * boundaries, tracks and farmsteads agree with each other.
 *
 * Algorithm (road-frontage strip subdivision, like real enclosure farms):
 *  1. Estates are picked along the race route where the land is low, flat
 *     and inland (plus a few back-country estates built on a straight farm
 *     lane, aligned with the contours). Each estate works in its own frame:
 *     (a = along the road / lane, o = away from it).
 *  2. An access lane runs from the road into the estate (perpendicular) and a
 *     cross track runs parallel to the road; the farmstead yard sits beside
 *     the lane. The rest is split into strips along `a`, then each strip into
 *     fields along `o` with randomised target sizes — so field edges line up
 *     with the road and with each other.
 *  3. Fields that would hit water, slopes, other roads or the village are
 *     dropped; the survivors get a land use from the estate's theme with
 *     adjacency/terrain rules (paddocks and orchards by the house, vines and
 *     olives on slopes, woodland at the back, no two equal neighbours).
 *  4. Every shared or outer edge becomes a boundary (hedge, dry-stone wall,
 *     fence or open headland) with gates where fields meet a track.
 *  5. A raster (≈1.4 m) stores the parcel id, distance to the parcel edge and
 *     distance to the nearest dirt track/yard for fast lookups and for the
 *     terrain shader.
 *
 * No three.js here: safe for SSR / a future server.
 */

export type LandUse =
  | "lavender"
  | "sunflower"
  | "wheat"
  | "ploughed"
  | "hay"
  | "pasture"
  | "orchard"
  | "vineyard"
  | "olive"
  | "woodland"
  | "yard"
  | "garden";

/** Stable order (shader tables index by this). */
export const LAND_USES: LandUse[] = [
  "lavender",
  "sunflower",
  "wheat",
  "ploughed",
  "hay",
  "pasture",
  "orchard",
  "vineyard",
  "olive",
  "woodland",
  "yard",
  "garden",
];

export type BoundaryKind = "hedge" | "wall" | "fence" | "none";

export type Parcel = {
  /** 1-based (0 = no parcel in the raster). */
  id: number;
  estate: number;
  use: LandUse;
  /** Closed polygon, world XZ pairs. */
  poly: number[];
  cx: number;
  cz: number;
  area: number;
  /** Unit vector along crop rows (the parcel's long axis). */
  rowX: number;
  rowZ: number;
  /** Row spacing in metres (0 = no rows). */
  spacing: number;
  /** Animals kept here (pasture only). */
  animals: "cow" | "sheep" | null;
};

export type Gate = { t: number; width: number };

export type Boundary = {
  kind: BoundaryKind;
  /** Polyline, world XZ pairs (≥ 2 points). */
  pts: number[];
  /** Gate openings along the polyline (arc length from the start). */
  gates: Gate[];
  /** Parcels either side (0 = none). */
  a: number;
  b: number;
};

export type TrackKind = "lane" | "field";

export type FarmTrack = {
  kind: TrackKind;
  pts: number[];
  half: number;
  estate: number;
  /**
   * Optional per-point floor (m) on the raster's dirt distance: ≥ ~1.1 reads
   * as plain worn dirt (no grass crown / ruts) — junction mouths, gateways.
   */
  floor?: number[];
};

/**
 * Where a dirt lane meets a paved road (race route or a live corridor): the
 * lane centre on the paved edge, the lane direction (away from the road), the
 * road tangent and the road normal towards the lane. The raster already holds
 * the flared dirt mouth; the renderer drapes an apron over the shoulder here.
 */
export type LaneJunction = {
  x: number;
  z: number;
  ux: number;
  uz: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  /** "route" = race route; otherwise the traffic corridor path id. */
  on: string;
};

export type FeatureKind =
  | "farmhouse"
  | "barn"
  | "shed"
  | "silo"
  | "haystore"
  | "tractor"
  | "pickup"
  | "trailer"
  | "plough"
  | "mower"
  | "trough"
  | "washing"
  | "mailbox"
  | "bales"
  | "fieldbales"
  | "gardenbeds"
  | "coop"
  | "logpile"
  | "gate"
  | "cow"
  | "sheep";

/** A thing to put somewhere: +Z of the model faces `yaw` (three.js Y rotation). */
export type Feature = { kind: FeatureKind; x: number; z: number; yaw: number; estate: number };

export type Farmstead = {
  estate: number;
  x: number;
  z: number;
  /** Yard parcel id. */
  yard: number;
  /** Where the lane meets the road / lane frontage (world). */
  mouth: [number, number];
};

export type WorkKind = "plough" | "mower" | "pickup";

/** Closed loop a working vehicle drives (world XZ pairs). */
export type WorkPath = { kind: WorkKind; pts: number[]; speed: number; estate: number };

export type LandRaster = {
  x0: number;
  z0: number;
  /** World size covered (metres) and resolution (texels per side). */
  size: number;
  n: number;
  id: Uint16Array;
  /** Distance to the parcel edge, 0.1 m units (0 outside parcels, 255 = far). */
  edge: Uint8Array;
  /** Distance to the nearest dirt track centre, 0.04 m units (255 = none). Yards read as rut-zone dirt. */
  dirt: Uint8Array;
};

export type LandscapePlan = {
  parcels: Parcel[];
  boundaries: Boundary[];
  tracks: FarmTrack[];
  junctions: LaneJunction[];
  farmsteads: Farmstead[];
  features: Feature[];
  work: WorkPath[];
  raster: LandRaster;
};

export const DIRT_UNIT = 0.04;
export const EDGE_UNIT = 0.1;
export const LANE_HALF = 1.7;

const SPACING: Record<LandUse, number> = {
  lavender: 1.9,
  sunflower: 1.6,
  wheat: 3.2,
  ploughed: 1.2,
  hay: 3.8,
  pasture: 0,
  orchard: 7.5,
  vineyard: 2.4,
  olive: 13,
  woodland: 0,
  yard: 0,
  garden: 1.4,
};

type Theme = {
  name: string;
  uses: Partial<Record<LandUse, number>>;
  frontage: BoundaryKind;
  internal: [BoundaryKind, number][];
  stock: BoundaryKind;
  yard: BoundaryKind;
  animals: "cow" | "sheep";
};

const THEMES: Theme[] = [
  {
    name: "provence",
    uses: { lavender: 3.2, sunflower: 2, wheat: 1.4, olive: 0.6, ploughed: 0.8, hay: 0.6, pasture: 0.4 },
    frontage: "wall",
    internal: [["none", 0.45], ["hedge", 0.35], ["wall", 0.2]],
    stock: "wall",
    yard: "wall",
    animals: "sheep",
  },
  {
    name: "dairy",
    uses: { pasture: 3.5, hay: 2, wheat: 1, woodland: 0.6, orchard: 0.7, ploughed: 0.6 },
    frontage: "hedge",
    internal: [["hedge", 0.7], ["fence", 0.3]],
    stock: "fence",
    yard: "fence",
    animals: "cow",
  },
  {
    name: "arable",
    uses: { wheat: 3, ploughed: 2, sunflower: 2, hay: 1, pasture: 1, lavender: 0.6 },
    frontage: "hedge",
    internal: [["hedge", 0.5], ["none", 0.5]],
    stock: "fence",
    yard: "wall",
    animals: "sheep",
  },
  {
    name: "vineyard",
    uses: { vineyard: 3.5, olive: 1.2, lavender: 1.2, orchard: 1, hay: 0.6, wheat: 0.5 },
    frontage: "wall",
    internal: [["none", 0.4], ["wall", 0.35], ["hedge", 0.25]],
    stock: "wall",
    yard: "wall",
    animals: "sheep",
  },
  {
    name: "orchard",
    uses: { orchard: 3, pasture: 2, hay: 1.2, sunflower: 1, woodland: 0.5 },
    frontage: "fence",
    internal: [["hedge", 0.6], ["fence", 0.4]],
    stock: "fence",
    yard: "fence",
    animals: "cow",
  },
];

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

type Frame = {
  point(a: number, o: number): [number, number];
  /** Unit vector along +a at a. */
  along(a: number): [number, number];
  /** Unit vector along +o at a. */
  out(a: number): [number, number];
  /** True for the race-route frame (frontage = public road). */
  road: boolean;
};

function routeFrame(side: 1 | -1): Frame {
  const route = getWorld().route;
  const s = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  return {
    road: true,
    point(a, o) {
      route.sample(a, s);
      return [s.x - s.tz * o * side, s.z + s.tx * o * side];
    },
    along(a) {
      route.sample(a, s);
      return [s.tx, s.tz];
    },
    out(a) {
      route.sample(a, s);
      return [-s.tz * side, s.tx * side];
    },
  };
}

function straightFrame(cx: number, cz: number, ux: number, uz: number, side: 1 | -1): Frame {
  const nx = -uz * side;
  const nz = ux * side;
  return {
    road: false,
    point: (a, o) => [cx + ux * a + nx * o, cz + uz * a + nz * o],
    along: () => [ux, uz],
    out: () => [nx, nz],
  };
}

// ---------------------------------------------------------------------------
// Site checks
// ---------------------------------------------------------------------------

/** Village stretch of the route (by distance) — no farms there. */
function villageD(d: number, L: number) {
  const w = wrap(d, L);
  return w > L - 600 || w < 380;
}

/** Slope over ~20 m (ignores the fine terrain ripple). */
export function broadSlope(x: number, z: number) {
  const d = 10;
  return Math.hypot(naturalHeight(x + d, z) - naturalHeight(x - d, z), naturalHeight(x, z + d) - naturalHeight(x, z - d)) / (2 * d);
}

/**
 * 2 = good, 1 = marginal (a few allowed per field), 0 = impossible.
 * `roads = false` ignores the rideable route roads: estates are *sited* as if
 * they weren't there (so adding a route doesn't reshuffle the farmland), and
 * only their fields/yards are then kept off the new roads.
 */
function landOk(x: number, z: number, roads = true): 0 | 1 | 2 {
  const h = naturalHeight(x, z);
  if (h < SEA_LEVEL + 3) return 0;
  if (coastDistance(x, z) < 22) return 0;
  // Village with a margin.
  if (inVillage(x * 0.88 + -120 * 0.12, z * 0.8 + 800 * 0.2)) return 0;
  if (roads ? isOnTrafficCorridor(x, z, 3) : isOnLiveTraffic(x, z, 3)) return 0;
  if (h > 82 || broadSlope(x, z) > 0.27) return 1;
  return 2;
}

/** Fields (not yards) stay this far inland of the shore (m). */
const FIELD_COAST_BUFFER = 40;

// Coarse occupancy so estates never overlap (8 m cells).
const OCC = 8;
const occupied = new Map<number, number>();
const occKey = (x: number, z: number) => (Math.floor(x / OCC) + 1000) * 4000 + (Math.floor(z / OCC) + 1000);

// ---------------------------------------------------------------------------
// Estate layout in frame coordinates
// ---------------------------------------------------------------------------

type Rect = { a0: number; a1: number; o0: number; o1: number; kind: "field" | "yard"; parcel: number };

type EstateSpec = {
  frame: Frame;
  a0: number;
  a1: number;
  oMin: number;
  oMax: number;
  /** Access lane (perpendicular) at this a; null = none. */
  lane: number | null;
  /** Cross track (parallel to the frontage) at this o; null = none. */
  cross: number | null;
  /** Yard column next to the lane: +1 / −1 side, null = no farmstead. */
  yardSide: 1 | -1 | null;
  /** Use an existing track (traffic farm loop) instead of drawing cross/lanes. */
  existingTracks?: boolean;
  /** The access lane is a rideable route road: no dirt lane, a wider gap (half gap, m). */
  pavedLane?: number;
  theme: Theme;
  /** Dress the farmstead + working vehicles (estates visible from the route). */
  showcase: boolean;
};

const LANE_GAP = LANE_HALF + 0.9;
/** Gap kept either side of the traffic farm loop (its corridor is wider). */
const EGAP = 5;
const YARD_W = 50;
const YARD_D = 46;

function splitRange(lo: number, hi: number, minW: number, maxW: number, rng: () => number): number[] {
  const cuts = [lo];
  let x = lo;
  while (hi - x > maxW) {
    const w = minW + rng() * (maxW - minW);
    if (hi - (x + w) < minW * 0.7) break;
    x += w;
    cuts.push(x);
  }
  cuts.push(hi);
  return cuts;
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

let cached: LandscapePlan | null = null;

export function getLandscape(): LandscapePlan {
  if (cached) return cached;
  cached = buildPlan();
  return cached;
}

function buildPlan(): LandscapePlan {
  const world = getWorld();
  const route = world.route;
  const L = route.length;
  const rng = createRng(WORLD_SEED + 777);
  occupied.clear();

  const parcels: Parcel[] = [];
  const boundaries: Boundary[] = [];
  const tracks: FarmTrack[] = [];
  const farmsteads: Farmstead[] = [];
  const features: Feature[] = [];
  const work: WorkPath[] = [];

  // --- 1. Pick estates along the route --------------------------------------
  const specs: EstateSpec[] = [];
  const themeOf = (k: number) => THEMES[k % THEMES.length];

  // The traffic farm loop (route 430–830, left/inland, offsets 24 / 78) is this estate's track.
  specs.push({
    frame: routeFrame(-1),
    a0: 440,
    a1: 820,
    oMin: 12,
    oMax: 190,
    lane: 640,
    cross: null,
    yardSide: 1,
    existingTracks: true,
    theme: THEMES[0],
    showcase: true,
  });

  const siteScore = (d: number, side: 1 | -1, len: number, depth: number) => {
    const f = routeFrame(side);
    let ok = 0;
    let n = 0;
    let fw = 0;
    for (let a = d - len / 2; a <= d + len / 2; a += 30) {
      if (villageD(a, L)) return 0;
      for (let o = 20; o <= depth; o += 30) {
        const [x, z] = f.point(a, o);
        n += 1;
        const near = route.nearest(x, z, o + 25);
        if (!near || Math.abs(loopDelta(near.index * route.step, a, L)) > 40) continue;
        if (o > 20 && route.nearest(x, z, 18)) continue;
        if (landOk(x, z, false) < 2) continue;
        if (occupied.has(occKey(x, z))) continue;
        ok += 1;
        const h = naturalHeight(x, z);
        fw += farmWeight(x, z, h, coastDistance(x, z));
      }
    }
    return n ? (ok / n) * (0.45 + 0.55 * (fw / Math.max(1, ok))) : 0;
  };

  // Reserve the loop estate first.
  const claimRange = (spec: EstateSpec) => {
    const owner = specs.indexOf(spec);
    for (let a = spec.a0 - 4; a <= spec.a1 + 4; a += 5) {
      for (let o = spec.oMin; o <= spec.oMax + 4; o += 5) {
        const [x, z] = spec.frame.point(a, o);
        const k = occKey(x, z);
        if (!occupied.has(k)) occupied.set(k, owner);
      }
    }
  };
  claimRange(specs[0]);

  const cands: { d: number; side: 1 | -1; score: number }[] = [];
  for (let d = 0; d < L; d += 40) {
    for (const side of [-1, 1] as const) {
      const s = siteScore(d, side, 360, 170);
      if (s > 0.55) cands.push({ d, side, score: s + rng() * 0.05 });
    }
  }
  cands.sort((p, q) => q.score - p.score);
  const chosen: { d: number; side: 1 | -1 }[] = [];
  for (const c of cands) {
    if (chosen.length >= 7) break;
    if (chosen.some((o) => Math.abs(loopDelta(o.d, c.d, L)) < (o.side === c.side ? 480 : 160))) continue;
    if (siteScore(c.d, c.side, 360, 170) < 0.5) continue;
    chosen.push(c);
    const half = 190 + rng() * 40;
    const spec: EstateSpec = {
      frame: routeFrame(c.side),
      a0: c.d - half,
      a1: c.d + half,
      oMin: 12,
      oMax: 150 + rng() * 60,
      lane: c.d + (rng() - 0.5) * 80,
      cross: 70 + rng() * 25,
      yardSide: rng() < 0.5 ? 1 : -1,
      theme: themeOf(1 + chosen.length),
      showcase: true,
    };
    specs.push(spec);
    claimRange(spec);
  }

  // --- 2. Back-country estates on straight lanes (seen from the climb) ------
  const back: { x: number; z: number }[] = [];
  for (let gx = -1150; gx <= 1150; gx += 55) {
    for (let gz = -1150; gz <= 1150; gz += 55) {
      const x = gx + (rng() - 0.5) * 30;
      const z = gz + (rng() - 0.5) * 30;
      if (landOk(x, z, false) < 2 || route.nearest(x, z, 150)) continue;
      const h = naturalHeight(x, z);
      const w = farmWeight(x, z, h, coastDistance(x, z));
      if (w < 0.6 || broadSlope(x, z) > 0.12) continue;
      back.push({ x, z });
    }
  }
  for (let i = back.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [back[i], back[j]] = [back[j], back[i]];
  }
  let backCount = 0;
  for (const p of back) {
    if (backCount >= 9) break;
    if (occupied.has(occKey(p.x, p.z))) continue;
    // Spine along the contour (perpendicular to the downhill gradient).
    const e = 25;
    const gx = naturalHeight(p.x + e, p.z) - naturalHeight(p.x - e, p.z);
    const gz = naturalHeight(p.x, p.z + e) - naturalHeight(p.x, p.z - e);
    let ux = -gz;
    let uz = gx;
    const gl = Math.hypot(ux, uz);
    if (gl < 0.3) {
      ux = Math.cos(0.16);
      uz = Math.sin(0.16);
    } else {
      ux /= gl;
      uz /= gl;
    }
    let free = true;
    for (let a = -170; a <= 170 && free; a += 20) {
      for (let o = -130; o <= 130 && free; o += 20) {
        const x = p.x + ux * a - uz * o;
        const z = p.z + uz * a + ux * o;
        if (occupied.has(occKey(x, z))) free = false;
      }
    }
    if (!free) continue;
    backCount += 1;
    const theme = themeOf(Math.floor(rng() * THEMES.length));
    const half = 140 + rng() * 40;
    const yardSide = rng() < 0.5 ? 1 : -1;
    for (const side of [1, -1] as const) {
      const spec: EstateSpec = {
        frame: straightFrame(p.x, p.z, ux, uz, side),
        a0: -half,
        a1: half,
        oMin: LANE_GAP,
        oMax: 95 + rng() * 40,
        lane: null,
        cross: null,
        yardSide: side === 1 ? yardSide : null,
        theme,
        showcase: false,
      };
      specs.push(spec);
      claimRange(spec);
    }
    // The spine lane itself.
    const pts: number[] = [];
    for (let a = -half - 10; a <= half + 10; a += 6) pts.push(p.x + ux * a, p.z + uz * a);
    tracks.push({ kind: "lane", pts, half: LANE_HALF, estate: specs.length - 1 });
  }

  // --- 2b. Lanes the route roads were built along ----------------------------
  // Sited as if the roads weren't there; where a road runs along a lane or a
  // back-country spine, the road *is* that lane: drop the dirt track and keep
  // the fields back from the (wider) road.
  const roadAlong = (pts: [number, number][]) => {
    let on = 0;
    let half = 0;
    for (const [x, z] of pts) {
      const r = world.traffic.roadsNear(x, z, -0.5)[0];
      if (r) {
        on += 1;
        half = Math.max(half, world.traffic.roads.find((p) => p.id === r.id)!.half);
      }
    }
    return on >= pts.length * 0.7 ? half : 0;
  };
  for (let t = tracks.length - 1; t >= 0; t -= 1) {
    const tr = tracks[t];
    const pts: [number, number][] = [];
    for (let i = 4; i + 1 < tr.pts.length - 4; i += 4) pts.push([tr.pts[i], tr.pts[i + 1]]);
    const half = pts.length >= 4 ? roadAlong(pts) : 0;
    if (!half) continue;
    tracks.splice(t, 1);
    // (Only spines exist yet; a spine's two halves are the last two specs pushed with it.)
    specs[tr.estate].oMin = half + 3.6;
    specs[tr.estate - 1].oMin = half + 3.6;
  }
  for (const spec of specs) {
    if (!spec.frame.road || spec.lane === null) continue;
    const pts: [number, number][] = [];
    for (let o = 16; o <= 70; o += 6) pts.push(spec.frame.point(spec.lane, o));
    const half = roadAlong(pts);
    if (half) spec.pavedLane = half + 3.4;
  }

  // --- 3. Lay out every estate -------------------------------------------------
  specs.forEach((spec, ei) => layoutEstate(spec, ei));

  function layoutEstate(spec: EstateSpec, ei: number) {
    const { frame } = spec;
    const GAP = spec.pavedLane ?? LANE_GAP;
    const er = createRng(WORLD_SEED + 1000 + ei * 17);
    const theme = spec.theme;

    const valid = (a: number, o: number): 0 | 1 | 2 => {
      const [x, z] = frame.point(a, o);
      const owner = occupied.get(occKey(x, z));
      if (owner !== undefined && owner !== ei && !(spec.frame === specs[owner]?.frame)) {
        // Two halves of a back-country estate share a spine; anything else is someone else's land.
        if (specs[owner].frame.road || frame.road || specs[owner].theme !== theme) return 0;
      }
      const land = landOk(x, z);
      if (!land) return 0;
      if (frame.road) {
        const near = route.nearest(x, z, o + 30);
        if (!near || Math.abs(loopDelta(near.index * route.step, a, L)) > 45) return 0;
        if (route.nearest(x, z, 11.5)) return 0;
        if (villageD(a, L)) return 0;
      } else if (route.nearest(x, z, 26)) return 0;
      return land;
    };
    const rectValid = (r: { a0: number; a1: number; o0: number; o1: number }) => {
      const na = Math.max(1, Math.ceil((r.a1 - r.a0) / 9));
      const no = Math.max(1, Math.ceil((r.o1 - r.o0) / 9));
      let soft = 0;
      for (let i = 0; i <= na; i += 1) {
        for (let j = 0; j <= no; j += 1) {
          const a = r.a0 + 0.8 + ((r.a1 - r.a0 - 1.6) * i) / na;
          const o = r.o0 + 0.8 + ((r.o1 - r.o0 - 1.6) * j) / no;
          const v = valid(a, o);
          if (v === 0) return false;
          if (v === 1) soft += 1;
        }
      }
      return soft <= (na + 1) * (no + 1) * 0.15;
    };

    // Tracks first (they shape the strips).
    let lane = spec.lane;
    let yardRect: Rect | null = null;
    if (spec.yardSide !== null) {
      // Slide the lane until the yard fits.
      const tries = spec.lane === null || spec.pavedLane ? [0] : [0, 30, -30, 60, -60, 90, -90];
      const base = spec.lane ?? (spec.a0 + spec.a1) / 2;
      for (const t of tries) {
        for (const ys of [spec.yardSide, -spec.yardSide as 1 | -1]) {
          const la = base + t;
          const yo0 = spec.existingTracks
            ? 78 + EGAP
            : spec.cross !== null
              ? Math.max(spec.oMin + 22, spec.cross - YARD_D - GAP)
              : spec.oMin + (frame.road ? 30 : 0);
          const r: Rect = {
            a0: ys > 0 ? la + GAP : la - GAP - YARD_W,
            a1: ys > 0 ? la + GAP + YARD_W : la - GAP,
            o0: yo0,
            o1: yo0 + YARD_D,
            kind: "yard",
            parcel: 0,
          };
          if (r.a0 < spec.a0 + 20 || r.a1 > spec.a1 - 20) continue;
          if (!rectValid(r)) continue;
          lane = la;
          yardRect = r;
          spec.yardSide = ys;
          break;
        }
        if (yardRect) break;
      }
      if (!yardRect && frame.road) lane = spec.lane;
    }
    // Columns along a (lane gap + yard column are fixed cuts).
    const fixed: [number, number][] = [];
    if (lane !== null && spec.lane !== null) fixed.push([lane - GAP, lane + GAP]);
    const intervals: [number, number][] = [];
    {
      let lo = spec.a0;
      for (const [g0, g1] of fixed.sort((p, q) => p[0] - q[0])) {
        if (g0 > lo) intervals.push([lo, g0]);
        lo = g1;
      }
      if (spec.a1 > lo) intervals.push([lo, spec.a1]);
    }
    const rows = (lo: number, hi: number) => {
      const out: [number, number][] = [];
      const ranges: [number, number][] =
        spec.cross !== null
          ? [[lo, spec.cross - GAP], [spec.cross + GAP, hi]]
          : spec.existingTracks
            ? [[lo, 24 - EGAP], [24 + EGAP, 78 - EGAP], [78 + EGAP, hi]]
            : [[lo, hi]];
      for (const [r0, r1] of ranges) {
        if (r1 - r0 < 14) continue;
        const cuts = splitRange(r0, r1, 42, 95, er);
        for (let i = 0; i < cuts.length - 1; i += 1) out.push([cuts[i], cuts[i + 1]]);
      }
      return out;
    };
    const rects: Rect[] = [];
    for (const [i0, i1] of intervals) {
      // Keep the yard column as one cut.
      const cuts: number[] = [];
      if (yardRect && yardRect.a0 >= i0 - 0.01 && yardRect.a1 <= i1 + 0.01) {
        const left = splitRange(i0, yardRect.a0, 40, 85, er);
        const right = splitRange(yardRect.a1, i1, 40, 85, er);
        cuts.push(...left, ...right);
      } else cuts.push(...splitRange(i0, i1, 40, 85, er));
      const uniq = cuts.filter((c, k) => k === 0 || c - cuts[k - 1] > 0.5);
      for (let k = 0; k < uniq.length - 1; k += 1) {
        const a0 = uniq[k];
        const a1 = uniq[k + 1];
        const isYardCol = yardRect && Math.abs(a0 - yardRect.a0) < 0.6 && Math.abs(a1 - yardRect.a1) < 0.6;
        if (isYardCol && yardRect) {
          // Paddock in front, yard, fields behind.
          if (yardRect.o0 - spec.oMin > 14) {
            for (const [o0, o1] of rows(spec.oMin, yardRect.o0)) rects.push({ a0, a1, o0, o1, kind: "field", parcel: 0 });
          }
          rects.push(yardRect);
          const back0 = spec.cross !== null && Math.abs(yardRect.o1 - (spec.cross - GAP)) < 1 ? spec.cross + GAP : yardRect.o1;
          for (const [o0, o1] of splitRange(back0, spec.oMax, 42, 95, er).map((c, idx, arr) => [c, arr[idx + 1]] as [number, number]).slice(0, -1)) {
            if (o1 - o0 > 14) rects.push({ a0, a1, o0, o1, kind: "field", parcel: 0 });
          }
        } else {
          for (const [o0, o1] of rows(spec.oMin, spec.oMax)) rects.push({ a0, a1, o0, o1, kind: "field", parcel: 0 });
        }
      }
    }

    // Validate → parcels. Shrink fields at the back before giving up on them.
    // Fields also keep a shore buffer (corners and edge samples), so no crop
    // runs onto the beach / dunes or leaves a sliver along the coast.
    const coastOk = (r: { a0: number; a1: number; o0: number; o1: number }) => {
      const na = Math.max(1, Math.ceil((r.a1 - r.a0) / 12));
      const no = Math.max(1, Math.ceil((r.o1 - r.o0) / 12));
      for (let i = 0; i <= na; i += 1)
        for (let j = 0; j <= no; j += 1) {
          if (i > 0 && i < na && j > 0 && j < no) continue;
          const [x, z] = frame.point(r.a0 + ((r.a1 - r.a0) * i) / na, r.o0 + ((r.o1 - r.o0) * j) / no);
          if (coastDistance(x, z) < FIELD_COAST_BUFFER || naturalHeight(x, z) < SEA_LEVEL + 4.5) return false;
        }
      return true;
    };
    const fieldValid = (r: Rect) => rectValid(r) && (r.kind === "yard" || coastOk(r));
    const keep: Rect[] = [];
    for (const r of rects) {
      if (fieldValid(r)) {
        keep.push(r);
        continue;
      }
      if (r.kind === "yard") continue;
      let o1 = r.o1;
      while (o1 - r.o0 > 30) {
        o1 -= 10;
        if (fieldValid({ ...r, o1 })) {
          keep.push({ ...r, o1 });
          break;
        }
      }
    }
    if (!keep.length) return;

    // Tracks: only as far as there are fields beside them.
    if (spec.lane !== null && lane !== null && !spec.pavedLane) {
      let oEnd = spec.oMin;
      for (const r of keep) if (Math.abs(r.a0 - (lane + GAP)) < 0.1 || Math.abs(r.a1 - (lane - GAP)) < 0.1) oEnd = Math.max(oEnd, r.o1);
      const pts: number[] = [];
      const flush = () => {
        if (pts.length >= 4) tracks.push({ kind: "lane", pts: pts.splice(0), half: LANE_HALF, estate: ei });
        pts.length = 0;
      };
      for (let o = frame.road ? ROAD_WIDTH / 2 + 0.3 : spec.oMin; o <= oEnd - 2; o += 3) {
        const [x, z] = frame.point(lane, o);
        // Paved corridors break the lane (a junction mouth on each side, see
        // `laneJunctions`); the dirt farm loop is simply crossed.
        if (o > spec.oMin && isOnTrafficCorridor(x, z, 0.5) && !nearFarmLoop(x, z)) {
          flush();
          continue;
        }
        pts.push(x, z);
      }
      flush();
    }
    if (spec.cross !== null) {
      let aMin = Infinity;
      let aMax = -Infinity;
      for (const r of keep) {
        if (Math.abs(r.o1 - (spec.cross - GAP)) < 0.1 || Math.abs(r.o0 - (spec.cross + GAP)) < 0.1) {
          aMin = Math.min(aMin, r.a0);
          aMax = Math.max(aMax, r.a1);
        }
      }
      if (lane !== null && spec.lane !== null) {
        aMin = Math.min(aMin, lane);
        aMax = Math.max(aMax, lane);
      }
      // Broken where a route road crosses it (it just stops at the verge each side).
      let pts: number[] = [];
      const flush = () => {
        if (pts.length >= 8) tracks.push({ kind: "field", pts, half: TRACK_HALF, estate: ei });
        pts = [];
      };
      for (let a = aMin + 2; a <= aMax - 2; a += 4) {
        const [x, z] = frame.point(a, spec.cross);
        if (world.traffic.roadsNear(x, z, 1.5).length) flush();
        else pts.push(x, z);
      }
      flush();
    }

    // Land use.
    const yardKept = keep.find((r) => r.kind === "yard") ?? null;
    const centre = (r: Rect) => frame.point((r.a0 + r.a1) / 2, (r.o0 + r.o1) / 2);
    const yc = yardKept ? centre(yardKept) : null;
    const uses = new Map<Rect, LandUse>();
    const adjacent = (p: Rect, q: Rect) => {
      const ta = Math.min(p.a1, q.a1) - Math.max(p.a0, q.a0);
      const to = Math.min(p.o1, q.o1) - Math.max(p.o0, q.o0);
      return (ta > -GAP * 2 - 0.1 && to > 1) || (to > -GAP * 2 - 0.1 && ta > 1);
    };
    const order = [...keep].sort((p, q) => {
      if (!yc) return p.o0 - q.o0;
      const [px, pz] = centre(p);
      const [qx, qz] = centre(q);
      return Math.hypot(px - yc[0], pz - yc[1]) - Math.hypot(qx - yc[0], qz - yc[1]);
    });
    for (const r of order) {
      if (r.kind === "yard") {
        uses.set(r, "yard");
        continue;
      }
      const [cx, cz] = centre(r);
      const slope = broadSlope(cx, cz);
      const back = (r.o0 - spec.oMin) / Math.max(1, spec.oMax - spec.oMin);
      const nearYard = yc ? Math.hypot(cx - yc[0], cz - yc[1]) < 90 : false;
      let best: LandUse = "pasture";
      let bestS = -1;
      for (const [use, w0] of Object.entries(theme.uses) as [LandUse, number][]) {
        let w = w0 * (0.6 + er() * 0.8);
        const arable = use === "lavender" || use === "sunflower" || use === "wheat" || use === "ploughed";
        if (arable) w *= 1 - smoothstep(0.06, 0.16, slope) * 0.8;
        if (use === "vineyard" || use === "olive") w *= 0.6 + smoothstep(0.03, 0.12, slope) * 1.2;
        if (use === "woodland") w *= 0.3 + back * 1.6 + slope * 4;
        if ((use === "pasture" || use === "orchard") && nearYard) w *= 2.2;
        if (arable && back < 0.4 && frame.road) w *= 1.25;
        for (const [q, u] of uses) if (u === use && adjacent(r, q)) w *= use === "pasture" ? 0.45 : 0.15;
        if (w > bestS) {
          bestS = w;
          best = use;
        }
      }
      uses.set(r, best);
    }
    // A garden plot beside the yard if the paddock in front is small.

    for (const r of keep) {
      const use = uses.get(r)!;
      const poly: number[] = [];
      const seg = (fa: (t: number) => [number, number], len: number) => {
        const n = Math.max(1, Math.ceil(len / 8));
        for (let i = 0; i < n; i += 1) poly.push(...fa(i / n));
      };
      seg((t) => frame.point(r.a0 + (r.a1 - r.a0) * t, r.o0), r.a1 - r.a0);
      seg((t) => frame.point(r.a1, r.o0 + (r.o1 - r.o0) * t), 1);
      seg((t) => frame.point(r.a1 - (r.a1 - r.a0) * t, r.o1), r.a1 - r.a0);
      seg((t) => frame.point(r.a0, r.o1 - (r.o1 - r.o0) * t), 1);
      const [cx, cz] = centre(r);
      const longA = r.a1 - r.a0 >= r.o1 - r.o0;
      const [rx, rz] = longA ? frame.along((r.a0 + r.a1) / 2) : frame.out((r.a0 + r.a1) / 2);
      const p: Parcel = {
        id: parcels.length + 1,
        estate: ei,
        use,
        poly,
        cx,
        cz,
        area: polyArea(poly),
        rowX: rx,
        rowZ: rz,
        spacing: SPACING[use],
        animals: use === "pasture" ? theme.animals : null,
      };
      parcels.push(p);
      r.parcel = p.id;
    }

    // --- Boundaries: every rect edge, split where neighbours change. -------
    type Edge = { fixedA: boolean; v: number; t0: number; t1: number; owner: Rect; dir: 1 | -1 };
    const edges: Edge[] = [];
    for (const r of keep) {
      edges.push({ fixedA: false, v: r.o0, t0: r.a0, t1: r.a1, owner: r, dir: -1 });
      edges.push({ fixedA: false, v: r.o1, t0: r.a0, t1: r.a1, owner: r, dir: 1 });
      edges.push({ fixedA: true, v: r.a0, t0: r.o0, t1: r.o1, owner: r, dir: -1 });
      edges.push({ fixedA: true, v: r.a1, t0: r.o0, t1: r.o1, owner: r, dir: 1 });
    }
    const pick = (opts: [BoundaryKind, number][], u: number) => {
      let acc = 0;
      for (const [k, w] of opts) {
        acc += w;
        if (u < acc) return k;
      }
      return opts[opts.length - 1][0];
    };
    const trackAt = (e: Edge) => {
      if (e.fixedA) return lane !== null && spec.lane !== null && Math.abs(Math.abs(e.v - lane) - GAP) < 0.05;
      if (spec.cross !== null && Math.abs(Math.abs(e.v - spec.cross) - GAP) < 0.05) return true;
      if (spec.existingTracks && (Math.abs(Math.abs(e.v - 24) - EGAP) < 0.05 || Math.abs(Math.abs(e.v - 78) - EGAP) < 0.05)) return true;
      return !frame.road && Math.abs(e.v - spec.oMin) < 0.05 && e.dir === -1;
    };
    const gatedParcels = new Set<Rect>();
    for (const e of edges) {
      // Neighbours across this edge.
      const across = keep.filter(
        (q) =>
          q !== e.owner &&
          (e.fixedA ? Math.abs((e.dir > 0 ? q.a0 : q.a1) - e.v) < 0.05 : Math.abs((e.dir > 0 ? q.o0 : q.o1) - e.v) < 0.05) &&
          Math.min(e.t1, e.fixedA ? q.o1 : q.a1) - Math.max(e.t0, e.fixedA ? q.o0 : q.a0) > 0.5
      );
      const breaks = new Set<number>([e.t0, e.t1]);
      for (const q of across) {
        const [q0, q1] = e.fixedA ? [q.o0, q.o1] : [q.a0, q.a1];
        if (q0 > e.t0 && q0 < e.t1) breaks.add(q0);
        if (q1 > e.t0 && q1 < e.t1) breaks.add(q1);
      }
      const bs = [...breaks].sort((p, q) => p - q);
      for (let k = 0; k < bs.length - 1; k += 1) {
        const t0 = bs[k];
        const t1 = bs[k + 1];
        if (t1 - t0 < 1) continue;
        const mid = (t0 + t1) / 2;
        const other = across.find((q) => (e.fixedA ? q.o0 <= mid && q.o1 >= mid : q.a0 <= mid && q.a1 >= mid)) ?? null;
        // Draw shared edges once.
        if (other && keep.indexOf(other) < keep.indexOf(e.owner)) continue;
        const u1 = uses.get(e.owner)!;
        const u2 = other ? uses.get(other)! : null;
        const onTrack = !other && trackAt(e);
        const onRoad = !other && !e.fixedA && frame.road && e.dir === -1 && Math.abs(e.v - spec.oMin) < 0.05;
        const stock = u1 === "pasture" || u2 === "pasture";
        const h = er();
        let kind: BoundaryKind;
        if (u1 === "yard" || u2 === "yard") kind = theme.yard;
        else if (onRoad) kind = theme.frontage;
        else if (stock) kind = h < 0.5 && theme.internal.some(([k]) => k === "hedge") ? "hedge" : theme.stock;
        else if (u1 === "woodland" && (u2 === "woodland" || !u2)) kind = "none";
        else if (onTrack) kind = pick([["none", 0.55], [theme.frontage === "wall" ? "wall" : "hedge", 0.45]], h);
        else if (!other) kind = "hedge";
        else kind = pick(theme.internal, h);
        if (kind === "none" && !stock) continue;
        const pts: number[] = [];
        const len = t1 - t0;
        const n = Math.max(1, Math.ceil(len / (e.fixedA ? 50 : 6)));
        for (let i = 0; i <= n; i += 1) {
          const t = t0 + (len * i) / n;
          pts.push(...(e.fixedA ? frame.point(e.v, t) : frame.point(t, e.v)));
        }
        const b: Boundary = { kind, pts, gates: [], a: e.owner.parcel, b: other ? other.parcel : 0 };
        const wl = polyLength(pts);
        // Gates: fields open onto tracks / the road near the lane; yards open onto the lane.
        if ((onTrack || onRoad) && kind !== "none" && wl > 14) {
          let t = wl / 2;
          if (lane !== null && spec.lane !== null && !e.fixedA) {
            // Gate toward the lane end of the edge.
            const fromLane = Math.abs(t0 - lane) < Math.abs(t1 - lane) ? 1 : -1;
            t = fromLane > 0 ? Math.min(wl - 6, 9) : Math.max(6, wl - 9);
          }
          if (u1 === "yard" || u2 === "yard") t = wl * 0.42;
          if (!onRoad || !gatedParcels.has(e.owner)) {
            b.gates.push({ t, width: u1 === "yard" ? 7 : 4.2 });
            gatedParcels.add(e.owner);
            // Yard gateway: worn dirt from the lane through the gate into the yard's rut zone.
            if ((u1 === "yard" || u2 === "yard") && onTrack) {
              const [gx, gz, gtx, gtz] = pointAlong(pts, t);
              for (const k of [-1.3, 1.3]) {
                const cx = gx + gtx * k;
                const cz = gz + gtz * k;
                tracks.push({ kind: "field", pts: [cx + gtz * 3.8, cz - gtx * 3.8, cx - gtz * 3.8, cz + gtx * 3.8], half: LANE_HALF, estate: ei, floor: [1.15, 1.15] });
              }
            }
          }
        }
        boundaries.push(b);
      }
    }

    // --- Farmstead -----------------------------------------------------------
    if (yardKept && spec.yardSide !== null && lane !== null) {
      const ys = spec.yardSide;
      const yr = yardKept;
      // Local frame: u away from the lane, v away from the frontage.
      const am = (yr.a0 + yr.a1) / 2;
      const [ox, oz] = frame.point(ys > 0 ? yr.a0 : yr.a1, yr.o0);
      const [tx0, tz0] = frame.along(am);
      const [nx, nz] = frame.out(am);
      const ux = tx0 * ys;
      const uz = tz0 * ys;
      const P = (u: number, v: number): [number, number] => [ox + ux * u + nx * v, oz + uz * u + nz * v];
      // three.js yaw that points a model's +Z along (dx, dz).
      const yawTo = (dx: number, dz: number) => Math.atan2(dx, dz);
      const toLane = yawTo(-ux, -uz);
      const toRoad = yawTo(-nx, -nz);
      const fwd = yawTo(ux, uz);
      const back = yawTo(nx, nz);
      const yardP = parcels[yr.parcel - 1];
      const F = (kind: FeatureKind, u: number, v: number, yaw: number) => {
        const [x, z] = P(u, v);
        features.push({ kind, x, z, yaw, estate: ei });
      };
      F("farmhouse", 14, 12, toRoad);
      F("gardenbeds", 14, 3.6, toRoad);
      F("washing", 4.5, 19, toLane + Math.PI / 2);
      F("barn", 36, 31, toLane);
      F("shed", 13, 36, fwd);
      F("silo", 44, 12, toRoad);
      F("silo", 44, 18.5, toRoad);
      F("haystore", 43, 40, toLane);
      F("bales", 33, 41.5, fwd);
      F("logpile", 4, 8, toLane);
      F("trough", 30, 6, toRoad);
      if (spec.showcase || er() < 0.5) {
        F("tractor", 21, 35, back);
        F("pickup", 25, 15, toLane + 0.3);
        F("trailer", 29, 24, fwd + 0.2);
        F("plough", 7, 33, fwd);
        F("mower", 20, 42, fwd);
        F("coop", 6, 26, toLane);
      }
      const mouth = frame.road ? frame.point(lane, ROAD_WIDTH / 2 + 1) : frame.point(lane, spec.oMin);
      if (frame.road) {
        const [mx, mz] = frame.point(lane + 5.2 * (ys > 0 ? -1 : 1), 10);
        features.push({ kind: "mailbox", x: mx, z: mz, yaw: yawTo(-nx, -nz), estate: ei });
      }
      farmsteads.push({ estate: ei, x: yardP.cx, z: yardP.cz, yard: yardP.id, mouth });

      // Working vehicles (estates near the route only).
      if (spec.showcase && frame.road) {
        // Pickup shuttling between the road end of the lane and the yard:
        // up the lane, in through the yard gate, a lap of the yard, back out.
        const pts: number[] = [];
        const U = (u: number, v: number) => pts.push(...P(u, v));
        const vStart = spec.oMin + 1 - yr.o0;
        const vR = ROAD_WIDTH / 2 + 1.2 - yr.o0;
        for (let v = vStart; v < 10; v += 4) U(-GAP, v);
        const wp: [number, number][] = [
          [-GAP, 12],
          [-1, 17],
          [5, 19.5],
          [14, 19],
          [22, 16.5],
          [29, 19],
          [31, 25],
          [27, 30],
          [20, 29],
          [12, 24],
          [4, 21.5],
          [-0.5, 20],
          [-GAP, 15],
        ];
        for (const [u, v] of wp) U(u, v);
        for (let v = 11; v > vStart; v -= 4) U(-GAP + 0.01, v);
        // Bulb turn on the verge at the road end (never on the tarmac).
        U(-GAP + 2.6, vStart - 3);
        U(-GAP + 2.4, vR + 1.2);
        U(-GAP, vR);
        U(-GAP - 2.4, vR + 1.2);
        U(-GAP - 2.6, vStart - 3);
        work.push({ kind: "pickup", pts: smoothLoop(pts), speed: 4.5, estate: ei });
      }
    }

    // Field work: a tractor ploughing / mowing the field nearest the road.
    if (spec.showcase && frame.road) {
      const cands2 = keep
        .filter((r) => r.kind === "field" && ["ploughed", "hay", "wheat"].includes(uses.get(r)!) && r.o1 - r.o0 > 30 && r.a1 - r.a0 > 30)
        .sort((p, q) => p.o0 - q.o0);
      const r = cands2[0];
      if (r) {
        const use = uses.get(r)!;
        const inset = 4.5;
        const lanes: number[] = [];
        const longA = r.a1 - r.a0 >= r.o1 - r.o0;
        const pts: number[] = [];
        const step = use === "ploughed" ? 5 : 6;
        const [s0, s1] = longA ? [r.o0 + inset, r.o1 - inset] : [r.a0 + inset, r.a1 - inset];
        const [l0, l1] = longA ? [r.a0 + inset + 3, r.a1 - inset - 3] : [r.o0 + inset + 3, r.o1 - inset - 3];
        for (let s = s0; s <= s1 - step; s += step * 2) lanes.push(s);
        // Boustrophedon: up one run, U-turn onto the next, back down; then hop over.
        for (const s of lanes) {
          const n = Math.ceil((l1 - l0) / 4);
          for (let i = 0; i <= n; i += 1) {
            const l = l0 + ((l1 - l0) * i) / n;
            pts.push(...(longA ? frame.point(l, s) : frame.point(s, l)));
          }
          // U-turn over to the return run (s + step), then back.
          const back: number[] = [];
          for (let i = n; i >= 0; i -= 1) {
            const l = l0 + ((l1 - l0) * i) / n;
            back.push(...(longA ? frame.point(l, s + step) : frame.point(s + step, l)));
          }
          pts.push(...back);
        }
        // Return along the headland to the first lane.
        if (pts.length > 8) work.push({ kind: use === "ploughed" ? "plough" : "mower", pts: smoothLoop(pts), speed: 3.2, estate: ei });
      }
    }
  }

  // Animals + bales as features inside their parcels.
  for (const p of parcels) {
    if (p.use === "hay" && hashOf(p.id, 3) < 0.7) {
      const n = Math.min(5, Math.floor(p.area / 900));
      for (let k = 0; k < n; k += 1) {
        const [x, z] = interiorPoint(p, k * 7 + 1, 7);
        if (x !== null) features.push({ kind: "fieldbales", x, z, yaw: Math.atan2(p.rowX, p.rowZ) + hashOf(p.id, k) * 0.6, estate: p.estate });
      }
    }
  }

  const junctions = laneJunctions(tracks);
  const raster = buildRaster(parcels, tracks);
  return { parcels, boundaries, tracks, junctions, farmsteads, features, work, raster };
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

export function polyArea(p: number[]) {
  let s = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    s += p[i] * p[j + 1] - p[j] * p[i + 1];
  }
  return Math.abs(s) / 2;
}

export function polyLength(p: number[], closed = false) {
  let s = 0;
  const n = p.length / 2;
  for (let i = 0; i < n - (closed ? 0 : 1); i += 1) {
    const j = (i + 1) % n;
    s += Math.hypot(p[j * 2] - p[i * 2], p[j * 2 + 1] - p[i * 2 + 1]);
  }
  return s;
}

export function pointInPoly(p: number[], x: number, z: number) {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const zi = p[i + 1];
    const zj = p[j + 1];
    if (zi > z !== zj > z && x < ((p[j] - p[i]) * (z - zi)) / (zj - zi) + p[i]) inside = !inside;
  }
  return inside;
}

/** Distance from (x, z) to the polygon outline. */
export function polyEdgeDistance(p: number[], x: number, z: number) {
  let best = Infinity;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    best = Math.min(best, segDist(x, z, p[j], p[j + 1], p[i], p[i + 1]));
  }
  return best;
}

/** Dirt-distance floor (m) that reads as plain worn dirt: no grass crown, no ruts. */
const WORN = 1.15;

/** On / beside the traffic farm loop (a dirt track itself: lanes cross it). */
function nearFarmLoop(x: number, z: number) {
  const t = getWorld().traffic.track;
  const r2 = (t.half + 3) ** 2;
  for (let i = 0; i < t.count; i += 1) if ((t.xs[i] - x) ** 2 + (t.zs[i] - z) ** 2 < r2) return true;
  return false;
}

/** Point + unit tangent at arc length `t` along a polyline. */
function pointAlong(p: number[], t: number): [number, number, number, number] {
  let left = t;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const dx = p[i + 2] - p[i];
    const dz = p[i + 3] - p[i + 1];
    const l = Math.hypot(dx, dz) || 1;
    if (left <= l || i + 4 >= p.length) {
      const k = Math.min(1, left / l);
      return [p[i] + dx * k, p[i + 1] + dz * k, dx / l, dz / l];
    }
    left -= l;
  }
  return [p[0], p[1], 1, 0];
}

type PavedEdge = { on: string; cx: number; cz: number; tx: number; tz: number; half: number };

/** Nearest paved road (race route, live carriageway / slip road) whose edge is within `reach` of (x, z). */
function pavedEdgeNear(x: number, z: number, reach: number): PavedEdge | null {
  const world = getWorld();
  const route = world.route;
  let best: PavedEdge | null = null;
  let bestD = reach;
  const n = route.nearest(x, z, ROAD_WIDTH / 2 + reach);
  if (n && n.distance - ROAD_WIDTH / 2 < bestD) {
    bestD = n.distance - ROAD_WIDTH / 2;
    const i = n.index;
    best = { on: LOOP_ROAD, cx: route.xs[i], cz: route.zs[i], tx: route.txs[i], tz: route.tzs[i], half: ROAD_WIDTH / 2 };
  }
  const net = world.traffic;
  for (const p of [net.highway, ...net.ramps, ...net.roads]) {
    for (let i = 0; i < p.count; i += 1) {
      const d = Math.hypot(p.xs[i] - x, p.zs[i] - z) - p.half;
      if (d < bestD) {
        bestD = d;
        best = { on: p.id, cx: p.xs[i], cz: p.zs[i], tx: p.txs[i], tz: p.tzs[i], half: p.half };
      }
    }
  }
  return best;
}

/**
 * Make lanes meet paved roads properly: snap each lane end near a road edge
 * onto it (starting just under the pavement so no grass shows), wear the
 * grass crown out over the last few metres and flare a bell-mouth of worn
 * dirt along the edge. Returns the junctions for the renderer's aprons.
 */
function laneJunctions(tracks: FarmTrack[]): LaneJunction[] {
  const out: LaneJunction[] = [];
  const flares: FarmTrack[] = [];
  for (const t of tracks) {
    if (t.kind !== "lane") continue;
    for (const end of [0, 1]) {
      const pairs: [number, number][] = [];
      for (let i = 0; i + 1 < t.pts.length; i += 2) pairs.push([t.pts[i], t.pts[i + 1]]);
      const floors = t.floor ? t.floor.slice() : pairs.map(() => 0);
      if (pairs.length < 2) break;
      if (end) {
        pairs.reverse();
        floors.reverse();
      }
      const [ex, ez] = pairs[0];
      let ux = pairs[1][0] - ex;
      let uz = pairs[1][1] - ez;
      const ul = Math.hypot(ux, uz) || 1;
      ux /= ul;
      uz /= ul;
      const road = pavedEdgeNear(ex, ez, 4.5);
      if (!road) continue;
      let nx = -road.tz;
      let nz = road.tx;
      const lat0 = (ex - road.cx) * nx + (ez - road.cz) * nz;
      if (lat0 < 0) {
        nx = -nx;
        nz = -nz;
      }
      const un = ux * nx + uz * nz;
      // Lanes running along (or back into) the road aren't junctions.
      if (un < 0.35) continue;
      const lat = Math.abs(lat0);
      const sM = (road.half - lat) / un;
      const mx = ex + ux * sM;
      const mz = ez + uz * sM;
      // New end: from under the pavement out to 5 m, 1 m apart (smooth crown wear), then the rest.
      const head: [number, number][] = [];
      const headF: number[] = [];
      for (let w = -0.6 / un; w <= 5.01; w += 1) {
        head.push([mx + ux * w, mz + uz * w]);
        headF.push(WORN * (1 - smoothstep(1.2, 4.8, w)));
      }
      let k = 0;
      while (k < pairs.length && (pairs[k][0] - mx) * ux + (pairs[k][1] - mz) * uz < 5.8) k += 1;
      const np = [...head, ...pairs.slice(k)];
      const nf = [...headF, ...floors.slice(k)];
      if (end) {
        np.reverse();
        nf.reverse();
      }
      t.pts = np.flat();
      t.floor = nf;
      // Bell-mouth: worn dirt flaring along the edge on both sides.
      const tx = road.tx;
      const tz = road.tz;
      for (const s of [1, -1]) {
        flares.push({
          kind: "field",
          pts: [mx + tx * s * 3 - nx * 0.3, mz + tz * s * 3 - nz * 0.3, mx + tx * s * 1.1 + ux * 1.9, mz + tz * s * 1.1 + uz * 1.9, mx + ux * 4.2, mz + uz * 4.2],
          half: LANE_HALF,
          estate: t.estate,
          floor: [WORN, WORN, WORN],
        });
      }
      out.push({ x: mx, z: mz, ux, uz, tx, tz, nx, nz, on: road.on });
    }
  }
  tracks.push(...flares);
  return out;
}

function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

function hashOf(a: number, b: number) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ WORLD_SEED;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** A deterministic point inside the parcel at least `margin` from its edge (or [null, null]). */
export function interiorPoint(p: Parcel, seed: number, margin: number): [number, number] | [null, null] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < p.poly.length; i += 2) {
    minX = Math.min(minX, p.poly[i]);
    maxX = Math.max(maxX, p.poly[i]);
    minZ = Math.min(minZ, p.poly[i + 1]);
    maxZ = Math.max(maxZ, p.poly[i + 1]);
  }
  for (let k = 0; k < 30; k += 1) {
    const x = minX + (maxX - minX) * hashOf(p.id * 31 + seed, k * 2);
    const z = minZ + (maxZ - minZ) * hashOf(p.id * 31 + seed, k * 2 + 1);
    if (pointInPoly(p.poly, x, z) && polyEdgeDistance(p.poly, x, z) > margin) return [x, z];
  }
  return [null, null];
}

/** Chaikin-smoothed closed loop, resampled every ~2 m. */
function smoothLoop(pts: number[]) {
  let p = pts;
  for (let it = 0; it < 2; it += 1) {
    const out: number[] = [];
    const n = p.length / 2;
    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      out.push(p[i * 2] * 0.75 + p[j * 2] * 0.25, p[i * 2 + 1] * 0.75 + p[j * 2 + 1] * 0.25);
      out.push(p[i * 2] * 0.25 + p[j * 2] * 0.75, p[i * 2 + 1] * 0.25 + p[j * 2 + 1] * 0.75);
    }
    p = out;
  }
  // Drop near-duplicates.
  const res: number[] = [p[0], p[1]];
  for (let i = 2; i < p.length; i += 2) {
    if (Math.hypot(p[i] - res[res.length - 2], p[i + 1] - res[res.length - 1]) > 0.8) res.push(p[i], p[i + 1]);
  }
  return res;
}

// ---------------------------------------------------------------------------
// Raster
// ---------------------------------------------------------------------------

const RASTER_N = 2048;
const RASTER_X0 = -1400;
const RASTER_SIZE = 2800;

function buildRaster(parcels: Parcel[], tracks: FarmTrack[]): LandRaster {
  const n = RASTER_N;
  const cell = RASTER_SIZE / n;
  const x0 = RASTER_X0;
  const z0 = RASTER_X0;
  const id = new Uint16Array(n * n);
  const edge = new Uint8Array(n * n);
  const dirt = new Uint8Array(n * n).fill(255);

  // Scanline fill (texel centres).
  for (const p of parcels) {
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 1; i < p.poly.length; i += 2) {
      minZ = Math.min(minZ, p.poly[i]);
      maxZ = Math.max(maxZ, p.poly[i]);
    }
    const j0 = Math.max(0, Math.ceil((minZ - z0) / cell - 0.5));
    const j1 = Math.min(n - 1, Math.floor((maxZ - z0) / cell - 0.5));
    const xs: number[] = [];
    for (let j = j0; j <= j1; j += 1) {
      const z = z0 + (j + 0.5) * cell;
      xs.length = 0;
      const P = p.poly;
      for (let i = 0, k = P.length - 2; i < P.length; k = i, i += 2) {
        const zi = P[i + 1];
        const zk = P[k + 1];
        if (zi > z !== zk > z) xs.push(P[i] + ((z - zi) / (zk - zi)) * (P[k] - P[i]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - x0) / cell - 0.5));
        const i1 = Math.min(n - 1, Math.floor((xs[k + 1] - x0) / cell - 0.5));
        for (let i = i0; i <= i1; i += 1) id[j * n + i] = p.id;
      }
    }
  }

  // Edge distance (chamfer, in texels) → 0.1 m units.
  const INF = 1e6;
  const d = new Float32Array(n * n);
  for (let k = 0; k < n * n; k += 1) {
    const me = id[k];
    if (!me) {
      d[k] = 0;
      continue;
    }
    const i = k % n;
    const j = (k - i) / n;
    const border =
      (i > 0 && id[k - 1] !== me) || (i < n - 1 && id[k + 1] !== me) || (j > 0 && id[k - n] !== me) || (j < n - 1 && id[k + n] !== me);
    d[k] = border ? 0.5 : INF;
  }
  const D = Math.SQRT2;
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const k = j * n + i;
      let v = d[k];
      if (v === 0) continue;
      if (i > 0) v = Math.min(v, d[k - 1] + 1);
      if (j > 0) {
        v = Math.min(v, d[k - n] + 1);
        if (i > 0) v = Math.min(v, d[k - n - 1] + D);
        if (i < n - 1) v = Math.min(v, d[k - n + 1] + D);
      }
      d[k] = v;
    }
  }
  for (let j = n - 1; j >= 0; j -= 1) {
    for (let i = n - 1; i >= 0; i -= 1) {
      const k = j * n + i;
      let v = d[k];
      if (v === 0) continue;
      if (i < n - 1) v = Math.min(v, d[k + 1] + 1);
      if (j < n - 1) {
        v = Math.min(v, d[k + n] + 1);
        if (i < n - 1) v = Math.min(v, d[k + n + 1] + D);
        if (i > 0) v = Math.min(v, d[k + n - 1] + D);
      }
      d[k] = v;
    }
  }
  for (let k = 0; k < n * n; k += 1) if (id[k]) edge[k] = Math.min(255, Math.round((d[k] * cell) / EDGE_UNIT));

  // Dirt: distance to track centrelines.
  const stamp = (ax: number, az: number, bx: number, bz: number, reach: number, fa = 0, fb = 0) => {
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - x0) / cell));
    const i1 = Math.min(n - 1, Math.ceil((Math.max(ax, bx) + reach - x0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - reach - z0) / cell));
    const j1 = Math.min(n - 1, Math.ceil((Math.max(az, bz) + reach - z0) / cell));
    for (let j = j0; j <= j1; j += 1) {
      const z = z0 + (j + 0.5) * cell;
      for (let i = i0; i <= i1; i += 1) {
        const x = x0 + (i + 0.5) * cell;
        const sx = bx - ax;
        const sz = bz - az;
        const st = Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / (sx * sx + sz * sz || 1)));
        const dd = Math.hypot(x - ax - sx * st, z - az - sz * st);
        if (dd > reach) continue;
        const v = Math.min(255, Math.round(Math.max(dd, fa + (fb - fa) * st) / DIRT_UNIT));
        const k = j * n + i;
        if (v < dirt[k]) dirt[k] = v;
      }
    }
  };
  for (const t of tracks) {
    const f = t.floor;
    for (let i = 0; i + 3 < t.pts.length; i += 2) stamp(t.pts[i], t.pts[i + 1], t.pts[i + 2], t.pts[i + 3], t.half + 2.5, f ? f[i / 2] : 0, f ? f[i / 2 + 1] : 0);
  }
  // Yards: rut-zone dirt inside (beyond a grass margin), except the garden strip at the front.
  const yardCode = Math.round(1.0 / DIRT_UNIT);
  for (const p of parcels) {
    if (p.use !== "yard") continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < p.poly.length; i += 2) {
      minX = Math.min(minX, p.poly[i]);
      maxX = Math.max(maxX, p.poly[i]);
      minZ = Math.min(minZ, p.poly[i + 1]);
      maxZ = Math.max(maxZ, p.poly[i + 1]);
    }
    for (let j = Math.max(0, Math.floor((minZ - z0) / cell)); j <= Math.min(n - 1, Math.ceil((maxZ - z0) / cell)); j += 1) {
      for (let i = Math.max(0, Math.floor((minX - x0) / cell)); i <= Math.min(n - 1, Math.ceil((maxX - x0) / cell)); i += 1) {
        const k = j * n + i;
        if (id[k] !== p.id) continue;
        const e = edge[k] * EDGE_UNIT;
        if (e > 2.5) dirt[k] = Math.min(dirt[k], yardCode + Math.round(Math.max(0, 3.5 - e) / DIRT_UNIT));
      }
    }
  }
  return { x0, z0, size: RASTER_SIZE, n, id, edge, dirt };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export type LandSample = {
  /** Parcel id (0 = none). */
  id: number;
  /** Distance to the parcel edge in metres (0 outside parcels). */
  edge: number;
  /** Distance to the nearest dirt track centre in metres (Infinity = none nearby). */
  dirt: number;
};

const sample: LandSample = { id: 0, edge: 0, dirt: Infinity };

/** Raster lookup at (x, z). Returns a shared object — copy what you need. */
export function landAt(x: number, z: number): LandSample {
  const r = getLandscape().raster;
  const cell = r.size / r.n;
  const i = Math.floor((x - r.x0) / cell);
  const j = Math.floor((z - r.z0) / cell);
  if (i < 0 || j < 0 || i >= r.n || j >= r.n) {
    sample.id = 0;
    sample.edge = 0;
    sample.dirt = Infinity;
    return sample;
  }
  const k = j * r.n + i;
  sample.id = r.id[k];
  sample.edge = sample.id ? r.edge[k] * EDGE_UNIT : 0;
  sample.dirt = r.dirt[k] === 255 ? Infinity : r.dirt[k] * DIRT_UNIT;
  return sample;
}

/** Parcel at (x, z) or null. */
export function landParcelAt(x: number, z: number): Parcel | null {
  const s = landAt(x, z);
  return s.id ? getLandscape().parcels[s.id - 1] : null;
}

/** True on (or within `margin` of) a planned dirt track or farmyard. */
export function isOnFarmTrack(x: number, z: number, margin = 1) {
  const s = landAt(x, z);
  return s.dirt < LANE_HALF + margin;
}

/** Pasture parcels (for herds): centre + a containment test with an edge margin. */
export function pastureParcels() {
  return getLandscape()
    .parcels.filter((p) => p.use === "pasture")
    .map((p) => ({
      parcel: p,
      x: p.cx,
      z: p.cz,
      contains: (x: number, z: number, margin = 2.5) => {
        const s = landAt(x, z);
        return s.id === p.id && s.edge > margin;
      },
    }));
}
