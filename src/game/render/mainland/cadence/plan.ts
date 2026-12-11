import { createRng } from "../../../core/math";
import { DOCKS, MARINA_MOUTH, PROMENADE_X, cadenceWaterAt, velodrome } from "../../../world/roads/cadence";
import { MARINA } from "../../../world/terrain/cadence";
import { buildingSpec, type BuildingSpec, type BuildingStyle } from "./buildings";
import { runSteps, type KitSteps } from "../steps";
import { Pacer } from "../plateau/common";

/**
 * Port Cadence city plan — computed once per world (deterministic) and
 * shared by the city tile kits: a 2 m occupancy raster over the city plain
 * marks the real roads (+ pavements), a grid of narrower side streets
 * (visual only: the rideable roads are the crit, the boulevards and the
 * waterfront), the cathedral square, the crit paddock and the no-build
 * zones (stadium bowl, docks, marina, water, Harbour Hill's slopes). Lots
 * are then laid along every street frontage, abutting, facing the street —
 * so blocks come out as continuous street walls around open courtyards.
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

export type Lot = {
  id: number;
  x: number;
  z: number;
  /** Ground floor level (pavement in front). */
  y: number;
  yaw: number;
  spec: BuildingSpec;
  tile: string;
};

export type StreetTree = { x: number; z: number; y: number; kind: "plane" | "palm" | "cypress"; s: number; tile: string };
export type StreetLamp = { x: number; z: number; y: number; yaw: number; tile: string; double: boolean };

export type CityPlan = {
  lots: Lot[];
  trees: StreetTree[];
  lamps: StreetLamp[];
  /** Paving runs on the 4 m grid: [x0, x1, z0, z1, kind] (kind 0 pavement, 1 side street, 2 plaza). */
  paving: { x0: number; x1: number; z0: number; z1: number; kind: number; tile: string }[];
  roads: CityRoad[];
  /** Landmarks. */
  cathedral: { x: number; z: number; yaw: number; w: number; l: number };
  square: { x0: number; x1: number; z0: number; z1: number };
  paddock: { x0: number; x1: number; z0: number; z1: number };
  tiles: string[];
  /** On a rideable carriageway (+0.8 m)? */
  isRoad: (x: number, z: number) => boolean;
  /** Free (courtyard / open) ground — not road, pavement, street, building or blocked. */
  isOpen: (x: number, z: number) => boolean;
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
}

export const CITY_ZONE = { x0: 8360, x1: PROMENADE_X - 10, z0: -8130, z1: -6440 };
/** Above this the ground belongs to Harbour Hill's suburbs (hill kit). */
export const CITY_MAX_H = 13;

const inRect = (x: number, z: number, r: { x0: number; x1: number; z0: number; z1: number }, m = 0) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m;

