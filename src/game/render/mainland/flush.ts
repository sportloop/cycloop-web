import type * as THREE from "three";
import type { KitSteps } from "./steps";

/**
 * Flush faces in a merged mesh: two parts of one merge (a cornice on a wall,
 * a band round a pier, two parapet runs overlapping at a joint) with faces in
 * the same plane, facing the same way, overlapping, in different colours,
 * z-fight — the depth test can't decide which is in front, so the overlap
 * flickers between them as the camera moves.
 *
 * Rule: the smaller part wins (a frame on a wall, a band round a pier,
 * the cap on a parapet run; equal sizes: the later). Its flush face is lifted
 * `FLUSH_STEP` m out along its normal (every corner of the part lying in that
 * plane moves; the faces round it stretch but stay in their own planes, so
 * the part stays closed and nothing else about it changes) — far below what
 * can be seen, well above the depth buffer's resolution. Lifting the smaller
 * piece rather than a long composite run keeps the run's joints to other
 * pieces where they were. Where the other part's face was lifted itself,
 * this one goes a step further (levels cycle 1, 2: a chain of runs, each
 * overlapping the next, alternates rather than climbing). Same-colour overlaps (two pieces of one
 * wall) draw the same pixels and are left alone, as are
 * back-to-back faces (one of them is always culled).
 *
 * Detection: parts whose boxes touch are paired first (a sweep); only the
 * triangles over `MIN_AREA` that reach another part's box go on. Each goes in
 * a spatial hash keyed by its normal's bucket, the grid cells its box covers
 * and its plane's offset from the cell's centre (cell-relative: world-scale
 * float32 corners make small faces' world plane offsets too noisy to hash
 * on). Part by part in merge order, its triangles look up the earlier parts'
 * in their own and any adjacent normal bucket / offset bin they sit near,
 * then go in; a candidate of another look is tested exactly: their overlap
 * clipped in the bigger one's plane, and the other's plane within `SAME_D`
 * at its corners (so two runs of wall meeting at a slight angle count where
 * they overlap). Everything runs in bounded slices (`STEP_TRIS`).
 */

/** How far (m) a later flush part's faces stand proud of the earlier one's. */
export const FLUSH_STEP = 0.012;
/** Triangles smaller than this (m²) are ignored (bevels, round bits: never a visible flush overlap). */
const MIN_AREA = 0.002;
/** Overlaps smaller than this (m²) are ignored. */
const MIN_OVERLAP = 0.0005;
/** Planes this close (m) and normals this parallel are the same plane. */
const SAME_D = 0.005;
const SAME_N = 0.9995;
/** A lift carries the part's corners up to this far (m) proud of the plane too (faces an earlier merge stepped out: at most two steps). */
const RIDE = 2 * FLUSH_STEP + SAME_D;
/** Parts bigger than this (vertices) are never lifted (a long composite run: moving its faces would open its joints to other pieces; the dev audit reports what's left). */
const MAX_LIFT = 6000;
/** Triangles scanned per step. */
const STEP_TRIS = 4000;

/** Normal buckets per unit (bucket ≈ 1/QN wide per component) and the share of a bucket counted as near its edge. */
const QN = 16;
const NEAR = 0.2;
const NSPAN = 2 * QN + 2;
/** Grid cell (m). */
const CELL = 4;
/** Plane offsets from a cell's centre further apart than this (m) can't be flush (normal noise on small faces and walls meeting at a slight angle included). */
const D_TOL = 0.1;
/** A candidate's corners further than this (m) off the other's plane can't overlap it flush anywhere (a wall run at up to ~1.5° to the next). */
const LOOSE_D = 0.15;
/** Plane-offset bins in the key (m): a lookup walks only its own plane's (and, near a bin edge, the next bin's) entries. */
const DBIN = 0.25;

/** Running totals (dev audits): parts seen / lifted, triangles, time spent (ms, excluding yields). */
export type FlushStats = {
  parts: number;
  grown: number;
  triangles: number;
  ms: number;
  step: number;
  phase: number[];
};
/** `step`: the longest stretch between yields (ms); `phase`: ms in prepare, broad phase, scan, lift. */
export const flushStats: FlushStats = {
  parts: 0,
  grown: 0,
  triangles: 0,
  ms: 0,
  step: 0,
  phase: [0, 0, 0, 0],
};

