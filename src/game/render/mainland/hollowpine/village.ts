import * as THREE from "three";
import type { World } from "../../../world/island";
import { CHAIRLIFT, HP, hollowpineLakeAt } from "../../../world/terrain/hollowpine";
import { paint, textGeometry, type Geo } from "../../props/countryside-geo";
import { bakedMaterial, pball, pbox, pcyl, prod } from "../../props/kit";
import { Builder, kitOf } from "../features/common";
import { Pacer, nightQuad, tickPlateau } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { BUILDING_RULES, footprintGround, registerBuilding } from "../standalone";
import { footprint, logPile, nearestOnEdges, put, rngOf, yawTo } from "./common";

/**
 * Hollowpine village round the H2 crossroads (terrain: world/terrain/hollowpine.ts
 * `HP`): timber chalets with steep gables, balconies and geraniums lining the
 * roads; the white church with its green spire; the café with a terrace on
 * the square (fountain, benches, bike rack); lit windows at night. The summer
 * chairlift up Hollow Fell is its own kit (`chairliftSteps`).
 */

export type VillageSpec = {
  world: World;
  /** Road edges the village lines (facing + clearance). */
  roads: readonly string[];
  /** Distance from a point to the nearest road edge (m). */
  roadDist: (x: number, z: number) => number;
};

const LOW = ["#6e4428", "#7a4a2b", "#5e3b25", "#efe8da", "#e8dfcc"];
const UP = ["#a0673a", "#94603a", "#b27645", "#8a5634"];
const ROOF = ["#4b4440", "#5a3a32", "#3f4a52", "#6b3328", "#545b4a"];
const SHUT = ["#2f6b4a", "#a33a2e", "#2a5b8a", "#d9a43a", "#3b3b3b"];
const FLOWERS = ["#d8343a", "#e64f86", "#d8343a", "#f08a2b"];
const STONE = "#8d8a83";

type Rng = () => number;

/** Gable roof over a w × d box, ridge along local Z, eaves at `y`, overhang `ov`. */
function gableRoof(parts: Geo[], w: number, d: number, y: number, pitch: number, ov: number, roof: string, gableHex: string) {
  const rise = (w / 2) * Math.tan(pitch);
  const run = w / 2 + ov;
  const slope = run / Math.cos(pitch);
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(slope, 0.2, d + ov * 2);
    g.rotateZ(-s * pitch);
    parts.push(put(paint(g, roof), (s * run) / 2, y + rise - (run * Math.tan(pitch)) / 2 + 0.12, 0));
  }
  const tri = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, rise)]);
  const gab = new THREE.ExtrudeGeometry(tri, { depth: d, bevelEnabled: false });
  gab.translate(0, y, -d / 2);
  parts.push(paint(gab, gableHex));
  return rise;
}

/** A window with shutters on a wall facing +Z at z. */
function window(parts: Geo[], x: number, y: number, z: number, shutter: string) {
  parts.push(pbox(1.15, 1.3, 0.06, "#f3eee2", x, y - 0.08, z));
  parts.push(pbox(0.9, 1.1, 0.08, "#27303a", x, y, z + 0.01));
  for (const s of [-1, 1]) parts.push(pbox(0.42, 1.15, 0.06, shutter, x + s * 0.8, y - 0.02, z + 0.02));
}

