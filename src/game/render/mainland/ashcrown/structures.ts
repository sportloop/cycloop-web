import * as THREE from "three";
import type { World } from "../../../world/island";
import { mainlandPadded } from "../../../world/mainland";
import { ASHCROWN_ROADS } from "../../../world/roads/ashcrown";
import { snowCover } from "../../../world/snow";
import { FORCE, ashcrownWater } from "../../../world/terrain/ashcrown";
import { faceted, paintBy } from "../../props/countryside-geo";
import { bakedMaterial, pbox } from "../../props/kit";
import type { MainlandKitFactory } from "../../mainlandKits";
import { bridgeName } from "../../roadBridges";
import { Builder, Facets, kitOf, Pacer, type Frame, type P3 } from "../features/common";
import { riverWaterMaterial, tickRiverTime } from "../river/materials";
import { buildBridge } from "../river/bridges";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { sampleAsh, type AshPath, type AshSpan } from "./path";
import { ASH } from "./props";
import { ridgeTunnelSteps } from "./tunnel";

/**
 * Mount Ashcrown's structures on the climb (world/roads/ashcrownPlan.ts spans):
 *  - the Ridge Tunnel (tunnel.ts): a lined, lamp-lit bore with walkways,
 *    window galleries out over the valley, masonry portals;
 *  - Ashfall Bridge over the torrent's gorge (the river kit's stone arch);
 *  - the Ravine Arch: one big masonry arch springing from the ravine's walls,
 *    open spandrels, parapets;
 *  - the Ashfall torrent: the stream down to the lip of the Ashfall Force
 *    and from its plunge pool on down the gorge under the bridges to
 *    Ashfall Tarn (the Force itself, its pool and bridge: falls.ts).
 */

/** Edges of the chain carrying a tunnel / named bridge. */
function chainEdges(world: World) {
  const ids = world.roads.chains.get(ASHCROWN_ROADS.chain) ?? [];
  return ids.map((id) => world.roads.edge(id)!).filter(Boolean);
}

/** Local point: u across (+ = `side`), v up from the frame's road surface. */
const lp = (f: Frame, side: number, u: number, v: number): P3 => ({ x: f.x + f.rx * u * side, y: f.y + v, z: f.z + f.rz * u * side });

// ---------------------------------------------------------------------------
// The Ravine Arch
// ---------------------------------------------------------------------------