/** Resolve flush faces between the parts of a merged non-indexed geometry (`ranges`: each part's first vertex and vertex count, in merge order). */
export function* resolveFlushSteps(
  geo: THREE.BufferGeometry,
  ranges: ArrayLike<number>,
): KitSteps<number> {
  const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
  const parts = ranges.length / 2;
  if (!pos || pos.itemSize !== 3 || parts < 2 || geo.index) return 0;
  let t0 = performance.now();
  let tp = t0;
  const st = flushStats;
  const mark = (k: number) => {
    const t = performance.now();
    st.phase[k] += t - tp;
    tp = t;
  };
  const scan = new FlushScan(geo, ranges);
  // Plain methods do the work (generators optimise poorly), a bounded slice per step.
  const pause = function* () {
    const t = performance.now();
    st.ms += t - t0;
    st.step = Math.max(st.step, t - t0);
    yield;
    t0 = tp = performance.now();
  };
  const big = scan.nt > STEP_TRIS;
  if (big) yield* pause();
  for (let t = 0; t < scan.nt; t += STEP_TRIS) {
    scan.prepare(t, Math.min(scan.nt, t + STEP_TRIS));
    mark(0);
    if (t + STEP_TRIS < scan.nt) yield* pause();
  }
  st.parts += parts;
  st.triangles += scan.nt;
  if (scan.plain()) {
    st.ms += performance.now() - t0;
    return 0;
  }
  scan.neighbours();
  mark(1);
  if (big) yield* pause();
  for (;;) {
    const more = scan.scan(STEP_TRIS);
    mark(2);
    if (!more) break;
    yield* pause();
  }
  const lifted = scan.lift();
  mark(3);
  while (scan.move(STEP_TRIS * 3)) {
    mark(3);
    yield* pause();
  }
  mark(3);
  if (lifted) pos.needsUpdate = true;
  st.grown += lifted;
  const t = performance.now();
  st.ms += t - t0;
  st.step = Math.max(st.step, t - t0);
  return lifted;
}

/** `resolveFlushSteps` in one go. */
export function resolveFlush(
  geo: THREE.BufferGeometry,
  ranges: ArrayLike<number>,
) {
  const s = resolveFlushSteps(geo, ranges);
  for (;;) {
    const r = s.next();
    if (r.done) return r.value;
  }
}

class FlushScan {
  readonly nt: number;
  private P: Float32Array;
  private ranges: ArrayLike<number>;
  private partOf: Int32Array;
  private nrm: Float64Array;
  private area: Float64Array;
  /** Look of each triangle (its first corner's colour and mortar): same look, same pixels. */
  private look: Float64Array;
  private bx0 = Infinity;
  private by0 = Infinity;
  private bz0 = Infinity;
  private mask = 0;
  private head: Int32Array;
  /** Hash entries, 4 numbers each (one cache line for a chain step): next entry, triangle, plane offset from the cell's corner (a cheap first test), look. */
  private ent: Float64Array;
  private ne = 0;
  private seen: Int32Array;
  /** Flush overlaps: earlier part, later part, each face's normal and a point on it, the overlap's centre (17 numbers each). */
  private all: number[] = [];
  private xs = new Float64Array(12);
  private pl = new Float64Array(15);

  private C: Float32Array | null;
  private cs: number;
  private M: Float32Array | null;
  /** Each part's box (min xyz, max xyz) and the parts whose boxes touch it. */
  private pbox: Float64Array;
  private near: number[][] = [];
  private looks = new Set<number>();

