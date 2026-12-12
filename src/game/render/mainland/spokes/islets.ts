import * as THREE from "three";
import { createRng } from "../../../core/math";
import { isletK, isletPoint, spokesLighthouse, type Islet, type XZ } from "../../../world/terrain/spokes";
import { paint, textGeometry } from "../../props/countryside-geo";
import { HARBOUR_PROPS } from "../../props/harbour";
import { pball, pbox, pcyl, prod, v3 } from "../../props/kit";
import { LANDMARK_PROPS } from "../../props/landmarks";
import { houseGeometry, type HouseSpec } from "../../structures";
import { nightness } from "../foothills/common";
import { trs } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { addKitTrees } from "../../flora";
import { BUILDING_RULES, flattestSite, registerBuilding } from "../standalone";
import { TreeSpacing } from "../../flora/spacing";
import { bobbingBoat, boulder, Facets, GRANITE, gullFlock, hash01, LICHEN, lodSwitch, pine, shrub, sprayBursts, SpokesBuilder, spokesKit, TIMBER, type Geo } from "./common";

/**
 * Dressing for one Spokes islet (terrain: world/terrain/spokes.ts): granite
 * boulders round the shore and tors on the crown, wind-bent maritime pines
 * and gorse, tide pools on the rock benches, spray bursting on the exposed
 * side, gulls — plus the islet's own feature:
 *
 *  - Hubholm: a tiny whitewashed chapel with a bell-cote and a walled yard;
 *  - Lacewing Isle: the beach café (terrace, parasols, rowboats on the sand);
 *  - Truer's Rock: fishing huts with nets drying and lobster pots, a jetty
 *    with moored boats;
 *  - Rimhead: the lighthouse (rotating lamp + a long beam that brightens at
 *    dusk), the keeper's cottage inside a white wall.
 *
 * Static parts merge into a few meshes; small props + animated bits live in a
 * "detail" group that hides with distance.
 */

export type IsletSpec = {
  islet: Islet;
  /** Distance (m) from a point to the nearest road centreline (capped). */
  roadDist: (x: number, z: number) => number;
};

type Disc = { x: number; z: number; r: number };

/** Direction from the open sea (south-east) inland: pines lean this way. */
const LEAN: XZ = [-0.64, -0.768];

function gable(w: number, l: number, h: number, col: string, eave = 0.35): Geo {
  // Triangular prism along z (length l), ridge height h above y = 0, overhanging `eave`.
  const f = new Facets();
  const W = w / 2 + eave;
  const L = l / 2 + eave;
  const p = (x: number, y: number, z: number) => ({ x, y, z });
  // Wound to face out (the soffit faces down: not flush-up against the wall top it sits on).
  f.quad(p(0, h, L), p(0, h, -L), p(-W, 0, -L), p(-W, 0, L), col);
  f.quad(p(0, h, -L), p(0, h, L), p(W, 0, L), p(W, 0, -L), col);
  f.tri(p(W, 0, L), p(0, h, L), p(-W, 0, L), col);
  f.tri(p(-W, 0, -L), p(0, h, -L), p(W, 0, -L), col);
  f.quad(p(W, 0, -L), p(W, 0, L), p(-W, 0, L), p(-W, 0, -L), col);
  return f.geometry();
}

const place = (g: Geo, x: number, y: number, z: number, yaw: number) => g.applyMatrix4(trs(x, y, z, yaw));

/** Lowest / highest ground under a w × d footprint at yaw. */
function footprint(ctx: SiteContext, x: number, z: number, yaw: number, w: number, d: number) {
  let lo = Infinity;
  let hi = -Infinity;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0], [0, 1], [0, -1]]) {
    const lx = (u * w) / 2;
    const lz = (v * d) / 2;
    const h = ctx.heightAt(x + lx * c + lz * s, z - lx * s + lz * c);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  return { lo, hi };
}

/**
 * A spot on the islet near bearing `a` / radius `k` at least `clear` m from
 * the road and outside `taken` (nudged round the islet until it fits). With
 * `flat` (a building's ctx + footprint), the nearest spot whose ground varies
 * less than BUILDING_RULES allows (render/mainland/standalone.ts), else the
 * flattest one found.
 */
