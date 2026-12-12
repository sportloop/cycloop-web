import * as THREE from "three";
import { STONE_PARAPET } from "../../../world/bridgeDeck";
import { pball, pbox, pcyl, prod, v3 } from "../../props/kit";
import type { Frame } from "../features/common";
import { bandStrip, clearRun, quadFacing } from "../solid";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { Facets, SpokesBuilder, STONE, TIMBER, gullFlock, lodSwitch, spokesKit, type P3 } from "./common";

/**
 * The Spokes' crossings, built over their road edges (the deck surface is
 * the road network's; these kits draw the structure and hide the generic
 * bridge mesh):
 *
 *  - `stoneBridgeSteps`: a multi-arch granite viaduct — segmental arches
 *    (~22 m bays) on piers with pointed cutwaters, spandrel walls, parapets
 *    with coping, a refuge over every fourth pier and cast-iron lamps.
 *  - `woodBridgeSteps`: a timber trestle — four-pile bents every 6 m with
 *    cap beams and cross bracing, a plank deck on stringers, post-and-rail
 *    handrails, and a laminated timber arch over the navigation span in the
 *    middle (pile dolphins either side, hangers down to the deck).
 */

const UP = 1.1;

function at(f: Frame, lat: number, y: number): P3 {
  return { x: f.x + f.rx * lat, y, z: f.z + f.rz * lat };
}

/** Box-section beam from a to b (horizontal width `w` across, height `h` below the top line). */
function beam(fc: Facets, a: P3, b: P3, w: number, h: number, col: string) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l = Math.hypot(dx, dz) || 1;
  const nx = (-dz / l) * (w / 2);
  const nz = (dx / l) * (w / 2);
  const c = (p: P3, s: number, dy: number): P3 => ({ x: p.x + nx * s, y: p.y + dy, z: p.z + nz * s });
  const a0 = c(a, -1, -h);
  const a1 = c(a, 1, -h);
  const a2 = c(a, 1, 0);
  const a3 = c(a, -1, 0);
  const b0 = c(b, -1, -h);
  const b1 = c(b, 1, -h);
  const b2 = c(b, 1, 0);
  const b3 = c(b, -1, 0);
  fc.quad(a3, a2, b2, b3, col); // top
  fc.quad(a0, b0, b1, a1, col); // bottom
  fc.quad(a1, b1, b2, a2, col); // +side
  fc.quad(a0, a3, b3, b0, col); // −side
  quadFacing(fc, a0, a1, a2, a3, { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }, col); // end caps
  quadFacing(fc, b0, b1, b2, b3, { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, col);
}

/**
 * Square pier at frame `f`, reaching `dir` (+1 / -1) along it from the frame (so it caps a wall
 * that ends there), centred `lat` across, `half` wide each way, `len` long, from `lo` to `top`,
 * with a cap slab overhanging 0.08 all round.
 */
function endPier(sides: Facets, caps: Facets, f: Frame, dir: number, lat: number, half: number, len: number, lo: number, top: number, col: string, cap: string) {
  const p = (u: number, l: number, y: number): P3 => ({ x: f.x + f.tx * u * dir + f.rx * l, y, z: f.z + f.tz * u * dir + f.rz * l });
  const box = (fc: Facets, u0: number, u1: number, l0: number, l1: number, y0: number, y1: number, c: string) => {
    // Corners: a = (u0,l0) b = (u1,l0) c = (u1,l1) d = (u0,l1); winding flips with dir (mirrored along).
    const q = (A: P3, B: P3, C: P3, D: P3) => (dir < 0 ? fc.quad(A, B, C, D, c) : fc.quad(D, C, B, A, c));
    q(p(u0, l0, y0), p(u1, l0, y0), p(u1, l0, y1), p(u0, l0, y1));
    q(p(u1, l1, y0), p(u0, l1, y0), p(u0, l1, y1), p(u1, l1, y1));
    q(p(u0, l1, y0), p(u0, l0, y0), p(u0, l0, y1), p(u0, l1, y1));
    q(p(u1, l0, y0), p(u1, l1, y0), p(u1, l1, y1), p(u1, l0, y1));
    q(p(u0, l0, y1), p(u1, l0, y1), p(u1, l1, y1), p(u0, l1, y1));
  };
  box(sides, -0.05, len, lat - half, lat + half, lo, top - 0.14, col);
  box(caps, -0.13, len + 0.08, lat - half - 0.08, lat + half + 0.08, top - 0.14, top, cap);
}

