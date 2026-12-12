import * as THREE from "three";
import { createRng } from "../../../core/math";
import { bakedGlowMaterial, bakedMaterial } from "../../props/kit";
import { cypressTree, oliveTree } from "../../props/vegetation";
import { addKitTrees } from "../../flora";
import { BUILDING_RULES, footprintGround, registerBuilding } from "../standalone";
import { CROWN } from "../../flora/spacing";
import { KitBaker, kitLod, keepOutSteps, meshStats, Occupancy, type KitLamp } from "../castle/common";
import { buildWindowGlow, type WindowQuad } from "../castle/windows";
import { nightFactor, trs } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { buildingFar, buildingNear, buildingSpec, type LocalLit } from "./buildings";
import { cityLamp, lampRecord } from "./landmarks";
import { hardscapeTop } from "../../walkable";
import { Mesher, type V } from "./mesher";

/**
 * Harbour Hill: the suburb on the hill above Port Cadence — Riviera villas
 * stepping up the switchbacks and scattered over the slopes (gardens with
 * cypresses and olives), lamps up the climb, retaining walls on the
 * hairpins' downhill side, and the Belvédère at the top: a terrace over the
 * harbour with railings, telescopes, benches, a kiosk café and the
 * Bonne-Mère column (a statue on a tall plinth, the hill's landmark).
 */

export type HillSpec = {
  centre: { x: number; z: number };
  radius: number;
  /** The hill's roads (climb, descent…), with ys; houses keep clear. */
  roads: { path: PathXZ; half: number; lamps: boolean }[];
  summit: { x: number; z: number };
  /** Below this the city kit owns the ground. */
  minY: number;
  seed: number;
};

export type HillBuild = KitBuild & { lamps: KitLamp[] };

type Seg = { ax: number; az: number; bx: number; bz: number; half: number };

