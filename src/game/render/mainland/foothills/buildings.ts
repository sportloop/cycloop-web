import * as THREE from "three";
import { paint, type Geo } from "../../props/countryside-geo";
import { pbox, pcyl } from "../../props/kit";
import { masonry } from "./common";

/**
 * Small building vocabulary for the foothills kits. Everything is built in a
 * local frame (+z = front) as painted geometry; callers merge parts into one
 * masonry mesh (solid) and one glow mesh (windows).
 */

export type Parts = { solid: Geo[]; glow: Geo[] };
export const parts = (): Parts => ({ solid: [], glow: [] });

/** Box with bottom at y (painted, optional masonry). */
export function block(p: Parts, w: number, h: number, d: number, x: number, y: number, z: number, hex: string, mortar = 0, ry = 0) {
  const g = pbox(w, h, d, hex, 0, 0, 0);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  p.solid.push(mortar ? masonry(g, mortar) : g);
}

/** Gable roof (ridge along X) over a w × d footprint, eaves at y. */
export function gableRoof(p: Parts, w: number, d: number, rise: number, x: number, y: number, z: number, hex: string, overhang = 0.5, ry = 0) {
  const W = w + overhang * 2;
  const D = d + overhang * 2;
  const s = new THREE.Shape();
  s.moveTo(-D / 2, 0);
  s.lineTo(D / 2, 0);
  s.lineTo(0, rise);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: W, bevelEnabled: false });
  g.translate(0, 0, -W / 2);
  g.rotateY(Math.PI / 2);
  // Slab thickness: lift a darker underside.
  const roof = paint(g, hex);
  roof.translate(0, 0.02, 0);
  if (ry) roof.rotateY(ry);
  roof.translate(x, y, z);
  p.solid.push(roof);
  // Gable-end fill (wall colour comes from caller's body); eave fascia.
  const fascia = pbox(W, 0.18, D, "#6b4a30", 0, -0.18, 0);
  if (ry) fascia.rotateY(ry);
  fascia.translate(x, y, z);
  p.solid.push(fascia);
}

/** Hipped roof over w × d footprint (pyramid-ish with a ridge along X). */
export function hipRoof(p: Parts, w: number, d: number, rise: number, x: number, y: number, z: number, hex: string, overhang = 0.5, ry = 0) {
  const W = w / 2 + overhang;
  const D = d / 2 + overhang;
  const r = Math.max(0, W - D);
  const v = [
    [-W, 0, -D], [W, 0, -D], [W, 0, D], [-W, 0, D],
    [-r, rise, 0], [r, rise, 0],
  ];
  const idx = [
    0, 4, 1, 1, 4, 5, // back
    3, 2, 4, 2, 5, 4, // front
    0, 3, 4, // left
    1, 5, 2, // right
    0, 1, 2, 0, 2, 3, // underside
  ];
  const pos: number[] = [];
  for (const i of idx) pos.push(...v[i]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const roof = paint(g, hex);
  if (ry) roof.rotateY(ry);
  roof.translate(x, y, z);
  p.solid.push(roof);
  const fascia = pbox(W * 2, 0.16, D * 2, "#7a5236", 0, -0.16, 0);
  if (ry) fascia.rotateY(ry);
  fascia.translate(x, y, z);
  p.solid.push(fascia);
}

/** Pyramid roof (square). */
export function pyramidRoof(p: Parts, w: number, rise: number, x: number, y: number, z: number, hex: string) {
  const g = new THREE.ConeGeometry(w / Math.SQRT2, rise, 4, 1);
  g.rotateY(Math.PI / 4);
  p.solid.push(paint(g.translate(x, y + rise / 2, z), hex));
}

/**
 * A row of windows on one face of an axis-aligned box. `face` = which side
 * (+z, -z, +x, -x); windows glow at night, shutters are solid.
 */
export function windows(
  p: Parts,
  face: "+z" | "-z" | "+x" | "-x",
  cx: number,
  cz: number,
  halfW: number,
  halfD: number,
  y: number,
  n: number,
  span: number,
  opts: { w?: number; h?: number; shutter?: string; arch?: boolean; glowHex?: string } = {}
) {
  const w = opts.w ?? 0.8;
  const h = opts.h ?? 1.2;
  const glowHex = opts.glowHex ?? "#ffd98a";
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : (i / (n - 1) - 0.5) * span;
    let x = cx;
    let z = cz;
    let ry = 0;
    if (face === "+z") (x = cx + t), (z = cz + halfD), (ry = 0);
    if (face === "-z") (x = cx + t), (z = cz - halfD), (ry = Math.PI);
    if (face === "+x") (x = cx + halfW), (z = cz + t), (ry = Math.PI / 2);
    if (face === "-x") (x = cx - halfW), (z = cz + t), (ry = -Math.PI / 2);
    const add = (g: Geo, glow = false) => {
      g.rotateY(ry);
      g.translate(x, y, z);
      (glow ? p.glow : p.solid).push(g);
    };
    add(pbox(w, h, 0.08, glowHex, 0, 0, 0.0), true);
    add(pbox(w + 0.22, 0.12, 0.2, "#efe6d2", 0, -0.08, 0.06)); // sill
    add(pbox(w + 0.14, 0.1, 0.12, "#efe6d2", 0, h, 0.04)); // lintel
    add(pbox(0.06, h, 0.1, "#4a3a30", 0, 0, 0.05)); // mullion
    if (opts.shutter) {
      add(pbox(w * 0.55, h + 0.05, 0.07, opts.shutter, -(w * 0.5 + w * 0.3), -0.02, 0.06));
      add(pbox(w * 0.55, h + 0.05, 0.07, opts.shutter, w * 0.5 + w * 0.3, -0.02, 0.06));
    }
  }
}