/** One masonry arch springing from a gap's walls (the Ravine Arch; also the bridge under the Ashfall Force, falls.ts). */
export function* ravineArchSteps(ctx: SiteContext, line: { xs: ArrayLike<number>; ys: ArrayLike<number>; zs: ArrayLike<number>; count: number; step: number }, half: number, name = "ashcrown-ravine-arch"): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = name;
  const pace = new Pacer(1);
  const b = new Builder();
  const n = line.count;
  const x0 = line.xs[0];
  const z0 = line.zs[0];
  const dx = line.xs[n - 1] - x0;
  const dz = line.zs[n - 1] - z0;
  const L = Math.hypot(dx, dz);
  const tx = dx / L;
  const tz = dz / L;
  const deck = (t: number) => {
    const f = Math.max(0, Math.min(n - 1, (t / L) * (n - 1)));
    const i = Math.min(n - 2, Math.floor(f));
    return line.ys[i] + (line.ys[i + 1] - line.ys[i]) * (f - i);
  };
  const ground = (t: number) => ctx.heightAt(x0 + tx * t, z0 + tz * t);
  // Springings: where the ravine walls cross the springing level, a third of the depth down.
  let bottom = Infinity;
  let tb = L / 2;
  for (let t = 0; t <= L; t += 1) {
    const g = ground(t);
    if (g < bottom) {
      bottom = g;
      tb = t;
    }
  }
  const top = deck(L / 2) - 0.06;
  const ys = bottom + (top - bottom) * 0.3;
  let ta = tb;
  while (ta > 0 && ground(ta) < ys) ta -= 0.5;
  let tc = tb;
  while (tc < L && ground(tc) < ys) tc += 0.5;
  // Seat the springings a little into the rock.
  ta += 1.5;
  tc -= 1.5;
  const span = tc - ta;
  const crown = top - 2.6;
  const rise = crown - ys;
  const R = (span * span) / (8 * rise) + rise / 2;
  const cy = crown - R;
  const cm = (ta + tc) / 2;
  const intrados = (t: number) => cy + Math.sqrt(Math.max(0, R * R - (t - cm) ** 2));
  const ring = 1.9;
  const W = 2 * half + 2 * (0.35 + 0.5);
  yield* pace.tick();
  // Body outline (t along the deck, y): deck top, the abutments down into the ground, the arch's intrados.
  const outline: [number, number][] = [];
  const foot = (t: number) => Math.min(ground(t), deck(t)) - 2.5;
  outline.push([-1, foot(0)]);
  // Past the deck ends the top follows the approach road's grade (a level top there steps up out of a climbing road).
  const deckOut = (t: number) => (t < 0 ? deck(0) + ((deck(1) - deck(0)) * t) : t > L ? deck(L) + (deck(L) - deck(L - 1)) * (t - L) : deck(t));
  for (let t = -1; t <= L + 1; t += 1) outline.push([t, deckOut(t) - 0.06]);
  for (let t = L + 1; t >= tc; t -= 1) outline.push([t, foot(Math.min(L, t))]);
  outline.push([tc, ys]);
  for (let k = 1; k < 40; k += 1) {
    const t = tc - (span * k) / 40;
    outline.push([t, intrados(t)]);
  }
  outline.push([ta, ys]);
  for (let t = ta; t >= -1; t -= 1) outline.push([t, foot(Math.max(0, t))]);
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  // Open spandrels: small arches over the main arch where there's room.
  const holes: number[] = [];
  for (let t = ta + 3; t < tc - 3; t += 5.2) {
    const tm = t + 1.9;
    const lo = Math.max(intrados(t), intrados(t + 3.8)) + ring + 0.5;
    const hi = Math.min(deck(t), deck(t + 3.8)) - 1.7;
    if (hi - lo < 3.2) continue;
    // Spandrel arches of even height (piers carry the rest down to the main arch).
    const lo2 = Math.max(lo, hi - 6.5);
    const p = new THREE.Path();
    p.moveTo(t, lo2);
    p.lineTo(t + 3.8, lo2);
    p.lineTo(t + 3.8, hi - 1.9);
    for (let k = 1; k < 10; k += 1) {
      const a = (k / 10) * Math.PI;
      p.lineTo(tm + Math.cos(a) * 1.9, hi - 1.9 + Math.sin(a) * 1.9);
    }
    p.lineTo(t, hi - 1.9);
    p.closePath();
    shape.holes.push(p);
    holes.push(t);
  }
  const body = new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false, curveSegments: 1 });
  // Shape (sx = t, sy = y), extrude z → across: world = start + t·T + (ez − W/2)·N (a proper rotation).
  const nx = -tz;
  const nz = tx;
  body.applyMatrix4(new THREE.Matrix4().set(tx, 0, nx, x0 - nx * (W / 2), 0, 1, 0, 0, tz, 0, nz, z0 - nz * (W / 2), 0, 0, 0, 1));
  yield* pace.tick();
  b.vc(
    paintBy(faceted(body), (_p, nn, out) => {
      if (nn.y < -0.3) out.set("#9a917f");
      else if (nn.y > 0.6) out.set("#b1a895");
      else out.set("#c2b8a4");
    })
  );
  // Voussoir ring on both faces, string course, parapets with coping.
  const m4 = new THREE.Matrix4();
  for (const s of [-1, 1]) {
    yield* pace.tick();
    const off = s * (W / 2 + 0.05);
    const nv = 61;
    const th = Math.asin(Math.min(1, span / 2 / R));
    for (let j = 0; j < nv; j += 1) {
      const ang = th - (2 * th * (j + 0.5)) / nv;
      const len = j === (nv - 1) / 2 ? 2.4 : 1.9;
      const t = cm + Math.sin(ang) * (R + len / 2);
      const y = cy + Math.cos(ang) * (R + len / 2);
      const g = pbox(0.2, len, (2 * th * R) / nv - 0.06, j % 2 ? "#cbc2b2" : "#bdb4a4", 0, -len / 2, 0);
      g.rotateX(-ang);
      m4.makeRotationY(Math.atan2(tx, tz));
      g.applyMatrix4(m4);
      g.translate(x0 + tx * t + nx * off, y, z0 + tz * t + nz * off);
      b.vc(g);
    }
    for (let t = 0; t < L; t += 4) {
      const t1 = Math.min(L, t + 4);
      const ya = deck(t);
      const yb = deck(t1);
      const yaw = Math.atan2(tx, tz);
      const mid = (t + t1) / 2;
      const px = x0 + tx * mid + nx * s * (half + 0.35 + 0.25);
      const pz = z0 + tz * mid + nz * s * (half + 0.35 + 0.25);
      const pitch = Math.atan2(yb - ya, t1 - t);
      const par = pbox(0.5, 1.0, t1 - t + 0.02, "#b3aa9a", 0, 0, 0);
      par.rotateX(-pitch);
      par.rotateY(yaw);
      par.translate(px, (ya + yb) / 2 - 0.1, pz);
      b.vc(par);
      const cap = pbox(0.62, 0.16, t1 - t + 0.04, "#e3dccd", 0, 0, 0);
      cap.rotateX(-pitch);
      cap.rotateY(yaw);
      cap.translate(px, (ya + yb) / 2 + 0.9, pz);
      b.vc(cap);
      // String course under the parapet.
      const sc = pbox(0.3, 0.3, t1 - t + 0.02, "#d6cdbd", 0, 0, 0);
      sc.rotateX(-pitch);
      sc.rotateY(yaw);
      sc.translate(x0 + tx * mid + nx * s * (W / 2 + 0.1), (ya + yb) / 2 - 0.75, z0 + tz * mid + nz * s * (W / 2 + 0.1));
      b.vc(sc);
    }
  }
  // End pillars with lanterns.
  for (const t of [0, L]) {
    for (const s of [-1, 1]) {
      const px = x0 + tx * t + nx * s * (half + 0.6);
      const pz = z0 + tz * t + nz * s * (half + 0.6);
      const y = deck(t);
      b.vc(pbox(0.8, 1.7, 0.8, "#cbc2b2", px, y - 0.2, pz));
      b.glow(pbox(0.28, 0.36, 0.28, "#ffe2a0", px, y + 1.55, pz));
    }
  }
  void holes;
  yield;
  yield* b.buildSteps(root);
  return kitOf(root);
}

