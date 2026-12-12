import { smoothstep } from "../../core/math";
import { LineIndex, type Zebra } from "./sidewalk";
import { Pacer, type KitSteps } from "./steps";

/**
 * A town's walkable hardscape as ONE surface: pavements, plazas, quays and
 * courtyards are a single region with a single top-height function, meshed
 * once. Nothing is laid twice, so nothing overlaps, steps or leaves slivers.
 *
 *  - The region is "inside the town's paved area" (`area`, a cheap cell test,
 *    and/or `outer`, a smooth boundary) minus every carriageway (`c(x, z) < 0`,
 *    the signed distance to the nearest kerb line: min over the town's lines
 *    of d − kerb, and any `carriage` the kit knows only as a distance). The
 *    kerb line is the zero contour of that distance, so it follows curves and
 *    meets at corners on its own — side streets carve their mouths through
 *    the pavement, there is no pavement across any carriageway, and the
 *    pavements of two streets meeting at a corner are the same surface.
 *  - The top (`top(x, z)`) is the carriageway level + `rise` across each
 *    line's pavement band (kerb → kerb + walk), easing to the ground (+6 cm)
 *    over `blend` m behind it — weighted between lines at corners, never
 *    under the drawn ground, never under a kerb's own road. At a crossing the
 *    kerb drops to the road (a smooth dish round each end of the zebra).
 *  - The mesh (`meshSteps`) is marching squares over a 2 m lattice near kerbs,
 *    edges and crossings (the kerb line clipped exactly, a kerbstone band
 *    along it, a kerb face down to the road; a skirt down to the ground along
 *    the outer edge), 8 m quads everywhere else (stitched to the fine cells:
 *    no cracks).
 *  - `walkTop(x, z)` is that surface's height where it exists (null on a
 *    carriageway / outside) — what every placer stands people and props on
 *    (render/walkable.ts).
 *
 * Pure (no three.js); kits pass a triangle sink.
 */

export type HardLine = {
  xs: ArrayLike<number>;
  zs: ArrayLike<number>;
  /** Carriageway level along the line. */
  ys: ArrayLike<number>;
  /** Kerb line: offset of the kerb face from the centreline (m). */
  kerb: number;
  /** Pavement width past the kerb at full rise (m). */
  walk: number;
};

export type HardscapeSpec = {
  lines: HardLine[];
  /** Drawn ground (what the terrain mesh shows). */
  ground: (x: number, z: number) => number;
  /** Top away from any road (default ground + BASE_LIFT). */
  base?: (x: number, z: number, ground: number) => number;
  /** May hardscape exist in the cell centred here (cheap: a raster or a box)? Default: everywhere. */
  area?: (x: number, z: number) => boolean;
  /** Smooth outer boundary: ≥ 0 inside (the paved area's back edge, clipped exactly, with a skirt). */
  outer?: (x: number, z: number) => number;
  /** Other carriageways known only by distance: kerb distance (negative on them) and their level (null: unknown). */
  carriage?: (x: number, z: number) => { c: number; level: number | null };
  /** Crossings (zebras across carriageways): the kerbs at their ends drop to the road. */
  crossings?: Zebra[];
  /** Another paved level the top eases to (weight 0..1) where it adjoins it flush: a square, a plaza. */
  meet?: (x: number, z: number) => { y: number; w: number } | null;
  /** Pavement top over the road (m). */
  rise?: number;
  /** Ease from the pavement's top down to the base behind it (m). */
  blend?: number;
  /** Marching-squares cell near kerbs (m) and the plain quads elsewhere (a multiple of it). */
  fine?: number;
  macro?: number;
};

export type HardColours = {
  /** Paving colour of the cell centred at (x, z). */
  top: (x: number, z: number) => string;
  kerb: string;
  face: string;
  tactile: string;
  skirt: string;
};

export type V3 = [number, number, number];
export type TriSink = (a: V3, b: V3, c: V3, colour: string) => void;

export const BASE_LIFT = 0.06;
/** Kerbstone band width (m). */
export const KERB_BAND = 0.26;
/** Dished kerb at a crossing: flat over the zebra's half width, back up over this (m). */
const DIP = 1.6;
/** A line whose level stands this far over the ground (a deck) doesn't shape the hardscape. */
const DECK_FADE: [number, number] = [0.9, 1.4];
/** Clearance (m) over the ground under which a road deck still cuts the pavement below it. */
const HEADROOM = 2.6;
/** Least height (m) of the top over the drawn ground at a lattice node (slack for its creases inside a 2 m cell). */
const GROUND_CLEAR = 0.07;
/** Zebra width (m). */
export const ZEBRA_W = 2.4;

