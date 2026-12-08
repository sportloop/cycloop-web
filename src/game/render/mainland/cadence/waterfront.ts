import * as THREE from "three";
import { createRng } from "../../../core/math";
import { CROWD_UNIFORMS } from "../../event/people";
import { bakedGlowMaterial, bakedMaterial } from "../../props/kit";
import { palmTree } from "../../props/vegetation";
import { KitBaker, kitLod, meshStats, type KitLamp } from "../castle/common";
import { nightFactor, trs } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { cityLamp, lampRecord } from "./landmarks";
import { Mesher, shade, type V } from "./mesher";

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
    trs(xPalm, Math.max(yP, qy + 0.2), z, rng() * 6.28, 0, 0, 0.9 + rng() * 0.25, m4);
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
      baker.geo(L.glow.clone(), m4, "solid", bakedGlowMaterial(), false);
      for (const h of L.heads) lamps.push(lampRecord(lx, ly, lz, yaw, h));
    }
    if (k % 18 === 9) {
      const kk = new Mesher();
      const kg = new Mesher();
      kiosk(kk, kg, ["#e2483d", "#2f6fd0", "#2aa69a"][k % 3]);
      const M = trs(W.x - 22, qy + 0.3, z, 0);
      append(detail, kk, M);
      append(glow, kg, M);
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
      const ox = (-tz / l) * 4.6;
      const oz = (tx / l) * 4.6;
      const y = (p.y ?? deck) + 0.2;
      const yaw = Math.atan2(-ox, -oz);
      trs(p.x + ox, y, p.z + oz, yaw, 0, 0, 1, m4);
      baker.geo(L.pole.clone(), m4, "detail");
      baker.geo(L.glow.clone(), m4, "solid", bakedGlowMaterial(), false);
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
function yacht(m: Mesher, hull: string, mast = 14) {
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
  for (const [ax, az, bx, bz] of walls) {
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
  const cranes = [D.z0 + 150, D.z0 + 290, D.z0 + 430];
  for (let i = 0; i < cranes.length; i++) {
    const m = new Mesher();
    gantryCrane(m, i % 2 ? "#d9362b" : "#2f6fd0");
    baker.geo(m.geometry(trs(D.x1 - 10, top, cranes[i], Math.PI / 2 - Math.PI / 2)), undefined, "solid");
    // Rail lines for the cranes.
  }
  for (const dx of [-19, -1]) solid.bar([D.x1 + dx, top + 0.05, D.z0 + 20], [D.x1 + dx, top + 0.05, D.z1 - 20], 0.2, "#5c5f66");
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

  // --- Drawbridge: the riding surface of the hidden edge (static approaches) + two animated leaves.
  const br = spec.bridge;
  const half = spec.half;
  const deckSolid = new Mesher();
  const hingeN = Mo.z0;
  const hingeS = Mo.z1;
  const midZ = (hingeN + hingeS) / 2;
  const asphalt = "#4a4f57";
  for (let i = 0; i + 1 < br.length; i++) {
    const a = br[i];
    const b = br[i + 1];
    // Over the channel the leaves carry the road.
    if (Math.min(a.z, b.z) > hingeN - 0.01 && Math.max(a.z, b.z) < hingeS + 0.01) continue;
    const ya = (a.y ?? qy) + 0.06;
    const yb = (b.y ?? qy) + 0.06;
    const dir = Math.sign(b.z - a.z) || 1;
    const xa0 = a.x - half * dir;
    const xa1 = a.x + half * dir;
    const xb0 = b.x - half * dir;
    const xb1 = b.x + half * dir;
    deckSolid.quad([xa0, ya, a.z], [xb0, yb, b.z], [xb1, yb, b.z], [xa1, ya, a.z], asphalt);
    // Kerbs + skirts down to the quay.
    for (const s of [-1, 1]) {
      const xa = a.x + s * (half + 0.3);
      const xb = b.x + s * (half + 0.3);
      deckSolid.box(Math.min(xa, xb) - 0.3, Math.max(xa, xb) + 0.3, Math.min(ya, yb) - 1.2, Math.max(ya, yb) + 0.2, Math.min(a.z, b.z), Math.max(a.z, b.z), "#cfc6b5", 0b110111);
    }
  }
  // Centre dashes on the approaches.
  baker.geo(deckSolid.geometry(), undefined, "solid", bakedMaterial(), false);
  const deckY = spec.deckY + 0.06;
  // Leaf geometry (local: hinge at z 0, leaf towards +z, length = half the span).
  const leafLen = (hingeS - hingeN) / 2 + 0.3;
  const leafGeo = (dir: 1 | -1) => {
    const m = new Mesher();
    const zz = (z: number) => z * dir;
    const q = (a: V, b: V, c: V, d: V, col: string) => (dir > 0 ? m.quad(b, a, d, c, col) : m.quad(a, b, c, d, col));
    q([-half, 0, zz(0)], [half, 0, zz(0)], [half, 0, zz(leafLen)], [-half, 0, zz(leafLen)], asphalt);
    m.box(-half - 1.2, half + 1.2, -1.6, -0.02, Math.min(0, zz(leafLen)), Math.max(0, zz(leafLen)), "#2f5a7a", 0b111011);
    for (const s of [-1, 1]) {
      m.box(s * half - 0.15 + s * 0.4, s * half + 0.15 + s * 0.4, 0, 0.25, Math.min(0, zz(leafLen)), Math.max(0, zz(leafLen)), "#d6cfc2", 0b110111);
      railing(m, [s * (half + 1.0), zz(0.5)], [s * (half + 1.0), zz(leafLen - 0.3)], 0.25, 2.6);
    }
    // Centre line.
    q([-0.08, 0.01, zz(0.5)], [0.08, 0.01, zz(0.5)], [0.08, 0.01, zz(leafLen - 0.5)], [-0.08, 0.01, zz(leafLen - 0.5)], "#f4f1ea");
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
        m.prism(x - s * 1.6, deckY, zc + dir * 5, 0.07, 3.2, 4, RAIL);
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