/** A chalet, front facing +Z. Returns the local parts (floor at y = 0) and night-window spots. */
function chaletParts(w: number, d: number, fd: number, rng: Rng) {
  const parts: Geo[] = [];
  const lit: [number, number, number][] = [];
  const low = LOW[Math.floor(rng() * LOW.length)];
  const up = UP[Math.floor(rng() * UP.length)];
  const roof = ROOF[Math.floor(rng() * ROOF.length)];
  const shut = SHUT[Math.floor(rng() * SHUT.length)];
  const flowers = FLOWERS[Math.floor(rng() * FLOWERS.length)];
  parts.push(pbox(w + 0.3, fd + 0.6, d + 0.3, STONE, 0, -fd, 0));
  parts.push(pbox(w, 2.7, d, low, 0, 0.6, 0));
  parts.push(pbox(w + 0.25, 2.6, d + 0.25, up, 0, 3.3, 0));
  // Horizontal boards on the upper floor.
  for (let y = 3.6; y < 5.8; y += 0.55) parts.push(pbox(w + 0.3, 0.05, d + 0.3, "#6b4529", 0, y, 0));
  gableRoof(parts, w + 0.25, d + 0.25, 5.9, 0.6 + rng() * 0.12, 0.9, roof, up);
  // Front: door + windows below, balcony with geraniums above.
  const fz = d / 2;
  parts.push(pbox(1.05, 2.1, 0.1, "#4a2f1e", 0, 0.6, fz + 0.03));
  for (const x of [-w / 4 - 0.3, w / 4 + 0.3]) {
    window(parts, x, 2.0, fz + 0.02, shut);
    lit.push([x, 2.0, fz + 0.1]);
  }
  const bw = w + 0.8;
  parts.push(pbox(bw, 0.16, 1.5, "#7a5232", 0, 3.25, fz + 0.75));
  parts.push(pbox(bw, 0.95, 0.08, "#c48a52", 0, 3.4, fz + 1.48));
  for (const s of [-1, 1]) parts.push(pbox(0.08, 0.95, 1.5, "#c48a52", s * (bw / 2 - 0.04), 3.4, fz + 0.75));
  for (let x = -bw / 2 + 0.6; x < bw / 2; x += 1.2) parts.push(pbox(0.12, 0.95, 0.1, "#8a5a35", x, 3.4, fz + 1.5));
  parts.push(pbox(bw - 0.4, 0.22, 0.26, "#7a5232", 0, 4.35, fz + 1.6));
  parts.push(pbox(bw - 0.5, 0.25, 0.3, flowers, 0, 4.57, fz + 1.6));
  for (const x of [-w / 4 - 0.3, w / 4 + 0.3]) {
    window(parts, x, 4.55, fz + 0.14, shut);
    lit.push([x, 4.55, fz + 0.22]);
  }
  // Brackets under the balcony.
  for (const s of [-1, 1]) parts.push(pbox(0.16, 0.7, 1.3, "#5e3b25", s * (w / 2 - 0.3), 2.55, fz + 0.65));
  // Side windows.
  for (const s of [-1, 1]) {
    for (const z of [-d / 4, d / 4]) {
      const g: Geo[] = [];
      window(g, 0, 4.55, 0, shut);
      for (const p of g) parts.push(put(p, s * (w / 2 + 0.13), 0, z, (s * Math.PI) / 2));
    }
  }
  // Chimney.
  parts.push(pbox(0.6, 3.4, 0.6, STONE, w * 0.2, 5.6, -d * 0.18));
  parts.push(pbox(0.85, 0.2, 0.85, "#5a5650", w * 0.2, 9.0, -d * 0.18));
  // Firewood against the back wall.
  if (rng() < 0.7) for (const p of logPile(2.4, 0.13, 7, 5, rng)) parts.push(put(p, 0, 0.6, -d / 2 - 0.6));
  return { parts, lit };
}

