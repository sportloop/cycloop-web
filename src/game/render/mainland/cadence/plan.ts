import { createRng, smoothstep } from "../../../core/math";
import { createNoise2D } from "../../../core/noise";
import { CANAL, CATHEDRAL, FOUNTAIN, LIGHTHOUSE, MARKET_HALL, OLD_TOWN, VIEUX_PORT, cityWaterSD, oldTownFlank, type XZ } from "../../../world/cadenceLayout";
import { DOCKS, MARINA_MOUTH, PROMENADE_X, cadenceWaterAt, velodrome } from "../../../world/roads/cadence";
import { MARINA, harbourHillRise } from "../../../world/terrain/cadence";
import { buildingSpec, type BuildingSpec, type BuildingStyle } from "./buildings";
import { Pacer, runSteps, type KitSteps } from "../steps";
import { LineIndex, type Zebra } from "../sidewalk";
import { BASE_LIFT, Hardscape, type HardLine } from "../hardscape";
import { drawnGround } from "../drawnGround";

/**
 * Port Cadence city plan — computed once per world (deterministic) and
 * shared by the city tile kits and the crit kit. A 2 m occupancy raster over
 * the city marks the real roads (+ pavements), the water and its quays, the
 * landmarks (cathedral square, market hall, lighthouse island, the crit's
 * grandstands and paddock) and the no-build zones; then each district lays
 * its own street pattern (visual only — the rideable roads are the crit, the
 * boulevards and the waterfront):
 *  - Old Town: lanes following the hill's contours round the cathedral
 *    plateau, crossed by wandering lanes climbing to it;
 *  - Vieux Port and harbour quarter: a tight rectilinear port grid;
 *  - the canal: quay streets along both banks;
 *  - business district: big blocks of glass towers round the rollers;
 *  - faubourgs (west, north, the seaside and the stadium quarter): a grid
 *    bent by a smooth warp, so streets curve and blocks vary.
 * Lots are then laid along every frontage (real roads first), abutting,
 * facing the street; the district decides their style, size and height.
 */

export type CityRoad = {
  id: string;
  xs: Float64Array;
  zs: Float64Array;
  ys: Float64Array;
  half: number;
  /** Pavement width each side (m). */
  walk: number;
  closed: boolean;
  /** Line frontage on this side only (+1 right of travel / −1 left), else both. */
  side?: 1 | -1;
};

export type District = "old" | "harbour" | "canal" | "business" | "faubourg" | "seaside";

export type Lot = {
  id: number;
  x: number;
  z: number;
  /** Ground floor level (pavement in front). */
  y: number;
  yaw: number;
  spec: BuildingSpec;
  tile: string;
  district: District;
};

/** Where a side street runs into a real road: the road (index in `roads`) and the street's end on its edge. */
export type Mouth = { road: number; x: number; z: number };

/** A visual side street (polyline, ~3 m samples). */
export type Street = {
  id: number;
  pts: XZ[];
  half: number;
  walk: number;
  district: District;
  /** Carriageway level at each point (ground + lift, blended to the road's level at a mouth). */
  ys: number[];
  /** Mouths at the start / end (the street runs through into that road), else null. */
  mouths: [Mouth | null, Mouth | null];
};

/** Zebras across the mouths (the hardscape dishes the kerbs at their ends). */
export type CityZebra = Zebra & { tile: string };

/** Pavement top over the road beside it (m). */
export const WALK_RISE = 0.15;
/** Coping level of the quay walls (render/mainland/cadence/oldport.ts): quays stand at it. */
export const QUAY_TOP = 3.9;
/** A crossing's middle stands this far behind the kerb of the road walked along (m), and is this wide. */
const ZEBRA_SET = 2.2;
const ZEBRA_W = 2.4;
/** Side streets' carriageway over the ground (m). */
export const STREET_LIFT = 0.12;

export type StreetTree = { x: number; z: number; y: number; kind: "plane" | "palm" | "cypress"; s: number; tile: string };
export type StreetLamp = { x: number; z: number; y: number; yaw: number; tile: string; double: boolean };

export type Rect = { x0: number; x1: number; z0: number; z1: number };

export type CityPlan = {
  lots: Lot[];
  trees: StreetTree[];
  lamps: StreetLamp[];
  streets: Street[];
  /** The city's walkable surface (pavements, squares, quays, courtyards) — one surface, meshed per tile. */
  hard: Hardscape;
  /** Paving kind of the ground at (x, z): 0 pavement, 2 plaza, 3 quay, 4 Old Town paving, 5 a road's pavement band. */
  pavingAt: (x: number, z: number) => number;
  roads: CityRoad[];
  /** The crit's paddock (team buses) and grandstand footprints (built by the crit kit). */
  paddock: Rect;
  stands: { x: number; z: number; yaw: number; len: number; depth: number }[];
  tiles: string[];
  districtAt: (x: number, z: number) => District;
  /** On a rideable carriageway (+0.8 m)? */
  isRoad: (x: number, z: number) => boolean;
  /** On a side street's carriageway? */
  isStreet: (x: number, z: number) => boolean;
  /** Free (courtyard / open) ground — not road, pavement, street, building or blocked. */
  isOpen: (x: number, z: number) => boolean;
  zebras: CityZebra[];
  /** Carriageway level of the street / road at (x, z) (zebras), else null. */
  surfaceAt: (x: number, z: number) => number | null;
  /** A side street's carriageway level at (x, z) (follows the ground; at a mouth, the road's level). */
  streetY: (st: Street, x: number, z: number) => number;
  /** Outside the city's ground (beyond the zone, the stadium, docks, water, grandstands). */
  isBlocked: (x: number, z: number) => boolean;
};

