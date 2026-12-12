/**
 * Kerbed pavements for every town kit (Port Cadence's streets, the plateau
 * villages, the castle town…) — one planner and one mesher so they all
 * follow the same rules:
 *
 *  - one continuous strip per road side (per block face): a constant `rise`
 *    over the road beside it, a kerb face down past the gutter, a skirt down
 *    to the ground at the back and closed ends (no open box ends);
 *  - where the strip meets another carriageway (a junction mouth, a side
 *    street) it is cut back at that carriageway's kerb line, the last metres
 *    are a dropped kerb, and a zebra crossing is painted across the mouth to
 *    the strip on the far side — the side street runs through into the road
 *    with no kerb or pavement across it;
 *  - where it meets something it should simply give way to (a higher-ranked
 *    road's pavement at a corner, water, a bridge deck, a plaza) it ends in a
 *    closed cap trimmed to that boundary (slanted to follow it), so corners
 *    butt together instead of overlapping at two heights;
 *  - on the inside of a tight bend the strip narrows rather than folding over.
 *
 * Pure data (no three.js): kits turn a plan into triangles through a quad
 * callback (`emitSidewalk` / `emitZebra`), and tests check the plans.
 */

import { Pacer, runSteps, type KitSteps } from "./steps";

export type V3 = [number, number, number];
/** Quad a-b-c-d, counter-clockwise seen from the front. */
export type QuadSink = (a: V3, b: V3, c: V3, d: V3, colour: string) => void;

/** A road centreline with its surface level. */
export type WalkLine = { xs: ArrayLike<number>; zs: ArrayLike<number>; ys: ArrayLike<number>; closed?: boolean };

export type WalkSpec = {
  /** Kerb line: offset of the kerb face from the centreline (m). */
  kerb: number;
  /** Back of the pavement (m from the centreline). */
  outer: number;
  /** Which sides (+1 right of travel, −1 left). */
  sides: readonly (1 | -1)[];
  /** Top of the pavement over the road beside it (m). */
  rise?: number;
  /** Station spacing (m). */
  step?: number;
  /** Inside another carriageway (to its kerb line)? The strip stops at a dropped kerb and a zebra crosses the mouth. */
  mouth?: (x: number, z: number) => boolean;
  /** Somewhere the strip just gives way (another pavement, water, a deck, a plaza): a closed end, no crossing. */
  stop?: (x: number, z: number, roadY: number) => boolean;
  /** Widest mouth a zebra spans (m). */
  maxCrossing?: number;
  /** Shortest strip worth drawing (m). */
  minRun?: number;
  /** Both tests at once (0 on, 1 mouth, 2 stop) — overrides `mouth` / `stop` when given (one lookup per probe). */
  classify?: (x: number, z: number, roadY: number) => number;
  /** Road surface at the kerb point (x, z) of the station at (cx, cz) with centreline level y (default: y). */
  level?: (x: number, z: number, y: number, cx: number, cz: number) => number;
};

/** One cross-section of a strip: kerb point, back point, road level beside it, and its outward normal. */
export type WalkSection = { ix: number; iz: number; ox: number; oz: number; y: number; nx: number; nz: number };

export type WalkRun = {
  side: 1 | -1;
  rise: number;
  secs: WalkSection[];
  /** Dropped kerb at the start / end (a crossing there). */
  drop: [boolean, boolean];
  /** A ring (closed road, no break anywhere). */
  ring: boolean;
  /** Ends continued by another piece of the same strip (no end cap). */
  open?: [boolean, boolean];
};

/** A zebra across a mouth: the walking line a → b (band middle), stripes `width` long across it. */
export type Zebra = { ax: number; az: number; ay: number; bx: number; bz: number; by: number; width: number; /** Away from the road (the band's outward normal). */ nx: number; nz: number };

export type SidewalkPlan = { runs: WalkRun[]; zebras: Zebra[] };

type Station = { x: number; z: number; y: number; tx: number; tz: number; s: number; out: number };

const DROP_LEN = 1.6;