/** Church: white nave, slate roof, front tower with a green spire, apse at the back (front +Z). */
function churchParts(fd: number) {
  const parts: Geo[] = [];
  const w = 9;
  const d = 17;
  parts.push(pbox(w + 0.6, fd + 0.5, d + 6, STONE, 0, -fd, -1));
  parts.push(pbox(w, 7, d, "#f1ede4", 0, 0.5, 0));
  gableRoof(parts, w, d, 7.5, 0.78, 0.6, "#4a4f57", "#f1ede4");
  // Apse.
  {
    const g = new THREE.CylinderGeometry(w / 2 - 0.3, w / 2 - 0.3, 6, 10, 1, false, Math.PI / 2, Math.PI);
    parts.push(put(paint(g, "#f1ede4"), 0, 3.5, -d / 2));
    const c = new THREE.ConeGeometry(w / 2, 3, 10, 1, false, Math.PI / 2, Math.PI);
    parts.push(put(paint(c, "#4a4f57"), 0, 8, -d / 2));
  }
  // Tall arched windows down the nave.
  for (const s of [-1, 1]) for (let z = -d / 2 + 3; z < d / 2 - 2; z += 3.4) parts.push(pbox(0.1, 2.6, 1.1, "#3a5a7a", s * (w / 2 + 0.03), 2.8, z));
  // Tower.
  const tz = d / 2 + 2.2;
  parts.push(pbox(4.4, 19, 4.4, "#f1ede4", 0, 0.5, tz));
  parts.push(pbox(4.6, 0.3, 4.6, "#d8d0c0", 0, 15.5, tz));
  for (const [x, z, yaw] of [
    [0, tz + 2.22, 0],
    [0, tz - 2.22, Math.PI],
    [2.22, tz, Math.PI / 2],
    [-2.22, tz, -Math.PI / 2],
  ]) {
    // Belfry openings + the clock.
    parts.push(put(pbox(1.3, 2.2, 0.1, "#2a2a2a", 0, 16.4, 0), x, 0, z, yaw));
    const clock = new THREE.CircleGeometry(0.9, 14);
    parts.push(put(put(paint(clock, "#fbf7ea"), 0, 13.2, 0.04), x, 0, z, yaw));
    parts.push(put(pbox(0.08, 0.7, 0.04, "#202020", 0, 13.15, 0.07), x, 0, z, yaw));
    parts.push(put(pbox(0.5, 0.08, 0.04, "#202020", 0.22, 13.17, 0.07), x, 0, z, yaw));
  }
  parts.push(pbox(1.5, 2.6, 0.12, "#5a3a24", 0, 0.5, tz + 2.22));
  {
    const sp = new THREE.ConeGeometry(3.4, 11, 4, 1);
    sp.rotateY(Math.PI / 4);
    parts.push(put(paint(sp, "#3d7a63"), 0, 19.5 + 5.5, tz));
    parts.push(pball(0.3, "#d9b341", 0, 30.4, tz));
    parts.push(pbox(0.14, 2.0, 0.14, "#d9b341", 0, 30.6, tz), pbox(0.9, 0.14, 0.14, "#d9b341", 0, 31.8, tz));
  }
  return parts;
}

/** Café: a broad chalet with a terrace (tables, parasols) and its board (front +Z). */
function cafeParts(fd: number, rng: Rng) {
  const { parts, lit } = chaletParts(11, 9, fd, rng);
  const tz = 4.5 + 3.2;
  parts.push(pbox(12, 0.5 + fd, 6, "#8a6a4a", 0, -fd + 0.1, tz));
  for (let x = -5.6; x <= 5.6; x += 0.4) parts.push(pbox(0.36, 0.06, 6, x % 0.8 ? "#b0875a" : "#a37a4f", x, 0.6, tz));
  for (const s of [-1, 1]) parts.push(pbox(0.08, 0.9, 6, "#7a5232", s * 6, 0.66, tz));
  parts.push(pbox(12, 0.9, 0.08, "#7a5232", 0, 0.66, tz + 3));
  const PARASOL = ["#c8362e", "#2d6a4f", "#c8362e"];
  for (const [i, x] of [-3.6, 0, 3.6].entries()) {
    parts.push(pcyl(0.55, 0.55, 0.06, "#f2efe6", x, 1.4, tz + 0.4, 10), pcyl(0.05, 0.05, 0.8, "#444", x, 0.66, tz + 0.4, 5));
    for (const s of [-1, 1]) parts.push(pbox(0.45, 0.45, 0.45, "#6b4529", x + s * 0.95, 0.66, tz + 0.4));
    parts.push(pcyl(0.04, 0.04, 2.6, "#e8e2d4", x, 0.66, tz + 0.4, 5));
    const c = new THREE.ConeGeometry(1.7, 0.8, 8, 1, true);
    parts.push(put(paint(c, PARASOL[i]), x, 3.4, tz + 0.4));
  }
  // The board over the balcony.
  parts.push(pbox(4.2, 0.9, 0.12, "#2f5a4f", 0, 6.5, 4.5 + 1.62));
  parts.push(put(textGeometry("CAFE", 0.5, "#fbe6a2"), 0, 6.7, 4.5 + 1.7));
  return { parts, lit };
}

