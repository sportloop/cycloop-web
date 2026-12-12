import * as THREE from "three";
import { at, faceted, mergeParts, paint, paintFaces, type Geo } from "../../props/countryside-geo";
import { bakedMaterial, pball, pbox, pcyl } from "../../props/kit";
import type { KitBuild, SiteContext } from "../types";
import { registerBuilding } from "../standalone";
import { riverWaterMaterial, tickRiverTime } from "./materials";
import { Collector, beam, chimney, gableRoof, gableWall, stonePatch, trs, wallLantern, windowParts } from "./parts";
import { fixWinding } from "./river";
import { createRng, frame } from "./util";

/**
 * Watermill (stone ground floor, timber-framed upper storey, tiled roof with a
 * hoist lucam, millstones and sacks by the door) with a turning undershot
 * wheel in a short stone mill race, and a stepped stone weir.
 */

export type WatermillSpec = {
  /** Building centre (on the bank). */
  position: { x: number; z: number };
  /** Direction of the water flow past the wheel: atan2(dx, dz). */
  heading: number;
  /** Which side of the building (looking downstream) the wheel is on. Default "right". */
  wheelSide?: "left" | "right";
  /** Water level at the wheel. Default: terrain at the wheel − 0.3. */
  waterLevel?: number;
  /** Wheel revolutions per minute. Default 6. */
  rpm?: number;
};