/** Polygon vertex: position, kerb / outer distances, and which contour it lies on (0 none, 1 kerb, 2 outer). */
type PV = { x: number; z: number; c: number; o: number; iso: number; node: number };

export type Probe = { c: number; o: number; level: number; t: number };

const enum Cell {
  Empty = 0,
  Coarse = 1,
  Fine = 2,
}

export class Hardscape {
  readonly rise: number;
  readonly blend: number;
  readonly lines: HardLine[];
  readonly crossings: Zebra[];
  private idx = new LineIndex(16);
  private reach: number;
  private xing = new Map<number, number[]>();
  private spec: HardscapeSpec;
  private readonly FINE: number;
  private readonly MACRO: number;
  private area: (x: number, z: number) => boolean;

  constructor(spec: HardscapeSpec) {
    this.spec = spec;
    this.FINE = spec.fine ?? 2;
    this.MACRO = spec.macro ?? 8;
    this.lines = spec.lines;
    this.rise = spec.rise ?? 0.15;
    this.blend = spec.blend ?? 5;
    this.crossings = spec.crossings ?? [];
    this.area = spec.area ?? (() => true);
    let reach = 0;
    spec.lines.forEach((l, i) => {
      this.idx.add(i, l.xs, l.zs, l.ys);
      reach = Math.max(reach, l.kerb + l.walk + this.blend);
    });
    this.reach = reach + 0.5;
    this.crossings.forEach((z, i) => {
      const r = z.width / 2 + DIP;
      for (let a = Math.floor((Math.min(z.ax, z.bx) - r) / 16); a <= Math.floor((Math.max(z.ax, z.bx) + r) / 16); a++)
        for (let b = Math.floor((Math.min(z.az, z.bz) - r) / 16); b <= Math.floor((Math.max(z.az, z.bz) + r) / 16); b++) {
          const k = a * 100003 + b;
          let l = this.xing.get(k);
          if (!l) this.xing.set(k, (l = []));
          l.push(i);
        }
    });
  }

  /** The same surface with crossings (their kerbs dished). */
  withCrossings(crossings: Zebra[]) {
    return new Hardscape({ ...this.spec, crossings });
  }

  private baseAt(x: number, z: number, g: number) {
    return this.spec.base ? this.spec.base(x, z, g) : g + BASE_LIFT;
  }

  /** Kerb distance, outer-edge distance, the carriageway level beside the kerb and the surface top at (x, z). */
  probe(x: number, z: number): Probe {
    const g = this.spec.ground(x, z);
    const b = this.baseAt(x, z, g);
    let c = this.reach;
    let level = g;
    let W = 0;
    let S = 0;
    let clamp = -Infinity;
    const rise = this.rise;
    const blend = this.blend;
    const lines = this.lines;
    this.idx.near(x, z, this.reach, (id, d, y) => {
      const L = lines[id];
      const m = d - L.kerb;
      // A road cuts the pavement unless it passes high enough over it to walk under (a bridge deck).
      if (y - g < HEADROOM && m < c) {
        c = m;
        level = y;
      }
      const fade = 1 - smoothstep(DECK_FADE[0], DECK_FADE[1], y - g);
      if (fade <= 0) return;
      if (fade > 0.5) {
        // Beside a kerb the pavement never stands under that road (a lower road's pavement meeting it at a corner).
        const cl = y + rise - 0.35 * Math.max(0, m);
        if (cl > clamp) clamp = cl;
      }
      const w = (1 - smoothstep(L.walk, L.walk + blend, m)) * fade;
      if (w > 0) {
        W += w;
        S += w * (y + rise);
      }
    });
    if (this.spec.carriage) {
      const e = this.spec.carriage(x, z);
      if (e.c < c) {
        c = e.c;
        if (e.level !== null) level = e.level;
      }
      if (e.level !== null) {
        const cl = e.level + rise - 0.35 * Math.max(0, e.c);
        if (cl > clamp) clamp = cl;
      }
    }
    let t = W > 0 ? b + (S / W - b) * Math.min(1, W) : b;
    t = Math.max(t, clamp, g + GROUND_CLEAR);
    const meet = this.spec.meet?.(x, z);
    if (meet && meet.w > 0) t += (meet.y - t) * Math.min(1, meet.w);
    const dip = this.dipAt(x, z);
    if (dip) t += (dip.y + 0.02 - t) * dip.w;
    // (Never under the drawn ground: a dished kerb where the road runs in a cutting stops at the grass.)
    if (meet || dip) t = Math.max(t, g + GROUND_CLEAR);
    const o = this.spec.outer ? this.spec.outer(x, z) : this.reach;
    return { c, o, level, t };
  }

