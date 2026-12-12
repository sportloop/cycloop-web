import * as THREE from "three";
import { bakedGlowMaterial, pbox, pcyl } from "../../props/kit";
import { paint, type Geo } from "../../props/countryside-geo";
import { pineTree } from "../../props/vegetation";
import { addKitTrees, floraMaterial } from "../../flora";
import { bakeSway, windDepthMaterial } from "../../flora/wind";
import { toonVertexColors } from "../../toon";
import type { KitBuild, SiteContext } from "../types";
import { registerBuilding } from "../standalone";
import { block, door, gableRoof, hipRoof, parts, transformAll, windows, type Parts } from "./buildings";
import { finish, masonry, masonryMaterial, mergeVC, nightness, rngFor, Soup, type XZ } from "./common";

/**
 * Hot-springs village: terraced travertine pools with steaming water, a
 * timber bath house on a stone plinth, wooden boardwalks with lanterns, a
 * few chalets and pines. Steam is one instanced soft-billboard mesh animated
 * entirely in the vertex shader (update only writes a time uniform).
 * 5 draw calls (masonry, glow, water, steam, pines).
 *
 * Local frame: `heading` 0 = village front (pools) towards +z.
 */
export type HotSpringsSpec = {
  position: XZ;
  /** Radians, 0 = pools in front (+z) of the bath house. Default 0. */
  heading?: number;
};

type Pool = { x: number; z: number; r: number };
const POOLS: Pool[] = [
  { x: -11, z: 13, r: 4.2 },
  { x: -0.5, z: 17.5, r: 2.8 },
  { x: 10, z: 13.5, r: 3.8 },
  { x: -8.5, z: 24, r: 3.0 },
  { x: 6, z: 26, r: 3.5 },
];
const VENT = { x: -16, z: 3, r: 1.6 };

const WALKS: [number, number][][] = [
  [[0, 6.5], [0, 10.5], [-4.5, 13.5], [-4.5, 21], [-1, 23.5]],
  [[0, 10.5], [4, 10.5], [4, 19.5], [8, 21]],
  [[-4.5, 13.5], [-6, 8.5], [-13, 7.5]],
];

