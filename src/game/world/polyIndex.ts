/**
 * Fast nearest-point queries against a polyline (open or closed): segments
 * are bucketed in a uniform grid, each bucket holding every segment within
 * `reach` of it, so a query only looks at a handful of segments and returns
 * null beyond `reach`. Pure, deterministic, no three.js.
 */

export type PolyHit = {
  /** Distance to the polyline (m). */
  d: number;
  /** Arc length (m) of the nearest point from the polyline's start. */
  t: number;
  /** Nearest point. */
  x: number;
  z: number;
  /** Unit tangent of the nearest segment. */
  tx: number;
  tz: number;
  /** +1 if the point lies to the right of the direction of travel (x right of +z… i.e. (−tz, tx)), −1 left. */
  side: 1 | -1;
};

export class PolyIndex {
  readonly xs: Float64Array;
  readonly zs: Float64Array;
  /** Arc length at each vertex. */
  readonly cum: Float64Array;
  readonly length: number;
  readonly closed: boolean;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  private cells = new Map<number, Int32Array>();
  private hit: PolyHit = { d: 0, t: 0, x: 0, z: 0, tx: 1, tz: 0, side: 1 };

  constructor(
    pts: ReadonlyArray<readonly [number, number]>,
    closed: boolean,
    readonly reach: number,
    readonly cell = Math.max(50, reach)
  ) {
    const n = pts.length;
    this.closed = closed;
    this.xs = new Float64Array(n);
    this.zs = new Float64Array(n);
    this.cum = new Float64Array(n + 1);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i += 1) {
      this.xs[i] = pts[i][0];
      this.zs[i] = pts[i][1];
      minX = Math.min(minX, pts[i][0]);
      maxX = Math.max(maxX, pts[i][0]);
      minZ = Math.min(minZ, pts[i][1]);
      maxZ = Math.max(maxZ, pts[i][1]);
    }
    this.minX = minX;
    this.maxX = maxX;
    this.minZ = minZ;
    this.maxZ = maxZ;
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i += 1) {
      const j = (i + 1) % n;
      this.cum[i + 1] = this.cum[i] + Math.hypot(this.xs[j] - this.xs[i], this.zs[j] - this.zs[i]);
    }
    this.length = this.cum[segs];
    const tmp = new Map<number, number[]>();
    const c = this.cell;
    for (let i = 0; i < segs; i += 1) {
      const j = (i + 1) % n;
      const x0 = Math.floor((Math.min(this.xs[i], this.xs[j]) - reach) / c);
      const x1 = Math.floor((Math.max(this.xs[i], this.xs[j]) + reach) / c);
      const z0 = Math.floor((Math.min(this.zs[i], this.zs[j]) - reach) / c);
      const z1 = Math.floor((Math.max(this.zs[i], this.zs[j]) + reach) / c);
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cz = z0; cz <= z1; cz += 1) {
          const k = PolyIndex.key(cx, cz);
          const b = tmp.get(k);
          if (b) b.push(i);
          else tmp.set(k, [i]);
        }
      }
    }
    tmp.forEach((v, k) => this.cells.set(k, Int32Array.from(v)));
  }

  private static key(cx: number, cz: number) {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  /** Nearest point within `reach` (the returned object is reused), or null. */
  nearest(x: number, z: number, maxD = this.reach): PolyHit | null {
    if (x < this.minX - maxD || x > this.maxX + maxD || z < this.minZ - maxD || z > this.maxZ + maxD) return null;
    const b = this.cells.get(PolyIndex.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
    if (!b) return null;
    const n = this.xs.length;
    let best = maxD * maxD;
    let bi = -1;
    let bu = 0;
    for (let k = 0; k < b.length; k += 1) {
      const i = b[k];
      const j = i + 1 === n ? 0 : i + 1;
      const ax = this.xs[i];
      const az = this.zs[i];
      const dx = this.xs[j] - ax;
      const dz = this.zs[j] - az;
      const l2 = dx * dx + dz * dz || 1e-9;
      let u = ((x - ax) * dx + (z - az) * dz) / l2;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const px = ax + dx * u - x;
      const pz = az + dz * u - z;
      const d2 = px * px + pz * pz;
      if (d2 < best) {
        best = d2;
        bi = i;
        bu = u;
      }
    }
    if (bi < 0) return null;
    const j = bi + 1 === n ? 0 : bi + 1;
    const dx = this.xs[j] - this.xs[bi];
    const dz = this.zs[j] - this.zs[bi];
    const l = Math.hypot(dx, dz) || 1;
    const h = this.hit;
    h.d = Math.sqrt(best);
    h.x = this.xs[bi] + dx * bu;
    h.z = this.zs[bi] + dz * bu;
    h.t = this.cum[bi] + l * bu;
    h.tx = dx / l;
    h.tz = dz / l;
    // Right of travel = (−tz, tx).
    h.side = (x - h.x) * -h.tz + (z - h.z) * h.tx >= 0 ? 1 : -1;
    return h;
  }

  /** Point and tangent at arc length `t` (clamped / wrapped). */
  at(t: number, out = { x: 0, z: 0, tx: 1, tz: 0 }) {
    const L = this.length;
    let s = this.closed ? ((t % L) + L) % L : Math.max(0, Math.min(L, t));
    const segs = this.closed ? this.xs.length : this.xs.length - 1;
    let lo = 0;
    let hi = segs - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    const i = lo;
    const j = (i + 1) % this.xs.length;
    const l = this.cum[i + 1] - this.cum[i] || 1;
    s = (s - this.cum[i]) / l;
    const dx = this.xs[j] - this.xs[i];
    const dz = this.zs[j] - this.zs[i];
    out.x = this.xs[i] + dx * s;
    out.z = this.zs[i] + dz * s;
    out.tx = dx / l;
    out.tz = dz / l;
    return out;
  }

  /** Even-odd point-in-polygon (closed polylines). */
  contains(x: number, z: number) {
    if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) return false;
    let inside = false;
    const n = this.xs.length;
    for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
      const zi = this.zs[i];
      const zj = this.zs[j];
      if (zi > z !== zj > z && x < ((this.xs[j] - this.xs[i]) * (z - zi)) / (zj - zi) + this.xs[i]) inside = !inside;
    }
    return inside;
  }
}