  /** Dished kerb weight (0..1) at (x, z) and the crossing's level there. */
  dipAt(x: number, z: number): { w: number; y: number } | null {
    const l = this.xing.get(Math.floor(x / 16) * 100003 + Math.floor(z / 16));
    if (!l) return null;
    let best: { w: number; y: number } | null = null;
    for (const i of l) {
      const q = this.crossings[i];
      const dx = q.bx - q.ax;
      const dz = q.bz - q.az;
      const L2 = dx * dx + dz * dz || 1;
      const s = Math.max(0, Math.min(1, ((x - q.ax) * dx + (z - q.az) * dz) / L2));
      const d = Math.hypot(x - q.ax - dx * s, z - q.az - dz * s);
      const hw = q.width / 2;
      const w = 1 - smoothstep(hw, hw + DIP, d);
      if (w > 0 && (!best || w > best.w)) best = { w, y: q.ay + (q.by - q.ay) * s };
    }
    return best;
  }

  /** Surface top at (x, z) (whether or not hardscape is there). */
  top(x: number, z: number) {
    return this.probe(x, z).t;
  }

  /** Signed distance to the nearest kerb line (negative on a carriageway). */
  kerbDistance(x: number, z: number) {
    let c = this.reach;
    this.idx.near(x, z, this.reach, (id, d) => {
      const m = d - this.lines[id].kerb;
      if (m < c) c = m;
    });
    if (this.spec.carriage) c = Math.min(c, this.spec.carriage(x, z).c);
    return c;
  }

  /** Is (x, z) hardscape (inside the area, off every carriageway)? */
  covers(x: number, z: number) {
    if (!this.area(this.cellX(x), this.cellX(z))) return false;
    const p = this.probe(x, z);
    return p.c >= 0 && p.o >= 0;
  }

  private cellX(v: number) {
    return Math.floor(v / this.FINE) * this.FINE + this.FINE / 2;
  }

  /** Top of the walkable surface at (x, z) as meshed, or null (a carriageway, outside the area). */
  walkTop(x: number, z: number): number | null {
    if (!this.area(this.cellX(x), this.cellX(z))) return null;
    const mx = Math.floor(x / this.MACRO) * this.MACRO;
    const mz = Math.floor(z / this.MACRO) * this.MACRO;
    const kind = this.classify(mx, mz);
    if (kind === Cell.Empty) return null;
    if (kind === Cell.Coarse) {
      const F = this.FINE;
      return this.inTris(this.coarseTris(mx, mz, (u, v) => this.probe(u * F, v * F)), x, z);
    }
    // Fine: the triangle of the cell's polygon as meshed.
    const F = this.FINE;
    const cell = this.fineCell(Math.floor(x / F), Math.floor(z / F), (u, v) => this.probe(u * F, v * F));
    if (!cell) return null;
    return this.inTris(cell.tops, x, z);
  }

