import * as THREE from "three";
import { createRng } from "../../../core/math";
import { CROWD_UNIFORMS } from "../../event/people";
import { bakedGlowMaterial, bakedMaterial } from "../../props/kit";
import { palmTree } from "../../props/vegetation";
import { addKitTrees } from "../../flora";
import { CROWN } from "../../flora/spacing";
import { KitBaker, kitLod, meshStats, type KitLamp } from "../castle/common";
import { nightFactor, trs } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { cityLamp, lampRecord } from "./landmarks";
import { Mesher, shade, type V } from "./mesher";
import { bandStrip } from "../solid";
import { Facets } from "../spokes/common";

/**
 * Port Cadence waterfront:
 *  - "promenade": the sea-wall esplanade (stone wall face, paving between the
 *    promenade road and the wall, palms, benches, railings, lamps, kiosks) and
 *    the Lido pier pavilion;
 *  - "harbour": the container terminal (quay walls, gantry cranes, container
 *    stacks, warehouses, a moored ship), the marina (pontoons + boats) and the
 *    drawbridge over the marina mouth — the kit draws the riding surface of
 *    the hidden `cadence-drawbridge` edge; its two bascule leaves raise now
 *    and then (visual only) when no rider or camera is near, and a yacht
 *    slips through.
 */

export type Rect = { x0: number; x1: number; z0: number; z1: number };

export type PromenadeSpec = {
  /** Promenade centreline (road ys). */
  road: PathXZ;
  half: number;
  /** Sea-wall line x and z range. */
  wall: { x: number; z0: number; z1: number };
  quayY: number;
  /** Lido pier deck centreline (drawn by the generic bridge deck). */
  pier: PathXZ;
  /** z where the pier deck leaves / rejoins the promenade (esplanade + wall gaps). */
  pierZ: number[];
  seed: number;
};

export type HarbourSpec = {
  docks: Rect;
  marina: Rect;
  mouth: Rect;
  wallX: number;
  quayY: number;
  deckY: number;
  /** Hidden drawbridge edge centreline (with the riding ys). */
  bridge: PathXZ;
  half: number;
  /** Dock road centreline (containers keep clear). */
  dockRoad: PathXZ;
  seed: number;
};

export type WaterfrontBuild = KitBuild & { lamps: KitLamp[] };

const STONE = "#d9c9a8";
const STONE_DK = "#a8977c";
const PAVING = "#e4dccb";
const RAIL = "#2c3a46";
const SEA_FLOOR = -5.5;

let palmCache: ReturnType<typeof palmTree> | null = null;
let lampCache: { pole: THREE.BufferGeometry; glow: THREE.BufferGeometry; heads: V[] } | null = null;
function lampGeo() {
  if (!lampCache) {
    const m = new Mesher();
    const g = new Mesher();
    const heads = cityLamp(m, g, false);
    lampCache = { pole: m.geometry(), glow: g.geometry(), heads };
  }
  return lampCache;
}

/** Vertical wall face along a polyline segment, from `top` down to `bottom`, facing `n`. */
function wallFace(m: Mesher, ax: number, az: number, bx: number, bz: number, top: number, bottom: number, colour: string) {
  m.quad([ax, bottom, az], [bx, bottom, bz], [bx, top, bz], [ax, top, az], colour);
}

/** Railing (posts + two rails) from a to b at height y. */
function railing(m: Mesher, a: [number, number], b: [number, number], y: number, step = 2.5) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.round(L / step));
  for (let i = 0; i <= n; i++) {
    const x = a[0] + ((b[0] - a[0]) * i) / n;
    const z = a[1] + ((b[1] - a[1]) * i) / n;
    m.box(x - 0.05, x + 0.05, y, y + 1.05, z - 0.05, z + 0.05, RAIL, 0b110111);
  }
  m.bar([a[0], y + 1.05, a[1]], [b[0], y + 1.05, b[1]], 0.07, RAIL);
  m.bar([a[0], y + 0.55, a[1]], [b[0], y + 0.55, b[1]], 0.04, RAIL);
}

function bench(m: Mesher, x: number, y: number, z: number, yaw: number) {
  const b = new Mesher();
  b.box(-0.9, 0.9, 0.42, 0.5, -0.22, 0.22, "#7a4b2a", 0b110111);
  b.box(-0.9, 0.9, 0.55, 0.9, -0.25, -0.2, "#7a4b2a", 0b110011);
  for (const x0 of [-0.75, 0.75]) b.box(x0 - 0.04, x0 + 0.04, 0, 0.45, -0.2, 0.2, RAIL, 0b110011);
  append(m, b, trs(x, y, z, yaw));
}

/** Append mesher `b` (local) into `m` transformed by `M`. */
function append(m: Mesher, b: Mesher, M: THREE.Matrix4) {
  const g = b.geometry(M);
  const p = g.attributes.position.array as Float32Array;
  const n = g.attributes.normal.array as Float32Array;
  const c = g.attributes.color.array as Float32Array;
  for (let i = 0; i < p.length; i++) {
    m.pos.push(p[i]);
    m.nor.push(n[i]);
    m.col.push(c[i]);
  }
}

function kiosk(m: Mesher, glow: Mesher, c: string) {
  m.prism(0, 0, 0, 1.6, 2.6, 8, "#f4f1ea", false);
  m.prism(0, 2.6, 0, 2.3, 0.9, 8, c, true, 0.3);
  m.prism(0, 3.5, 0, 0.08, 0.8, 4, RAIL);
  glow.prism(0, 1.0, 0, 1.62, 1.0, 8, "#ffe2a8", false);
}

// ---------------------------------------------------------------- promenade