function spot(spec: IsletSpec, a: number, k: number, clear: number, taken: Disc[], r: number, flat?: { ctx: SiteContext; w: number; d: number }): XZ {
  const i = spec.islet;
  let best: { p: XZ; range: number } | null = null;
  for (let tries = 0; tries < (flat ? 80 : 40); tries += 1) {
    const da = (tries % 2 ? 1 : -1) * Math.ceil(tries / 2) * 0.07;
    const dk = ((tries % 5) - 2) * 0.05;
    const p = isletPoint(i, a + da, Math.max(0.1, k + dk));
    if (spec.roadDist(p[0], p[1]) < clear + r) continue;
    if (taken.some((t) => Math.hypot(t.x - p[0], t.z - p[1]) < t.r + r)) continue;
    if (!flat) return p;
    // Any yaw: the square round the footprint.
    const s = Math.max(flat.w, flat.d);
    const f = footprint(flat.ctx, p[0], p[1], 0, s, s);
    if (f.hi - f.lo <= BUILDING_RULES.range * 0.8) return p;
    if (!best || f.hi - f.lo < best.range) best = { p, range: f.hi - f.lo };
  }
  return best?.p ?? isletPoint(i, a, k);
}

/** Yaw that turns local +z (a building's front) towards (tx, tz) from (x, z). */
const facing = (x: number, z: number, tx: number, tz: number) => Math.atan2(tx - x, tz - z);