  /** Height at (x, z) on whichever of `tris` holds it (null: none). */
  private inTris(tris: V3[][], x: number, z: number): number | null {
    for (const [a, b, c] of tris) {
      const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(d) < 1e-12) continue;
      const la = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
      const lb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
      if (la < -1e-6 || lb < -1e-6 || la + lb > 1 + 1e-6) continue;
      return la * a[1] + lb * b[1] + (1 - la - lb) * c[1];
    }
    return null;
  }

  /**
   * A coarse macro cell's top as meshed: two triangles (corner 0 → 2), or a fan from the centre
   * round every lattice node of the sides that meet fine cells (no cracks against them).
   */
  private coarseTris(mx: number, mz: number, at: (gx: number, gz: number) => Probe, kindAt?: (mx: number, mz: number) => Cell): V3[][] {
    const M = this.MACRO;
    const FINE = this.FINE;
    const F = M / FINE;
    const gx0 = Math.round(mx / FINE);
    const gz0 = Math.round(mz / FINE);
    const kind = kindAt ?? ((x: number, z: number) => this.classify(x, z));
    const sides: [number, number, number, number, number, number][] = [
      [gx0, gz0, 1, 0, 0, -1],
      [gx0 + F, gz0, 0, 1, 1, 0],
      [gx0 + F, gz0 + F, -1, 0, 0, 1],
      [gx0, gz0 + F, 0, -1, -1, 0],
    ];
    const ring: [number, number][] = [];
    for (const [sx, sz, dx, dz, ni, nj] of sides) {
      const n = kind(mx + ni * M, mz + nj * M) === Cell.Fine ? F : 1;
      const stepN = F / n;
      for (let k = 0; k < n; k++) ring.push([sx + dx * k * stepN, sz + dz * k * stepN]);
    }
    const node = (a: [number, number]): V3 => [a[0] * FINE, at(a[0], a[1]).t, a[1] * FINE];
    if (ring.length === 4) {
      const [p, q, r, s] = ring.map(node);
      return [
        [p, q, r],
        [p, r, s],
      ];
    }
    const cx = mx + M / 2;
    const cz = mz + M / 2;
    const centre: V3 = [cx, this.probe(cx, cz).t, cz];
    const nodes = ring.map(node);
    return nodes.map((n, k) => [centre, n, nodes[(k + 1) % nodes.length]]);
  }

  /**
   * One fine lattice cell as meshed: its polygon (clipped by the kerb contour, then the outer edge)
   * and the top triangles (fanned, split at the kerbstone band). Null where nothing is drawn.
   */
  private fineCell(gx: number, gz: number, at: (gx: number, gz: number) => Probe) {
    const FINE = this.FINE;
    if (!this.area((gx + 0.5) * FINE, (gz + 0.5) * FINE)) return null;
    const G: [number, number][] = [
      [gx, gz],
      [gx + 1, gz],
      [gx + 1, gz + 1],
      [gx, gz + 1],
    ];
    const P = G.map(([u, v]) => at(u, v));
    if (P.every((p) => p.c < 0) || P.every((p) => p.o < 0)) return null;
    let poly: PV[] = P.map((p, k) => ({ x: G[k][0] * FINE, z: G[k][1] * FINE, c: p.c, o: p.o, iso: 0, node: k }));
    // Clip by f(v) ≥ 0, crossings interpolated along the polygon edge (a lattice edge: lower node → higher, the same from either cell).
    const clip = (src: PV[], f: (v: PV) => number, iso: number): PV[] => {
      const out: PV[] = [];
      for (let k = 0; k < src.length; k++) {
        const p = src[k];
        const q = src[(k + 1) % src.length];
        const fp = f(p);
        const fq = f(q);
        if (fp >= 0) out.push(p);
        if (fp >= 0 !== fq >= 0) {
          const sw = p.node >= 0 && q.node >= 0 && G[p.node][0] + G[p.node][1] * 1e6 > G[q.node][0] + G[q.node][1] * 1e6;
          const [lo, hi, flo, fhi] = sw ? [q, p, fq, fp] : [p, q, fp, fq];
          const t = flo / (flo - fhi);
          out.push({ x: lo.x + (hi.x - lo.x) * t, z: lo.z + (hi.z - lo.z) * t, c: lo.c + (hi.c - lo.c) * t, o: lo.o + (hi.o - lo.o) * t, iso, node: -1 });
        }
      }
      return out;
    };
    poly = clip(poly, (v) => v.c, 1);
    if (poly.length >= 3) poly = clip(poly, (v) => v.o, 2);
    if (poly.length < 3) return null;
    const probes = poly.map((v) => (v.node >= 0 ? P[v.node] : this.probe(v.x, v.z)));
    const V = (k: number): V3 => [poly[k].x, probes[k].t, poly[k].z];
    const tops: (V3[] & { band?: boolean })[] = [];
    const fan = (pts: V3[], band: boolean) => {
      for (let k = 1; k + 1 < pts.length; k++) tops.push(Object.assign([pts[0], pts[k], pts[k + 1]], { band }));
    };
    if (Math.min(...poly.map((v) => v.c)) >= KERB_BAND) fan(poly.map((_, k) => V(k)), false);
    else {
      // Split at the kerbstone band (c < KERB_BAND). Where the band crosses the cell twice (a saddle:
      // opposite corners in it) one side is two separate pieces and the other one piece through the
      // middle, decided by the middle — never both through it (two tops at one spot).
      const split = (inside: (c: number) => boolean, separate: boolean) => {
        const seq: { v: V3; kind: 0 | 1 | 2 }[] = [];
        for (let k = 0; k < poly.length; k++) {
          const p = poly[k];
          const q = poly[(k + 1) % poly.length];
          const pi = inside(p.c);
          if (pi) seq.push({ v: V(k), kind: 0 });
          if (pi !== inside(q.c)) {
            const t = (KERB_BAND - p.c) / (q.c - p.c);
            const x = p.x + (q.x - p.x) * t;
            const z = p.z + (q.z - p.z) * t;
            seq.push({ v: [x, this.probe(x, z).t, z], kind: pi ? 2 : 1 });
          }
        }
        const enters = seq.filter((e) => e.kind === 1).length;
        if (!separate || enters <= 1) return [seq.map((e) => e.v)];
        const k0 = seq.findIndex((e) => e.kind === 1);
        const pieces: V3[][] = [];
        let cur: V3[] = [];
        for (let i = 0; i < seq.length; i++) {
          const e = seq[(k0 + i) % seq.length];
          cur.push(e.v);
          if (e.kind === 2) {
            pieces.push(cur);
            cur = [];
          }
        }
        return pieces;
      };
      let mx = 0;
      let mz = 0;
      for (const v of poly) {
        mx += v.x;
        mz += v.z;
      }
      const bandThrough = this.probe(mx / poly.length, mz / poly.length).c < KERB_BAND;
      for (const piece of split((c) => c < KERB_BAND, !bandThrough)) fan(piece, true);
      for (const piece of split((c) => c >= KERB_BAND, bandThrough)) fan(piece, false);
    }
    return { G, P, poly, probes, tops };
  }

  /** Macro cell kind: Coarse (plain quad), Fine (marching squares), or Empty. */
  private kinds = new Map<number, Cell>();
  private classify(mx: number, mz: number): Cell {
    const k = Math.round(mx / this.MACRO) * 1048576 + Math.round(mz / this.MACRO);
    let c = this.kinds.get(k);
    if (c === undefined) {
      if (this.kinds.size > 200_000) this.kinds.clear();
      c = this.classifyCell(mx, mz);
      this.kinds.set(k, c);
    }
    return c;
  }

  private classifyCell(mx: number, mz: number): Cell {
    const M = this.MACRO;
    const F = this.FINE;
    const cx = mx + M / 2;
    const cz = mz + M / 2;
    const R = M * 0.7072 + 0.4;
    let all = true;
    let any = false;
    for (let j = 0; j < M / F; j++)
      for (let i = 0; i < M / F; i++) {
        const ok = this.area(mx + (i + 0.5) * F, mz + (j + 0.5) * F);
        all &&= ok;
        any ||= ok;
      }
    if (!any) return Cell.Empty;
    let edge = false;
    let inside = false;
    if (this.spec.outer) {
      const o = this.spec.outer(cx, cz);
      if (o < -R) return Cell.Empty;
      if (o < R) edge = true;
    }
    const g = this.spec.ground(cx, cz);
    this.idx.near(cx, cz, this.reach + R, (id, d, y) => {
      const m = d - this.lines[id].kerb;
      // Any line near the cell makes it fine (a deck fades out across it: bridge ends); only a line at grade empties it.
      if (Math.abs(m) < R + KERB_BAND) edge = true;
      if (m < -R && y - g < HEADROOM) inside = true;
    });
    if (this.spec.carriage) {
      const e = this.spec.carriage(cx, cz).c;
      if (Math.abs(e) < R + KERB_BAND) edge = true;
      if (e < -R) inside = true;
    }
    if (inside && !edge) return Cell.Empty;
    if (edge || !all) return Cell.Fine;
    const l = this.xing.get(Math.floor(cx / 16) * 100003 + Math.floor(cz / 16));
    if (l)
      for (const i of l) {
        const q = this.crossings[i];
        const dx = q.bx - q.ax;
        const dz = q.bz - q.az;
        const L2 = dx * dx + dz * dz || 1;
        const s = Math.max(0, Math.min(1, ((cx - q.ax) * dx + (cz - q.az) * dz) / L2));
        if (Math.hypot(cx - q.ax - dx * s, cz - q.az - dz * s) < q.width / 2 + DIP + R) return Cell.Fine;
      }
    // Two flat triangles must not sag under the drawn ground (its 8.9 m lattice creases inside the cell): else fine.
    {
      const G = this.spec.ground;
      const g00 = G(mx, mz);
      const g10 = G(mx + M, mz);
      const g11 = G(mx + M, mz + M);
      const g01 = G(mx, mz + M);
      for (let a = 0; a <= 8; a++)
        for (let b = 0; b <= 8; b++) {
          const u = a / 8;
          const v = b / 8;
          const flat = u >= v ? g00 + (g10 - g00) * u + (g11 - g10) * v : g00 + (g01 - g00) * v + (g11 - g01) * u;
          if (G(mx + u * M, mz + v * M) - flat > 0.02) return Cell.Fine;
        }
    }
    // Two flat triangles must not sag under the surface (the pavement's own blends): else fine.
    const t00 = this.probe(mx, mz).t;
    const t10 = this.probe(mx + M, mz).t;
    const t11 = this.probe(mx + M, mz + M).t;
    const t01 = this.probe(mx, mz + M).t;
    for (const [u, v] of [
      [0.5, 0.5],
      [0.25, 0.5],
      [0.75, 0.5],
      [0.5, 0.25],
      [0.5, 0.75],
      [0.25, 0.75],
      [0.75, 0.25],
    ]) {
      const flat = u >= v ? t00 + (t10 - t00) * u + (t11 - t10) * v : t00 + (t01 - t00) * v + (t11 - t01) * u;
      // (Sagging under it lets the ground show through; a centimetre or two proud of it is invisible.)
      if (this.probe(mx + u * M, mz + v * M).t - flat > 0.02) return Cell.Fine;
    }
    return Cell.Coarse;
  }

  /**
   * Mesh the hardscape inside [x0, x1) × [z0, z1) (multiples of the macro
   * cell; areas meshed separately meet without cracks), sliced. Returns the
   * triangle count.
   */
  *meshSteps(x0: number, z0: number, x1: number, z1: number, emit: TriSink, col: HardColours, pace = new Pacer(1)): KitSteps<number> {
    const M = this.MACRO;
    const FINE = this.FINE;
    x0 = Math.floor(x0 / M) * M;
    z0 = Math.floor(z0 / M) * M;
    x1 = Math.ceil(x1 / M) * M;
    z1 = Math.ceil(z1 / M) * M;
    const NX = Math.round((x1 - x0) / M);
    const NZ = Math.round((z1 - z0) / M);
    const kinds = new Uint8Array(NX * NZ);
    for (let j = 0; j < NZ; j++) {
      yield* pace.tick();
      for (let i = 0; i < NX; i++) kinds[j * NX + i] = this.classify(x0 + i * M, z0 + j * M);
    }
    const kindAt = (i: number, j: number) => (i >= 0 && j >= 0 && i < NX && j < NZ ? kinds[j * NX + i] : this.classify(x0 + i * M, z0 + j * M));
    // Vertex cache over the lattice (exact surface at each node).
    const memo = new Map<number, Probe>();
    const at = (gx: number, gz: number): Probe => {
      const k = gx * 1048576 + gz;
      let p = memo.get(k);
      if (!p) {
        p = this.probe(gx * FINE, gz * FINE);
        memo.set(k, p);
      }
      return p;
    };
    let tris = 0;
    const up = (a: V3, b: V3, c: V3, colour: string) => {
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      if (Math.abs(ny) < 1e-9) return;
      if (ny > 0) emit(a, b, c, colour);
      else emit(a, c, b, colour);
      tris++;
    };
    /** Vertical quad p→q (tops) down to bottoms, facing away from (ox, oz). */
    const wall = (p: V3, q: V3, pb: number, qb: number, ox: number, oz: number, colour: string) => {
      const mx = (p[0] + q[0]) / 2 - ox;
      const mz = (p[2] + q[2]) / 2 - oz;
      const dx = q[0] - p[0];
      const dz = q[2] - p[2];
      if (dx * dx + dz * dz < 1e-8) return;
      const a: V3 = p;
      const b: V3 = q;
      const c: V3 = [q[0], Math.min(qb, q[1] - 0.02), q[2]];
      const d: V3 = [p[0], Math.min(pb, p[1] - 0.02), p[2]];
      // Normal of a-b-c: (b−a)×(c−a), horizontal part.
      const ux = b[0] - a[0];
      const uy = b[1] - a[1];
      const uz = b[2] - a[2];
      const vx = c[0] - a[0];
      const vy = c[1] - a[1];
      const vz = c[2] - a[2];
      const nx = uy * vz - uz * vy;
      const nz = ux * vy - uy * vx;
      if (nx * mx + nz * mz >= 0) {
        emit(a, b, c, colour);
        emit(a, c, d, colour);
      } else {
        emit(a, c, b, colour);
        emit(a, d, c, colour);
      }
      tris += 2;
    };

    const F = M / FINE;
    for (let j = 0; j < NZ; j++) {
      yield* pace.tick();
      for (let i = 0; i < NX; i++) {
        const kind = kinds[j * NX + i];
        if (kind === Cell.Empty) continue;
        const gx0 = Math.round((x0 + i * M) / FINE);
        const gz0 = Math.round((z0 + j * M) / FINE);
        const sides: [number, number, number, number, number, number][] = [
          // start node, step, neighbour macro offset
          [gx0, gz0, 1, 0, 0, -1],
          [gx0 + F, gz0, 0, 1, 1, 0],
          [gx0 + F, gz0 + F, -1, 0, 0, 1],
          [gx0, gz0 + F, 0, -1, -1, 0],
        ];
        if (kind === Cell.Coarse) {
          const cx = (gx0 + F / 2) * FINE;
          const cz = (gz0 + F / 2) * FINE;
          const colour = col.top(cx, cz);
          for (const t of this.coarseTris(x0 + i * M, z0 + j * M, at, (u, v) => kindAt(Math.round((u - x0) / M), Math.round((v - z0) / M)))) up(t[0], t[1], t[2], colour);
          // Skirts along fine-cell sides of the area's (raster) edge beside it.
          for (const [sx, sz, dx, dz, ni, nj] of sides) {
            for (let k = 0; k < F; k++) {
              const ax = sx + dx * k;
              const az = sz + dz * k;
              const bx = ax + dx;
              const bz = az + dz;
              if (this.area(((ax + bx) / 2) * FINE + (ni * FINE) / 2, ((az + bz) / 2) * FINE + (nj * FINE) / 2)) continue;
              wall([ax * FINE, at(ax, az).t, az * FINE], [bx * FINE, at(bx, bz).t, bz * FINE], this.spec.ground(ax * FINE, az * FINE) - 0.3, this.spec.ground(bx * FINE, bz * FINE) - 0.3, cx, cz, col.skirt);
            }
          }
          continue;
        }
        // Fine: marching squares per lattice cell, clipped by the kerb contour (c ≥ 0) then the outer edge (o ≥ 0).
        for (let b = 0; b < F; b++)
          for (let a = 0; a < F; a++) {
            const gx = gx0 + a;
            const gz = gz0 + b;
            const ccx = (gx + 0.5) * FINE;
            const ccz = (gz + 0.5) * FINE;
            const cell = this.fineCell(gx, gz, at);
            if (!cell) continue;
            const { G, P, poly, probes } = cell;
            const V = (k: number): V3 => [poly[k].x, probes[k].t, poly[k].z];
            const top = col.top(ccx, ccz);
            const dip = this.dipAt(ccx, ccz);
            for (const t of cell.tops) up(t[0], t[1], t[2], t.band ? (dip && dip.w > 0.5 ? col.tactile : col.kerb) : top);
            // Kerb faces and outer skirts along the contours (consecutive points on the same contour).
            let ox = 0;
            let oz = 0;
            for (const v of poly) {
              ox += v.x;
              oz += v.z;
            }
            ox /= poly.length;
            oz /= poly.length;
            for (let k = 0; k < poly.length; k++) {
              const k2 = (k + 1) % poly.length;
              const p = poly[k];
              const q = poly[k2];
              // (By the contour values, not the vertices' tags: clipping by the outer edge splits a kerb edge with an outer-tagged vertex.)
              const onKerb = (v: PV) => v.iso === 1 || Math.abs(v.c) < 1e-9;
              const onOuter = (v: PV) => v.iso === 2 || Math.abs(v.o) < 1e-9;
              const kerb = onKerb(p) && onKerb(q) && !(onOuter(p) && onOuter(q) && p.iso === 2 && q.iso === 2);
              if (!kerb && !(onOuter(p) && onOuter(q))) continue;
              const pb = kerb ? probes[k].level - 0.3 : this.spec.ground(p.x, p.z) - 0.3;
              const qb = kerb ? probes[k2].level - 0.3 : this.spec.ground(q.x, q.z) - 0.3;
              const colour = kerb ? col.face : col.skirt;
              // Split where the top is split at the kerbstone band (the wall's top edge is the tops' edges: no T-junction).
              if (p.c < KERB_BAND !== q.c < KERB_BAND) {
                const t = (KERB_BAND - p.c) / (q.c - p.c);
                const x = p.x + (q.x - p.x) * t;
                const z = p.z + (q.z - p.z) * t;
                const mid: V3 = [x, this.probe(x, z).t, z];
                const mb = pb + (qb - pb) * t;
                wall(V(k), mid, pb, mb, ox, oz, colour);
                wall(mid, V(k2), mb, qb, ox, oz, colour);
              } else wall(V(k), V(k2), pb, qb, ox, oz, colour);
            }
            // Skirts along cell sides where the (raster) area ends (whole sides on the hardscape only).
            for (let k = 0; k < 4; k++) {
              const p = P[k];
              const q = P[(k + 1) % 4];
              if (p.c < 0 || q.c < 0 || p.o < 0 || q.o < 0) continue;
              const nx = ((G[k][0] + G[(k + 1) % 4][0]) / 2) * FINE + (k === 1 ? 0.5 : k === 3 ? -0.5 : 0) * FINE;
              const nz = ((G[k][1] + G[(k + 1) % 4][1]) / 2) * FINE + (k === 2 ? 0.5 : k === 0 ? -0.5 : 0) * FINE;
              if (this.area(nx, nz)) continue;
              const ax = G[k][0] * FINE;
              const az = G[k][1] * FINE;
              const bx = G[(k + 1) % 4][0] * FINE;
              const bz = G[(k + 1) % 4][1] * FINE;
              wall([ax, p.t, az], [bx, q.t, bz], this.spec.ground(ax, az) - 0.3, this.spec.ground(bx, bz) - 0.3, ccx, ccz, col.skirt);
            }
          }
      }
    }
    return tris;
  }

  /**
   * Crossings along a walking line: a polyline `pts` (a pavement's middle)
   * walked on each side `offset` m off it; where it runs across another
   * carriageway (c < 0) for 2…`maxLen` m, a zebra spans it from kerb to kerb
   * (ends refined onto the kerb lines), at the carriageway's level.
   */
  crossingsAlong(pts: { x: number; z: number }[], offset: number, sides: readonly (1 | -1)[], maxLen = 24, width = ZEBRA_W): Zebra[] {
    const out: Zebra[] = [];
    const n = pts.length;
    if (n < 2) return out;
    for (const side of sides) {
      // Walking line, ~0.5 m samples.
      const W: { x: number; z: number; nx: number; nz: number }[] = [];
      for (let k = 0; k + 1 < n; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const L = Math.hypot(b.x - a.x, b.z - a.z);
        if (L < 1e-6) continue;
        const tx = (b.x - a.x) / L;
        const tz = (b.z - a.z) / L;
        const nx = -tz * side;
        const nz = tx * side;
        const m = Math.max(1, Math.ceil(L / 0.5));
        for (let i = 0; i < m; i++) {
          const u = i / m;
          W.push({ x: a.x + (b.x - a.x) * u + nx * offset, z: a.z + (b.z - a.z) * u + nz * offset, nx, nz });
        }
      }
      const cAt = (p: { x: number; z: number }) => this.kerbDistance(p.x, p.z);
      let start = -1;
      for (let k = 0; k < W.length; k++) {
        const on = cAt(W[k]) < 0;
        if (on && start < 0) start = k;
        if (!on && start >= 0) {
          if (start > 0) {
            const refine = (p: { x: number; z: number }, q: { x: number; z: number }) => {
              // p on the hardscape, q on the carriageway: the kerb line between.
              let lo = 0;
              let hi = 1;
              for (let it = 0; it < 12; it++) {
                const m = (lo + hi) / 2;
                if (cAt({ x: p.x + (q.x - p.x) * m, z: p.z + (q.z - p.z) * m }) >= 0) lo = m;
                else hi = m;
              }
              return { x: p.x + (q.x - p.x) * lo, z: p.z + (q.z - p.z) * lo };
            };
            const A = refine(W[start - 1], W[start]);
            const B = refine(W[k], W[k - 1]);
            const L = Math.hypot(B.x - A.x, B.z - A.z);
            if (L >= 2 && L <= maxLen) {
              const ya = this.probe(A.x, A.z).level;
              const yb = this.probe(B.x, B.z).level;
              out.push({ ax: A.x, az: A.z, ay: ya, bx: B.x, bz: B.z, by: yb, width, nx: W[start].nx, nz: W[start].nz });
            }
          }
          start = -1;
        }
      }
    }
    return out;
  }
}