/** Resample a centreline every ~`step` m (arc length), with unit tangents. */
function stations(line: WalkLine, step: number): Station[] {
  const n = line.xs.length;
  const closed = !!line.closed;
  // Drop a repeated closing point.
  let m = n;
  if (closed && n > 2 && Math.hypot(line.xs[n - 1] - line.xs[0], line.zs[n - 1] - line.zs[0]) < 1e-3) m = n - 1;
  const cum: number[] = [0];
  const segs = closed ? m : m - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % m;
    cum.push(cum[i] + Math.hypot(line.xs[j] - line.xs[i], line.zs[j] - line.zs[i]));
  }
  const L = cum[cum.length - 1];
  if (!(L > 0)) return [];
  const count = Math.max(2, Math.round(L / step));
  const ds = L / count;
  const out: Station[] = [];
  let i = 0;
  const last = closed ? count - 1 : count;
  for (let k = 0; k <= last; k++) {
    const s = k * ds;
    while (i < segs - 1 && cum[i + 1] < s) i++;
    const j = (i + 1) % m;
    const seg = cum[i + 1] - cum[i] || 1;
    const t = Math.max(0, Math.min(1, (s - cum[i]) / seg));
    out.push({
      x: line.xs[i] + (line.xs[j] - line.xs[i]) * t,
      z: line.zs[i] + (line.zs[j] - line.zs[i]) * t,
      y: line.ys[i] + (line.ys[j] - line.ys[i]) * t,
      tx: 0,
      tz: 0,
      s,
      out: 0,
    });
  }
  const N = out.length;
  for (let k = 0; k < N; k++) {
    const a = out[closed ? (k - 1 + N) % N : Math.max(0, k - 1)];
    const b = out[closed ? (k + 1) % N : Math.min(N - 1, k + 1)];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    out[k].tx = (b.x - a.x) / l;
    out[k].tz = (b.z - a.z) / l;
  }
  return out;
}

/** Plan the pavements along one road. */
export function planSidewalks(line: WalkLine, spec: WalkSpec): SidewalkPlan {
  return runSteps(planSidewalksSteps(line, spec));
}