export function buildWatermill(ctx: SiteContext, spec: WatermillSpec): KitBuild {
  const rng = createRng(ctx.seed * 53 + 1);
  const f = frame(spec.position.x, spec.position.z, spec.heading);
  // Local −x is the right bank side of the flow ((−tz, tx) = −local x).
  const ws = spec.wheelSide === "left" ? 1 : -1;
  const g = (x: number, z: number) => {
    const [wx, wz] = f.toWorld(x, z);
    return ctx.heightAt(wx, wz);
  };
  const BW = 7;
  const BD = 10;
  let ground = Infinity;
  let groundHi = -Infinity;
  for (const [x, z] of [
    [-BW / 2, -BD / 2],
    [BW / 2, -BD / 2],
    [-BW / 2, BD / 2],
    [BW / 2, BD / 2],
    [0, 0],
  ]) {
    ground = Math.min(ground, g(x, z));
    groundHi = Math.max(groundHi, g(x, z));
  }
  const wheelX = ws * (BW / 2 + 1.25);
  const water = spec.waterLevel ?? g(wheelX, 0) - 0.3;
  const R = 3.0;
  const axleY = water + R - 0.75;
  const c = new Collector();
  const stone = "#d2c2a2";
  const stoneDark = "#b8a68a";
  const cream = "#f6ecd2";
  const beamC = "#5c3b22";
  const roofC = "#c4553b";
  const H1 = 3.6;
  const H2 = 3.0;
  // Floor just under the bank's top (not dug into it); the plinth reaches down to the low side.
  const y0 = Math.max(ground, groundHi - 0.25);
  registerBuilding({ name: "watermill", x: spec.position.x, z: spec.position.z, w: BW, d: BD, yaw: spec.heading, floor: y0, water: true });

  // Plinth + stone ground floor.
  c.add(pbox(BW + 0.4, y0 - ground + 1.4, BD + 0.4, stoneDark, 0, ground - 1.2, 0));
  c.add(pbox(BW, H1, BD, stone, 0, y0, 0));
  for (const [sx, rot] of [
    [1, Math.PI / 2],
    [-1, -Math.PI / 2],
  ] as const) {
    const patch = stonePatch(rng, -BD / 2 + 0.3, BD / 2 - 0.3, y0 + 0.2, y0 + H1 - 0.3, 0, ["#c4b292", "#e2d4b6", "#bba98a"], 0.5);
    for (const p of patch) c.add(p.rotateY(rot).translate((sx * BW) / 2, 0, 0));
  }
  for (const sz of [-1, 1]) {
    const patch = stonePatch(rng, -BW / 2 + 0.3, BW / 2 - 0.3, y0 + 0.2, y0 + H1 - 0.3, 0, ["#c4b292", "#e2d4b6", "#bba98a"], 0.5);
    for (const p of patch) c.add(p.rotateY(sz > 0 ? 0 : Math.PI).translate(0, 0, (sz * BD) / 2));
  }
  // Timber-framed upper storey (jettied a little).
  const uy = y0 + H1;
  c.add(pbox(BW + 0.3, H2, BD + 0.3, cream, 0, uy, 0));
  c.add(pbox(BW + 0.45, 0.22, BD + 0.45, beamC, 0, uy - 0.05, 0));
  c.add(pbox(BW + 0.45, 0.22, BD + 0.45, beamC, 0, uy + H2 - 0.2, 0));
  const fw = BW / 2 + 0.17;
  const fd = BD / 2 + 0.17;
  for (let z = -BD / 2; z <= BD / 2 + 0.01; z += BD / 5) {
    for (const s of [-1, 1]) {
      c.add(pbox(0.06, H2, 0.2, beamC, s * fw, uy, z));
    }
  }
  for (let i = 0; i < 5; i += 1) {
    const z0 = -BD / 2 + (i * BD) / 5;
    const z1 = z0 + BD / 5;
    for (const s of [-1, 1]) {
      if (i % 2 === 0) c.add(beam(new THREE.Vector3(s * fw, uy + 0.15, z0 + 0.1), new THREE.Vector3(s * fw, uy + H2 - 0.2, z1 - 0.1), 0.06, 0.16, beamC));
      else c.add(beam(new THREE.Vector3(s * fw, uy + 0.15, z1 - 0.1), new THREE.Vector3(s * fw, uy + H2 - 0.2, z0 + 0.1), 0.06, 0.16, beamC));
    }
  }
  for (const s of [-1, 1]) for (const x of [-BW / 2, -BW / 6, BW / 6, BW / 2]) c.add(pbox(0.2, H2, 0.06, beamC, x, uy, s * fd));
  // Roof (ridge along z) + gables + lucam over the door side (+x opposite the wheel).
  const ry = uy + H2;
  c.addAll(gableRoof(BW + 1.2, 3.4, BD + 1.0, roofC, ry, 0.2), null);
  for (const s of [-1, 1]) c.add(gableWall(BW + 0.3, 3.3, 0.2, cream, ry, s * (BD / 2 + 0.05)));
  for (let r = 0; r < 5; r += 1) {
    const t = (r + 0.5) / 5;
    for (const s of [-1, 1]) {
      const gg = new THREE.BoxGeometry(0.06, 0.1, BD + 1.0);
      gg.rotateZ(s * -Math.atan2(3.4, (BW + 1.2) / 2));
      gg.translate(s * ((BW + 1.2) / 2) * (1 - t), ry + 3.4 * t + 0.2, 0);
      c.add(paint(gg, r % 2 ? "#a8432f" : "#d9683b"));
    }
  }
  c.add(pbox(0.35, 0.2, BD + 1.1, "#8f3a2a", 0, ry + 3.38, 0));
  c.addAll(chimney(0, ry + 1.8, -BD / 2 + 1.2, 2.4, "#b8644a"), null);
  const lx = -ws * (BW / 2 + 0.6);
  c.add(pbox(1.6, 2.0, 2.0, cream, lx, ry - 0.8, 1.0));
  for (const g2 of gableRoof(2.0, 1.0, 2.6, roofC, 0, 0.12)) c.add(g2.rotateY(Math.PI / 2).translate(lx - ws * 0.1, ry + 1.2, 1.0));
  c.add(pbox(1.3, 1.5, 0.06, "#6b4428", lx - ws * 0.8, ry - 0.6, 1.0).rotateY(Math.PI / 2).translate(0, 0, 0));
  c.add(beam(new THREE.Vector3(lx, ry + 0.9, 1.0), new THREE.Vector3(lx - ws * 1.6, ry + 0.9, 1.0), 0.16, 0.16, beamC));
  c.add(pcyl(0.015, 0.015, 2.6, "#d9bf86", lx - ws * 1.5, ry - 1.7, 1.0, 4));
  c.add(pbox(0.5, 0.45, 0.4, "#e8dcc0", lx - ws * 1.5, ry - 2.15, 1.0));

  // Windows + door. Door on the land side (−ws·x face).
  const face = (list: Geo[], side: number) => list.map((p) => p.rotateY((side * Math.PI) / 2).translate((side * BW) / 2, 0, 0));
  const doorSide = -ws;
  for (const z of [-3, 3]) {
    const w = windowParts(1.0, 1.2, z * -doorSide, y0 + 1.3, 0, "#fbf6ec", "#ffd98a", "#2e6b4a");
    c.addAll(face(w.solid, doorSide), null);
    c.addGlowAll(face(w.glow, doorSide), null);
  }
  for (const z of [-3, 0, 3]) {
    const w = windowParts(0.9, 1.0, z, uy + 1.1, 0.17, "#fbf6ec", "#ffd98a");
    c.addAll(face(w.solid, doorSide), null);
    c.addGlowAll(face(w.glow, doorSide), null);
    const w2 = windowParts(0.9, 1.0, z, uy + 1.1, 0.17, "#fbf6ec", "#ffd98a");
    c.addAll(face(w2.solid, -doorSide), null);
    c.addGlowAll(face(w2.glow, -doorSide), null);
  }
  for (const s of [-1, 1]) {
    const w = windowParts(1.0, 1.1, 0, uy + 1.0, BD / 2 + 0.17, "#fbf6ec", "#ffd98a");
    for (const p of w.solid) c.add(s > 0 ? p : p.rotateY(Math.PI));
    for (const p of w.glow) c.addGlow(s > 0 ? p : p.rotateY(Math.PI));
    const w2 = windowParts(0.8, 0.9, 0, ry + 1.0, BD / 2 + 0.17, "#fbf6ec", "#ffd98a");
    for (const p of w2.solid) c.add(s > 0 ? p : p.rotateY(Math.PI));
    for (const p of w2.glow) c.addGlow(s > 0 ? p : p.rotateY(Math.PI));
  }
  const door: Geo[] = [pbox(1.6, 2.4, 0.08, "#7a4b2a", 0, y0, 0.02), pbox(1.9, 0.25, 0.14, beamC, 0, y0 + 2.4, 0.05), pbox(0.05, 2.3, 0.1, "#5c3b22", 0, y0, 0.06)];
  c.addAll(face(door, doorSide), null);
  const lan = wallLantern(0, y0 + 2.7, 0);
  c.addAll(face(lan.solid.map((p) => p.translate(1.3, 0, 0)), doorSide), null);
  c.addGlowAll(face(lan.glow.map((p) => p.translate(1.3, 0, 0)), doorSide), null);
  // Yard: millstones leaning on the wall, sacks, a barrow.
  const yard = doorSide * (BW / 2 + 0.5);
  for (const [z, tilt] of [
    [-2.2, 0.25],
    [-3.4, 0.18],
  ] as const) {
    const st = new THREE.CylinderGeometry(0.75, 0.75, 0.28, 14);
    st.rotateZ(Math.PI / 2 - doorSide * tilt);
    c.add(paintFaces(at(st, yard + doorSide * 0.15, y0 + 0.72, z), (i) => (i < 14 * 2 ? "#a9a196" : "#c4bcb0")));
    c.add(pcyl(0.14, 0.14, 0.3, "#7a7268", yard + doorSide * 0.15, y0 + 0.57, z, 8).rotateZ(0));
  }
  for (let i = 0; i < 5; i += 1) {
    const z = 2.0 + (i % 3) * 0.55;
    const y = y0 + (i >= 3 ? 0.45 : 0);
    c.add(pball(0.32, "#efe2c2", yard + doorSide * (0.1 + (i % 2) * 0.1), y + 0.3, z, 1.2, 7));
  }
  c.add(pbox(0.8, 0.35, 1.3, "#a8703f", yard + doorSide * 1.6, y0 + 0.35, 3.8));
  for (const s of [-1, 1]) c.add(pcyl(0.28, 0.28, 0.06, "#5c3b22", yard + doorSide * 1.6 + s * 0.45, y0 + 0.28, 3.4, 10).rotateZ(0));
  // Mill race: stone walls either side of the wheel + wheel pit.
  const raceIn = ws * (BW / 2 + 0.05);
  const raceOut = ws * (BW / 2 + 2.45);
  const raceTop = Math.max(water + 0.8, y0 + 0.2);
  for (const x of [raceOut]) c.add(pbox(0.6, raceTop - (water - 1.8), 13, stone, x + ws * 0.3, water - 1.8, 0.5));
  c.add(pbox(0.75, 0.15, 13.2, "#e3d6bf", raceOut + ws * 0.3, raceTop, 0.5));
  c.add(pbox(Math.abs(raceOut - raceIn) + 0.6, 0.6, 13, "#9d9487", (raceIn + raceOut) / 2, water - 2.4, 0.5));
  // Wheel bearing blocks.
  for (const x of [raceIn - ws * 0.05, raceOut]) c.add(pbox(0.5, 0.5, 0.6, "#8f8270", x, axleY - 0.25, 0));

  const built = c.build("watermill");

  // Wheel (rotating mesh) in local coordinates centred on its axle.
  const wheelGeo = wheelGeometry(R, 1.5);
  const wheel = new THREE.Mesh(wheelGeo, bakedMaterial());
  wheel.name = "mill-wheel";
  wheel.castShadow = true;
  wheel.receiveShadow = true;
  wheel.position.set(wheelX, axleY, 0);
  built.group.add(wheel);

  // Race water: churned white water around and below the wheel.
  const race = raceWater(Math.abs(raceOut - raceIn) - 0.2, water, (raceIn + raceOut) / 2);
  built.group.add(race);

  built.group.applyMatrix4(f.matrix());
  built.window(-Infinity, Infinity);
  // Undershot: the bottom of the wheel moves with the flow (+z) → rotate about local x.
  const dir = 1;
  const rpm = spec.rpm ?? 6;
  return {
    object: built.group,
    update(time) {
      tickRiverTime(time);
      wheel.rotation.x = dir * time * (rpm / 60) * Math.PI * 2;
    },
    dispose() {
      built.meshes.forEach((m) => m.geometry.dispose());
      wheelGeo.dispose();
      race.geometry.dispose();
    },
    stats: { drawCalls: built.meshes.length + 2, triangles: Math.round(built.triangles + wheelGeo.attributes.position.count / 3 + 200) },
  };
}