  constructor(geo: THREE.BufferGeometry, ranges: ArrayLike<number>) {
    const pos = geo.attributes.position as THREE.BufferAttribute;
    this.P = pos.array as Float32Array;
    this.ranges = ranges;
    const col = geo.attributes.color as THREE.BufferAttribute | undefined;
    this.C = col && col.itemSize >= 3 ? (col.array as Float32Array) : null;
    this.cs = col?.itemSize ?? 3;
    const mor = geo.attributes.aMortar as THREE.BufferAttribute | undefined;
    this.M = mor ? (mor.array as Float32Array) : null;
    const nt = (this.nt = Math.floor(pos.count / 3));
    const parts = ranges.length / 2;
    const partOf = (this.partOf = new Int32Array(nt));
    for (let p = 0; p < parts; p += 1)
      for (
        let v = ranges[p * 2];
        v + 2 < ranges[p * 2] + ranges[p * 2 + 1];
        v += 3
      )
        partOf[v / 3] = p;
    this.nrm = new Float64Array(nt * 3);
    this.area = new Float64Array(nt);
    this.look = new Float64Array(nt);
    this.pbox = new Float64Array(parts * 6);
    for (let p = 0; p < parts; p += 1) {
      this.pbox.fill(Infinity, p * 6, p * 6 + 3);
      this.pbox.fill(-Infinity, p * 6 + 3, p * 6 + 6);
    }
    this.mask = 0;
    this.head = new Int32Array(0);
    this.ent = new Float64Array(0);
    this.seen = new Int32Array(0);
  }

  /** Triangles t0..t1: unit normals (float64 from the stored corners), looks, part boxes; tiny triangles are skipped (nx = NaN). */
  prepare(t0: number, t1: number) {
    const { P, C, cs, M, nrm, area, look, pbox, partOf } = this;
    for (let t = t0; t < t1; t += 1) {
      const o = t * 9;
      const ux = P[o + 3] - P[o],
        uy = P[o + 4] - P[o + 1],
        uz = P[o + 5] - P[o + 2];
      const wx = P[o + 6] - P[o],
        wy = P[o + 7] - P[o + 1],
        wz = P[o + 8] - P[o + 2];
      const nx = uy * wz - uz * wy,
        ny = uz * wx - ux * wz,
        nz = ux * wy - uy * wx;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      area[t] = l / 2;
      if (!(l > 2 * MIN_AREA)) {
        nrm[t * 3] = NaN;
        continue;
      }
      nrm[t * 3] = nx / l;
      nrm[t * 3 + 1] = ny / l;
      nrm[t * 3 + 2] = nz / l;
      const v = t * 3;
      let k = 0;
      if (C)
        k =
          (Math.round(C[v * cs] * 255) << 16) |
          (Math.round(C[v * cs + 1] * 255) << 8) |
          Math.round(C[v * cs + 2] * 255);
      if (M) k += 16777216 * Math.round(M[v] * 8);
      look[t] = k;
      if (this.looks.size < 2) this.looks.add(k);
      const b = partOf[t] * 6;
      for (let c = 0; c < 3; c += 1) {
        const lo = Math.min(P[o + c], P[o + 3 + c], P[o + 6 + c]);
        const hi = Math.max(P[o + c], P[o + 3 + c], P[o + 6 + c]);
        if (lo < pbox[b + c]) pbox[b + c] = lo;
        if (hi > pbox[b + 3 + c]) pbox[b + 3 + c] = hi;
      }
    }
  }

  /** One look throughout: nothing can show a fight. */
  plain() {
    return this.looks.size < 2;
  }

  /** Part-level broad phase: which parts' boxes touch (sweep along x); then the hash for the triangles that can meet another part. */
  neighbours() {
    const { pbox } = this;
    const parts = pbox.length / 6;
    const ids: number[] = [];
    for (let p = 0; p < parts; p += 1)
      if (pbox[p * 6] <= pbox[p * 6 + 3]) ids.push(p);
    ids.sort((a, b) => pbox[a * 6] - pbox[b * 6]);
    for (let p = 0; p < parts; p += 1) this.near.push([]);
    const active: number[] = [];
    for (const p of ids) {
      for (let k = active.length - 1; k >= 0; k -= 1)
        if (pbox[active[k] * 6 + 3] + SAME_D < pbox[p * 6]) active.splice(k, 1);
      for (const q of active) {
        if (
          pbox[q * 6 + 1] > pbox[p * 6 + 4] + SAME_D ||
          pbox[p * 6 + 1] > pbox[q * 6 + 4] + SAME_D
        )
          continue;
        if (
          pbox[q * 6 + 2] > pbox[p * 6 + 5] + SAME_D ||
          pbox[p * 6 + 2] > pbox[q * 6 + 5] + SAME_D
        )
          continue;
        this.near[p].push(q);
        this.near[q].push(p);
      }
      active.push(p);
    }
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity;
    for (const p of ids) {
      x0 = Math.min(x0, pbox[p * 6]);
      y0 = Math.min(y0, pbox[p * 6 + 1]);
      z0 = Math.min(z0, pbox[p * 6 + 2]);
    }
    this.bx0 = x0;
    this.by0 = y0;
    this.bz0 = z0;
    let size = 1024;
    while (size < this.nt * 4) size *= 2;
    this.mask = size - 1;
    this.head = new Int32Array(size).fill(-1);
    this.ent = new Float64Array(4096);
    this.seen = new Int32Array(this.nt).fill(-1);
  }