export function* promenadeSteps(ctx: SiteContext, spec: PromenadeSpec): KitSteps<WaterfrontBuild> {
  const rng = createRng(spec.seed);
  const baker = new KitBaker(1600, 1600);
  const lamps: KitLamp[] = [];
  const H = ctx.heightAt;
  const W = spec.wall;
  const qy = spec.quayY;
  const road = spec.road;
  // Road elevation at z (the promenade runs north–south along x ≈ const).
  const roadAt = (z: number) => {
    let best = road[0];
    let d = Infinity;
    for (const p of road) {
      const dd = Math.abs(p.z - z);
      if (dd < d) {
        d = dd;
        best = p;
      }
    }
    return best;
  };

  // Sea wall face + coping; esplanade paving from the road's sea edge to the wall.
  const solid = new Mesher();
  const detail = new Mesher();
  const glow = new Mesher();
  const step = 10;
  // Where the pier deck crosses the esplanade + wall (it leaves the promenade at these z).
  const gaps = spec.pierZ;
  const inGap = (z0: number, z1: number) => gaps.some((g) => z1 > g - 6 && z0 < g + 6);
  for (let z = W.z0; z < W.z1; z += step) {
    const z1 = Math.min(W.z1, z + step);
    const top = qy + 0.35;
    // Wall face (sea side, facing +x) with a darker tide band.
    solid.quad([W.x, SEA_FLOOR, z1], [W.x, SEA_FLOOR, z], [W.x, top, z], [W.x, top, z1], STONE);
    solid.quad([W.x + 0.02, SEA_FLOOR, z1], [W.x + 0.02, SEA_FLOOR, z], [W.x + 0.02, 0.6, z], [W.x + 0.02, 0.6, z1], "#5e6b5a");
    if (inGap(z, z1)) continue;
    // Coping stones on top.
    solid.box(W.x - 0.8, W.x + 0.25, top, top + 0.3, z, z1, "#efe5d2", 0b110101);
    // Esplanade paving between the road's sea-side edge and the wall.
    const r0 = roadAt(z);
    const r1 = roadAt(z1);
    const ex0 = r0.x + spec.half + 0.25;
    const ex1 = r1.x + spec.half + 0.25;
    const y0 = (r0.y ?? qy) + 0.14;
    const y1 = (r1.y ?? qy) + 0.14;
    solid.quad([ex1, y1, z1], [W.x - 0.8, top, z1], [W.x - 0.8, top, z], [ex0, y0, z], PAVING);
    solid.quad([ex1, y1 - 0.12, z1], [ex1, y1, z1], [ex0, y0, z], [ex0, y0 - 0.12, z], "#b5aea2");
  }
  // Ladders + mooring rings every 60 m.
  for (let z = W.z0 + 30; z < W.z1; z += 60) {
    for (const dz of [-0.3, 0.3]) solid.bar([W.x + 0.15, -1, z + dz], [W.x + 0.15, qy + 0.3, z + dz], 0.05, RAIL);
    for (let y = -0.6; y < qy; y += 0.4) solid.bar([W.x + 0.15, y, z - 0.3], [W.x + 0.15, y, z + 0.3], 0.03, RAIL);
  }
  yield;

  // Railing along the wall top, palms, benches, lamps, kiosks.
  const palms = (palmCache ??= palmTree());
  const L = lampGeo();
  const m4 = new THREE.Matrix4();
  let k = 0;
  for (let z = W.z0 + 4; z < W.z1 - 4; z += 14, k++) {
    if (!inGap(z, z + 14)) railing(detail, [W.x - 0.45, z], [W.x - 0.45, Math.min(W.z1 - 2, z + 14)], qy + 0.35);
    const xPalm = W.x - 14;
    const yP = H(xPalm, z) + 0.12;
    // Keep clear of the velodrome loop / pier junctions on the road edge (they cross the esplanade).
    if (inGap(z - 6, z + 6)) continue;
    const yaw = rng() * 6.28;
    const sc = 0.9 + rng() * 0.25;
    trs(xPalm, Math.max(yP, qy + 0.2), z, yaw, 0, 0, sc, m4);
    addKitTrees("cadence-promenade", [{ x: xPalm, z, r: CROWN.palm! * sc }]);
    baker.geo((palms.mid ?? palms.lo).clone(), m4, "near");
    baker.geo(palms.lo.clone(), m4, "far", bakedMaterial(), false);
    if (k % 2 === 0) bench(detail, W.x - 6, qy + 0.35, z + 7, -Math.PI / 2);
    if (k % 2 === 1) {
      const lx = W.x - 3;
      const lz = z + 7;
      const ly = qy + 0.35;
      const yaw = -Math.PI / 2;
      trs(lx, ly, lz, yaw, 0, 0, 1, m4);
      baker.geo(L.pole.clone(), m4, "detail");
      baker.geo(L.glow.clone(), m4, "detail", bakedGlowMaterial(), false);
      for (const h of L.heads) lamps.push(lampRecord(lx, ly, lz, yaw, h));
    }
    if (k % 18 === 9) {
      const kk = new Mesher();
      const kg = new Mesher();
      kiosk(kk, kg, ["#e2483d", "#2f6fd0", "#2aa69a"][k % 3]);
      const M = trs(W.x - 22, qy + 0.3, z, 0);
      // Kiosk + its lights baked per kiosk (same detail chunk), so the lights hide with it.
      baker.geo(kk.geometry(M), undefined, "detail");
      baker.geo(kg.geometry(M), undefined, "detail", bakedGlowMaterial(), false);
    }
    if (k % 6 === 0) yield;
  }

  // Lido pier pavilion: inside the pier loop, on piles over the water.
  {
    const pier = spec.pier;
    let cx = 0;
    let cz = 0;
    for (const p of pier) {
      cx += p.x;
      cz += p.z;
    }
    cx /= pier.length;
    cz /= pier.length;
    let maxX = -Infinity;
    for (const p of pier) maxX = Math.max(maxX, p.x);
    const px = (cx + maxX) / 2 - 6;
    const deck = qy + 0.5;
    const pav = new Mesher();
    const pg = new Mesher();
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) pav.prism(i * 4, SEA_FLOOR, j * 4, 0.3, deck - SEA_FLOOR, 6, "#6b5038", false);
    pav.box(-10, 10, deck, deck + 0.4, -10, 10, "#a07850", 0b111111, "#c49a6a");
    pav.box(-6, 6, deck + 0.4, deck + 4.2, -6, 6, "#f4f1ea", 0b110011);
    // Striped pyramid roof + flag.
    const rt = deck + 4.2;
    const corners: V[] = [
      [-7, rt, 7],
      [7, rt, 7],
      [7, rt, -7],
      [-7, rt, -7],
    ];
    for (let s = 0; s < 4; s++) pav.tri(corners[s], corners[(s + 1) % 4], [0, rt + 4, 0], s % 2 ? "#e2483d" : "#f4f1ea");
    pav.prism(0, rt + 4, 0, 0.06, 2.4, 4, RAIL);
    pav.quad([0, rt + 5.6, 0.05], [1.6, rt + 5.6, 0.05], [1.6, rt + 6.4, 0.05], [0, rt + 6.4, 0.05], "#2f6fd0");
    for (const [nx, nz] of [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ]) {
      const fx = nx * 6.02;
      const fz = nz * 6.02;
      const rx = nz;
      const rz = -nx;
      pg.quad([fx - rx * 4, deck + 1.2, fz - rz * 4], [fx + rx * 4, deck + 1.2, fz + rz * 4], [fx + rx * 4, deck + 3.4, fz + rz * 4], [fx - rx * 4, deck + 3.4, fz - rz * 4], "#ffe2a8");
    }
    railing(pav, [-9.8, -9.8], [9.8, -9.8], deck + 0.4, 2.5);
    railing(pav, [9.8, -9.8], [9.8, 9.8], deck + 0.4, 2.5);
    railing(pav, [9.8, 9.8], [-9.8, 9.8], deck + 0.4, 2.5);
    railing(pav, [-9.8, 9.8], [-9.8, -9.8], deck + 0.4, 2.5);
    const M = trs(px, 0, cz, 0);
    baker.geo(pav.geometry(M), undefined, "solid");
    baker.geo(pg.geometry(M), undefined, "solid", bakedGlowMaterial(), false);
    lamps.push(lampRecord(px, deck, cz, 0, [0, 3, 0], 22, 2.6));
    // Lamps along the pier deck.
    for (let i = 4; i < pier.length - 4; i += 8) {
      const p = pier[i];
      const q = pier[i + 1];
      const tx = q.x - p.x;
      const tz = q.z - p.z;
      const l = Math.hypot(tx, tz) || 1;
      // On the deck between the carriageway (half 3.5) and the timber railing
      // (half + 0.45, render/roadBridges.ts), not out over the water.
      const ox = (-tz / l) * 3.72;
      const oz = (tx / l) * 3.72;
      const y = (p.y ?? deck) + 0.02;
      const yaw = Math.atan2(-ox, -oz);
      trs(p.x + ox, y, p.z + oz, yaw, 0, 0, 1, m4);
      baker.geo(L.pole.clone(), m4, "detail");
      baker.geo(L.glow.clone(), m4, "detail", bakedGlowMaterial(), false);
      for (const h of L.heads) lamps.push(lampRecord(p.x + ox, y, p.z + oz, yaw, h));
    }
  }
  yield;

  baker.geo(solid.geometry(), undefined, "solid", bakedMaterial(), false);
  baker.geo(detail.geometry(), undefined, "detail", bakedMaterial(), false);
  if (!glow.isEmpty()) baker.geo(glow.geometry(), undefined, "solid", bakedGlowMaterial(), false);
  const built = yield* baker.buildSteps("cadence-promenade");
  const root = built.root;
  const lod = kitLod(built, 320, 220);
  return {
    object: root,
    update: (_t, camera) => lod(camera),
    dispose: () => root.traverse((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.dispose()),
    stats: meshStats(root),
    lamps,
  };
}