export function* isletSteps(ctx: SiteContext, spec: IsletSpec): KitSteps<KitBuild> {
  const I = spec.islet;
  const root = new THREE.Group();
  root.name = `spokes-islet:${I.id}`;
  const H = ctx.heightAt;
  const b = new SpokesBuilder();
  const near = new SpokesBuilder();
  const detail = new THREE.Group();
  detail.name = "detail";
  const live: ((t: number) => void)[] = [];
  const taken: Disc[] = [];
  const rng = createRng(4100 + I.seed * 37);

  // --- The islet's feature first (claims its ground) ----------------------------------
  let lighthouse: { lamp: THREE.Object3D | null; beams: THREE.MeshBasicMaterial } | null = null;
  if (I.id === "hubholm") chapel(ctx, spec, b, near, taken);
  else if (I.id === "lacewing") cafe(ctx, spec, b, near, taken, rng, detail, live);
  else if (I.id === "truers") huts(ctx, spec, b, near, taken, rng, detail, live);
  else if (I.id === "rimhead") lighthouse = light(ctx, spec, b, near, taken, root, live);
  yield;

  // --- Granite: shore boulders, crown tors ----------------------------------------------
  const perim = 2 * Math.PI * Math.sqrt((I.rx * I.rx + I.rz * I.rz) / 2);
  const nRim = Math.round(perim / 9);
  for (let k = 0; k < nRim; k += 1) {
    const a = (k / nRim) * Math.PI * 2 + hash01(k, I.seed) * 0.05;
    const kk = 0.9 + hash01(k, I.seed + 1) * 0.16;
    const [x, z] = isletPoint(I, a, kk);
    const w = isletK(I, x, z);
    if (w.beach > 0.3) continue;
    if (spec.roadDist(x, z) < 7) continue;
    if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r)) continue;
    const r = 1.3 + hash01(k, I.seed + 2) * 2.6;
    const y = H(x, z);
    b.vc(boulder(x, Math.max(y, -0.8) - r * 0.25, z, r, k * 7 + I.seed));
    if (hash01(k, I.seed + 3) > 0.55) b.vc(boulder(x + r * 0.9, Math.max(H(x + r, z), -0.8) - 0.3, z - r * 0.5, r * 0.6, k * 13 + I.seed));
    // Lichen splash on the bigger stones.
    if (r > 2.6) b.vc(pball(r * 0.35, LICHEN[k % LICHEN.length], x, y + r * 0.42, z, 0.25, 5));
  }
  yield;
  for (let k = 0; k < 5; k += 1) {
    const a = hash01(k, I.seed + 9) * Math.PI * 2;
    const [x, z] = isletPoint(I, a, 0.25 + hash01(k, I.seed + 10) * 0.45);
    if (spec.roadDist(x, z) < 12 || taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + 4)) continue;
    const y = H(x, z);
    const n = 2 + Math.floor(hash01(k, I.seed + 11) * 3);
    for (let j = 0; j < n; j += 1) {
      const r = 1.8 + hash01(k * 5 + j, I.seed) * 1.8;
      b.vc(boulder(x + (j - 1) * 2.4, y + j * 0.9 - 0.4, z + (hash01(j, k) - 0.5) * 3, r, k * 31 + j, 0.55));
    }
    taken.push({ x, z, r: 6 });
  }
  yield;

  // Granite whalebacks: broad, low slabs breaking through the turf on the crown and shoulders.
  for (let k = 0; k < 22; k += 1) {
    const a = hash01(k, I.seed + 40) * Math.PI * 2;
    const [x, z] = isletPoint(I, a, 0.15 + hash01(k, I.seed + 41) * 0.72);
    const r = 4.5 + hash01(k, I.seed + 42) * 7;
    if (spec.roadDist(x, z) < r + 5 || taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + r)) continue;
    b.vc(boulder(x, H(x, z) - r * 0.06, z, r, k * 53 + I.seed, 0.08));
  }
  yield;

  // --- Pines and gorse -----------------------------------------------------------------
  const step = 13;
  let trees = 0;
  // Umbrella crowns (≈ 0.48 h wide, shifted ~0.25 h downwind) never interpenetrate (flora/spacing.ts).
  const crowns = new TreeSpacing();
  const kitCrowns: { x: number; z: number; r: number }[] = [];
  for (let gx = -I.rx * 1.2; gx <= I.rx * 1.2; gx += step)
    for (let gz = -I.rx * 1.2; gz <= I.rx * 1.2; gz += step) {
      const x = I.x + gx + (hash01(gx, gz) - 0.5) * step;
      const z = I.z + gz + (hash01(gz, gx) - 0.5) * step;
      const w = isletK(I, x, z);
      if (w.k > 0.8 || w.beach > 0.5) continue;
      // Clumps: a noise-ish density from the hash of a coarse cell.
      const clump = hash01(Math.floor(x / 60), Math.floor(z / 60) + I.seed);
      const roll = hash01(x * 0.37, z * 0.71);
      if (spec.roadDist(x, z) < 7) continue;
      if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + 3)) continue;
      const y = H(x, z);
      // Pines in groves (clumped cells), only the odd straggler between them.
      const dens = clump > 0.5 ? 0.3 + (clump - 0.5) * 1.2 : 0.03;
      if (roll < dens) {
        const h = 5.5 + hash01(x, z + 1) * 4.5 - w.k * 1.5;
        const c = { x: x + LEAN[0] * h * 0.25, z: z + LEAN[1] * h * 0.25, r: h * 0.48 };
        if (!crowns.fits(c.x, c.z, c.r, 6)) continue;
        crowns.add(c.x, c.z, c.r);
        kitCrowns.push(c);
        for (const g of pine(x, y - 0.2, z, h, LEAN[0], LEAN[1], trees + I.seed * 101)) b.vc(g);
        trees += 1;
      } else if (roll > 0.82) {
        b.vc(shrub(x, y, z, 1.0 + hash01(z, x) * 1.2, Math.floor(roll * 1000)));
      }
    }
  addKitTrees("spokes-islet", kitCrowns);
  yield;

  // --- Tide pools on the rock bench ------------------------------------------------------
  for (let k = 0; k < 9; k += 1) {
    const a = I.shelf.a + (hash01(k, I.seed + 20) - 0.5) * I.shelf.w * 1.4;
    const [x, z] = isletPoint(I, a, 0.97 + hash01(k, I.seed + 21) * 0.12);
    const y = H(x, z);
    if (y < 0.25 || y > 1.6) continue;
    const r = 1.1 + hash01(k, I.seed + 22) * 2.2;
    const pool = new THREE.CircleGeometry(r, 10);
    pool.rotateX(-Math.PI / 2);
    pool.scale(1, 1, 0.7 + hash01(k, 3) * 0.5);
    pool.rotateY(hash01(k, 4) * 3);
    pool.translate(x, y + 0.06, z);
    near.vc(paint(pool, k % 3 ? "#2f8fa8" : "#3aa3b5"));
    const rimG = new THREE.TorusGeometry(r, 0.28, 3, 10);
    rimG.rotateX(Math.PI / 2);
    rimG.scale(1, 1, 0.7 + hash01(k, 3) * 0.5);
    rimG.rotateY(hash01(k, 4) * 3);
    rimG.translate(x, y + 0.05, z);
    near.vc(paint(rimG, GRANITE[k % GRANITE.length]));
    // Weed and an anemone or two.
    near.vc(pball(0.25, k % 2 ? "#d9473a" : "#5f8f3a", x + r * 0.4, y + 0.1, z - r * 0.2, 0.6, 5));
  }

  // --- Spray on the exposed side; gulls ---------------------------------------------------
  const sprayPts: { x: number; z: number; dir: number }[] = [];
  for (let k = 0; k < 5; k += 1) {
    const a = I.shelf.a + (k - 2) * 0.32;
    const [x, z] = isletPoint(I, a, 1.04);
    if (H(x, z) > 2.5) continue;
    sprayPts.push({ x, z, dir: a });
  }
  if (sprayPts.length) {
    const sp = sprayBursts(sprayPts, I.seed * 17);
    detail.add(sp.object);
    live.push(sp.update);
  }
  const gc = isletPoint(I, I.shelf.a, 0.6);
  const flock = gullFlock(gc[0], H(gc[0], gc[1]) + 14, gc[1], I.id === "truers" || I.id === "rimhead" ? 9 : 5, I.seed * 9, 36);
  detail.add(flock.object);
  live.push(flock.update);
  yield;

  yield* b.buildSteps(root);
  if (!near.empty) yield* near.buildSteps(detail, false);
  root.add(detail);
  const lod = lodSwitch([detail], 700);
  return spokesKit(root, (t, cam) => {
    lod(cam);
    if (lighthouse) {
      const n = nightness();
      lighthouse.beams.opacity = 0.05 + 0.32 * n;
    }
    if (detail.visible) for (const f of live) f(t);
    else if (lighthouse) live[0]?.(t);
  });
}

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

