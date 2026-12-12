import * as THREE from "three";
import { paint, textGeometry, type Geo } from "../../props/countryside-geo";
import { pball, pbox, pcyl, prod, rbox, v3 } from "../../props/kit";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { BOAT_SCHEMES, narrowboatGeometry } from "./boats";
import { Scatter } from "./dressing";
import { dressingMaterial, riverWaterMaterial, tickRiverTime, towpathMaterial } from "./materials";
import { Collector, chimney, gableRoof, gableWall, trs, wallLantern, windowParts } from "./parts";
import { fixWinding } from "./river";
import { runSteps, type KitSteps } from "../steps";
import { registerBuilding } from "../standalone";
import { PathWindow, clamp, createRng, lowerBound, nearestOnStations, resample, sampleAt, type Stations } from "./util";

/**
 * Canal towpath dressing: a flat gravel towpath, optionally a canal channel
 * alongside (stone coping, still water, locks with black-and-white mitre gates
 * and balance beams, a lock-keeper's cottage per lock), moored painted
 * narrowboats that bob gently, mooring bollards, benches, cast-iron mileposts
 * and hedgerows on the land side. Long towpaths are windowed around the
 * camera like the river.
 *
 * `planTowpath()` is pure (no three.js objects): call it first to learn where
 * the canal runs and at which levels, carve the terrain, then `buildTowpath()`
 * with the carved `heightAt`.
 */

export type CanalSpec = {
  /** Water width (m). Default 7. */
  width?: number;
  /** Canal centre distance from the towpath centre (m). Default towpath/2 + width/2 + 0.9. */
  offset?: number;
  /** Lock positions: distance along the towpath (m). */
  locks?: number[];
  /** Lock chamber length (m). Default 24. */
  lockLength?: number;
  /** Explicit water level by distance (pound levels); default: from terrain, 0.45 m below the lowest bank of each pound. */
  level?: number | ((s: number) => number);
  /** Lock-keeper's cottage beside each lock. Default true. */
  lockCottages?: boolean;
  /** Moored narrowboats. Default one per 250 m. */
  boats?: number;
};

export type TowpathSpec = {
  /** Towpath centreline. */
  path: PathXZ;
  /** Which side of the path (looking along it) the water is on. */
  side: "left" | "right";
  /** Gravel width (m). Default 2.4. */
  width?: number;
  canal?: CanalSpec;
  /** River moorings when there is no canal: water level + distance of the water's edge from the towpath centre. */
  water?: { levelAt: (x: number, z: number) => number; edge: number; boats?: number };
  /** Hedgerow on the land side. Default true. */
  hedges?: boolean;
  /** Benches per km. Default 3. */
  benches?: number;
  /** Milepost spacing (m). Default 1609.344 (a mile); 0 = none. */
  milepostSpacing?: number;
  /** Number on the first milepost. Default 1. */
  milepostStart?: number;
  /** Draw distance (m). Default 800. */
  viewRadius?: number;
};

export type LockPlan = {
  /** Lock centre / chamber start / chamber end (m along the towpath). */
  s: number;
  s0: number;
  s1: number;
  upper: number;
  lower: number;
  /** True when the higher pound is towards s0 (the start of the path). */
  upperAtStart: boolean;
};

export type CanalPlan = {
  width: number;
  /** Signed lateral offset of the canal centre from the towpath centre (+ = right). */
  offset: number;
  length: number;
  levelAt(s: number): number;
  /** Top of the canal coping (ground the bank should be carved to). */
  copingAt(s: number): number;
  nearest(x: number, z: number): { s: number; lateral: number; distance: number };
  locks: LockPlan[];
  /** Centreline with water level as y. */
  path: PathXZ;
};

export type TowpathPlan = {
  length: number;
  width: number;
  /** +1 water on the right, −1 on the left. */
  sideSign: number;
  stations: Stations;
  sample(s: number): { x: number; z: number; tx: number; tz: number; rx: number; rz: number };
  canal?: CanalPlan;
};

const COPING = 0.45;

