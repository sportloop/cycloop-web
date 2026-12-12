import * as THREE from "three";
import { mainlandHeight, riverPoint, riverWaterAt } from "../../../world/mainland";
import { DAM, damSurface, getLake, inLakeRegion } from "../../../world/terrain/features";
import { paint } from "../../props/countryside-geo";
import { bakedMaterial, clothMaterial, pball, pbox, pcyl, prod, withSway } from "../../props/kit";
import { riverWaterMaterial } from "../river/materials";
import type { KitBuild, SiteContext } from "../types";
import { Builder, cottage, Facets, hashN, kitOf, Pacer, type Frame, type P3 } from "./common";
import { runSteps, type KitSteps } from "../steps";
import { roadsideSite } from "../standalone";

/**
 * Ashcrown Dam + reservoir (terrain: world/terrain/features.ts `getLake`,
 * `damSurface`; crest road: world/roads/features.ts "dam-crest"):
 *  - the still lake (river-water shader, no flow) filling the canyon to `level`;
 *  - dressed-stone downstream face, riprap upstream, crest parapets + lamps;
 *  - a bellmouth ("morning glory") spillway in the lake and the outlet plume
 *    at the toe that feeds the river again;
 *  - a valve tower with its footbridge, the dam keeper's house on the west abutment;
 *  - a few sailboats tacking up and down the lake.
 */

export type DamSpec = {
  /** Crest road frames (y = road surface). */
  crest: Frame[];
  /** Road half width (m). */
  half: number;
  /** Approach road frame beside which the keeper's house stands. */
  keeper: Frame;
};

const STONE = ["#d8d0bf", "#cfc6b3", "#e0d8c7", "#c8bea9"];

export function buildDam(ctx: SiteContext, spec: DamSpec): KitBuild {
  return runSteps(damSteps(ctx, spec));
}

