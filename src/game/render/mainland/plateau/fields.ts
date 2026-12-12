import { addFloraKeepOut } from "../../flora";
import * as THREE from "three";
import { createRng } from "../../../core/math";
import { floraMaterial } from "../../flora";
import { bakeSway, floraCamUniform } from "../../flora/wind";
import { FARM_PROPS } from "../../props/countryside-farm";
import { at, mergeParts, paint, textGeometry, type Geo } from "../../props/countryside-geo";
import { pbox, pcyl } from "../../props/kit";
import { ROW_SEGMENT, lavenderRow, sunflowerRow } from "../../props/vegetation";
import type { KitBuild, SiteContext } from "../types";
import { Sink, bakeProp, finishBuild, nightQuad, tickPlateau, trs, type Vec2 } from "./common";
import { registerBuilding } from "../standalone";

/**
 * Plateau field dressing: lavender and sunflower row fields (the shared
 * flora row models, instanced, with the flora per-instance LOD cut), hay
 * meadows with bales, apiaries and a lavender distillery.
 *
 * Draw calls: soil/props VC (1) + lavender hi/lo (2) + sunflower hi/lo (2)
 * + night windows (1) — ≤ 6 regardless of the number of fields.
 */

export type FieldKind = "lavender" | "sunflower" | "hay";

export type FieldSpec = {
  kind: FieldKind;
  centre: Vec2;
  /** [across, along] in metres; rows run along `heading`. */
  size: [number, number];
  /** Row direction (yaw, atan2(dx, dz)). */
  heading: number;
  /** Row pitch in metres (default lavender 1.8, sunflower 1.2, hay mowing stripes 6). */
  rowSpacing?: number;
  /** Hay only: bale groups per hectare (default 7). */
  baleDensity?: number;
};

export type HiveSpec = { x: number; z: number; /** Facing (yaw). Default 0. */ yaw?: number; /** Hives in the row (default 6). */ count?: number };

export type DistillerySpec = { x: number; z: number; /** Facing of the front (yaw). */ heading: number; name?: string };

export type FieldDressingSpec = {
  fields: FieldSpec[];
  /** Draw each field's own soil / stripe cover (default true). Off where the terrain already paints the field. */
  ground?: boolean;
  hives?: HiveSpec[];
  distillery?: DistillerySpec;
};

export type FieldDressingBuild = KitBuild & {
  /** Rectangles (centre, half extents, yaw) occupied by buildings, for flattening / exclusion. */
  footprints: { x: number; z: number; hw: number; hd: number; yaw: number }[];
};

/** Switch distance between the detailed and the coarse row models. */
const ROW_RANGE = 75;

const SOIL: Record<FieldKind, [string, string]> = {
  lavender: ["#b99a70", "#7d8f55"], // bare soil between, grey-green under the mounds
  sunflower: ["#8d6c48", "#5f8a35"],
  hay: ["#e2c984", "#cdb066"], // mown stripes
};

type RowLists = Record<"lavender" | "sunflower", THREE.Matrix4[]>;