// ---------------------------------------------------------------------------
// Stone viaduct
// ---------------------------------------------------------------------------

export type StoneBridgeSpec = {
  /** Deck frames along the edge (y = road surface), ~1–2 m apart. */
  frames: Frame[];
  /** Road half width. */
  half: number;
  name: string;
  /** Another road's pavement at (x, z) (parapets stop short of it). */
  otherRoad?: (x: number, z: number) => boolean;
};

/** Parapet wall top over the road (its coping adds 0.16: world/bridgeDeck.ts STONE_PARAPET, where gantry legs stand). */
const PARAPET = STONE_PARAPET.top - 0.16;
const BAY = 22;
const PIER = 3.4;
const RISE = 5.2;

export function* stoneBridgeSteps(ctx: SiteContext, spec: StoneBridgeSpec): KitSteps<KitBuild> {
  const F = spec.frames;
  const root = new THREE.Group();
  root.name = `spokes-bridge:${spec.name}`;
  const H = ctx.heightAt;
  const inner = spec.half + STONE_PARAPET.inset;
  const outer = inner + STONE_PARAPET.width;
  const len = F[F.length - 1].s;
  // Wet span: where the bed under the centreline is below the water.
  let sA = 0;
  let sB = len;
  for (const f of F) if (H(f.x, f.z) > 0.8) sA = f.s;
    else break;
  for (let k = F.length - 1; k >= 0; k -= 1)
    if (H(F[k].x, F[k].z) > 0.8) sB = F[k].s;
    else break;
  sA = Math.max(4, sA - 6);
  sB = Math.min(len - 4, sB + 6);
  const bays = Math.max(1, Math.round((sB - sA) / BAY));
  const P = (sB - sA) / bays;
  const clear = P - PIER;
  const R = (clear * clear) / 4 / (2 * RISE) + RISE / 2;
  const pierAt = (s: number) => Math.round((s - sA) / P);
  /** Arch soffit height at s (deck level `y` there), or null inside a pier / an abutment. */
  const soffit = (s: number, y: number): number | null => {
    if (s < sA + PIER / 2 || s > sB - PIER / 2) return null;
    const k = pierAt(s);
    const c = sA + k * P;
    if (Math.abs(s - c) < PIER / 2) return null;
    const mid = sA + (Math.floor((s - sA) / P) + 0.5) * P;
    const t = s - mid;
    const spring = y - 1.3 - RISE;
    return spring - (R - RISE) + Math.sqrt(Math.max(0, R * R - t * t));
  };
  const bed = (f: Frame) => Math.min(H(f.x, f.z), 0) - 1.5;

  const walls = new Facets();
  const tops = new Facets();
  const b = new SpokesBuilder();
  const face = STONE.face;
  for (let i = 0; i + 1 < F.length; i += 1) {
    const f0 = F[i];
    const f1 = F[i + 1];
    const so0 = soffit(f0.s, f0.y);
    const so1 = soffit(f1.s, f1.y);
    const lo0 = so0 ?? Math.min(bed(f0), H(f0.x, f0.z) - 0.5);
    const lo1 = so1 ?? Math.min(bed(f1), H(f1.x, f1.z) - 0.5);
    for (const sd of [-1, 1]) {
      // Outer face (spandrel), from the soffit / bed up to the parapet's foot.
      const w = sd * outer;
      const a0 = at(f0, w, lo0);
      const a1 = at(f1, w, lo1);
      const t0 = at(f0, w, f0.y - 0.05);
      const t1 = at(f1, w, f1.y - 0.05);
      if (sd > 0) walls.quad(a0, a1, t1, t0, face);
      else walls.quad(a1, a0, t0, t1, face);
    }
    // Arch soffit (barrel underside), facing down.
    if (so0 !== null && so1 !== null) {
      const l0 = at(f0, -outer, so0);
      const r0 = at(f0, outer, so0);
      const l1 = at(f1, -outer, so1);
      const r1 = at(f1, outer, so1);
      walls.quad(l0, l1, r1, r0, STONE.dark);
    }
    // Pier faces where an arch meets a pier (from the bed up to the springing).
    if ((so0 === null) !== (so1 === null)) {
      const f = so0 === null ? f1 : f0;
      const top = (so0 ?? so1)!;
      const lo = bed(f);
      const l = at(f, -outer, lo);
      const r = at(f, outer, lo);
      const lt = at(f, -outer, top);
      const rt = at(f, outer, top);
      if (so0 === null) walls.quad(r, l, lt, rt, STONE.pier);
      else walls.quad(l, r, rt, lt, STONE.pier);
    }
    if (i % 60 === 59) yield;
  }
  // Parapet, coping and kerb: closed strips (solid.ts) along the deck, each side
  // stopping short of any other road meeting the bridge end, closed by a capped
  // square pier.
  const other = spec.otherRoad ?? (() => false);
  for (const sd of [-1, 1]) {
    const [i0, i1] = clearRun(F.length, (i) => [inner - 0.25, outer + 0.3].some((l) => [0, 0.6].some((u) => other(F[i].x + F[i].rx * sd * l + F[i].tx * u, F[i].z + F[i].rz * sd * l + F[i].tz * u))));
    if (i1 - i0 < 2) continue;
    const run = F.slice(i0, i1 + 1);
    bandStrip(walls, run, sd * inner, sd * outer, -0.05, PARAPET, { side: face, top: STONE.dark });
    bandStrip(tops, run, sd * (inner - 0.08), sd * (outer + 0.1), PARAPET, PARAPET + 0.16, STONE.coping);
    bandStrip(tops, run, sd * (spec.half - 0.1), sd * inner, -0.3, 0.08, STONE.dark);
    // Past the parapet's ends (another road there): a verge slab out to the wall face closes the deck.
    if (i0 > 0) bandStrip(tops, F.slice(0, i0 + 1), sd * (spec.half - 0.1), sd * outer, -0.05, -0.02, STONE.dark);
    if (i1 < F.length - 1) bandStrip(tops, F.slice(i1), sd * (spec.half - 0.1), sd * outer, -0.05, -0.02, STONE.dark);
    for (const [f, dir] of [
      [F[i0], 1],
      [F[i1], -1],
    ] as const) {
      const lo = Math.min(bed(f), H(f.x, f.z) - 0.5);
      const top = f.y + PARAPET + 0.16 + 0.32;
      endPier(walls, tops, f, dir, (sd * (inner + outer)) / 2, (outer - inner) / 2 + 0.15, 0.45, lo, top, face, STONE.coping);
    }
  }
  b.stone(walls.geometry(), 1);
  b.stone(tops.geometry(), 2);
  yield;

  // Cutwaters (both faces of every pier in the water) + refuges over every fourth one.
  const near = new SpokesBuilder();
  const frameAt = (s: number) => F[Math.max(0, Math.min(F.length - 1, Math.round((s / len) * (F.length - 1))))];
  for (let k = 1; k < bays; k += 1) {
    const s = sA + k * P;
    const f = frameAt(s);
    const lo = bed(f);
    const top = f.y - 1.3 - RISE + 1.2;
    const cw = new Facets();
    for (const sd of [-1, 1]) {
      const base = (u: number, y: number): P3 => ({ x: f.x + f.tx * u + f.rx * sd * outer, y, z: f.z + f.tz * u + f.rz * sd * outer });
      const tip = (y: number): P3 => ({ x: f.x + f.rx * sd * (outer + 2.6), y, z: f.z + f.rz * sd * (outer + 2.6) });
      const a = base(-PIER / 2, lo);
      const c = base(PIER / 2, lo);
      const at2 = base(-PIER / 2, top);
      const ct = base(PIER / 2, top);
      const pt = tip(top);
      const pl = tip(lo);
      if (sd > 0) {
        cw.quad(a, pl, pt, at2, STONE.pier);
        cw.quad(pl, c, ct, pt, STONE.pier);
      } else {
        cw.quad(pl, a, at2, pt, STONE.pier);
        cw.quad(c, pl, pt, ct, STONE.pier);
      }
      // Pyramid cap.
      const apex = { x: (at2.x + ct.x) / 2 + f.rx * sd * 0.9, y: top + 1.4, z: (at2.z + ct.z) / 2 + f.rz * sd * 0.9 };
      if (sd > 0) {
        cw.tri(at2, pt, apex, STONE.coping);
        cw.tri(pt, ct, apex, STONE.coping);
      } else {
        cw.tri(pt, at2, apex, STONE.coping);
        cw.tri(ct, pt, apex, STONE.coping);
      }
      // Refuge: a half-round bay in the parapet over the cutwater.
      if (k % 4 === 2) {
        const cx = f.x + f.rx * sd * (outer + 0.6);
        const cz = f.z + f.rz * sd * (outer + 0.6);
        b.stone(pcyl(1.5, 1.2, 1.6, STONE.face, cx, f.y + PARAPET - 1.5, cz, 10), 1);
        b.stone(pcyl(1.6, 1.6, 0.18, STONE.coping, cx, f.y + PARAPET + 0.08, cz, 10), 2);
      }
    }
    b.stone(cw.geometry(), 1);
    if (k % 8 === 0) yield;
  }

  // Lamps on the parapets, alternate sides every ~55 m.
  for (let s = 20, n = 0; s < len - 10; s += 55, n += 1) {
    const f = frameAt(s);
    const sd = n % 2 ? 1 : -1;
    const x = f.x + f.rx * sd * (inner + 0.27);
    const z = f.z + f.rz * sd * (inner + 0.27);
    const y = f.y + PARAPET + 0.16;
    near.vc(pcyl(0.09, 0.13, 3.4, "#2b3238", x, y, z, 6));
    near.vc(pcyl(0.24, 0.16, 0.18, "#2b3238", x, y + 3.4, z, 6));
    near.glow(pball(0.22, "#fff1c4", x, y + 3.75, z, 1.3, 6));
    near.vc(pcyl(0.02, 0.3, 0.3, "#2b3238", x, y + 4.0, z, 6));
  }
  yield* b.buildSteps(root);
  const detail = new THREE.Group();
  detail.name = "detail";
  yield* near.buildSteps(detail, false);
  root.add(detail);
  const mid = F[Math.floor(F.length / 2)];
  const gulls = gullFlock(mid.x, mid.y + 10, mid.z, 5, Math.round(len), 34);
  detail.add(gulls.object);
  const lod = lodSwitch([detail], 650);
  return spokesKit(root, (t, cam) => {
    lod(cam);
    if (detail.visible) gulls.update(t);
  });
}