export function* hillSteps(ctx: SiteContext, spec: HillSpec): KitSteps<HillBuild> {
  const rng = createRng(spec.seed);
  const H = ctx.heightAt;
  const baker = new KitBaker(1600, 1600);
  const lamps: KitLamp[] = [];
  const windows: WindowQuad[] = [];
  const occ = new Occupancy();
  const segs: Seg[] = [];
  for (const r of spec.roads) {
    for (let i = 0; i + 1 < r.path.length; i += 2) {
      const a = r.path[i];
      const b = r.path[Math.min(r.path.length - 1, i + 2)];
      segs.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, half: r.half });
    }
  }
  const roadClear = (x: number, z: number, r: number) => {
    for (const s of segs) {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / L2));
      if (Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) < s.half + 2.2 + r) return false;
    }
    return true;
  };
  const summitR = 42;
  const m4 = new THREE.Matrix4();
  const mesh = new Mesher();

  const tryHouse = (x: number, z: number, yaw: number, frontGround: number | null) => {
    const w = 8.5 + rng() * 4;
    const d = 8.5 + rng() * 3.5;
    const r = Math.hypot(w, d) / 2;
    if (Math.hypot(x - spec.summit.x, z - spec.summit.z) < summitR + r) return false;
    if (!occ.free(x, z, r * 0.8, 2)) return false;
    // Rect corners clear of the roads.
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (const [u, v] of [
      [-0.5, -0.5],
      [0.5, -0.5],
      [-0.5, 0.5],
      [0.5, 0.5],
      [0, 0],
    ])
      if (!roadClear(x + u * w * c + v * d * s, z - u * w * s + v * d * c, 0.5)) return false;
    const fg = frontGround ?? H(x + s * (d / 2 + 1), z + c * (d / 2 + 1));
    if (fg < spec.minY) return false;
    // The floor clears the ground under the whole footprint (no back wall dug
    // into the hill, BUILDING_RULES.dug); downhill it stands on a stone socle —
    // a raised ground floor, as Riviera villas do — at most `maxStep` over the
    // street in front.
    const g = footprintGround(H, x, z, w, d, yaw);
    const ly = Math.max(fg + 0.12, g.hi - BUILDING_RULES.dug * 0.75);
    if (ly - 0.12 - fg > 2.4 || ly - g.lo > 6) return false;
    const lvl = { y: ly, lo: g.lo };
    const spec2 = buildingSpec(rng, w, d, 2 + (rng() < 0.45 ? 1 : 0), "riviera", false);
    spec2.left = true;
    spec2.right = true;
    spec2.foundation = lvl.y - lvl.lo + 0.4;
    const lit: LocalLit[] = [];
    buildingNear(mesh, spec2, createRng(spec2.seed), lit);
    trs(x, lvl.y, z, yaw, 0, 0, 1, m4);
    baker.geo(mesh.geometry(m4), undefined, "near");
    buildingFar(mesh, spec2, createRng(spec2.seed + 1));
    baker.geo(mesh.geometry(m4), undefined, "far", bakedMaterial(), false);
    const seed = (spec2.seed % 1000) / 1000;
    for (const wq of lit) windows.push({ x: x + wq.x * c + wq.z * s, y: lvl.y + wq.y, z: z - wq.x * s + wq.z * c, yaw: yaw + wq.yaw, w: wq.w, h: wq.h, kind: wq.kind, seed });
    occ.add(x, z, r);
    registerBuilding({ name: "hill villa", x, z, w, d, yaw, floor: lvl.y, terraced: "Riviera villa on a stone terrace stepped into the hill" });
    // Garden: a cypress or an olive beside the house.
    if (rng() < 0.7) {
      const gx = x + c * (w / 2 + 2.5) * (rng() < 0.5 ? -1 : 1);
      const gz = z - s * (w / 2 + 2.5);
      if (roadClear(gx, gz, 1)) gardenTree(gx, hardscapeTop(gx, gz) ?? H(gx, gz), gz);
    }
    return true;
  };
  const trees = { cypress: cypressTree(), olive: oliveTree() };
  const gardenTree = (x: number, y: number, z: number) => {
    const cypress = rng() < 0.6;
    const t = cypress ? trees.cypress : trees.olive;
    const yaw = rng() * 6.28;
    const sc = 0.8 + rng() * 0.4;
    trs(x, y - 0.1, z, yaw, 0, 0, sc, m4);
    // Registered so the scattered trees keep their crowns clear (flora/spacing.ts).
    addKitTrees("cadence-hill", [{ x, z, r: (cypress ? CROWN.cypress! : CROWN.olive!) * sc }]);
    baker.geo((t.mid ?? t.lo).clone(), m4, "near");
    baker.geo(t.lo.clone(), m4, "far", bakedMaterial(), false);
  };

  // --- Villas along the hill roads (both sides, facing the road), lamps up the climb.
  const L = lampGeo();
  let n = 0;
  for (const r of spec.roads) {
    const p = r.path;
    let acc = 0;
    let lampAcc = 0;
    let flip = 1;
    for (let i = 1; i < p.length; i++) {
      const seg = Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z);
      acc += seg;
      lampAcc += seg;
      const tx = (p[i].x - p[i - 1].x) / (seg || 1);
      const tz = (p[i].z - p[i - 1].z) / (seg || 1);
      if (acc > 15) {
        acc = 0;
        for (const side of [1, -1]) {
          if (rng() < 0.3) continue;
          const nx = -tz * side;
          const nz = tx * side;
          const d = 11;
          const off = r.half + 4 + d / 2;
          const x = p[i].x + nx * off;
          const z = p[i].z + nz * off;
          if (H(p[i].x, p[i].z) < spec.minY - 1) continue;
          tryHouse(x, z, Math.atan2(-nx, -nz), (p[i].y ?? H(p[i].x, p[i].z)) + 0.1);
        }
      }
      if (r.lamps && lampAcc > 42) {
        lampAcc = 0;
        flip = -flip;
        const off = r.half + 1.3;
        // Stand on the drawn ground; where the ground falls away from the road
        // (an embankment) try the other verge, and skip the lamp when both drop.
        const road = p[i].y ?? H(p[i].x, p[i].z);
        const fits = (f: number) => H(p[i].x - tz * f * off, p[i].z + tx * f * off) > road - 0.5;
        if (!fits(flip)) flip = -flip;
        const x = p[i].x - tz * flip * off;
        const z = p[i].z + tx * flip * off;
        if (!fits(flip)) continue;
        // On the city's pavement where the climb runs into it (render/walkable.ts), else the verge.
        const y = hardscapeTop(x, z) ?? H(x, z) + 0.08;
        const yaw = Math.atan2(tz * flip, -tx * flip);
        trs(x, y, z, yaw, 0, 0, 1, m4);
        baker.geo(L.pole.clone(), m4, "detail");
        baker.geo(L.glow.clone(), m4, "detail", bakedGlowMaterial(), false);
        for (const h of L.heads) lamps.push(lampRecord(x, y, z, yaw, h, 14, 2.6));
      }
      if (++n % 60 === 0) yield;
    }
  }
  yield;

  // --- Scattered villas over the slopes (facing downhill, i.e. towards the view).
  for (let gx = spec.centre.x - spec.radius; gx < spec.centre.x + spec.radius; gx += 34) {
    for (let gz = spec.centre.z - spec.radius; gz < spec.centre.z + spec.radius; gz += 34) {
      if (rng() < 0.45) continue;
      const x = gx + (rng() - 0.5) * 20;
      const z = gz + (rng() - 0.5) * 20;
      if (Math.hypot(x - spec.centre.x, z - spec.centre.z) > spec.radius * 0.92) continue;
      const h = H(x, z);
      if (h < spec.minY + 1 || !roadClear(x, z, 9)) continue;
      const ex = H(x + 4, z) - H(x - 4, z);
      const ez = H(x, z + 4) - H(x, z - 4);
      const yaw = Math.atan2(-ex, -ez) + (rng() - 0.5) * 0.3;
      tryHouse(x, z, yaw, null);
    }
    yield;
  }

  // --- Retaining walls on the outside of the hairpins (stone, following the road).
  {
    const m = new Mesher();
    for (const r of spec.roads) {
      const p = r.path;
      for (let i = 4; i + 4 < p.length; i += 2) {
        const a = p[i - 4];
        const b = p[i];
        const c = p[i + 4];
        const t1x = b.x - a.x;
        const t1z = b.z - a.z;
        const t2x = c.x - b.x;
        const t2z = c.z - b.z;
        const cross = t1x * t2z - t1z * t2x;
        const l1 = Math.hypot(t1x, t1z) || 1;
        const l2 = Math.hypot(t2x, t2z) || 1;
        if (Math.abs(cross / (l1 * l2)) < 0.18) continue;
        // Outside of the bend: opposite the turn.
        const side = cross > 0 ? -1 : 1;
        const q = p[i + 1];
        const tx = (q.x - b.x) / (Math.hypot(q.x - b.x, q.z - b.z) || 1);
        const tz = (q.z - b.z) / (Math.hypot(q.x - b.x, q.z - b.z) || 1);
        const o = r.half + 0.9;
        const ax = b.x - tz * side * o;
        const az = b.z + tx * side * o;
        const bx = q.x - tz * side * o;
        const bz = q.z + tx * side * o;
        const ya = (b.y ?? H(b.x, b.z)) + 0.05;
        const yb = (q.y ?? H(q.x, q.z)) + 0.05;
        const lo = Math.min(H(ax, az), H(bx, bz)) - 1.5;
        m.quad([ax, lo, az], [bx, lo, bz], [bx, yb + 0.9, bz], [ax, ya + 0.9, az], "#d8c6a3");
        m.quad([bx, lo, bz], [ax, lo, az], [ax, ya + 0.9, az], [bx, yb + 0.9, bz], "#c2b08d");
        m.quad([ax, ya + 0.9, az], [bx, yb + 0.9, bz], [bx + tz * side * 0.5, yb + 0.9, bz - tx * side * 0.5], [ax + tz * side * 0.5, ya + 0.9, az - tx * side * 0.5], "#efe5d2");
      }
    }
    baker.geo(m.geometry(), undefined, "near");
  }
  yield;

  // --- The Belvédère.
  {
    const S = spec.summit;
    const y = H(S.x, S.z) + 0.05;
    // A level plaza shaped to the knoll: its rim comes in where the ground
    // falls away (the climb passes the south-east side in a 10 m cutting —
    // a 22 m disc overhung it) and a retaining wall runs down into the ground.
    const rim = belvedereRim((x, z) => H(S.x + x, S.z + z) - y, (x, z) => ctx.roadDistance(S.x + x, S.z + z));
    const m = new Mesher();
    const glow = new Mesher();
    belvedere(m, glow, rng, rim, (x, z) => H(S.x + x, S.z + z) - y);
    const M = trs(S.x, y, S.z, 0);
    baker.geo(m.geometry(M), undefined, "solid");
    baker.geo(glow.geometry(M), undefined, "solid", bakedGlowMaterial(), false);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const lr = Math.min(15, rim.at(a) - 2);
      const x = S.x + Math.cos(a) * lr;
      const z = S.z + Math.sin(a) * lr;
      trs(x, y, z, a + Math.PI, 0, 0, 1, m4);
      baker.geo(L.pole.clone(), m4, "detail");
      baker.geo(L.glow.clone(), m4, "detail", bakedGlowMaterial(), false);
      for (const h of L.heads) lamps.push(lampRecord(x, y, z, a + Math.PI, h, 14, 2.4));
    }
    // The column statue is floodlit at night.
    lamps.push({ id: "cadence-floodlight", x: S.x, y, z: S.z, yaw: 0, head: { x: S.x - 8, y: y + 10, z: S.z - 8 }, range: 34, intensity: 2.2 });
  }
  yield;

  const built = yield* baker.buildSteps("cadence-hill");
  const root = built.root;
  const win = buildWindowGlow(windows, "cadence-hill-windows");
  if (win) root.add(win);
  const lod = kitLod(built, 300, 180);
  yield* keepOutSteps(occ.items.map((o) => ({ x: o.x, z: o.z, r: o.r + 1 })).concat([{ x: spec.summit.x, z: spec.summit.z, r: summitR }]), 6);
  return {
    object: root,
    update: (_t, camera) => {
      lod(camera);
      if (win) win.visible = nightFactor() > 0.02;
    },
    dispose() {
      root.traverse((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.dispose());
      if (win) (win.material as THREE.Material).dispose();
    },
    stats: meshStats(root),
    lamps,
  };
}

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