// ---------------------------------------------------------------------------
// The Ashfall torrent: stream, Force, plunge pool, gorge, tarn
// ---------------------------------------------------------------------------

const WATER = { deep: "#16455e", mid: "#23728a", shallow: "#46a39a" };

type Strip = { pos: number[]; aw: number[]; idx: number[] };
const strip = (): Strip => ({ pos: [], aw: [], idx: [] });
function waterMesh(s: Strip, speed: number, both: boolean, name: string) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(s.pos, 3));
  g.setAttribute("aRiver", new THREE.Float32BufferAttribute(s.aw, 4));
  g.setIndex(both ? [...s.idx, ...s.idx.slice().reverse()] : s.idx);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, riverWaterMaterial({ speed, ...WATER }));
  m.renderOrder = 2;
  m.name = name;
  return m;
}

type Line = { xs: Float64Array; zs: Float64Array; cum: Float64Array; length: number };
function lineAt(L: Line, s: number) {
  const c = L.cum;
  let i = 0;
  let j = c.length - 1;
  s = Math.max(0, Math.min(L.length, s));
  while (j - i > 1) {
    const m = (i + j) >> 1;
    if (c[m] <= s) i = m;
    else j = m;
  }
  const t = (s - c[i]) / Math.max(1e-6, c[j] - c[i]);
  const ex = L.xs[j] - L.xs[i];
  const ez = L.zs[j] - L.zs[i];
  const l = Math.hypot(ex, ez) || 1;
  return { x: L.xs[i] + ex * t, z: L.zs[i] + ez * t, tx: ex / l, tz: ez / l, i, t };
}