export function buildHotSprings(ctx: SiteContext, spec: HotSpringsSpec): KitBuild {
  const heading = spec.heading ?? 0;
  const { position } = spec;
  const rng = rngFor(ctx.seed, 81);
  const root = new THREE.Group();
  root.name = "hot-springs";
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  const toWorld = (lx: number, lz: number) => ({ x: position.x + lx * cosH + lz * sinH, z: position.z - lx * sinH + lz * cosH });
  const groundL = (lx: number, lz: number) => {
    const w = toWorld(lx, lz);
    return ctx.heightAt(w.x, w.z);
  };
  const y0 = groundL(0, 0);
  const rel = (lx: number, lz: number) => groundL(lx, lz) - y0;
  const p = parts();

  // Levelled stone plinth with draped skirts; returns its top (relative y).
  const plinth = (cx: number, cz: number, w: number, d: number, hex = "#b9ab94") => {
    let hmax = -Infinity;
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) hmax = Math.max(hmax, rel(cx - w / 2 + (w * i) / 4, cz - d / 2 + (d * j) / 4));
    const top = hmax + 0.35;
    const corners: [number, number][] = [[cx - w / 2, cz + d / 2], [cx + w / 2, cz + d / 2], [cx + w / 2, cz - d / 2], [cx - w / 2, cz - d / 2]];
    for (let e = 0; e < 4; e++) {
      const [ax, az] = corners[e];
      const [bx, bz] = corners[(e + 1) % 4];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 3));
      for (let i = 0; i < n; i++) {
        const x0 = ax + ((bx - ax) * i) / n;
        const z0 = az + ((bz - az) * i) / n;
        const x1 = ax + ((bx - ax) * (i + 1)) / n;
        const z1 = az + ((bz - az) * (i + 1)) / n;
        const g0 = rel(x0, z0) - 0.7;
        const g1 = rel(x1, z1) - 0.7;
        const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([x0, top, z0, x1, top, z1, x1, g1, z1, x0, top, z0, x1, g1, z1, x0, g0, z0], 3));
        g.computeVertexNormals();
        p.solid.push(masonry(paint(g, hex), 1));
      }
    }
    block(p, w, 0.3, d, cx, top - 0.3, cz, "#cfc3aa", 2);
    return top;
  };

  // ---------------------------------------------------------------- bath house
  const bt = plinth(0, 0, 17, 12);
  registerBuilding({ name: "bath house", x: position.x, z: position.z, w: 13, d: 8, yaw: heading, floor: y0 + bt });
  const BW = 13;
  const BD = 8;
  block(p, BW, 0.8, BD, 0, bt, 0, "#9d9384", 1);
  block(p, BW, 3.6, BD, 0, bt + 0.8, 0, "#f6efe0");
  // Timber framing.
  for (let i = 0; i <= 6; i++) for (const s of [-1, 1]) block(p, 0.25, 3.6, 0.12, -BW / 2 + (i * BW) / 6, bt + 0.8, (s * BD) / 2 + s * 0.04, "#5c3b22");
  for (const s of [-1, 1]) {
    block(p, BW, 0.22, 0.14, 0, bt + 2.5, (s * BD) / 2 + s * 0.05, "#5c3b22");
    block(p, BW, 0.25, 0.14, 0, bt + 4.2, (s * BD) / 2 + s * 0.05, "#5c3b22");
    block(p, 0.14, 3.6, BD, (s * BW) / 2 + s * 0.05, bt + 0.8, 0, "#5c3b22");
  }
  hipRoof(p, BW, BD, 3.2, 0, bt + 4.4, 0, "#46597a", 1.3);
  // Ridge vent / lantern roof with its own little roof (classic onsen).
  block(p, 4, 1.0, 2, 0, bt + 7.1, 0, "#f6efe0");
  gableRoof(p, 4, 2, 0.9, 0, bt + 8.1, 0, "#46597a", 0.4);
  windows(p, "+z", 3.5, 0, BW / 2, BD / 2 + 0.06, bt + 1.9, 2, 5, { w: 1.5, h: 0.9 });
  windows(p, "-z", 0, 0, BW / 2, BD / 2 + 0.06, bt + 1.9, 4, 9, { w: 1.2, h: 0.9 });
  windows(p, "+x", 0, 0, BW / 2 + 0.06, BD / 2, bt + 1.9, 2, 3.5, { w: 1.2, h: 0.9 });
  windows(p, "-x", 0, 0, BW / 2 + 0.06, BD / 2, bt + 1.9, 2, 3.5, { w: 1.2, h: 0.9 });
  door(p, -2.5, bt + 0.8, BD / 2 + 0.08, 0, 1.8, 2.2, "#5c3b22", false);
  // Noren curtain (indigo with white stripes) + porch roof.
  for (let i = 0; i < 4; i++) block(p, 0.44, 0.9, 0.05, -3.17 + i * 0.45, bt + 2.1, BD / 2 + 0.25, i % 2 ? "#2d4f8a" : "#3a63a8");
  block(p, 1.8, 0.1, 0.06, -2.5, bt + 2.6, BD / 2 + 0.26, "#fbf6ec");
  block(p, 4.4, 0.2, 2.4, -2.5, bt + 3.2, BD / 2 + 1.2, "#46597a");
  for (const s of [-1, 1]) block(p, 0.2, 2.4, 0.2, -2.5 + s * 2, bt + 0.8, BD / 2 + 2.2, "#5c3b22");
  // Chimney (boiler).
  block(p, 1, 3.5, 1, 4.5, bt + 5.5, -2.2, "#9d9384", 1);
  // Sign board with ♨ (three wavy steam lines over a bowl).
  block(p, 2.6, 1.1, 0.1, 2, bt + 3.0, BD / 2 + 0.12, "#7a2e3a");
  for (let i = 0; i < 3; i++) block(p, 0.12, 0.55, 0.05, 1.6 + i * 0.4, bt + 3.35, BD / 2 + 0.19, "#fbf6ec");
  const bowl = new THREE.TorusGeometry(0.55, 0.06, 4, 12, Math.PI);
  bowl.rotateZ(Math.PI);
  p.solid.push(paint(bowl.translate(2, bt + 3.4, BD / 2 + 0.2), "#fbf6ec"));
  // Benches + towel rack + wooden buckets on the terrace.
  for (const x of [-6.5, 5.5]) block(p, 2.2, 0.45, 0.5, x, bt, BD / 2 + 1.4, "#a8703f");
  for (let i = 0; i < 5; i++) p.solid.push(pcyl(0.22, 0.18, 0.3, "#c08a55", 3 + i * 0.5, bt, BD / 2 + 1.0, 8));

  // ---------------------------------------------------------------- pools
  const water = new Soup();
  const deepC = new THREE.Color("#2fb4c8");
  const edgeC = new THREE.Color("#9ff0e0");
  const poolY: number[] = [];
  const pool = (pl: Pool, mineral: string) => {
    let hmax = -Infinity;
    let hmin = Infinity;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const h = rel(pl.x + Math.cos(a) * (pl.r + 1), pl.z + Math.sin(a) * (pl.r + 1));
      hmax = Math.max(hmax, h);
      hmin = Math.min(hmin, h);
    }
    const wy = hmax + 0.35;
    poolY.push(wy);
    const seg = 22;
    // Rim: wobbly travertine ring + outer skirt down to the ground.
    const ring = (rad: number, k: number) => rad * (1 + 0.07 * Math.sin(k * 3 + pl.x) + 0.05 * Math.sin(k * 5 + pl.z));
    const rimS = new Soup();
    const cream = new THREE.Color("#f2ead6");
    const stain = new THREE.Color(mineral);
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2;
      const a1 = ((k + 1) / seg) * Math.PI * 2;
      const P = (a: number, rad: number, y: number) => new THREE.Vector3(pl.x + Math.cos(a) * rad, y, pl.z + Math.sin(a) * rad);
      const ri0 = ring(pl.r, k);
      const ri1 = ring(pl.r, k + 1);
      const ro0 = ri0 + 0.9;
      const ro1 = ri1 + 0.9;
      const top = wy + 0.22;
      // Top of rim.
      rimS.tri(P(a0, ri0, top), P(a1, ro1, top), P(a1, ri1, top), 0, cream, cream, cream);
      rimS.tri(P(a0, ri0, top), P(a0, ro0, top), P(a1, ro1, top), 0, cream, cream, cream);
      // Inner wall (down into the water).
      rimS.tri(P(a0, ri0, wy - 0.6), P(a0, ri0, top), P(a1, ri1, top), 0, stain, cream, cream);
      rimS.tri(P(a0, ri0, wy - 0.6), P(a1, ri1, top), P(a1, ri1, wy - 0.6), 0, stain, cream, stain);
      // Outer skirt flaring to the ground, mineral-stained drips.
      const g0 = rel(pl.x + Math.cos(a0) * (ro0 + 1.2), pl.z + Math.sin(a0) * (ro0 + 1.2)) - 0.5;
      const g1 = rel(pl.x + Math.cos(a1) * (ro1 + 1.2), pl.z + Math.sin(a1) * (ro1 + 1.2)) - 0.5;
      const drip = k % 3 === 0 ? stain : cream;
      rimS.tri(P(a0, ro0, top), P(a0, ro0 + 1.2, g0), P(a1, ro1 + 1.2, g1), 0, cream, drip, drip);
      rimS.tri(P(a0, ro0, top), P(a1, ro1 + 1.2, g1), P(a1, ro1, top), 0, cream, drip, cream);
      // Water disc (fan), slightly below the rim.
      water.tri(P(a0, 0, wy), P(a1, ri1 + 0.05, wy), P(a0, ri0 + 0.05, wy), 0, deepC, edgeC, edgeC);
    }
    p.solid.push(rimS.geometry());
    // Stepping stones into the pool.
    p.solid.push(masonry(pbox(1.0, 0.3, 0.7, "#d8ccb0", pl.x, wy - 0.25, pl.z - pl.r + 0.6), 0));
  };
  POOLS.forEach((pl, i) => pool(pl, i % 2 ? "#d99a5a" : "#e0b070"));
  // The source vent: small boiling pool with a stone surround + cascade.
  pool(VENT, "#c8743c");
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    const g = new THREE.IcosahedronGeometry(0.6 + rng() * 0.4, 0);
    p.solid.push(paint(g.translate(VENT.x + Math.cos(a) * 3.2, rel(VENT.x + Math.cos(a) * 3.2, VENT.z + Math.sin(a) * 3.2) + 0.3, VENT.z + Math.sin(a) * 3.2), "#8f8579"));
  }

  // ---------------------------------------------------------------- boardwalks + lanterns
  const lanterns: { x: number; z: number; y: number }[] = [];
  const walkway = (pts: [number, number][]) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const yaw = Math.atan2(-(bz - az), bx - ax);
      const n = Math.max(1, Math.round(len / 0.55));
      for (let k = 0; k < n; k++) {
        const f = (k + 0.5) / n;
        const x = ax + (bx - ax) * f;
        const z = az + (bz - az) * f;
        const y = Math.max(rel(x, z), rel(x + 0.9, z), rel(x - 0.9, z), rel(x, z + 0.9), rel(x, z - 0.9)) + 0.45;
        const plank = pbox(0.48, 0.08, 1.8, k % 3 ? "#b98845" : "#a8703f", 0, 0, 0);
        plank.rotateY(yaw);
        p.solid.push(plank.translate(x, y, z));
        if (k % 4 === 0) {
          for (const s of [-1, 1]) {
            const ox = Math.sin(yaw) * 0.85 * s;
            const oz = Math.cos(yaw) * 0.85 * s;
            const gy = rel(x + ox, z + oz) - 0.3;
            p.solid.push(pbox(0.14, y - gy + (s > 0 ? 0.95 : 0), 0.14, "#6b4a30", x + ox, gy, z + oz));
          }
        }
        if (k % 4 === 0 && k < n - 1) {
          // Hand rail on one side.
          const ox = Math.sin(yaw) * 0.85;
          const oz = Math.cos(yaw) * 0.85;
          const rail = pbox(0.55 * 4, 0.08, 0.08, "#8a5a34", 0, 0, 0);
          rail.rotateY(yaw);
          p.solid.push(rail.translate(x + ox + Math.cos(yaw) * 1.1, y + 0.9, z + oz - Math.sin(yaw) * 1.1));
        }
        if (k === Math.floor(n / 2)) lanterns.push({ x: x - Math.sin(yaw) * 1.1, z: z - Math.cos(yaw) * 1.1, y: rel(x - Math.sin(yaw) * 1.1, z - Math.cos(yaw) * 1.1) });
      }
    }
  };
  WALKS.forEach(walkway);
  // Stone lanterns (tōrō-style) with a glowing box.
  for (const l of lanterns) {
    p.solid.push(pcyl(0.18, 0.25, 1.0, "#a99f93", l.x, l.y - 0.1, l.z, 6));
    p.solid.push(pbox(0.6, 0.12, 0.6, "#a99f93", l.x, l.y + 0.9, l.z));
    p.glow.push(pbox(0.36, 0.38, 0.36, "#ffcf7a", l.x, l.y + 1.02, l.z));
    const cap = new THREE.ConeGeometry(0.55, 0.35, 4).rotateY(Math.PI / 4);
    p.solid.push(paint(cap.translate(l.x, l.y + 1.58, l.z), "#8f8579"));
  }

  // ---------------------------------------------------------------- chalets
  const chalet = (q: Parts, cx: number, cz: number, ry: number, wall: string) => {
    const local = parts();
    const W = 7;
    const D = 6;
    block(local, W, 1.0, D, 0, 0, 0, "#9d9384", 1);
    block(local, W, 2.8, D, 0, 1.0, 0, wall);
    block(local, W + 0.1, 2.2, D + 0.1, 0, 3.8, 0, "#a8703f");
    for (let i = 0; i < 10; i++) block(local, W + 0.12, 0.06, D + 0.12, 0, 3.9 + i * 0.22, 0, "#8a5a34");
    gableRoof(local, W, D, 2.8, 0, 6.0, 0, "#5a3a2a", 0.9);
    // Gable triangles in timber.
    for (const s of [-1, 1]) {
      const tri = new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute(s > 0 ? [W / 2, 6.0, -D / 2, W / 2, 6.0, D / 2, W / 2, 8.7, 0] : [-W / 2, 6.0, D / 2, -W / 2, 6.0, -D / 2, -W / 2, 8.7, 0], 3)
      );
      tri.computeVertexNormals();
      local.solid.push(paint(tri, "#b98845"));
    }
    windows(local, "+z", 0, 0, W / 2, D / 2 + 0.06, 1.6, 2, 3.6, { shutter: "#2f6a4f", w: 0.8, h: 1.0 });
    windows(local, "+z", 0, 0, W / 2, D / 2 + 0.06, 4.3, 2, 3.6, { shutter: "#2f6a4f", w: 0.8, h: 1.0 });
    windows(local, "-x", 0, 0, W / 2 + 0.06, D / 2, 1.6, 1, 0, { w: 0.8, h: 1.0 });
    door(local, 2.6, 1.0, -D / 2 - 0.06, Math.PI, 1.1, 2.1, "#6b3f22", false);
    // Balcony on the front.
    block(local, W - 0.6, 0.15, 1.2, 0, 3.8, D / 2 + 0.6, "#8a5a34");
    for (let i = 0; i <= 12; i++) block(local, 0.08, 0.9, 0.08, -W / 2 + 0.4 + i * ((W - 0.8) / 12), 3.95, D / 2 + 1.15, "#8a5a34");
    block(local, W - 0.6, 0.1, 0.12, 0, 4.85, D / 2 + 1.15, "#6b4a30");
    for (let i = 0; i < 5; i++) local.solid.push(paint(new THREE.IcosahedronGeometry(0.22, 0).translate(-2.4 + i * 1.2, 5.0, D / 2 + 1.15), i % 2 ? "#e2483d" : "#f27ba6"));
    block(local, 0.8, 1.6, 0.8, 1.8, 7.2, -1, "#9d9384", 1);
    const top = plinth(cx, cz, W + 2, D + 3, "#a99f93");
    transformAll(local.solid, ry, cx, top, cz);
    transformAll(local.glow, ry, cx, top, cz);
    q.solid.push(...local.solid);
    q.glow.push(...local.glow);
  };
  chalet(p, 17, -4, -0.3, "#f6efe0");
  chalet(p, -17, -8, 0.35, "#f1dcae");
  chalet(p, 19, 11, -0.9, "#f6efe0");

  // ---------------------------------------------------------------- assemble
  transformAll(p.solid, heading, position.x, y0, position.z);
  transformAll(p.glow, heading, position.x, y0, position.z);
  const solid = new THREE.Mesh(mergeVC(p.solid), masonryMaterial());
  solid.castShadow = true;
  solid.receiveShadow = true;
  solid.name = "springs-solid";
  root.add(solid);
  const glowM = new THREE.Mesh(mergeVC(p.glow), bakedGlowMaterial());
  glowM.name = "springs-glow";
  root.add(glowM);
  const wGeo = water.geometry();
  wGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(heading).setPosition(position.x, y0, position.z));
  const waterMat = toonVertexColors({ thickness: 0 });
  const waterMesh = new THREE.Mesh(wGeo, waterMat);
  waterMesh.receiveShadow = true;
  waterMesh.name = "springs-water";
  root.add(waterMesh);

  // ---------------------------------------------------------------- steam
  const steamSites: { x: number; y: number; z: number; r: number; n: number }[] = POOLS.map((pl, i) => ({ ...pl, y: poolY[i], n: Math.round(pl.r * 2.2) }));
  steamSites.push({ ...VENT, y: poolY[POOLS.length], n: 8 });
  const centers: number[] = [];
  const seeds: number[] = [];
  for (const s of steamSites) {
    for (let k = 0; k < s.n; k++) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * s.r * 0.8;
      const w = toWorld(s.x + Math.cos(a) * d, s.z + Math.sin(a) * d);
      centers.push(w.x, y0 + s.y + 0.2, w.z);
      seeds.push(rng(), s === steamSites[steamSites.length - 1] ? 1.25 : 1);
    }
  }
  const steam = createSteam(centers, seeds);
  root.add(steam.mesh);

  // ---------------------------------------------------------------- pines
  const pinesLocal: [number, number, number][] = [[-24, -2, 1], [-22, 14, 0.9], [24, 2, 1.1], [14, -14, 1], [-8, -14, 1.2], [26, 20, 0.85], [-20, 26, 1]];
  const pt = pineTree();
  pt.lo.dispose();
  const pg = bakeSway(pt.hi, pt.canopyBase, pt.height, 0.28);
  const pines = new THREE.InstancedMesh(pg, floraMaterial("tree"), pinesLocal.length);
  addKitTrees("hotsprings", pinesLocal.map(([lx, lz, s]) => ({ ...toWorld(lx, lz), r: 2.45 * s })));
  pinesLocal.forEach(([lx, lz, s], i) => {
    const w = toWorld(lx, lz);
    pines.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(w.x, ctx.heightAt(w.x, w.z) - 0.2, w.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6), new THREE.Vector3(s, s, s)));
  });
  pines.castShadow = true;
  pines.receiveShadow = true;
  pines.customDepthMaterial = windDepthMaterial();
  pines.computeBoundingSphere();
  pines.name = "springs-pines";
  root.add(pines);

  const update = (time: number) => steam.update(time);
  return finish(root, update, [waterMat, steam.material, steam.geometry]);
}