// ---------------------------------------------------------------- harbour

const CONTAINER = ["#c8453a", "#2f6fd0", "#2f8f5a", "#e1a23a", "#6b7d8c", "#e8e2d4", "#8b2f4b", "#d9673c", "#2aa69a", "#1f3b6e"];

function container(m: Mesher, x: number, y: number, z: number, along: "x" | "z", colour: string, len = 12.2) {
  const w = 2.44;
  const h = 2.59;
  const [hx, hz] = along === "x" ? [len / 2, w / 2] : [w / 2, len / 2];
  m.box(x - hx, x + hx, y, y + h, z - hz, z + hz, colour, 0b110111, shade(colour, 0.85));
  // Door end + ribs (cheap: darker end caps).
  if (along === "x") m.box(x + hx, x + hx + 0.02, y + 0.1, y + h - 0.1, z - hz + 0.1, z + hz - 0.1, shade(colour, 0.7), 1);
  else m.box(x - hx + 0.1, x + hx - 0.1, y + 0.1, y + h - 0.1, z + hz, z + hz + 0.02, shade(colour, 0.7), 16);
}

/** Ship-to-shore gantry crane, legs straddling the quay edge (local: boom along +X over the water). */
function gantryCrane(m: Mesher, colour: string) {
  const legH = 30;
  const gauge = 18;
  const span = 16;
  for (const x of [-gauge / 2, gauge / 2]) {
    for (const z of [-span / 2, span / 2]) m.box(x - 0.6, x + 0.6, 0, legH, z - 0.6, z + 0.6, colour, 0b110111);
    m.box(x - 0.5, x + 0.5, legH * 0.45, legH * 0.45 + 1.2, -span / 2, span / 2, colour, 0b110111);
    m.box(x - 0.8, x + 0.8, 0, 1.2, -span / 2 - 1.5, span / 2 + 1.5, "#3a3d44", 0b110111);
  }
  for (const z of [-span / 2, span / 2]) m.box(-gauge / 2 - 0.6, gauge / 2 + 0.6, legH, legH + 2, z - 0.6, z + 0.6, colour, 0b110111);
  // Boom (back over the quay, out over the water) + machinery house + A-frame.
  m.box(-30, 52, legH + 4, legH + 6.5, -2.2, 2.2, colour, 0b110111);
  m.box(-28, -16, legH + 6.5, legH + 11, -4, 4, "#e9ecef", 0b110111);
  m.bar([gauge / 2, legH + 2, 0], [0, legH + 22, 0], 0.9, colour);
  m.bar([-gauge / 2, legH + 2, 0], [0, legH + 22, 0], 0.9, colour);
  m.bar([0, legH + 22, 0], [50, legH + 6.5, 0], 0.4, "#2a2d33");
  m.bar([0, legH + 22, 0], [-28, legH + 11, 0], 0.4, "#2a2d33");
  // Trolley + spreader hanging over the ship.
  m.box(24, 28, legH + 2.5, legH + 4, -2.5, 2.5, "#3a3d44", 0b110111);
  m.bar([26, legH + 2.5, -1], [26, legH - 10, -1], 0.08, "#2a2d33");
  m.bar([26, legH + 2.5, 1], [26, legH - 10, 1], 0.08, "#2a2d33");
  m.box(22, 30, legH - 10.6, legH - 10, -1.3, 1.3, "#f6c945", 0b110111);
}

/** Container ship hull along local Z (bow +Z), waterline y 0. */
function ship(m: Mesher, rng: () => number) {
  const L = 160;
  const B = 26;
  const hull = "#26406e";
  const z0 = -L / 2;
  const z1 = L / 2;
  const top = 9;
  const bot = -6;
  // Sides (bow tapers to a point).
  const bow = z1 - 22;
  for (const s of [-1, 1]) {
    const x = (s * B) / 2;
    const q = (a: V, b: V, c: V, d: V) => (s > 0 ? m.quad(a, b, c, d, hull) : m.quad(b, a, d, c, shade(hull, 0.85)));
    q([x, bot, z1 - 22], [x, bot, z0], [x, top, z0], [x, top, z1 - 22]);
    if (s > 0) {
      m.quad([0, bot, z1], [x, bot, bow], [x, top, bow], [0, top + 1.5, z1 + 4], hull);
    } else {
      m.quad([x, bot, bow], [0, bot, z1], [0, top + 1.5, z1 + 4], [x, top, bow], shade(hull, 0.85));
    }
    // Boot-topping (red under the waterline-ish band).
    if (s > 0) m.quad([x + 0.02, -1.2, z1 - 22], [x + 0.02, -1.2, z0], [x + 0.02, 0.6, z0], [x + 0.02, 0.6, z1 - 22], "#b5392f");
    else m.quad([x - 0.02, -1.2, z0], [x - 0.02, -1.2, z1 - 22], [x - 0.02, 0.6, z1 - 22], [x - 0.02, 0.6, z0], "#b5392f");
  }
  m.quad([B / 2, bot, z0], [-B / 2, bot, z0], [-B / 2, top, z0], [B / 2, top, z0], shade(hull, 0.75));
  // Deck.
  m.quad([-B / 2, top, z1 - 22], [B / 2, top, z1 - 22], [B / 2, top, z0], [-B / 2, top, z0], "#8a3b3b");
  m.tri([-B / 2, top, bow], [0, top + 1.5, z1 + 4], [B / 2, top, bow], "#8a3b3b");
  // Bridge house at the stern.
  m.box(-B / 2 + 1, B / 2 - 1, top, top + 16, z0 + 4, z0 + 16, "#f4f1ea", 0b110111);
  m.box(-B / 2 - 1, B / 2 + 1, top + 14, top + 15.5, z0 + 13, z0 + 17, "#f4f1ea", 0b110111);
  m.box(-B / 2 + 1.2, B / 2 - 1.2, top + 12.5, top + 14, z0 + 16, z0 + 16.05, "#2c3846", 0b010000);
  m.box(-2, 2, top + 16, top + 24, z0 + 6, z0 + 10, "#d9362b", 0b110111, "#1d1b20");
  // Container rows on deck.
  for (let z = z0 + 20; z < z1 - 26; z += 13) {
    const tiers = 2 + Math.floor(rng() * 3);
    for (let t = 0; t < tiers; t++) for (let x = -B / 2 + 2.2; x < B / 2 - 2; x += 2.5) if (rng() < 0.92) container(m, x, top + t * 2.6, z, "z", CONTAINER[Math.floor(rng() * CONTAINER.length)], 12);
  }
}