/** Undershot wheel: axle along X, radius R, width W. */
function wheelGeometry(R: number, W: number): Geo {
  const parts: Geo[] = [];
  const rim = "#6b4428";
  const paddle = "#a8703f";
  for (const s of [-1, 1]) {
    const ring = new THREE.TorusGeometry(R - 0.15, 0.12, 5, 28);
    ring.rotateY(Math.PI / 2);
    parts.push(paint(faceted(at(ring, (s * W) / 2, 0, 0)), rim));
    const inner = new THREE.TorusGeometry(R - 0.75, 0.08, 4, 24);
    inner.rotateY(Math.PI / 2);
    parts.push(paint(faceted(at(inner, (s * W) / 2, 0, 0)), rim));
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const g = new THREE.BoxGeometry(0.12, R - 0.2, 0.16);
      g.translate(0, (R - 0.2) / 2, 0);
      g.rotateX(a);
      g.translate((s * W) / 2, 0, 0);
      parts.push(paint(g, rim));
    }
  }
  const n = 24;
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    const g = new THREE.BoxGeometry(W + 0.1, 0.7, 0.07);
    g.translate(0, R - 0.42, 0);
    g.rotateX(a);
    parts.push(paint(g, i % 2 ? paddle : "#b98048"));
  }
  const hub = new THREE.CylinderGeometry(0.35, 0.35, W + 0.4, 10);
  hub.rotateZ(Math.PI / 2);
  parts.push(paint(hub, "#3c3f4a"));
  const axle = new THREE.CylinderGeometry(0.12, 0.12, W + 2.4, 8);
  axle.rotateZ(Math.PI / 2);
  parts.push(paint(axle, "#2c3138"));
  return mergeParts(parts);
}