/** Door (solid) with a small lit fanlight. Placed on +z face of local frame, then yawed. */
export function door(p: Parts, x: number, y: number, z: number, ry: number, w = 1.3, h = 2.3, hex = "#7a4b2a", arch = true) {
  const add = (g: Geo, glow = false) => {
    g.rotateY(ry);
    g.translate(x, y, z);
    (glow ? p.glow : p.solid).push(g);
  };
  add(pbox(w + 0.36, h + 0.2, 0.12, "#e7dcc4", 0, 0, 0.0));
  add(pbox(w, h, 0.16, hex, 0, 0, 0.02));
  if (arch) {
    const a = new THREE.CylinderGeometry(w / 2 + 0.18, w / 2 + 0.18, 0.14, 12, 1, false, -Math.PI / 2, Math.PI);
    a.rotateX(Math.PI / 2);
    add(paint(a.translate(0, h + 0.1, 0.0), "#e7dcc4"));
    const f = new THREE.CylinderGeometry(w / 2, w / 2, 0.1, 12, 1, false, -Math.PI / 2, Math.PI);
    f.rotateX(Math.PI / 2);
    add(paint(f.translate(0, h + 0.1, 0.08), "#ffd98a"), true);
  }
}

/** Wine barrel lying along Z (centre at x, y, z). */
export function barrel(p: Parts, x: number, y: number, z: number, r = 0.42, l = 0.95, ry = 0) {
  const body = new THREE.CylinderGeometry(r, r, l, 10);
  body.rotateX(Math.PI / 2);
  const bulge = body.attributes.position;
  for (let i = 0; i < bulge.count; i++) {
    const zz = bulge.getZ(i) / (l / 2);
    const k = 1 + 0.12 * (1 - zz * zz);
    bulge.setX(i, bulge.getX(i) * k);
    bulge.setY(i, bulge.getY(i) * k);
  }
  body.computeVertexNormals();
  const parts: Geo[] = [paint(body, "#9a6236")];
  for (const s of [-0.32, 0.32]) {
    const hoop = new THREE.CylinderGeometry(r * 1.1, r * 1.1, 0.06, 10, 1, true);
    hoop.rotateX(Math.PI / 2);
    parts.push(paint(hoop.translate(0, 0, s * l), "#3a3236"));
  }
  const end = new THREE.CircleGeometry(r * 0.98, 10);
  parts.push(paint(end.translate(0, 0, l / 2 + 0.001), "#c08a55"));
  for (const g of parts) {
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    p.solid.push(g);
  }
}

/** Pyramid stack of barrels (rows along X). */
export function barrelStack(p: Parts, x: number, y: number, z: number, base: number, ry = 0) {
  const r = 0.42;
  const tmp = { solid: [] as Geo[], glow: [] as Geo[] };
  for (let row = 0; row < base; row++) {
    const n = base - row;
    for (let i = 0; i < n; i++) barrel(tmp, (i - (n - 1) / 2) * r * 2.05, r + row * r * 1.75, 0, r);
  }
  // Wooden chocks under the bottom row.
  tmp.solid.push(pbox(base * r * 2.1, 0.12, 0.9, "#6b4a30", 0, 0, 0));
  for (const g of tmp.solid) {
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    p.solid.push(g);
  }
}

/** Café table with parasol (striped canopy). */
export function parasolTable(p: Parts, x: number, y: number, z: number, hexA: string, hexB = "#fbf6ec") {
  p.solid.push(pcyl(0.45, 0.45, 0.05, "#efe6d2", x, y + 0.72, z, 10));
  p.solid.push(pcyl(0.05, 0.05, 0.72, "#3a3236", x, y, z, 5));
  p.solid.push(pcyl(0.035, 0.035, 2.3, "#efe6d2", x, y, z, 5));
  const canopy = new THREE.ConeGeometry(1.35, 0.55, 8, 1, true);
  const pos = canopy.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const a = new THREE.Color(hexA);
  const b = new THREE.Color(hexB);
  const g0 = canopy.toNonIndexed();
  const p0 = g0.attributes.position;
  const c0 = new Float32Array(p0.count * 3);
  for (let f = 0; f < p0.count / 3; f++) {
    const cx = (p0.getX(f * 3) + p0.getX(f * 3 + 1) + p0.getX(f * 3 + 2)) / 3;
    const cz = (p0.getZ(f * 3) + p0.getZ(f * 3 + 1) + p0.getZ(f * 3 + 2)) / 3;
    const k = Math.floor(((Math.atan2(cz, cx) + Math.PI) / (Math.PI * 2)) * 8) % 2 ? a : b;
    for (let v = 0; v < 3; v++) c0.set([k.r, k.g, k.b], (f * 3 + v) * 3);
  }
  void col;
  g0.setAttribute("color", new THREE.BufferAttribute(c0, 3));
  g0.deleteAttribute("uv");
  g0.computeVertexNormals();
  p.solid.push(g0.translate(x, y + 2.15, z));
  for (const s of [-1, 1]) {
    p.solid.push(pbox(0.42, 0.05, 0.42, "#c08a55", x + s * 0.85, y + 0.45, z));
    p.solid.push(pbox(0.06, 0.45, 0.06, "#3a3236", x + s * 0.85, y, z));
  }
}

/** Shrink-wrap a set of parts with a transform (yaw + translate). */
export function transformAll(list: Geo[], yaw: number, x: number, y: number, z: number) {
  const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
  for (const g of list) g.applyMatrix4(m);
  return list;
}