function chapel(ctx: SiteContext, spec: IsletSpec, b: SpokesBuilder, near: SpokesBuilder, taken: Disc[]) {
  const I = spec.islet;
  const [x, z] = spot(spec, -1.75, 0.42, 9, taken, 10, { ctx, w: 8, d: 12 });
  const road = isletPoint(I, -1.75, 0.0);
  const yaw = facing(x, z, road[0], road[1]);
  const w = 6;
  const l = 10;
  const { lo, hi } = footprint(ctx, x, z, yaw, w + 2, l + 2);
  const y = hi + 0.2;
  registerBuilding({ name: "Hubholm chapel", x, z, w, d: l, yaw, floor: y });
  const g: Geo[] = [];
  // Plinth, whitewashed nave, slate roof, bell-cote on the front gable, door, windows.
  g.push(pbox(w + 0.5, y - lo + 0.5, l + 0.5, "#b8ad9c", 0, lo - y - 0.3, 0));
  g.push(pbox(w, 4.2, l, "#fbf8ef", 0, 0, 0));
  g.push(gable(w, l, 2.8, "#56677a").translate(0, 4.2, 0));
  g.push(pbox(1.8, 3.2, 0.9, "#fbf8ef", 0, 5.6, l / 2 - 0.45));
  g.push(gable(1.8, 0.9, 0.9, "#56677a", 0.15).translate(0, 8.8, l / 2 - 0.45));
  g.push(pcyl(0.38, 0.5, 0.6, "#c99a3a", 0, 6.4, l / 2 - 0.45, 8));
  g.push(pbox(0.1, 1.0, 0.1, "#3a3f44", 0, 9.6, l / 2 - 0.45), pbox(0.6, 0.1, 0.1, "#3a3f44", 0, 10.25, l / 2 - 0.45));
  g.push(pbox(1.3, 2.4, 0.12, "#3e6f8f", 0, 0, l / 2 + 0.02));
  g.push(pbox(1.6, 0.25, 0.2, "#e9e1cf", 0, 2.4, l / 2 + 0.05));
  for (const sd of [-1, 1]) for (const zz of [-2.5, 1.5]) g.push(pbox(0.12, 1.5, 0.8, "#3e6f8f", (sd * w) / 2, 1.6, zz));
  const glow: Geo[] = [pball(0.45, "#ffe9a8", 0, 4.5, l / 2 + 0.06, 1, 8).scale(1, 1, 0.2)];
  for (const gg of g) b.vc(place(gg, x, y, z, yaw));
  for (const gg of glow) b.glow(place(gg, x, y, z, yaw));
  // Walled yard round it with a few crosses.
  const yard = new Facets();
  const W = w / 2 + 5;
  const L = l / 2 + 6;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const wp = (u: number, v: number): XZ => [x + u * c + v * s, z - u * s + v * c];
  const ring: [number, number][] = [[-W, -L], [W, -L], [W, L], [1.2, L], [-1.2, L], [-W, L]];
  for (let k = 0; k < ring.length; k += 1) {
    if (k === 3) continue; // gate
    const [u0, v0] = ring[k];
    const [u1, v1] = ring[(k + 1) % ring.length];
    const n = Math.ceil(Math.hypot(u1 - u0, v1 - v0) / 2);
    for (let j = 0; j < n; j += 1) {
      const a = wp(u0 + ((u1 - u0) * j) / n, v0 + ((v1 - v0) * j) / n);
      const bb = wp(u0 + ((u1 - u0) * (j + 1)) / n, v0 + ((v1 - v0) * (j + 1)) / n);
      const ya = ctx.heightAt(a[0], a[1]);
      const yb = ctx.heightAt(bb[0], bb[1]);
      const p = (q: XZ, yy: number) => ({ x: q[0], y: yy, z: q[1] });
      yard.quad(p(a, ya - 0.3), p(bb, yb - 0.3), p(bb, yb + 1.0), p(a, ya + 1.0), "#f1ece0");
      yard.quad(p(bb, yb - 0.3), p(a, ya - 0.3), p(a, ya + 1.0), p(bb, yb + 1.0), "#e7e0d0");
      yard.quad(p(a, ya + 1.0), p(bb, yb + 1.0), p(bb, yb + 1.0), p(a, ya + 1.0), "#f1ece0");
    }
  }
  b.stone(yard.geometry(), 1);
  for (let k = 0; k < 5; k += 1) {
    const [cx, cz] = wp(-W + 1.5 + k * 1.6, -L + 1.6 + (k % 2) * 1.2);
    const cy = ctx.heightAt(cx, cz);
    near.vc(place(pbox(0.14, 1.1, 0.12, "#d9d4c8", 0, 0, 0), cx, cy, cz, yaw));
    near.vc(place(pbox(0.6, 0.12, 0.12, "#d9d4c8", 0, 0.75, 0), cx, cy, cz, yaw));
  }
  // A bench outside the gate.
  const [bx, bz] = wp(2.5, L + 2);
  near.vc(place(pbox(1.6, 0.4, 0.4, "#8a6442", 0, 0.45, 0), bx, ctx.heightAt(bx, bz), bz, yaw));
  taken.push({ x, z, r: Math.hypot(W, L) + 2 });
}