function raceWater(width: number, level: number, x: number): THREE.Mesh {
  const rows = 20;
  const cols = 4;
  const z0 = -6;
  const z1 = 7;
  const pos: number[] = [];
  const attr: number[] = [];
  for (let r = 0; r < rows; r += 1) {
    const z = z0 + ((z1 - z0) * r) / (rows - 1);
    // White water from just above the wheel to a few metres below it.
    const rough = z < -2 ? 0.25 : z < 3 ? 1 : Math.max(0.3, 1 - (z - 3) / 4);
    for (let c = 0; c < cols; c += 1) {
      const a = -width / 2 + (width * c) / (cols - 1);
      pos.push(x + a, level + 0.03, z);
      attr.push(z, a, 0.9, rough);
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rows - 1; r += 1)
    for (let c = 0; c < cols - 1; c += 1) {
      const a = r * cols + c;
      idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aRiver", new THREE.Float32BufferAttribute(attr, 4));
  g.setIndex(idx);
  fixWinding(g);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, riverWaterMaterial({ speed: 2.2 }));
  m.name = "mill-race";
  m.renderOrder = 2;
  return m;
}

// ---------------------------------------------------------------------------
// Weir

export type WeirSpec = {
  /** Crest centre. */
  position: { x: number; z: number };
  /** Flow direction atan2(dx, dz). */
  heading: number;
  /** Water width to span (m); the weir extends ~1.5 m into each bank. */
  width: number;
  /** Crest height (world y). */
  crestY: number;
  /** Height difference crest → tail water (m). */
  drop: number;
  /** Apron length downstream (m). Default 3.5. */
  length?: number;
  /** Add its own cascade water sheet (when the river ribbon doesn't model the weir). Default false. */
  water?: boolean;
};

export function buildWeir(ctx: SiteContext, spec: WeirSpec): KitBuild {
  const f = frame(spec.position.x, spec.position.z, spec.heading);
  const len = spec.length ?? 3.5;
  const half = spec.width / 2 + 1.6;
  const c = new Collector();
  const stone = "#c9bca2";
  const stoneLight = "#e6dcc6";
  const stoneDark = "#a89c86";
  const top = spec.crestY;
  const tail = top - spec.drop - 0.25;
  let bed = Infinity;
  for (let x = -half; x <= half; x += 2) bed = Math.min(bed, (() => {
    const [wx, wz] = f.toWorld(x, len / 2);
    return ctx.heightAt(wx, wz);
  })());
  bed = Math.min(bed, tail - 1) - 0.8;
  // Crest wall + coping blocks.
  c.add(pbox(half * 2, top - bed, 1.4, stone, 0, bed, -0.7));
  for (let x = -half; x < half - 0.01; x += 1.1) c.add(pbox(1.05, 0.28, 1.5, Math.round(x / 1.1) % 2 ? stoneLight : "#d9cfb8", x + 0.55, top - 0.18, -0.7));
  // Stepped apron.
  const steps = Math.max(3, Math.round(len / 0.9));
  for (let i = 0; i < steps; i += 1) {
    const z0 = (i * len) / steps;
    const y = top - ((i + 1) * (top - tail)) / steps;
    c.add(pbox(half * 2, y - bed, len / steps + 0.02, i % 2 ? stone : stoneDark, 0, bed, z0 + len / steps / 2));
    // Step nosing.
    c.add(pbox(half * 2, 0.08, 0.2, stoneLight, 0, y - 0.04, z0 + 0.1));
  }
  // Toe / energy dissipating blocks.
  for (let x = -half + 1; x < half - 0.5; x += 2.2) c.add(pbox(0.7, 0.5, 0.7, stoneDark, x, tail - 0.4, len + 0.6));
  // Wing walls into the banks.
  for (const s of [-1, 1]) {
    const x = s * (half + 0.35);
    c.add(pbox(0.7, top + 1.0 - bed, len + 3.2, stone, x, bed, len / 2 - 0.4));
    c.add(pbox(0.9, 0.18, len + 3.4, stoneLight, x, top + 1.0, len / 2 - 0.4));
  }
  const built = c.build("weir");
  if (spec.water) {
    const rows = 10;
    const cols = 5;
    const pos: number[] = [];
    const attr: number[] = [];
    for (let r = 0; r < rows; r += 1) {
      const t = r / (rows - 1);
      const z = -0.8 + (len + 2.5) * t;
      const y = z < 0 ? top + 0.12 : z < len ? top + 0.12 - ((top - tail) * z) / len : tail + 0.3;
      for (let k = 0; k < cols; k += 1) {
        const a = -half + 0.4 + ((2 * half - 0.8) * k) / (cols - 1);
        pos.push(a, y, z);
        attr.push(z, a, 0.6, z < -0.2 ? 0.2 : 1);
      }
    }
    const idx: number[] = [];
    for (let r = 0; r < rows - 1; r += 1)
      for (let k = 0; k < cols - 1; k += 1) {
        const a = r * cols + k;
        idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aRiver", new THREE.Float32BufferAttribute(attr, 4));
    g.setIndex(idx);
    fixWinding(g);
    const m = new THREE.Mesh(g, riverWaterMaterial({ speed: 2.0 }));
    m.renderOrder = 2;
    built.group.add(m);
  }
  built.group.applyMatrix4(f.matrix());
  built.window(-Infinity, Infinity);
  return {
    object: built.group,
    update(time) {
      tickRiverTime(time);
    },
    dispose() {
      built.group.traverse((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.dispose());
    },
    stats: { drawCalls: built.meshes.length + (spec.water ? 1 : 0), triangles: Math.round(built.triangles) },
  };
}

void trs;
void mergeParts;
