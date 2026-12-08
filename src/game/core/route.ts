import { wrap } from "./math";
import type { SegmentDefinition } from "./segments";

export type Vec2 = [number, number];

/** Rolling resistance on gravel relative to asphalt (Crr ≈ 0.010 vs 0.004). */
export const GRAVEL_ROLLING = 2.5;

/**
 * Surface codes stored per route sample (`Route.surfaces`) and their rolling
 * resistance relative to smooth asphalt.
 */
export const SURFACE_CODES = { asphalt: 0, gravel: 1, cobble: 2, strade: 3, towpath: 4, wood: 5 } as const;
export const SURFACE_ROLLING: readonly number[] = [1, GRAVEL_ROLLING, 1.6, 2.0, 1.8, 1.15];
/** Loose surfaces (count towards `gravelShare`). */
const LOOSE = [false, true, false, true, true, false];

export type RouteSample = {
  x: number;
  y: number;
  z: number;
  /** Unit tangent (direction of travel) on the ground plane */
  tx: number;
  tz: number;
  /** Rise / run, e.g. 0.06 = 6% */
  grade: number;
};

export type RouteBuildOptions = {
  /** Distance between resampled points, metres */
  step?: number;
  /** Box-filter window (metres) used to smooth the elevation profile */
  smoothing?: number;
  /** Roads never dip below this elevation (keeps them above the sea) */
  minElevation?: number;
  /** Hard cap on absolute gradient — real roads rarely exceed ~15% */
  maxGrade?: number;
};

/** A closed loop of ground-plane control points, smoothed into a road centreline. */
export type LoopSpline = {
  id: string;
  name: string;
  /** Closed loop of ground-plane control points (x, z) */
  controlPoints: Vec2[];
};

/**
 * A closed centreline sampled every `step` metres: ground position and road
 * elevation. Everything else a rider needs (tangent, gradient) is derived.
 */
export type RoutePath = {
  step: number;
  xs: Float32Array;
  zs: Float32Array;
  elevations: Float32Array;
};

/** Centripetal Catmull-Rom through a closed loop of control points. */
function catmullRomLoop(points: Vec2[], subdivisions: number): Vec2[] {
  const n = points.length;
  const out: Vec2[] = [];
  const alpha = 0.5;
  const tj = (ti: number, a: Vec2, b: Vec2) =>
    ti + Math.hypot(b[0] - a[0], b[1] - a[1]) ** alpha;

  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const t0 = 0;
    const t1 = tj(t0, p0, p1);
    const t2 = tj(t1, p1, p2);
    const t3 = tj(t2, p2, p3);

    for (let s = 0; s < subdivisions; s += 1) {
      const t = t1 + ((t2 - t1) * s) / subdivisions;
      const point: Vec2 = [0, 0];
      for (let k = 0; k < 2; k += 1) {
        const a1 = ((t1 - t) / (t1 - t0)) * p0[k] + ((t - t0) / (t1 - t0)) * p1[k];
        const a2 = ((t2 - t) / (t2 - t1)) * p1[k] + ((t - t1) / (t2 - t1)) * p2[k];
        const a3 = ((t3 - t) / (t3 - t2)) * p2[k] + ((t - t2) / (t3 - t2)) * p3[k];
        const b1 = ((t2 - t) / (t2 - t0)) * a1 + ((t - t0) / (t2 - t0)) * a2;
        const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3;
        point[k] = ((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2;
      }
      out.push(point);
    }
  }
  return out;
}

function circularBoxBlur(values: Float32Array, radius: number): Float32Array<ArrayBuffer> {
  const n = values.length;
  const out = new Float32Array(n);
  const width = radius * 2 + 1;
  let sum = 0;
  for (let k = -radius; k <= radius; k += 1) sum += values[wrap(k, n)];
  for (let i = 0; i < n; i += 1) {
    out[i] = sum / width;
    sum += values[wrap(i + radius + 1, n)] - values[wrap(i - radius, n)];
  }
  return out;
}

/**
 * Build a closed road centreline from a control-point loop: arc-length
 * resampled spline, elevation following the terrain, smoothed and
 * gradient-capped into a rideable profile.
 */
export function buildLoopPath(
  def: LoopSpline,
  heightAt: (x: number, z: number) => number,
  options: RouteBuildOptions = {}
): RoutePath {
  const {
    step = 2,
    smoothing = 140,
    minElevation = -Infinity,
    maxGrade = 0.16,
  } = options;

  // 1. Dense spline, then arc-length resample at a fixed step.
  const dense = catmullRomLoop(def.controlPoints, 64);
  dense.push(dense[0]);
  const cumulative = [0];
  for (let i = 1; i < dense.length; i += 1) {
    cumulative.push(
      cumulative[i - 1] +
        Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1])
    );
  }
  const rawLength = cumulative[cumulative.length - 1];
  const count = Math.round(rawLength / step);
  const scale = rawLength / (count * step);

  const xs = new Float32Array(count);
  const zs = new Float32Array(count);
  let j = 0;
  for (let i = 0; i < count; i += 1) {
    const d = i * step * scale;
    while (j < cumulative.length - 2 && cumulative[j + 1] < d) j += 1;
    const segLen = cumulative[j + 1] - cumulative[j] || 1;
    const f = (d - cumulative[j]) / segLen;
    xs[i] = dense[j][0] + (dense[j + 1][0] - dense[j][0]) * f;
    zs[i] = dense[j][1] + (dense[j + 1][1] - dense[j][1]) * f;
  }

  // 2. Elevation follows the terrain, smoothed into a rideable profile.
  let elev: Float32Array<ArrayBuffer> = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    elev[i] = Math.max(minElevation, heightAt(xs[i], zs[i]));
  }
  const radius = Math.max(1, Math.round(smoothing / step / 2));
  elev = circularBoxBlur(circularBoxBlur(circularBoxBlur(elev, radius), radius), radius);
  for (let i = 0; i < count; i += 1) elev[i] = Math.max(minElevation, elev[i]);

  // 3. Enforce a maximum gradient. The average of the upper and lower
  //    slope-limited envelopes is itself slope-limited, and stays close to
  //    the original profile everywhere the limit isn't active.
  const maxRise = maxGrade * step;
  const upper = Float32Array.from(elev);
  const lower = Float32Array.from(elev);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let k = 1; k <= count; k += 1) {
      const i = k % count;
      const p = k - 1;
      upper[i] = Math.min(upper[i], upper[p] + maxRise);
      lower[i] = Math.max(lower[i], lower[p] - maxRise);
    }
    for (let k = count - 1; k >= 0; k -= 1) {
      const n = (k + 1) % count;
      upper[k] = Math.min(upper[k], upper[n] + maxRise);
      lower[k] = Math.max(lower[k], lower[n] - maxRise);
    }
  }
  for (let i = 0; i < count; i += 1) elev[i] = (upper[i] + lower[i]) / 2;
  elev = circularBoxBlur(elev, 2);
  return { step, xs, zs, elevations: elev };
}

