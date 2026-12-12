/**
 * Coplanar overlap detection (z-fighting): pairs of triangles that lie in the
 * same plane — normals within `angle`°, the planes within `gap` m of each
 * other over the whole region where they overlap — and overlap by more than
 * `minArea` m². Pure geometry (no three.js), so it runs in jest, in node
 * probes and in the browser audit (dev/coplanarAudit.ts).
 *
 * Broad phase: a spatial hash keyed by the triangle's quantised plane
 * orientation (canonical sign, so back-to-back pairs share a bucket) and the
 * grid cells its box covers — 2 m cells for small triangles, 32 m cells for
 * big ones (road ribbons, decks), so neither floods the other's grid. A
 * triangle looks up the 8 orientation buckets around its own (the one it is
 * in and the near-side neighbour on each axis, enough for tolerances under
 * half a bucket) in every cell it covers, against the triangles added before
 * it. Narrow phase: the second triangle is clipped against the first in the
 * first's plane (Sutherland–Hodgman), and the planes' separation measured at
 * the overlap polygon's corners.
 *
 * Every triangle carries a surface tag (which mesh it came from), a look
 * (material + colour: two coincident faces with the same look draw the same
 * pixels, so their fight can't be seen), a depth layer (material
 * polygonOffset: overlays on a different layer are resolved by the GPU) and
 * its sidedness (back-to-back faces only fight when one is double-sided).
 */

export type Side = 0 | 1 | 2; // front, back, double

export class TriSet {
  n = 0;
  pos = new Float64Array(9 * 1024);
  tag = new Int32Array(1024);
  look = new Int32Array(1024);
  layer = new Int32Array(1024);
  side = new Uint8Array(1024);
  private grow() {
    const cap = this.tag.length * 2;
    const p = new Float64Array(cap * 9);
    p.set(this.pos);
    this.pos = p;
    for (const k of ["tag", "look", "layer"] as const) {
      const a = new Int32Array(cap);
      a.set(this[k]);
      this[k] = a;
    }
    const s = new Uint8Array(cap);
    s.set(this.side);
    this.side = s;
  }
  add(p: ArrayLike<number>, o: number, tag: number, look: number, layer = 0, side: Side = 0) {
    if (this.n === this.tag.length) this.grow();
    const i = this.n++;
    for (let k = 0; k < 9; k += 1) this.pos[i * 9 + k] = p[o + k];
    this.tag[i] = tag;
    this.look[i] = look;
    this.layer[i] = layer;
    this.side[i] = side;
    return i;
  }
}

export type CoplanarOpts = {
  /** Normals within this angle (degrees) are parallel. */
  angle?: number;
  /** Planes closer than this (m) over the overlap are coincident. */
  gap?: number;
  /** Overlaps smaller than this (m²) are ignored. */
  minArea?: number;
  /** Only pairs between different tags (cross-mesh) when true. */
  crossOnly?: boolean;
  /** Pairs to skip (e.g. two road ribbons: overlapping on purpose). */
  skip?: (a: number, b: number) => boolean;
};

export type CoplanarPair = {
  a: number;
  b: number;
  /** Overlap area (m²). */
  area: number;
  /** Largest separation of the two planes over the overlap (m). */
  gap: number;
  /** Same-facing (true) or back-to-back. */
  same: boolean;
  /** The two triangles are the same triangle (corners within 0.1 mm). */
  exact: boolean;
};

const SMALL = 2;
const BIG = 32;
/** Triangles whose box spans more than this (m) go in the coarse grid. */
const BIG_SPAN = 12;

/** Broad-phase counters of the last run (tuning). */
export const coplanarStats = { lookups: 0, candidates: 0, narrow: 0 };

/** Orientation buckets per axis (canonical normal / QN, offset to be non-negative). */
const NB = 49;
const NO = 24;