/** The torrent's water and the Force. `roadY`: the climb's height where the fall clears it. */
function* torrentSteps(ctx: SiteContext): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = "ashcrown-torrent";
  const pace = new Pacer(1);
  const W = ashcrownWater(mainlandPadded);
  const T = W.torrent;
  const bedAt = (s: number) => {
    const p = lineAt(T, s);
    return W.torrentBed[p.i] + (W.torrentBed[Math.min(W.torrentBed.length - 1, p.i + 1)] - W.torrentBed[p.i]) * p.t;
  };
  const H = (x: number, z: number) => ctx.heightAt(x, z);
  const lipS = W.force.s;
  const pool = W.force.pool;

  // Stream ribbons (level never above the bank: the water follows the drawn ground down).
  const ribbon = (sa: number, sb: number, half: (s: number) => number, rough: (s: number) => number) => {
    const out = strip();
    const n = Math.max(2, Math.ceil((sb - sa) / 3));
    const across = [-1, -0.5, 0, 0.5, 1];
    let prevY = sa > lipS ? pool.y : Infinity;
    let row = 0;
    let open = false;
    for (let r = 0; r <= n; r += 1) {
      const s = sa + ((sb - sa) * r) / n;
      const p = lineAt(T, s);
      const hw = half(s);
      let y = Math.max(bedAt(s) + 0.45, H(p.x, p.z) + 0.25);
      y = Math.min(y, prevY);
      prevY = y;
      for (const a of across) {
        const w = a * hw;
        const x = p.x - p.tz * w;
        const z = p.z + p.tx * w;
        out.pos.push(x, y, z);
        out.aw.push(s, w, Math.max(0.2, y - H(x, z)), rough(s));
      }
      if (open) {
        const A = (row - 1) * across.length;
        const B = row * across.length;
        for (let k = 0; k + 1 < across.length; k += 1) out.idx.push(A + k, B + k, A + k + 1, A + k + 1, B + k, B + k + 1);
      }
      open = true;
      row += 1;
    }
    return out;
  };
  // The climb crosses the torrent twice, both times on a bridge: below the Force (falls.ts) and on Ashfall Bridge.
  yield* pace.tick();
  // The upper stream runs in to the notch at the back of Ashfall Crag (falls.ts carries it across the top and over).
  const cragBack = lipS - FORCE.cragR * 1.85 + 0.8;
  root.add(waterMesh(ribbon(20, cragBack, (s) => 1.0 + 0.6 * Math.min(1, s / 200), (s) => 0.55 + 0.4 * Math.max(0, 1 - (cragBack - s) / 25)), 2.2, false, "torrent-upper"));
  yield* pace.tick();
  const poolS = pool.s + FORCE.poolR - 1;
  root.add(waterMesh(ribbon(poolS, T.length - 8, (s) => 2.2 + 0.6 * Math.min(1, (s - poolS) / 600), (s) => (s < poolS + 60 ? 0.85 : 0.45)), 2.6, false, "torrent-lower"));

  // Ashfall Tarn.
  {
    const tarn = strip();
    const { x, z, r, level } = W.tarn;
    const segs2 = 40;
    tarn.pos.push(x, level, z);
    tarn.aw.push(0, 0, 2.5, 0);
    for (let i = 1; i <= 5; i += 1) {
      const rr = (i / 5) * (r + 1);
      for (let q = 0; q < segs2; q += 1) {
        const a = (q / segs2) * Math.PI * 2;
        const px = x + Math.cos(a) * rr;
        const pz = z + Math.sin(a) * rr;
        tarn.pos.push(px, level, pz);
        tarn.aw.push(rr, a * rr, Math.max(0.05, level - H(px, pz)), 0);
      }
    }
    for (let q = 0; q < segs2; q += 1) tarn.idx.push(0, 1 + ((q + 1) % segs2), 1 + q);
    for (let i = 1; i < 5; i += 1) {
      const A = 1 + (i - 1) * segs2;
      const B = 1 + i * segs2;
      for (let q = 0; q < segs2; q += 1) {
        const q1 = (q + 1) % segs2;
        tarn.idx.push(A + q, A + q1, B + q, A + q1, B + q1, B + q);
      }
    }
    root.add(waterMesh(tarn, 0.3, false, "ashfall-tarn"));
  }
  return kitOf(root, (t) => tickRiverTime(t));
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Avalanche galleries (north balcony)
// ---------------------------------------------------------------------------

const GAL = { roof: 6.4, slab: 0.8, pier: 4.5 };