/** `planSidewalks`, sliced (yields through `pace` between stations). */
export function* planSidewalksSteps(line: WalkLine, spec: WalkSpec, pace?: Pacer): KitSteps<SidewalkPlan> {
  const step = spec.step ?? 1.5;
  const rise = spec.rise ?? 0.15;
  const maxCrossing = spec.maxCrossing ?? 24;
  const minRun = spec.minRun ?? 2.5;
  const st = stations(line, step);
  const N = st.length;
  const closed = !!line.closed;
  const runs: WalkRun[] = [];
  const zebras: Zebra[] = [];
  if (N < 2) return { runs, zebras };
  const at = (k: number) => st[closed ? ((k % N) + N) % N : Math.max(0, Math.min(N - 1, k))];

  for (const side of spec.sides) {
    // Back offset per station: narrowed on the inside of tight bends (never folds over).
    for (let k = 0; k < N; k++) {
      const a = at(k - 2);
      const b = at(k + 2);
      const ha = Math.atan2(a.tz, a.tx);
      const hb = Math.atan2(b.tz, b.tx);
      let dh = hb - ha;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const kappa = dh / len; // + turning towards +z of x (right of travel in these axes)
      // The right of travel is (−tz, tx): a turn with kappa > 0 bends towards it.
      const inside = kappa * side > 0;
      const R = Math.abs(kappa) > 1e-6 ? 1 / Math.abs(kappa) : Infinity;
      st[k].out = inside ? Math.min(spec.outer, 0.8 * R) : spec.outer;
    }
    const nrm = (p: Station) => ({ nx: -p.tz * side, nz: p.tx * side });
    const pointAt = (p: Station, o: number) => {
      const { nx, nz } = nrm(p);
      return { x: p.x + nx * o, z: p.z + nz * o };
    };
    /** State of a single point: 0 on, 1 mouth, 2 stop. */
    const pointState = spec.classify ?? ((x: number, z: number, y: number) => (spec.mouth?.(x, z) ? 1 : spec.stop?.(x, z, y) ? 2 : 0));
    const probes = (p: Station) => {
      const lo = spec.kerb + 0.12;
      const hi = p.out - 0.08;
      const n = Math.max(2, Math.ceil((hi - lo) / 1.1) + 1);
      const out: number[] = [];
      for (let i = 0; i < n; i++) out.push(lo + ((hi - lo) * i) / (n - 1));
      return out;
    };
    const state: number[] = new Array(N);
    for (let k = 0; k < N; k++) {
      if (pace && (k & 15) === 0) yield* pace.tick();
      const p = st[k];
      if (p.out < spec.kerb + 0.8) {
        state[k] = 2;
        continue;
      }
      let s = 0;
      for (const o of probes(p)) {
        const q = pointAt(p, o);
        const v = pointState(q.x, q.z, p.y);
        if (v === 1) {
          s = 1;
          break;
        }
        if (v === 2) s = 2;
      }
      state[k] = s;
    }

    // Runs of "on" stations (for a closed line, start after a break).
    let start = 0;
    if (closed) {
      const br = state.findIndex((v) => v !== 0);
      if (br < 0) {
        runs.push({ side, rise, secs: st.map((p) => section(p, spec.kerb, p.out)), drop: [false, false], ring: true });
        continue;
      }
      start = br;
    }
    type Span = { a: number; b: number };
    const spans: Span[] = [];
    let cur = -1;
    const total = closed ? N : N;
    for (let i = 0; i <= total; i++) {
      const k = start + i;
      const on = i < total && (closed || k < N) && state[((k % N) + N) % N] === 0;
      if (on && cur < 0) cur = k;
      if (!on && cur >= 0) {
        spans.push({ a: cur, b: k - 1 });
        cur = -1;
      }
    }

    const sideRuns: { run: WalkRun; a: number; b: number }[] = [];
    for (const sp of spans) {
      const secs: WalkSection[] = [];
      // Trimmed start (slanted to the boundary), stations, trimmed end.
      const beforeState = closed || sp.a > 0 ? state[((sp.a - 1) % N + N) % N] : -1;
      const afterState = closed || sp.b < N - 1 ? state[((sp.b + 1) % N + N) % N] : -1;
      if (beforeState > 0) secs.push(trimmed(at(sp.a), at(sp.a - 1)));
      for (let k = sp.a; k <= sp.b; k++) secs.push(section(at(k), spec.kerb, at(k).out));
      if (afterState > 0) secs.push(trimmed(at(sp.b), at(sp.b + 1)));
      let len = 0;
      for (let i = 1; i < secs.length; i++) len += Math.hypot(midX(secs[i]) - midX(secs[i - 1]), midZ(secs[i]) - midZ(secs[i - 1]));
      if (len < minRun || secs.length < 2) continue;
      const run: WalkRun = { side, rise, secs, drop: [beforeState === 1, afterState === 1], ring: false };
      sideRuns.push({ run, a: sp.a, b: sp.b });
      runs.push(run);
    }

    // Zebras across the mouths between consecutive strips.
    for (let i = 0; i < sideRuns.length; i++) {
      const A = sideRuns[i];
      const B = sideRuns[(i + 1) % sideRuns.length];
      if (!closed && i + 1 >= sideRuns.length) break;
      if (A === B && !closed) break;
      if (!A.run.drop[1] || !B.run.drop[0]) continue;
      let allMouth = true;
      let gap = 0;
      for (let k = A.b + 1; ; k++) {
        const kk = ((k % N) + N) % N;
        if (closed ? kk === ((B.a % N) + N) % N : k >= B.a) break;
        if (state[kk] === 2) allMouth = false;
        gap += step;
        if (gap > maxCrossing + step * 2) break;
      }
      const ea = A.run.secs[A.run.secs.length - 1];
      const sb = B.run.secs[0];
      const ax = midX(ea);
      const az = midZ(ea);
      const bx = midX(sb);
      const bz = midZ(sb);
      const L = Math.hypot(bx - ax, bz - az);
      if (!allMouth || L > maxCrossing || L < 2) continue;
      const width = Math.min(3, Math.max(1.6, Math.min(bandW(ea), bandW(sb)) * 0.9));
      zebras.push({ ax, az, ay: ea.y, bx, bz, by: sb.y, width, nx: (ea.nx + sb.nx) / 2, nz: (ea.nz + sb.nz) / 2 });
    }

    function section(p: Station, ki: number, ko: number): WalkSection {
      const a = pointAt(p, ki);
      const b = pointAt(p, ko);
      const { nx, nz } = nrm(p);
      return { ix: a.x, iz: a.z, ox: b.x, oz: b.z, y: spec.level ? spec.level(a.x, a.z, p.y, p.x, p.z) : p.y, nx, nz };
    }
    /** The section at the boundary between station `on` and `off`, each offset trimmed on its own (follows a slanted boundary). */
    function trimmed(on: Station, off: Station): WalkSection {
      const lerpSt = (t: number): Station => {
        const tx = on.tx + (off.tx - on.tx) * t;
        const tz = on.tz + (off.tz - on.tz) * t;
        const l = Math.hypot(tx, tz) || 1;
        return { x: on.x + (off.x - on.x) * t, z: on.z + (off.z - on.z) * t, y: on.y + (off.y - on.y) * t, tx: tx / l, tz: tz / l, s: 0, out: on.out + (off.out - on.out) * t };
      };
      const edge = (o: (p: Station) => number) => {
        let lo = 0;
        let hi = 1;
        const tryAt = (t: number) => {
          const p = lerpSt(t);
          const q = pointAt(p, o(p));
          return pointState(q.x, q.z, p.y) === 0;
        };
        if (tryAt(1)) return 1;
        for (let it = 0; it < 7; it++) {
          const m = (lo + hi) / 2;
          if (tryAt(m)) lo = m;
          else hi = m;
        }
        return lo;
      };
      // Probe just inside the faces (the faces themselves sit on the boundary lines).
      let ti = edge(() => spec.kerb + 0.12);
      let to = edge((p) => p.out - 0.08);
      // The straight end between them must stay clear too (a curved boundary): else cut square at the nearer.
      const pa = lerpSt(ti);
      const pb = lerpSt(to);
      const A = pointAt(pa, spec.kerb + 0.12);
      const B = pointAt(pb, pb.out - 0.08);
      for (const f of [0.25, 0.5, 0.75]) {
        if (pointState(A.x + (B.x - A.x) * f, A.z + (B.z - A.z) * f, pa.y) !== 0) {
          // Square cut where the whole cross-section is clear.
          let lo = 0;
          let hi = Math.min(ti, to);
          const clear = (t: number) => {
            const p = lerpSt(t);
            for (let g = 0; g <= 4; g++) {
              const q = pointAt(p, spec.kerb + 0.12 + (p.out - 0.2 - spec.kerb) * (g / 4));
              if (pointState(q.x, q.z, p.y) !== 0) return false;
            }
            return true;
          };
          if (clear(hi)) lo = hi;
          else
            for (let it = 0; it < 7; it++) {
              const m = (lo + hi) / 2;
              if (clear(m)) lo = m;
              else hi = m;
            }
          ti = to = lo;
          void f;
          break;
        }
      }
      const pi = lerpSt(ti);
      const po = lerpSt(to);
      const a = pointAt(pi, spec.kerb);
      const b = pointAt(po, po.out);
      const { nx, nz } = nrm(lerpSt((ti + to) / 2));
      const y = spec.level ? spec.level(a.x, a.z, pi.y, pi.x, pi.z) : (pi.y + po.y) / 2;
      return { ix: a.x, iz: a.z, ox: b.x, oz: b.z, y, nx, nz };
    }
  }
  return { runs, zebras };
}