let cached: { key: string; plan: CityPlan } | null = null;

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

  // --- Zone: outside → Blocked.
  const zoneOk = (x: number, z: number) => {
    if (!inRect(x, z, CITY_ZONE)) return false;
    if (Math.hypot(x - stadium.x, z - stadium.z) < 134) return false;
    if (inRect(x, z, DOCKS, 16) || inRect(x, z, MARINA, 16) || inRect(x, z, MARINA_MOUTH, 16)) return false;
    if (cadenceWaterAt(x, z) !== null) return false;
    const h = heightAt(x, z);
    return h > 2.4 && h < CITY_MAX_H;
  };
  for (let j = 0; j < NZ; j += 2) {
    yield* pace.tick();
    for (let i = 0; i < NX; i += 2) {
      const x = GX0 + (i + 1) * CELL;
      const z = GZ0 + (j + 1) * CELL;
      if (zoneOk(x, z)) continue;
      grid[j * NX + i] = K.Blocked;
      if (i + 1 < NX) grid[j * NX + i + 1] = K.Blocked;
      if (j + 1 < NZ) {
        grid[(j + 1) * NX + i] = K.Blocked;
        if (i + 1 < NX) grid[(j + 1) * NX + i + 1] = K.Blocked;
      }
    }
  }

  // --- Real roads: carriageway + pavements.
  const stampRoad = (r: CityRoad) => {
    const n = r.xs.length;
    const reach = r.half + r.walk;
    for (let k = 0; k + 1 < n; k++) {
      const ax = r.xs[k];
      const az = r.zs[k];
      const bx = r.xs[k + 1];
      const bz = r.zs[k + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const L2 = dx * dx + dz * dz || 1;
      const i0 = Math.floor((Math.min(ax, bx) - reach - GX0) / CELL);
      const i1 = Math.floor((Math.max(ax, bx) + reach - GX0) / CELL);
      const j0 = Math.floor((Math.min(az, bz) - reach - GZ0) / CELL);
      const j1 = Math.floor((Math.max(az, bz) + reach - GZ0) / CELL);
      for (let j = Math.max(0, j0); j <= Math.min(NZ - 1, j1); j++) {
        for (let i = Math.max(0, i0); i <= Math.min(NX - 1, i1); i++) {
          const x = GX0 + (i + 0.5) * CELL;
          const z = GZ0 + (j + 0.5) * CELL;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
          const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
          const idx = j * NX + i;
          if (d < r.half + 0.8) grid[idx] = K.Road;
          else if (d < reach && grid[idx] !== K.Road) grid[idx] = K.Walk;
        }
      }
    }
  };
  for (const r of roads) {
    yield* pace.tick();
    stampRoad(r);
  }

  const fillRect = (r: { x0: number; x1: number; z0: number; z1: number }, k: K, onlyFree = true) => {
    for (let z = r.z0 + 1; z < r.z1; z += CELL) {
      for (let x = r.x0 + 1; x < r.x1; x += CELL) {
        const i = gi(x, z);
        if (i >= 0 && (!onlyFree || grid[i] === K.Free)) grid[i] = k;
      }
    }
  };

  // --- Landmarks: cathedral square (west of the boulevard, by node F) and the crit paddock.
  const cathedral = { x: 8726, z: -7500, yaw: Math.PI / 2, w: 30, l: 62 };
  const square = { x0: 8757, x1: 8821, z0: -7556, z1: -7444 };
  const paddock = { x0: 8880, x1: 9046, z0: -7931, z1: -7884 };
  fillRect({ x0: cathedral.x - cathedral.l / 2 - 2, x1: cathedral.x + cathedral.l / 2, z0: cathedral.z - cathedral.w / 2 - 6, z1: cathedral.z + cathedral.w / 2 + 6 }, K.Plaza);
  fillRect(square, K.Plaza);
  fillRect(paddock, K.Plaza);

  // --- Side streets on a ~104 m grid (4 m aligned), dropped where a real road runs parallel close by.
  // Coarse raster (8 m) of nearby real-road directions: bit 1 = runs along x, bit 2 = along z.
  const PC = 8;
  const PNX = Math.ceil((NX * CELL) / PC);
  const PNZ = Math.ceil((NZ * CELL) / PC);
  const par = new Uint8Array(PNX * PNZ);
  for (const r of roads) {
    yield* pace.tick();
    for (let k = 0; k + 2 < r.xs.length; k += 3) {
      const dx = r.xs[k + 2] - r.xs[k];
      const dz = r.zs[k + 2] - r.zs[k];
      const L = Math.hypot(dx, dz) || 1;
      const bit = (Math.abs(dx / L) > 0.8 ? 1 : 0) | (Math.abs(dz / L) > 0.8 ? 2 : 0);
      if (!bit) continue;
      const ci = Math.floor((r.xs[k] - GX0) / PC);
      const cj = Math.floor((r.zs[k] - GZ0) / PC);
      const rr = Math.ceil(46 / PC);
      for (let b = -rr; b <= rr; b++) {
        for (let a = -rr; a <= rr; a++) {
          if (a * a + b * b > rr * rr) continue;
          const ii = ci + a;
          const jj = cj + b;
          if (ii >= 0 && jj >= 0 && ii < PNX && jj < PNZ) par[jj * PNX + ii] |= bit;
        }
      }
    }
  }
  const nearParallel = (x: number, z: number, ax: number, _az: number) => {
    const ii = Math.floor((x - GX0) / PC);
    const jj = Math.floor((z - GZ0) / PC);
    if (ii < 0 || jj < 0 || ii >= PNX || jj >= PNZ) return false;
    return (par[jj * PNX + ii] & (ax ? 1 : 2)) !== 0;
  };
  const streetLines: { ax: number; az: number; c: number }[] = [];
  for (let x = 8404; x < CITY_ZONE.x1 - 30; x += 116) streetLines.push({ ax: 0, az: 1, c: x });
  for (let z = -8100; z < CITY_ZONE.z1 - 30; z += 108) streetLines.push({ ax: 1, az: 0, c: z });
  const streets: { x0: number; z0: number; x1: number; z1: number; ax: number; az: number }[] = [];
  for (const L of streetLines) {
    yield* pace.tick();
    const along = L.ax ? [CITY_ZONE.x0, CITY_ZONE.x1] : [CITY_ZONE.z0, CITY_ZONE.z1];
    let run: number[] = [];
    const flush = () => {
      if (run.length > 1 && run[run.length - 1] - run[0] >= 44) {
        const s0 = run[0];
        const s1 = run[run.length - 1];
        streets.push(L.ax ? { x0: s0, x1: s1, z0: L.c, z1: L.c, ax: 1, az: 0 } : { x0: L.c, x1: L.c, z0: s0, z1: s1, ax: 0, az: 1 });
      }
      run = [];
    };
    for (let s = along[0]; s <= along[1]; s += 4) {
      const x = L.ax ? s : L.c;
      const z = L.ax ? L.c : s;
      const k = kindAt(x, z);
      const ok = (k === K.Free || k === K.Street || k === K.StreetWalk) && kindAt(x + L.az * 4, z + L.ax * 4) !== K.Blocked && kindAt(x - L.az * 4, z - L.ax * 4) !== K.Blocked && !nearParallel(x, z, L.ax, L.az);
      if (ok) run.push(s);
      else if (k === K.Walk || k === K.Road) {
        // Meets a real road: let the street run up to it.
        if (run.length) run.push(s);
        flush();
      } else flush();
    }
    flush();
  }
  for (const st of streets) {
    yield* pace.tick();
    for (let x = st.x0 - (st.az ? 8 : 0); x <= st.x1 + (st.az ? 8 : 0); x += CELL) {
      for (let z = st.z0 - (st.ax ? 8 : 0); z <= st.z1 + (st.ax ? 8 : 0); z += CELL) {
        const i = gi(x + 0.5, z + 0.5);
        if (i < 0) continue;
        const lat = st.ax ? Math.abs(z + 1 - st.z0) : Math.abs(x + 1 - st.x0);
        if (grid[i] === K.Free || grid[i] === K.StreetWalk) grid[i] = lat <= 4 ? K.Street : K.StreetWalk;
      }
    }
  }

  // --- Lots along every frontage.
  const lots: Lot[] = [];
  const rectCells = (x: number, z: number, yaw: number, w: number, d: number, fn: (idx: number) => boolean | void) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (let v = -d / 2 + 0.6; v <= d / 2 - 0.6; v += 1.5) {
      for (let u = -w / 2 + 0.6; u <= w / 2 - 0.6; u += 1.5) {
        const i = gi(x + u * c + v * s, z - u * s + v * c);
        if (i < 0) return false;
        if (fn(i) === false) return false;
      }
    }
    return true;
  };
  const core = { x: 8960, z: -7500 };
  const styleAt = (x: number, z: number): BuildingStyle => {
    const r = rng();
    if (z > -7020 && x > 9350) return r < 0.45 ? "modern" : r < 0.85 ? "riviera" : "haussmann";
    if (x > 9350) return r < 0.6 ? "riviera" : r < 0.82 ? "haussmann" : "modern";
    if (x < 8620) return r < 0.55 ? "riviera" : "haussmann";
    return r < 0.66 ? "haussmann" : r < 0.93 ? "riviera" : "modern";
  };
  const floorsAt = (x: number, z: number, style: BuildingStyle, main: boolean) => {
    const dc = Math.hypot(x - core.x, (z - core.z) * 0.8);
    let f = dc < 380 ? 5 + Math.floor(rng() * 2) : dc < 800 ? 4 + Math.floor(rng() * 2) : 3 + Math.floor(rng() * 2);
    if (main) f += rng() < 0.4 ? 1 : 0;
    if (style === "modern") f += 1 + Math.floor(rng() * 2);
    return Math.min(style === "modern" ? 8 : 6, Math.max(3, f));
  };

  const placeAlong = (pts: { x: number; z: number }[], offset: number, side: 1 | -1, main: boolean) => {
    // Cumulative distances.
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
      return { x: pts[k].x + (pts[k + 1].x - pts[k].x) * t, z: pts[k].z + (pts[k + 1].z - pts[k].z) * t, tx, tz };
    };
    let s = 2;
    while (s < L - 4) {
      let placed = false;
      for (const wTry of [9 + rng() * 11, 7 + rng() * 2]) {
        const w = wTry;
        if (s + w > L) break;
        const p = at(s + w / 2);
        // Right of travel is (−tz, tx).
        const nx = -p.tz * side;
        const nz = p.tx * side;
        const d = 14 + rng() * 8;
        const cx = p.x + nx * (offset + d / 2 + 0.2);
        const cz = p.z + nz * (offset + d / 2 + 0.2);
        const yaw = Math.atan2(-nx, -nz);
        if (!rectCells(cx, cz, yaw, w, d, (i) => grid[i] === K.Free)) continue;
        // Flat enough? Ground floor at the pavement in front, plinth down the back.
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
        if (hi - fy > 1.6 || fy - lo > 3.5) continue;
        const style = styleAt(cx, cz);
        const spec = buildingSpec(rng, w, d, floorsAt(cx, cz, style, main), style, rng() < (main ? 0.85 : 0.45));
        spec.foundation = fy - lo + 0.6;
        const id = lots.length + 1;
        rectCells(cx, cz, yaw, w + 0.4, d + 0.4, (i) => {
          if (grid[i] === K.Free) {
            grid[i] = K.Building;
            owner[i] = id;
          }
        });
        lots.push({ id, x: cx, z: cz, y: fy + 0.12, yaw, spec, tile: tileOf(cx, cz) });
        s += w;
        placed = true;
        break;
      }
      if (!placed) s += 3;
    }
  };

  const resample = (r: CityRoad) => {
    const out: { x: number; z: number }[] = [];
    for (let k = 0; k < r.xs.length; k += 4) out.push({ x: r.xs[k], z: r.zs[k] });
    const last = r.xs.length - 1;
    out.push({ x: r.xs[last], z: r.zs[last] });
    return out;
  };
  for (const r of roads) {
    yield* pace.tick();
    const pts = resample(r);
    for (const side of r.side ? [r.side] : ([1, -1] as const)) placeAlong(pts, r.half + r.walk, side, true);
  }
  for (const st of streets) {
    yield* pace.tick();
    const pts = [
      { x: st.x0, z: st.z0 },
      { x: st.x1, z: st.z1 },
    ];
    for (const side of [1, -1] as const) placeAlong(pts, 7.6, side, false);
  }

  // --- Exposed side walls (no neighbour against them) get windows.
  for (const l of lots) {
    yield* pace.tick();
    const c = Math.cos(l.yaw);
    const s = Math.sin(l.yaw);
    const test = (sx: number) => {
      let free = 0;
      for (const v of [-0.3, 0.2]) {
        const u = sx * (l.spec.w / 2 + 1.6);
        const vv = v * l.spec.d;
        const i = gi(l.x + u * c + vv * s, l.z - u * s + vv * c);
        if (i < 0 || grid[i] !== K.Building || owner[i] === l.id) free++;
      }
      return free === 2;
    };
    l.spec.left = test(-1);
    l.spec.right = test(1);
  }

  // --- Street trees and lamps along the real roads.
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
          const kk = kindAt(x, z);
          if (kk !== K.Walk) continue;
          if (kindAt(x - tz * side * 2.5, z + tx * side * 2.5) === K.Road) continue;
          trees.push({ x, z, y: heightAt(x, z), kind: r.id === "cadence-stadium-boulevard" && x > 9800 ? "palm" : "plane", s: 0.85 + rng() * 0.3, tile: tileOf(x, z) });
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
          lamps.push({ x, z, y: Math.max(r.ys[k], heightAt(x, z)) + 0.12, yaw, tile: tileOf(x, z), double: false });
        }
      }
    }
  }
  // Square + paddock lamps (double-headed).
  for (const [x, z] of [
    [square.x0 + 8, square.z0 + 8],
    [square.x0 + 8, square.z1 - 8],
    [square.x1 - 10, square.z0 + 8],
    [square.x1 - 10, square.z1 - 8],
    [(square.x0 + square.x1) / 2, (square.z0 + square.z1) / 2 - 28],
    [(square.x0 + square.x1) / 2, (square.z0 + square.z1) / 2 + 28],
  ])
    lamps.push({ x, z, y: heightAt(x, z) + 0.1, yaw: 0, tile: tileOf(x, z), double: true });
  // Square trees.
  for (let z = square.z0 + 6; z < square.z1 - 4; z += 10) {
    for (const x of [square.x0 + 3, square.x1 - 3]) trees.push({ x, z, y: heightAt(x, z), kind: "plane", s: 0.8 + rng() * 0.2, tile: tileOf(x, z) });
  }

  // --- Paving on a 4 m grid: runs per row, split at tile edges and every 40 m.
  const paving: CityPlan["paving"] = [];
  const P = 4;
  for (let z = CITY_ZONE.z0; z < CITY_ZONE.z1; z += P) {
    yield* pace.tick();
    let start = -1;
    let kind = -1;
    const flush = (xEnd: number) => {
      if (start >= 0) paving.push({ x0: start, x1: xEnd, z0: z, z1: z + P, kind, tile: tileOf((start + xEnd) / 2, z + P / 2) });
      start = -1;
      kind = -1;
    };
    let xLast = CITY_ZONE.x0;
    for (let x = CITY_ZONE.x0; x < CITY_ZONE.x1; x += P) {
      xLast = x;
      // Paveable only when the whole cell is clear of carriageways and inside the zone.
      let k = -1;
      let ok = true;
      let street = 0;
      let plaza = 0;
      for (const [a, b] of [
        [0.5, 0.5],
        [3.5, 0.5],
        [0.5, 3.5],
        [3.5, 3.5],
        [2, 2],
      ]) {
        const kk = kindAt(x + a, z + b);
        if (kk === K.Road || kk === K.Blocked) ok = false;
        if (kk === K.Street) street++;
        if (kk === K.Plaza) plaza++;
      }
      if (ok) k = street >= 3 ? 1 : plaza >= 3 ? 2 : 0;
      const breakHere = Math.floor(x / TILE) !== Math.floor((x - P) / TILE) || (start >= 0 && x - start >= 40);
      if (k !== kind || breakHere) {
        flush(x);
        if (k >= 0) {
          start = x;
          kind = k;
        }
      }
    }
    flush(xLast + P);
  }

  const tiles = [...new Set([...lots.map((l) => l.tile), ...paving.map((p) => p.tile)])];
  const isRoad = (x: number, z: number) => kindAt(x, z) === K.Road;
  const isOpen = (x: number, z: number) => kindAt(x, z) === K.Free;
  return { lots, trees, lamps, paving, roads, cathedral, square, paddock, tiles, isRoad, isOpen };
}