/** `buildDam`, sliced (KitSteps): yields every ~2 ms of work. */
export function* damSteps(ctx: SiteContext, spec: DamSpec): KitSteps<KitBuild> {
  const pace = new Pacer();
  const L = getLake();
  const root = new THREE.Group();
  root.name = "feature-dam";
  const b = new Builder();
  const world = (u: number, v: number) => ({ x: L.centre[0] + L.across[0] * u + L.down[0] * v, z: L.centre[1] + L.across[1] * u + L.down[1] * v });
  const yawAcross = Math.atan2(L.across[0], L.across[1]);
  const yawDown = Math.atan2(L.down[0], L.down[1]);

  // --- Faces -------------------------------------------------------------------
  const faces = new Facets();
  const rip = new Facets();
  const du = 5;
  const dv = 2.5;
  const col = new THREE.Color();
  const onDam = (u: number, v: number) => {
    const d = damSurface(u, v);
    const p = world(u, v);
    // On the body where the (uncarved) terrain is the embankment; drawn on the carved ground (the crest road's fill bulges it).
    if (!Number.isFinite(d) || Math.abs(mainlandHeight(p.x, p.z) - d) > 0.3) return null;
    return Math.max(d, ctx.heightAt(p.x, p.z) + 0.08);
  };
  for (let u = -L.half - 10; u < L.half + 10; u += du) {
    yield* pace.tick();
    // Downstream face (dressed courses), then the upstream face above the water (riprap).
    for (const down of [true, false]) {
      const v0 = down ? DAM.crestHalf : -DAM.crestHalf;
      for (let k = 0; k < 40; k += 1) {
        const va = down ? v0 + k * dv : v0 - k * dv;
        const vb = down ? va + dv : va - dv;
        const ys = [onDam(u, va), onDam(u + du, va), onDam(u + du, vb), onDam(u, vb)];
        if (ys.some((y) => y === null)) continue;
        if (!down && Math.min(...(ys as number[])) < L.level - 1.2) break;
        const P = [world(u, va), world(u + du, va), world(u + du, vb), world(u, vb)].map((p, i): P3 => ({ x: p.x, y: (ys[i] as number) + 0.4, z: p.z }));
        if (down) {
          const band = Math.floor(((ys[0] as number) + (ys[3] as number)) / 2 / 1.6);
          col.set(STONE[band & 3]);
          // Abutment joints every 15 m.
          if (Math.abs(((u % 15) + 15) % 15) < du * 0.5) col.multiplyScalar(0.93);
          // Face winding: normal up/out (downstream).
          faces.quad(P[0], P[3], P[2], P[1], col);
        } else {
          col.set(hashN(u, k) > 0.2 ? "#9a948a" : hashN(u * 1.3, k) > -0.3 ? "#aea79a" : "#857f76");
          rip.quad(P[0], P[1], P[2], P[3], col);
        }
      }
    }
  }
  yield* pace.tick();
  if (!faces.empty) b.stone(yield* faces.geometrySteps(), 1);
  yield* pace.tick();
  if (!rip.empty) b.vc(yield* rip.geometrySteps());
  yield* pace.tick();

  // --- Crest parapets + lamps ----------------------------------------------------------
  const off = Math.min(DAM.crestHalf - 0.4, spec.half + 1.1);
  let k = 0;
  for (let i = 1; i < spec.crest.length; i += 1) {
    yield* pace.tick();
    const a = spec.crest[i - 1];
    const c = spec.crest[i];
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    for (const side of [-1, 1]) {
      const x = (a.x + c.x) / 2 + a.rx * off * side;
      const z = (a.z + c.z) / 2 + a.rz * off * side;
      const y = (a.y + c.y) / 2;
      const g = pbox(len + 0.05, 0.95, 0.55, "#ddd5c4", 0, 0, 0);
      b.stone(place(g, x, y - 0.1, z, Math.atan2(a.tx, a.tz) + Math.PI / 2), 1);
      b.vc(place(pbox(len + 0.1, 0.12, 0.7, "#efe8da", 0, 0, 0), x, y + 0.83, z, Math.atan2(a.tx, a.tz) + Math.PI / 2));
    }
    k += len;
    if (k > 22) {
      k = 0;
      for (const side of [-1, 1]) {
        const x = c.x + c.rx * (off + 0.05) * side;
        const z = c.z + c.rz * (off + 0.05) * side;
        b.vc(pcyl(0.09, 0.12, 3.6, "#3c4148", x, c.y + 0.9, z, 6));
        b.vc(pcyl(0.28, 0.2, 0.18, "#3c4148", x, c.y + 4.45, z, 6));
        b.glow(pball(0.22, "#fff1c4", x, c.y + 4.35, z, 1.2, 6));
      }
    }
  }

  yield* pace.tick();
  // --- Valve tower + footbridge ---------------------------------------------------------------
  const towerV = -DAM.crestHalf - 26;
  const tw = world(L.half * -0.18, towerV);
  const bed = ctx.heightAt(tw.x, tw.z);
  const tTop = L.crest + 4.2;
  b.stone(pcyl(4.6, 5.2, tTop - bed + 1, "#d4ccba", tw.x, bed - 1, tw.z, 10), 1);
  b.vc(pcyl(5.4, 5.4, 0.5, "#efe8da", tw.x, tTop, tw.z, 10));
  b.vc(pcyl(4.0, 4.0, 3.2, "#e6decd", tw.x, tTop + 0.5, tw.z, 10));
  b.vc(pcyl(0.4, 4.9, 2.4, "#4d6b78", tw.x, tTop + 3.7, tw.z, 10));
  for (let w = 0; w < 6; w += 1) {
    const a = (w / 6) * Math.PI * 2;
    b.vc(place(pbox(0.9, 1.4, 0.12, "#3a4f63", 0, 0, 0), tw.x + Math.cos(a) * 4.03, tTop + 1.3, tw.z + Math.sin(a) * 4.03, -a + Math.PI / 2));
  }
  // Footbridge from the crest's upstream edge to the tower.
  const fb0 = world(L.half * -0.18, -DAM.crestHalf + 0.5);
  const fb1 = world(L.half * -0.18, towerV + 5);
  const fbLen = Math.hypot(fb1.x - fb0.x, fb1.z - fb0.z);
  const fy = L.crest + 0.1;
  const fm = { x: (fb0.x + fb1.x) / 2, z: (fb0.z + fb1.z) / 2 };
  b.vc(place(pbox(2.2, 0.35, fbLen, "#cfc7b6", 0, 0, 0), fm.x, fy - 0.35, fm.z, yawDown));
  for (const side of [-1, 1]) {
    const sx = L.across[0] * 1.05 * side;
    const sz = L.across[1] * 1.05 * side;
    b.vc(prod(new THREE.Vector3(fb0.x + sx, fy + 1.0, fb0.z + sz), new THREE.Vector3(fb1.x + sx, fy + 1.0, fb1.z + sz), 0.05, "#2f3a44", 4));
    for (let q = 0; q <= 6; q += 1) {
      const t = q / 6;
      const x = fb0.x + (fb1.x - fb0.x) * t + sx;
      const z = fb0.z + (fb1.z - fb0.z) * t + sz;
      b.vc(pcyl(0.04, 0.04, 1.0, "#2f3a44", x, fy, z, 4));
    }
  }
  // Two slender piers under the footbridge.
  for (const t of [0.4, 0.75]) {
    const x = fb0.x + (fb1.x - fb0.x) * t;
    const z = fb0.z + (fb1.z - fb0.z) * t;
    const gb = ctx.heightAt(x, z);
    b.stone(pbox(1.4, fy - 0.35 - gb + 1, 1.4, "#d4ccba", x, gb - 1, z), 1);
  }

  yield* pace.tick();
  // --- Bellmouth spillway ------------------------------------------------------------------------
  const bm = world(L.half * 0.55, -DAM.crestHalf - 34);
  const bmBed = ctx.heightAt(bm.x, bm.z);
  const lip = L.level + 0.35;
  const ring = new THREE.CylinderGeometry(9, 7.6, lip - bmBed + 1, 28, 1, true);
  ring.translate(bm.x, (lip + bmBed - 1) / 2, bm.z);
  b.stone(paint(ring, "#e2dacb"), 1);
  const inner = new THREE.CylinderGeometry(7.2, 6.2, 4, 28, 1, true);
  inner.scale(-1, 1, 1);
  inner.translate(bm.x, lip - 2, bm.z);
  b.vc(paint(inner, "#4c5560"));
  const lipRing = new THREE.TorusGeometry(8.3, 0.75, 4, 28);
  lipRing.rotateX(Math.PI / 2);
  lipRing.translate(bm.x, lip, bm.z);
  b.vc(paint(lipRing, "#f2ece0"));
  const hole = new THREE.CircleGeometry(7.4, 28);
  hole.rotateX(-Math.PI / 2);
  hole.translate(bm.x, lip - 1.6, bm.z);
  b.vc(paint(hole, "#13222c"));
  // Water sheeting over the lip (white, glowing a little): a thin inner skirt.
  const sheet = new THREE.CylinderGeometry(7.5, 6.9, 1.4, 28, 1, true);
  sheet.scale(-1, 1, 1);
  sheet.translate(bm.x, lip - 0.75, bm.z);
  b.glow(paint(sheet, "#e9f6fb"));

  yield* pace.tick();
  // --- Outlet at the toe + plume into the river ------------------------------------------------
  let toeV = DAM.crestHalf;
  while (toeV < 80 && onDam(0, toeV + 2) !== null) toeV += 2;
  const outlet = world(0, toeV - 1);
  const oy = ctx.heightAt(outlet.x, outlet.z);
  b.stone(place(pbox(12, 7, 4, "#d0c7b4", 0, 0, 0), outlet.x, oy - 1, outlet.z, yawAcross + Math.PI / 2), 1);
  b.vc(place(pbox(4.2, 3.4, 0.4, "#1c2730", 0, 0, 0), outlet.x + L.down[0] * 2.05, oy + 0.5, outlet.z + L.down[1] * 2.05, yawAcross + Math.PI / 2));
  b.vc(place(pbox(13, 0.5, 4.6, "#efe8da", 0, 0, 0), outlet.x, oy + 6, outlet.z, yawAcross + Math.PI / 2));
  const plume = plumeMesh(L.t, toeV, outlet, oy);

  yield* pace.tick();
  // --- Keeper's house on the west abutment, uphill of the approach road ---------------------
  {
    const f = spec.keeper;
    const up = ctx.heightAt(f.x + f.rx * 14, f.z + f.rz * 14) > ctx.heightAt(f.x - f.rx * 14, f.z - f.rz * 14) ? 1 : -1;
    const o = spec.half + 9;
    const hx = f.x + f.rx * o * up;
    const hz = f.z + f.rz * o * up;
    const face = Math.atan2(-f.rx * up, -f.rz * up);
    yield;
    // On the flattest ground near there, still facing (and within reach of) the road.
    const site = roadsideSite(ctx.heightAt, ctx.roadDistance, hx, hz, 7.5, 6.5, face, 64, 4, 40);
    if (site) cottage(b, ctx.heightAt, site.x, site.z, face, { w: 7.5, d: 6.5, seed: 4417, name: "dam keeper's house", wall: "#efe3c8", roof: ["#6f7f8c", "#5c6b77"], shutter: "#2f6d4f", floors: 2 });
    yield;
    // Flagpole + the reservoir board at the gate.
    const fx = f.x + f.rx * (spec.half + 2.2) * up + f.tx * 6;
    const fz = f.z + f.rz * (spec.half + 2.2) * up + f.tz * 6;
    const fpy = ctx.heightAt(fx, fz);
    b.vc(pcyl(0.07, 0.09, 8, "#eeeeee", fx, fpy, fz, 6));
    b.cloth(
      place(
        withSway(pbox(2.2, 1.3, 0.04, "#2f7fc2", 1.1, 0, 0), (q) => q.x * 0.5),
        fx,
        fpy + 6.5,
        fz,
        face + Math.PI / 2,
      ),
    );
  }

  // --- Lake water -------------------------------------------------------------------------------
  yield* pace.tick();
  const water = yield* lakeWater(ctx, pace);

  yield;
  yield* b.buildSteps(root);
  yield;
  if (water) root.add(water);
  root.add(plume.mesh);
  const boats = sailboats(L);
  root.add(boats.object);
  return kitOf(root, (t) => boats.update(t), [boats]);
}