/** Belvédère terrace (local, centred, ground y 0): paving, balustrade, telescopes, benches, kiosk, column statue. */
type Rim = { n: number; r: Float32Array; at(a: number): number };

/**
 * The Belvédère's rim radius per direction (local to the summit, y relative to
 * the plaza): out to 22 m, but no further than where the ground has dropped
 * 2 m below the plaza or comes within 5 m of a road; smoothed so the
 * balustrade curves.
 */
function belvedereRim(ground: (x: number, z: number) => number, road: (x: number, z: number) => number): Rim {
  const n = 48;
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    const ux = Math.cos(a);
    const uz = Math.sin(a);
    let r = 8;
    for (let t = 8; t <= 22; t += 0.5) {
      if (ground(ux * t, uz * t) < -2 || road(ux * t, uz * t) < 5) break;
      r = t;
    }
    raw[i] = r;
  }
  // Min over neighbours (never wider than allowed), then a light average.
  const lo = raw.map((_, i) => Math.min(raw[(i + n - 1) % n], raw[i], raw[(i + 1) % n]));
  const r = lo.map((_, i) => (lo[(i + n - 1) % n] + 2 * lo[i] + lo[(i + 1) % n]) / 4).map((v, i) => Math.min(v, raw[i]));
  return {
    n,
    r,
    at(a: number) {
      const u = ((((a / (Math.PI * 2)) * n - 0.5) % n) + n) % n;
      const i = Math.floor(u);
      const f = u - i;
      return r[i] * (1 - f) + r[(i + 1) % n] * f;
    },
  };
}