/**
 * A closed-loop road. Everything a rider needs — position, heading and
 * gradient — is a pure function of distance along the route, which makes
 * the rider state tiny and network friendly: `{ distance, lateral }`.
 */
export class Route {
  readonly id: string;
  readonly name: string;
  readonly length: number;
  readonly step: number;
  readonly count: number;
  readonly xs: Float32Array;
  readonly zs: Float32Array;
  readonly elevations: Float32Array;
  readonly grades: Float32Array;
  readonly txs: Float32Array;
  readonly tzs: Float32Array;
  readonly totalAscent: number;
  readonly minElevation: number;
  readonly maxElevation: number;

  private gridCell = 24;
  private grid = new Map<number, number[]>();

  /** Short blurb for route pickers. */
  description = "";
  /** Timed segments, in this route's own distance axis. */
  segments: SegmentDefinition[] = [];
  /** The same roads ridden the other way (U-turn target), if any. */
  oppositeId: string | null = null;
  /** The "other way round" of a course. */
  reverse = false;
  /**
   * Riding surface per sample (`SURFACE_CODES`: 0 = asphalt, 1 = gravel, 2 = cobbles…); empty = all asphalt.
   * Set by the route registry from the road graph's edges.
   */
  surfaces: Uint8Array = new Uint8Array(0);
  /**
   * Paved half width per sample (m); empty = the loop road's (4 m) everywhere.
   * Set by the route registry (route roads can be narrower lanes).
   */
  halfWidths: Float32Array = new Float32Array(0);
  /**
   * Cross slope per sample (rise per metre to the right of travel: a rider
   * `lateral` m right of the centreline rides `lateral · bank` m higher);
   * empty = flat everywhere. Set by the route registry (velodrome banking).
   */
  banks: Float32Array = new Float32Array(0);