export const TILE = 500;
export const tileOf = (x: number, z: number) => `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
export const tileCentre = (key: string) => {
  const [a, b] = key.split(",").map(Number);
  return { x: (a + 0.5) * TILE, z: (b + 0.5) * TILE };
};

/** Raster extent. */
const GX0 = 8300;
const GZ0 = -8300;
const CELL = 2;
const NX = 1140;
const NZ = 960;

const enum K {
  Free = 0,
  Road = 1,
  Walk = 2,
  Street = 3,
  StreetWalk = 4,
  Building = 5,
  Blocked = 6,
  Plaza = 7,
  Quay = 8,
}

export const CITY_ZONE = { x0: 8360, x1: PROMENADE_X - 10, z0: -8130, z1: -6440 };
/** Above this the ground belongs to Harbour Hill's suburbs (hill kit). */
export const CITY_MAX_H = 13;

/** The crit's paddock: on the quay south of the Vieux Port, east of the flag turn. */
export const PADDOCK: Rect = { x0: 9600, x1: 9712, z0: -7220, z1: -7136 };

const inRect = (x: number, z: number, r: Rect, m = 0) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m;

const warpNoise = createNoise2D(51_717);

/** Canal centreline z at x. */
function canalZ(x: number) {
  const L = CANAL.line;
  if (x <= L[0][0]) return L[0][1];
  for (let i = 0; i + 1 < L.length; i += 1) if (x <= L[i + 1][0]) return L[i][1] + ((L[i + 1][1] - L[i][1]) * (x - L[i][0])) / (L[i + 1][0] - L[i][0]);
  return L[L.length - 1][1];
}

/** Old Town reach: normalised distance down the hill (0 plateau edge, 1 foot). */
function oldTownU(x: number, z: number) {
  const d = Math.hypot(x - OLD_TOWN.x, z - OLD_TOWN.z) - OLD_TOWN.plateau;
  return d / oldTownFlank(x, z);
}

/** The district at (x, z). */
export function districtAt(x: number, z: number): District {
  if (x > CANAL.line[0][0] - 40 && x < 9590 && Math.abs(z - canalZ(x)) < 46) return "canal";
  if (oldTownU(x, z) < 0.95 && z < canalZ(x) - 30) return "old";
  if (x > 9290 && x < 9600 && z > -7790 && z < -7270) return "harbour";
  if (x > 8840 && x < 9640 && z > -7270 && z < -6930) return "business";
  if (x > 9600) return "seaside";
  return "faubourg";
}

let cached: { key: string; plan: CityPlan } | null = null;

/** The plan for `key` (`${seed}|${roads}`) if it's been worked out, else null. */
export function cityPlanReady(key: string): CityPlan | null {
  return cached && cached.key === key ? cached.plan : null;
}

export function cityPlan(roads: CityRoad[], heightAt: (x: number, z: number) => number, seed: number): CityPlan {
  return runSteps(cityPlanSteps(roads, heightAt, seed));
}

/** The plan being worked out in slices (shared by every kit waiting on it). */
let pending: { key: string; steps: KitSteps<CityPlan> } | null = null;

/**
 * `cityPlan`, sliced: the first caller's kit works the plan out ~1 ms per
 * step; other kits needing it meanwhile advance the same build.
 */
export function* cityPlanSteps(roads: CityRoad[], heightAt: (x: number, z: number) => number, seed: number): KitSteps<CityPlan> {
  const key = `${seed}|${roads.length}`;
  for (;;) {
    if (cached && cached.key === key) return cached.plan;
    if (!pending || pending.key !== key) pending = { key, steps: makePlan(roads, heightAt, seed) };
    const r = pending.steps.next();
    if (r.done) {
      cached = { key, plan: r.value };
      pending = null;
      return r.value;
    }
    yield;
  }
}

type Run = { pts: XZ[] };

function* makePlan(roads: CityRoad[], heightAt: (x: number, z: number) => number, seed: number): KitSteps<CityPlan> {
  const pace = new Pacer(1);
  const rng = createRng(seed);
  const grid = new Uint8Array(NX * NZ);
  const owner = new Int32Array(NX * NZ);
  const gi = (x: number, z: number) => {
    const i = Math.floor((x - GX0) / CELL);
    const j = Math.floor((z - GZ0) / CELL);
    return i < 0 || j < 0 || i >= NX || j >= NZ ? -1 : j * NX + i;
  };
  const kindAt = (x: number, z: number) => {
    const i = gi(x, z);
    return i < 0 ? K.Blocked : grid[i];
  };
  const v = velodrome();
  const stadium = { x: v.centre[0], z: v.centre[1] };

  // --- Zone: outside → Blocked; water → Blocked; its edge → quay.
  const zoneOk = (x: number, z: number) => {
    if (!inRect(x, z, CITY_ZONE)) return false;
    if (Math.hypot(x - stadium.x, z - stadium.z) < 134) return false;
    if (inRect(x, z, DOCKS, 16) || inRect(x, z, MARINA, 16) || inRect(x, z, MARINA_MOUTH, 16)) return false;
    if (cadenceWaterAt(x, z) !== null) return false;
    return heightAt(x, z) > 2.4 && harbourHillRise(x, z) < 7.5;
  };
  for (let j = 0; j < NZ; j += 2) {
    yield* pace.tick();
    for (let i = 0; i < NX; i += 2) {
      const x = GX0 + (i + 1) * CELL;
      const z = GZ0 + (j + 1) * CELL;
      let k: K | -1 = -1;
      if (!zoneOk(x, z)) k = K.Blocked;
      else if (x > 8400 && x < 10200 && z > -8050 && z < -7140 && cityWaterSD(x, z) < 13) k = K.Quay;
      if (k < 0) continue;
      for (const [a, b] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ])
        if (i + a < NX && j + b < NZ) grid[(j + b) * NX + i + a] = k;
    }
  }

  // --- Real roads: carriageway + pavements (over quays too: the quay road's pavement is the quay's edge).
  const stampRoad = (r: CityRoad) => {
    const n = r.xs.length;
    const reach = r.half + r.walk;
    const far = reach;
    for (let k = 0; k + 1 < n; k++) {
      const ax = r.xs[k];
      const az = r.zs[k];
      const bx = r.xs[k + 1];
      const bz = r.zs[k + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const L2 = dx * dx + dz * dz || 1;
      const i0 = Math.floor((Math.min(ax, bx) - far - GX0) / CELL);
      const i1 = Math.floor((Math.max(ax, bx) + far - GX0) / CELL);
      const j0 = Math.floor((Math.min(az, bz) - far - GZ0) / CELL);
      const j1 = Math.floor((Math.max(az, bz) + far - GZ0) / CELL);
      for (let j = Math.max(0, j0); j <= Math.min(NZ - 1, j1); j++) {
        for (let i = Math.max(0, i0); i <= Math.min(NX - 1, i1); i++) {
          const x = GX0 + (i + 0.5) * CELL;
          const z = GZ0 + (j + 0.5) * CELL;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
          const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
          const idx = j * NX + i;
          if (d >= reach) continue;
          if (d < r.half + 0.8) grid[idx] = K.Road;
          else if (grid[idx] !== K.Road && grid[idx] !== K.Blocked) grid[idx] = K.Walk;
        }
      }
    }
  };
  for (const r of roads) {
    yield* pace.tick();
    stampRoad(r);
  }

  const fill = (test: (x: number, z: number) => boolean, box: Rect, k: K, only: K[] = [K.Free]) => {
    for (let z = box.z0 + 1; z < box.z1; z += CELL) {
      for (let x = box.x0 + 1; x < box.x1; x += CELL) {
        const i = gi(x, z);
        if (i >= 0 && only.includes(grid[i]) && test(x, z)) grid[i] = k;
      }
    }
  };

  // --- Landmarks.
  // Cathedral (footprint + a parvis) and the square round the fountain.
  const C = CATHEDRAL;
  const cc = Math.cos(C.yaw);
  const cs = Math.sin(C.yaw);
  const inCathedral = (x: number, z: number, m: number) => {
    // Local: nave along local Z (yaw rotates local +Z to (sin yaw, cos yaw)).
    const dx = x - C.x;
    const dz = z - C.z;
    const lx = dx * cc - dz * cs;
    const lz = dx * cs + dz * cc;
    return Math.abs(lx) < C.w / 2 + 6 + m && Math.abs(lz) < C.l / 2 + 4 + m;
  };
  const sq = { x0: C.x - 70, x1: FOUNTAIN.x + 90, z0: C.z - 70, z1: FOUNTAIN.z + 80 };
  fill((x, z) => inCathedral(x, z, 0), sq, K.Building);
  fill((x, z) => inCathedral(x, z, 10) || Math.hypot(x - FOUNTAIN.x, z - FOUNTAIN.z) < 58, sq, K.Plaza);
  // Market hall (straddles the course): its floor round the road is the market's.
  const [ma, mb] = [MARKET_HALL.a, MARKET_HALL.b];
  const mdx = mb[0] - ma[0];
  const mdz = mb[1] - ma[1];
  const mL = Math.hypot(mdx, mdz);
  const inHall = (x: number, z: number) => {
    const t = ((x - ma[0]) * mdx + (z - ma[1]) * mdz) / (mL * mL);
    const d = Math.abs((x - ma[0]) * -mdz + (z - ma[1]) * mdx) / mL;
    return t > -0.02 && t < 1.02 && d < MARKET_HALL.w / 2 + 1;
  };
  fill(inHall, { x0: Math.min(ma[0], mb[0]) - 20, x1: Math.max(ma[0], mb[0]) + 20, z0: ma[1] - 30, z1: ma[1] + 30 }, K.Plaza, [K.Free, K.Walk]);
  // Lighthouse island (inside the hairpin) and the quay round it.
  fill((x, z) => Math.hypot(x - LIGHTHOUSE.x, z - LIGHTHOUSE.z) < 11, { x0: LIGHTHOUSE.x - 14, x1: LIGHTHOUSE.x + 14, z0: LIGHTHOUSE.z - 14, z1: LIGHTHOUSE.z + 14 }, K.Plaza, [K.Free, K.Quay]);
  // …and the whole tongue of quay between the hairpin's legs (paved, no lots).
  fill(() => true, { x0: LIGHTHOUSE.x - 12, x1: LIGHTHOUSE.x + 12, z0: LIGHTHOUSE.z - 10, z1: LIGHTHOUSE.z + 72 }, K.Plaza, [K.Free, K.Quay, K.Walk]);
  // The crit's paddock (south quay) and the finish grandstands (west of the quay road, either side of the line).
  fill(() => true, PADDOCK, K.Plaza, [K.Free, K.Quay]);
  const qx = VIEUX_PORT.quayX - 16; // quay road centre
  const stands = [
    { x: qx - 4 - 6 - 7, z: -7392, yaw: Math.PI / 2, len: 52, depth: 12 },
    { x: qx - 4 - 6 - 7, z: -7316, yaw: Math.PI / 2, len: 52, depth: 12 },
  ];
  for (const s of stands) fill(() => true, { x0: s.x - s.depth / 2 - 1, x1: s.x + s.depth / 2 + 1, z0: s.z - s.len / 2 - 1, z1: s.z + s.len / 2 + 1 }, K.Blocked, [K.Free, K.Walk, K.Quay]);

  // --- Side streets, district by district.
  // Coarse raster (8 m) of the real roads' direction nearby (angle mod π, 1..180; 0 = none).
  const PC = 8;
  const PNX = Math.ceil((NX * CELL) / PC);
  const PNZ = Math.ceil((NZ * CELL) / PC);
  const par = new Uint8Array(PNX * PNZ);
  for (const r of roads) {
    yield* pace.tick();
    for (let k = 0; k + 2 < r.xs.length; k += 3) {
      const a = Math.atan2(r.zs[k + 2] - r.zs[k], r.xs[k + 2] - r.xs[k]);
      const deg = 1 + Math.floor(((((a * 180) / Math.PI) % 180) + 180) % 180);
      const ci = Math.floor((r.xs[k] - GX0) / PC);
      const cj = Math.floor((r.zs[k] - GZ0) / PC);
      const rr = Math.ceil(30 / PC);
      for (let b = -rr; b <= rr; b++) {
        for (let a2 = -rr; a2 <= rr; a2++) {
          if (a2 * a2 + b * b > rr * rr) continue;
          const ii = ci + a2;
          const jj = cj + b;
          if (ii >= 0 && jj >= 0 && ii < PNX && jj < PNZ) par[jj * PNX + ii] = deg;
        }
      }
    }
  }
  const alongRoad = (x: number, z: number, a: number) => {
    const ii = Math.floor((x - GX0) / PC);
    const jj = Math.floor((z - GZ0) / PC);
    if (ii < 0 || jj < 0 || ii >= PNX || jj >= PNZ) return false;
    const p = par[jj * PNX + ii];
    if (!p) return false;
    const deg = ((((a * 180) / Math.PI) % 180) + 180) % 180;
    const d = Math.abs(deg - (p - 1));
    return Math.min(d, 180 - d) < 28;
  };

  const streets: Street[] = [];
  /**
   * Trace a candidate street (dense polyline) and keep the runs that stay on
   * free ground in `district` (not along a real road close by); a run that
   * meets a real road is carried up to its pavement.
   */
  const trace = (line: XZ[], district: District | District[], half: number, walk: number, minLen = 44) => {
    const ds = Array.isArray(district) ? district : [district];
    let run: XZ[] = [];
    let len = 0;
    const flush = () => {
      if (run.length > 1 && len >= minLen) streets.push({ id: streets.length + 1, pts: run, half, walk, district: ds[0], ys: [], mouths: [null, null] });
      run = [];
      len = 0;
    };
    for (let k = 0; k < line.length; k++) {
      const [x, z] = line[k];
      const [px, pz] = line[Math.max(0, k - 1)];
      const [nx, nz] = line[Math.min(line.length - 1, k + 1)];
      const a = Math.atan2(nz - pz, nx - px);
      const tl = Math.hypot(nx - px, nz - pz) || 1;
      const ox = (-(nz - pz) / tl) * (half + 2);
      const oz = ((nx - px) / tl) * (half + 2);
      const kk = kindAt(x, z);
      const ok =
        (kk === K.Free || kk === K.Street || kk === K.StreetWalk) &&
        ds.includes(districtAt(x, z)) &&
        kindAt(x + ox, z + oz) !== K.Blocked &&
        kindAt(x - ox, z - oz) !== K.Blocked &&
        kindAt(x + ox, z + oz) !== K.Quay &&
        kindAt(x - ox, z - oz) !== K.Quay &&
        !alongRoad(x, z, a);
      if (ok) {
        if (run.length) len += Math.hypot(x - run[run.length - 1][0], z - run[run.length - 1][1]);
        run.push([x, z]);
      } else if (kk === K.Walk || kk === K.Road) {
        if (run.length) {
          len += Math.hypot(x - run[run.length - 1][0], z - run[run.length - 1][1]);
          run.push([x, z]);
        }
        flush();
        // Start the next run from the road's edge.
        if (ds.includes(districtAt(x, z)) && !alongRoad(x, z, a)) run = [[x, z]];
      } else flush();
    }
    flush();
  };
  const dense = (pts: XZ[], step = 3): XZ[] => {
    const out: XZ[] = [];
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, az] = pts[k];
      const [bx, bz] = pts[k + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
      for (let i = 0; i < n; i++) out.push([ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n]);
    }
    out.push(pts[pts.length - 1]);
    return out;
  };

  // Old Town: contour lanes round the plateau + lanes climbing to it.
  {
    const O = OLD_TOWN;
    const wob = (a: number, k: number) => warpNoise(Math.cos(a) * 1.7 + k * 3.1, Math.sin(a) * 1.7 - k * 1.3);
    for (const [k, u] of [0.1, 0.3, 0.52, 0.76].entries()) {
      yield* pace.tick();
      const ring: XZ[] = [];
      for (let deg = 0; deg <= 360; deg += 2) {
        const a = (deg * Math.PI) / 180;
        const px = O.x + Math.cos(a) * 200;
        const pz = O.z + Math.sin(a) * 200;
        const r = O.plateau + u * oldTownFlank(px, pz) + wob(a, k) * 9;
        ring.push([O.x + Math.cos(a) * r, O.z + Math.sin(a) * r]);
      }
      trace(ring, "old", 2.8, 1.8, 36);
    }
    for (let k = 0; k < 13; k++) {
      yield* pace.tick();
      const a0 = (k / 13) * Math.PI * 2 + 0.2;
      const pts: XZ[] = [];
      for (let t = 0; t <= 1.0001; t += 0.05) {
        // Wandering: the bearing drifts as the lane climbs (a gentle S).
        const a = a0 + Math.sin(t * Math.PI * 1.3 + k) * 0.16;
        const px = O.x + Math.cos(a) * 200;
        const pz = O.z + Math.sin(a) * 200;
        const r = O.plateau - 4 + t * oldTownFlank(px, pz) * 1.02;
        pts.push([O.x + Math.cos(a) * r, O.z + Math.sin(a) * r]);
      }
      trace(dense(pts), "old", 2.6, 1.6, 36);
    }
  }
  // Canal quays: a street along each bank.
  for (const side of [-1, 1]) {
    yield* pace.tick();
    const pts: XZ[] = [];
    for (let x = CANAL.line[0][0] - 20; x <= 9580; x += 3) {
      const z0 = canalZ(x - 2);
      const z1 = canalZ(x + 2);
      const t = Math.hypot(4, z1 - z0);
      pts.push([x + (-(z1 - z0) / t) * side * 21, canalZ(x) + (4 / t) * side * 21]);
    }
    trace(pts, "canal", 3, 2.2, 40);
  }
  // Harbour quarter: a tight port grid (axis-aligned with the quay).
  {
    for (const z of [-7740, -7680, -7612, -7468, -7410, -7334]) trace(dense([[9180, z], [9600, z]]), "harbour", 3, 2.2);
    for (const x of [9372, 9458]) trace(dense([[x, -7800], [x, -7270]]), "harbour", 3, 2.2);
  }
  // Business district: big blocks round the rollers.
  {
    yield* pace.tick();
    for (const z of [-7228, -7100, -6990]) trace(dense([[8820, z + 4], [9660, z - 4]]), "business", 3.5, 3);
    for (const x of [8962, 9102, 9256, 9478]) trace(dense([[x - 6, -7260], [x + 6, -6920]]), "business", 3.5, 3);
  }
  // Faubourgs + the seaside: a warped grid (streets curve, blocks vary).
  {
    const warp = (u: number, w: number): XZ => {
      const A = 38;
      const dx = A * warpNoise(u / 720 + 11, w / 720) + 16 * warpNoise(u / 260, w / 260 + 5);
      const dz = A * warpNoise(u / 720 - 7, w / 720 + 3) + 16 * warpNoise(u / 260 + 9, w / 260);
      // Base grid turned ~11° off the compass.
      const c = Math.cos(0.19);
      const s = Math.sin(0.19);
      return [8900 + u * c - w * s + dx, -7400 + u * s + w * c + dz];
    };
    const U0 = -900;
    const U1 = 1700;
    const W0 = -1100;
    const W1 = 1100;
    for (let u = U0; u <= U1; u += 118) {
      yield* pace.tick();
      const pts: XZ[] = [];
      for (let w = W0; w <= W1; w += 3) pts.push(warp(u + 14 * warpNoise(u / 90, 3), w));
      trace(pts, ["faubourg", "seaside"], 3.2, 2.4);
    }
    for (let w = W0; w <= W1; w += 104) {
      yield* pace.tick();
      const pts: XZ[] = [];
      for (let u = U0; u <= U1; u += 3) pts.push(warp(u, w + 12 * warpNoise(7, w / 90)));
      trace(pts, ["faubourg", "seaside"], 3.2, 2.4);
    }
  }
  // --- Side streets run through into the road they meet: carry each end that stops in a road's
  // pavement on to that road's edge (no kerb or pavement left across the mouth), or, where that
  // can't be done, pull it back clear of the pavement.
  const R = roads.length;
  const lines = new LineIndex(16);
  roads.forEach((r, i) => lines.add(i, r.xs, r.zs, r.ys));
  const roadLevel = (i: number, x: number, z: number) => lines.nearest(i, x, z, roads[i].half + roads[i].walk + 14)?.y ?? heightAt(x, z);
  for (const st of streets) {
    yield* pace.tick();
    for (const end of [0, 1] as const) {
      const pts = end ? st.pts : st.pts.slice().reverse();
      // Nearest road whose pavement the end reaches.
      const [ex, ez] = pts[pts.length - 1];
      let best = -1;
      let bd = Infinity;
      lines.near(ex, ez, 40, (id, d) => {
        const m = d - roads[id].half - roads[id].walk;
        if (m < 1.5 && m < bd) {
          bd = m;
          best = id;
        }
      });
      if (best < 0) continue;
      const r = roads[best];
      // Drop the points already inside the carriageway.
      while (pts.length > 2) {
        const [x, z] = pts[pts.length - 1];
        const q = lines.nearest(best, x, z, r.half + r.walk + 4);
        if (q && q.d < r.half + 0.5) pts.pop();
        else break;
      }
      const [lx, lz] = pts[pts.length - 1];
      const q = lines.nearest(best, lx, lz, r.half + r.walk + 6);
      let ok = !!q && q.d > r.half;
      const ext: XZ[] = [];
      if (q && ok) {
        const ux = (q.x - lx) / q.d;
        const uz = (q.z - lz) / q.d;
        const L = q.d - r.half;
        // A smooth turn into the road (quadratic Bézier: leaves along the street, meets the edge square on).
        const [px, pz] = pts[pts.length - 2];
        const tl = Math.hypot(lx - px, lz - pz) || 1;
        const along = Math.max(0, ((lx - px) * ux + (lz - pz) * uz) / tl);
        const c1x = lx + ((lx - px) / tl) * L * 0.5 * along;
        const c1z = lz + ((lz - pz) / tl) * L * 0.5 * along;
        const ex = lx + ux * L;
        const ez = lz + uz * L;
        const n = Math.max(1, Math.ceil(L / 1.5));
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          const x = (1 - t) * (1 - t) * lx + 2 * (1 - t) * t * c1x + t * t * ex;
          const z = (1 - t) * (1 - t) * lz + 2 * (1 - t) * t * c1z + t * t * ez;
          const kk = kindAt(x, z);
          if (kk === K.Blocked || kk === K.Plaza || kk === K.Quay || kk === K.Building) ok = false;
          ext.push([x, z]);
        }
      }
      if (ok) {
        pts.push(...ext);
        const [mx, mz] = pts[pts.length - 1];
        st.mouths[end] = { road: best, x: mx, z: mz };
      } else {
        // Pull back out of the pavement (the street ends at its back edge).
        while (pts.length > 2) {
          const [x, z] = pts[pts.length - 1];
          const qq = lines.nearest(best, x, z, r.half + r.walk + 4);
          if (qq && qq.d < r.half + r.walk + 0.4) pts.pop();
          else break;
        }
      }
      st.pts = end ? pts : pts.reverse();
    }
  }
  // Streets shorter than a block after that, or reduced to nothing: dropped.
  for (let i = streets.length - 1; i >= 0; i--) if (streets[i].pts.length < 2) streets.splice(i, 1);
  /** A side street's carriageway level: the ground + lift, eased to the road's level over the last ~10 m to a mouth. */
  const streetY = (st: Street, x: number, z: number) => {
    let y = heightAt(x, z) + STREET_LIFT;
    for (const m of st.mouths) {
      if (!m) continue;
      const r = roads[m.road];
      const w = 1 - smoothstep(r.walk + 1.5, r.walk + 11.5, Math.hypot(x - m.x, z - m.z));
      if (w > 0) y += (roadLevel(m.road, x, z) + 0.004 - y) * w;
    }
    return y;
  };
  for (const st of streets) st.ys = st.pts.map(([x, z]) => streetY(st, x, z));

  // Stamp the streets.
  for (const st of streets) {
    yield* pace.tick();
    const reach = st.half + st.walk;
    for (let k = 0; k + 1 < st.pts.length; k++) {
      const [ax, az] = st.pts[k];
      const [bx, bz] = st.pts[k + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const L2 = dx * dx + dz * dz || 1;
      for (let z = Math.min(az, bz) - reach; z <= Math.max(az, bz) + reach; z += CELL) {
        for (let x = Math.min(ax, bx) - reach; x <= Math.max(ax, bx) + reach; x += CELL) {
          const i = gi(x, z);
          if (i < 0) continue;
          const cx = GX0 + (Math.floor((x - GX0) / CELL) + 0.5) * CELL;
          const cz = GZ0 + (Math.floor((z - GZ0) / CELL) + 0.5) * CELL;
          const t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cz - az) * dz) / L2));
          const d = Math.hypot(cx - ax - dx * t, cz - az - dz * t);
          if (d > reach) continue;
          const g = grid[i];
          if (g === K.Free || g === K.StreetWalk) grid[i] = d <= st.half ? K.Street : K.StreetWalk;
          // The mouth across a road's pavement is the street's carriageway.
          else if (g === K.Walk && d <= st.half + 0.4) grid[i] = K.Street;
        }
      }
    }
  }

  // --- The walkable hardscape: ONE surface over the whole city (render/mainland/hardscape.ts) —
  // pavements, squares, quays and courtyards alike — cut by every carriageway at its kerb line,
  // with a crossing (zebra + dished kerbs) across each side street's mouth and each road joining
  // another mid-way.
  streets.forEach((st, j) => lines.add(R + j, st.pts.map((p) => p[0]), st.pts.map((p) => p[1]), st.ys));
  const halfOf = (id: number) => (id < R ? roads[id].half : streets[id - R].half);
  const kerbOf = (id: number) => (id < R ? roads[id].half + KERB_GAP : streets[id - R].half + STREET_KERB);
  const ground = drawnGround(heightAt);
  const hardLines: HardLine[] = [
    ...roads.map((r) => ({ xs: r.xs, zs: r.zs, ys: r.ys, kerb: r.half + KERB_GAP, walk: r.walk })),
    ...streets.map((st) => ({ xs: st.pts.map((p) => p[0]), zs: st.pts.map((p) => p[1]), ys: st.ys, kerb: st.half + STREET_KERB, walk: st.walk })),
  ];
  const area = (x: number, z: number) => {
    if (!inRect(x, z, CITY_ZONE)) return false;
    return kindAt(x, z) !== K.Blocked;
  };
  // Quays stand at the quay walls' coping (render/mainland/cadence/oldport.ts), easing to the ground inland.
  const base = (x: number, z: number, g: number) => {
    const b = g + BASE_LIFT;
    if (!(x > 8400 && x < 10200 && z > -8050 && z < -7140)) return b;
    const w = 1 - smoothstep(13, 19, cityWaterSD(x, z));
    return w > 0 ? Math.max(b, b + (QUAY_TOP + BASE_LIFT - b) * w) : b;
  };
  const pre = new Hardscape({ lines: hardLines, ground, base, area, rise: WALK_RISE });
  const zebras: CityZebra[] = [];
  /** A zebra across line `id` at the station nearest `d0` m from line `from`'s centreline (walking along `from`'s pavement). */
  const crossAt = (pts: XZ[], ys: ArrayLike<number>, id: number, from: number) => {
    const fromKerb = kerbOf(from);
    const d0 = fromKerb + ZEBRA_SET;
    for (let k = 1; k < pts.length; k++) {
      const q = lines.nearest(from, pts[k][0], pts[k][1], d0 + 8);
      if (q && q.d < d0) continue;
      const [px, pz] = pts[k];
      const [ax, az] = pts[k - 1];
      const tl = Math.hypot(px - ax, pz - az) || 1;
      const tx = (px - ax) / tl;
      const tz = (pz - az) / tl;
      const w = kerbOf(id);
      // Each end on the kerb line itself (the nearest kerb across, whichever line it belongs to).
      const kerbAt = (s: number): XZ => {
        let lo = 0;
        let hi = w + 1.5;
        if (pre.kerbDistance(px - tz * s * hi, pz + tx * s * hi) < 0) hi = w;
        for (let it = 0; it < 14; it++) {
          const mid = (lo + hi) / 2;
          if (pre.kerbDistance(px - tz * s * mid, pz + tx * s * mid) < 0) lo = mid;
          else hi = mid;
        }
        return [px - tz * s * hi, pz + tx * s * hi];
      };
      const A: XZ = kerbAt(1);
      const B: XZ = kerbAt(-1);
      // Both ends on the hardscape (just past the kerb), the zebra itself on this carriageway only.
      const ok = (e: XZ, s: number) => pre.covers(e[0] - tz * s * 0.6, e[1] + tx * s * 0.6) && area(e[0], e[1]);
      if (!ok(A, 1) || !ok(B, -1)) return;
      let clear = true;
      lines.near(px, pz, w + 2, (j, d) => {
        if (j !== id && j !== from && d < halfOf(j) + 0.5) clear = false;
      });
      if (!clear) return;
      const y = ys[Math.min(ys.length - 1, k)];
      zebras.push({ ax: A[0], az: A[1], ay: y, bx: B[0], bz: B[1], by: y, width: ZEBRA_W, nx: tx, nz: tz, tile: tileOf(px, pz) });
      return;
    }
  };
  for (let j = 0; j < streets.length; j++) {
    const st = streets[j];
    st.mouths.forEach((m, end) => {
      if (!m) return;
      // From the mouth inwards.
      const pts = end ? st.pts.slice().reverse() : st.pts;
      const ys = end ? st.ys.slice().reverse() : st.ys;
      crossAt(pts, ys, R + j, m.road);
    });
  }
  // Roads ending part-way along another (a T-junction on its through line).
  for (let i = 0; i < R; i++) {
    const r = roads[i];
    if (r.closed) continue;
    for (const end of [0, 1]) {
      const n = r.xs.length;
      const e = end ? n - 1 : 0;
      const ex = r.xs[e];
      const ez = r.zs[e];
      if (!inRect(ex, ez, CITY_ZONE)) continue;
      lines.near(ex, ez, 20, (j, d, _y, qx, qz) => {
        if (j === i || j >= R || d > roads[j].half + 1.5) return;
        const o = roads[j];
        // Through, not ending here too (an edge split at the junction).
        const nearEnd = !o.closed && Math.min(Math.hypot(qx - o.xs[0], qz - o.zs[0]), Math.hypot(qx - o.xs[o.xs.length - 1], qz - o.zs[o.zs.length - 1])) < 6;
        if (nearEnd) return;
        const pts: XZ[] = [];
        const ys: number[] = [];
        for (let k = 0; k < Math.min(n, 60); k++) {
          const kk = end ? n - 1 - k : k;
          pts.push([r.xs[kk], r.zs[kk]]);
          ys.push(r.ys[kk]);
        }
        crossAt(pts, ys, i, j);
      });
    }
  }
  const hard = new Hardscape({ lines: hardLines, ground, base, area, rise: WALK_RISE, crossings: zebras });

  // --- Lots along every frontage.
  const lots: Lot[] = [];
  const rectCells = (x: number, z: number, yaw: number, w: number, d: number, fn: (idx: number) => boolean | void) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (let vv = -d / 2 + 0.6; vv <= d / 2 - 0.6; vv += 1.5) {
      for (let u = -w / 2 + 0.6; u <= w / 2 - 0.6; u += 1.5) {
        const i = gi(x + u * c + vv * s, z - u * s + vv * c);
        if (i < 0) return false;
        if (fn(i) === false) return false;
      }
    }
    return true;
  };
  /** Lot shape and style by district (and frontage). */
  type Shape = { w: [number, number]; d: [number, number]; gap: number; slope: number };
  const SHAPES: Record<District, Shape> = {
    old: { w: [6, 11], d: [9, 14], gap: 0, slope: 3.2 },
    harbour: { w: [9, 16], d: [14, 20], gap: 0, slope: 1.6 },
    canal: { w: [8, 14], d: [12, 18], gap: 0, slope: 1.6 },
    business: { w: [24, 34], d: [20, 28], gap: 12, slope: 1.6 },
    faubourg: { w: [9, 20], d: [14, 22], gap: 0, slope: 1.6 },
    seaside: { w: [9, 18], d: [13, 20], gap: 0, slope: 1.6 },
  };
  const styleOf = (dist: District, x: number, z: number): BuildingStyle => {
    const r = rng();
    switch (dist) {
      case "old":
        return r < 0.72 ? "riviera" : "haussmann";
      case "harbour":
        return r < 0.55 ? "riviera" : "haussmann";
      case "canal":
        return r < 0.6 ? "riviera" : "haussmann";
      case "business":
        // Towers along the rollers, office blocks behind.
        return Math.abs(z + 7165) < 70 || r < 0.55 ? "tower" : "modern";
      case "seaside":
        return r < 0.55 ? "riviera" : r < 0.82 ? "modern" : "haussmann";
      default:
        return x < 8700 ? (r < 0.5 ? "riviera" : "haussmann") : r < 0.66 ? "haussmann" : r < 0.9 ? "riviera" : "modern";
    }
  };
  const floorsOf = (dist: District, style: BuildingStyle, x: number, z: number, main: boolean) => {
    if (style === "tower") {
      // Tallest at the middle of the rollers.
      const c = 1 - smoothstep(60, 420, Math.hypot(x - 9180, (z + 7160) * 1.6));
      return Math.round(9 + c * 14 + rng() * 5);
    }
    if (dist === "old") {
      const u = oldTownU(x, z);
      return Math.max(3, Math.min(5, Math.round(3 + rng() * 1.4 + (u < 0.25 ? 1 : 0))));
    }
    let f = 4 + Math.floor(rng() * 2) + (main && rng() < 0.4 ? 1 : 0);
    if (dist === "harbour" && main) f += 1;
    if (style === "modern") f += 1 + Math.floor(rng() * 2);
    return Math.min(style === "modern" ? 9 : 6, Math.max(3, f));
  };

  const placeAlong = (pts: { x: number; z: number; y: number }[], offset: number, side: 1 | -1, main: boolean, onCrit: boolean) => {
    const n = pts.length;
    const cum = [0];
    for (let k = 1; k < n; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
    const L = cum[n - 1];
    const at = (s: number) => {
      let k = 0;
      while (k < n - 2 && cum[k + 1] < s) k++;
      const seg = cum[k + 1] - cum[k] || 1;
      const t = Math.max(0, Math.min(1, (s - cum[k]) / seg));
      const tx = (pts[k + 1].x - pts[k].x) / seg;
      const tz = (pts[k + 1].z - pts[k].z) / seg;
      return { x: pts[k].x + (pts[k + 1].x - pts[k].x) * t, z: pts[k].z + (pts[k + 1].z - pts[k].z) * t, y: pts[k].y + (pts[k + 1].y - pts[k].y) * t, tx, tz };
    };
    let s = 2;
    while (s < L - 4) {
      let placed = false;
      const p0 = at(Math.min(L, s + 4));
      const dist = districtAt(p0.x - p0.tz * side * (offset + 8), p0.z + p0.tx * side * (offset + 8));
      const S = SHAPES[dist];
      for (const wTry of [S.w[0] + rng() * (S.w[1] - S.w[0]), S.w[0] + rng() * 2]) {
        const w = wTry;
        if (s + w > L) break;
        const p = at(s + w / 2);
        // Right of travel is (−tz, tx).
        const nx = -p.tz * side;
        const nz = p.tx * side;
        const d = S.d[0] + rng() * (S.d[1] - S.d[0]);
        const cx = p.x + nx * (offset + d / 2 + 0.2);
        const cz = p.z + nz * (offset + d / 2 + 0.2);
        const yaw = Math.atan2(-nx, -nz);
        if (!rectCells(cx, cz, yaw, w, d, (i) => grid[i] === K.Free)) continue;
        // Ground floor at the pavement in front, plinth down the back (Old Town: dug into the slope).
        const fy = heightAt(p.x + nx * offset, p.z + nz * offset);
        let lo = fy;
        let hi = fy;
        for (const [u, vv] of [
          [-0.5, -0.5],
          [0.5, -0.5],
          [-0.5, 0.5],
          [0.5, 0.5],
          [0, 0],
        ]) {
          const c = Math.cos(yaw);
          const sn = Math.sin(yaw);
          const h = heightAt(cx + u * w * c + vv * d * sn, cz - u * w * sn + vv * d * c);
          lo = Math.min(lo, h);
          hi = Math.max(hi, h);
        }
        if (hi - fy > S.slope || fy - lo > 3.8) continue;
        const style = styleOf(dist, cx, cz);
        const spec = buildingSpec(rng, w, d, floorsOf(dist, style, cx, cz, main), style, rng() < (main ? 0.85 : 0.45));
        // The ground floor (door sill) stands just over the pavement in front (the road's level + the kerb).
        const floor = hard.top(p.x + nx * offset, p.z + nz * offset) + 0.03;
        spec.foundation = floor - 0.12 - lo + 0.6;
        // Big screens on the towers facing the rollers.
        if (style === "tower" && onCrit && rng() < 0.5) spec.screen = true;
        const id = lots.length + 1;
        rectCells(cx, cz, yaw, w + 0.4, d + 0.4, (i) => {
          if (grid[i] === K.Free) {
            grid[i] = K.Building;
            owner[i] = id;
          }
        });
        lots.push({ id, x: cx, z: cz, y: floor, yaw, spec, tile: tileOf(cx, cz), district: dist });
        s += w + S.gap * (0.6 + rng() * 0.8);
        placed = true;
        break;
      }
      if (!placed) s += 3;
    }
  };

  const resample = (r: CityRoad) => {
    const out: { x: number; z: number; y: number }[] = [];
    for (let k = 0; k < r.xs.length; k += 4) out.push({ x: r.xs[k], z: r.zs[k], y: r.ys[k] });
    const last = r.xs.length - 1;
    out.push({ x: r.xs[last], z: r.zs[last], y: r.ys[last] });
    return out;
  };
  for (const r of roads) {
    yield* pace.tick();
    const pts = resample(r);
    for (const side of r.side ? [r.side] : ([1, -1] as const)) placeAlong(pts, r.half + r.walk, side, true, r.id === "cadence-crit");
  }
  for (const st of streets) {
    yield* pace.tick();
    const pts = st.pts.map(([x, z], k) => ({ x, z, y: st.ys[k] })).filter((_, k) => k % 2 === 0 || k === st.pts.length - 1);
    for (const side of [1, -1] as const) placeAlong(pts, st.half + st.walk + 0.1, side, false, false);
  }

  // --- Exposed side walls (no neighbour against them) get windows.
  for (const l of lots) {
    yield* pace.tick();
    const c = Math.cos(l.yaw);
    const s = Math.sin(l.yaw);
    const test = (sx: number) => {
      let free = 0;
      for (const vv of [-0.3, 0.2]) {
        const u = sx * (l.spec.w / 2 + 1.6);
        const v2 = vv * l.spec.d;
        const i = gi(l.x + u * c + v2 * s, l.z - u * s + v2 * c);
        if (i < 0 || grid[i] !== K.Building || owner[i] === l.id) free++;
      }
      return free === 2;
    };
    l.spec.left = test(-1);
    l.spec.right = test(1);
    if (l.spec.style === "tower") l.spec.left = l.spec.right = true;
  }

  // --- Street trees and lamps: on the hardscape's top, clear of every carriageway by their footprint.
  const standOn = (x: number, z: number, clear: number) => (hard.kerbDistance(x, z) < clear ? null : hard.walkTop(x, z));
  const trees: StreetTree[] = [];
  const lamps: StreetLamp[] = [];
  for (const r of roads) {
    yield* pace.tick();
    const treeStep = r.id === "cadence-boulevard" ? 11 : r.id === "cadence-stadium-boulevard" ? 13 : r.id === "cadence-crit" ? 0 : r.walk >= 5 ? 17 : 0;
    const lampStep = 34;
    let acc = 0;
    let lampAcc = 0;
    let flip = 1;
    for (let k = 1; k < r.xs.length; k++) {
      const seg = Math.hypot(r.xs[k] - r.xs[k - 1], r.zs[k] - r.zs[k - 1]);
      acc += seg;
      lampAcc += seg;
      const tx = (r.xs[k] - r.xs[k - 1]) / (seg || 1);
      const tz = (r.zs[k] - r.zs[k - 1]) / (seg || 1);
      if (treeStep && acc >= treeStep) {
        acc = 0;
        for (const side of r.side ? [r.side] : [1, -1]) {
          // The boulevard's east side carries the tram instead.
          if (r.id === "cadence-boulevard" && side === -1) continue;
          if (r.id === "cadence-stadium-boulevard" && side === 1) continue;
          const off = r.half + Math.min(3.4, r.walk - 1.2);
          const x = r.xs[k] - tz * side * off;
          const z = r.zs[k] + tx * side * off;
          if (kindAt(x, z) !== K.Walk) continue;
          if (kindAt(x - tz * side * 2.5, z + tx * side * 2.5) === K.Road) continue;
          const y = standOn(x, z, 1.2);
          if (y === null) continue;
          trees.push({ x, z, y, kind: r.id === "cadence-stadium-boulevard" && x > 9800 ? "palm" : "plane", s: 0.85 + rng() * 0.3, tile: tileOf(x, z) });
        }
      }
      if (lampAcc >= lampStep) {
        lampAcc = 0;
        flip = -flip;
        const sides = r.walk >= 6 ? [1, -1] : [flip];
        for (const side of sides) {
          const off = r.half + r.walk - 0.9;
          const x = r.xs[k] - tz * side * off;
          const z = r.zs[k] + tx * side * off;
          if (kindAt(x, z) !== K.Walk) continue;
          // Arm towards the road.
          const yaw = Math.atan2(tz * side, -tx * side);
          const y = standOn(x, z, 0.4);
          if (y === null) continue;
          lamps.push({ x, z, y, yaw, tile: tileOf(x, z), double: false });
        }
      }
    }
  }
  // Side streets: a lamp every ~38 m, alternating sides.
  for (const st of streets) {
    let acc = 19;
    let flip = 1;
    for (let k = 1; k < st.pts.length; k++) {
      const [ax, az] = st.pts[k - 1];
      const [bx, bz] = st.pts[k];
      const seg = Math.hypot(bx - ax, bz - az);
      acc += seg;
      if (acc < 38) continue;
      acc = 0;
      flip = -flip;
      const tx = (bx - ax) / (seg || 1);
      const tz = (bz - az) / (seg || 1);
      const off = st.half + st.walk - 0.5;
      const x = bx - tz * flip * off;
      const z = bz + tx * flip * off;
      if (kindAt(x, z) !== K.StreetWalk) continue;
      const y = standOn(x, z, 0.4);
      if (y === null) continue;
      lamps.push({ x, z, y, yaw: Math.atan2(tz * flip, -tx * flip), tile: tileOf(x, z), double: false });
    }
  }
  // Canal quays: plane trees in a row along each bank.
  for (const side of [-1, 1]) {
    for (let x = CANAL.line[0][0]; x <= 9570; x += 12) {
      const z = canalZ(x) + side * 14.5;
      if (kindAt(x, z) !== K.Quay || kindAt(x + 3, z) === K.Road || kindAt(x - 3, z) === K.Road || kindAt(x, z + side * 3) === K.Road) continue;
      const y = standOn(x, z, 1.2);
      if (y === null) continue;
      trees.push({ x, z, y, kind: "plane", s: 0.75 + rng() * 0.2, tile: tileOf(x, z) });
    }
  }
  // The square: a ring of plane trees round its edge, lamps round the fountain.
  for (let a = 0; a < Math.PI * 2; a += 0.18) {
    const x = FOUNTAIN.x + Math.cos(a) * 54;
    const z = FOUNTAIN.z + Math.sin(a) * 54;
    if (kindAt(x, z) !== K.Plaza || kindAt(x + 3, z) === K.Road || kindAt(x - 3, z) === K.Road || kindAt(x, z + 3) === K.Road || kindAt(x, z - 3) === K.Road) continue;
    const y = standOn(x, z, 1.2);
    if (y === null) continue;
    trees.push({ x, z, y, kind: "plane", s: 0.8 + rng() * 0.2, tile: tileOf(x, z) });
  }
  for (let a = 0.4; a < Math.PI * 2; a += Math.PI / 3) {
    const x = FOUNTAIN.x + Math.cos(a) * 20;
    const z = FOUNTAIN.z + Math.sin(a) * 20;
    if (kindAt(x, z) !== K.Plaza) continue;
    const y = standOn(x, z, 0.6);
    if (y === null) continue;
    lamps.push({ x, z, y, yaw: 0, tile: tileOf(x, z), double: true });
  }

  const surfaceAt = (x: number, z: number) => {
    let best = Infinity;
    let y: number | null = null;
    lines.near(x, z, 14, (id, d, ly) => {
      const m = d - halfOf(id);
      if (m < 0.5 && m < best) {
        best = m;
        y = id < R ? ly : streetY(streets[id - R], x, z);
      }
    });
    return y;
  };

  const tiles: string[] = [];
  for (let x = Math.floor(CITY_ZONE.x0 / TILE); x <= Math.floor(CITY_ZONE.x1 / TILE); x++) for (let z = Math.floor(CITY_ZONE.z0 / TILE); z <= Math.floor(CITY_ZONE.z1 / TILE); z++) tiles.push(`${x},${z}`);
  const pavingAt = (x: number, z: number) => {
    const k = kindAt(x, z);
    if (k === K.Plaza) return 2;
    if (k === K.Quay) return 3;
    if (k === K.Walk || k === K.StreetWalk || k === K.Road || k === K.Street) return districtAt(x, z) === "old" ? 4 : 5;
    return districtAt(x, z) === "old" ? 4 : 0;
  };
  const isRoad = (x: number, z: number) => kindAt(x, z) === K.Road;
  const isStreet = (x: number, z: number) => kindAt(x, z) === K.Street;
  const isOpen = (x: number, z: number) => kindAt(x, z) === K.Free;
  return { lots, trees, lamps, streets, hard, pavingAt, roads, paddock: PADDOCK, stands, tiles, districtAt, isRoad, isStreet, isOpen, zebras, surfaceAt, streetY, isBlocked: (x, z) => kindAt(x, z) === K.Blocked };
}

/** Kerb line past a road's edge, and past a side street's (m). */
export const KERB_GAP = 0.15;
const STREET_KERB = 0.2;