function belvedere(m: Mesher, glow: Mesher, rng: () => number, rim: Rim, ground: (x: number, z: number) => number) {
  const R = 22;
  const n = rim.n;
  // Paved terrace (level plaza) + retaining wall down into the ground + balustrade round the rim.
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const r0 = rim.at(a0);
    const r1 = rim.at(a1);
    const p0: V = [Math.cos(a0) * r0, 0.35, Math.sin(a0) * r0];
    const p1: V = [Math.cos(a1) * r1, 0.35, Math.sin(a1) * r1];
    m.tri([0, 0.35, 0], p1, p0, i % 2 ? "#e4dccb" : "#d9cfbb");
    const g0 = Math.min(-0.6, ground(p0[0], p0[2]) - 0.6);
    const g1 = Math.min(-0.6, ground(p1[0], p1[2]) - 0.6);
    m.quad([p1[0], g1, p1[2]], [p0[0], g0, p0[2]], [p0[0], 0.35, p0[2]], [p1[0], 0.35, p1[2]], "#d8c6a3");
    // Coping band on the wall's top.
    m.quad([p1[0] * 1.004, 0.2, p1[2] * 1.004], [p0[0] * 1.004, 0.2, p0[2] * 1.004], [p0[0] * 1.004, 0.4, p0[2] * 1.004], [p1[0] * 1.004, 0.4, p1[2] * 1.004], "#efe5d2");
    if (i % 12 === 4) continue; // openings for the steps / paths
    // Balusters + handrail.
    for (let k = 0; k < 3; k++) {
      const t = k / 3;
      const x = p0[0] + (p1[0] - p0[0]) * t;
      const z = p0[2] + (p1[2] - p0[2]) * t;
      m.prism(x * 0.985, 0.35, z * 0.985, 0.12, 0.85, 5, "#efe5d2", false, 0.09);
    }
    m.bar([p0[0] * 0.985, 1.25, p0[2] * 0.985], [p1[0] * 0.985, 1.25, p1[2] * 0.985], 0.22, "#efe5d2");
  }
  // Column + gilded statue in the middle.
  m.box(-2.6, 2.6, 0.35, 3.2, -2.6, 2.6, "#e6dccb", 0b110111);
  m.prism(0, 3.2, 0, 1.3, 13, 10, "#efe5d2", false, 1.1);
  m.prism(0, 16.2, 0, 1.7, 0.8, 10, "#e6dccb");
  m.prism(0, 17, 0, 0.75, 2.2, 8, "#e9b43c", false, 0.45);
  m.prism(0, 19.2, 0, 0.42, 0.7, 8, "#e9b43c");
  m.bar([-1.2, 18.6, 0], [1.2, 18.6, 0], 0.3, "#e9b43c");
  // Telescopes on the harbour side (east / south-east), benches round the rim.
  for (const a of [-0.5, 0, 0.5, 1.0]) {
    const x = Math.cos(a) * (rim.at(a) - 2.5);
    const z = Math.sin(a) * (rim.at(a) - 2.5);
    m.prism(x, 0.35, z, 0.08, 1.1, 5, "#2c3a46");
    m.bar([x - Math.cos(a) * 0.3, 1.55, z - Math.sin(a) * 0.3], [x + Math.cos(a) * 0.5, 1.7, z + Math.sin(a) * 0.5], 0.22, "#3b8f6a");
  }
  for (let k = 0; k < 8; k++) {
    const a = Math.PI * 0.7 + (k / 8) * Math.PI * 1.2;
    const x = Math.cos(a) * (rim.at(a) - 3);
    const z = Math.sin(a) * (rim.at(a) - 3);
    const b = new Mesher();
    b.box(-0.9, 0.9, 0.42, 0.5, -0.22, 0.22, "#7a4b2a", 0b110111);
    b.box(-0.9, 0.9, 0.55, 0.9, 0.2, 0.25, "#7a4b2a", 0b110011);
    // Iron legs (the seat stood 0.4 m clear of the terrace on nothing).
    for (const lx of [-0.75, 0.75]) b.box(lx - 0.05, lx + 0.05, 0, 0.42, -0.2, 0.22, "#2c3a46", 0b111111);
    const g = b.geometry(trs(x, 0.35, z, -a - Math.PI / 2));
    const P = g.attributes.position.array as Float32Array;
    const N = g.attributes.normal.array as Float32Array;
    const C = g.attributes.color.array as Float32Array;
    for (let i = 0; i < P.length; i++) {
      m.pos.push(P[i]);
      m.nor.push(N[i]);
      m.col.push(C[i]);
    }
  }
  // Kiosk café with parasols on the west side.
  const Rw = Math.min(R, rim.at(Math.PI - 0.15), rim.at(Math.PI), rim.at(Math.PI + 0.15));
  m.box(-Rw + 3, -Rw + 9, 0.35, 3.3, -3, 3, "#f4f1ea", 0b110011);
  m.quad([-Rw + 2.4, 3.3, 3.6], [-Rw + 9.6, 3.3, 3.6], [-Rw + 9.6, 3.9, -3.6], [-Rw + 2.4, 3.9, -3.6], "#2f6f9f");
  glow.quad([-Rw + 9.02, 1.2, 2.2], [-Rw + 9.02, 1.2, -2.2], [-Rw + 9.02, 2.6, -2.2], [-Rw + 9.02, 2.6, 2.2], "#ffe2a8");
  for (let k = 0; k < 3; k++) {
    const x = -Rw + 13 + (rng() - 0.5) * 2;
    const z = -6 + k * 6;
    m.prism(x, 0.35, z, 0.05, 2.3, 4, "#ece6da");
    m.prism(x, 2.2, z, 1.6, 0.5, 8, k % 2 ? "#e2483d" : "#f4f1ea", true, 0.1);
    m.prism(x, 0.35, z, 0.45, 0.72, 6, "#f4f1ea");
  }
}