/** Yaw-then-translate in place. */
function place(g: THREE.BufferGeometry, x: number, y: number, z: number, yaw: number) {
  g.rotateY(yaw);
  g.translate(x, y, z);
  return g;
}

// ---------------------------------------------------------------------------
// Lake water
// ---------------------------------------------------------------------------

function* lakeWater(ctx: SiteContext, pace: Pacer): KitSteps<THREE.Mesh | null> {
  const L = getLake();
  const step = 12;
  const { minX, maxX, minZ, maxZ } = L.box;
  const nx = Math.ceil((maxX - minX) / step) + 1;
  const nz = Math.ceil((maxZ - minZ) / step) + 1;
  const depth = new Float32Array(nx * nz);
  const inR = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j += 1) {
    yield* pace.tick();
    for (let i = 0; i < nx; i += 1) {
      const x = minX + i * step;
      const z = minZ + j * step;
      const k = j * nx + i;
      inR[k] = inLakeRegion(x, z) ? 1 : 0;
      depth[k] = inR[k] ? L.level - ctx.heightAt(x, z) : -5;
    }
  }
  const pos: number[] = [];
  const aw: number[] = [];
  const idx: number[] = [];
  const map = new Int32Array(nx * nz).fill(-1);
  const vert = (i: number, j: number) => {
    const k = j * nx + i;
    if (map[k] >= 0) return map[k];
    const x = minX + i * step;
    const z = minZ + j * step;
    map[k] = pos.length / 3;
    pos.push(x, L.level, z);
    aw.push(x, z, Math.max(-3, depth[k]), 0);
    return map[k];
  };
  for (let j = 0; j + 1 < nz; j += 1) {
    yield* pace.tick();
    for (let i = 0; i + 1 < nx; i += 1) {
      const ks = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1];
      if (!ks.some((k) => inR[k] && depth[k] > 0)) continue;
      if (!ks.every((k) => inR[k] || depth[k] > -1)) continue;
      const a = vert(i, j);
      const b = vert(i + 1, j);
      const c = vert(i, j + 1);
      const d = vert(i + 1, j + 1);
      idx.push(a, c, b, b, c, d);
    }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aRiver", new THREE.Float32BufferAttribute(aw, 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, riverWaterMaterial({ speed: 0, deep: "#17587f", mid: "#2584a8", shallow: "#49b9b4" }));
  m.name = "reservoir-water";
  m.renderOrder = 1;
  return m;
}