function warehouse(m: Mesher, w: number, d: number, h: number, colour: string, sign: string) {
  m.box(-w / 2, w / 2, -1, h, -d / 2, d / 2, colour, 0b110011);
  // Sawtooth roof along Z.
  const teeth = Math.max(2, Math.round(w / 8));
  for (let i = 0; i < teeth; i++) {
    const x0 = -w / 2 + (w * i) / teeth;
    const x1 = x0 + w / teeth;
    m.quad([x0, h, d / 2], [x1, h + 3, d / 2], [x1, h + 3, -d / 2], [x0, h, -d / 2], "#8d939a");
    m.quad([x1, h, d / 2], [x1, h, -d / 2], [x1, h + 3, -d / 2], [x1, h + 3, d / 2], "#3a4a5c");
    m.tri([x0, h, d / 2], [x1, h, d / 2], [x1, h + 3, d / 2], colour);
    m.tri([x1, h, -d / 2], [x0, h, -d / 2], [x1, h + 3, -d / 2], colour);
  }
  // Roller doors on the long side + a painted name band.
  for (let x = -w / 2 + 6; x < w / 2 - 4; x += 12) m.box(x - 2.5, x + 2.5, 0, 5, d / 2, d / 2 + 0.05, "#5c5f66", 0b010000);
  m.box(-w / 2 + 2, w / 2 - 2, h - 2.2, h - 0.6, d / 2, d / 2 + 0.04, sign, 0b010000);
}

/** Yacht along local Z (bow +Z), waterline y 0. */
export function yacht(m: Mesher, hull: string, mast = 14) {
  const s0 = m.pos.length;
  m.quad([1.4, -0.4, -5], [1.4, -0.4, 3], [1.5, 1.1, 3.5], [1.5, 1.1, -5], hull);
  m.quad([-1.4, -0.4, 3], [-1.4, -0.4, -5], [-1.5, 1.1, -5], [-1.5, 1.1, 3.5], shade(hull, 0.85));
  m.quad([1.4, -0.4, 3], [0, -0.4, 5.5], [0, 1.3, 6.2], [1.5, 1.1, 3.5], hull);
  m.quad([0, -0.4, 5.5], [-1.4, -0.4, 3], [-1.5, 1.1, 3.5], [0, 1.3, 6.2], shade(hull, 0.85));
  m.quad([-1.5, 1.1, -5], [1.5, 1.1, -5], [1.5, 1.1, 3.5], [-1.5, 1.1, 3.5], "#e8dcc4");
  m.tri([-1.5, 1.1, 3.5], [1.5, 1.1, 3.5], [0, 1.3, 6.2], "#e8dcc4");
  m.quad([-1.5, -0.4, -5], [1.5, -0.4, -5], [1.5, 1.1, -5], [-1.5, 1.1, -5], shade(hull, 0.7));
  m.flip(s0);
  m.box(-0.9, 0.9, 1.1, 1.9, -3, 0.5, "#f4f1ea", 0b110111);
  if (mast > 0) {
    m.prism(0, 1.1, 1, 0.08, mast, 4, "#d7d9dc");
    m.bar([0, 2.4, 1], [0, 2.4, -4], 0.06, "#d7d9dc");
  }
}

export type HarbourBuild = WaterfrontBuild & { bridge: { raised: () => number } };