function cafe(ctx: SiteContext, spec: IsletSpec, b: SpokesBuilder, near: SpokesBuilder, taken: Disc[], rng: () => number, detail: THREE.Group, live: ((t: number) => void)[]) {
  const I = spec.islet;
  const a = I.beach.a;
  const [x, z] = spot(spec, a, 0.76, 8, taken, 9);
  const sea = isletPoint(I, a, 1.2);
  const yaw = facing(x, z, sea[0], sea[1]);
  const { lo, hi } = footprint(ctx, x, z, yaw, 12, 10);
  const y = hi + 0.35;
  const g: Geo[] = [];
  // Timber terrace on stilts, kiosk at the back, striped awning, sign.
  g.push(pbox(12, 0.25, 10, TIMBER.deck, 0, -0.25, 0));
  for (const u of [-5.6, 0, 5.6]) for (const v of [-4.6, 0, 4.6]) g.push(pbox(0.25, y - lo + 0.3, 0.25, TIMBER.pile, u, lo - y - 0.3, v));
  g.push(pbox(7, 3.0, 3.6, "#fbf6ea", 0, 0, -2.9));
  g.push(pbox(7.4, 0.3, 4.0, "#2f7fc2", 0, 3.0, -2.9));
  g.push(pbox(2.6, 1.0, 0.1, "#fbf6ea", -1.6, 1.0, -1.08), pbox(1.0, 2.1, 0.1, "#2f7fc2", 2.2, 0, -1.08));
  for (const u of [-5.9, 5.9]) for (const v of [-0.2, 4.9]) g.push(pbox(0.12, 0.9, 0.12, TIMBER.rail, u, 0, v));
  g.push(pbox(0.1, 0.1, 5.2, TIMBER.rail, -5.9, 0.9, 2.35), pbox(0.1, 0.1, 5.2, TIMBER.rail, 5.9, 0.9, 2.35));
  for (const gg of g) b.vc(place(gg, x, y, z, yaw));
  b.glow(place(pbox(2.4, 0.8, 0.06, "#ffe2a0", -1.6, 1.1, -1.05), x, y, z, yaw));
  for (let k = 0; k < 6; k += 1) b.cloth(place(pbox(1.2, 0.08, 1.6, k % 2 ? "#ffffff" : "#2f7fc2", -3 + k * 1.2, 2.7, -0.4), x, y, z, yaw));
  const t = textGeometry("SPOKES BEACH CAFE", 0.36, "#ffffff");
  b.vc(place(t.translate(0, 3.05, -0.85), x, y, z, yaw));
  // Café sets on the terrace, parasols + loungers on the sand, rowboats drawn up, a bike rack.
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const local = (u: number, v: number): XZ => [x + u * c + v * s, z - u * s + v * c];
  const set = HARBOUR_PROPS.find((p) => p.id === "harbour-cafe-set")!;
  for (const [u, v] of [[-3.5, 1.5], [0, 2.5], [3.5, 1.5], [-2, 4.2], [2.2, 4.2]]) {
    const [px, pz] = local(u, v);
    near.sink.prop(set.build(rng), trs(px, y, pz, yaw + (rng() - 0.5) * 0.5));
  }
  const rack = HARBOUR_PROPS.find((p) => p.id === "harbour-bike-rack");
  if (rack) {
    const [px, pz] = local(-7.5, -2);
    near.sink.prop(rack.build(rng), trs(px, ctx.heightAt(px, pz), pz, yaw + Math.PI / 2));
  }
  const colours = ["#e8503a", "#f2c84b", "#2f9fd0", "#ffffff"];
  for (let k = 0; k < 7; k += 1) {
    const [px, pz] = isletPoint(I, a + (k - 3) * 0.09, 0.88 + (k % 2) * 0.06);
    const py = ctx.heightAt(px, pz);
    if (py < 0.4) continue;
    near.vc(pcyl(0.05, 0.05, 2.3, "#e9e2d4", px, py, pz, 5));
    const canopy = new THREE.ConeGeometry(1.4, 0.6, 8, 1, true);
    canopy.translate(px, py + 2.3, pz);
    near.cloth(paint(canopy, colours[k % colours.length]));
    // A lounger beside it.
    const ly = yaw + (k - 3) * 0.12;
    near.vc(place(pbox(0.7, 0.3, 1.9, "#f4efe4", 0, 0, 0), px + 1.4 * Math.cos(ly), py, pz - 1.4 * Math.sin(ly), ly));
  }
  for (let k = 0; k < 3; k += 1) {
    const [px, pz] = isletPoint(I, a + 0.32 + k * 0.06, 0.98);
    const def = HARBOUR_PROPS.find((p) => p.id === "harbour-rowboat")!;
    near.sink.prop(def.build(rng), trs(px, Math.max(0.1, ctx.heightAt(px, pz)) + 0.05, pz, yaw + 1.3 + k * 0.4, 0, 0.12));
  }
  // One rowboat afloat, moored off the beach.
  const [mx, mz] = isletPoint(I, a - 0.15, 1.3);
  const boat = bobbingBoat("harbour-rowboat", rng, mx, mz, yaw + 1.1);
  detail.add(boat.object);
  live.push(boat.update);
  taken.push({ x, z, r: 11 });
}