/** Fountain, benches and a bike rack on the square. */
function squareParts() {
  const parts: Geo[] = [];
  parts.push(pcyl(3, 3.1, 0.7, "#9c968c", 0, 0, 0, 14), pcyl(2.6, 2.6, 0.1, "#3f8fa8", 0, 0.58, 0, 14));
  parts.push(pcyl(0.35, 0.45, 1.9, "#9c968c", 0, 0.6, 0, 8), pcyl(0.9, 0.6, 0.25, "#9c968c", 0, 2.4, 0, 10));
  parts.push(pball(0.3, "#bfe6ef", 0, 2.85, 0, 1.4));
  for (const a of [0.4, 2.1, 3.8, 5.3]) {
    const g: Geo[] = [pbox(1.8, 0.08, 0.5, "#8b6038", 0, 0.45, 0), pbox(1.8, 0.5, 0.08, "#8b6038", 0, 0.55, -0.25), pbox(0.08, 0.45, 0.45, "#333", -0.8, 0, 0), pbox(0.08, 0.45, 0.45, "#333", 0.8, 0, 0)];
    for (const p of g) parts.push(put(p, Math.sin(a) * 6, 0, Math.cos(a) * 6, a + Math.PI));
  }
  // Bike rack at the square's edge, where the ground falls away: the hoops are
  // set 0.7 m deep so they reach it.
  for (let i = 0; i < 5; i += 1) {
    const x = -2 + i;
    parts.push(prod(new THREE.Vector3(x, -0.7, 8), new THREE.Vector3(x, 0.8, 8), 0.04, "#3c5a7a", 5));
    parts.push(prod(new THREE.Vector3(x, 0.8, 8), new THREE.Vector3(x, 0.8, 8.8), 0.04, "#3c5a7a", 5));
    parts.push(prod(new THREE.Vector3(x, 0.8, 8.8), new THREE.Vector3(x, -0.7, 8.8), 0.04, "#3c5a7a", 5));
  }
  return parts;
}