export function* harbourSteps(ctx: SiteContext, spec: HarbourSpec): KitSteps<HarbourBuild> {
  const rng = createRng(spec.seed + 5);
  const baker = new KitBaker(1000, 1000);
  const lamps: KitLamp[] = [];
  const H = ctx.heightAt;
  const qy = spec.quayY;
  const D = spec.docks;
  const Mr = spec.marina;
  const Mo = spec.mouth;
  const solid = new Mesher();
  const detail = new Mesher();
  const glow = new Mesher();
  const top = qy + 0.3;

  // --- Quay walls (stone faces down to the sea floor) round the water.
  const walls: [number, number, number, number][] = [
    // Docks: east face (sea) and the south face along the mouth.
    [D.x1, D.z1, D.x1, D.z0],
    [Mo.x0, Mo.z0, D.x1, Mo.z0],
    // Marina basin: north, west, south; mouth south edge to the sea wall.
    [Mr.x1, Mr.z0, Mr.x0, Mr.z0],
    [Mr.x0, Mr.z0, Mr.x0, Mr.z1],
    [Mr.x0, Mr.z1, Mr.x1, Mr.z1],
    [Mr.x1, Mr.z1, Mr.x1, Mo.z1],
    [Mo.x0, Mo.z1, spec.wallX, Mo.z1],
    [Mr.x1, Mo.z0, Mr.x1, Mr.z0],
  ];
  // The drawbridge's abutments replace the quay wall where the road crosses the mouth (a wall there would cut across the road).
  const brX = spec.bridge[0]?.x ?? 0;
  const AB_HALF = spec.half + 7.5;
  const AB_LEN = 12;
  const cutWalls: [number, number, number, number][] = [];
  for (const w of walls) {
    const [ax, az, bx, bz] = w;
    const crosses = Math.abs(az - bz) < 0.01 && (Math.abs(az - Mo.z0) < 0.01 || Math.abs(az - Mo.z1) < 0.01) && Math.min(ax, bx) < brX - AB_HALF && Math.max(ax, bx) > brX + AB_HALF;
    if (!crosses) {
      cutWalls.push(w);
      continue;
    }
    const s = Math.sign(bx - ax);
    cutWalls.push([ax, az, brX - s * AB_HALF, bz], [brX + s * AB_HALF, az, bx, bz]);
  }
  for (const [ax, az, bx, bz] of cutWalls) {
    const L = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(L / 20));
    for (let i = 0; i < n; i++) {
      const x0 = ax + ((bx - ax) * i) / n;
      const z0 = az + ((bz - az) * i) / n;
      const x1 = ax + ((bx - ax) * (i + 1)) / n;
      const z1 = az + ((bz - az) * (i + 1)) / n;
      wallFace(solid, x0, z0, x1, z1, top, SEA_FLOOR, STONE);
      wallFace(solid, x1, z1, x0, z0, top, SEA_FLOOR, STONE_DK);
      solid.bar([x0, top + 0.12, z0], [x1, top + 0.12, z1], 0.5, "#efe5d2");
    }
  }
  yield;

  // --- Container terminal: gantry cranes on the east quay, a moored ship, stacks, sheds.
  const roadD = (x: number, z: number) => {
    let d = Infinity;
    for (let i = 0; i + 1 < spec.dockRoad.length; i++) {
      const a = spec.dockRoad[i];
      const b = spec.dockRoad[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
      d = Math.min(d, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
    }
    return d;
  };
  // Apron paving (concrete) over the whole terminal, with yellow lane lines.
  for (let z = D.z0; z < D.z1; z += 20) {
    for (let x = D.x0; x < D.x1; x += 40) {
      const x1 = Math.min(D.x1, x + 40);
      const z1 = Math.min(D.z1, z + 20);
      if (roadD((x + x1) / 2, (z + z1) / 2) < 12) continue;
      const y = (xx: number, zz: number) => Math.max(H(xx, zz), qy - 0.3) + 0.06;
      solid.quad([x, y(x, z1), z1], [x1, y(x1, z1), z1], [x1, y(x1, z), z], [x, y(x, z), z], "#b9b4aa");
    }
  }
  // Crane quay: a concrete deck along the east quay (top = the quay coping level, down below the
  // apron so no ground shows under it) carrying the two crane rails; the cranes' bogies sit on the rails.
  const cq0 = D.x1 - 23;
  const railTop = top + 0.18;
  solid.box(cq0, D.x1 - 0.25, qy - 1.5, top, D.z0 + 12, D.z1 - 12, "#b9b4aa", 0b111111, "#c9c4b8");
  for (const dx of [-19, -1]) solid.box(D.x1 + dx - 0.12, D.x1 + dx + 0.12, top, railTop, D.z0 + 16, D.z1 - 16, "#5c5f66", 0b110111);
  const cranes = [D.z0 + 150, D.z0 + 290, D.z0 + 430];
  for (let i = 0; i < cranes.length; i++) {
    const m = new Mesher();
    gantryCrane(m, i % 2 ? "#d9362b" : "#2f6fd0");
    baker.geo(m.geometry(trs(D.x1 - 10, railTop, cranes[i], 0)), undefined, "solid");
  }
  {
    const m = new Mesher();
    ship(m, rng);
    baker.geo(m.geometry(trs(D.x1 + 16, 0, D.z0 + 300, 0)), undefined, "solid");
  }
  yield;
  // Stacks: blocks of 5 rows × 6 bays, 1–4 high, aisles between.
  const stacks = new Mesher();
  for (let bz = D.z0 + 40; bz < D.z1 - 70; bz += 40) {
    for (let bx = D.x0 + 230; bx < D.x1 - 40; bx += 76) {
      for (let row = 0; row < 5; row++) {
        for (let bay = 0; bay < 5; bay++) {
          const x = bx + bay * 12.6;
          const z = bz + row * 2.8;
          if (roadD(x, z) < 14 || x > D.x1 - 34) continue;
          const tiers = 1 + Math.floor(rng() * 4);
          const y = Math.max(H(x, z), qy - 0.3) + 0.06;
          for (let t = 0; t < tiers; t++) container(stacks, x, y + t * 2.6, z, "x", CONTAINER[Math.floor(rng() * CONTAINER.length)]);
        }
      }
    }
  }
  baker.geo(stacks.geometry(), undefined, "near");
  // Far version: one box per block.
  const farStacks = new Mesher();
  for (let bz = D.z0 + 40; bz < D.z1 - 70; bz += 40) {
    for (let bx = D.x0 + 230; bx < D.x1 - 40; bx += 76) {
      const y = qy;
      farStacks.box(bx - 6, Math.min(bx + 56, D.x1 - 34), y, y + 6.5, bz - 1.2, bz + 12.4, CONTAINER[Math.floor(rng() * 5)], 0b110111);
    }
  }
  baker.geo(farStacks.geometry(), undefined, "far", bakedMaterial(), false);
  // Warehouses along the north edge of the terminal + the old brick sheds west of the dock road.
  const sheds: [number, number, number, number, string][] = [
    [D.x0 + 300, D.z0 + 16, 90, 26, "#c9ccd0"],
    [D.x0 + 410, D.z0 + 16, 70, 26, "#b8c4cf"],
    [D.x0 + 90, D.z0 + 150, 60, 30, "#b5654a"],
    [D.x0 + 90, D.z0 + 260, 60, 30, "#a85a40"],
  ];
  for (const [x, z, w, d, c] of sheds) {
    if (roadD(x, z) < d / 2 + 14) continue;
    const m = new Mesher();
    warehouse(m, w, d, 11, c, ["#2f6fd0", "#e2483d"][Math.floor(rng() * 2)]);
    const y = Math.max(H(x, z), qy - 0.3) + 0.06;
    baker.geo(m.geometry(trs(x, y, z, 0)), undefined, "solid");
  }
  // Terminal boundary: a low wall with a chain-link fence on it either side of the dock road where
  // it runs through the terminal (stopping short of every other road and of the drawbridge), with
  // two sliding gates on each side.
  {
    const fence = new Mesher();
    const ground = (x: number, z: number) => Math.max(H(x, z), qy - 0.3) + 0.06;
    const dr = spec.dockRoad;
    // Resample the road at ~1.5 m with unit normals.
    const line: { x: number; z: number; nx: number; nz: number; s: number }[] = [];
    let acc = 0;
    for (let i = 0; i + 1 < dr.length; i++) {
      const a = dr[i];
      const b = dr[i + 1];
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      if (L < 1e-3) continue;
      const n = Math.max(1, Math.round(L / 1.5));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        line.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, nx: -(b.z - a.z) / L, nz: (b.x - a.x) / L, s: acc + L * t });
      }
      acc += L;
    }
    const OFF = 7.2;
    const inTerminal = (x: number, z: number) => x > D.x0 + 3 && x < cq0 - 3 && z > D.z0 + 3 && z < Mo.z0 - AB_LEN - 3;
    const clearOfRoads = (x: number, z: number) => (ctx.roadDistance?.(x, z) ?? Infinity) > 2.2 && roadD(x, z) > OFF - 0.6;
    for (const sd of [-1, 1]) {
      const ok = line.map((p) => {
        const x = p.x + p.nx * sd * OFF;
        const z = p.z + p.nz * sd * OFF;
        return inTerminal(x, z) && clearOfRoads(x, z);
      });
      const inside = line.filter((_, i) => ok[i]);
      if (inside.length < 4) continue;
      const s0 = inside[0].s;
      const s1 = inside[inside.length - 1].s;
      const gates = [s0 + (s1 - s0) * 0.33, s0 + (s1 - s0) * 0.7];
      const GATE = 5;
      const inGate = (s: number) => gates.some((g) => Math.abs(s - g) < GATE);
      // Runs of consecutive fence points.
      const runs: (typeof line)[] = [];
      let cur: typeof line = [];
      for (let i = 0; i < line.length; i++) {
        if (ok[i] && !inGate(line[i].s)) cur.push(line[i]);
        else if (cur.length) {
          runs.push(cur);
          cur = [];
        }
      }
      if (cur.length) runs.push(cur);
      for (const run of runs) {
        if (run.length < 2) continue;
        const pts = run.map((p) => {
          const x = p.x + p.nx * sd * OFF;
          const z = p.z + p.nz * sd * OFF;
          return { x, z, y: ground(x, z), nx: p.nx, nz: p.nz };
        });
        // Wall: closed strip (sides, top, end caps), 0.36 thick, 0.6 high, footing below the apron.
        const w = 0.18;
        const c = (p: (typeof pts)[number], side: number, y: number): V => [p.x + p.nx * side * w, y, p.z + p.nz * side * w];
        const lo = (p: (typeof pts)[number]) => p.y - 0.4;
        const hi = (p: (typeof pts)[number]) => p.y + 0.6;
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          const face = (side: number, col: string) => {
            const q: [V, V, V, V] = [c(a, side, lo(a)), c(b, side, lo(b)), c(b, side, hi(b)), c(a, side, hi(a))];
            // Winding by outward test (side * normal).
            const u = [q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]];
            const v = [q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]];
            const nx = u[1] * v[2] - u[2] * v[1];
            const nz = u[0] * v[1] - u[1] * v[0];
            if (nx * a.nx * side + nz * a.nz * side >= 0) fence.quad(q[0], q[1], q[2], q[3], col);
            else fence.quad(q[3], q[2], q[1], q[0], col);
          };
          face(1, "#c9c2b4");
          face(-1, "#c9c2b4");
          const t: [V, V, V, V] = [c(a, -1, hi(a)), c(b, -1, hi(b)), c(b, 1, hi(b)), c(a, 1, hi(a))];
          const u = [t[1][0] - t[0][0], t[1][2] - t[0][2]];
          const v = [t[2][0] - t[0][0], t[2][2] - t[0][2]];
          if (u[1] * v[0] - u[0] * v[1] >= 0) fence.quad(t[0], t[1], t[2], t[3], "#ddd6c8");
          else fence.quad(t[3], t[2], t[1], t[0], "#ddd6c8");
          // Chain-link panel (both faces) on the wall, top rail over it.
          const p0: V = [a.x, hi(a), a.z];
          const p1: V = [b.x, hi(b), b.z];
          const p2: V = [b.x, hi(b) + 2.0, b.z];
          const p3: V = [a.x, hi(a) + 2.0, a.z];
          fence.quad(p0, p1, p2, p3, "#7f8a8c");
          fence.quad(p3, p2, p1, p0, "#7f8a8c");
          fence.bar([a.x, hi(a) + 2.0, a.z], [b.x, hi(b) + 2.0, b.z], 0.06, RAIL);
        }
        // End caps.
        for (const [p, q] of [
          [pts[0], pts[1]],
          [pts[pts.length - 1], pts[pts.length - 2]],
        ] as const) {
          const cap: [V, V, V, V] = [c(p, -1, lo(p)), c(p, 1, lo(p)), c(p, 1, hi(p)), c(p, -1, hi(p))];
          const ox = p.x - q.x;
          const oz = p.z - q.z;
          const u = [cap[1][0] - cap[0][0], 0, cap[1][2] - cap[0][2]];
          const v = [cap[2][0] - cap[0][0], cap[2][1] - cap[0][1], cap[2][2] - cap[0][2]];
          const nx = u[1] * v[2] - u[2] * v[1];
          const nz = u[0] * v[1] - u[1] * v[0];
          if (nx * ox + nz * oz >= 0) fence.quad(cap[0], cap[1], cap[2], cap[3], "#c9c2b4");
          else fence.quad(cap[3], cap[2], cap[1], cap[0], "#c9c2b4");
        }
        // Posts every ~3 m and a stout pier at each end (gate posts at the gates).
        for (let i = 0; i < pts.length; i += 2) {
          const p = pts[i];
          fence.box(p.x - 0.05, p.x + 0.05, hi(p), hi(p) + 2.1, p.z - 0.05, p.z + 0.05, RAIL);
        }
        for (const p of [pts[0], pts[pts.length - 1]]) fence.box(p.x - 0.35, p.x + 0.35, lo(p), hi(p) + 2.3, p.z - 0.35, p.z + 0.35, "#b5654a", 0b110111, "#e8dcc4");
      }
      // Sliding gates, pulled open behind the fence line (parked along the road side of the yard).
      for (const g of gates) {
        let best = line[0];
        for (const p of line) if (Math.abs(p.s - g) < Math.abs(best.s - g)) best = p;
        const back = OFF + 1.0;
        const ax = best.x + best.nx * sd * back + (best.nz * sd) * 0;
        const az = best.z + best.nz * sd * back;
        const tx = best.nz;
        const tz = -best.nx;
        const y = ground(ax, az);
        const a: V = [ax + tx * (GATE + 0.6), y + 0.1, az + tz * (GATE + 0.6)];
        const b: V = [ax + tx * (GATE + 0.6 + 2 * GATE - 1), y + 0.1, az + tz * (GATE + 0.6 + 2 * GATE - 1)];
        if (!inTerminal(b[0], b[2])) continue;
        fence.quad(a, b, [b[0], y + 2.4, b[2]], [a[0], y + 2.4, a[2]], "#e1a23a");
        fence.quad([a[0], y + 2.4, a[2]], [b[0], y + 2.4, b[2]], b, a, "#e1a23a");
        fence.bar([a[0], y + 2.4, a[2]], [b[0], y + 2.4, b[2]], 0.08, "#c98a22");
        fence.bar([a[0], y + 0.1, a[2]], [b[0], y + 0.1, b[2]], 0.08, "#c98a22");
      }
    }
    baker.geo(fence.geometry(), undefined, "solid", bakedMaterial(), false);
  }
  // Floodlight masts over the stacks (lit at night).
  for (const [x, z] of [
    [D.x0 + 330, D.z0 + 120],
    [D.x0 + 330, D.z0 + 360],
    [D.x0 + 330, D.z0 + 560],
  ]) {
    if (roadD(x, z) < 10) continue;
    solid.prism(x, qy, z, 0.5, 34, 6, "#8d939a", true, 0.3);
    glow.box(x - 2, x + 2, qy + 33, qy + 34.2, z - 1, z + 1, "#fff3d6");
    lamps.push({ id: "cadence-dock-mast", x, y: qy, z, yaw: 0, head: { x, y: qy + 33, z }, range: 70, intensity: 2.2 });
  }
  yield;

  // --- Marina: pontoons and moored boats, harbour-master's house.
  const boats = new Mesher();
  const hulls = ["#f4f1ea", "#f4f1ea", "#26406e", "#e9ecef", "#2f6f9f", "#8b2f4b"];
  for (let x = Mr.x0 + 22; x < Mr.x1 - 30; x += 34) {
    // Pontoon running north–south with finger berths.
    const z0 = Mr.z0 + 4;
    const z1 = Mr.z1 - 30;
    solid.box(x - 1.2, x + 1.2, 0.2, 0.75, z0, z1, "#a07850", 0b110111, "#c49a6a");
    for (let z = z0 + 6; z < z1 - 4; z += 5.5) {
      for (const s of [-1, 1]) {
        solid.box(s > 0 ? x + 1.2 : x - 9, s > 0 ? x + 9 : x - 1.2, 0.2, 0.7, z - 0.4, z + 0.4, "#a07850", 0b110111, "#c49a6a");
        if (rng() < 0.75) {
          const b = new Mesher();
          yacht(b, hulls[Math.floor(rng() * hulls.length)], rng() < 0.7 ? 10 + rng() * 6 : 0);
          append(boats, b, trs(x + s * 7, 0, z + 2.6, s > 0 ? Math.PI / 2 : -Math.PI / 2));
        }
      }
    }
  }
  baker.geo(boats.geometry(), undefined, "near");
  {
    const m = new Mesher();
    const x = Mr.x0 + 30;
    const z = Mr.z1 + 9;
    m.box(-8, 8, -0.5, 7, -6, 6, "#f3e3c3", 0b110011);
    m.prism(0, 7, 0, 9.5, 3, 4, "#c4553b", true, 0.2);
    m.prism(6, 7, 4, 1.4, 6, 8, "#f4f1ea");
    m.prism(6, 13, 4, 1.8, 1.2, 8, "#d9362b", true, 0.2);
    glow.prism(x + 6, Math.max(H(x, z), qy) + 12.2, z + 4, 1.3, 0.8, 8, "#fff3d6");
    baker.geo(m.geometry(trs(x, Math.max(H(x, z), qy) + 0.05, z, 0)), undefined, "solid");
  }
  yield;

  // --- Drawbridge: a double-leaf bascule over the marina mouth. Masonry
  // abutments on both quays (the quay wall stops either side of them) carry
  // the static approach deck, the towers and the leaves' trunnions; each leaf
  // pivots at the abutment's front face over a pit, its counterweight tail
  // hidden inside the abutment. Leaves and approaches share one cross-section
  // (carriageway, a raised footway and a railing each side), so the road runs
  // flush from quay to leaf to leaf to quay.
  const br = spec.bridge;
  const half = spec.half;
  const deckSolid = new Mesher();
  const hingeN = Mo.z0;
  const hingeS = Mo.z1;
  const midZ = (hingeN + hingeS) / 2;
  const asphalt = "#4a4f57";
  const FOOT = 1.2;
  const FOOT_TOP = 0.2;
  const deckY = spec.deckY + 0.06;
  const leafSteel = "#2f5a7a";
  const footCol = "#d6cfc2";
  // Abutments (both quays): from the sea floor up to just under the road, AB_LEN deep, AB_HALF either side.
  for (const [z, dir] of [
    [hingeN, -1],
    [hingeS, 1],
  ] as const) {
    const zA = Math.min(z, z + dir * AB_LEN);
    const zB = Math.max(z, z + dir * AB_LEN);
    deckSolid.box(brX - AB_HALF, brX + AB_HALF, SEA_FLOOR, deckY - 0.12, zA, zB, STONE, 0b111111, "#cfc6b5");
    // Coping band round the top and the dark pivot pit under each leaf heel in the channel face.
    deckSolid.box(brX - AB_HALF - 0.15, brX + AB_HALF + 0.15, deckY - 0.42, deckY - 0.1, zA - 0.15, zB + 0.15, "#efe5d2", 0b111111);
    const face = z - dir * 0.02;
    const pitQ = (x0: number, x1: number, y0: number, y1: number) =>
      dir < 0 ? deckSolid.quad([x0, y0, face], [x1, y0, face], [x1, y1, face], [x0, y1, face], "#1f2328") : deckSolid.quad([x1, y0, face], [x0, y0, face], [x0, y1, face], [x1, y1, face], "#1f2328");
    pitQ(brX - half - 0.6, brX + half + 0.6, deckY - 3.6, deckY - 1.75);
    // Trunnion bearings either side of the heel.
    for (const s of [-1, 1]) deckSolid.box(brX + s * (half + 1.25) - 0.35, brX + s * (half + 1.25) + 0.35, deckY - 1.5, deckY - 0.5, z - 0.5, z + 0.5, "#3a3d44", 0b111111);
  }
  // Static approaches (the riding surface of the hidden edge off the leaves), same cross-section as the leaves.
  // Pieces of the edge off the channel (clipped at the hinges).
  const pieces: [{ x: number; y: number; z: number }, { x: number; y: number; z: number }][] = [];
  const lerpP = (a: (typeof br)[number], b: (typeof br)[number], z: number) => {
    const t = (z - a.z) / (b.z - a.z || 1);
    return { x: a.x + (b.x - a.x) * t, y: (a.y ?? qy) + ((b.y ?? qy) - (a.y ?? qy)) * t, z };
  };
  for (let i = 0; i + 1 < br.length; i++) {
    const a = { x: br[i].x, y: br[i].y ?? qy, z: br[i].z };
    const b = { x: br[i + 1].x, y: br[i + 1].y ?? qy, z: br[i + 1].z };
    const lo = Math.min(a.z, b.z);
    const hi = Math.max(a.z, b.z);
    for (const [z0, z1] of [
      [-Infinity, hingeN],
      [hingeS, Infinity],
    ]) {
      const c0 = Math.max(lo, z0);
      const c1 = Math.min(hi, z1);
      if (c1 - c0 < 0.01) continue;
      pieces.push([lerpP(br[i], br[i + 1], c0), lerpP(br[i], br[i + 1], c1)]);
    }
  }
  const zEnds = [Math.min(br[0].z, br[br.length - 1].z), hingeN, hingeS, Math.max(br[0].z, br[br.length - 1].z)];
  for (const [a, b] of pieces) {
    const ya = a.y + 0.06;
    const yb = b.y + 0.06;
    deckSolid.quad([a.x - half, ya, a.z], [b.x - half, yb, b.z], [b.x + half, yb, b.z], [a.x + half, ya, a.z], asphalt);
    deckSolid.quad([a.x - 0.08, ya + 0.008, a.z], [b.x - 0.08, yb + 0.008, b.z], [b.x + 0.08, yb + 0.008, b.z], [a.x + 0.08, ya + 0.008, a.z], "#f4f1ea");
  }
  // Footways either side of both approaches (kerb face, top, outer face down below the quay):
  // closed strips (solid.ts) following the ramp, capped at the deck's ends and at the hinges.
  const foot = new Facets();
  for (const [z0, z1] of [
    [zEnds[0], zEnds[1]],
    [zEnds[2], zEnds[3]],
  ]) {
    const run = pieces.filter(([a]) => a.z >= z0 - 0.01 && a.z < z1 - 0.01);
    if (!run.length) continue;
    const fr = [...run.map(([a]) => a), run[run.length - 1][1]].map((p) => ({ x: p.x, y: p.y + 0.06, z: p.z, rx: 1, rz: 0 }));
    for (const sd of [-1, 1]) bandStrip(foot, fr, sd * half, sd * (half + FOOT), -1.2, FOOT_TOP, { side: "#bdb5a6", top: footCol });
  }
  baker.geo(foot.geometry(), undefined, "solid", bakedMaterial(), false);
  // Railings along the abutments (continuing the leaves').
  for (const [z, dir] of [
    [hingeN, -1],
    [hingeS, 1],
  ] as const)
    for (const s of [-1, 1]) railing(deckSolid, [br[0].x + s * (half + 1.0), z + dir * 0.3], [br[0].x + s * (half + 1.0), z + dir * (AB_LEN - 0.3)], deckY + FOOT_TOP, 2.6);
  baker.geo(deckSolid.geometry(), undefined, "solid", bakedMaterial(), false);
  // Leaf geometry (local: hinge at z 0, leaf towards +z, length = half the span; the two meet flush mid-channel).
  const leafLen = (hingeS - hingeN) / 2 - 0.03;
  const leafGeo = (dir: 1 | -1) => {
    const m = new Mesher();
    const zz = (z: number) => z * dir;
    const z0 = Math.min(0, zz(leafLen));
    const z1 = Math.max(0, zz(leafLen));
    // Steel box girder deck, asphalt on top, closed all round.
    m.box(-half - FOOT, half + FOOT, -1.6, 0, z0, z1, leafSteel, 0b111111, asphalt);
    // Counterweight tail behind the heel (swings down into the pit when the leaf rises).
    m.box(-half + 0.4, half - 0.4, -3.4, -0.3, Math.min(0, zz(-4.5)), Math.max(0, zz(-4.5)), "#3a3d44", 0b111111);
    for (const s of [-1, 1]) {
      const x0 = s > 0 ? half : -half - FOOT;
      m.box(x0, x0 + FOOT, 0, FOOT_TOP, z0, z1, footCol, 0b110111);
      railing(m, [s * (half + 1.0), zz(0.3)], [s * (half + 1.0), zz(leafLen - 0.3)], FOOT_TOP, 2.6);
    }
    // Centre line.
    const q = (a: V, b: V, c: V, d: V, col: string) => (dir > 0 ? m.quad(b, a, d, c, col) : m.quad(a, b, c, d, col));
    q([-0.08, 0.008, zz(0)], [0.08, 0.008, zz(0)], [0.08, 0.008, zz(leafLen)], [-0.08, 0.008, zz(leafLen)], "#f4f1ea");
    return m.geometry();
  };
  const mat = bakedMaterial();
  const leaves: THREE.Mesh[] = [];
  for (const [z, dir] of [
    [hingeN, 1],
    [hingeS, -1],
  ] as const) {
    const pivot = new THREE.Group();
    pivot.position.set(br[0].x, deckY, z);
    const mesh = new THREE.Mesh(leafGeo(dir), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = "cadence-drawbridge-leaf";
    pivot.add(mesh);
    leaves.push(mesh);
  }
  // Bridge towers (control house + counterweight housings) at each hinge, both sides.
  {
    const m = new Mesher();
    for (const [z, dir] of [
      [hingeN, -1],
      [hingeS, 1],
    ] as const) {
      for (const s of [-1, 1]) {
        const x = br[0].x + s * (half + 4);
        const zc = z + dir * 4;
        m.box(x - 2.6, x + 2.6, SEA_FLOOR, deckY + 7, zc - 3.5, zc + 3.5, "#b5654a", 0b110111, "#8a3b3b");
        // Stone plinth, string course and cornice so the houses read as masonry, not crates.
        m.box(x - 2.8, x + 2.8, deckY - 0.4, deckY + 1.3, zc - 3.7, zc + 3.7, "#d9cbb0", 0b110111);
        m.box(x - 2.72, x + 2.72, deckY + 2.9, deckY + 3.2, zc - 3.62, zc + 3.62, "#e8dcc4", 0b110111);
        m.box(x - 2.9, x + 2.9, deckY + 6.6, deckY + 7.1, zc - 3.8, zc + 3.8, "#e8dcc4", 0b111111);
        // Corner quoins.
        for (const cx of [-1, 1])
          for (const cz of [-1, 1])
            m.box(x + cx * 2.6 - 0.25, x + cx * 2.6 + 0.25, deckY + 1.3, deckY + 6.6, zc + cz * 3.5 - 0.25, zc + cz * 3.5 + 0.25, "#e8dcc4", 0b110011);
        // Shuttered windows on the long faces.
        for (const fx of [-1, 1])
          for (const wz of [-1.6, 1.6]) {
            const px = x + fx * 2.62;
            m.box(px - 0.04, px + 0.04, deckY + 4, deckY + 5.6, zc + wz - 0.5, zc + wz + 0.5, "#2b3a48", fx > 0 ? 1 : 2);
            m.box(px - 0.05, px + 0.05, deckY + 4, deckY + 5.6, zc + wz - 0.85, zc + wz - 0.55, "#2f6b4f", fx > 0 ? 1 : 2);
            m.box(px - 0.05, px + 0.05, deckY + 4, deckY + 5.6, zc + wz + 0.55, zc + wz + 0.85, "#2f6b4f", fx > 0 ? 1 : 2);
          }
        // Flagpole on the roof ridge.
        m.prism(x, deckY + 9.4, zc, 0.05, 3, 4, RAIL);
        m.box(x - 0.02, x + 0.02, deckY + 11.4, deckY + 12.3, zc, zc + dir * 1.4, "#c8262c", 0b000011);
        m.prism(x, deckY + 7, zc, 3.4, 2.6, 4, "#2f5a7a", true, 0.3);
        glow.box(x - 2.62, x + 2.62, deckY + 3.6, deckY + 5, zc - 1, zc + 1, "#ffe2a8");
        // Traffic light + barrier arm facing the approach.
        // (Down to the quay where it lies below the deck.)
        const tlY = Math.min(deckY, H(x - s * 1.6, zc + dir * 5));
        m.prism(x - s * 1.6, tlY, zc + dir * 5, 0.07, deckY + 3.2 - tlY, 4, RAIL);
        glow.box(x - s * 1.6 - 0.18, x - s * 1.6 + 0.18, deckY + 2.6, deckY + 3.1, zc + dir * 5 - 0.18, zc + dir * 5 + 0.18, "#ff4a3a");
        lamps.push(lampRecord(x, deckY, zc, 0, [0, 6.5, 0], 16, 2.0));
      }
    }
    baker.geo(m.geometry(), undefined, "solid");
  }
  // The yacht that sails through while the bridge is up.
  const passer = new Mesher();
  yacht(passer, "#f4f1ea", 22);
  const passerMesh = new THREE.Mesh(passer.geometry(), mat);
  passerMesh.name = "cadence-yacht";
  passerMesh.userData.auditSkip = "sails across the harbour (placed each frame)";
  passerMesh.castShadow = true;
  yield;

  baker.geo(solid.geometry(), undefined, "solid", bakedMaterial(), false);
  if (!detail.isEmpty()) baker.geo(detail.geometry(), undefined, "detail", bakedMaterial(), false);
  if (!glow.isEmpty()) baker.geo(glow.geometry(), undefined, "solid", bakedGlowMaterial(), false);
  const built = yield* baker.buildSteps("cadence-harbour");
  const root = built.root;
  for (const l of leaves) root.add(l.parent!);
  root.add(passerMesh);
  passerMesh.visible = false;
  const lod = kitLod(built, 380, 260);

  // --- Bridge cycle: every 150 s try to raise (only if nobody is within 220 m); up 45 s.
  const CYCLE = 150;
  const UP = 45;
  const bx = br[0].x;
  let angle = 0;
  let raising = false;
  let lastT = 0;
  const near = (camera: THREE.Vector3) => {
    const r2 = 220 * 220;
    if ((camera.x - bx) ** 2 + (camera.z - midZ) ** 2 < r2) return true;
    for (const r of CROWD_UNIFORMS.uCrowdRiders.value) if (r.w > 0 && (r.x - bx) ** 2 + (r.z - midZ) ** 2 < r2) return true;
    return false;
  };
  const update = (time: number, camera: THREE.Vector3) => {
    lod(camera);
    const dt = Math.min(0.1, Math.max(0, time - lastT));
    lastT = time;
    const phase = time % CYCLE;
    // Decide at the start of a cycle window; abort (lower) the moment someone comes near.
    if (phase < UP && !near(camera)) raising = true;
    if (phase >= UP || near(camera)) raising = false;
    const target = raising ? 1.2 : 0;
    angle += Math.sign(target - angle) * Math.min(Math.abs(target - angle), dt * 0.12);
    leaves[0].parent!.rotation.x = -angle;
    leaves[1].parent!.rotation.x = angle;
    // Yacht passes while fully open.
    const open = angle > 1.1;
    passerMesh.visible = open && nightFactor() < 2;
    if (open) {
      const u = Math.min(1, Math.max(0, (phase - 14) / 24));
      passerMesh.position.set(Mo.x0 - 10 + u * (Mo.x1 - Mo.x0 + 20), 0, midZ);
      passerMesh.rotation.y = Math.PI / 2;
    }
  };
  return {
    object: root,
    update,
    dispose: () => root.traverse((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.dispose()),
    stats: meshStats(root),
    lamps,
    bridge: { raised: () => angle },
  };
}