// ---------------------------------------------------------------------------
// Soft steam billboards (one instanced draw, animated in the vertex shader)

const STEAM_VERT = /* glsl */ `
attribute vec3 aCenter;
attribute vec2 aSeed;
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float speed = 0.12 + aSeed.x * 0.06;
  float life = fract(uTime * speed + aSeed.x * 7.13);
  vec3 c = aCenter;
  c.y += life * 7.0 * aSeed.y;
  c.x += sin(uTime * 0.6 + aSeed.x * 20.0) * 0.6 * life + life * life * 2.0;
  c.z += cos(uTime * 0.5 + aSeed.x * 13.0) * 0.6 * life + life * 0.8;
  float size = (1.2 + life * 4.5) * (0.8 + aSeed.x * 0.4) * aSeed.y;
  vAlpha = smoothstep(0.0, 0.15, life) * (1.0 - smoothstep(0.45, 1.0, life));
  vUv = position.xy;
  vec4 mv = viewMatrix * vec4(c, 1.0);
  float rot = aSeed.x * 6.28 + uTime * 0.1;
  vec2 p = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * position.xy;
  mv.xy += p * size;
  gl_Position = projectionMatrix * mv;
}
`;

const STEAM_FRAG = /* glsl */ `
uniform vec3 uTint;
uniform float uOpacity;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float r = length(vUv);
  float puff = smoothstep(1.0, 0.25, r);
  // Slight lumpy edge for a painted look.
  float a = atan(vUv.y, vUv.x);
  puff *= smoothstep(1.0, 0.7, r / (0.85 + 0.12 * sin(a * 5.0)));
  float alpha = puff * vAlpha * uOpacity;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(uTint, alpha);
}
`;

function createSteam(centers: number[], seeds: number[]) {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.attributes.position);
  geometry.setAttribute("aCenter", new THREE.InstancedBufferAttribute(new Float32Array(centers), 3));
  geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(new Float32Array(seeds), 2));
  geometry.instanceCount = centers.length / 3;
  const material = new THREE.ShaderMaterial({
    vertexShader: STEAM_VERT,
    fragmentShader: STEAM_FRAG,
    uniforms: { uTime: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) }, uOpacity: { value: 0.38 } },
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  // Keep destination alpha (the post pipeline's ink mask) untouched.
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  material.userData.outlineParameters = { thickness: 0, visible: false };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.name = "springs-steam";
  const day = new THREE.Color(1, 1, 1);
  const night = new THREE.Color(0.55, 0.6, 0.8);
  const update = (time: number) => {
    material.uniforms.uTime.value = time;
    const n = nightness();
    material.uniforms.uTint.value.copy(day).lerp(night, n);
    material.uniforms.uOpacity.value = 0.38 - 0.1 * n;
  };
  return { mesh, material, geometry, update };
}