function huts(ctx: SiteContext, spec: IsletSpec, b: SpokesBuilder, near: SpokesBuilder, taken: Disc[], rng: () => number, detail: THREE.Group, live: ((t: number) => void)[]) {
  const I = spec.islet;
  const a = I.beach.a;
  const sea = isletPoint(I, a, 1.4);
  const walls = ["#3b3a38", "#5c4a3a", "#6d7f88", "#7a3b2e"];
  const doors = ["#c2412e", "#2f7fc2", "#e2b23a", "#f4efe4"];
  for (let k = 0; k < 4; k += 1) {
    const [x, z] = spot(spec, a + (k - 1.5) * 0.17, 0.64, 6, taken, 4.5, { ctx, w: 4.2, d: 4.6 });
    const yaw = facing(x, z, sea[0], sea[1]) + (k - 1.5) * 0.15;
    const w = 3.4 + (k % 2) * 0.8;
    const d = 4.6;
    const { lo, hi } = footprint(ctx, x, z, yaw, w, d);
    const y = hi + 0.1;
    registerBuilding({ name: `Truer's Rock fishing hut ${k + 1}`, x, z, w, d, yaw, floor: y });
    const g: Geo[] = [];
    g.push(pbox(w + 0.3, y - lo + 0.4, d + 0.3, "#8f8579", 0, lo - y - 0.3, 0));
    g.push(pbox(w, 2.5, d, walls[k], 0, 0, 0));
    // Board-and-batten lines.
    for (let u = -w / 2 + 0.4; u < w / 2; u += 0.55) g.push(pbox(0.06, 2.5, 0.05, "#2a2827", u, 0, d / 2 + 0.02));
    g.push(gable(w, d, 1.5, k % 2 ? "#9c4630" : "#4a4f55").translate(0, 2.5, 0));
    g.push(pbox(1.0, 1.9, 0.08, doors[k], -0.5, 0, d / 2 + 0.06));
    g.push(pbox(0.7, 0.6, 0.08, "#cfe6ef", 0.9, 1.2, d / 2 + 0.06));
    g.push(pcyl(0.12, 0.12, 0.8, "#4a4f55", w / 2 - 0.5, 3.4, -d / 4, 6));
    for (const gg of g) b.vc(place(gg, x, y, z, yaw));
    b.glow(place(pbox(0.5, 0.4, 0.06, "#ffd98a", 0.9, 1.3, d / 2 + 0.1), x, y, z, yaw));
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const local = (u: number, v: number): XZ => [x + u * c + v * s, z - u * s + v * c];
    // Lobster pots stacked by the door; buoys hung on the wall; a net drying on poles.
    for (let j = 0; j < 4; j += 1) {
      const [px, pz] = local(w / 2 + 1.1, d / 2 - 0.4 - (j % 2) * 1.1);
      const py = ctx.heightAt(px, pz) + Math.floor(j / 2) * 0.62;
      const pot = new THREE.CylinderGeometry(0.42, 0.42, 0.9, 8, 1, false, 0, Math.PI);
      pot.rotateZ(Math.PI / 2);
      pot.rotateY(yaw);
      pot.translate(px, py + 0.02, pz);
      near.vc(paint(pot, j % 2 ? "#6b5a3a" : "#3c5a4a"));
      near.vc(pbox(0.9, 0.06, 0.84, "#5a4a32", 0, 0, 0).applyMatrix4(trs(px, py, pz, yaw)));
    }
    for (let j = 0; j < 3; j += 1) {
      const [px, pz] = local(-w / 2 + 0.6 + j * 0.7, d / 2 + 0.25);
      near.vc(pball(0.2, j % 2 ? "#f06a2a" : "#e8e2d4", px, y + 1.8 - j * 0.15, pz, 1.2, 6));
    }
    if (k % 2 === 0) {
      const [p1x, p1z] = local(-w / 2 - 2.5, d / 2 + 2.5);
      const [p2x, p2z] = local(w / 2 + 2.5, d / 2 + 3.2);
      const y1 = ctx.heightAt(p1x, p1z);
      const y2 = ctx.heightAt(p2x, p2z);
      near.vc(prod(v3(p1x, y1, p1z), v3(p1x, y1 + 2.4, p1z), 0.07, TIMBER.weathered, 5));
      near.vc(prod(v3(p2x, y2, p2z), v3(p2x, y2 + 2.4, p2z), 0.07, TIMBER.weathered, 5));
      // The net: a sagging sheet between the poles (cloth, so it stirs in the wind).
      const net = new Facets();
      const n = 8;
      for (let j = 0; j < n; j += 1) {
        const t0 = j / n;
        const t1 = (j + 1) / n;
        const sag = (t: number) => 0.6 * Math.sin(Math.PI * t);
        const P = (t: number, dy: number) => ({ x: p1x + (p2x - p1x) * t, y: y1 + (y2 - y1) * t + 2.35 - sag(t) - dy, z: p1z + (p2z - p1z) * t });
        // One sheet: the cloth material is two-sided (a second, reversed sheet in another shade z-fought it).
        net.quad(P(t0, 1.5), P(t1, 1.5), P(t1, 0), P(t0, 0), k ? "#7f9a74" : "#b89a62");
      }
      near.cloth(net.geometry());
    }
    taken.push({ x, z, r: 6.5 });
  }
  // Crates and nets props on the shore; the jetty out from the beach with boats alongside.
  const crates = HARBOUR_PROPS.find((p) => p.id === "harbour-crates")!;
  const nets = HARBOUR_PROPS.find((p) => p.id === "harbour-nets")!;
  for (let k = 0; k < 4; k += 1) {
    const [px, pz] = isletPoint(I, a + (k - 1.5) * 0.12, 0.88);
    const def = k % 2 ? crates : nets;
    near.sink.prop(def.build(rng), trs(px, ctx.heightAt(px, pz), pz, rng() * 6));
  }
  const j0 = isletPoint(I, a + 0.05, 0.95);
  const j1 = isletPoint(I, a + 0.05, 1.5);
  const jl = Math.hypot(j1[0] - j0[0], j1[1] - j0[1]);
  const ux = (j1[0] - j0[0]) / jl;
  const uz = (j1[1] - j0[1]) / jl;
  const jy = 1.6;
  const jyaw = Math.atan2(ux, uz);
  for (let d = 0; d < jl; d += 3) {
    const px = j0[0] + ux * d;
    const pz = j0[1] + uz * d;
    b.vc(place(pbox(2.4, 0.18, 3.05, TIMBER.deck, 0, jy - 0.18, 0), px, 0, pz, jyaw));
    for (const sd of [-1, 1]) {
      const qx = px + uz * sd * 1.1;
      const qz = pz - ux * sd * 1.1;
      b.vc(prod(v3(qx, Math.min(ctx.heightAt(qx, qz), 0) - 0.5, qz), v3(qx, jy + 0.5, qz), 0.13, TIMBER.pile, 6));
    }
  }
  const ends: [string, number, number][] = [
    ["harbour-fishing-boat", jl - 4, 4.2],
    ["harbour-fishing-boat", jl - 14, -4.2],
    ["harbour-rowboat", jl - 22, 3],
  ];
  for (const [id, d, o] of ends) {
    const px = j0[0] + ux * d + uz * o;
    const pz = j0[1] + uz * d - ux * o;
    if (ctx.heightAt(px, pz) > -0.4) continue;
    const boat = bobbingBoat(id, rng, px, pz, jyaw);
    detail.add(boat.object);
    live.push(boat.update);
  }
  taken.push({ x: (j0[0] + j1[0]) / 2, z: (j0[1] + j1[1]) / 2, r: jl / 2 + 3 });
}