export function* villageSteps(ctx: SiteContext, spec: VillageSpec): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = "hollowpine-village";
  const b = new Builder();
  const pace = new Pacer(1);
  const rng = rngOf(ctx.seed ^ 0x5ee7);
  const taken: { x: number; z: number; r: number }[] = [];
  const free = (x: number, z: number, r: number) => taken.every((t) => Math.hypot(t.x - x, t.z - z) > t.r + r);

  /** Facing the nearest road, pushed off it until `need` m clear. */
  const site = (x0: number, z0: number, need: number) => {
    let x = x0;
    let z = z0;
    let n = nearestOnEdges(spec.world, spec.roads, x, z);
    for (let k = 0; k < 40 && spec.roadDist(x, z) < need; k += 1) {
      const ox = x - n.x;
      const oz = z - n.z;
      const l = Math.hypot(ox, oz) || 1;
      x += (ox / l) * 1.5;
      z += (oz / l) * 1.5;
    }
    n = nearestOnEdges(spec.world, spec.roads, x, z);
    return { x, z, yaw: yawTo(n.x - x, n.z - z), d: n.d };
  };
  const place = (parts: Geo[], x: number, z: number, yaw: number, y: number) => {
    for (const p of parts) b.vc(put(p, x, y, z, yaw));
  };
  const night = (lit: [number, number, number][], x: number, z: number, yaw: number, y: number) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (const [lx, ly, lz] of lit) {
      if (rng() < 0.35) continue;
      b.sink.night(nightQuad(x + lx * c + lz * s, y + ly, z - lx * s + lz * c, yaw, 0.85, 1.0, "#ffcf7a", 0.25 + rng() * 0.6));
    }
  };

  // --- Church.
  {
    const s = site(HP.church[0], HP.church[1], 16);
    const f = footprint(ctx.heightAt, s.x, s.z, 10, 24, s.yaw);
    const y = f.hi + 0.3;
    registerBuilding({ name: "church", x: s.x, z: s.z, w: 10, d: 24, yaw: s.yaw, floor: y });
    place(churchParts(y - f.lo + 0.6), s.x, s.z, s.yaw, y);
    taken.push({ x: s.x, z: s.z, r: 16 });
  }
  yield* pace.tick();
  // --- Square + café.
  {
    const s = site(HP.square[0], HP.square[1], 11);
    const y = ctx.heightAt(s.x, s.z);
    place(squareParts(), s.x, s.z, s.yaw, y);
    taken.push({ x: s.x, z: s.z, r: 10 });
    // Café on the square's far side from the road, facing it.
    const bx = s.x - Math.sin(s.yaw) * 16;
    const bz = s.z - Math.cos(s.yaw) * 16;
    const c = site(bx, bz, 15);
    const f = footprint(ctx.heightAt, c.x, c.z, 12, 16, c.yaw);
    const cy = f.hi + 0.3;
    registerBuilding({ name: "café", x: c.x, z: c.z, w: 12, d: 16, yaw: c.yaw, floor: cy });
    const cafe = cafeParts(cy - f.lo + 0.6, rng);
    place(cafe.parts, c.x, c.z, c.yaw, cy);
    night(cafe.lit, c.x, c.z, c.yaw, cy);
    taken.push({ x: c.x, z: c.z, r: 11 });
  }
  // --- Chalets along the roads.
  const cx = HP.H2[0] + 30;
  const cz = HP.H2[1] + 30;
  const [ax, az] = CHAIRLIFT.bottom;
  const [tx, tz] = CHAIRLIFT.top;
  const liftDist = (x: number, z: number) => {
    const vx = tx - ax;
    const vz = tz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)));
    return Math.hypot(x - ax - vx * t, z - az - vz * t);
  };
  const cands: { x: number; z: number; d: number }[] = [];
  for (let gx = -230; gx <= 230; gx += 19) {
    for (let gz = -230; gz <= 230; gz += 19) {
      const x = cx + gx + (rng() - 0.5) * 9;
      const z = cz + gz + (rng() - 0.5) * 9;
      const r = Math.hypot(gx, gz);
      if (r > 235) continue;
      const d = spec.roadDist(x, z);
      if (d < 9 || d > 32) continue;
      cands.push({ x, z, d: r + d * 2 + rng() * 40 });
    }
  }
  cands.sort((p, q) => p.d - q.d);
  let built = 0;
  for (const c of cands) {
    if (built >= 34) break;
    yield* pace.tick();
    const w = 7 + rng() * 2.5;
    const d = 8 + rng() * 3;
    const r = Math.max(w, d) * 0.5 + 2.5;
    if (!free(c.x, c.z, r + 3) || liftDist(c.x, c.z) < 14 + r) continue;
    if (hollowpineLakeAt(c.x, c.z, 12)) continue;
    const n = nearestOnEdges(spec.world, spec.roads, c.x, c.z);
    const yaw = yawTo(n.x - c.x, n.z - c.z) + (rng() - 0.5) * 0.15;
    // Clear of the road incl. the balcony side.
    if (spec.roadDist(c.x, c.z) < d / 2 + 4) continue;
    const f = footprint(ctx.heightAt, c.x, c.z, w + 2, d + 3, yaw);
    // Flat ground only (render/mainland/standalone.ts BUILDING_RULES): no chalet hung off the fell on a plinth.
    if (f.hi - f.lo > BUILDING_RULES.range - 0.25) continue;
    const y = f.hi + 0.25;
    registerBuilding({ name: `chalet ${built + 1}`, x: c.x, z: c.z, w, d, yaw, floor: y });
    const ch = chaletParts(w, d, y - f.lo + 0.7, rng);
    place(ch.parts, c.x, c.z, yaw, y);
    night(ch.lit, c.x, c.z, yaw, y);
    taken.push({ x: c.x, z: c.z, r });
    built += 1;
  }
  yield;
  yield* b.buildSteps(root);
  return kitOf(root, (t) => tickPlateau(t));
}