// ---------------------------------------------------------------------------
// Outlet plume
// ---------------------------------------------------------------------------

function plumeMesh(t0: number, toeV: number, outlet: { x: number; z: number }, oy: number) {
  // White water from the outlet portal down the river for ~60 m.
  const pos: number[] = [];
  const aw: number[] = [];
  const idx: number[] = [];
  const rows = 14;
  const L = getLake();
  const startT = t0 + toeV + 1;
  for (let r = 0; r <= rows; r += 1) {
    const t = startT + (r / rows) * 60;
    const p = riverPoint(t);
    const wl = riverWaterAt(t) + 0.12;
    const w = 3 + r * 0.9;
    const y = r === 0 ? Math.max(wl, oy + 0.4) : wl + Math.max(0, 0.5 - r * 0.08);
    const cx = r === 0 ? outlet.x + L.down[0] * 2.3 : p.x;
    const cz = r === 0 ? outlet.z + L.down[1] * 2.3 : p.z;
    for (const s of [-1, 1]) {
      pos.push(cx + p.tz * w * s, y, cz - p.tx * w * s);
      aw.push((r / rows) * 60, w * s, 1.2, Math.max(0, 1 - r / rows));
    }
    if (r > 0) {
      const a = (r - 1) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aRiver", new THREE.Float32BufferAttribute(aw, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  if (n.getY(0) < 0) idx.reverse();
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, riverWaterMaterial({ speed: 3.2 }));
  mesh.renderOrder = 2;
  mesh.name = "dam-outlet";
  return { mesh };
}

// ---------------------------------------------------------------------------
// Sailboats
// ---------------------------------------------------------------------------

function sailboatParts() {
  const parts: THREE.BufferGeometry[] = [];
  // Hull: a pointed box (bow +Z).
  const h = new THREE.BoxGeometry(1.9, 0.8, 5.6, 1, 1, 2);
  const p = h.attributes.position;
  for (let i = 0; i < p.count; i += 1) {
    const z = p.getZ(i);
    const y = p.getY(i);
    let x = p.getX(i);
    if (z > 2.7) x *= 0.05;
    else if (z > 0) x *= 1 - (z / 2.8) * 0.35;
    if (y < 0) x *= 0.6;
    p.setX(i, x);
  }
  h.translate(0, 0.25, 0);
  parts.push(paint(h.toNonIndexed(), "#fbfbf7"));
  parts.push(pbox(1.95, 0.12, 5.4, "#2e5f8a", 0, 0.28, -0.05));
  parts.push(pbox(1.2, 0.08, 1.6, "#c99a62", 0, 0.62, -1.4));
  parts.push(prod(new THREE.Vector3(0, 0.6, 0.6), new THREE.Vector3(0, 8.2, 0.6), 0.06, "#d9d9d9", 5));
  parts.push(prod(new THREE.Vector3(0, 1.6, 0.6), new THREE.Vector3(0, 1.6, -2.5), 0.05, "#d9d9d9", 4));
  const merged = mergeSimple(parts);
  // Sails (cloth): main (mast → boom) and jib (mast → bow).
  const sail = new THREE.BufferGeometry();
  const sp = [0, 8.0, 0.55, 0, 1.75, 0.5, 0, 1.75, -2.4, 0, 7.4, 0.75, 0, 1.4, 2.6, 0, 1.0, 0.8];
  sail.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
  const sc = new THREE.Color("#ffffff");
  const sc2 = new THREE.Color("#f4f1ea");
  sail.setAttribute(
    "color",
    new THREE.Float32BufferAttribute([sc.r, sc.g, sc.b, sc.r, sc.g, sc.b, sc.r, sc.g, sc.b, sc2.r, sc2.g, sc2.b, sc2.r, sc2.g, sc2.b, sc2.r, sc2.g, sc2.b], 3),
  );
  sail.computeVertexNormals();
  withSway(sail, (q) => Math.min(1, Math.abs(q.z) * 0.12), 0.4);
  return { hull: merged, sail };
}

function mergeSimple(parts: THREE.BufferGeometry[]) {
  const pos: number[] = [];
  const col: number[] = [];
  for (const g0 of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const P = g.attributes.position;
    const C = g.attributes.color;
    for (let i = 0; i < P.count; i += 1) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      if (C) col.push(C.getX(i), C.getY(i), C.getZ(i));
      else col.push(1, 1, 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function sailboats(L: ReturnType<typeof getLake>) {
  const { hull, sail } = sailboatParts();
  const n = 4;
  const hullM = new THREE.InstancedMesh(hull, bakedMaterial(), n);
  const sailMat = clothMaterial();
  const sailM = new THREE.InstancedMesh(sail, sailMat, n);
  hullM.castShadow = sailM.castShadow = true;
  hullM.frustumCulled = sailM.frustumCulled = false;
  const object = new THREE.Group();
  object.add(hullM, sailM);
  const boats = Array.from({ length: n }, (_, i) => ({
    t0: L.t - 220 - i * 260,
    span: 90 + i * 25,
    lat: (i % 2 ? 1 : -1) * (25 + i * 8),
    w: 0.025 + i * 0.006,
    ph: i * 1.7,
    hue: ["#ffffff", "#f7d9a6", "#ffffff", "#f6b7a5"][i],
  }));
  const tint = new THREE.Color();
  boats.forEach((bt, i) => sailM.setColorAt(i, tint.set(bt.hue)));
  if (sailM.instanceColor) sailM.instanceColor.needsUpdate = true;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const update = (time: number) => {
    boats.forEach((bt, i) => {
      const ph = bt.ph + time * bt.w;
      const t = bt.t0 + Math.sin(ph) * bt.span;
      const dir = Math.cos(ph) >= 0 ? -1 : 1; // heading up / down the lake
      const p = riverPoint(t);
      const lat = bt.lat + Math.sin(ph * 2.3) * 10;
      pos.set(p.x + p.tz * lat, L.level + 0.05 + Math.sin(time * 1.3 + i) * 0.05, p.z - p.tx * lat);
      const yaw = Math.atan2(p.tx * dir, p.tz * dir) + Math.sin(ph * 2.3) * 0.25;
      e.set(Math.sin(time * 0.9 + i) * 0.03, yaw, 0.14 * (i % 2 ? 1 : -1), "YXZ");
      q.setFromEuler(e);
      m.compose(pos, q, one);
      hullM.setMatrixAt(i, m);
      sailM.setMatrixAt(i, m);
    });
    hullM.instanceMatrix.needsUpdate = true;
    sailM.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return {
    object,
    update,
    dispose() {
      hull.dispose();
      sail.dispose();
    },
  };
}