function* gallerySteps(ctx: SiteContext, P: AshPath, sp: AshSpan): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = `ashcrown-${sp.id}`;
  const pace = new Pacer(1);
  const H = (x: number, z: number) => ctx.heightAt(x, z);
  const b = new Builder();
  const con = new Facets();
  const S = sampleAsh(P, (sp.s0 + sp.s1) / 2);
  // Uphill side (−u): where the slope rises.
  const up = H(S.x - S.tz * 22, S.z + S.tx * 22) > H(S.x + S.tz * 22, S.z - S.tx * 22) ? -1 : 1;
  const frames: Frame[] = [];
  for (let s = sp.s0; s <= sp.s1 + 0.01; s += 3) {
    const q = sampleAsh(P, s);
    // u > 0 downhill: right of travel is (−tz, tx); flip so +u is downhill.
    const d = -up;
    frames.push({ s, x: q.x, y: q.y, z: q.z, tx: q.tx, tz: q.tz, rx: -q.tz * d, rz: q.tx * d });
  }
  const half = S.half;
  const outer = half + 1.15;
  const back = -(half + 1.3);
  const topCol = (p: P3) => (snowCover(p.x, p.z, p.y) > 0.3 ? "#eef2f6" : "#8f8b84");
  for (let i = 0; i + 1 < frames.length; i += 1) {
    yield* pace.tick();
    const f = frames[i];
    const g = frames[i + 1];
    const L = (h: Frame, u: number, v: number) => lp(h, 1, u, v);
    // Back wall (road face + into the slope).
    con.quad(L(f, back, -0.3), L(g, back, -0.3), L(g, back, GAL.roof), L(f, back, GAL.roof), i % 2 ? "#b4b0a8" : "#bdb9b1");
    // Roof underside, downhill edge fascia, top (rising into the slope as a deflector).
    con.quad(L(f, outer + 0.8, GAL.roof), L(g, outer + 0.8, GAL.roof), L(g, back - 0.6, GAL.roof), L(f, back - 0.6, GAL.roof), "#9d9990");
    con.quad(L(f, outer + 0.8, GAL.roof + GAL.slab), L(g, outer + 0.8, GAL.roof + GAL.slab), L(g, outer + 0.8, GAL.roof), L(f, outer + 0.8, GAL.roof), "#c9c5bd");
    const ridge = (h: Frame) => Math.max(GAL.roof + GAL.slab + 2.2, H(h.x - h.rx * (half + 10), h.z - h.rz * (half + 10)) - h.y + 0.4);
    const a = L(f, outer + 0.8, GAL.roof + GAL.slab);
    const bq = L(g, outer + 0.8, GAL.roof + GAL.slab);
    const c = L(g, -(half + 10), ridge(g));
    const d = L(f, -(half + 10), ridge(f));
    con.quad(bq, a, d, c, topCol(a));
  }
  // End frames (fascia round the openings) and the piers with a low wall between them.
  for (const f of [frames[0], frames[frames.length - 1]]) {
    yield* pace.tick();
    const yaw = Math.atan2(f.tx, f.tz);
    const m = lp(f, 1, (outer + back) / 2, GAL.roof - 0.2);
    const g = pbox(outer - back + 1.6, 1.1, 0.6, "#c9c5bd", 0, 0, 0);
    g.rotateY(yaw);
    g.translate(m.x, m.y, m.z);
    b.vc(g);
  }
  const len = sp.s1 - sp.s0;
  for (let t = 0; t <= len + 0.01; t += GAL.pier) {
    yield* pace.tick();
    const q = sampleAsh(P, sp.s0 + t);
    const f: Frame = { s: t, x: q.x, y: q.y, z: q.z, tx: q.tx, tz: q.tz, rx: -q.tz * -up, rz: q.tx * -up };
    const p0 = lp(f, 1, outer, 0);
    const gy = Math.min(H(p0.x, p0.z), f.y) - 0.4;
    const pier = pbox(0.6, GAL.roof - (gy - f.y), 0.75, "#c3bfb7", 0, 0, 0);
    pier.rotateY(Math.atan2(f.tx, f.tz));
    pier.translate(p0.x, gy, p0.z);
    b.vc(pier);
    if (t + GAL.pier <= len + 0.01) {
      const q1 = sampleAsh(P, sp.s0 + t + GAL.pier / 2);
      const f1: Frame = { s: t, x: q1.x, y: q1.y, z: q1.z, tx: q1.tx, tz: q1.tz, rx: -q1.tz * -up, rz: q1.tx * -up };
      const w0 = lp(f1, 1, outer, 0);
      const wall = pbox(0.35, 1.0 + 0.4, GAL.pier - 0.6, "#b0aca4", 0, -0.4, 0);
      wall.rotateY(Math.atan2(f1.tx, f1.tz));
      wall.translate(w0.x, f1.y, w0.z);
      b.vc(wall);
      // A lamp under the roof every other bay.
      if (Math.round(t / GAL.pier) % 2 === 0) {
        const l = lp(f1, 1, 0, GAL.roof - 0.15);
        b.glow(pbox(0.35, 0.12, 1.2, "#ffe7a3", l.x, l.y, l.z));
      }
    }
  }
  yield;
  const m = new THREE.Mesh(yield* con.geometrySteps(), bakedMaterial());
  m.castShadow = true;
  m.receiveShadow = true;
  root.add(m);
  yield;
  yield* b.buildSteps(root);
  return kitOf(root);
}