  /**
   * Either a control-point loop (built into a centreline here) or an already
   * built centreline (e.g. assembled from the road graph — see world/routes.ts).
   */
  constructor(
    def: LoopSpline | { id: string; name: string; path: RoutePath },
    heightAt?: (x: number, z: number) => number,
    options: RouteBuildOptions = {}
  ) {
    const path = "path" in def ? def.path : buildLoopPath(def, heightAt ?? (() => 0), options);
    const { step, xs, zs } = path;
    const elev = path.elevations;
    const count = xs.length;
    this.id = def.id;
    this.name = def.name;
    this.step = step;
    this.count = count;
    this.length = count * step;
    this.xs = xs;
    this.zs = zs;
    this.elevations = elev;

    // 4. Derived: gradient and tangent.
    this.grades = new Float32Array(count);
    this.txs = new Float32Array(count);
    this.tzs = new Float32Array(count);
    let ascent = 0;
    let minE = Infinity;
    let maxE = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const prev = (i - 1 + count) % count;
      const next = (i + 1) % count;
      this.grades[i] = (elev[next] - elev[prev]) / (2 * step);
      const dx = this.xs[next] - this.xs[prev];
      const dz = this.zs[next] - this.zs[prev];
      const len = Math.hypot(dx, dz) || 1;
      this.txs[i] = dx / len;
      this.tzs[i] = dz / len;
      const rise = elev[next] - elev[i];
      if (rise > 0) ascent += rise;
      minE = Math.min(minE, elev[i]);
      maxE = Math.max(maxE, elev[i]);

      const key = this.cellKey(this.xs[i], this.zs[i]);
      const bucket = this.grid.get(key);
      if (bucket) bucket.push(i);
      else this.grid.set(key, [i]);
    }
    this.totalAscent = ascent;
    this.minElevation = minE;
    this.maxElevation = maxE;
  }

  private cellKey(x: number, z: number) {
    const cx = Math.floor(x / this.gridCell) + 1000;
    const cz = Math.floor(z / this.gridCell) + 1000;
    return cx * 4000 + cz;
  }

  /** Sample the route at `distance` (wraps around the loop). Allocation-free with `out`. */
  sample(distance: number, out: RouteSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 }): RouteSample {
    const d = wrap(distance, this.length) / this.step;
    const i = Math.floor(d) % this.count;
    const n = (i + 1) % this.count;
    const f = d - Math.floor(d);
    out.x = this.xs[i] + (this.xs[n] - this.xs[i]) * f;
    out.y = this.elevations[i] + (this.elevations[n] - this.elevations[i]) * f;
    out.z = this.zs[i] + (this.zs[n] - this.zs[i]) * f;
    let tx = this.txs[i] + (this.txs[n] - this.txs[i]) * f;
    let tz = this.tzs[i] + (this.tzs[n] - this.tzs[i]) * f;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    out.tx = tx;
    out.tz = tz;
    out.grade = this.grades[i] + (this.grades[n] - this.grades[i]) * f;
    return out;
  }

  gradeAt(distance: number): number {
    const d = wrap(distance, this.length) / this.step;
    const i = Math.floor(d) % this.count;
    const n = (i + 1) % this.count;
    const f = d - Math.floor(d);
    return this.grades[i] + (this.grades[n] - this.grades[i]) * f;
  }

  elevationAt(distance: number): number {
    const d = wrap(distance, this.length) / this.step;
    const i = Math.floor(d) % this.count;
    const n = (i + 1) % this.count;
    const f = d - Math.floor(d);
    return this.elevations[i] + (this.elevations[n] - this.elevations[i]) * f;
  }

  /** Surface code at `distance` (`SURFACE_CODES`; 0 = asphalt). */
  surfaceAt(distance: number): number {
    if (!this.surfaces.length) return 0;
    const i = Math.floor(wrap(distance, this.length) / this.step) % this.count;
    return this.surfaces[i];
  }

  /** Paved half width (m) at `distance`. */
  halfWidthAt(distance: number): number {
    if (!this.halfWidths.length) return 4;
    const i = Math.floor(wrap(distance, this.length) / this.step) % this.count;
    return this.halfWidths[i];
  }

  /** Cross slope (rise per metre to the right of travel) at `distance`. */
  bankAt(distance: number): number {
    if (!this.banks.length) return 0;
    const d = wrap(distance, this.length) / this.step;
    const i = Math.floor(d) % this.count;
    const n = (i + 1) % this.count;
    return this.banks[i] + (this.banks[n] - this.banks[i]) * (d - Math.floor(d));
  }

  /** Rolling-resistance multiplier at `distance` (packed gravel ≈ 2.5× smooth asphalt). */
  rollingAt(distance: number): number {
    return SURFACE_ROLLING[this.surfaceAt(distance)] ?? 1;
  }

  /** Fraction of the lap on loose surfaces — gravel, strade bianche, towpath (0..1). */
  get gravelShare(): number {
    if (!this.surfaces.length) return 0;
    let n = 0;
    for (let i = 0; i < this.surfaces.length; i += 1) n += LOOSE[this.surfaces[i]] ? 1 : 0;
    return n / this.surfaces.length;
  }

  /** Average gradient over the next `ahead` metres — used for "upcoming climb" UI. */
  averageGrade(distance: number, ahead: number): number {
    return (this.elevationAt(distance + ahead) - this.elevationAt(distance)) / ahead;
  }

  /**
   * Nearest point on the centre line within `maxDistance` (ground plane).
   * Used for terrain blending and scenery placement.
   */
  nearest(x: number, z: number, maxDistance: number): { distance: number; index: number } | null {
    const cells = Math.ceil(maxDistance / this.gridCell);
    const cx = Math.floor(x / this.gridCell);
    const cz = Math.floor(z / this.gridCell);
    let best = maxDistance * maxDistance;
    let bestIndex = -1;
    for (let ix = cx - cells; ix <= cx + cells; ix += 1) {
      for (let iz = cz - cells; iz <= cz + cells; iz += 1) {
        const bucket = this.grid.get((ix + 1000) * 4000 + (iz + 1000));
        if (!bucket) continue;
        for (const i of bucket) {
          const dx = this.xs[i] - x;
          const dz = this.zs[i] - z;
          const d2 = dx * dx + dz * dz;
          if (d2 < best) {
            best = d2;
            bestIndex = i;
          }
        }
      }
    }
    if (bestIndex < 0) return null;
    return { distance: Math.sqrt(best), index: bestIndex };
  }
}