const midX = (s: WalkSection) => (s.ix + s.ox) / 2;
const midZ = (s: WalkSection) => (s.iz + s.oz) / 2;
const bandW = (s: WalkSection) => Math.hypot(s.ox - s.ix, s.oz - s.iz);

export type WalkColours = { top: string; kerb: string; skirt?: string; tactile?: string };

/**
 * Triangles of one strip: kerbstone band + pavement top, kerb face (down
 * past the gutter / shoulder), back skirt down to the ground, end caps.
 * Dropped kerbs ramp the kerb edge down to the road over the last ~1.6 m.
 */
export function emitSidewalk(run: WalkRun, quad: QuadSink, ground: (x: number, z: number) => number, c: WalkColours) {
  const S = run.secs;
  const n = S.length;
  if (n < 2) return;
  const KERB_W = 0.28;
  const dist: number[] = [0];
  for (let i = 1; i < n; i++) dist.push(dist[i - 1] + Math.hypot(midX(S[i]) - midX(S[i - 1]), midZ(S[i]) - midZ(S[i - 1])));
  const L = dist[n - 1];
  const kerbRise = (i: number) => {
    let r = run.rise;
    if (run.drop[0]) r = Math.min(r, 0.02 + (run.rise - 0.02) * Math.min(1, dist[i] / DROP_LEN));
    if (run.drop[1]) r = Math.min(r, 0.02 + (run.rise - 0.02) * Math.min(1, (L - dist[i]) / DROP_LEN));
    return r;
  };
  const tactile = (i: number) => (run.drop[0] && dist[i] < DROP_LEN * 0.8) || (run.drop[1] && L - dist[i] < DROP_LEN * 0.8);
  type P = { k: V3; kb: V3; band: V3; o: V3; ob: V3 };
  const prof = (i: number): P => {
    const s = S[i];
    const w = bandW(s) || 1;
    const ux = (s.ox - s.ix) / w;
    const uz = (s.oz - s.iz) / w;
    const kr = kerbRise(i);
    const kw = Math.min(KERB_W, w * 0.3);
    // The kerbstone band ramps with the dropped kerb; the pavement behind meets it.
    const bandRise = Math.max(kr, Math.min(run.rise, kr + 0.04));
    const g = ground(s.ox, s.oz);
    return {
      k: [s.ix, s.y + kr, s.iz],
      kb: [s.ix, s.y - 0.45, s.iz],
      band: [s.ix + ux * kw, s.y + bandRise, s.iz + uz * kw],
      // Where the ground behind stands higher than the pavement, the back edge rises to meet it (never buried).
      o: [s.ox, Math.max(s.y + run.rise, g + 0.08), s.oz],
      ob: [s.ox, Math.min(g - 0.3, s.y - 0.45), s.oz],
    };
  };
  const P = S.map((_, i) => prof(i));
  const pairs = run.ring ? n : n - 1;
  for (let i = 0; i < pairs; i++) {
    const j = (i + 1) % n;
    const a = P[i];
    const b = P[j];
    const up: V3 = [0, 1, 0];
    const nA = S[i];
    const out: V3 = [nA.nx, 0, nA.nz];
    const inward: V3 = [-nA.nx, 0, -nA.nz];
    oriented(quad, a.k, b.k, b.band, a.band, up, c.kerb);
    oriented(quad, a.band, b.band, b.o, a.o, up, tactile(i) && tactile(j) && c.tactile ? c.tactile : c.top);
    oriented(quad, a.kb, b.kb, b.k, a.k, inward, c.kerb);
    oriented(quad, a.o, b.o, b.ob, a.ob, out, c.skirt ?? c.kerb);
  }
  if (!run.ring) {
    // End caps (the cross-section polygon), facing out of the strip's ends.
    for (const [i, j, e] of [
      [0, 1, 0],
      [n - 1, n - 2, 1],
    ]) {
      if (run.open?.[e]) continue;
      const a = P[i];
      const tx = midX(S[i]) - midX(S[j]);
      const tz = midZ(S[i]) - midZ(S[j]);
      const f: V3 = [tx, 0, tz];
      oriented(quad, a.kb, a.k, a.band, a.ob, f, c.kerb);
      oriented(quad, a.band, a.o, a.ob, a.ob, f, c.kerb);
    }
  }
}