function light(ctx: SiteContext, spec: IsletSpec, b: SpokesBuilder, near: SpokesBuilder, taken: Disc[], root: THREE.Group, live: ((t: number) => void)[]) {
  const I = spec.islet;
  const [x, z] = spokesLighthouse();
  const def = LANDMARK_PROPS.find((p) => p.id === "landmark-lighthouse")!;
  const lh = def.build(createRng(4404));
  const { lo, hi } = footprint(ctx, x, z, 0, 12, 12);
  lh.position.set(x, hi - 0.2, z);
  lh.scale.setScalar(1.6);
  root.add(lh);
  b.stone(pcyl(6.6, 7.4, hi - lo + 1.8, "#ddd6c6", x, lo - 1.0, z, 14), 2);
  // A long beam (two opposed cones) on the rotating lamp: faint by day, bright at dusk.
  const beams = new THREE.MeshBasicMaterial({ color: "#fff4c2", transparent: true, opacity: 0.1, depthWrite: false, blending: THREE.AdditiveBlending });
  beams.userData.outlineParameters = { visible: false };
  const lamp = lh.getObjectByName("lamp");
  if (lamp) {
    for (const sd of [-1, 1]) {
      const cone = new THREE.ConeGeometry(5.5, 70, 14, 1, true);
      cone.translate(0, -35, 0);
      const m = new THREE.Mesh(cone, beams);
      m.rotation.z = (sd * Math.PI) / 2;
      m.renderOrder = 3;
      m.frustumCulled = false;
      lamp.add(m);
    }
  }
  live.push((t) => def.animate?.(lh, t));
  // Keeper's cottage inland of the tower, a white wall round the light station.
  const sea = isletPoint(I, 1.1, 1.3);
  const inland: XZ = [x - (sea[0] - x) * 0.6, z - (sea[1] - z) * 0.6];
  const il = Math.hypot(inland[0] - x, inland[1] - z) || 1;
  const cx0 = x + ((inland[0] - x) / il) * 17;
  const cz0 = z + ((inland[1] - z) / il) * 17;
  // The flattest ground near there (no cottage hanging off the rock on a tall plinth).
  const site = flattestSite(ctx.heightAt, cx0, cz0, 9, 7, facing(cx0, cz0, x, z), 10, (px, pz) => Math.hypot(px - x, pz - z) > 13 && spec.roadDist(px, pz) > 6);
  const cx = site?.x ?? cx0;
  const cz = site?.z ?? cz0;
  const yaw = facing(cx, cz, x, z);
  const fp = footprint(ctx, cx, cz, yaw, 9, 7);
  const house: HouseSpec = {
    w: 8,
    d: 6,
    floors: 1,
    extra: 0.6,
    wall: "#fbfaf4",
    trim: "#ffffff",
    roof: ["#4f6371", "#435562"],
    shutter: "#c2412e",
    roofType: "gable",
    shop: null,
    balcony: false,
    flowers: 0.6,
    chimney: 1,
    doorX: 0,
    seed: 4404,
  };
  const { geo } = houseGeometry(house, fp.hi - fp.lo + 0.4);
  b.vc(place(geo, cx, fp.hi + 0.2, cz, yaw));
  registerBuilding({ name: "Rimhead keeper's cottage", x: cx, z: cz, w: 8, d: 6, yaw, floor: fp.hi + 0.2 });
  const wallR = 27;
  const c0x = (x + cx) / 2;
  const c0z = (z + cz) / 2;
  const n = 40;
  const wall = new Facets();
  for (let k = 0; k < n; k += 1) {
    if (k === Math.round(n * 0.5) || k === Math.round(n * 0.5) + 1) continue;
    const a0 = yaw + (k / n) * Math.PI * 2;
    const a1 = yaw + ((k + 1) / n) * Math.PI * 2;
    const p0: XZ = [c0x + Math.sin(a0) * wallR, c0z + Math.cos(a0) * wallR];
    const p1: XZ = [c0x + Math.sin(a1) * wallR, c0z + Math.cos(a1) * wallR];
    if (spec.roadDist(p0[0], p0[1]) < 6) continue;
    const y0 = ctx.heightAt(p0[0], p0[1]);
    const y1 = ctx.heightAt(p1[0], p1[1]);
    const P = (q: XZ, yy: number) => ({ x: q[0], y: yy, z: q[1] });
    wall.quad(P(p0, y0 - 0.3), P(p1, y1 - 0.3), P(p1, y1 + 0.9), P(p0, y0 + 0.9), "#f4f1e8");
    wall.quad(P(p1, y1 - 0.3), P(p0, y0 - 0.3), P(p0, y0 + 0.9), P(p1, y1 + 0.9), "#ebe6da");
  }
  b.vc(wall.geometry());
  // Signboard + a bench facing the sea.
  near.vc(place(pbox(2.6, 0.7, 0.1, "#1f4e6e", 0, 1.2, 0), cx + 6, ctx.heightAt(cx + 6, cz), cz, yaw));
  near.vc(place(textGeometry("RIMHEAD LIGHT", 0.24, "#ffffff").translate(0, 1.45, 0.06), cx + 6, ctx.heightAt(cx + 6, cz), cz, yaw));
  taken.push({ x: c0x, z: c0z, r: wallR + 3 });
  return { lamp: lamp ?? null, beams };
}