  /** Can triangle i meet another part (its box touches the box of a part whose box touches its part's)? */
  private reaches(i: number, near: number[]) {
    if (near.length > 24) return true;
    const { P, pbox } = this;
    const o = i * 9;
    for (const q of near) {
      const b = q * 6;
      let ok = true;
      for (let c = 0; c < 3 && ok; c += 1) {
        const lo = Math.min(P[o + c], P[o + 3 + c], P[o + 6 + c]);
        const hi = Math.max(P[o + c], P[o + 3 + c], P[o + 6 + c]);
        ok = lo <= pbox[b + 3 + c] + SAME_D && hi >= pbox[b + c] - SAME_D;
      }
      if (ok) return true;
    }
    return false;
  }

  private growEntries() {
    const e = new Float64Array(this.ent.length * 2);
    e.set(this.ent);
    this.ent = e;
  }

  /**
   * Part p (in merge order): its triangles that can reach another part meet
   * the earlier parts' triangles in their own normal bucket (and the
   * neighbouring bucket across any edge they sit near) in every grid cell
   * their box covers; then they go in (so a lookup never walks its own
   * part's entries). Returns the part's triangle count (work done).
   */
  /** Scan cursor: part, pass (0 lookups, 1 inserts), triangle. */
  private cp = 0;
  private cpass = 0;
  private ci = -1;

  /** Scan on from the cursor through about `budget` triangles; false once every part is done. */
  scan(budget: number) {
    const parts = this.ranges.length / 2;
    const { nrm } = this;
    while (this.cp < parts) {
      const p = this.cp;
      const near = this.near[p];
      const t0 = this.ranges[p * 2] / 3;
      const t1 = t0 + Math.floor(this.ranges[p * 2 + 1] / 3);
      // Lookups against the earlier parts, then (only if a later part can meet it) inserts.
      const go =
        this.cpass === 0 ? near.some((q) => q < p) : near.some((q) => q > p);
      if (this.ci < 0) this.ci = t0;
      if (go) {
        const end = Math.min(t1, this.ci + budget);
        for (let i = this.ci; i < end; i += 1) {
          if (nrm[i * 3] !== nrm[i * 3] || !this.reaches(i, near)) continue;
          if (this.cpass === 0) this.query(i);
          else this.insert(i);
        }
        budget -= end - this.ci;
        this.ci = end;
        if (end < t1) return true;
      } else budget -= 1;
      this.ci = -1;
      if (this.cpass === 0) this.cpass = 1;
      else {
        this.cpass = 0;
        this.cp += 1;
      }
      if (budget <= 0) return this.cp < parts;
    }
    return false;
  }

  private cells(i: number, out: Int32Array) {
    const { P, bx0, by0, bz0 } = this;
    const o = i * 9;
    out[0] = Math.floor((Math.min(P[o], P[o + 3], P[o + 6]) - bx0) / CELL);
    out[1] = Math.floor((Math.max(P[o], P[o + 3], P[o + 6]) - bx0) / CELL);
    out[2] = Math.floor((Math.min(P[o + 1], P[o + 4], P[o + 7]) - by0) / CELL);
    out[3] = Math.floor((Math.max(P[o + 1], P[o + 4], P[o + 7]) - by0) / CELL);
    out[4] = Math.floor((Math.min(P[o + 2], P[o + 5], P[o + 8]) - bz0) / CELL);
    out[5] = Math.floor((Math.max(P[o + 2], P[o + 5], P[o + 8]) - bz0) / CELL);
  }