/** Zebra stripes across a mouth (painted `lift` m over the surface `surfaceY`, else over the ends' road level). */
export function emitZebra(z: Zebra, quad: QuadSink, surfaceY?: (x: number, z: number) => number | null, colour = "#f4f2ec", lift = 0.025) {
  const L = Math.hypot(z.bx - z.ax, z.bz - z.az);
  if (L < 1) return;
  const ux = (z.bx - z.ax) / L;
  const uz = (z.bz - z.az) / L;
  // Stripes run across the walking line (along the crossed road's traffic).
  const vx = -uz;
  const vz = ux;
  const BAR = 0.5;
  const PITCH = 1.0;
  const count = Math.floor((L - 0.6) / PITCH);
  if (count < 1) return;
  const start = (L - (count - 1) * PITCH - BAR) / 2;
  const h = z.width / 2;
  for (let i = 0; i < count; i++) {
    const s0 = start + i * PITCH;
    const s1 = s0 + BAR;
    const pt = (s: number, v: number): V3 => {
      const x = z.ax + ux * s + vx * v;
      const zz = z.az + uz * s + vz * v;
      // Never under the level of the kerbs either side (a lane's line can run lower than the junction's surface).
      const ends = z.ay + ((z.by - z.ay) * s) / L;
      const base = Math.max(surfaceY?.(x, zz) ?? ends, ends);
      return [x, base + lift, zz];
    };
    oriented(quad, pt(s0, -h), pt(s1, -h), pt(s1, h), pt(s0, h), [0, 1, 0], colour);
  }
}

