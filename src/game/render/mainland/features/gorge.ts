import * as THREE from "three";
import { mainlandHeight, riverAt, riverPoint, riverWaterAt } from "../../../world/mainland";
import { GORGE, gorgeRidge, gorgeWall } from "../../../world/terrain/features";
import { bakedMaterial, pbox } from "../../props/kit";
import type { KitBuild, SiteContext } from "../types";
import { Builder, Facets, hashN, kitOf, Pacer, type Frame, type P3 } from "./common";
import { runSteps, type KitSteps } from "../steps";

/**
 * Cadence Gorge: the river's limestone slot through the ridge north of the
 * market town (terrain: world/terrain/features.ts). The kit dresses it:
 *  - layered limestone cliff faces on both walls (faceted, strata bands);
 *  - a stone parapet on the river side of the valley road's ledge;
 *  - a short rock tunnel through a spur (masonry portals, lamps inside);
 *  - a rock gallery: roof on arched piers, open to the river.
 * Two or three merged meshes per piece.
 */

export type GorgeSpec = {
  /** Valley road frames through the gorge (y = road surface), in edge order. */
  road: Frame[];
  /** Road half width (m). */
  half: number;
  /** Tunnel and gallery: frames over their length. */
  tunnel: Frame[];
  gallery: Frame[];
};

const LIME = ["#efe5cc", "#e2d6ba", "#d6cab0", "#ece0c4", "#c9bea6"];
const STAIN = "#cdb48c";
const ROCK_IN = "#7c7468";

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
/** A centred stone block with local x along `ax`, y along `ay` (z = x × y), at `c`. */
function block(b: Builder, w: number, h: number, d: number, hex: string, c: P3, ax: [number, number, number], ay: [number, number, number]) {
  const g = pbox(w, h, d, hex, 0, -h / 2, 0);
  _x.set(ax[0], ax[1], ax[2]).normalize();
  _y.set(ay[0], ay[1], ay[2]).normalize();
  _z.crossVectors(_x, _y).normalize();
  _m.makeBasis(_x, _y, _z).setPosition(c.x, c.y, c.z);
  g.applyMatrix4(_m);
  b.stone(g, 1);
}

/** +1 if the river is on the frame's right, else −1. */
function riverSide(f: Frame) {
  const r = riverAt(f.x, f.z, 200);
  if (!r) return 1;
  return (r.x - f.x) * f.rx + (r.z - f.z) * f.rz > 0 ? 1 : -1;
}

/** Local road-frame point: u across (+ towards the river), v up. */
function lp(f: Frame, side: number, u: number, v: number): P3 {
  return { x: f.x + f.rx * u * side, y: f.y + v, z: f.z + f.rz * u * side };
}

// ---------------------------------------------------------------------------
// Cliff faces
// ---------------------------------------------------------------------------