  private box = new Int32Array(6);

  private query(i: number) {
    const { P, nrm, partOf, look, head, seen, mask, bx0, by0, bz0, box } = this;
    const nx = nrm[i * 3];
    if (nx !== nx) return;
    const ny = nrm[i * 3 + 1];
    const nz = nrm[i * 3 + 2];
    const li = look[i];
    const o = i * 9;
    this.cells(i, box);
    const fx = nx * QN + QN + 0.5;
    const fy = ny * QN + QN + 0.5;
    const fz = nz * QN + QN + 0.5;
    const kx = Math.floor(fx);
    const ky = Math.floor(fy);
    const kz = Math.floor(fz);
    const ex = fx - kx < NEAR ? -1 : fx - kx > 1 - NEAR ? 1 : 0;
    const ey = fy - ky < NEAR ? -1 : fy - ky > 1 - NEAR ? 1 : 0;
    const ez = fz - kz < NEAR ? -1 : fz - kz > 1 - NEAR ? 1 : 0;
    for (let m = 0; m < 8; m += 1) {
      if ((m & 1 && !ex) || (m & 2 && !ey) || (m & 4 && !ez)) continue;
      const bk =
        ((kx + (m & 1 ? ex : 0)) * NSPAN + ky + (m & 2 ? ey : 0)) * NSPAN +
        kz +
        (m & 4 ? ez : 0);
      for (let x = box[0]; x <= box[1]; x += 1)
        for (let y = box[2]; y <= box[3]; y += 1)
          for (let z = box[4]; z <= box[5]; z += 1) {
            const dc =
              nx * (P[o] - bx0 - (x + 0.5) * CELL) +
              ny * (P[o + 1] - by0 - (y + 0.5) * CELL) +
              nz * (P[o + 2] - bz0 - (z + 0.5) * CELL);
            const fd = dc / DBIN + 64;
            const db = Math.floor(fd);
            const ed =
              fd - db < D_TOL / DBIN ? -1 : fd - db > 1 - D_TOL / DBIN ? 1 : 0;
            for (let w = 0; w < 2; w += 1) {
              if (w && !ed) break;
              for (
                let e =
                  head[cellHash(bk * 128 + db + (w ? ed : 0), x, y, z) & mask];
                e >= 0;
                e = this.ent[e * 4]
              ) {
                const en = this.ent;
                if (
                  en[e * 4 + 3] === li ||
                  Math.abs(en[e * 4 + 2] - dc) > D_TOL
                )
                  continue;
                const j = en[e * 4 + 1];
                if (seen[j] === i) continue;
                seen[j] = i;
                if (
                  nrm[j * 3] * nx + nrm[j * 3 + 1] * ny + nrm[j * 3 + 2] * nz <
                  SAME_N
                )
                  continue;
                if (!flushPair(P, nrm, this.area, j, i, this.xs, this.pl))
                  continue;
                const pl = this.pl;
                this.all.push(
                  partOf[j],
                  partOf[i],
                  pl[0],
                  pl[1],
                  pl[2],
                  pl[3],
                  pl[4],
                  pl[5],
                  pl[6],
                  pl[7],
                  pl[8],
                  pl[9],
                  pl[10],
                  pl[11],
                  pl[12],
                  pl[13],
                  pl[14],
                );
              }
            }
          }
    }
  }

  private insert(i: number) {
    const { P, nrm, head, mask, bx0, by0, bz0, box } = this;
    const nx = nrm[i * 3];
    if (nx !== nx) return;
    const ny = nrm[i * 3 + 1];
    const nz = nrm[i * 3 + 2];
    const o = i * 9;
    this.cells(i, box);
    const own =
      (Math.floor(nx * QN + QN + 0.5) * NSPAN +
        Math.floor(ny * QN + QN + 0.5)) *
        NSPAN +
      Math.floor(nz * QN + QN + 0.5);
    for (let x = box[0]; x <= box[1]; x += 1)
      for (let y = box[2]; y <= box[3]; y += 1)
        for (let z = box[4]; z <= box[5]; z += 1) {
          if (this.ne * 4 === this.ent.length) this.growEntries();
          const dc =
            nx * (P[o] - bx0 - (x + 0.5) * CELL) +
            ny * (P[o + 1] - by0 - (y + 0.5) * CELL) +
            nz * (P[o + 2] - bz0 - (z + 0.5) * CELL);
          const h =
            cellHash(own * 128 + Math.floor(dc / DBIN + 64), x, y, z) & mask;
          const ne = this.ne;
          const en = this.ent;
          en[ne * 4] = head[h];
          en[ne * 4 + 1] = i;
          en[ne * 4 + 2] = dc;
          en[ne * 4 + 3] = this.look[i];
          head[h] = ne;
          this.ne = ne + 1;
        }
  }