export function planTowpath(ctx: SiteContext, spec: TowpathSpec): TowpathPlan {
  const st = resample(spec.path, 2);
  const width = spec.width ?? 2.4;
  const sg = spec.side === "right" ? 1 : -1;
  const plan: TowpathPlan = {
    length: st.length,
    width,
    sideSign: sg,
    stations: st,
    sample: (s) => sampleAt(st, s),
  };
  const c = spec.canal;
  if (!c) return plan;
  const cw = c.width ?? 7;
  const off = sg * (c.offset ?? width / 2 + cw / 2 + 0.9);
  // Canal stations: towpath stations offset sideways (same s parameter).
  const cs: Stations = {
    ...st,
    xs: st.xs.map((x, i) => x - st.tzs[i] * off),
    zs: st.zs.map((z, i) => z + st.txs[i] * off),
  };
  const LL = c.lockLength ?? 24;
  const lockS = [...(c.locks ?? [])].filter((s) => s > LL && s < st.length - LL).sort((a, b) => a - b);
  // Pounds between chambers.
  const bounds = [0, ...lockS.flatMap((s) => [s - LL / 2, s + LL / 2]), st.length];
  const poundLevel: number[] = [];
  for (let p = 0; p < bounds.length; p += 2) {
    const a = bounds[p];
    const b = bounds[p + 1];
    if (c.level !== undefined) {
      const mid = (a + b) / 2;
      poundLevel.push(typeof c.level === "number" ? c.level : c.level(mid));
      continue;
    }
    let lo = Infinity;
    for (let s = a; s <= b; s += 4) {
      const q = sampleAt(cs, s);
      for (const lat of [-cw / 2 - 0.6, 0, cw / 2 + 0.6]) lo = Math.min(lo, ctx.heightAt(q.x + q.rx * lat, q.z + q.rz * lat));
    }
    poundLevel.push(lo - COPING);
  }
  const locks: LockPlan[] = lockS.map((s, i) => {
    const before = poundLevel[i];
    const after = poundLevel[i + 1];
    return { s, s0: s - LL / 2, s1: s + LL / 2, upper: Math.max(before, after), lower: Math.min(before, after), upperAtStart: before >= after };
  });
  const levelAt = (s: number) => {
    if (typeof c.level === "function") {
      for (const l of locks) if (s >= l.s0 && s <= l.s1) return l.lower;
      return c.level(s);
    }
    for (let i = 0; i < locks.length; i += 1) {
      if (s < locks[i].s0) return poundLevel[i];
      if (s <= locks[i].s1) return locks[i].lower;
    }
    return poundLevel[poundLevel.length - 1];
  };
  const copingAt = (s: number) => {
    for (const l of locks) if (s >= l.s0 - 0.01 && s <= l.s1 + 0.01) return l.upper + COPING;
    return levelAt(s) + COPING;
  };
  const path: { x: number; z: number; y: number }[] = [];
  for (let i = 0; i < cs.count; i += 1) path.push({ x: cs.xs[i], z: cs.zs[i], y: levelAt(i * st.step) });
  plan.canal = {
    width: cw,
    offset: off,
    length: st.length,
    levelAt,
    copingAt,
    nearest: (x, z) => {
      const n = nearestOnStations(cs, x, z);
      return { s: n.s, lateral: n.lateral, distance: n.distance };
    },
    locks,
    path,
  };
  return plan;
}

// ---------------------------------------------------------------------------

/** Non-indexed painted quad strip builder. */
class Quads {
  pos: number[] = [];
  col: number[] = [];
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, hex: THREE.Color) {
    for (const p of [a, b, c, a, c, d]) {
      this.pos.push(p.x, p.y, p.z);
      this.col.push(hex.r, hex.g, hex.b);
    }
  }
  flush(): Geo | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    this.pos = [];
    this.col = [];
    return g;
  }
}

function bench(): Geo[] {
  const parts: Geo[] = [];
  for (const s of [-1, 1]) {
    parts.push(pbox(0.08, 0.45, 0.5, "#2c3138", s * 0.75, 0, 0));
    parts.push(pbox(0.08, 0.5, 0.08, "#2c3138", s * 0.75, 0.45, -0.24));
  }
  for (let k = 0; k < 3; k += 1) parts.push(pbox(1.75, 0.05, 0.13, k % 2 ? "#b07a45" : "#c08a55", 0, 0.45, -0.18 + k * 0.16));
  for (let k = 0; k < 2; k += 1) parts.push(pbox(1.75, 0.13, 0.05, "#c08a55", 0, 0.62 + k * 0.18, -0.27));
  return parts;
}

function milepost(n: number): Geo[] {
  const parts: Geo[] = [pcyl(0.13, 0.16, 0.95, "#2c3138", 0, -0.2, 0, 8), pball(0.14, "#2c3138", 0, 0.78, 0, 0.8, 8)];
  // Slanted plate facing +Z.
  const plate = pbox(0.46, 0.34, 0.06, "#fbf6ec", 0, 0, 0);
  plate.rotateX(-0.45);
  plate.translate(0, 0.45, 0.16);
  parts.push(plate);
  const rim = pbox(0.52, 0.4, 0.04, "#2c3138", 0, 0, 0);
  rim.rotateX(-0.45);
  rim.translate(0, 0.42, 0.13);
  parts.push(rim);
  const txt = textGeometry(String(n), 0.2, "#26242b", 0.5);
  txt.rotateX(-0.45);
  txt.translate(0, 0.52, 0.2);
  parts.push(txt);
  return parts;
}

function bollard(): Geo[] {
  return [pcyl(0.12, 0.14, 0.42, "#26242b", 0, 0, 0, 8), pcyl(0.17, 0.17, 0.08, "#26242b", 0, 0.42, 0, 8), pcyl(0.125, 0.125, 0.1, "#fbf6ec", 0, 0.28, 0, 8)];
}