// ---------------------------------------------------------------------------
// Timber trestle
// ---------------------------------------------------------------------------

export type WoodBridgeSpec = StoneBridgeSpec;

const BENT = 6;
const NAV = 20;

export function* woodBridgeSteps(ctx: SiteContext, spec: WoodBridgeSpec): KitSteps<KitBuild> {
  const F = spec.frames;
  const root = new THREE.Group();
  root.name = `spokes-bridge:${spec.name}`;
  const H = ctx.heightAt;
  const len = F[F.length - 1].s;
  const frameAt = (s: number) => F[Math.max(0, Math.min(F.length - 1, Math.round((s / len) * (F.length - 1))))];
  const half = spec.half;
  const b = new SpokesBuilder();
  const near = new SpokesBuilder();
  const deck = new Facets();
  const T = TIMBER;
  const slab = half + 0.45;
  const depth = 0.55;

  // Deck slab (edges + underside; the planks on top are the road surface) and stringer lines.
  for (let i = 0; i + 1 < F.length; i += 1) {
    const f0 = F[i];
    const f1 = F[i + 1];
    for (const sd of [-1, 1]) {
      const t0 = at(f0, sd * slab, f0.y + 0.02);
      const t1 = at(f1, sd * slab, f1.y + 0.02);
      const b0 = at(f0, sd * slab, f0.y - depth);
      const b1 = at(f1, sd * slab, f1.y - depth);
      if (sd > 0) deck.quad(b0, b1, t1, t0, T.beam);
      else deck.quad(b1, b0, t0, t1, T.beam);
      // Plank ends showing along the edge strip beside the road surface.
      const e0 = at(f0, sd * (half - 0.05), f0.y + 0.03);
      const e1 = at(f1, sd * (half - 0.05), f1.y + 0.03);
      if (sd > 0) deck.quad(e0, t0, t1, e1, T.deck);
      else deck.quad(t0, e0, e1, t1, T.deck);
    }
    const l0 = at(f0, -slab, f0.y - depth);
    const r0 = at(f0, slab, f0.y - depth);
    const l1 = at(f1, -slab, f1.y - depth);
    const r1 = at(f1, slab, f1.y - depth);
    deck.quad(l0, l1, r1, r0, T.brace);
  }
  // Slab ends (the abutment faces at both ends of the deck).
  for (const [f, dir] of [
    [F[0], -1],
    [F[F.length - 1], 1],
  ] as const)
    quadFacing(deck, at(f, -slab, f.y - depth), at(f, slab, f.y - depth), at(f, slab, f.y + 0.02), at(f, -slab, f.y + 0.02), { x: f.tx * dir, y: 0, z: f.tz * dir }, T.beam);
  b.vc(deck.geometry());
  yield;

  // Navigation span: the middle NAV m, no bents, a timber arch each side.
  const navMid = len / 2;
  const nav0 = navMid - NAV / 2;
  const nav1 = navMid + NAV / 2;
  const fr = new Facets();
  let count = 0;
  for (let s = BENT / 2; s < len - 1; s += BENT) {
    const f = frameAt(s);
    const ground = H(f.x, f.z);
    if (ground > f.y - 1.6) continue; // on land: the abutment carries it
    if (s > nav0 - 1 && s < nav1 + 1) continue;
    const capY = f.y - depth;
    const lo = Math.min(ground, 0) - 0.6;
    const dolphin = Math.abs(s - nav0) < BENT || Math.abs(s - nav1) < BENT;
    const lats = dolphin ? [-half - 0.2, -half / 2, 0, half / 2, half + 0.2] : [-half + 0.1, -half / 3, half / 3, half - 0.1];
    for (const l of lats) {
      const batter = Math.abs(l) > half - 0.5 ? Math.sign(l) * 0.5 : 0;
      const top = at(f, l, capY - 0.3);
      const bot = at(f, l + batter, lo);
      b.vc(prod(v3(bot.x, bot.y, bot.z), v3(top.x, top.y, top.z), dolphin ? 0.24 : 0.19, T.pile, 6));
    }
    // Cap beam.
    beam(fr, at(f, -half - 0.6, capY), at(f, half + 0.6, capY), 0.45, 0.4, T.beam);
    // Cross bracing (an X between the outer piles, from under the cap to near the water).
    const yTop = capY - 0.6;
    const yBot = Math.max(lo + 0.6, 0.7);
    if (yTop - yBot > 1.2) {
      const L0 = at(f, -half + 0.3, yTop);
      const R0 = at(f, half - 0.3, yTop);
      const L1 = at(f, -half - 0.1, yBot);
      const R1 = at(f, half + 0.1, yBot);
      b.vc(prod(v3(L0.x, L0.y, L0.z), v3(R1.x, R1.y, R1.z), 0.08, T.brace, 4));
      b.vc(prod(v3(R0.x, R0.y, R0.z), v3(L1.x, L1.y, L1.z), 0.08, T.brace, 4));
      // Walings (horizontal ties) along the bent just above high water.
      beam(fr, at(f, -half - 0.2, 1.4), at(f, half + 0.2, 1.4), 0.2, 0.22, T.brace);
    }
    if (dolphin) {
      // Iron-banded fender and a nav light on the dolphin's outer pile.
      for (const sd of [-1, 1]) {
        const p = at(f, sd * (half + 0.3), capY);
        near.vc(pcyl(0.32, 0.32, 0.25, "#2b3238", p.x, 0.9, p.z, 8));
        near.glow(pball(0.18, s < navMid ? "#e0412f" : "#3fbf5a", p.x, capY + 0.25, p.z, 1, 6));
      }
    }
    count += 1;
    if (count % 6 === 0) yield;
  }
  b.vc(fr.geometry());

  // Handrails: posts every 2.4 m, a top and a mid rail; the arch ribs over the navigation span.
  const rails = new Facets();
  for (const sd of [-1, 1]) {
    const lat = sd * (half + 0.15);
    let prev: Frame | null = null;
    for (let s = 0.4; s <= len - 0.4; s += 2.4) {
      const f = frameAt(s);
      const p = at(f, lat, f.y);
      b.vc(pbox(0.16, UP, 0.16, T.rail, p.x, f.y, p.z));
      if (prev) {
        beam(rails, at(prev, lat, prev.y + UP + 0.06), at(f, lat, f.y + UP + 0.06), 0.18, 0.12, T.rail);
        beam(rails, at(prev, lat, prev.y + 0.6), at(f, lat, f.y + 0.6), 0.1, 0.08, T.rail);
      }
      prev = f;
    }
    // Arch rib: a laminated timber arch (rise 4.2 m) springing from the dolphins, hangers to the deck edge.
    const ribLat = sd * (half + 0.55);
    const n = 16;
    let last: P3 | null = null;
    for (let k = 0; k <= n; k += 1) {
      const s = nav0 - 2 + ((NAV + 4) * k) / n;
      const f = frameAt(s);
      const u = (k / n) * 2 - 1;
      const y = f.y + 0.2 + 4.2 * (1 - u * u);
      const p = at(f, ribLat, y);
      if (last) beam(rails, last, p, 0.36, 0.42, T.beam);
      if (k > 0 && k < n && k % 2 === 0) b.vc(prod(v3(p.x, p.y - 0.4, p.z), v3(p.x, f.y - 0.1, p.z), 0.05, "#3a3f44", 4));
      last = p;
    }
  }
  // Wind bracing between the two arch ribs at the crown.
  {
    const f = frameAt(navMid);
    for (const du of [-3, 0, 3]) {
      const g = frameAt(navMid + du);
      const u = du / (NAV / 2 + 2);
      const y = g.y + 0.2 + 4.2 * (1 - u * u) - 0.1;
      beam(rails, at(g, -(half + 0.55), y), at(g, half + 0.55, y), 0.22, 0.22, T.beam);
    }
    // Name board on the crown brace.
    near.vc(pbox(3.4, 0.6, 0.08, "#244d6b", f.x, f.y + 3.25, f.z));
  }
  b.vc(rails.geometry());
  yield;

  // Lanterns on posts at both ends and every ~45 m; a couple of crab pots and an angler's bucket.
  for (let s = 6, n = 0; s < len - 4; s += 45, n += 1) {
    const f = frameAt(s);
    const sd = n % 2 ? 1 : -1;
    const p = at(f, sd * (half + 0.15), f.y);
    near.vc(pbox(0.18, 2.9, 0.18, T.pile, p.x, f.y, p.z));
    near.vc(pbox(0.9, 0.12, 0.12, T.pile, p.x - f.rx * sd * 0.4, f.y + 2.8, p.z - f.rz * sd * 0.4));
    const lx = p.x - f.rx * sd * 0.75;
    const lz = p.z - f.rz * sd * 0.75;
    near.vc(pcyl(0.18, 0.2, 0.08, "#2b3238", lx, f.y + 2.15, lz, 6));
    near.glow(pcyl(0.14, 0.14, 0.4, "#ffe7a8", lx, f.y + 2.23, lz, 6));
    near.vc(pcyl(0.04, 0.22, 0.2, "#2b3238", lx, f.y + 2.63, lz, 6));
  }
  yield* b.buildSteps(root);
  const detail = new THREE.Group();
  detail.name = "detail";
  if (!near.empty) yield* near.buildSteps(detail, false);
  root.add(detail);
  const lod = lodSwitch([detail], 600);
  return spokesKit(root, (_t, cam) => lod(cam));
}