  /**
   * Levels per plane, in merge order (the later part's face stands a step
   * over the highest earlier face it overlaps there), queued for `move`.
   * Returns the number of parts lifted.
   */
  lift() {
    const { all, ranges } = this;
    const R = 17;
    const size = (p: number) => ranges[p * 2 + 1];
    /** Of a pair, the part that steps out: the smaller (a frame on a wall, a band round a pier), else the later. */
    const lifter = (k: number) => {
      const a = all[k * R];
      const b = all[k * R + 1];
      return size(b) <= size(a) ? b : a;
    };
    // Lifters in rank order (bigger first, then merge order): a pair's other part has its levels settled when the pair comes up.
    const order = Array.from({ length: all.length / R }, (_, k) => k).sort(
      (x, y) => {
        const lx = lifter(x);
        const ly = lifter(y);
        return size(ly) - size(lx) || lx - ly;
      },
    );
    /** Per part: its lifted planes (normal, point, level). */
    const lifts = new Map<number, number[]>();
    /** The part's lifted plane through pair k's overlap (a run of wall meeting the next at a slight angle: their planes part away from it). */
    const levelOn = (part: number, k: number) => {
      const l = lifts.get(part);
      if (!l) return -1;
      const o = k * R;
      for (let i = 0; i < l.length; i += 7) {
        if (
          l[i] * all[o + 8] + l[i + 1] * all[o + 9] + l[i + 2] * all[o + 10] <
          SAME_N
        )
          continue;
        const h =
          (all[o + 14] - l[i + 3]) * l[i] +
          (all[o + 15] - l[i + 4]) * l[i + 1] +
          (all[o + 16] - l[i + 5]) * l[i + 2];
        if (Math.abs(h) < SAME_D) return i;
      }
      return -1;
    };
    for (const k of order) {
      const L = lifter(k);
      // A long composite run (many pieces abutting others in one part) isn't moved: its joints would open.
      if (size(L) > MAX_LIFT) continue;
      const O = L === all[k * R + 1] ? all[k * R] : all[k * R + 1];
      const io = levelOn(O, k);
      // One step past the other's level, cycling 1, 2, 1, …: a chain of pieces each overlapping the next (parapet runs, span by span) alternates instead of climbing a step per piece.
      const want = ((io < 0 ? 0 : lifts.get(O)![io + 6]) % 2) + 1;
      const il = levelOn(L, k);
      if (il >= 0) {
        const l = lifts.get(L)!;
        l[il + 6] = Math.max(l[il + 6], want);
      } else {
        let l = lifts.get(L);
        if (!l) lifts.set(L, (l = []));
        // The lifter's own face plane.
        const f = k * R + (L === all[k * R + 1] ? 8 : 2);
        l.push(
          all[f],
          all[f + 1],
          all[f + 2],
          all[f + 3],
          all[f + 4],
          all[f + 5],
          want,
        );
      }
    }
    for (const [p, l] of lifts)
      for (let i = 0; i < l.length; i += 7)
        this.todo.push(p, ...l.slice(i, i + 7));
    return lifts.size;
  }

  /** Lifted planes left to apply: part, normal, point, level (8 numbers each). */
  private todo: number[] = [];
  private cv = 0;