/** Lock-keeper's cottage, front (door) facing +Z, ground at y = 0. */
function lockCottage(rng: () => number, lockNo: number) {
  const solid: Geo[] = [];
  const glow: Geo[] = [];
  const W = 7.2;
  const D = 5.2;
  const H = 4.8;
  const wall = rng() < 0.5 ? "#f6f0e1" : "#f2e6cc";
  solid.push(pbox(W + 0.3, 1.2, D + 0.3, "#b8a68a", 0, -0.9, 0));
  solid.push(pbox(W, H, D, wall, 0, 0, 0));
  solid.push(pbox(W + 0.06, 0.18, D + 0.06, "#e3d6bf", 0, H - 0.18, 0));
  // Roof ridge along X.
  for (const g of gableRoof(D + 0.9, 2.3, W + 0.7, "#5d6b7a", H)) solid.push(g.rotateY(Math.PI / 2));
  for (const s of [-1, 1]) solid.push(gableWall(D, 2.25, 0.2, wall, H, 0).rotateY(Math.PI / 2).translate(s * (W / 2 - 0.1), 0, 0));
  solid.push(...chimney(W / 2 - 0.6, H + 0.6, 0, 2.4));
  // Door + porch.
  solid.push(pbox(1.0, 2.05, 0.08, "#c8372d", 0, 0, D / 2 + 0.02));
  solid.push(pbox(1.25, 0.12, 0.12, "#fbf6ec", 0, 2.05, D / 2 + 0.05));
  for (const s of [-1, 1]) solid.push(pbox(0.1, 2.1, 0.1, "#fbf6ec", s * 0.58, 0, D / 2 + 0.05));
  solid.push(pball(0.05, "#d9a43c", 0.32, 1.0, D / 2 + 0.08));
  const porch = gableRoof(1.8, 0.6, 1.1, "#5d6b7a", 2.4, 0.1);
  for (const g of porch) solid.push(g.translate(0, 0, D / 2 + 0.5));
  for (const s of [-1, 1]) solid.push(pbox(0.08, 0.6, 0.08, "#fbf6ec", s * 0.8, 1.85, D / 2 + 0.95));
  const lantern = wallLantern(0.9, 2.0, D / 2);
  solid.push(...lantern.solid);
  glow.push(...lantern.glow);
  // Windows: two down, three up, flower boxes below the lower ones.
  for (const x of [-2.3, 2.3]) {
    const w = windowParts(1.0, 1.1, x, 0.95, D / 2, "#fbf6ec", "#ffd98a", "#2e6b4a");
    solid.push(...w.solid);
    glow.push(...w.glow);
    solid.push(pbox(1.2, 0.2, 0.25, "#a8703f", x, 0.65, D / 2 + 0.14));
    for (let k = 0; k < 5; k += 1) solid.push(pball(0.1, ["#f04a5a", "#f27ba6", "#ffffff", "#f6c945"][(k + lockNo) % 4], x - 0.45 + k * 0.22, 0.9, D / 2 + 0.16, 1, 5));
  }
  for (const x of [-2.3, 0, 2.3]) {
    const w = windowParts(0.9, 1.0, x, 3.0, D / 2, "#fbf6ec", "#ffd98a");
    solid.push(...w.solid);
    glow.push(...w.glow);
  }
  // Back + side windows.
  for (const x of [-1.6, 1.6]) {
    const w = windowParts(0.9, 1.0, x, 1.0, D / 2, "#fbf6ec", "#ffd98a");
    for (const g of w.solid) solid.push(g.rotateY(Math.PI));
    for (const g of w.glow) glow.push(g.rotateY(Math.PI));
  }
  for (const s of [-1, 1]) {
    const w = windowParts(0.8, 0.95, 0, 3.0, D / 2 - 0.2, "#fbf6ec", "#ffd98a");
    // D/2 - 0.2 then rotated: place on the side walls (x = ±W/2).
    for (const g of w.solid) solid.push(g.translate(0, 0, W / 2 - D / 2 + 0.2).rotateY((s * Math.PI) / 2));
    for (const g of w.glow) glow.push(g.translate(0, 0, W / 2 - D / 2 + 0.2).rotateY((s * Math.PI) / 2));
  }
  // Lock number plaque.
  solid.push(pbox(0.7, 0.45, 0.05, "#26242b", -1.15, 2.4, D / 2 + 0.02));
  const n = textGeometry(String(lockNo), 0.26, "#fbf6ec", 0.5);
  solid.push(n.translate(-1.15, 2.5, D / 2 + 0.06));
  // Picket fence + garden in front.
  const fz = D / 2 + 3.2;
  for (let x = -W / 2 - 0.5; x <= W / 2 + 0.5; x += 0.32) {
    if (Math.abs(x) < 0.7) continue;
    solid.push(pbox(0.08, 0.85, 0.05, "#fbf6ec", x, -0.1, fz));
  }
  for (const y of [0.25, 0.6]) {
    solid.push(pbox(W / 2 - 0.2, 0.07, 0.04, "#fbf6ec", -(W / 4 + 0.45), y, fz - 0.04));
    solid.push(pbox(W / 2 - 0.2, 0.07, 0.04, "#fbf6ec", W / 4 + 0.45, y, fz - 0.04));
  }
  for (let k = 0; k < 16; k += 1) {
    const x = (rng() - 0.5) * (W - 1) + (rng() < 0.5 ? -0.6 : 0.6);
    if (Math.abs(x) < 0.9) continue;
    const z = D / 2 + 1.0 + rng() * 1.8;
    solid.push(pball(0.28 + rng() * 0.15, "#4f9a3a", x, 0.12, z, 0.7, 6));
    solid.push(pball(0.08, ["#f04a5a", "#f27ba6", "#9a6fd8", "#ffffff", "#f6c945"][k % 5], x, 0.38, z + 0.1, 1, 4));
  }
  // Garden path.
  solid.push(pbox(1.0, 0.04, 3.2, "#d8c49a", 0, 0, D / 2 + 1.6));
  return { solid, glow };
}