// ---------------------------------------------------------------------------
// Summer chairlift
// ---------------------------------------------------------------------------

/** Chairlift from the village up Hollow Fell: stations, pylons, the haul rope and moving chairs. */
export function* chairliftSteps(ctx: SiteContext): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = "hollowpine-chairlift";
  const b = new Builder();
  const [ax0, az0] = CHAIRLIFT.bottom;
  const [bx0, bz0] = CHAIRLIFT.top;
  const L0 = Math.hypot(bx0 - ax0, bz0 - az0);
  const ux = (bx0 - ax0) / L0;
  const uz = (bz0 - az0) / L0;
  // Each station on the flattest ground within a few metres along the line
  // (stations stand on a levelled pad, not hung off the fell on a plinth).
  const flattest = (x: number, z: number, t0: number, t1: number) => {
    let best = { x, z, r: Infinity };
    for (let t = t0; t <= t1; t += 2) {
      const px = x + ux * t;
      const pz = z + uz * t;
      const f = footprintGround(ctx.heightAt, px, pz, 8, 9, yawTo(ux, uz));
      if (f.hi - f.lo < best.r - 0.05) best = { x: px, z: pz, r: f.hi - f.lo };
    }
    return [best.x, best.z] as const;
  };
  const [ax, az] = flattest(ax0, az0, -14, 14);
  const [bx, bz] = flattest(bx0, bz0, -30, 14);
  const L = Math.hypot(bx - ax, bz - az);
  // Right of travel (uphill): (-uz, ux).
  const rx = -uz;
  const rz = ux;
  const yaw = yawTo(ux, uz);
  const LAT = 2.3;
  const heads: { s: number; y: number }[] = [];
  heads.push({ s: 6, y: ctx.heightAt(ax + ux * 6, az + uz * 6) + 4.6 });
  const nP = Math.max(2, Math.round((L - 24) / 48));
  for (let i = 1; i < nP; i += 1) {
    const s = 12 + ((L - 24) * i) / nP;
    const x = ax + ux * s;
    const z = az + uz * s;
    const g = ctx.heightAt(x, z);
    const h = 9.5;
    heads.push({ s, y: g + h });
    // Pylon: tapered tube, cross-arm, sheave trains.
    b.vc(prod(new THREE.Vector3(x, g - 0.5, z), new THREE.Vector3(x, g + h + 0.3, z), 0.32, "#5f6c76", 8));
    b.vc(pcyl(0.7, 0.8, 0.5, "#9a958c", x, g - 0.2, z, 8));
    b.vc(put(pbox(LAT * 2 + 1.2, 0.3, 0.4, "#5f6c76", 0, h + 0.2, 0), x, g, z, yaw));
    for (const s2 of [-1, 1]) b.vc(put(pbox(0.3, 0.3, 1.6, "#2d3338", s2 * LAT, h - 0.05, 0), x, g, z, yaw));
  }
  heads.push({ s: L - 6, y: ctx.heightAt(bx - ux * 6, bz - uz * 6) + 4.6 });
  // Rope (two lines) between heads.
  for (const side of [-1, 1]) {
    for (let i = 0; i + 1 < heads.length; i += 1) {
      const p = heads[i];
      const q = heads[i + 1];
      const A = new THREE.Vector3(ax + ux * p.s + rx * side * LAT, p.y, az + uz * p.s + rz * side * LAT);
      const B = new THREE.Vector3(ax + ux * q.s + rx * side * LAT, q.y, az + uz * q.s + rz * side * LAT);
      b.vc(prod(A, B, 0.05, "#2b2b2b", 4));
    }
  }
  // Stations: platform, bullwheel, canopy, a hut.
  for (const [k, sx, sz] of [
    [0, ax, az],
    [1, bx, bz],
  ] as const) {
    // Pad level with its highest ground (not dug in), its concrete reaching down to the lowest.
    const fg = footprintGround(ctx.heightAt, sx, sz, 8, 9, yaw);
    const g = fg.hi + 0.05;
    registerBuilding({ name: `chairlift ${k ? "top" : "bottom"} station`, x: sx, z: sz, w: 8, d: 9, yaw, floor: g, access: k ? "the chairlift" : undefined, terraced: "lift station on a concrete pad, its line fixed up the fell" });
    const parts: Geo[] = [];
    parts.push(pbox(8, g - fg.lo + 0.6, 9, "#a9a49a", 0, fg.lo - g - 0.6, 0));
    parts.push(pcyl(LAT + 0.2, LAT + 0.2, 0.3, "#c8372d", 0, 4.4, k ? -2 : 2, 16));
    parts.push(pbox(1.2, 4.4, 1.2, "#5f6c76", 0, 0, k ? -2 : 2));
    for (const px of [-3.6, 3.6]) for (const pz of [-4, 4]) parts.push(pbox(0.25, 5.4, 0.25, "#5f6c76", px, 0.6, pz));
    parts.push(pbox(8.4, 0.3, 9.4, "#3f4a52", 0, 6, 0));
    parts.push(pbox(3.6, 2.8, 3.2, "#94603a", k ? -5.6 : 5.6, 0.6, k ? 3 : -3));
    parts.push(pbox(4, 0.25, 3.6, "#4b4440", k ? -5.6 : 5.6, 3.4, k ? 3 : -3));
    for (const p of parts) b.vc(put(p, sx, g, sz, yaw));
  }
  yield;
  yield* b.buildSteps(root);

  // --- Moving chairs: one instanced mesh, round the loop at 2.2 m/s.
  const chair: Geo[] = [
    prod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -2.2, 0), 0.04, "#2b2b2b", 4),
    pbox(1.5, 0.1, 0.55, "#2d6fa3", 0, -2.5, 0.15),
    pbox(1.5, 0.6, 0.08, "#2d6fa3", 0, -2.45, -0.1),
    pbox(1.6, 0.06, 0.06, "#2b2b2b", 0, -2.25, -0.1),
    pbox(1.5, 0.05, 0.05, "#d8d8d8", 0, -1.9, 0.5),
  ];
  const geo = mergeVC(chair);
  const perSide = Math.max(4, Math.floor(L / 26));
  const N = perSide * 2;
  const im = new THREE.InstancedMesh(geo, bakedMaterial(), N);
  im.castShadow = true;
  im.frustumCulled = false;
  root.add(im);
  const loop = L * 2;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const ropeY = (s: number) => {
    for (let i = 0; i + 1 < heads.length; i += 1) {
      if (s <= heads[i + 1].s || i + 2 === heads.length) {
        const t = Math.max(0, Math.min(1, (s - heads[i].s) / (heads[i + 1].s - heads[i].s)));
        return heads[i].y + (heads[i + 1].y - heads[i].y) * t - Math.sin(t * Math.PI) * 0.6;
      }
    }
    return heads[0].y;
  };
  const update = (time: number) => {
    for (let i = 0; i < N; i += 1) {
      const d = (((i / N) * loop + time * 2.2) % loop + loop) % loop;
      const up = d < L;
      const s = Math.max(heads[0].s, Math.min(heads[heads.length - 1].s, up ? d : loop - d));
      const side = up ? 1 : -1;
      pos.set(ax + ux * s + rx * side * LAT, ropeY(s), az + uz * s + rz * side * LAT);
      e.set(0, up ? yaw : yaw + Math.PI, Math.sin(time * 0.8 + i) * 0.03, "YXZ");
      q.setFromEuler(e);
      m.compose(pos, q, one);
      im.setMatrixAt(i, m);
    }
    im.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return kitOf(root, update);
}

function mergeVC(parts: Geo[]): Geo {
  const pos: number[] = [];
  const col: number[] = [];
  for (const g0 of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const P = g.attributes.position;
    const C = g.attributes.color;
    for (let i = 0; i < P.count; i += 1) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      col.push(C ? C.getX(i) : 1, C ? C.getY(i) : 1, C ? C.getZ(i) : 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