  /**
   * Apply the lifts through about `budget` vertices: every corner of the part
   * in a lifted plane moves out along its normal (the faces round it stretch,
   * still in their own planes), and with it whatever of the part stands up to
   * two steps proud of that plane (faces an earlier merge already stepped out:
   * a ring lifted off a tower's top when the tower was merged keeps its step
   * when the whole tower is lifted in the kit's merge). False once all are done.
   */
  move(budget: number) {
    const { todo, P, ranges } = this;
    while (todo.length) {
      const k = todo.length - 8;
      const p = todo[k];
      const nx = todo[k + 1],
        ny = todo[k + 2],
        nz = todo[k + 3];
      const e = todo[k + 7] * FLUSH_STEP;
      const v1 = ranges[p * 2] + ranges[p * 2 + 1];
      const v0 = Math.max(ranges[p * 2], this.cv);
      const end = Math.min(v1, v0 + budget);
      for (let v = v0; v < end; v += 1) {
        const h =
          (P[v * 3] - todo[k + 4]) * nx +
          (P[v * 3 + 1] - todo[k + 5]) * ny +
          (P[v * 3 + 2] - todo[k + 6]) * nz;
        if (h < -SAME_D || h > RIDE) continue;
        P[v * 3] += nx * e;
        P[v * 3 + 1] += ny * e;
        P[v * 3 + 2] += nz * e;
      }
      budget -= end - v0;
      if (end < v1) {
        this.cv = end;
        return true;
      }
      this.cv = 0;
      todo.length = k;
      if (budget <= 0) return todo.length > 0;
    }
    return false;
  }
}

/** Hash of a (normal bucket, grid cell) key (int32). */
function cellHash(bucket: number, x: number, y: number, z: number) {
  let h =
    Math.imul(bucket, 0x9e3779b1) ^
    Math.imul(x, 0x85ebca6b) ^
    Math.imul(y, 0xc2b2ae35) ^
    Math.imul(z, 0x27d4eb2f);
  // murmur3 fmix32: every input bit reaches the low bits the table uses.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return h ^ (h >>> 16);
}

/**
 * Triangles a and b (parallel, same way) flush and overlapping: b's corners
 * within SAME_D of a's plane (or a's of b's: the bigger triangle's plane is
 * the accurate one) and their overlap in that plane over MIN_OVERLAP m².
 */
function flushPair(
  P: Float32Array,
  nrm: Float64Array,
  area: Float64Array,
  a: number,
  b: number,
  xs: Float64Array,
  pl: Float64Array,
) {
  const [r, q] = area[a] >= area[b] ? [a, b] : [b, a];
  const or = r * 9;
  const oq = q * 9;
  const Nx = nrm[r * 3],
    Ny = nrm[r * 3 + 1],
    Nz = nrm[r * 3 + 2];
  // Box overlap first (cheap).
  for (let c = 0; c < 3; c += 1) {
    const ra = Math.min(P[or + c], P[or + 3 + c], P[or + 6 + c]),
      rb = Math.max(P[or + c], P[or + 3 + c], P[or + 6 + c]);
    const qa = Math.min(P[oq + c], P[oq + 3 + c], P[oq + 6 + c]),
      qb = Math.max(P[oq + c], P[oq + 3 + c], P[oq + 6 + c]);
    if (qa > rb + SAME_D || ra > qb + SAME_D) return false;
  }
  // Loose first (two runs of wall meeting at a slight angle fight only where they overlap: tested there below).
  for (let c = 0; c < 9; c += 3) {
    const h =
      (P[oq + c] - P[or]) * Nx +
      (P[oq + c + 1] - P[or + 1]) * Ny +
      (P[oq + c + 2] - P[or + 2]) * Nz;
    if (Math.abs(h) > LOOSE_D) return false;
  }
  // In-plane axes (u along r's first edge), corners relative to r's first corner.
  let ux = P[or + 3] - P[or],
    uy = P[or + 4] - P[or + 1],
    uz = P[or + 5] - P[or + 2];
  const ul = Math.hypot(ux, uy, uz);
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = Ny * uz - Nz * uy,
    vy = Nz * ux - Nx * uz,
    vz = Nx * uy - Ny * ux;
  for (let k = 0; k < 2; k += 1) {
    const o = k ? oq : or;
    for (let c = 0; c < 3; c += 1) {
      const dx = P[o + c * 3] - P[or],
        dy = P[o + c * 3 + 1] - P[or + 1],
        dz = P[o + c * 3 + 2] - P[or + 2];
      xs[k * 6 + c * 2] = dx * ux + dy * uy + dz * uz;
      xs[k * 6 + c * 2 + 1] = dx * vx + dy * vy + dz * vz;
    }
  }
  if (overlap(xs, 0, 1) < MIN_OVERLAP) return false;
  // The overlap's corners (in r's plane) within SAME_D of q's plane.
  const qx = nrm[q * 3],
    qy = nrm[q * 3 + 1],
    qz = nrm[q * 3 + 2];
  let cu = 0,
    cv = 0;
  for (let c = 0; c < overlapK; c += 1) {
    const u = overlapXY[c * 2],
      v = overlapXY[c * 2 + 1];
    cu += u / overlapK;
    cv += v / overlapK;
    const h =
      (P[or] + ux * u + vx * v - P[oq]) * qx +
      (P[or + 1] + uy * u + vy * v - P[oq + 1]) * qy +
      (P[or + 2] + uz * u + vz * v - P[oq + 2]) * qz;
    if (Math.abs(h) > SAME_D) return false;
  }
  // Each triangle's own plane (every corner of its face lies in it) and the overlap's centre.
  for (let k = 0; k < 2; k += 1) {
    const t = k ? b : a;
    pl[k * 6] = nrm[t * 3];
    pl[k * 6 + 1] = nrm[t * 3 + 1];
    pl[k * 6 + 2] = nrm[t * 3 + 2];
    pl[k * 6 + 3] = P[t * 9];
    pl[k * 6 + 4] = P[t * 9 + 1];
    pl[k * 6 + 5] = P[t * 9 + 2];
  }
  pl[12] = P[or] + ux * cu + vx * cv;
  pl[13] = P[or + 1] + uy * cu + vy * cv;
  pl[14] = P[or + 2] + uz * cu + vz * cv;
  return true;
}