/** One mitre-gate pair across a chamber end. Local: chamber along +Z, gates at z = 0, pointing to −Z (upstream) when `pointNeg`. */
function lockGates(width: number, bottom: number, top: number, pointNeg: boolean, beamSide: number) {
  const parts: Geo[] = [];
  const half = width / 2;
  const ang = 0.32;
  const leafLen = half / Math.cos(ang);
  const H = top - bottom;
  const dir = pointNeg ? -1 : 1;
  for (const s of [-1, 1]) {
    // Leaf hinged at x = s·half, meeting at the centre offset upstream.
    const hx = s * half;
    const mx = 0;
    const mz = dir * Math.tan(ang) * half;
    const cx = (hx + mx) / 2;
    const cz = mz / 2;
    const yaw = Math.atan2(mx - hx, mz - 0);
    const leaf = pbox(0.28, H, leafLen, "#2a2a2e", 0, 0, 0);
    leaf.rotateY(yaw).translate(cx, bottom, cz);
    parts.push(leaf);
    const rail = pbox(0.32, 0.1, leafLen, "#fbf6ec", 0, 0, 0);
    rail.rotateY(yaw).translate(cx, top, cz);
    parts.push(rail);
    // Walkway handrail (white) on the downstream face.
    for (const t of [0.15, 0.5, 0.85]) {
      const px = hx + (mx - hx) * t;
      const pz = mz * t;
      parts.push(pbox(0.05, 0.9, 0.05, "#fbf6ec", px - dir * 0.0, top, pz - dir * 0.25));
    }
    const ra = v3(hx, top + 0.9, -dir * 0.25);
    const rb = v3(mx, top + 0.9, mz - dir * 0.25);
    parts.push(prod(ra, rb, 0.035, "#fbf6ec"));
    // Balance beam: from the hinge back over the bank, away from the chamber.
    const a = v3(hx - s * 0.1, 0, 0);
    const b = v3(hx + s * 1.3, 0, beamSide * 4.2);
    const beamDir = b.clone().sub(a);
    const yawB = Math.atan2(beamDir.x, beamDir.z);
    const beam = pbox(0.3, 0.3, beamDir.length(), "#2a2a2e", 0, 0, 0);
    beam.rotateY(yawB).translate((a.x + b.x) / 2, top + 0.55, (a.z + b.z) / 2);
    parts.push(beam);
    const tdir = beamDir.clone().normalize();
    const tip = pbox(0.32, 0.32, 0.7, "#fbf6ec", 0, 0, 0);
    tip.rotateY(yawB).translate(b.x - tdir.x * 0.34, top + 0.54, b.z - tdir.z * 0.34);
    parts.push(tip);
    // Paddle gear post.
    parts.push(pbox(0.25, 0.7, 0.25, "#3c3f4a", hx - s * 0.6, top, -dir * 0.35));
    parts.push(pcyl(0.12, 0.12, 0.06, "#d9a43c", hx - s * 0.6, top + 0.7, -dir * 0.35, 8));
  }
  return parts;
}

export type TowpathBuild = KitBuild & {
  plan: TowpathPlan;
  /** Moored narrowboats (centre at the waterline, heading = bow direction). */
  boats: ReadonlyArray<{ s: number; x: number; y: number; z: number; heading: number }>;
};

/**
 * Build the towpath. Pass the `plan` you carved the terrain with (from
 * `planTowpath` on the uncarved terrain) so canal levels don't get re-derived
 * from the carved channel.
 */
export function buildTowpath(ctx: SiteContext, spec: TowpathSpec, plan: TowpathPlan = planTowpath(ctx, spec)): TowpathBuild {
  return runSteps(towpathSteps(ctx, spec, plan));
}