/** Inverse of smoothstep on [0, 1] (bisection). */
function invSmooth(q: number) {
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 18; k += 1) {
    const m = (lo + hi) / 2;
    if (m * m * (3 - 2 * m) < q) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/**
 * Both walls, as columns of points every 4 m along the river. The valley road
 * grades a cutting either side of itself (world/traffic.ts `carve`), which
 * would shave the east wall (beside the road) into a bank — so on that side
 * the wall is all mesh: a sheer face from the ledge to the ridge's natural
 * top, plus a limestone "lid" back over the carved bank to where the ground is
 * untouched again. The west wall stands just proud of its terrain.
 */
const LID_ROCK = new THREE.Color("#cfc6b0");

function* cliffFaces(ctx: SiteContext, f: Facets, pace: Pacer): KitSteps<void> {
  const tA = GORGE.t0 - 260;
  const tB = GORGE.t1 + 260;
  const step = 4;
  const col = new THREE.Color();
  const karst = new THREE.Color();
  for (const east of [true, false]) {
    const side = east ? 1 : -1;
    let prev: { pts: P3[]; face: number } | null = null;
    for (let t = tA; t <= tB; t += step) {
      yield* pace.tick();
      const p = riverPoint(t);
      const nx = p.tz * side;
      const nz = -p.tx * side;
      const at = (d: number) => ({ x: p.x + nx * d, z: p.z + nz * d });
      const ws = gorgeWall(t, east);
      const water = riverWaterAt(t);
      const ledge = water + (east ? GORGE.ledge : 2.2);
      const T = at(ws + 9.5);
      const top = mainlandHeight(T.x, T.z);
      const m = gorgeRidge(T.x, T.z);
      const H = top - ledge;
      let cur: { pts: P3[]; face: number } | null = null;
      if (m > 0.12 && H > 3) {
        const pts: P3[] = [];
        const rows = Math.max(2, Math.round(H / 4.2));
        const B = at(ws - 1);
        const base = Math.min(ledge, ctx.heightAt(B.x, B.z)) - 1.2;
        for (let k = 0; k <= rows; k += 1) {
          const q = k / rows;
          const jag = k > 0 && k < rows ? 1.3 * Math.max(0, hashN(t * 0.37, k * 1.7 + side)) : 0;
          // East: a sheer, slightly battered face. West: follow the terrain's S-profile, stood ~1.6 m proud of it.
          const d = east ? ws + 1.5 + 3.5 * q - jag : ws + 9 * invSmooth(q) - 1.6 - jag - (k === 0 ? 0.6 : 0);
          const P = at(d);
          const y = base + (top + 0.25 - base) * q + (k > 0 && k < rows ? hashN(t, k) * 0.6 : 0);
          pts.push({ x: P.x, y, z: P.z });
        }
        const face = pts.length;
        if (east) {
          // Lid over the carved bank, out to where the road's cutting ends.
          const outer = GORGE.roadLat + 60;
          const n = Math.max(1, Math.ceil((outer - (ws + 5)) / 8));
          for (let k = 1; k <= n; k += 1) {
            const d = ws + 5 + ((outer - (ws + 5)) * k) / n;
            const P = at(d);
            const y = k === n ? ctx.heightAt(P.x, P.z) + 0.04 : Math.max(mainlandHeight(P.x, P.z), ctx.heightAt(P.x, P.z)) + 0.14;
            pts.push({ x: P.x, y, z: P.z });
          }
        }
        cur = { pts, face };
      }
      if (prev && cur && prev.face === cur.face && prev.pts.length === cur.pts.length) {
        const a = prev.pts;
        const b = cur.pts;
        for (let k = 0; k + 1 < a.length; k += 1) {
          if (k + 1 < cur.face) {
            const band = Math.floor((a[k].y + b[k].y) / 2 / 4.2 + hashN(Math.round(t / 40), 3) * 0.5);
            col.set(LIME[((band % LIME.length) + LIME.length) % LIME.length]);
            if (hashN(t * 0.11, k * 3.1) > 0.72) col.lerp(new THREE.Color(STAIN), 0.5);
          } else {
            // Limestone pavement at the brink, fading into turf (smooth, low-frequency patches).
            const q = (k - cur.face + 1) / Math.max(1, a.length - cur.face);
            const patch = 0.5 + 0.5 * Math.sin(t * 0.021 + k * 0.9) * Math.cos(t * 0.013 - k * 0.5);
            const rock = Math.max(0, Math.min(1, (0.3 - q) * 3.2 + (patch - 0.5) * 0.7));
            karst.set("#86c24e").lerp(LID_ROCK, rock);
            col.copy(karst);
          }
          // Wound so faces look at the river (and up, for the lid).
          if (east) f.quad(a[k], b[k], b[k + 1], a[k + 1], col);
          else f.quad(a[k], a[k + 1], b[k + 1], b[k], col);
        }
      } else if (prev && cur) {
        const n = Math.min(prev.face, cur.face);
        const a = resampleCol(prev.pts.slice(0, prev.face), n);
        const b = resampleCol(cur.pts.slice(0, cur.face), n);
        for (let k = 0; k + 1 < n; k += 1) {
          col.set(LIME[k % LIME.length]);
          if (east) f.quad(a[k], b[k], b[k + 1], a[k + 1], col);
          else f.quad(a[k], a[k + 1], b[k + 1], b[k], col);
        }
        if (east) {
          // Lids of differing row counts: join the outer parts by resampling too.
          const la = resampleCol(prev.pts.slice(prev.face - 1), 6);
          const lb = resampleCol(cur.pts.slice(cur.face - 1), 6);
          for (let k = 0; k + 1 < 6; k += 1) f.quad(la[k], lb[k], lb[k + 1], la[k + 1], k < 2 ? LID_ROCK : "#86c24e");
        }
      }
      prev = cur;
    }
  }
}

function resampleCol(c: P3[], n: number): P3[] {
  if (c.length === n) return c;
  const out: P3[] = [];
  for (let k = 0; k < n; k += 1) {
    const f = (k / (n - 1)) * (c.length - 1);
    const i = Math.min(c.length - 2, Math.floor(f));
    const t = f - i;
    out.push({ x: c[i].x + (c[i + 1].x - c[i].x) * t, y: c[i].y + (c[i + 1].y - c[i].y) * t, z: c[i].z + (c[i + 1].z - c[i].z) * t });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Parapet
// ---------------------------------------------------------------------------

function* parapet(b: Builder, spec: GorgeSpec, skip: (s: number) => boolean, pace: Pacer): KitSteps<void> {
  const off = spec.half + 0.55;
  let acc = 0;
  for (let i = 0; i + 1 < spec.road.length; i += 1) {
    yield* pace.tick();
    const f = spec.road[i];
    const g = spec.road[i + 1];
    acc += Math.hypot(g.x - f.x, g.z - f.z);
    if (acc < 2.8) continue;
    acc = 0;
    if (skip(f.s)) continue;
    const side = riverSide(f);
    const a = lp(f, side, off, 0);
    const len = 2.5;
    const geo = pbox(len, 0.9, 0.5, hashN(f.s, 1) > 0.5 ? "#d9cdb2" : "#cdc1a6", 0, -0.25, 0);
    // Coping stone.
    const cap = pbox(len + 0.08, 0.14, 0.62, "#ece3cf", 0, 0.65, 0);
    for (const part of [geo, cap]) {
      part.rotateY(Math.atan2(f.tx, f.tz) + Math.PI / 2);
      part.translate(a.x, a.y, a.z);
      b.stone(part, 1);
    }
  }
}

// ---------------------------------------------------------------------------
// Tunnel
// ---------------------------------------------------------------------------

const BORE_R = 5.2;
const BORE_SPRING = 2.3;

/** Bore outline (u, v) from the river-side foot, over the crown, to the cliff-side foot. */
function boreRing(): [number, number][] {
  const out: [number, number][] = [
    [BORE_R, -0.2],
    [BORE_R, BORE_SPRING],
  ];
  for (let k = 1; k < 10; k += 1) {
    const a = (k / 10) * Math.PI;
    out.push([Math.cos(a) * BORE_R, BORE_SPRING + Math.sin(a) * BORE_R]);
  }
  out.push([-BORE_R, BORE_SPRING], [-BORE_R, -0.2]);
  return out;
}

/** Rock mass outline (u, v), river side (+u) foot round to the cliff-side foot; `k` jitters it per frame. */
function rockRing(s: number, n: number): [number, number][] {
  const base: [number, number][] = [
    [8.5, -7],
    [10.5, 2],
    [10, 7.5],
    [7, 11.5],
    [3, 13.5],
    [-2, 14.5],
    [-7, 15],
    [-11.5, 14],
    [-15, 11],
    [-17.5, 6],
    [-17, 1],
    [-12, -0.4],
    [-6.2, -0.3],
  ];
  return base.slice(0, n).map(([u, v], k) => [u + hashN(s * 0.21, k) * (k === 0 ? 0.5 : 1.4), v + hashN(s * 0.17, k + 9) * (k === 0 ? 0.3 : 1.1)]);
}

function* tunnel(b: Builder, rock: Facets, inner: Facets, frames: Frame[], half: number, pace: Pacer): KitSteps<void> {
  if (frames.length < 4) return;
  const side = riverSide(frames[Math.floor(frames.length / 2)]);
  const bore = boreRing();
  const NR = 13;
  const rings = frames.map((f) => rockRing(Math.round(f.s), NR));
  const ringCol = (k: number) => (k % 3 === 0 ? "#b8ad98" : k % 3 === 1 ? "#a89f8d" : "#c6bba5");
  // Outer rock skin, inner bore.
  for (let i = 0; i + 1 < frames.length; i += 1) {
    yield* pace.tick();
    const f = frames[i];
    const g = frames[i + 1];
    for (let k = 0; k + 1 < NR; k += 1) {
      yield* pace.tick();
      const [u0, v0] = rings[i][k];
      const [u1, v1] = rings[i][k + 1];
      const [u2, v2] = rings[i + 1][k + 1];
      const [u3, v3] = rings[i + 1][k];
      rock.quad(lp(f, side, u0, v0), lp(g, side, u3, v3), lp(g, side, u2, v2), lp(f, side, u1, v1), ringCol(k + i));
    }
    for (let k = 0; k + 1 < bore.length; k += 1) {
      yield* pace.tick();
      const [u0, v0] = bore[k];
      const [u1, v1] = bore[k + 1];
      inner.quad(lp(f, side, u0, v0), lp(f, side, u1, v1), lp(g, side, u1, v1), lp(g, side, u0, v0), k % 2 ? "#6f685d" : ROCK_IN);
    }
  }
  // Portal caps: zip the bore to the rock outline at both ends.
  for (const [fi, ring, flip] of [
    [0, rings[0], false],
    [frames.length - 1, rings[rings.length - 1], true],
  ] as const) {
    const f = frames[fi];
    const n = Math.max(bore.length, ring.length);
    const at = (arr: [number, number][], q: number) => {
      const x = q * (arr.length - 1);
      const i = Math.min(arr.length - 2, Math.floor(x));
      const t = x - i;
      return [arr[i][0] + (arr[i + 1][0] - arr[i][0]) * t, arr[i][1] + (arr[i + 1][1] - arr[i][1]) * t] as [number, number];
    };
    for (let k = 0; k + 1 < n; k += 1) {
      yield* pace.tick();
      const q0 = k / (n - 1);
      const q1 = (k + 1) / (n - 1);
      const a = at(bore, q0);
      const bb = at(bore, q1);
      const c = at(ring, q1);
      const d = at(ring, q0);
      const P = [lp(f, side, a[0], a[1]), lp(f, side, bb[0], bb[1]), lp(f, side, c[0], c[1]), lp(f, side, d[0], d[1])];
      if (flip) rock.quad(P[0], P[1], P[2], P[3], "#b3a994");
      else rock.quad(P[0], P[3], P[2], P[1], "#b3a994");
    }
    // Masonry portal: voussoirs round the arch, a keystone and two jambs.
    const dir = flip ? 1 : -1;
    const fx = f.x + f.tx * dir * 0.35;
    const fz = f.z + f.tz * dir * 0.35;
    const yaw = Math.atan2(f.tx, f.tz);
    for (let k = 0; k <= 12; k += 1) {
      yield* pace.tick();
      const a = (k / 12) * Math.PI;
      const ru = Math.cos(a) * side;
      const rv = Math.sin(a);
      const c = { x: fx + f.rx * ru * (BORE_R + 0.5), y: f.y + BORE_SPRING + rv * (BORE_R + 0.5), z: fz + f.rz * ru * (BORE_R + 0.5) };
      // Tangent of the ring (in the portal plane) and its radial direction.
      const tan: [number, number, number] = [-Math.sin(a) * side * f.rx, Math.cos(a), -Math.sin(a) * side * f.rz];
      const rad: [number, number, number] = [ru * f.rx, rv, ru * f.rz];
      block(b, 1.2, k === 6 ? 1.5 : 1.05, 1.1, k === 6 ? "#efe6d2" : k % 2 ? "#d8ccb3" : "#e4d9c2", c, tan, rad);
    }
    for (const s of [-1, 1]) {
      yield* pace.tick();
      const g = pbox(1.25, BORE_SPRING + 0.4, 1.1, "#d8ccb3", 0, -0.4, 0);
      g.rotateY(yaw);
      g.translate(fx + f.rx * s * (BORE_R + 0.45), f.y, fz + f.rz * s * (BORE_R + 0.45));
      b.stone(g, 1);
    }
  }
  // Lamps along the crown.
  for (let i = 2; i < frames.length - 2; i += 5) {
    yield* pace.tick();
    const f = frames[i];
    const g = pbox(0.5, 0.18, 1.6, "#ffe9a8", 0, 0, 0);
    g.rotateY(Math.atan2(f.tx, f.tz));
    g.translate(f.x, f.y + BORE_SPRING + BORE_R - 0.35, f.z);
    b.glow(g);
  }
  void half;
}

// ---------------------------------------------------------------------------
// Gallery
// ---------------------------------------------------------------------------

const ROOF = 6.9;

function* gallery(b: Builder, rock: Facets, frames: Frame[], half: number, pace: Pacer): KitSteps<void> {
  if (frames.length < 4) return;
  const side = riverSide(frames[Math.floor(frames.length / 2)]);
  const outer = half + 1.4; // pier line (river side)
  const back = -(half + 7.5); // into the cliff
  const yawOf = (f: Frame) => Math.atan2(f.tx, f.tz);
  // Roof slab (a lofted box) and the rock overburden above it.
  for (let i = 0; i + 1 < frames.length; i += 1) {
    yield* pace.tick();
    const f = frames[i];
    const g = frames[i + 1];
    const slab: [number, number][] = [
      [outer + 0.9, ROOF],
      [outer + 0.9, ROOF + 1.1],
      [back, ROOF + 1.1],
    ];
    rock.quad(
      lp(f, side, slab[0][0], slab[0][1]),
      lp(f, side, slab[1][0], slab[1][1]),
      lp(g, side, slab[1][0], slab[1][1]),
      lp(g, side, slab[0][0], slab[0][1]),
      "#d6ccb6",
    );
    // Soffit (ceiling) facing down.
    rock.quad(lp(f, side, back, ROOF), lp(f, side, outer + 0.9, ROOF), lp(g, side, outer + 0.9, ROOF), lp(g, side, back, ROOF), "#8c8476");
    // Overburden: lumpy rock from the roof's lip up and back into the cliff.
    const ring: [number, number][] = [
      [outer + 0.9, ROOF + 1.1],
      [outer - 0.5, ROOF + 3.2 + hashN(f.s, 1) * 0.8],
      [outer - 4, ROOF + 6 + hashN(f.s, 2) * 1.2],
      [0, ROOF + 9 + hashN(f.s, 3) * 1.5],
      [back + 1, ROOF + 13 + hashN(f.s, 4) * 2],
      [back - 4, ROOF + 18],
    ];
    const ring2: [number, number][] = ring.map(([u, v], k) => [u, k === 0 ? v : v + (hashN(g.s, k) - hashN(f.s, k)) * 0.5]);
    for (let k = 0; k + 1 < ring.length; k += 1) {
      yield* pace.tick();
      const col = k % 2 ? "#c4b9a2" : "#d3c8b0";
      rock.quad(
        lp(f, side, ring[k][0], ring[k][1]),
        lp(g, side, ring2[k][0], ring2[k][1]),
        lp(g, side, ring2[k + 1][0], ring2[k + 1][1]),
        lp(f, side, ring[k + 1][0], ring[k + 1][1]),
        col,
      );
    }
  }
  // Piers + arches on the river side every ~6 m.
  let last = -Infinity;
  const piers: Frame[] = [];
  for (const f of frames) {
    yield* pace.tick();
    if (f.s - last < 6 && Math.abs(f.s - last) < 6) continue;
    last = f.s;
    piers.push(f);
  }
  for (const f of piers) {
    yield* pace.tick();
    const p = lp(f, side, outer, 0);
    const g = pbox(1.0, ROOF + 0.2, 1.1, "#ddd2bb", 0, -0.4, 0);
    g.rotateY(yawOf(f));
    g.translate(p.x, p.y, p.z);
    b.stone(g, 1);
  }
  for (let k = 0; k + 1 < piers.length; k += 1) {
    yield* pace.tick();
    const a = piers[k];
    const c = piers[k + 1];
    const span = Math.hypot(c.x - a.x, c.z - a.z) - 1.0;
    if (span < 1) continue;
    const r = span / 2;
    const spring = ROOF - r - 0.15;
    const tx = (c.x - a.x) / (span + 1);
    const tz = (c.z - a.z) / (span + 1);
    const mx = (a.x + c.x) / 2 + a.rx * side * outer;
    const mz = (a.z + c.z) / 2 + a.rz * side * outer;
    const my = (a.y + c.y) / 2;
    for (let j = 1; j < 8; j += 1) {
      yield* pace.tick();
      const ang = (Math.PI * j) / 8;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const c3 = { x: mx - tx * ca * (r + 0.47), y: my + spring + sa * (r + 0.47), z: mz - tz * ca * (r + 0.47) };
      block(b, 0.62, 0.95, 1.05, j % 2 ? "#e6dcc6" : "#d4c9b1", c3, [tx * sa, ca, tz * sa], [-tx * ca, sa, -tz * ca]);
    }
    // Spandrel fill above the arch up to the roof.
    const mid = { ...a, x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, z: (a.z + c.z) / 2 };
    const fill = pbox(span + 1.0, 0.9, 0.9, "#ddd2bb", 0, 0, 0);
    fill.rotateY(Math.atan2(c.x - a.x, c.z - a.z) + Math.PI / 2);
    const q = lp(mid, side, outer, ROOF - 0.75);
    fill.translate(q.x, q.y, q.z);
    b.stone(fill, 1);
  }
  // Lamps under the roof.
  for (let i = 2; i < frames.length - 2; i += 6) {
    yield* pace.tick();
    const f = frames[i];
    const p = lp(f, side, -half + 0.5, ROOF - 0.25);
    const g = pbox(0.45, 0.18, 1.4, "#ffe9a8", 0, 0, 0);
    g.rotateY(yawOf(f));
    g.translate(p.x, p.y, p.z);
    b.glow(g);
  }
}

// ---------------------------------------------------------------------------

export function buildGorge(ctx: SiteContext, spec: GorgeSpec): KitBuild {
  return runSteps(gorgeSteps(ctx, spec));
}

/** `buildGorge`, sliced (KitSteps): yields every ~2 ms of work. */
export function* gorgeSteps(ctx: SiteContext, spec: GorgeSpec): KitSteps<KitBuild> {
  const pace = new Pacer();
  const root = new THREE.Group();
  root.name = "cadence-gorge";
  const b = new Builder();
  const cliff = new Facets();
  const rock = new Facets();
  const inner = new Facets();
  yield* cliffFaces(ctx, cliff, pace);
  yield* pace.tick();
  const t0 = spec.tunnel[0]?.s ?? 0;
  const t1 = spec.tunnel[spec.tunnel.length - 1]?.s ?? 0;
  const g0 = spec.gallery[0]?.s ?? 0;
  const g1 = spec.gallery[spec.gallery.length - 1]?.s ?? 0;
  const lo = (a: number, c: number) => Math.min(a, c);
  const hi = (a: number, c: number) => Math.max(a, c);
  yield* parapet(b, spec, (s) => (s > lo(t0, t1) - 2 && s < hi(t0, t1) + 2) || (s > lo(g0, g1) - 1 && s < hi(g0, g1) + 1), pace);
  yield* pace.tick();
  yield* tunnel(b, rock, inner, spec.tunnel, spec.half, pace);
  yield* pace.tick();
  yield* gallery(b, rock, spec.gallery, spec.half, pace);
  for (const f of [cliff, rock]) {
    if (f.empty) continue;
    yield;
    const m = new THREE.Mesh(yield* f.geometrySteps(), bakedMaterial());
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  }
  if (!inner.empty) {
    yield;
    const m = new THREE.Mesh(yield* inner.geometrySteps(), bakedMaterial());
    m.receiveShadow = true;
    root.add(m);
  }
  yield;
  yield* b.buildSteps(root);
  return kitOf(root);
}