/** Quad wound so its face normal points along `want`. */
function oriented(quad: QuadSink, a: V3, b: V3, c: V3, d: V3, want: V3, colour: string) {
  // Normal of the quad (Newell's method, robust for slightly non-planar quads).
  const P = [a, b, c, d];
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < 4; i++) {
    const p = P[i];
    const q = P[(i + 1) % 4];
    nx += (p[1] - q[1]) * (p[2] + q[2]);
    ny += (p[2] - q[2]) * (p[0] + q[0]);
    nz += (p[0] - q[0]) * (p[1] + q[1]);
  }
  if (nx * nx + ny * ny + nz * nz < 1e-10) return;
  if (nx * want[0] + ny * want[1] + nz * want[2] >= 0) quad(a, b, c, d, colour);
  else quad(d, c, b, a, colour);
}

/**
 * Nearest-line lookup over a set of polylines (2D, uniform grid of segments):
 * distance to each line's centreline and its level there. Used by the town
 * kits for "inside another carriageway / pavement band" tests.
 */
export class LineIndex {
  private cell: number;
  private grid = new Map<number, number[]>();
  private ax: number[] = [];
  private az: number[] = [];
  private bx: number[] = [];
  private bz: number[] = [];
  private ay: number[] = [];
  private by: number[] = [];
  private owner: number[] = [];
  private seen = new Int32Array(0);
  private stamp = 0;
  private maxOwner = 0;

  constructor(cell = 16) {
    this.cell = cell;
  }

  /** Add a polyline as line `id` (≥ 0). */
  add(id: number, xs: ArrayLike<number>, zs: ArrayLike<number>, ys?: ArrayLike<number>) {
    for (let i = 0; i + 1 < xs.length; i++) {
      const k = this.ax.length;
      this.ax.push(xs[i]);
      this.az.push(zs[i]);
      this.bx.push(xs[i + 1]);
      this.bz.push(zs[i + 1]);
      this.ay.push(ys ? ys[i] : 0);
      this.by.push(ys ? ys[i + 1] : 0);
      this.owner.push(id);
      if (id > this.maxOwner) this.maxOwner = id;
      const C = this.cell;
      const i0 = Math.floor(Math.min(xs[i], xs[i + 1]) / C);
      const i1 = Math.floor(Math.max(xs[i], xs[i + 1]) / C);
      const j0 = Math.floor(Math.min(zs[i], zs[i + 1]) / C);
      const j1 = Math.floor(Math.max(zs[i], zs[i + 1]) / C);
      for (let a = i0; a <= i1; a++)
        for (let b = j0; b <= j1; b++) {
          const key = a * 100003 + b;
          let l = this.grid.get(key);
          if (!l) this.grid.set(key, (l = []));
          l.push(k);
        }
    }
  }