/** Centripetal Catmull-Rom through points (closed or open), `sub` samples per span. */
export function catmull(points: ReadonlyArray<readonly [number, number]>, closed: boolean, sub: number): [number, number][] {
  const n = points.length;
  const out: [number, number][] = [];
  const get = (i: number) => (closed ? points[((i % n) + n) % n] : points[Math.max(0, Math.min(n - 1, i))]);
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i += 1) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const tj = (t: number, a: readonly [number, number], b: readonly [number, number]) => t + Math.max(1e-3, Math.hypot(b[0] - a[0], b[1] - a[1])) ** 0.5;
    const t0 = 0;
    const t1 = tj(t0, p0, p1);
    const t2 = tj(t1, p1, p2);
    const t3 = tj(t2, p2, p3);
    for (let s = 0; s < sub; s += 1) {
      const t = t1 + ((t2 - t1) * s) / sub;
      const pt: [number, number] = [0, 0];
      for (let k = 0; k < 2; k += 1) {
        const a1 = t1 - t0 > 1e-9 ? ((t1 - t) / (t1 - t0)) * p0[k] + ((t - t0) / (t1 - t0)) * p1[k] : p1[k];
        const a2 = ((t2 - t) / (t2 - t1)) * p1[k] + ((t - t1) / (t2 - t1)) * p2[k];
        const a3 = t3 - t2 > 1e-9 ? ((t3 - t) / (t3 - t2)) * p2[k] + ((t - t2) / (t3 - t2)) * p3[k] : p2[k];
        const b1 = ((t2 - t) / (t2 - t0)) * a1 + ((t - t0) / (t2 - t0)) * a2;
        const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3;
        pt[k] = ((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2;
      }
      out.push(pt);
    }
  }
  if (!closed) out.push([points[n - 1][0], points[n - 1][1]]);
  return out;
}

/** Resample a polyline every `step` m (open: keeps both ends). */
export function resample(pts: ReadonlyArray<readonly [number, number]>, step: number, closed = false): [number, number][] {
  const src = closed ? [...pts, pts[0]] : pts;
  const cum = [0];
  for (let i = 1; i < src.length; i += 1) cum.push(cum[i - 1] + Math.hypot(src[i][0] - src[i - 1][0], src[i][1] - src[i - 1][1]));
  const L = cum[cum.length - 1];
  const n = Math.max(1, Math.round(L / step));
  const out: [number, number][] = [];
  let j = 0;
  for (let k = 0; k <= (closed ? n - 1 : n); k += 1) {
    const d = (k / n) * L;
    while (j < cum.length - 2 && cum[j + 1] < d) j += 1;
    const f = (d - cum[j]) / (cum[j + 1] - cum[j] || 1);
    out.push([src[j][0] + (src[j + 1][0] - src[j][0]) * f, src[j][1] + (src[j + 1][1] - src[j][1]) * f]);
  }
  return out;
}