const clipA = new Float64Array(32);
/** The last overlap polygon (`overlap`): corner count and 2D corners. */
let overlapK = 0;
let overlapXY = clipA;
const clipB = new Float64Array(32);

/** Overlap area of two triangles given as 2D corners (6 numbers each at xs[i * 6]). */
export function overlap(xs: ArrayLike<number>, i: number, j: number) {
  // Clip j by i (i made counter-clockwise).
  let ax = [xs[i * 6], xs[i * 6 + 2], xs[i * 6 + 4]];
  let ay = [xs[i * 6 + 1], xs[i * 6 + 3], xs[i * 6 + 5]];
  if (
    (ax[1] - ax[0]) * (ay[2] - ay[0]) - (ay[1] - ay[0]) * (ax[2] - ax[0]) <
    0
  ) {
    ax = [ax[0], ax[2], ax[1]];
    ay = [ay[0], ay[2], ay[1]];
  }
  let src = clipA;
  let dst = clipB;
  for (let c = 0; c < 3; c += 1) {
    src[c * 2] = xs[j * 6 + c * 2];
    src[c * 2 + 1] = xs[j * 6 + c * 2 + 1];
  }
  let k = 3;
  for (let e = 0; e < 3 && k > 0; e += 1) {
    const ex = ax[(e + 1) % 3] - ax[e];
    const ey = ay[(e + 1) % 3] - ay[e];
    let m = 0;
    for (let p = 0; p < k && m < 14; p += 1) {
      const q = (p + 1) % k;
      const px = src[p * 2],
        py = src[p * 2 + 1];
      const qx = src[q * 2],
        qy = src[q * 2 + 1];
      const sp = ex * (py - ay[e]) - ey * (px - ax[e]);
      const sq = ex * (qy - ay[e]) - ey * (qx - ax[e]);
      if (sp >= 0) {
        dst[m * 2] = px;
        dst[m * 2 + 1] = py;
        m += 1;
      }
      if (sp >= 0 !== sq >= 0) {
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
  let ar = 0;
  for (let p = 0; p < k; p += 1) {
    const q = (p + 1) % k;
    ar += src[p * 2] * src[q * 2 + 1] - src[q * 2] * src[p * 2 + 1];
  }
  overlapK = k;
  overlapXY = src;
  return Math.abs(ar) / 2;
}