/** Terrain-following ground cover for a field: strips across, 8 m segments along. */
function fieldGround(sink: Sink, f: FieldSpec, pitch: number, heightAt: (x: number, z: number) => number) {
  const [W, D] = f.size;
  const ax = Math.cos(f.heading); // across the rows (either side; symmetric)
  const az = -Math.sin(f.heading);
  const lx = Math.sin(f.heading);
  const lz = Math.cos(f.heading);
  // Strip edges: rows (lavender / sunflower) get a darker band centred on each row; hay alternates mown stripes.
  const edges: number[] = [-W / 2];
  if (f.kind === "hay") for (let a = -W / 2 + pitch; a < W / 2 - 0.5; a += pitch) edges.push(a);
  else {
    const nRows = Math.max(1, Math.floor(W / pitch));
    for (let r = 0; r < nRows; r++) {
      const c = -((nRows - 1) * pitch) / 2 + r * pitch;
      edges.push(c - pitch / 4, c + pitch / 4);
    }
  }
  edges.push(W / 2);
  const nA = edges.length - 1;
  const nL = Math.max(1, Math.ceil(D / 8));
  const pos: number[] = [];
  const col: number[] = [];
  const cs = SOIL[f.kind].map((h) => new THREE.Color(h));
  const P = (a: number, l: number) => {
    const x = f.centre.x + ax * a + lx * l;
    const z = f.centre.z + az * a + lz * l;
    return [x, heightAt(x, z) + 0.05, z];
  };
  for (let i = 0; i < nA; i++) {
    const a0 = edges[i];
    const a1 = edges[i + 1];
    const c = f.kind === "hay" ? cs[i % 2] : cs[i % 2 ? 1 : 0];
    for (let j = 0; j < nL; j++) {
      const l0 = -D / 2 + (j / nL) * D;
      const l1 = -D / 2 + ((j + 1) / nL) * D;
      const q = [P(a0, l0), P(a1, l0), P(a1, l1), P(a0, l1)];
      for (const v of [0, 1, 2, 0, 2, 3]) {
        pos.push(...q[v]);
        col.push(c.r, c.g, c.b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  if ((g.attributes.normal as THREE.BufferAttribute).getY(0) < 0) {
    const arr = g.attributes.position.array as Float32Array;
    for (let i = 0; i < arr.length; i += 9) for (let k = 0; k < 3; k++) [arr[i + 3 + k], arr[i + 6 + k]] = [arr[i + 6 + k], arr[i + 3 + k]];
    g.computeVertexNormals();
  }
  sink.vc(g);
}

function plantRows(lists: RowLists, f: FieldSpec & { kind: "lavender" | "sunflower" }, pitch: number, heightAt: (x: number, z: number) => number, rng: () => number) {
  const [W, D] = f.size;
  const ax = Math.cos(f.heading);
  const az = -Math.sin(f.heading);
  const lx = Math.sin(f.heading);
  const lz = Math.cos(f.heading);
  // Row model runs along local +X: yaw so +X maps onto the row direction.
  const ry = f.heading - Math.PI / 2;
  const nRows = Math.max(1, Math.floor(W / pitch));
  const nSeg = Math.max(1, Math.floor((D - 1) / ROW_SEGMENT));
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  for (let r = 0; r < nRows; r++) {
    const a = -((nRows - 1) * pitch) / 2 + r * pitch;
    for (let k = 0; k < nSeg; k++) {
      const l = -(nSeg * ROW_SEGMENT) / 2 + (k + 0.5) * ROW_SEGMENT;
      const x = f.centre.x + ax * a + lx * l;
      const z = f.centre.z + az * a + lz * l;
      // Follow the slope along the row.
      const h0 = heightAt(x - lx * 2, z - lz * 2);
      const h1 = heightAt(x + lx * 2, z + lz * 2);
      const pitchA = Math.atan2(h1 - h0, ROW_SEGMENT);
      e.set(0, ry, pitchA, "YXZ");
      q.setFromEuler(e);
      const sc = 0.92 + rng() * 0.16;
      const m = new THREE.Matrix4().compose(p.set(x, (h0 + h1) / 2 - 0.02, z), q, s.set(1, sc, 1));
      lists[f.kind].push(m);
    }
  }
}

function rowMeshes(root: THREE.Group, kind: "lavender" | "sunflower", list: THREE.Matrix4[], rng: () => number) {
  if (!list.length) return [];
  const row = kind === "lavender" ? lavenderRow() : sunflowerRow();
  const hiGeo = kind === "lavender" ? bakeSway(row.hi.clone(), 0.25, 1.1, 0.12) : bakeSway(row.hi.clone(), 0.4, 2.1, 0.28);
  const out: THREE.InstancedMesh[] = [];
  const tint = new THREE.Color();
  for (const [geo, mode] of [
    [hiGeo, "hi"],
    [row.lo, "lo"],
  ] as const) {
    const mesh = new THREE.InstancedMesh(geo, floraMaterial("ground", { mode, range: ROW_RANGE }), list.length);
    list.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      const t = 0.9 + rng() * 0.2;
      mesh.setColorAt(i, tint.setRGB(t, t, t));
    });
    mesh.computeBoundingSphere();
    mesh.castShadow = mode === "hi" && kind === "sunflower";
    mesh.receiveShadow = true;
    mesh.name = `${kind}-rows-${mode}`;
    root.add(mesh);
    out.push(mesh);
  }
  return out;
}

// ------------------------------------------------------------------ apiary

const HIVE_COLOURS = ["#f6f4ee", "#f6c945", "#8fc7e8", "#9fd28a", "#f2a7a1", "#c9b0e6"];

function hiveGeometry(colour: string, supers: number): Geo {
  const parts: Geo[] = [];
  // Stand: two rails on bricks.
  for (const s of [-0.2, 0.2]) parts.push(pbox(0.12, 0.2, 0.5, "#9a5b3e", s, 0, 0));
  parts.push(pbox(0.6, 0.06, 0.56, "#7a5a3a", 0, 0.2, 0));
  let y = 0.26;
  // Brood box + supers, alternating shade.
  for (let k = 0; k <= supers; k++) {
    const h = k === 0 ? 0.3 : 0.18;
    parts.push(pbox(0.5, h - 0.01, 0.46, k % 2 ? new THREE.Color(colour).multiplyScalar(0.9).getStyle() : colour, 0, y, 0));
    y += h;
  }
  // Entrance slot + landing board (front = +Z).
  parts.push(pbox(0.3, 0.03, 0.02, "#2a2420", 0, 0.3, 0.235));
  parts.push(pbox(0.5, 0.025, 0.1, "#d9c39a", 0, 0.26, 0.27));
  // Gabled metal lid.
  parts.push(pbox(0.58, 0.05, 0.54, "#a9b0b8", 0, y, 0));
  const lid = new THREE.CylinderGeometry(0.31, 0.31, 0.56, 3, 1);
  lid.rotateX(Math.PI / 2);
  lid.rotateZ(Math.PI / 2);
  lid.scale(1, 0.35, 1);
  parts.push(paint(at(lid, 0, y + 0.1, 0), "#c7ccd6"));
  return mergeParts(parts);
}

function buildApiary(sink: Sink, h: HiveSpec, heightAt: (x: number, z: number) => number, rng: () => number) {
  const n = h.count ?? 6;
  const yaw = h.yaw ?? 0;
  const ax = Math.cos(yaw);
  const az = -Math.sin(yaw);
  for (let i = 0; i < n; i++) {
    const o = (i - (n - 1) / 2) * 1.3 + (rng() - 0.5) * 0.2;
    const x = h.x + ax * o + Math.sin(yaw) * (rng() - 0.5) * 0.4;
    const z = h.z + az * o + Math.cos(yaw) * (rng() - 0.5) * 0.4;
    const colour = HIVE_COLOURS[Math.floor(rng() * HIVE_COLOURS.length)];
    sink.vc(hiveGeometry(colour, 1 + Math.floor(rng() * 3)), trs(x, heightAt(x, z) - 0.03, z, yaw + (rng() - 0.5) * 0.12));
  }
  // Beekeeper's bench + smoker crate at one end.
  const ex = h.x + ax * ((n + 1) / 2) * 1.3;
  const ez = h.z + az * ((n + 1) / 2) * 1.3;
  sink.vc(mergeParts([pbox(1.2, 0.08, 0.35, "#9a6a40", 0, 0.42, 0), pbox(0.08, 0.42, 0.3, "#7a5432", -0.5, 0, 0), pbox(0.08, 0.42, 0.3, "#7a5432", 0.5, 0, 0), pbox(0.35, 0.3, 0.3, "#c9a46a", 0.9, 0, 0.1), pcyl(0.07, 0.07, 0.22, "#8c949e", 0.9, 0.3, 0.1, 8)]), trs(ex, heightAt(ex, ez), ez, yaw + 0.4));
}

// ------------------------------------------------------------- distillery

/** Gable roof (ridge along local Z) of width w, depth d, rise h, sitting at y = 0. */
function gableRoof(w: number, d: number, h: number, hex: string): Geo {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(0, h);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  g.translate(0, 0, -d / 2);
  return paint(g, hex);
}

function buildDistillery(sink: Sink, spec: DistillerySpec, heightAt: (x: number, z: number) => number) {
  const W = 13;
  const D = 8;
  const H = 5;
  // Lowest corner: the plinth reaches down to the ground everywhere.
  let lo = Infinity;
  let hi = -Infinity;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = spec.x + Math.cos(spec.heading) * sx * (W / 2 + 4) + Math.sin(spec.heading) * sz * (D / 2);
    const z = spec.z - Math.sin(spec.heading) * sx * (W / 2 + 4) + Math.cos(spec.heading) * sz * (D / 2);
    const y = heightAt(x, z);
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  const y0 = hi;
  const m = trs(spec.x, y0, spec.z, spec.heading);
  registerBuilding({ name: "lavender distillery", x: spec.x, z: spec.z, w: W, d: D, yaw: spec.heading, floor: y0 });
  const plinth = y0 - lo + 0.3;
  const parts: Geo[] = [];
  // Stone body, quoins, plinth.
  // Its top 6 cm proud of the floor (on flat ground the floor level is the terrain: flush, they'd z-fight).
  parts.push(pbox(W + 0.4, plinth + 0.06, D + 0.4, "#a89a86", 0, -plinth, 0));
  parts.push(pbox(W, H, D, "#e3d3b4", 0, 0, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let k = 0; k < 6; k++) parts.push(pbox(0.5, 0.4, 0.5, k % 2 ? "#cdbb98" : "#d8c8a6", sx * (W / 2 - 0.2), k * 0.85, sz * (D / 2 - 0.2)));
  // Roof (ridge along the long axis: local X) — terracotta.
  parts.push(gableRoof(D + 0.9, W + 0.9, 2.4, "#c8643f").rotateY(Math.PI / 2).translate(0, H, 0));
  // Front (+Z): blue shutters, arched door, windows.
  parts.push(pbox(2.2, 3.0, 0.15, "#6a8fb0", 0, 0, D / 2));
  parts.push(pbox(2.6, 0.3, 0.2, "#cdbb98", 0, 3.0, D / 2));
  for (const sx of [-4, -2.2, 2.2, 4]) {
    if (Math.abs(sx) < 3) continue;
    parts.push(pbox(1.0, 1.3, 0.1, "#3c4a5a", sx, 1.4, D / 2));
    for (const s of [-1, 1]) parts.push(pbox(0.5, 1.3, 0.08, "#6a8fb0", sx + s * 0.78, 1.4, D / 2 + 0.03));
  }
  // Sign over the door.
  parts.push(pbox(5.4, 0.7, 0.1, "#6b3f8f", 0, 3.6, D / 2 + 0.04));
  parts.push(at(textGeometry((spec.name ?? "Distillerie").toUpperCase(), 0.42, "#f6f4ee", 0.5), 0, 3.73, D / 2 + 0.12));
  // Chimney (copper still's flue) at the shed end.
  parts.push(pbox(0.9, 3.4, 0.9, "#c9b896", W / 2 - 1.5, H + 0.6, -1.5));
  parts.push(pbox(1.1, 0.25, 1.1, "#8a7a66", W / 2 - 1.5, H + 4.0, -1.5));
  // Open shed on the +X end with the alembic.
  const sx0 = W / 2;
  for (const [x, z] of [
    [sx0 + 4.2, -D / 2 + 0.3],
    [sx0 + 4.2, D / 2 - 0.3],
    [sx0 + 4.2, 0],
  ]) parts.push(pbox(0.25, 3.4, 0.25, "#7a5432", x, 0, z));
  const lean = new THREE.BoxGeometry(4.9, 0.18, D + 0.6);
  lean.rotateZ(-0.2);
  parts.push(paint(at(lean, sx0 + 2.3, 3.75, 0), "#b9583a"));
  parts.push(pbox(4.6, 0.12, D, "#b9aa90", sx0 + 2.2, -0.08, 0));
  // Copper alembic: fire box, pot, dome, swan neck, condenser barrel.
  parts.push(pbox(1.8, 0.9, 1.8, "#7a6a5a", sx0 + 1.9, 0, -1.2));
  parts.push(pcyl(0.85, 0.75, 1.3, "#c87533", sx0 + 1.9, 0.9, -1.2, 12));
  const dome = new THREE.SphereGeometry(0.85, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  parts.push(paint(at(dome, sx0 + 1.9, 2.2, -1.2), "#d98b45"));
  const neck = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(sx0 + 1.9, 2.95, -1.2), new THREE.Vector3(sx0 + 2.6, 3.3, 0.2), new THREE.Vector3(sx0 + 3.0, 2.2, 1.6)), 8, 0.09, 6);
  parts.push(paint(neck, "#c87533"));
  parts.push(pcyl(0.6, 0.6, 1.9, "#8a6440", sx0 + 3.0, 0, 1.8, 10));
  for (const y of [0.3, 1.5]) parts.push(pcyl(0.62, 0.62, 0.08, "#4a4a50", sx0 + 3.0, y, 1.8, 10));
  // Lavender bundles: a laden cart + stacked sheaves by the shed.
  const cart = trs(sx0 + 2.5, 0, D / 2 + 3.2, 0.25);
  const cartParts: Geo[] = [pbox(3.2, 0.12, 1.7, "#9a6a40", 0, 0.75, 0), pbox(3.2, 0.5, 0.08, "#9a6a40", 0, 0.87, 0.82), pbox(3.2, 0.5, 0.08, "#9a6a40", 0, 0.87, -0.82), pbox(1.6, 0.06, 0.06, "#7a5432", 2.3, 0.75, 0)];
  for (const s of [-1, 1]) {
    const wheel = new THREE.CylinderGeometry(0.55, 0.55, 0.1, 12);
    wheel.rotateX(Math.PI / 2);
    cartParts.push(paint(at(wheel, -0.3, 0.55, s * 0.92), "#6b4a30"));
  }
  for (let k = 0; k < 14; k++) cartParts.push(pbox(0.5, 0.42, 0.5, k % 3 ? "#9b7be0" : "#7d62c4", -1.25 + (k % 5) * 0.6, 0.85 + Math.floor(k / 5) * 0.3, ((k * 7) % 3) * 0.5 - 0.5));
  parts.push(mergeParts(cartParts).applyMatrix4(cart));
  sink.vc(mergeParts(parts), m);
  // Night: warm windows + the still's fire.
  const nq = (lx: number, ly: number, lz: number, yawL: number, w: number, h: number, c: string, on: number) => {
    const p = new THREE.Vector3(lx, ly, lz).applyMatrix4(m);
    sink.night(nightQuad(p.x, p.y, p.z, spec.heading + yawL, w, h, c, on));
  };
  nq(-4, 2.05, D / 2 + 0.07, 0, 0.9, 1.2, "#ffb860", 0.2);
  nq(4, 2.05, D / 2 + 0.07, 0, 0.9, 1.2, "#ffb860", 0.35);
  nq(sx0 + 1.9, 0.45, -1.2 + 0.92, 0, 0.9, 0.5, "#ff7a2a", 0.05);
  return { x: spec.x + Math.cos(spec.heading) * 2, z: spec.z - Math.sin(spec.heading) * 2, hw: W / 2 + 4.5, hd: D / 2 + 4, yaw: spec.heading };
}

// -------------------------------------------------------------------- build

/** Planted rows stay tree-free: discs over the plot (+ a canopy's reach round it). */
function keepTreesOut(f: FieldSpec) {
  const [W, D] = f.size;
  const R = 7;
  const step = 9;
  const c = Math.cos(f.heading);
  const s = Math.sin(f.heading);
  const discs: { x: number; z: number; r: number }[] = [];
  const nu = Math.max(1, Math.ceil(W / step));
  const nv = Math.max(1, Math.ceil(D / step));
  for (let i = 0; i <= nu; i += 1)
    for (let j = 0; j <= nv; j += 1) {
      const u = -W / 2 + (W * i) / nu;
      const v = -D / 2 + (D * j) / nv;
      discs.push({ x: f.centre.x + c * u + s * v, z: f.centre.z - s * u + c * v, r: R });
    }
  addFloraKeepOut(discs);
}

export function buildFieldDressing(ctx: SiteContext, spec: FieldDressingSpec): FieldDressingBuild {
  const { heightAt } = ctx;
  const rng = createRng(ctx.seed);
  const root = new THREE.Group();
  root.name = "plateau-fields";
  const sink = new Sink();
  const lists: RowLists = { lavender: [], sunflower: [] };
  const footprints: FieldDressingBuild["footprints"] = [];
  const hay = FARM_PROPS.find((d) => d.id === "hay-bales");

  for (const f of spec.fields) {
    const pitch = f.rowSpacing ?? (f.kind === "lavender" ? 1.8 : f.kind === "sunflower" ? 1.2 : 6);
    if (f.kind !== "hay") keepTreesOut(f);
    if (spec.ground !== false) fieldGround(sink, f, pitch, heightAt);
    if (f.kind === "hay") {
      if (!hay) continue;
      const [W, D] = f.size;
      const n = Math.max(1, Math.round(((W * D) / 10000) * (f.baleDensity ?? 7)));
      const lx = Math.sin(f.heading);
      const lz = Math.cos(f.heading);
      const ax = Math.cos(f.heading);
      const az = -Math.sin(f.heading);
      for (let i = 0; i < n; i++) {
        // Bales sit on the mown stripes (jittered grid, not uniform random).
        const a = -W / 2 + 4 + Math.floor(rng() * Math.max(1, (W - 8) / pitch)) * pitch + pitch / 2;
        const l = (rng() - 0.5) * (D - 8);
        const x = f.centre.x + ax * a + lx * l;
        const z = f.centre.z + az * a + lz * l;
        if (ctx.roadDistance && ctx.roadDistance(x, z) < 4) continue;
        bakeProp(sink, hay, rng, trs(x, heightAt(x, z) - 0.09, z, rng() * Math.PI * 2));
      }
    } else plantRows(lists, f as FieldSpec & { kind: "lavender" | "sunflower" }, pitch, heightAt, rng);
  }
  for (const h of spec.hives ?? []) buildApiary(sink, h, heightAt, rng);
  if (spec.distillery) footprints.push(buildDistillery(sink, spec.distillery, heightAt));

  sink.build(root);
  rowMeshes(root, "lavender", lists.lavender, rng);
  rowMeshes(root, "sunflower", lists.sunflower, rng);

  const update = (time: number, camera: THREE.Vector3) => {
    tickPlateau(time);
    // The flora LOD cut reads the camera from this shared uniform (the game's flora system writes the same value).
    floraCamUniform.value.set(camera.x, camera.z);
  };
  return { ...finishBuild(root, update), footprints };
}
