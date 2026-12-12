import * as THREE from "three";
import { paintGradient } from "../../props/countryside-geo";
import { bakedMaterial, pbox, pcyl } from "../../props/kit";
import { textGeometry } from "../../props/countryside-geo";
import type { KitBuild, SiteContext } from "../types";
import { addKitTrees } from "../../flora";
import { Builder, hashN, kitOf, placed, type Frame } from "./common";

/**
 * Via Recta dressing: Lombardy poplars in two ranks along the dead-straight
 * Roman road (one instanced mesh per stretch), stone milestones every Roman
 * mile and a low kerb of setts at the verges. Built per ~1.2 km stretch so
 * each part culls on its own.
 */

export type RectaSpec = {
  /** Road frames over this stretch (y = road surface). */
  road: Frame[];
  /** Road half width (m). */
  half: number;
  /** Arc-length range near the tees where trees stay clear. */
  clear: [number, number];
  /** Milestones on this stretch: arc length → numeral. */
  miles: { s: number; n: number }[];
};

let poplarGeo: THREE.BufferGeometry | null = null;
/** Lombardy poplar: a tall, narrow faceted column (≈ 2.6 m wide, 15 m tall). */
function poplar(): THREE.BufferGeometry {
  if (poplarGeo) return poplarGeo;
  const prof = [
    [0.0, 1.4],
    [0.9, 2.2],
    [1.25, 4.0],
    [1.32, 6.5],
    [1.18, 9.0],
    [0.9, 11.4],
    [0.55, 13.4],
    [0.0, 15.2],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const crown = new THREE.LatheGeometry(prof, 7);
  crown.deleteAttribute("uv");
  const p = crown.attributes.position;
  for (let i = 0; i < p.count; i += 1) {
    const y = p.getY(i);
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const k = 1 + 0.12 * Math.sin(a * 3 + y * 0.9);
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
  }
  const c = paintGradient(crown.toNonIndexed(), "#2f6b2c", "#8cc153", 1.4, 15);
  const trunk = pcyl(0.14, 0.24, 2.4, "#5a4632", 0, -0.3, 0, 5);
  const parts = [c, trunk].map((g) => (g.index ? g.toNonIndexed() : g));
  const pos: number[] = [];
  const col: number[] = [];
  for (const g of parts) {
    const P = g.attributes.position;
    const C = g.attributes.color;
    for (let i = 0; i < P.count; i += 1) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      col.push(C.getX(i), C.getY(i), C.getZ(i));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.userData.shared = true;
  poplarGeo = g;
  return g;
}

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII"];

export function buildRecta(ctx: SiteContext, spec: RectaSpec): KitBuild {
  const root = new THREE.Group();
  root.name = "feature-via-recta";
  const b = new Builder();
  const trees: THREE.Matrix4[] = [];
  const spacing = 13;
  let next = spec.road[0].s;
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const f of spec.road) {
    if (f.s < next) continue;
    next = f.s + spacing;
    if (f.s < spec.clear[0] || f.s > spec.clear[1]) continue;
    if (spec.miles.some((m) => Math.abs(m.s - f.s) < 6)) continue;
    for (const side of [-1, 1]) {
      const j = hashN(f.s * 0.13, side);
      if (j > 0.9) continue; // the odd gap
      const off = spec.half + 4.2 + j * 0.4;
      const x = f.x + f.rx * off * side;
      const z = f.z + f.rz * off * side;
      if (ctx.roadDistance && ctx.roadDistance(x, z) < 2.5) continue;
      const y = ctx.heightAt(x, z) - 0.2;
      const s = 0.88 + 0.16 * hashN(f.s, side * 3.1);
      q.setFromAxisAngle(up, f.s * 1.7 + side);
      trees.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s * (1 + 0.08 * hashN(side, f.s)), s)));
    }
  }
  if (trees.length) {
    addKitTrees("via-recta", trees.map((m) => ({ x: m.elements[12], z: m.elements[14], r: 1.3 * Math.hypot(m.elements[0], m.elements[1], m.elements[2]) })));
    const inst = new THREE.InstancedMesh(poplar(), bakedMaterial(), trees.length);
    trees.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.computeBoundingSphere();
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.name = "via-recta-poplars";
    root.add(inst);
  }

  // Milestones: a squat column with a numeral facing the road.
  for (const m of spec.miles) {
    const f = spec.road.reduce((a, c) => (Math.abs(c.s - m.s) < Math.abs(a.s - m.s) ? c : a));
    const side = m.n % 2 ? 1 : -1;
    const off = spec.half + 1.6;
    const x = f.x + f.rx * off * side;
    const z = f.z + f.rz * off * side;
    const y = ctx.heightAt(x, z) - 0.1;
    b.stone(pcyl(0.36, 0.42, 1.25, "#ddd3bd", x, y, z, 8), 1);
    b.vc(pcyl(0.46, 0.46, 0.18, "#cbbfa5", x, y + 1.25, z, 8));
    b.vc(pbox(1.1, 0.25, 1.1, "#bdb196", x, y - 0.05, z));
    const yaw = Math.atan2(-f.rx * side, -f.rz * side);
    const t = textGeometry(ROMAN[Math.min(ROMAN.length - 1, m.n)] || "M", 0.32, "#6b5a44");
    t.translate(0, 0.7, 0.4);
    b.vc(placed(t, x, y, z, yaw));
    const t2 = textGeometry("M P", 0.18, "#6b5a44");
    t2.translate(0, 0.35, 0.42);
    b.vc(placed(t2, x, y, z, yaw));
  }

  b.build(root);
  return kitOf(root);
}