  private bestD = new Float64Array(0);
  private bestT = new Float64Array(0);
  private bestK = new Int32Array(0);
  private bestStamp = new Int32Array(0);
  private touched: number[] = [];

  /**
   * Each line within `r` of (x, z): calls `fn(id, distance, level, px, pz)`
   * once per line, with its nearest point.
   */
  near(x: number, z: number, r: number, fn: (id: number, d: number, y: number, px: number, pz: number) => void) {
    const nSeg = this.ax.length;
    if (this.seen.length < nSeg) this.seen = new Int32Array(nSeg + 1024);
    if (this.bestStamp.length === 0 || this.bestStamp.length <= this.maxOwner) {
      const m = this.maxOwner + 64;
      this.bestD = new Float64Array(m);
      this.bestT = new Float64Array(m);
      this.bestK = new Int32Array(m);
      this.bestStamp = new Int32Array(m);
    }
    this.stamp++;
    const stamp = this.stamp;
    const touched = this.touched;
    touched.length = 0;
    const C = this.cell;
    const r2 = r * r;
    const a0 = Math.floor((x - r) / C);
    const a1 = Math.floor((x + r) / C);
    const b0 = Math.floor((z - r) / C);
    const b1 = Math.floor((z + r) / C);
    for (let a = a0; a <= a1; a++)
      for (let b = b0; b <= b1; b++) {
        const l = this.grid.get(a * 100003 + b);
        if (!l) continue;
        for (let q = 0; q < l.length; q++) {
          const k = l[q];
          if (this.seen[k] === stamp) continue;
          this.seen[k] = stamp;
          const ax = this.ax[k];
          const az = this.az[k];
          const dx = this.bx[k] - ax;
          const dz = this.bz[k] - az;
          const L2 = dx * dx + dz * dz || 1;
          let t = ((x - ax) * dx + (z - az) * dz) / L2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = x - ax - dx * t;
          const ez = z - az - dz * t;
          const d2 = ex * ex + ez * ez;
          if (d2 > r2) continue;
          const id = this.owner[k];
          if (this.bestStamp[id] !== stamp) {
            this.bestStamp[id] = stamp;
            this.bestD[id] = d2;
            this.bestT[id] = t;
            this.bestK[id] = k;
            touched.push(id);
          } else if (d2 < this.bestD[id]) {
            this.bestD[id] = d2;
            this.bestT[id] = t;
            this.bestK[id] = k;
          }
        }
      }
    // (Copy: `fn` may query again.)
    const ids = touched.slice();
    const res = ids.map((id) => [id, this.bestD[id], this.bestT[id], this.bestK[id]]);
    for (const [id, d2, t, k] of res) {
      fn(id, Math.sqrt(d2), this.ay[k] + (this.by[k] - this.ay[k]) * t, this.ax[k] + (this.bx[k] - this.ax[k]) * t, this.az[k] + (this.bz[k] - this.az[k]) * t);
    }
  }

  /** Line `id`'s nearest point within `r` of (x, z) (null if none). */
  nearest(id: number, x: number, z: number, r: number): { d: number; y: number; x: number; z: number } | null {
    let out: { d: number; y: number; x: number; z: number } | null = null;
    this.near(x, z, r, (i, d, y, px, pz) => {
      if (i === id) out = { d, y, x: px, z: pz };
    });
    return out;
  }
}

/** A zebra moved `d` m away from the road it runs beside, `width` wide (clear of a give-way line at the mouth). */
export function setBack(z: Zebra, d: number, width = z.width): Zebra {
  return { ...z, ax: z.ax + z.nx * d, az: z.az + z.nz * d, bx: z.bx + z.nx * d, bz: z.bz + z.nz * d, width };
}
