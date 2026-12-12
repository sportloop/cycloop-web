import * as THREE from "three";
import { pbox, pcyl, bakedGlowMaterial } from "../../props/kit";
import { paint } from "../../props/countryside-geo";
import { cypressGeometry } from "../../props/vegetation";
import { addKitTrees, floraMaterial } from "../../flora";
import { bakeSway, windDepthMaterial } from "../../flora/wind";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { registerBuilding } from "../standalone";
import { barrelStack, block, door, gableRoof, hipRoof, parasolTable, parts, pyramidRoof, transformAll, windows } from "./buildings";
import { cumulative, distToPath, finish, masonry, masonryMaterial, mergeVC, rngFor, samplePath, type XZ } from "./common";

/**
 * Hilltop winery estate: two-storey stucco main house with a square tower,
 * cellar wing with barrel stacks, a paved courtyard terrace with a vine
 * pergola and café tables, all on a levelled stone plinth; cypress-lined
 * drive. 3 draw calls (masonry, window glow, cypresses).
 *
 * Local frame: `heading` is the direction the facade faces, i.e. local +z
 * maps to world (sin heading, cos heading). The courtyard lies in front of
 * the house (local z -4 … +11); keep the climb road's turning loop beyond
 * local z ≈ +12. Pass that road as `keepClear` and the cypresses line it.
 */
export type WinerySpec = {
  position: XZ;
  /** Facade direction (radians, 0 = facing +z). */
  heading: number;
  /** Road to keep clear (the climb's end loop / approach); cypresses line it. */
  keepClear?: PathXZ;
  /** Clearance either side of `keepClear` (m). Default 4.5. */
  clearance?: number;
  /** Length of cypress-lined drive along `keepClear` (m from the winery). Default 140. */
  driveLength?: number;
};

const STUCCO = "#f1dcae";
const STUCCO_B = "#e9c98f";
const ROOF = "#d0583c";
const STONE = "#c9b48e";
const SHUTTER = "#5f8f5a";