/** `buildTowpath`, sliced (mainland/steps.ts): bounded pieces of work between yields — same result. */
export function* towpathSteps(ctx: SiteContext, spec: TowpathSpec, plan: TowpathPlan = planTowpath(ctx, spec)): KitSteps<TowpathBuild> {
  const st = plan.stations;
  const L = plan.length;
  const W = plan.width;
  const sg = plan.sideSign;
  const rng = createRng(ctx.seed * 131 + 7);
  const group = new THREE.Group();
  group.name = "towpath";
  const collector = new Collector();
  const scatter = new Scatter();
  const canal = plan.canal;

  // ---------------------------------------------------------------- surface
  const across = [-W / 2 - 0.35, -W / 2, -W / 4, 0, W / 4, W / 2, W / 2 + 0.35];
  const A = across.length;
  const sPos = new Float32Array(st.count * A * 3);
  const sUv = new Float32Array(st.count * A * 2);
  const sCol = new Float32Array(st.count * A * 3);
  const edgeTint = new THREE.Color(0.82, 0.95, 0.62);
  for (let k = 0; k < st.count; k += 1) {
    const s = k * st.step;
    const p = sampleAt(st, s);
    for (let j = 0; j < A; j += 1) {
      const a = across[j];
      const x = p.x + p.rx * a;
      const z = p.z + p.rz * a;
      const edge = j === 0 || j === A - 1;
      const crown = 0.03 * (1 - Math.abs(a) / (W / 2 + 0.35));
      const i = k * A + j;
      sPos.set([x, ctx.heightAt(x, z) + (edge ? 0.0 : 0.06 + crown), z], i * 3);
      sUv.set([a, s], i * 2);
      const c = edge ? edgeTint : new THREE.Color(1, 1, 1).multiplyScalar(0.97 + 0.03 * Math.cos(a * 2));
      sCol.set([c.r, c.g, c.b], i * 3);
    }
    if (k % 50 === 49) yield;
  }
  const sIdx = new Uint32Array((st.count - 1) * (A - 1) * 6);
  let o = 0;
  for (let k = 0; k < st.count - 1; k += 1)
    for (let j = 0; j < A - 1; j += 1) {
      const a = k * A + j;
      const b = a + 1;
      const d = a + A;
      const e = d + 1;
      sIdx.set([a, d, b, b, d, e], o);
      o += 6;
    }
  const surfGeo = new THREE.BufferGeometry();
  surfGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3));
  surfGeo.setAttribute("uv", new THREE.BufferAttribute(sUv, 2));
  surfGeo.setAttribute("color", new THREE.BufferAttribute(sCol, 3));
  surfGeo.setIndex(new THREE.BufferAttribute(sIdx, 1));
  yield;
  fixWinding(surfGeo);
  surfGeo.computeVertexNormals();
  surfGeo.computeBoundingSphere();
  yield;
  const surface = new THREE.Mesh(surfGeo, towpathMaterial());
  surface.name = "towpath-surface";
  surface.receiveShadow = true;
  surface.frustumCulled = false;
  group.add(surface);
  const surfPerRing = (A - 1) * 6;

  // ---------------------------------------------------------------- canal
  let waterMesh: THREE.Mesh | null = null;
  let ringS = new Float32Array(0);
  let waterPerRing = 0;
  const boatSites: { s: number; x: number; z: number; y: number; heading: number }[] = [];
  const land = -sg; // lateral sign of the land side
  const reserved: { s0: number; s1: number }[] = [];

  if (canal) {
    const off = canal.offset;
    const half = canal.width / 2;
    // Rings incl. exact chamber breaks.
    const set = new Set<number>();
    for (let k = 0; k < st.count; k += 1) set.add(+(k * st.step).toFixed(3));
    for (const l of canal.locks) for (const s of [l.s0 - 0.03, l.s0 + 0.03, l.s1 - 0.03, l.s1 + 0.03]) set.add(+s.toFixed(3));
    const rings = [...set].filter((s) => s >= 0 && s <= L).sort((a, b) => a - b);
    ringS = Float32Array.from(rings);
    const cols = 7;
    const wp = new Float32Array(rings.length * cols * 3);
    const wa = new Float32Array(rings.length * cols * 4);
    const roughAt = (s: number) => {
      let r = 0;
      for (const l of canal.locks) {
        // Sluice outflow below the bottom gates.
        const below = l.upperAtStart ? s - l.s1 : l.s0 - s;
        if (below > 0) r = Math.max(r, 0.75 * Math.exp(-below / 7));
      }
      return r;
    };
    for (let r = 0; r < rings.length; r += 1) {
      const s = rings[r];
      if (r % 150 === 149) yield;
      const p = sampleAt(st, s);
      const lvl = canal.levelAt(s);
      const rough = roughAt(s);
      for (let c = 0; c < cols; c += 1) {
        const lat = -half - 0.3 + ((canal.width + 0.6) * c) / (cols - 1);
        const a = off + lat;
        const x = p.x + p.rx * a;
        const z = p.z + p.rz * a;
        const i = r * cols + c;
        wp.set([x, lvl, z], i * 3);
        // Masonry channel: treat as uniformly ~1.4 m deep with shallow margins.
        const depth = Math.min(lvl - ctx.heightAt(x, z), 1.4 * (1 - Math.pow(Math.abs(lat) / (half + 0.3), 6)) + 0.12);
        wa.set([s, lat, depth, rough], i * 4);
      }
    }
    const wi = new Uint32Array((rings.length - 1) * (cols - 1) * 6);
    let q = 0;
    for (let r = 0; r < rings.length - 1; r += 1)
      for (let c = 0; c < cols - 1; c += 1) {
        const a = r * cols + c;
        wi.set([a, a + cols, a + 1, a + 1, a + cols, a + cols + 1], q);
        q += 6;
      }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute("position", new THREE.BufferAttribute(wp, 3));
    wg.setAttribute("aRiver", new THREE.BufferAttribute(wa, 4));
    wg.setIndex(new THREE.BufferAttribute(wi, 1));
    fixWinding(wg);
    wg.computeBoundingSphere();
    waterMesh = new THREE.Mesh(wg, riverWaterMaterial({ speed: 0.06, deep: "#1d6f8c", mid: "#2a9aa8", shallow: "#4cc3b0" }));
    waterMesh.name = "canal-water";
    waterMesh.frustumCulled = false;
    waterMesh.renderOrder = 1;
    group.add(waterMesh);
    waterPerRing = (cols - 1) * 6;

    // Coping + walls along both edges, chunked every ~20 m.
    const quads = new Quads();
    const coping = new THREE.Color("#e6dcc8");
    const coping2 = new THREE.Color("#d6cab2");
    const stone = new THREE.Color("#b3a58c");
    const brick = new THREE.Color("#b8654a");
    let chunkStart = 0;
    const inLock = (s: number) => canal.locks.some((l) => s > l.s0 + 0.05 && s < l.s1 - 0.05);
    for (let r = 0; r < rings.length - 1; r += 1) {
      const s0 = rings[r];
      const s1 = rings[r + 1];
      const p0 = sampleAt(st, s0);
      const p1 = sampleAt(st, s1);
      const sm = (s0 + s1) / 2;
      const top = canal.copingAt(sm);
      const lvl = canal.levelAt(sm);
      const lock = inLock(sm);
      const face = lock ? brick : stone;
      const cop = Math.floor(sm / 1.2) % 2 ? coping : coping2;
      for (const e of [-1, 1]) {
        const P = (p: typeof p0, lat: number, y: number) => v3(p.x + p.rx * (off + lat), y, p.z + p.rz * (off + lat));
        const li = e * half;
        const lo = e * (half + 0.6);
        // coping top
        quads.quad(P(p0, li, top), P(p0, lo, top), P(p1, lo, top), P(p1, li, top), cop);
        // inner face down to below the water
        quads.quad(P(p0, li, top), P(p1, li, top), P(p1, li, lvl - 0.9), P(p0, li, lvl - 0.9), face);
        // outer skirt (hidden in ground unless the bank is lower)
        quads.quad(P(p0, lo, top), P(p0, lo, top - 0.8), P(p1, lo, top - 0.8), P(p1, lo, top), stone);
      }
      if (s1 - chunkStart > 20 || r === rings.length - 2) {
        const g = quads.flush();
        if (g) collector.add(doubleSidedQuads(g), chunkStart);
        chunkStart = s1;
        if (r % 100 === 99) yield;
      }
    }
    // Chamber step walls (the vertical drop face at the upper gate) + end walls.
    const endWall = (s: number, yTop: number, yBot: number) => {
      const p = sampleAt(st, s);
      const P = (lat: number, y: number) => v3(p.x + p.rx * (off + lat), y, p.z + p.rz * (off + lat));
      quads.quad(P(-half - 0.6, yTop), P(half + 0.6, yTop), P(half + 0.6, yBot), P(-half - 0.6, yBot), stone);
      const g = quads.flush();
      if (g) collector.add(doubleSidedQuads(g), s);
    };
    endWall(0.01, canal.copingAt(0), canal.levelAt(0) - 1);
    endWall(L - 0.01, canal.copingAt(L), canal.levelAt(L) - 1);

    // Locks: gates + cottage.
    for (let i = 0; i < canal.locks.length; i += 1) {
      const l = canal.locks[i];
      yield;
      reserved.push({ s0: l.s0 - 30, s1: l.s1 + 30 });
      const upS = l.upperAtStart ? l.s0 : l.s1;
      const lowS = l.upperAtStart ? l.s1 : l.s0;
      for (const [s, bottom, top] of [
        [upS, l.upper - 1.1, l.upper + COPING + 0.05],
        [lowS, l.lower - 0.9, l.upper + COPING + 0.05],
      ] as const) {
        const p = sampleAt(st, s);
        const cx = p.x + p.rx * off;
        const cz = p.z + p.rz * off;
        // Local frame: +Z along the towpath.
        const m = trs(cx, 0, cz, Math.atan2(p.tx, p.tz));
        // Mitre points towards the higher pound.
        const pointNeg = l.upperAtStart;
        // Into the chamber a little; balance beams reach back over the bank, away from the chamber.
        const intoChamber = s === l.s0 ? 1 : -1;
        const g = lockGates(canal.width, bottom, top, pointNeg, -intoChamber).map((x) => x.translate(0, 0, intoChamber * 0.6));
        collector.addAll(g, m, s);
      }
      // Sill (stone step) under the upper gate.
      if (spec.canal?.lockCottages !== false) {
        const p = sampleAt(st, l.s);
        const lat = land * (W / 2 + 8.5);
        const x = p.x + p.rx * lat;
        const z = p.z + p.rz * lat;
        // Face the water: local +Z towards −land·r.
        const heading = Math.atan2(-land * p.rx, -land * p.rz);
        let y = Infinity;
        for (const [dx, dz] of [
          [-4, -3],
          [4, -3],
          [-4, 3],
          [4, 3],
          [0, 0],
        ]) {
          const c = Math.cos(heading);
          const sn = Math.sin(heading);
          y = Math.min(y, ctx.heightAt(x + dx * c + dz * sn, z - dx * sn + dz * c));
        }
        const cot = lockCottage(createRng(ctx.seed + i * 31), i + 1);
        const m = trs(x, y + 0.05, z, heading);
        registerBuilding({ name: `lock cottage ${i + 1}`, x, z, w: 7.2, d: 5.2, yaw: heading, floor: y + 0.05 });
        collector.addAll(cot.solid, m, l.s);
        collector.addGlowAll(cot.glow, m, l.s);
        reserved.push({ s0: l.s - 9, s1: l.s + 9 });
      }
    }

    // Moorings: boat sites along the towpath-side bank in the pounds.
    const nBoats = spec.canal?.boats ?? Math.round(L / 250);
    const tries = nBoats * 8;
    for (let t = 0; t < tries && boatSites.length < nBoats; t += 1) {
      const s = 20 + rng() * (L - 40);
      if (reserved.some((r) => s > r.s0 - 12 && s < r.s1 + 12)) continue;
      if (boatSites.some((b) => Math.abs(b.s - s) < 21)) continue;
      const p = sampleAt(st, s);
      const lat = off - sg * (half - 1.2);
      const heading = Math.atan2(p.tx, p.tz) + (rng() < 0.5 ? 0 : Math.PI);
      boatSites.push({ s, x: p.x + p.rx * lat, z: p.z + p.rz * lat, y: canal.levelAt(s), heading });
      // Bollards fore and aft on the coping.
      for (const ds of [-7.5, 7.5]) {
        const q = sampleAt(st, s + ds);
        const bl = off - sg * (half + 0.3);
        collector.addAll(bollard(), trs(q.x + q.rx * bl, canal.copingAt(s + ds), q.z + q.rz * bl, 0), s + ds);
      }
      yield;
    }
  } else if (spec.water) {
    const wtr = spec.water;
    const nBoats = wtr.boats ?? Math.round(L / 300);
    for (let t = 0; t < nBoats * 8 && boatSites.length < nBoats; t += 1) {
      const s = 20 + rng() * (L - 40);
      if (boatSites.some((b) => Math.abs(b.s - s) < 21)) continue;
      const p = sampleAt(st, s);
      const lat = sg * (wtr.edge + 1.4);
      const x = p.x + p.rx * lat;
      const z = p.z + p.rz * lat;
      boatSites.push({ s, x, z, y: wtr.levelAt(x, z), heading: Math.atan2(p.tx, p.tz) });
      for (const ds of [-7.5, 7.5]) {
        const q = sampleAt(st, s + ds);
        const bl = sg * (wtr.edge - 0.5);
        const bx = q.x + q.rx * bl;
        const bz = q.z + q.rz * bl;
        collector.addAll(bollard(), trs(bx, ctx.heightAt(bx, bz), bz, 0), s + ds);
      }
      yield;
    }
  }

  // ---------------------------------------------------------------- furniture
  const benchGap = 1000 / Math.max(0.1, spec.benches ?? 3);
  for (let s = benchGap * (0.3 + rng() * 0.4); s < L - 5; s += benchGap * (0.7 + rng() * 0.6)) {
    if (reserved.some((r) => s > r.s0 + 20 && s < r.s1 - 20)) continue;
    const p = sampleAt(st, s);
    const lat = land * (W / 2 + 1.1);
    const x = p.x + p.rx * lat;
    const z = p.z + p.rz * lat;
    const heading = Math.atan2(-land * p.rx, -land * p.rz);
    collector.addAll(bench(), trs(x, ctx.heightAt(x, z), z, heading), s);
    collector.add(pbox(2.2, 0.04, 1.2, "#d8c49a", 0, 0, 0).applyMatrix4(trs(x, ctx.heightAt(x, z) + 0.02, z, heading)), s);
    yield;
  }
  const mp = spec.milepostSpacing ?? 1609.344;
  if (mp > 0) {
    for (let k = 0, s = 6; s < L; k += 1, s += mp) {
      const p = sampleAt(st, s);
      const lat = land * (W / 2 + 0.55);
      const x = p.x + p.rx * lat;
      const z = p.z + p.rz * lat;
      // Plate faces along the path, angled to the towpath.
      const heading = Math.atan2(-land * p.rx + p.tx * 0.6, -land * p.rz + p.tz * 0.6);
      collector.addAll(milepost((spec.milepostStart ?? 1) + k), trs(x, ctx.heightAt(x, z), z, heading), s);
      yield;
    }
  }

  // ---------------------------------------------------------------- hedges + verge flowers
  if (spec.hedges !== false) {
    let gapUntil = -1;
    let n = 0;
    for (let s = 3; s < L - 3; s += 5.6) {
      if (++n % 100 === 0) yield;
      if (reserved.some((r) => s > r.s0 + 18 && s < r.s1 - 18)) continue;
      if (s < gapUntil) continue;
      if (rng() < 0.03) {
        gapUntil = s + 6 + rng() * 6; // field gate
        continue;
      }
      const p = sampleAt(st, s);
      const lat = land * (W / 2 + 2.9 + rng() * 0.3);
      const x = p.x + p.rx * lat;
      const z = p.z + p.rz * lat;
      scatter.add({ kind: "hedge", s, x, y: ctx.heightAt(x, z) - 0.05, z, ry: Math.atan2(-p.tz, p.tx) + (rng() - 0.5) * 0.1, scale: 0.9 + rng() * 0.15, tint: 0.9 + rng() * 0.2 });
      if (rng() < 0.12) {
        const l2 = land * (W / 2 + 4.6);
        const bx = p.x + p.rx * l2;
        const bz = p.z + p.rz * l2;
        scatter.add({ kind: "bush", s, x: bx, y: ctx.heightAt(bx, bz), z: bz, ry: rng() * 6, scale: 0.8 + rng() * 0.5 });
      }
    }
  }
  let nf = 0;
  for (let s = 4; s < L; s += 6 + rng() * 14) {
    if (++nf % 100 === 0) yield;
    const p = sampleAt(st, s);
    const lat = land * (W / 2 + 0.6 + rng() * 1.2);
    const x = p.x + p.rx * lat;
    const z = p.z + p.rz * lat;
    scatter.add({ kind: rng() < 0.6 ? "daisies" : "poppies", s, x, y: ctx.heightAt(x, z), z, ry: rng() * 6, scale: 0.8 + rng() * 0.5 });
  }

  yield;
  const statics = yield* collector.buildSteps("towpath-static");
  group.add(statics.group);
  yield;
  const dressing = scatter.build("towpath-dressing");
  group.add(dressing.object);

  // ---------------------------------------------------------------- boats (BatchedMesh, bobbing)
  let boats: THREE.BatchedMesh | null = null;
  const boatIds: number[] = [];
  if (boatSites.length) {
    const geos: Geo[] = [];
    for (let i = 0; i < BOAT_SCHEMES.length; i += 1) {
      yield;
      const g = narrowboatGeometry(BOAT_SCHEMES[i], i);
      g.setAttribute("aSway", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1));
      geos.push(g);
    }
    yield;
    let verts = 0;
    for (const g of geos) verts += g.attributes.position.count;
    boats = new THREE.BatchedMesh(boatSites.length, verts, 0, dressingMaterial(true));
    boats.name = "narrowboats";
    boats.sortObjects = false;
    boats.castShadow = true;
    boats.receiveShadow = true;
    const ids = geos.map((g) => boats!.addGeometry(g));
    for (const g of geos) g.dispose();
    boatSites.sort((a, b) => a.s - b.s);
    boatSites.forEach((b, i) => {
      const id = boats!.addInstance(ids[(i + Math.floor(ctx.seed)) % ids.length]);
      boats!.setMatrixAt(id, trs(b.x, b.y, b.z, b.heading));
      boatIds.push(id);
    });
    boats.computeBoundingSphere();
    group.add(boats);
    yield;
  }

  // ---------------------------------------------------------------- windowing
  const win = new PathWindow(st, spec.viewRadius ?? 800, 40);
  const apply = () => {
    const { s0, s1 } = win;
    const empty = s1 < s0;
    surface.visible = !empty;
    if (!empty) {
      const k0 = Math.max(0, Math.floor(s0 / st.step));
      const k1 = Math.min(st.count - 1, Math.ceil(s1 / st.step));
      surfGeo.setDrawRange(k0 * surfPerRing, (k1 - k0) * surfPerRing);
    }
    if (waterMesh) {
      waterMesh.visible = !empty;
      if (!empty) {
        const r0 = Math.max(0, lowerBound(ringS, s0) - 1);
        const r1 = Math.min(ringS.length - 1, lowerBound(ringS, s1));
        waterMesh.geometry.setDrawRange(r0 * waterPerRing, (r1 - r0) * waterPerRing);
      }
    }
    statics.window(s0 - 30, s1 + 30);
    dressing.setWindow(s0, s1);
    if (boats) {
      boatSites.forEach((b, i) => boats!.setVisibleAt(boatIds[i], !empty && b.s >= s0 - 20 && b.s <= s1 + 20));
      boats.visible = !empty;
    }
  };
  surface.visible = false;
  if (waterMesh) waterMesh.visible = false;
  statics.window(1, 0);
  if (boats) boats.visible = false;

  const tmpM = new THREE.Matrix4();
  const tri =
    surfGeo.index!.count / 3 +
    (waterMesh ? waterMesh.geometry.index!.count / 3 : 0) +
    statics.triangles +
    dressing.triangles +
    (boats ? boatSites.length * 1500 : 0);
  return {
    object: group,
    plan,
    boats: boatSites,
    update(time, camera) {
      tickRiverTime(time);
      if (win.update(camera)) apply();
      if (boats && boats.visible) {
        boatSites.forEach((b, i) => {
          if (b.s < win.s0 - 20 || b.s > win.s1 + 20) return;
          const ph = b.s * 0.37;
          tmpM.copy(trs(b.x, b.y + Math.sin(time * 0.9 + ph) * 0.025, b.z, b.heading, Math.sin(time * 0.7 + ph) * 0.006, Math.sin(time * 0.8 + ph * 1.3) * 0.012));
          boats!.setMatrixAt(boatIds[i], tmpM);
        });
      }
    },
    dispose() {
      surfGeo.dispose();
      waterMesh?.geometry.dispose();
      for (const m of statics.meshes) m.geometry.dispose();
      dressing.dispose();
      boats?.dispose();
    },
    stats: {
      drawCalls: 1 + (waterMesh ? 1 : 0) + statics.meshes.length + dressing.object.children.length + (boats ? 1 : 0),
      triangles: Math.round(tri),
    },
  };
}

/** Quad strips here are seen from both sides (walls / skirts): duplicate with flipped winding. */
function doubleSidedQuads(g: Geo): Geo {
  const pos = g.attributes.position.array as Float32Array;
  const col = g.attributes.color.array as Float32Array;
  const n = pos.length;
  const P = new Float32Array(n * 2);
  const C = new Float32Array(n * 2);
  P.set(pos);
  C.set(col);
  for (let t = 0; t < n / 9; t += 1) {
    for (const [k, src] of [
      [0, 0],
      [1, 2],
      [2, 1],
    ]) {
      for (let c = 0; c < 3; c += 1) {
        P[n + t * 9 + k * 3 + c] = pos[t * 9 + src * 3 + c];
        C[n + t * 9 + k * 3 + c] = col[t * 9 + src * 3 + c];
      }
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(P, 3));
  out.setAttribute("color", new THREE.BufferAttribute(C, 3));
  out.computeVertexNormals();
  g.dispose();
  return out;
}

void rbox;
void paint;
void clamp;