/** All coplanar overlapping pairs in `set` (a < b). */
export function coplanarPairs(set: TriSet, opts: CoplanarOpts = {}): CoplanarPair[] {
  const cosA = Math.cos(((opts.angle ?? 2) * Math.PI) / 180);
  const gapTol = opts.gap ?? 0.03;
  const minArea = opts.minArea ?? 0.0025;
  const QN = Math.max(0.05, 2.2 * Math.sqrt(2 - 2 * cosA));
  const n = set.n;
  const P = set.pos;
  const nrm = new Float64Array(n * 3);
  const area = new Float64Array(n);
  const box = new Float64Array(n * 6);
  for (let i = 0; i < n; i += 1) {
    const o = i * 9;
    const ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2];
    const vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    area[i] = l / 2;
    if (l > 0) {
      nrm[i * 3] = nx / l;
      nrm[i * 3 + 1] = ny / l;
      nrm[i * 3 + 2] = nz / l;
    }
    for (let c = 0; c < 3; c += 1) {
      box[i * 6 + c] = Math.min(P[o + c], P[o + 3 + c], P[o + 6 + c]);
      box[i * 6 + 3 + c] = Math.max(P[o + c], P[o + 3 + c], P[o + 6 + c]);
    }
  }

  // Exact numeric keys: orientation bucket + cell index relative to the set's box (a coarser fine grid if that won't fit 2^53).
  let gx0 = Infinity, gy0 = Infinity, gz0 = Infinity, gx1 = -Infinity, gy1 = -Infinity, gz1 = -Infinity;
  for (let i = 0; i < n; i += 1) {
    gx0 = Math.min(gx0, box[i * 6]);
    gy0 = Math.min(gy0, box[i * 6 + 1]);
    gz0 = Math.min(gz0, box[i * 6 + 2]);
    gx1 = Math.max(gx1, box[i * 6 + 3]);
    gy1 = Math.max(gy1, box[i * 6 + 4]);
    gz1 = Math.max(gz1, box[i * 6 + 5]);
  }
  gx0 -= 1;
  gy0 -= 1;
  gz0 -= 1;
  let small = SMALL;
  const cellsOf = (c: number) => (Math.floor((gx1 - gx0 + 2) / c) + 2) * (Math.floor((gy1 - gy0 + 2) / c) + 2) * (Math.floor((gz1 - gz0 + 2) / c) + 2);
  while (cellsOf(small) * 2 * NB * NB * NB > 2 ** 52) small *= 2;
  const coarse = Math.max(BIG, small * 4);
  const dims = [small, coarse].map((c) => [Math.floor((gx1 - gx0 + 2) / c) + 2, Math.floor((gy1 - gy0 + 2) / c) + 2]);
  const cellKey = (level: number, kx: number, ky: number, kz: number, x: number, y: number, z: number) =>
    ((level * NB + kx + NO) * NB + ky + NO) * NB + kz + NO + 2 * NB * NB * NB * (x + dims[level][0] * (y + dims[level][1] * z));

  const grid = new Map<number, number[]>();
  const seen = new Int32Array(n).fill(-1);
  const out: CoplanarPair[] = [];
  const poly = new Float64Array(2 * 16);
  const tmp = new Float64Array(2 * 16);
  const qs = [0, 0, 0];
  const near = [0, 0, 0];

  // Big triangles first: a small one finds them in the coarse grid (a big one never looks in the fine one).
  const spanOf = (i: number) => Math.max(box[i * 6 + 3] - box[i * 6], box[i * 6 + 4] - box[i * 6 + 1], box[i * 6 + 5] - box[i * 6 + 2]);
  const order: number[] = [];
  for (let i = 0; i < n; i += 1) if (spanOf(i) > BIG_SPAN) order.push(i);
  for (let i = 0; i < n; i += 1) if (!(spanOf(i) > BIG_SPAN)) order.push(i);
  for (const i of order) {
    if (area[i] < 1e-7) continue;
    let nx = nrm[i * 3], ny = nrm[i * 3 + 1], nz = nrm[i * 3 + 2];
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const s = (ax >= ay && ax >= az ? nx : ay >= az ? ny : nz) < 0 ? -1 : 1;
    nx *= s;
    ny *= s;
    nz *= s;
    const cs = [nx, ny, nz];
    for (let c = 0; c < 3; c += 1) {
      const f = cs[c] / QN;
      qs[c] = Math.floor(f);
      near[c] = f - qs[c] < 0.5 ? -1 : 1;
    }
    const big = spanOf(i) > BIG_SPAN;
    const pad = gapTol;
    // Query: small triangles look in both grids, big ones in the coarse grid only.
    for (const level of big ? [1] : [0, 1]) {
      const cell = level ? coarse : small;
      const x0 = Math.floor((box[i * 6] - pad - gx0) / cell), x1 = Math.floor((box[i * 6 + 3] + pad - gx0) / cell);
      const y0 = Math.floor((box[i * 6 + 1] - pad - gy0) / cell), y1 = Math.floor((box[i * 6 + 4] + pad - gy0) / cell);
      const z0 = Math.floor((box[i * 6 + 2] - pad - gz0) / cell), z1 = Math.floor((box[i * 6 + 5] + pad - gz0) / cell);
      for (let m = 0; m < 8; m += 1) {
        const kx = qs[0] + (m & 1 ? near[0] : 0);
        const ky = qs[1] + (m & 2 ? near[1] : 0);
        const kz = qs[2] + (m & 4 ? near[2] : 0);
        for (let x = x0; x <= x1; x += 1)
          for (let y = y0; y <= y1; y += 1)
            for (let z = z0; z <= z1; z += 1) {
              const key = cellKey(level, kx, ky, kz, x, y, z);
              const list = grid.get(key);
              coplanarStats.lookups += 1;
              if (!list) continue;
              coplanarStats.candidates += list.length;
              for (const j of list) {
                if (seen[j] === i) continue;
                seen[j] = i;
                if (opts.crossOnly && set.tag[j] === set.tag[i]) continue;
                if (opts.skip?.(j, i)) continue;
                const pr = j < i ? test(j, i) : test(i, j);
                if (pr) out.push(pr);
              }
            }
      }
    }
    // Insert into its own bucket.
    {
      const level = big ? 1 : 0;
      const cell = level ? coarse : small;
      const x0 = Math.floor((box[i * 6] - gx0) / cell), x1 = Math.floor((box[i * 6 + 3] - gx0) / cell);
      const y0 = Math.floor((box[i * 6 + 1] - gy0) / cell), y1 = Math.floor((box[i * 6 + 4] - gy0) / cell);
      const z0 = Math.floor((box[i * 6 + 2] - gz0) / cell), z1 = Math.floor((box[i * 6 + 5] - gz0) / cell);
      for (let x = x0; x <= x1; x += 1)
        for (let y = y0; y <= y1; y += 1)
          for (let z = z0; z <= z1; z += 1) {
            const key = cellKey(level, qs[0], qs[1], qs[2], x, y, z);
            const list = grid.get(key);
            if (list) list.push(i);
            else grid.set(key, [i]);
          }
    }
  }
  return out;

  /** Narrow phase for a (earlier) and b. */
  function test(a: number, b: number): CoplanarPair | null {
    const dot = nrm[a * 3] * nrm[b * 3] + nrm[a * 3 + 1] * nrm[b * 3 + 1] + nrm[a * 3 + 2] * nrm[b * 3 + 2];
    const same = dot > cosA;
    if (!same && dot > -cosA) return null;
    for (let c = 0; c < 3; c += 1) if (box[a * 6 + c] - gapTol > box[b * 6 + 3 + c] || box[b * 6 + c] - gapTol > box[a * 6 + 3 + c]) return null;
    // Basis of a's plane: origin at a's first corner, u along its first edge, v = n × u.
    const oa = a * 9;
    const Nx = nrm[a * 3], Ny = nrm[a * 3 + 1], Nz = nrm[a * 3 + 2];
    let ux = P[oa + 3] - P[oa], uy = P[oa + 4] - P[oa + 1], uz = P[oa + 5] - P[oa + 2];
    const ul = Math.hypot(ux, uy, uz);
    ux /= ul;
    uy /= ul;
    uz /= ul;
    const vx = Ny * uz - Nz * uy, vy = Nz * ux - Nx * uz, vz = Nx * uy - Ny * ux;
    const X = (o: number) => (P[o] - P[oa]) * ux + (P[o + 1] - P[oa + 1]) * uy + (P[o + 2] - P[oa + 2]) * uz;
    const Y = (o: number) => (P[o] - P[oa]) * vx + (P[o + 1] - P[oa + 1]) * vy + (P[o + 2] - P[oa + 2]) * vz;
    const H = (o: number) => (P[o] - P[oa]) * Nx + (P[o + 1] - P[oa + 1]) * Ny + (P[o + 2] - P[oa + 2]) * Nz;
    const ob = b * 9;
    coplanarStats.narrow += 1;
    // Quick reject: b's corners all far off a's plane on one side.
    const h0 = H(ob), h1 = H(ob + 3), h2 = H(ob + 6);
    if (Math.min(h0, h1, h2) > gapTol || Math.max(h0, h1, h2) < -gapTol) return null;
    // Exact duplicate / back-to-back twin: the same three corners.
    let exact = false;
    {
      let match = 0;
      for (let p = 0; p < 3; p += 1)
        for (let q = 0; q < 3; q += 1)
          if (Math.abs(P[oa + p * 3] - P[ob + q * 3]) < 1e-4 && Math.abs(P[oa + p * 3 + 1] - P[ob + q * 3 + 1]) < 1e-4 && Math.abs(P[oa + p * 3 + 2] - P[ob + q * 3 + 2]) < 1e-4) {
            match += 1;
            break;
          }
      exact = match === 3;
    }
    if (exact) return { a, b, area: Math.min(area[a], area[b]), gap: Math.max(Math.abs(h0), Math.abs(h1), Math.abs(h2)), same, exact };
    // Clip b (in a's plane) by a's edges (a is counter-clockwise in its own basis).
    const cx = [0, X(oa + 3), X(oa + 6)];
    const cy = [0, Y(oa + 3), Y(oa + 6)];
    let k = 3;
    poly[0] = X(ob);
    poly[1] = Y(ob);
    poly[2] = X(ob + 3);
    poly[3] = Y(ob + 3);
    poly[4] = X(ob + 6);
    poly[5] = Y(ob + 6);
    let src = poly;
    let dst = tmp;
    for (let e = 0; e < 3 && k > 0; e += 1) {
      const ex = cx[(e + 1) % 3] - cx[e], ey = cy[(e + 1) % 3] - cy[e];
      const side = (x: number, y: number) => ex * (y - cy[e]) - ey * (x - cx[e]);
      let m = 0;
      for (let p = 0; p < k; p += 1) {
        const px = src[p * 2], py = src[p * 2 + 1];
        const q = (p + 1) % k;
        const qx = src[q * 2], qy = src[q * 2 + 1];
        const sp = side(px, py), sq = side(qx, qy);
        if (sp >= 0) {
          dst[m * 2] = px;
          dst[m * 2 + 1] = py;
          m += 1;
        }
        if ((sp >= 0) !== (sq >= 0)) {
          const t = sp / (sp - sq);
          dst[m * 2] = px + (qx - px) * t;
          dst[m * 2 + 1] = py + (qy - py) * t;
          m += 1;
        }
      }
      k = m;
      const t = src;
      src = dst;
      dst = t;
    }
    if (k < 3) return null;
    let ar = 0;
    for (let p = 0; p < k; p += 1) {
      const q = (p + 1) % k;
      ar += src[p * 2] * src[q * 2 + 1] - src[q * 2] * src[p * 2 + 1];
    }
    ar = Math.abs(ar) / 2;
    if (ar < minArea) return null;
    // Separation of b's plane from a's, along a's normal, at each corner of the overlap.
    const Mx = nrm[b * 3], My = nrm[b * 3 + 1], Mz = nrm[b * 3 + 2];
    const db = (P[ob] - P[oa]) * Mx + (P[ob + 1] - P[oa + 1]) * My + (P[ob + 2] - P[oa + 2]) * Mz;
    let gap = 0;
    for (let p = 0; p < k; p += 1) {
      const x = src[p * 2], y = src[p * 2 + 1];
      const along = x * (ux * Mx + uy * My + uz * Mz) + y * (vx * Mx + vy * My + vz * Mz);
      const t = (db - along) / dot;
      gap = Math.max(gap, Math.abs(t));
      if (gap > gapTol) return null;
    }
    return { a, b, area: ar, gap, same, exact: false };
  }
}