export function buildWinery(ctx: SiteContext, spec: WinerySpec): KitBuild {
  const { position, heading } = spec;
  const rng = rngFor(ctx.seed, 21);
  const clearance = spec.clearance ?? 4.5;
  const root = new THREE.Group();
  root.name = "winery";
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  const toWorld = (lx: number, lz: number) => ({ x: position.x + lx * cosH + lz * sinH, z: position.z - lx * sinH + lz * cosH });

  // Plinth footprint (local): x -27..27, z -25..11.
  const X0 = -27;
  const X1 = 27;
  const Z0 = -25;
  const Z1 = 11;
  // Terrace level: flush with the road at the entrance, and above the ground
  // everywhere in the open courtyard (under the buildings the hill may rise).
  let courtMax = -Infinity;
  for (let i = 0; i <= 8; i++)
    for (let j = 0; j <= 3; j++) {
      const w = toWorld(X0 + ((X1 - X0) * i) / 8, -4 + (15 * j) / 3);
      courtMax = Math.max(courtMax, ctx.heightAt(w.x, w.z));
    }
  const gate = toWorld(0, Z1 + 1);
  const base = Math.max(ctx.heightAt(gate.x, gate.z) + 0.25, courtMax + 0.15);
  const p = parts();

  // ---- plinth: paved top + stone retaining sides draped to the terrain
  block(p, X1 - X0, 0.4, Z1 - Z0, (X0 + X1) / 2, -0.4, (Z0 + Z1) / 2, "#d9c9a6", 2);
  const skirt = (ax: number, az: number, bx: number, bz: number) => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4));
    for (let i = 0; i < n; i++) {
      const lx0 = ax + ((bx - ax) * i) / n;
      const lz0 = az + ((bz - az) * i) / n;
      const lx1 = ax + ((bx - ax) * (i + 1)) / n;
      const lz1 = az + ((bz - az) * (i + 1)) / n;
      const w0 = toWorld(lx0, lz0);
      const w1 = toWorld(lx1, lz1);
      const g0 = ctx.heightAt(w0.x, w0.z) - base - 0.8;
      const g1 = ctx.heightAt(w1.x, w1.z) - base - 0.8;
      const pos = [lx0, 0.25, lz0, lx1, 0.25, lz1, lx1, g1, lz1, lx0, 0.25, lz0, lx1, g1, lz1, lx0, g0, lz0];
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      p.solid.push(masonry(paint(g, STONE), 1));
    }
  };
  // Counter-clockwise when seen from above so faces point outwards.
  skirt(X0, Z1, X1, Z1);
  skirt(X1, Z1, X1, Z0);
  skirt(X1, Z0, X0, Z0);
  skirt(X0, Z0, X0, Z1);
  // Low terrace walls (front parapet split by the entrance, sides).
  block(p, 22, 0.75, 0.5, X0 + 11, 0, Z1 - 0.25, STONE, 1);
  block(p, 22, 0.75, 0.5, X1 - 11, 0, Z1 - 0.25, STONE, 1);
  block(p, 0.5, 0.75, Z1 - Z0, X0 + 0.25, 0, (Z0 + Z1) / 2, STONE, 1);
  block(p, 0.5, 0.75, Z1 - Z0, X1 - 0.25, 0, (Z0 + Z1) / 2, STONE, 1);
  for (const sx of [-5, 5]) {
    block(p, 0.9, 1.5, 0.9, sx, 0, Z1 - 0.25, STONE, 1);
    p.solid.push(paint(new THREE.SphereGeometry(0.4, 10, 6).translate(sx, 1.85, Z1 - 0.25), "#e7dcc4"));
    // Terracotta urns with lemon trees.
    p.solid.push(pcyl(0.45, 0.32, 0.7, "#c96a3c", sx * 1.8, 0, Z1 - 1.4, 10));
    p.solid.push(paint(new THREE.IcosahedronGeometry(0.75, 1).translate(sx * 1.8, 1.55, Z1 - 1.4), "#4f9a3a"));
  }

  // Entrance ramp down to the road (if the terrace stands proud of it).
  {
    const g0 = toWorld(0, Z1 + 7);
    const drop = base - ctx.heightAt(g0.x, g0.z);
    if (drop > 0.2) {
      const rw = 4.2;
      const ramp = new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute(
          [
            -rw, 0, Z1, rw, 0, Z1, rw, -drop - 0.1, Z1 + 7, -rw, 0, Z1, rw, -drop - 0.1, Z1 + 7, -rw, -drop - 0.1, Z1 + 7,
            // sides
            rw, 0, Z1, rw, -drop - 1, Z1, rw, -drop - 0.1, Z1 + 7, -rw, 0, Z1, -rw, -drop - 0.1, Z1 + 7, -rw, -drop - 1, Z1,
          ],
          3
        )
      );
      ramp.computeVertexNormals();
      p.solid.push(masonry(paint(ramp, "#d9c9a6"), 2));
    }
  }

  // ---- main house (22 × 11, two storeys), behind the courtyard
  const HX = 0;
  const HZ = -12;
  const HW = 22;
  const HD = 11;
  const HH = 7.4;
  registerBuilding({ name: "winery main house", ...toWorld(HX, HZ), w: HW, d: HD, yaw: heading, floor: base });
  block(p, HW, HH, HD, HX, 0, HZ, STUCCO);
  block(p, HW + 0.3, 0.9, HD + 0.3, HX, 0, HZ, STONE, 1); // stone base course
  block(p, HW + 0.2, 0.22, HD + 0.2, HX, 3.6, HZ, "#efe6d2"); // string course
  for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    block(p, 0.7, HH, 0.7, HX + cx * (HW / 2 - 0.3), 0, HZ + cz * (HD / 2 - 0.3), STONE, 1); // quoins
  }
  hipRoof(p, HW, HD, 3.4, HX, HH, HZ, ROOF, 0.7);
  windows(p, "+z", HX + 2, HZ, HW / 2, HD / 2, 1.3, 4, 13, { shutter: SHUTTER });
  windows(p, "+z", HX + 1, HZ, HW / 2, HD / 2, 4.6, 5, 16, { shutter: SHUTTER });
  windows(p, "-z", HX, HZ, HW / 2, HD / 2, 4.6, 5, 16, { shutter: SHUTTER });
  windows(p, "-z", HX, HZ, HW / 2, HD / 2, 1.3, 4, 14, { shutter: SHUTTER });
  windows(p, "+x", HX, HZ, HW / 2, HD / 2, 4.6, 2, 5, { shutter: SHUTTER });
  windows(p, "-x", HX, HZ, HW / 2, HD / 2, 4.6, 2, 5, { shutter: SHUTTER });
  door(p, HX - 6.5, 0, HZ + HD / 2 + 0.02, 0, 1.6, 2.5);
  // Balcony over the door.
  block(p, 3.2, 0.18, 1.2, HX - 6.5, 3.55, HZ + HD / 2 + 0.6, "#efe6d2");
  for (let i = 0; i <= 8; i++) block(p, 0.05, 0.9, 0.05, HX - 8 + i * 0.375, 3.73, HZ + HD / 2 + 1.15, "#2f3a36");
  block(p, 3.2, 0.06, 0.06, HX - 6.5, 4.6, HZ + HD / 2 + 1.15, "#2f3a36");
  // Painted sign board.
  block(p, 6.5, 0.9, 0.12, HX + 4.5, 3.0, HZ + HD / 2 + 0.06, "#7a2e3a");
  block(p, 6.0, 0.08, 0.14, HX + 4.5, 3.4, HZ + HD / 2 + 0.07, "#e9b43c");
  // Chimneys.
  block(p, 0.9, 2.2, 0.9, HX + 6, HH + 1.4, HZ - 2, STUCCO_B);
  block(p, 1.1, 0.2, 1.1, HX + 6, HH + 3.6, HZ - 2, "#a99a7c");

  // ---- tower (5 × 5, 19 m) at the front-left corner
  const TX = -HW / 2 - 1.2;
  const TZ = HZ + 3;
  const TH = 15.5;
  block(p, 5.2, TH, 5.2, TX, 0, TZ, STONE, 1);
  block(p, 5.6, 0.35, 5.6, TX, 7.6, TZ, "#e7dcc4");
  block(p, 5.7, 0.45, 5.7, TX, TH, TZ, "#e7dcc4");
  // Belfry: open arches (dark recess + glow lantern), pyramid roof.
  for (const f of ["+z", "-z", "+x", "-x"] as const) windows(p, f, TX, TZ, 2.62, 2.62, TH - 3.4, 1, 0, { w: 1.4, h: 2.4, glowHex: "#ffc86a" });
  for (const f of ["+z", "-x"] as const) windows(p, f, TX, TZ, 2.62, 2.62, 9.5, 1, 0, { w: 0.6, h: 1.3 });
  pyramidRoof(p, 6.3, 4.2, TX, TH + 0.45, TZ, ROOF);
  // Flag pole + pennant.
  p.solid.push(pcyl(0.05, 0.05, 3, "#3a3236", TX, TH + 4.4, TZ, 5));
  p.solid.push(paint(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1.6, -0.35, 0, 0, -0.7, 0, 0, 0, 0, 0, -0.7, 0, 1.6, -0.35, 0], 3)).translate(TX + 0.05, TH + 7.3, TZ), "#7a2e3a"));
  // Clock face.
  p.solid.push(paint(new THREE.CylinderGeometry(0.9, 0.9, 0.1, 16).rotateX(Math.PI / 2).translate(TX, 11.6, TZ + 2.66), "#fbf6ec"));
  p.solid.push(pbox(0.08, 0.7, 0.05, "#26232a", TX, 11.6, TZ + 2.73));
  p.solid.push(pbox(0.5, 0.08, 0.05, "#26232a", TX + 0.25, 11.6, TZ + 2.73));

  // ---- cellar wing (right), big arched doors, barrel stacks in front
  const CX = 17;
  const CZ = -15;
  block(p, 13, 5, 9, CX, 0, CZ, STONE, 1);
  gableRoof(p, 13, 9, 2.6, CX, 5, CZ, ROOF, 0.5);
  door(p, CX - 3, 0, CZ + 4.52, 0, 2.6, 3.0, "#6b3f22");
  door(p, CX + 3, 0, CZ + 4.52, 0, 2.6, 3.0, "#6b3f22");
  windows(p, "+x", CX, CZ, 6.5, 4.5, 2, 2, 4, { w: 0.6, h: 0.8 });
  barrelStack(p, CX - 3, 0, CZ + 8.5, 4);
  barrelStack(p, CX + 3.6, 0, CZ + 8.5, 3);
  barrelStack(p, CX + 8.5, 0, CZ + 2, 3, Math.PI / 2);
  // Wine press + crates.
  for (let i = 0; i < 5; i++) block(p, 0.8, 0.5, 0.6, CX + 6 + (i % 2) * 0.85, Math.floor(i / 2) * 0.5, CZ + 10.5, i % 2 ? "#b98845" : "#a8703f");

  // ---- pergola with vines over the courtyard (front of house, left)
  const PX = -9;
  const PZ = 1.5;
  for (let i = 0; i < 4; i++)
    for (const s of [-1, 1]) {
      block(p, 0.3, 2.8, 0.3, PX - 4.5 + i * 3, 0, PZ + s * 2.4, "#efe6d2", 1);
    }
  for (const s of [-1, 1]) block(p, 10, 0.25, 0.25, PX, 2.8, PZ + s * 2.4, "#8a5a34");
  for (let i = 0; i < 9; i++) block(p, 0.16, 0.16, 5.6, PX - 4.8 + i * 1.2, 3.05, PZ, "#8a5a34");
  // Leafy canopy (lumpy blobs) with grape bunches.
  for (let i = 0; i < 8; i++) {
    const g = new THREE.IcosahedronGeometry(1, 1);
    g.scale(1.4 + rng() * 0.5, 0.35, 1.8 + rng() * 0.6);
    p.solid.push(paint(g.translate(PX - 4.2 + i * 1.2, 3.35, PZ + (rng() - 0.5) * 2.4), i % 2 ? "#5aa84a" : "#6fbf4e"));
    const b = new THREE.ConeGeometry(0.14, 0.32, 5).rotateX(Math.PI);
    p.solid.push(paint(b.translate(PX - 4.2 + i * 1.2, 2.75, PZ + (rng() - 0.5) * 3.5), "#6c3c8f"));
  }
  // Long table under the pergola.
  block(p, 7, 0.1, 1.2, PX, 0.75, PZ, "#c08a55");
  for (const s of [-1, 1]) {
    block(p, 7, 0.08, 0.4, PX, 0.45, PZ + s * 1.05, "#a8703f");
    for (const e of [-3.2, 3.2]) block(p, 0.1, 0.75, 0.1, PX + e, 0, PZ + s * 0.5, "#6b4a30");
  }
  // Café tables with parasols (right side of the courtyard).
  parasolTable(p, 4, 0, 2, "#7a2e3a");
  parasolTable(p, 9, 0, 4.5, "#7a2e3a");
  parasolTable(p, 13.5, 0, 1.5, "#7a2e3a");
  // Well in the middle.
  p.solid.push(masonry(pcyl(1.1, 1.2, 0.9, STONE, -1, 0, 6.5, 14), 1));
  p.solid.push(pcyl(0.9, 0.9, 0.05, "#3a6f8f", -1, 0.85, 6.5, 14));
  for (const s of [-1, 1]) block(p, 0.12, 2.2, 0.12, -1 + s * 0.95, 0.9, 6.5, "#3a3236");
  gableRoof(p, 2.2, 1.4, 0.7, -1, 3.05, 6.5, ROOF, 0.1);

  // ---- assemble: local → world
  const solid = transformAll(p.solid, heading, position.x, base, position.z);
  const glow = transformAll(p.glow, heading, position.x, base, position.z);
  const solidMesh = new THREE.Mesh(mergeVC(solid), masonryMaterial());
  solidMesh.castShadow = true;
  solidMesh.receiveShadow = true;
  solidMesh.name = "winery-solid";
  root.add(solidMesh);
  if (glow.length) {
    const g = new THREE.Mesh(mergeVC(glow), bakedGlowMaterial());
    g.name = "winery-glow";
    root.add(g);
  }

  // ---- cypress drive
  const spots: { x: number; z: number; s: number }[] = [];
  const driveLen = spec.driveLength ?? 140;
  if (spec.keepClear && spec.keepClear.length > 1) {
    // Walk the path away from the winery, both sides, every ~9 m.
    const path = [...spec.keepClear];
    const dFirst = Math.hypot(path[0].x - position.x, path[0].z - position.z);
    const dLast = Math.hypot(path[path.length - 1].x - position.x, path[path.length - 1].z - position.z);
    if (dFirst < dLast) path.reverse();
    const cum = cumulative(path);
    const total = cum[cum.length - 1];
    for (let s = total; s > 0; s -= 9) {
      const q = samplePath(path, s, cum);
      if (Math.hypot(q.x - position.x, q.z - position.z) > driveLen) continue;
      for (const side of [-1, 1]) {
        const off = clearance + 1.6;
        const x = q.x - q.tz * side * off;
        const z = q.z + q.tx * side * off;
        spots.push({ x, z, s: 0.85 + rng() * 0.3 });
      }
    }
  } else {
    for (let d = 16; d < Math.min(driveLen, 100); d += 9)
      for (const side of [-1, 1]) spots.push({ ...toWorld(side * 5.5, d), s: 0.85 + rng() * 0.3 });
  }
  // Behind the house: a few cypresses framing the silhouette.
  for (const [lx, lz] of [[-20, -22], [-6, -22.5], [8, -22], [24, -22]]) spots.push({ ...toWorld(lx, lz), s: 1 + rng() * 0.25 });
  const plinth = (x: number, z: number) => {
    const lx = (x - position.x) * cosH - (z - position.z) * sinH;
    const lz = (x - position.x) * sinH + (z - position.z) * cosH;
    return lx > X0 - 1 && lx < X1 + 1 && lz > Z0 - 1 && lz < Z1 + 1;
  };
  const trees = spots.filter((t) => {
    if (spec.keepClear && distToPath(t.x, t.z, spec.keepClear) < clearance + 0.8) return false;
    const lx = (t.x - position.x) * cosH - (t.z - position.z) * sinH;
    const lz = (t.x - position.x) * sinH + (t.z - position.z) * cosH;
    const behind = lz < Z0 - 0.5 && lz > Z0 - 3;
    return behind || !plinth(t.x, t.z);
  });
  if (trees.length) {
    addKitTrees("winery", trees.map((t) => ({ x: t.x, z: t.z, r: 1.25 * t.s })));
    const cg = bakeSway(cypressGeometry(), 1, 9.2, 0.35);
    const im = new THREE.InstancedMesh(cg, floraMaterial("tree"), trees.length);
    trees.forEach((t, i) => {
      const lx = (t.x - position.x) * cosH - (t.z - position.z) * sinH;
      const lz = (t.x - position.x) * sinH + (t.z - position.z) * cosH;
      const y = plinth(t.x, t.z) || (lz < Z0 && lz > Z0 - 3 && lx > X0 && lx < X1) ? Math.min(base, ctx.heightAt(t.x, t.z)) : ctx.heightAt(t.x, t.z);
      im.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(t.x, y - 0.1, t.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28), new THREE.Vector3(t.s, t.s * (0.95 + rng() * 0.2), t.s)));
    });
    im.castShadow = true;
    im.receiveShadow = true;
    im.customDepthMaterial = windDepthMaterial();
    im.computeBoundingSphere();
    im.name = "winery-cypress";
    root.add(im);
  }
  root.userData.terraceY = base;
  return finish(root);
}