// ---------------------------------------------------------------------------

export function ashcrownStructureFactories(world: World, P: AshPath, spans: AshSpan[]): MainlandKitFactory[] {
  const out: MainlandKitFactory[] = [];
  for (const sp of spans) {
    if (sp.kind !== "gallery") continue;
    const m = sampleAsh(P, (sp.s0 + sp.s1) / 2);
    out.push({ id: `ashcrown-${sp.id}`, at: { x: m.x, z: m.z }, reach: (sp.s1 - sp.s0) / 2 + 30, view: 1400, build: (ctx) => gallerySteps(ctx, P, sp) });
  }
  const edges = chainEdges(world);
  for (const e of edges) {
    const L = e.line;
    const len = (L.count - 1) * L.step;
    const mid = { x: L.xs[L.count >> 1], z: L.zs[L.count >> 1] };
    if (e.tunnels?.length) {
      out.push({
        id: "ashcrown-tunnel",
        at: mid,
        reach: len / 2 + 30,
        view: 1500,
        build: (ctx) => ridgeTunnelSteps(ctx, world, e.id),
      });
    } else if (e.kind === "bridge-stone" && e.name === "Ashfall Bridge") {
      const W = ashcrownWater(mainlandPadded);
      out.push({
        id: "ashcrown-ashfall-bridge",
        at: mid,
        reach: len / 2 + 20,
        view: 1500,
        hides: [bridgeName(e.id, 0)],
        build: (ctx) => {
          const c = W.torrent;
          // Water level under the deck: the torrent bed at the crossing.
          let best = Infinity;
          let bed = 0;
          for (let i = 0; i < c.xs.length; i += 1) {
            const d = (c.xs[i] - mid.x) ** 2 + (c.zs[i] - mid.z) ** 2;
            if (d < best) {
              best = d;
              bed = W.torrentBed[i];
            }
          }
          return buildBridge(ctx, {
            kind: "stone-arch",
            start: { x: L.xs[0], z: L.zs[0], y: L.ys[0] },
            end: { x: L.xs[L.count - 1], z: L.zs[L.count - 1], y: L.ys[L.count - 1] },
            deckY: [L.ys[0], L.ys[L.count - 1]],
            roadWidth: e.style.half * 2,
            riverWidth: len - 14,
            waterLevel: Math.max(bed + 0.45, ctx.heightAt(mid.x, mid.z) + 0.3),
            rise: 0,
            surface: false,
          });
        },
      });
    } else if (e.kind === "bridge-stone") {
      out.push({
        id: "ashcrown-ravine-arch",
        at: mid,
        reach: len / 2 + 30,
        view: 2200,
        hides: [bridgeName(e.id, 0)],
        build: (ctx) => ravineArchSteps(ctx, L, e.style.half),
      });
    }
  }
  const W = ashcrownWater(mainlandPadded);
  const T = W.torrent;
  const pts: [number, number][] = [];
  for (let i = 0; i < T.xs.length; i += 6) pts.push([T.xs[i], T.zs[i]]);
  pts.push([W.tarn.x, W.tarn.z]);
  out.push({
    id: "ashcrown-torrent",
    dist: (x, z) => {
      let best = Infinity;
      for (const [px, pz] of pts) best = Math.min(best, (px - x) ** 2 + (pz - z) ** 2);
      return Math.sqrt(best) - 40;
    },
    view: 1300,
    build: (ctx) => torrentSteps(ctx),
  });
  return out;
}