/** Is a pair a visible fight? Same look or different depth layers can't be seen; back-to-back only when one face is double-sided. */
export function visibleFight(set: TriSet, p: CoplanarPair) {
  if (set.layer[p.a] !== set.layer[p.b]) return false;
  if (set.look[p.a] === set.look[p.b]) return false;
  if (!p.same && set.side[p.a] !== 2 && set.side[p.b] !== 2) return false;
  return true;
}

/** Connected groups of pairs (pairs sharing a triangle are one group). */
export function clusterPairs(pairs: CoplanarPair[]): CoplanarPair[][] {
  const parent = new Map<number, number>();
  const find = (i: number): number => {
    let r = i;
    while (parent.get(r)! !== r) r = parent.get(r)!;
    while (parent.get(i)! !== r) {
      const nx = parent.get(i)!;
      parent.set(i, r);
      i = nx;
    }
    return r;
  };
  for (const p of pairs) {
    if (!parent.has(p.a)) parent.set(p.a, p.a);
    if (!parent.has(p.b)) parent.set(p.b, p.b);
    const ra = find(p.a);
    const rb = find(p.b);
    if (ra !== rb) parent.set(ra, rb);
  }
  const groups = new Map<number, CoplanarPair[]>();
  for (const p of pairs) {
    const r = find(p.a);
    const g = groups.get(r);
    if (g) g.push(p);
    else groups.set(r, [p]);
  }
  return [...groups.values()];
}
