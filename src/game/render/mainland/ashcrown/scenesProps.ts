import * as THREE from "three";
import { at, mergeParts, noise3, paint, paintFaces, textGeometry, textWidth, type Geo } from "../../props/countryside-geo";
import { pball, pbar, pbox, pcyl, prod, rbox, v3 } from "../../props/kit";
import { rockGeo } from "../../props/landmarks-kit";
import { masonry, nightness } from "../foothills/common";
import { logGeo, logPile } from "../hollowpine/common";
import { ASH } from "./props";

/**
 * Props for Mount Ashcrown's act set pieces (scenes.ts): painted geometry in
 * a local frame (ground at y = 0, +Z = front). Buildings come as `Parts`
 * (`stone`: masonry-shaded walls, `solid` / `detail`: plain vertex colour,
 * `glow`: windows and flames) so the kit can bake them into a few meshes.
 */

export type Parts = { stone: Geo[]; solid: Geo[]; detail: Geo[]; glow: Geo[] };
export const parts = (): Parts => ({ stone: [], solid: [], detail: [], glow: [] });

export const SC = {
  limestone: ["#d8c8a8", "#cdb995", "#e0d3b6", "#c9b48e"],
  terracotta: ["#c4643a", "#b85a34", "#cf7246", "#b3532f"],
  shutters: ["#5f8a5a", "#4f7895", "#7a5a3a", "#6f8f86"],
  plaster: ["#efe3c8", "#f2dcb8", "#e9d2a8"],
  olive: ["#8fa682", "#9db38e", "#7f9873", "#a9bb98", "#86a07a"],
  oliveBark: ["#6d5f50", "#7a6a58", "#5f5244"],
  dryStone: "#b9ab92",
  timber: "#9a6a43",
  timberDark: "#6f4a2e",
  timberLight: "#b98a5c",
  shingle: "#6b4a33",
  slate: "#5b6270",
  basalt: ["#2a282b", "#35323a", "#403c44", "#2f2c30"],
  sulphur: ["#e8d04a", "#f1e48a", "#d9bd36", "#f4eec0"],
  glow: "#ffd98a",
  water: "#5fa7c9",
  steel: "#5f6c76",
  signBrown: "#5a3d26",
  signText: "#f2e6c8",
};

const pickC = (rng: () => number, a: readonly string[]) => a[Math.floor(rng() * a.length) % a.length];

/** Apply yaw + translation to every geometry of a Parts (in place). */
export function moveParts(p: Parts, yaw: number, x: number, y: number, z: number): Parts {
  const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
  for (const list of [p.stone, p.solid, p.detail, p.glow]) for (const g of list) g.applyMatrix4(m);
  return p;
}

/** Masonry box (bottom at y). */
function stoneBox(p: Parts, w: number, h: number, d: number, hex: string, x: number, y: number, z: number, mortar = 1) {
  p.stone.push(masonry(pbox(w, h, d, hex, x, y, z), mortar));
}

// ---------------------------------------------------------------------------
// Orchard road: olives, the stone village, the shrine
// ---------------------------------------------------------------------------

/** Open tapered limb between two points (no caps: cheap). */
function limbGeo(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, seg: number, hex: string): Geo {
  const dir = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(rb, ra, dir.length(), seg, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const m = a.clone().add(b).multiplyScalar(0.5);
  return paint(at(g, m.x, m.y, m.z), hex);
}

/** A gnarled olive tree (~3.5 m, crown ~4 m), silver-green. ~110 triangles. */
export function oliveTree(rng: () => number): Geo {
  const parts: Geo[] = [];
  const bark = pickC(rng, SC.oliveBark);
  // Squat twisted trunk splitting into 2–3 limbs.
  const lean = (rng() - 0.5) * 0.5;
  const top = v3(lean, 1.0 + rng() * 0.3, (rng() - 0.5) * 0.4);
  parts.push(limbGeo(v3(-lean * 0.3, -0.3, 0), top, 0.3, 0.2, 5, bark));
  const limbs = 2 + Math.floor(rng() * 2);
  const tips: THREE.Vector3[] = [];
  for (let k = 0; k < limbs; k += 1) {
    const a = (k / limbs) * Math.PI * 2 + rng();
    const tip = v3(top.x + Math.cos(a) * (0.7 + rng() * 0.5), top.y + 0.9 + rng() * 0.6, top.z + Math.sin(a) * (0.7 + rng() * 0.5));
    parts.push(limbGeo(top, tip, 0.15, 0.08, 4, bark));
    tips.push(tip);
  }
  // Crown: flattened silver-green clumps round the limb tips.
  const n = 4;
  for (let k = 0; k < n; k += 1) {
    const t = tips[k % tips.length];
    const r = 0.85 + rng() * 0.45;
    const g = new THREE.IcosahedronGeometry(r, 0);
    g.scale(1.25, 0.72, 1.25);
    g.rotateY(rng() * 3);
    parts.push(at(paint(g, pickC(rng, SC.olive)), t.x + (rng() - 0.5) * 1.2, t.y + 0.15 + rng() * 0.4, t.z + (rng() - 0.5) * 1.2));
  }
  return mergeParts(parts);
}

/**
 * A Mediterranean stone house, w (across, +Z front) × d, one or two
 * storeys, low terracotta roof, shuttered windows and an arched door.
 * `plinth`: stone base below y = 0 (down to the lowest ground).
 */
export function stoneHouse(rng: () => number, w: number, d: number, storeys: number, plinth: number): Parts {
  const p = parts();
  const wall = pickC(rng, SC.limestone);
  const roof = pickC(rng, SC.terracotta);
  const shutter = pickC(rng, SC.shutters);
  const h = storeys * 3 + 0.4;
  if (plinth > 0.05) stoneBox(p, w + 0.3, plinth + 0.3, d + 0.3, "#a99a80", 0, -plinth - 0.3, 0);
  stoneBox(p, w, h, d, wall, 0, 0, 0);
  // Quoins + string course (a lighter band).
  stoneBox(p, w + 0.08, 0.18, d + 0.08, "#e9dfc9", 0, h - 0.2, 0, 0.3);
  // Roof: hipped or gabled, low pitch, with a chimney.
  const rise = Math.min(w, d) * 0.28;
  if (rng() < 0.5) hip(p, w, d, rise, h, roof);
  else gable(p, w, d, rise, h, roof, wall);
  // Chimney (either end) and its cap on top of it.
  const cx = w * 0.25 * (rng() < 0.5 ? -1 : 1);
  stoneBox(p, 0.6, rise + 1.0, 0.6, wall, cx, h, -d * 0.2, 0.6);
  p.solid.push(pbox(0.75, 0.12, 0.75, "#8b8173", cx, h + rise + 0.95, -d * 0.2));
  // Door (arched) + windows on the front, windows on the sides.
  const dx = (rng() - 0.5) * (w - 2.4);
  archedDoor(p, dx, 0, d / 2, 1.2, 2.2);
  for (let s = 0; s < storeys; s += 1) {
    const y = s * 3 + 1.0;
    const nw = Math.max(1, Math.floor((w - 1) / 2.4));
    for (let i = 0; i < nw; i += 1) {
      const x = -w / 2 + (w / nw) * (i + 0.5);
      if (s === 0 && Math.abs(x - dx) < 1.3) continue;
      shutteredWindow(p, x, y, d / 2, 0, shutter);
    }
    for (const sx of [-1, 1]) if (d > 4.5) shutteredWindow(p, sx * (w / 2), y, 0, sx * (Math.PI / 2), shutter);
  }
  // A pot of geraniums by the door.
  p.detail.push(pcyl(0.22, 0.17, 0.35, "#b5583a", dx + 0.95, 0, d / 2 + 0.3, 7), pball(0.26, "#d9363f", dx + 0.95, 0.45, d / 2 + 0.3, 0.8, 6));
  return p;
}

function hip(p: Parts, w: number, d: number, rise: number, y: number, hex: string) {
  const W = w / 2 + 0.35;
  const D = d / 2 + 0.35;
  const r = Math.max(0, W - D);
  const v = [
    [-W, 0, -D],
    [W, 0, -D],
    [W, 0, D],
    [-W, 0, D],
    [-r, rise, 0],
    [r, rise, 0],
  ];
  const idx = [0, 4, 1, 1, 4, 5, 3, 2, 4, 2, 5, 4, 0, 3, 4, 1, 5, 2, 0, 1, 2, 0, 2, 3];
  const pos: number[] = [];
  for (const i of idx) pos.push(v[i][0], v[i][1], v[i][2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  p.solid.push(at(paint(g, hex), 0, y, 0));
  p.solid.push(pbox(W * 2, 0.14, D * 2, "#9a5232", 0, y - 0.14, 0));
}

function gable(p: Parts, w: number, d: number, rise: number, y: number, hex: string, wall: string) {
  const W = w + 0.7;
  const D = d + 0.7;
  const s = new THREE.Shape();
  s.moveTo(-D / 2, 0);
  s.lineTo(D / 2, 0);
  s.lineTo(0, rise);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: W, bevelEnabled: false });
  g.translate(0, 0, -W / 2);
  g.rotateY(Math.PI / 2);
  p.solid.push(at(paint(g, hex), 0, y, 0));
  // Gable-end walls.
  const e = new THREE.Shape();
  e.moveTo(-d / 2, 0);
  e.lineTo(d / 2, 0);
  e.lineTo(0, rise - 0.08);
  e.closePath();
  const eg = new THREE.ExtrudeGeometry(e, { depth: w - 0.02, bevelEnabled: false });
  eg.translate(0, 0, -(w - 0.02) / 2);
  eg.rotateY(Math.PI / 2);
  p.stone.push(masonry(at(paint(eg, wall), 0, y - 0.01, 0), 1));
  // Eaves slab: its top 2 cm up into the roof (not flush with the wall tops under it).
  p.solid.push(pbox(W, 0.16, D, "#9a5232", 0, y - 0.14, 0));
}

/** Arched door in a wall face at z (facing +Z). */
function archedDoor(p: Parts, x: number, y: number, z: number, w: number, h: number, hex = "#6b4426") {
  p.solid.push(pbox(w + 0.3, h + 0.15, 0.1, "#e7dcc4", x, y, z + 0.01));
  p.solid.push(pbox(w, h, 0.14, hex, x, y, z + 0.03));
  const a = new THREE.CylinderGeometry(w / 2 + 0.15, w / 2 + 0.15, 0.1, 10, 1, false, -Math.PI / 2, Math.PI);
  a.rotateX(Math.PI / 2);
  p.solid.push(paint(at(a, x, y + h, z + 0.01), "#e7dcc4"));
  const f = new THREE.CylinderGeometry(w / 2, w / 2, 0.12, 10, 1, false, -Math.PI / 2, Math.PI);
  f.rotateX(Math.PI / 2);
  p.glow.push(paint(at(f, x, y + h, z + 0.04), SC.glow));
}

/** A window with shutters on a wall face (local frame turned by `ry`, at (x, y, z)). */
function shutteredWindow(p: Parts, x: number, y: number, z: number, ry: number, shutter: string) {
  const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
  const add = (g: Geo, list: Geo[]) => list.push(g.applyMatrix4(m));
  add(pbox(0.7, 1.05, 0.06, SC.glow, 0, 0, 0.02), p.glow);
  add(pbox(0.9, 0.1, 0.18, "#efe6d2", 0, -0.08, 0.06), p.solid);
  add(pbox(0.4, 1.1, 0.06, shutter, -0.62, -0.02, 0.07), p.solid);
  add(pbox(0.4, 1.1, 0.06, shutter, 0.62, -0.02, 0.07), p.solid);
}

/** Village church: a small nave + square bell tower with an open belfry. Front (door) +Z. Footprint ~7 × 13. */
export const CHURCH = { w: 7.4, d: 13 };
export function villageChurch(rng: () => number, plinth: number): Parts {
  const p = parts();
  const wall = "#d9cba9";
  const roof = SC.terracotta[0];
  if (plinth > 0.05) stoneBox(p, CHURCH.w + 0.4, plinth + 0.3, CHURCH.d + 0.4, "#a99a80", 0, -plinth - 0.3, 0);
  // Nave 6 × 9.
  const nz = 1.6;
  stoneBox(p, 6, 5.6, 9, wall, -0.6, 0, nz);
  gable(p, 9, 6, 2.4, 5.6, roof, wall);
  for (const g of p.solid.splice(-2)) {
    // The gable's ridge runs along X by default: turn it along the nave (Z).
    g.rotateY(Math.PI / 2);
    g.translate(-0.6, 0, nz);
    p.solid.push(g);
  }
  {
    const eg = p.stone.pop()!;
    eg.rotateY(Math.PI / 2);
    eg.translate(-0.6, 0, nz);
    p.stone.push(eg);
  }
  archedDoor(p, -0.6, 0, nz + 4.5, 1.5, 2.8, "#5a3a22");
  // Rose window over the door.
  const rose = new THREE.CircleGeometry(0.6, 12);
  p.glow.push(paint(at(rose, -0.6, 4.3, nz + 4.53), SC.glow));
  p.solid.push(paint(at(new THREE.RingGeometry(0.6, 0.78, 12), -0.6, 4.3, nz + 4.52), "#efe6d2"));
  for (const z of [-1.4, 1.6, 4.0]) for (const sx of [-1, 1]) {
    p.glow.push(pbox(0.06, 1.5, 0.55, SC.glow, -0.6 + sx * 3.02, 2.2, nz + z - 1.6));
  }
  // Tower 3.2 × 3.2 at the back right.
  const tx = 2.3;
  const tz = -3.9;
  stoneBox(p, 3.2, 10.5, 3.2, "#cdbd99", tx, 0, tz);
  stoneBox(p, 3.5, 0.3, 3.5, "#e9dfc9", tx, 10.5, tz, 0.3);
  // Belfry: four piers, open arches, the bell.
  for (const [px, pz] of [
    [-1.3, -1.3],
    [1.3, -1.3],
    [-1.3, 1.3],
    [1.3, 1.3],
  ]) stoneBox(p, 0.6, 2.6, 0.6, "#cdbd99", tx + px, 10.8, tz + pz);
  stoneBox(p, 3.4, 0.4, 3.4, "#cdbd99", tx, 13.4, tz);
  const bell = new THREE.CylinderGeometry(0.35, 0.65, 0.9, 10, 1, true);
  p.solid.push(paint(at(bell, tx, 12.0, tz), "#b08d3a"), pball(0.36, "#b08d3a", tx, 12.45, tz, 0.6, 8), pbox(0.1, 0.95, 0.1, "#3a3236", tx, 12.5, tz)); // the bell hangs from the belfry ceiling (13.4)
  const cone = new THREE.ConeGeometry(2.55, 2.6, 4, 1);
  cone.rotateY(Math.PI / 4);
  p.solid.push(paint(at(cone, tx, 13.8 + 1.3, tz), roof));
  // Iron cross.
  p.solid.push(pbox(0.08, 1.0, 0.08, "#3a3236", tx, 16.4, tz), pbox(0.55, 0.08, 0.08, "#3a3236", tx, 16.95, tz));
  // Tower clock.
  p.solid.push(paint(at(new THREE.CircleGeometry(0.55, 14), tx, 8.6, tz + 1.62), "#f6f3ec"));
  p.solid.push(pbox(0.06, 0.4, 0.03, "#222", tx, 8.6, tz + 1.65), pbox(0.3, 0.06, 0.03, "#222", tx + 0.12, 8.6, tz + 1.65));
  void rng;
  return p;
}

/** Piazza fountain: octagonal basin, a column with a bowl, water. ~3.6 m across. */
export function fountain(plinth: number): Parts {
  const p = parts();
  const basin = new THREE.CylinderGeometry(1.8, 1.9, 0.75 + plinth, 8);
  p.stone.push(masonry(paint(at(basin, 0, (0.75 + plinth) / 2 - plinth, 0), "#cfc0a0"), 0.6));
  p.solid.push(paint(at(new THREE.CylinderGeometry(1.55, 1.55, 0.05, 8), 0, 0.62, 0), SC.water));
  p.stone.push(masonry(pcyl(0.25, 0.32, 1.5, "#d8c8a8", 0, 0.6, 0, 8), 0.4));
  p.solid.push(pcyl(0.7, 0.35, 0.3, "#d8c8a8", 0, 2.05, 0, 8), paint(at(new THREE.CylinderGeometry(0.6, 0.6, 0.04, 8), 0, 2.33, 0), SC.water));
  p.solid.push(pball(0.22, "#cdbd99", 0, 2.6, 0, 1.4, 7));
  // Spouts of water: thin pale jets.
  for (let k = 0; k < 4; k += 1) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    p.detail.push(prod(v3(Math.cos(a) * 0.55, 2.3, Math.sin(a) * 0.55), v3(Math.cos(a) * 1.1, 0.65, Math.sin(a) * 1.1), 0.04, "#cfe8f2", 4));
  }
  return p;
}

/** A wayside shrine: stone pillar, lit niche with a figure, tiny tiled roof, flowers. Front +Z. */
export function wayShrine(lo: number): Parts {
  const p = parts();
  stoneBox(p, 0.9, 2.1 + lo, 0.7, "#d3c5a6", 0, -lo, 0);
  p.solid.push(pbox(0.6, 0.8, 0.1, "#3d5a8a", 0, 1.1, 0.31));
  p.glow.push(pbox(0.14, 0.42, 0.06, "#fff1c4", 0, 1.2, 0.37), pball(0.07, "#fff1c4", 0, 1.69, 0.37, 1, 6));
  p.solid.push(pbox(0.7, 0.06, 0.16, "#e7dcc4", 0, 1.05, 0.36));
  const roof = new THREE.ConeGeometry(0.85, 0.5, 4, 1);
  roof.rotateY(Math.PI / 4);
  p.solid.push(paint(at(roof, 0, 2.35, 0), SC.terracotta[1]));
  p.solid.push(pbox(0.06, 0.45, 0.06, "#3a3236", 0, 2.55, 0), pbox(0.3, 0.06, 0.06, "#3a3236", 0, 2.85, 0));
  // Flower pots and a candle at the foot.
  for (const [x, c] of [
    [-0.32, "#d9363f"],
    [0.3, "#f2c84b"],
  ] as const) p.detail.push(pcyl(0.14, 0.11, 0.25, "#b5583a", x, 0, 0.55, 7), pball(0.17, c, x, 0.32, 0.55, 0.8, 6));
  return p;
}

// ---------------------------------------------------------------------------
// Lava cutting
// ---------------------------------------------------------------------------

/** A cluster of columnar-basalt prisms (~2.5 m across, up to `h` tall), each standing from `below` under y = 0. */
export function basaltColumns(rng: () => number, h: number, below: number): Geo {
  const parts: Geo[] = [];
  const r = 0.38;
  const ring = [
    [0, 0],
    ...Array.from({ length: 6 }, (_, k) => [Math.cos((k / 6) * Math.PI * 2) * r * 1.85, Math.sin((k / 6) * Math.PI * 2) * r * 1.85]),
    ...Array.from({ length: 5 }, (_, k) => [Math.cos((k / 5) * Math.PI * 2 + 0.4) * r * 3.6, Math.sin((k / 5) * Math.PI * 2 + 0.4) * r * 3.6]),
  ];
  for (const [x, z] of ring) {
    const d = Math.hypot(x, z) / (r * 3.6);
    const ch = Math.max(0.5, h * (1 - d * 0.55) * (0.7 + rng() * 0.45));
    const g = new THREE.CylinderGeometry(r, r, ch + below, 6);
    g.translate(0, (ch + below) / 2 - below, 0);
    const col = new THREE.Color(pickC(rng, SC.basalt));
    const top = col.clone().multiplyScalar(1.35);
    parts.push(
      paintFaces(at(g, x, 0, z), (_f, c) => (c.y > ch - 0.05 ? "#" + top.getHexString() : "#" + col.getHexString()))
    );
  }
  return mergeParts(parts);
}

/** A black basalt boulder (radius ~r), optionally crusted with sulphur on its top. */
export function basaltBoulder(rng: () => number, r: number, sulphur = false): Geo {
  const g = rockGeo(rng, r, 0.55 + rng() * 0.3);
  const base = pickC(rng, SC.basalt);
  const seed = Math.floor(rng() * 1000);
  return paintFaces(g, (_f, c) => (sulphur && c.y > r * 0.1 && noise3(c.x * 1.8, c.y * 1.8, c.z * 1.8, seed) > 0.05 ? SC.sulphur[Math.abs(Math.floor(c.x * 7 + c.z * 5)) % SC.sulphur.length] : base));
}

/** A fumarole: a low cone of sulphur crust round a vent (~2.6 m across), sunk `below` m. */
export function fumarole(rng: () => number, below: number): Geo {
  const parts: Geo[] = [];
  const cone = new THREE.CylinderGeometry(0.35, 1.35, 0.7 + below, 9, 2);
  cone.translate(0, (0.7 + below) / 2 - below, 0);
  const pos = cone.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i);
    if (y > -below + 0.05) {
      const k = 1 + (rng() - 0.5) * 0.25;
      pos.setX(i, pos.getX(i) * k);
      pos.setZ(i, pos.getZ(i) * k);
    }
  }
  cone.computeVertexNormals();
  const seed = Math.floor(rng() * 1000);
  parts.push(paintFaces(cone, (_f, c) => (noise3(c.x * 2.5, c.y * 2.5, c.z * 2.5, seed) > 0.1 ? SC.sulphur[0] : c.y > 0.4 ? SC.sulphur[3] : "#c9b23a")));
  parts.push(pcyl(0.28, 0.28, 0.05, "#2a282b", 0, 0.68, 0, 8));
  return mergeParts(parts);
}

// ---------------------------------------------------------------------------
// Forest hairpins
// ---------------------------------------------------------------------------

/** A small mountain chapel with a bell gable. Door +Z. Footprint 5 × 7.5. `plinth` m of stone terrace under y = 0. */
export const CHAPEL = { w: 5, d: 7.5 };
export function mountainChapel(plinth: number): Parts {
  const p = parts();
  const wall = "#e8e0cf";
  if (plinth > 0.05) {
    stoneBox(p, CHAPEL.w + 1.2, plinth + 0.3, CHAPEL.d + 1.6, "#9d9282", 0, -plinth - 0.3, 0.4);
    // Steps down the front.
    for (let k = 0; k < 10; k += 1) {
      const top = -(k + 1) * 0.3;
      if (top <= -plinth) break;
      stoneBox(p, 1.8, top + plinth + 0.3, 0.4, "#b5aa98", 0, -plinth - 0.3, CHAPEL.d / 2 + 1.4 + k * 0.4, 0.4);
    }
  }
  stoneBox(p, CHAPEL.w, 4.2, CHAPEL.d, wall, 0, 0, 0, 0.35);
  // Steep slate roof along Z.
  const s = new THREE.Shape();
  const W = CHAPEL.w + 0.8;
  s.moveTo(-W / 2, 0);
  s.lineTo(W / 2, 0);
  s.lineTo(0, 2.6);
  s.closePath();
  const L = CHAPEL.d + 0.8;
  const roof = new THREE.ExtrudeGeometry(s, { depth: L, bevelEnabled: false });
  roof.translate(0, 4.2, -L / 2);
  p.solid.push(paint(roof, SC.slate));
  // Gable ends.
  const e = new THREE.Shape();
  e.moveTo(-CHAPEL.w / 2, 0);
  e.lineTo(CHAPEL.w / 2, 0);
  e.lineTo(0, 2.3);
  e.closePath();
  const eg = new THREE.ExtrudeGeometry(e, { depth: CHAPEL.d - 0.04, bevelEnabled: false });
  eg.translate(0, 4.19, -(CHAPEL.d - 0.04) / 2);
  p.stone.push(masonry(paint(eg, wall), 0.35));
  // Bell gable over the front: a pierced wall with the bell.
  const fz = CHAPEL.d / 2 - 0.25;
  stoneBox(p, 0.5, 2.4, 0.5, wall, -0.85, 5.6, fz, 0.35);
  stoneBox(p, 0.5, 2.4, 0.5, wall, 0.85, 5.6, fz, 0.35);
  stoneBox(p, 2.3, 0.45, 0.55, wall, 0, 8.0, fz, 0.35);
  p.solid.push(paint(at(new THREE.ConeGeometry(1.0, 0.7, 4).rotateY(Math.PI / 4), 0, 8.8, fz), SC.slate));
  const bell = new THREE.CylinderGeometry(0.22, 0.42, 0.6, 10, 1, true);
  p.solid.push(paint(at(bell, 0, 7.0, fz), "#b08d3a"), pball(0.23, "#b08d3a", 0, 7.3, fz, 0.6, 8), pbox(0.06, 0.5, 0.06, "#3a3236", 0, 7.35, fz));
  p.detail.push(prod(v3(0, 6.75, fz), v3(0.2, 1.2, fz + 0.4), 0.02, "#c9b48e", 3));
  // Door, a round window, two slit windows each side.
  archedDoor(p, 0, 0, CHAPEL.d / 2, 1.2, 2.3, "#5a3a22");
  p.glow.push(paint(at(new THREE.CircleGeometry(0.35, 10), 0, 3.4, CHAPEL.d / 2 + 0.03), SC.glow));
  for (const z of [-1.8, 1.2]) for (const sx of [-1, 1]) p.glow.push(pbox(0.06, 1.2, 0.4, SC.glow, sx * (CHAPEL.w / 2 + 0.02), 1.6, z));
  // A wooden cross and a bench by the door.
  p.detail.push(pbox(1.4, 0.08, 0.4, SC.timber, 1.8, 0.42, CHAPEL.d / 2 + 0.6), pbox(0.1, 0.42, 0.35, SC.timberDark, 1.25, 0, CHAPEL.d / 2 + 0.6), pbox(0.1, 0.42, 0.35, SC.timberDark, 2.35, 0, CHAPEL.d / 2 + 0.6));
  return p;
}

/** A pile of logs (on two bearers that reach `below` under y = 0), long axis X. */
export function logStack(rng: () => number, len: number, base: number, rows: number, below: number): Geo {
  const parts: Geo[] = logPile(len, 0.3, base, rows, rng);
  for (const x of [-len * 0.3, len * 0.3]) parts.push(pbox(0.3, 0.3 + below, base * 0.6 + 0.6, "#5a3e27", x, -below, 0));
  // The pile sits on the bearers.
  return mergeParts(parts.map((g, i) => (i < parts.length - 2 ? g.translate(0, 0.3, 0) : g)));
}

/** A small yellow forestry loader (wheels on y = 0) with a log in its grapple. Front +Z. ~2.2 × 4.4. */
export function logLoader(): Geo {
  const t: Geo[] = [];
  t.push(rbox(2.0, 1.1, 4.0, "#e0b23a", 0, 0.75, -0.2, 0.08), rbox(1.6, 1.5, 1.5, "#e0b23a", 0, 1.85, -1.0, 0.08), pbox(1.5, 0.9, 0.06, "#27303a", 0, 2.2, -0.24));
  t.push(pbox(1.7, 0.08, 1.7, "#3a3236", 0, 3.35, -1.0));
  for (const z of [-1.4, 1.2]) for (const s of [-1, 1]) {
    const w = new THREE.CylinderGeometry(0.7, 0.7, 0.5, 10);
    w.rotateZ(Math.PI / 2);
    t.push(paint(at(w, s * 1.15, 0.7, z), "#1e1e1e"));
    const hub = new THREE.CylinderGeometry(0.3, 0.3, 0.52, 8);
    hub.rotateZ(Math.PI / 2);
    t.push(paint(at(hub, s * 1.16, 0.7, z), "#e0b23a"));
  }
  t.push(prod(v3(0, 1.9, 1.0), v3(0, 3.2, 2.6), 0.15, "#e0b23a", 6), prod(v3(0, 3.2, 2.6), v3(0, 2.0, 3.9), 0.12, "#e0b23a", 6));
  t.push(pbox(0.9, 0.5, 0.5, "#555", 0, 1.6, 3.9));
  const log = logGeo(3.6, 0.26);
  t.push(at(log, 0, 1.0, 4.0));
  return mergeParts(t);
}

/** A sawhorse with a log on it and a bucksaw; a chopping block with an axe beside it. Long axis X. */
export function sawhorse(): Geo {
  const t: Geo[] = [];
  for (const x of [-0.7, 0.7]) {
    t.push(prod(v3(x - 0.25, -0.15, -0.45), v3(x + 0.18, 1.0, 0.3), 0.05, SC.timberLight, 5));
    t.push(prod(v3(x - 0.25, -0.15, 0.45), v3(x + 0.18, 1.0, -0.3), 0.05, SC.timberLight, 5));
  }
  t.push(at(logGeo(2.4, 0.18), -0.1, 0.72, 0));
  // Bucksaw leaning on the log.
  t.push(pbar(v3(0.2, 1.05, 0.15), v3(1.0, 0.55, 0.15), 0.05, "#6f4a2e"), pbar(v3(0.2, 1.05, 0.15), v3(0.2, 0.55, 0.15), 0.04, "#6f4a2e"));
  t.push(pbar(v3(0.2, 0.62, 0.15), v3(1.0, 0.6, 0.15), 0.02, "#c9ced4"));
  // Chopping block + axe + a few split logs.
  t.push(pcyl(0.32, 0.36, 0.75, "#7a5536", 2.0, -0.2, 0.4, 9), pcyl(0.31, 0.31, 0.02, "#dcb57c", 2.0, 0.55, 0.4, 9));
  t.push(prod(v3(1.95, 0.56, 0.4), v3(1.7, 1.15, 0.6), 0.03, "#8a5d3a", 4), pbox(0.22, 0.12, 0.05, "#9aa0a6", 1.98, 0.5, 0.38));
  for (let k = 0; k < 4; k += 1) {
    const g = new THREE.CylinderGeometry(0.13, 0.13, 0.42, 3);
    g.rotateZ(Math.PI / 2);
    g.rotateY(k * 0.7);
    t.push(paint(at(g, 2.5 + (k % 2) * 0.25, 0.12 + Math.floor(k / 2) * 0.2, -0.1 - k * 0.12), k % 2 ? "#dcb57c" : "#c9a06a"));
  }
  return mergeParts(t);
}

/** A ridge tent (A-frame, ~2.2 × 2.8 m), door +Z. */
export function ridgeTent(hex: string): Geo {
  const t: Geo[] = [];
  const s = new THREE.Shape();
  s.moveTo(-1.15, 0);
  s.lineTo(1.15, 0);
  s.lineTo(0, 1.45);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 2.8, bevelEnabled: false });
  g.translate(0, -0.12, -1.4);
  t.push(paint(g, hex));
  const door = new THREE.Shape();
  door.moveTo(-0.5, 0);
  door.lineTo(0.5, 0);
  door.lineTo(0, 1.05);
  door.closePath();
  t.push(paint(at(new THREE.ShapeGeometry(door), 0, -0.05, 1.42), "#2d3338"));
  t.push(prod(v3(0, -0.2, 1.5), v3(0, 1.55, 1.5), 0.03, "#777", 4), prod(v3(0, -0.2, -1.5), v3(0, 1.55, -1.5), 0.03, "#777", 4));
  t.push(prod(v3(0, 1.5, 1.5), v3(0, -0.15, 2.5), 0.01, "#ddd", 3), prod(v3(0, 1.5, -1.5), v3(0, -0.15, -2.5), 0.01, "#ddd", 3));
  return mergeParts(t);
}

/** A dome tent (~2.4 m across), door +Z. */
export function domeTent(hex: string, fly: string): Geo {
  const t: Geo[] = [];
  const g = new THREE.SphereGeometry(1.2, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  g.scale(1.05, 1.0, 1.15);
  g.translate(0, -0.12, 0);
  t.push(paintFaces(g, (_f, c) => (Math.abs(c.x) < 0.35 || Math.abs(c.z) < 0.35 ? fly : hex)));
  const door = new THREE.CircleGeometry(0.55, 8, 0, Math.PI);
  t.push(paint(at(door, 0, -0.05, 1.33), "#2d3338"));
  return mergeParts(t);
}

/** Campfire ring (stones + crossed logs), centred at the origin. */
export function campfireRing(rng: () => number): Geo {
  const t: Geo[] = [];
  for (let k = 0; k < 9; k += 1) {
    const a = (k / 9) * Math.PI * 2;
    t.push(paint(at(rockGeo(rng, 0.2, 0.7), Math.cos(a) * 0.75, 0.02, Math.sin(a) * 0.75), pickC(rng, ["#7d7770", "#6a655f", "#8c857c"])));
  }
  for (let k = 0; k < 3; k += 1) {
    const l = logGeo(1.0, 0.09, 5);
    l.rotateY((k / 3) * Math.PI);
    t.push(at(l, 0, 0.0, 0));
  }
  t.push(pcyl(0.55, 0.6, 0.04, "#2b2622", 0, -0.01, 0, 9));
  // Two log seats.
  t.push(at(logGeo(1.6, 0.2).rotateY(0.3), 0.2, -0.05, -1.9), at(logGeo(1.4, 0.2).rotateY(1.9), 1.8, -0.05, 0.4));
  return mergeParts(t);
}

/** Flame (glow), ~0.9 m tall at the origin — animated by scaling. */
export function flameGeo(): Geo {
  const parts: Geo[] = [];
  for (const [x, z, h, r, c] of [
    [0, 0, 0.95, 0.32, "#ff7a1f"],
    [0.14, 0.05, 0.6, 0.2, "#ffb02e"],
    [-0.12, -0.06, 0.7, 0.22, "#ff9a26"],
    [0, 0, 0.5, 0.16, "#ffe27a"],
  ] as const) {
    const g = new THREE.ConeGeometry(r, h, 6);
    parts.push(paint(at(g, x, h / 2 + 0.05, z), c));
  }
  return mergeParts(parts);
}

/** Picnic table with attached benches (2 × 1.7 m), legs reaching `below` under y = 0. Long axis X. */
export function picnicTable(below: number): Geo {
  const t: Geo[] = [];
  for (let k = 0; k < 4; k += 1) t.push(pbox(2.0, 0.06, 0.19, k % 2 ? SC.timberLight : SC.timber, 0, 0.74, -0.3 + k * 0.2));
  for (const z of [-0.72, 0.72]) t.push(pbox(2.0, 0.06, 0.28, SC.timber, 0, 0.44, z));
  for (const x of [-0.75, 0.75]) {
    t.push(pbar(v3(x, -below, -0.75), v3(x, 0.74, -0.1), 0.09, SC.timberDark), pbar(v3(x, -below, 0.75), v3(x, 0.74, 0.1), 0.09, SC.timberDark));
    t.push(pbox(0.08, 0.08, 1.7, SC.timberDark, x, 0.36, 0));
  }
  return mergeParts(t);
}

/**
 * Viewpoint deck: w × d timber platform (top at y = 0), front (+Z) and sides railed, open at the back
 * (−Z) with a timber step there reaching `stepDepth` down; posts reach `postDepth(u, v)` under it (or, a
 * `terrace`, a dry-stone wall all round does, for a deck on a steep slope).
 */
export function viewDeck(w: number, d: number, postDepth: (u: number, v: number) => number, stepDepth = 0.4, terrace = false): Geo {
  const t: Geo[] = [];
  // The step: a block half the deck's height up, on the ground.
  {
    const top = -0.18;
    const dep = Math.max(0.2, stepDepth + top);
    t.push(pbox(1.6, 0.08, 0.5, SC.timberLight, 0, top - 0.08, -d / 2 - 0.26), pbox(1.5, dep, 0.42, SC.timberDark, 0, top - 0.08 - dep, -d / 2 - 0.26));
  }
  const n = Math.round(w / 0.5);
  for (let k = 0; k < n; k += 1) t.push(pbox(w / n - 0.03, 0.1, d, k % 2 ? SC.timber : SC.timberLight, -w / 2 + (w / n) * (k + 0.5), -0.1, 0));
  t.push(pbox(w, 0.25, 0.2, SC.timberDark, 0, -0.35, -d / 2 + 0.1), pbox(w, 0.25, 0.2, SC.timberDark, 0, -0.35, d / 2 - 0.1));
  if (terrace) {
    // A dry-stone terrace under it, all round (laid in ~1 m blocks, each down to its own ground).
    const side = (a: [number, number], b: [number, number]) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const m = Math.max(1, Math.round(L / 1.0));
      const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
      for (let k = 0; k < m; k += 1) {
        const u = a[0] + ((b[0] - a[0]) * (k + 0.5)) / m;
        const v = a[1] + ((b[1] - a[1]) * (k + 0.5)) / m;
        const dep = Math.max(0.3, postDepth(u, v));
        const g = pbox(0.42, dep, L / m + 0.04, SC.limestone[k % SC.limestone.length], 0, -dep - 0.12, 0);
        g.rotateY(yaw);
        g.translate(u, 0, v);
        t.push(g);
      }
    };
    const U = w / 2 - 0.21;
    const V = d / 2 - 0.21;
    side([-U, -V], [U, -V]);
    side([U, -V], [U, V]);
    side([U, V], [-U, V]);
    side([-U, V], [-U, -V]);
  } else for (const u of [-w / 2 + 0.15, 0, w / 2 - 0.15]) for (const v of [-d / 2 + 0.15, d / 2 - 0.15]) {
    const dep = postDepth(u, v);
    t.push(pbox(0.22, dep, 0.22, SC.timberDark, u, -dep, v));
    // Diagonal brace on tall posts.
    if (dep > 1.5) t.push(pbar(v3(u, -dep * 0.75, v), v3(u, -0.3, v + (v < 0 ? 1 : -1) * Math.min(1.4, d * 0.4)), 0.1, SC.timberDark));
  }
  // Railings: front and both sides.
  const rail = (a: THREE.Vector3, b: THREE.Vector3) => {
    const L = a.distanceTo(b);
    const m = Math.max(1, Math.round(L / 1.6));
    for (let k = 0; k <= m; k += 1) {
      const p = a.clone().lerp(b, k / m);
      t.push(pbox(0.1, 1.05, 0.1, SC.timberDark, p.x, 0, p.z));
    }
    t.push(pbar(v3(a.x, 1.05, a.z), v3(b.x, 1.05, b.z), 0.09, SC.timber), pbar(v3(a.x, 0.55, a.z), v3(b.x, 0.55, b.z), 0.06, SC.timber));
  };
  rail(v3(-w / 2 + 0.05, 0, -d / 2 + 0.6), v3(-w / 2 + 0.05, 0, d / 2 - 0.05));
  rail(v3(-w / 2 + 0.05, 0, d / 2 - 0.05), v3(w / 2 - 0.05, 0, d / 2 - 0.05));
  rail(v3(w / 2 - 0.05, 0, d / 2 - 0.05), v3(w / 2 - 0.05, 0, -d / 2 + 0.6));
  return mergeParts(t);
}

/** A zebra crossing over a road `half` wide (centre at the origin, road along local Z): white bars along it, 0.5 m on / 0.5 m off. */
export function zebra(half: number): Geo {
  const t: Geo[] = [];
  const n = Math.floor((half * 2 - 0.4) / 1.0);
  for (let k = 0; k < n; k += 1) t.push(pbox(0.5, 0.006, 2.6, "#f2f0ea", -half + 0.45 + k * 1.0 + 0.25, -0.006, 0));
  return mergeParts(t);
}

/** A slanted information board on two posts with a printed title and a simple painted panorama (faces +Z). */
export function infoBoard(title: string): Geo {
  const t: Geo[] = [];
  const W = Math.max(1.6, textWidth(title, 0.16) + 0.4);
  for (const x of [-W / 2 + 0.12, W / 2 - 0.12]) t.push(pbox(0.1, 1.35, 0.1, SC.timberDark, x, -0.3, 0));
  const board: Geo[] = [];
  board.push(pbox(W + 0.1, 0.95, 0.08, SC.timberDark, 0, 0, -0.04));
  board.push(pbox(W - 0.1, 0.8, 0.02, "#f3ecd9", 0, 0.08, 0.01));
  // Panorama: sky, a grey-blue mountain, green slopes, a white waterfall line.
  board.push(pbox(W - 0.2, 0.32, 0.02, "#9cc8e6", 0, 0.36, 0.025));
  const m = new THREE.Shape();
  m.moveTo(-(W - 0.2) / 2, 0);
  m.lineTo(-0.1, 0.28);
  m.lineTo(0.05, 0.24);
  m.lineTo((W - 0.2) / 2, 0.02);
  m.lineTo((W - 0.2) / 2, 0);
  m.closePath();
  board.push(paint(at(new THREE.ShapeGeometry(m), 0, 0.36, 0.04), "#6e7a8c"));
  board.push(pbox(W - 0.2, 0.18, 0.02, "#6fa35a", 0, 0.2, 0.03));
  board.push(pbox(0.04, 0.3, 0.02, "#f6f3ec", 0.25, 0.22, 0.045));
  const text = textGeometry(title, 0.11, "#3a2a1c", 0.38);
  board.push(at(text, 0, 0.11, 0.035));
  const b = mergeParts(board);
  b.rotateX(-0.35);
  t.push(at(b, 0, 0.75, 0));
  return mergeParts(t);
}

/**
 * Fire-lookout tower: four splayed legs (each reaching its own ground,
 * `legDepth(i)` m under y = 0 at leg i of [(-,-), (+,-), (+,+), (-,+)]),
 * cross bracing, a stair, a glazed cab with a gallery and a pyramid roof at
 * ~`h` m. ~4.5 m base.
 */
export function lookoutTower(h: number, legDepth: (i: number) => number): Parts {
  const p = parts();
  const B = 2.3;
  const T = 1.5;
  const legs: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const at4 = (i: number, y: number) => {
    const f = y / h;
    const r = B + (T - B) * Math.max(0, f);
    return v3(legs[i][0] * r, y, legs[i][1] * r);
  };
  for (let i = 0; i < 4; i += 1) {
    const dep = legDepth(i);
    p.solid.push(prod(at4(i, -dep), at4(i, h), 0.13, SC.timberDark, 6));
    p.solid.push(pcyl(0.35, 0.4, 0.5, "#8b8173", at4(i, -dep).x, -dep - 0.2, at4(i, -dep).z, 6));
  }
  // Bracing: horizontal rings + X diagonals per panel.
  const levels = [0.5, h * 0.35, h * 0.68, h];
  for (let l = 0; l < levels.length; l += 1) {
    for (let i = 0; i < 4; i += 1) {
      const j = (i + 1) % 4;
      p.solid.push(pbar(at4(i, levels[l]), at4(j, levels[l]), 0.1, SC.timber));
      if (l + 1 < levels.length) {
        p.detail.push(prod(at4(i, levels[l]), at4(j, levels[l + 1]), 0.05, SC.timber, 4), prod(at4(j, levels[l]), at4(i, levels[l + 1]), 0.05, SC.timber, 4));
      }
    }
  }
  // Zig-zag stair up the inside.
  for (let k = 0; k < 4; k += 1) {
    const y0 = (k / 4) * h;
    const y1 = ((k + 1) / 4) * h;
    const s = k % 2 ? 1 : -1;
    p.detail.push(pbar(v3(-s * 0.9, y0, 0.3), v3(s * 0.9, y1, 0.3), 0.55, SC.timberLight, 0.08));
  }
  // Cab: floor + gallery, glazed walls, roof.
  p.solid.push(pbox(4.2, 0.2, 4.2, SC.timber, 0, h, 0));
  for (const [sx, sz, w, d] of [
    [0, -2.05, 4.2, 0.08],
    [0, 2.05, 4.2, 0.08],
    [-2.05, 0, 0.08, 4.2],
    [2.05, 0, 0.08, 4.2],
  ]) {
    p.solid.push(pbox(w, 0.08, d, SC.timber, sx, h + 1.0, sz));
    p.detail.push(pbox(w, 0.06, d, SC.timber, sx, h + 0.55, sz));
  }
  for (const [x, z] of [
    [-2.05, -2.05],
    [2.05, -2.05],
    [2.05, 2.05],
    [-2.05, 2.05],
  ]) p.solid.push(pbox(0.1, 1.05, 0.1, SC.timberDark, x, h + 0.05, z));
  p.solid.push(pbox(3.0, 0.9, 3.0, "#8f6a45", 0, h + 0.2, 0));
  p.glow.push(pbox(3.04, 1.0, 2.6, "#cfe6f2", 0, h + 1.1, 0), pbox(2.6, 1.0, 3.04, "#cfe6f2", 0, h + 1.1, 0));
  for (const [x, z] of [
    [-1.5, -1.5],
    [1.5, -1.5],
    [1.5, 1.5],
    [-1.5, 1.5],
  ]) p.solid.push(pbox(0.14, 1.1, 0.14, SC.timberDark, x, h + 1.1, z));
  const roof = new THREE.ConeGeometry(3.0, 1.4, 4, 1);
  roof.rotateY(Math.PI / 4);
  p.solid.push(paint(at(roof, 0, h + 2.2 + 0.7, 0), "#a23b2c"));
  p.solid.push(pbox(0.06, 1.2, 0.06, "#3a3236", 0, h + 3.5, 0));
  p.detail.push(pball(0.12, "#d9302c", 0, h + 4.75, 0, 1, 6));
  return p;
}

/**
 * Water trough under a timber roof (front +Z), with a spout post. Roof posts
 * reach `postDepth(i)` m under y = 0 ([(-,-), (+,-), (+,+), (-,+)]). ~3.4 × 2.4.
 */
export function troughShelter(postDepth: (i: number) => number, base: number): Parts {
  const p = parts();
  // Trough: a long stone basin on a base that reaches the ground.
  stoneBox(p, 2.8, 0.8 + base, 0.9, "#a59a8a", 0, -base, 0.2, 0.7);
  p.solid.push(pbox(2.5, 0.04, 0.6, SC.water, 0, 0.72, 0.2));
  // Spout post at the back with a pipe + the trickle.
  stoneBox(p, 0.5, 1.45 + base, 0.4, "#b5aa98", 0, -base, -0.45, 0.7);
  p.solid.push(prod(v3(0, 1.15, -0.3), v3(0, 1.1, 0.15), 0.04, "#6f7378", 5));
  p.detail.push(prod(v3(0, 1.08, 0.17), v3(0, 0.74, 0.2), 0.025, "#cfe8f2", 4));
  // Shelter: 4 posts, a gable shingle roof (ridge along X).
  const P4: [number, number][] = [
    [-1.6, -1.0],
    [1.6, -1.0],
    [1.6, 1.4],
    [-1.6, 1.4],
  ];
  P4.forEach(([x, z], i) => {
    const dep = postDepth(i);
    p.solid.push(pbox(0.18, 2.4 + dep, 0.18, SC.timberDark, x, -dep, z));
  });
  for (const z of [-1.0, 1.4]) p.solid.push(pbox(3.6, 0.18, 0.2, SC.timber, 0, 2.3, z));
  const s = new THREE.Shape();
  s.moveTo(-1.75, 0);
  s.lineTo(1.75, 0);
  s.lineTo(0, 1.15);
  s.closePath();
  const roof = new THREE.ExtrudeGeometry(s, { depth: 4.2, bevelEnabled: false });
  roof.translate(0, 0, -2.1);
  roof.rotateY(Math.PI / 2);
  p.solid.push(paint(at(roof, 0, 2.45, 0.2), SC.shingle));
  // A tin cup on a hook.
  p.detail.push(pcyl(0.06, 0.05, 0.1, "#9aa0a6", 0.32, 1.0, -0.22, 6));
  return p;
}

/** A hand-carved timber waymarker: post with a carved "ASHCROWN" plank (+Z face), an arrow plank and a little roof. */
export function waymarker(below: number, km: number): Geo {
  const t: Geo[] = [];
  t.push(pbox(0.26, 2.5 + below, 0.26, "#7a5536", 0, -below, 0));
  const sign = (text: string, y: number, w: number, dir: number) => {
    t.push(rbox(w, 0.36, 0.08, "#b98a5c", dir * 0.15, y, 0.17, 0.03));
    // Arrow point.
    const tip = new THREE.Shape();
    tip.moveTo(0, -0.18);
    tip.lineTo(0.25, 0);
    tip.lineTo(0, 0.18);
    tip.closePath();
    const g = new THREE.ExtrudeGeometry(tip, { depth: 0.08, bevelEnabled: false });
    if (dir < 0) g.rotateY(Math.PI);
    t.push(paint(at(g, dir * (0.15 + w / 2), y + 0.18, dir < 0 ? 0.21 : 0.13), "#b98a5c"));
    t.push(at(textGeometry(text, 0.17, "#4a2f1c", 0.5), dir * 0.15, y + 0.095, 0.215));
  };
  sign("ASHCROWN", 1.75, 1.9, 1);
  const sub = `SUMMIT ${km} KM`;
  sign(sub, 1.3, Math.max(1.6, textWidth(sub, 0.17) + 0.3), -1);
  const r = new THREE.ConeGeometry(0.32, 0.32, 4);
  r.rotateY(Math.PI / 4);
  t.push(paint(at(r, 0, 2.5 + 0.16, 0), SC.shingle));
  // Carved notches up the post.
  for (let k = 0; k < 3; k += 1) t.push(pbox(0.28, 0.04, 0.28, "#5a3e27", 0, 0.5 + k * 0.25, 0));
  return mergeParts(t);
}

// ---------------------------------------------------------------------------
// Alpine meadow
// ---------------------------------------------------------------------------

/**
 * Alpine chalet (front +Z, downhill): a stone base storey (masonry, from
 * `-base` up to 0.5), a timber upper storey with a balcony and flower
 * boxes, and a wide low shingle roof. w × d footprint.
 */
export function chalet(rng: () => number, w: number, d: number, base: number): Parts {
  const p = parts();
  const wood = pickC(rng, ["#9a6a43", "#8a5d3a", "#a8744a"]);
  const roofHex = pickC(rng, [SC.shingle, SC.slate, "#584235"]);
  stoneBox(p, w, base + 2.6, d, pickC(rng, ["#a59a8a", "#b0a593", "#9a8f80"]), 0, -base, 0);
  p.solid.push(pbox(w + 0.1, 3.0, d + 0.1, wood, 0, 2.6, 0));
  // Plank lines.
  for (let k = 1; k < 5; k += 1) p.solid.push(pbox(w + 0.14, 0.05, d + 0.14, "#5e3f26", 0, 2.6 + k * 0.6, 0));
  // Wide gable roof, ridge along Z (gable end faces the front).
  const W = w + 2.4;
  const s = new THREE.Shape();
  s.moveTo(-W / 2, 0);
  s.lineTo(W / 2, 0);
  s.lineTo(0, w * 0.32);
  s.closePath();
  const L = d + 2.2;
  const roof = new THREE.ExtrudeGeometry(s, { depth: L, bevelEnabled: false });
  roof.translate(0, 5.6, -L / 2);
  p.solid.push(paint(roof, roofHex));
  const e = new THREE.Shape();
  e.moveTo(-w / 2, 0);
  e.lineTo(w / 2, 0);
  e.lineTo(0, w * 0.32 - 0.1);
  e.closePath();
  const eg = new THREE.ExtrudeGeometry(e, { depth: d, bevelEnabled: false });
  eg.translate(0, 5.6, -d / 2);
  p.solid.push(paint(eg, wood));
  // Stones on the roof.
  for (let k = 0; k < 4; k += 1) p.detail.push(pball(0.22, "#8b8173", ((k % 2) - 0.5) * w * 0.5, 5.6 + w * 0.16, -d / 2 + (k + 0.5) * (d / 4), 0.6, 5));
  // Balcony on the front (upper storey) + flower boxes.
  p.solid.push(pbox(w + 0.6, 0.15, 1.3, wood, 0, 2.75, d / 2 + 0.65));
  p.solid.push(pbox(w + 0.6, 0.9, 0.08, "#7a5232", 0, 2.9, d / 2 + 1.25));
  for (const sx of [-1, 1]) p.solid.push(pbox(0.08, 0.9, 1.3, "#7a5232", sx * (w / 2 + 0.26), 2.9, d / 2 + 0.65));
  p.detail.push(pbox(w * 0.8, 0.22, 0.25, "#5e3f26", 0, 3.8, d / 2 + 1.32), pbox(w * 0.8, 0.22, 0.3, "#d9363f", 0, 4.0, d / 2 + 1.32));
  // Brackets under the balcony.
  for (const x of [-w / 2 + 0.4, 0, w / 2 - 0.4]) p.solid.push(pbar(v3(x, 1.9, d / 2), v3(x, 2.75, d / 2 + 1.1), 0.14, "#5e3f26"));
  // Windows: two up front, one each side, a door in the stone base.
  for (const x of [-w * 0.25, w * 0.25]) {
    p.glow.push(pbox(0.9, 1.1, 0.06, SC.glow, x, 3.4, d / 2 + 0.06));
    p.solid.push(pbox(0.45, 1.15, 0.06, "#2f6b45", x - 0.7, 3.38, d / 2 + 0.1), pbox(0.45, 1.15, 0.06, "#2f6b45", x + 0.7, 3.38, d / 2 + 0.1));
  }
  for (const sx of [-1, 1]) p.glow.push(pbox(0.06, 1.0, 0.8, SC.glow, sx * (w / 2 + 0.06), 3.4, 0));
  p.solid.push(pbox(1.1, 2.0, 0.08, "#5a3a22", w * 0.2, 0, d / 2 + 0.02));
  p.glow.push(pbox(0.7, 0.8, 0.06, SC.glow, -w * 0.22, 1.0, d / 2 + 0.03));
  // A woodpile against the side.
  for (let k = 0; k < 3; k += 1) p.detail.push(at(logGeo(1.6, 0.12, 6).rotateY(Math.PI / 2), -w / 2 - 0.3, 0.02 + k * 0.22, (k % 2) * 0.1));
  return p;
}

/** Fence posts + two rails along world points (each point's y = ground there). */
export function fence(pts: THREE.Vector3[]): Geo {
  const t: Geo[] = [];
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    t.push(pbox(0.12, 1.4, 0.12, "#7a5536", p.x, p.y - 0.35, p.z));
    if (i > 0) {
      const a = pts[i - 1];
      for (const y of [0.55, 0.95]) t.push(pbar(v3(a.x, a.y + y, a.z), v3(p.x, p.y + y, p.z), 0.07, "#9a6a43", 0.05));
    }
  }
  return mergeParts(t);
}

/** Cow bell + collar (added to a cow at its neck: the cow's head pivot is at (0, 1.2, 0.78)). */
export function cowBell(): Geo {
  const bell = new THREE.CylinderGeometry(0.06, 0.1, 0.16, 7);
  return mergeParts([paint(at(bell, 0, 0.78, 0.98), "#d4a93a"), paint(at(new THREE.TorusGeometry(0.26, 0.035, 4, 10).rotateY(Math.PI / 2).rotateX(0.5), 0, 1.0, 0.86), "#8a2b24")]);
}

/** Cable-car valley / top station (line leaves towards +Z), ~10 × 9 m on a base reaching `below`. */
export function cableStation(below: number, top: boolean): Parts {
  const p = parts();
  stoneBox(p, 10, below + 1.0, 9, "#a8a49a", 0, -below, 0, 0.5);
  // Hall (timber + glass) at the back, open platform + bullwheel frame at the front.
  p.solid.push(pbox(9.2, 3.4, 4.4, top ? "#a8744a" : "#c7c2b6", 0, 1.0, -2.2));
  p.glow.push(pbox(9.24, 1.1, 4.44, "#cfe6f2", 0, 2.4, -2.2));
  p.solid.push(pbox(9.6, 0.3, 5.0, "#3f4a52", 0, 4.4, -2.2));
  for (const [x, z] of [
    [-4.3, 0.6],
    [4.3, 0.6],
    [-4.3, 4.2],
    [4.3, 4.2],
  ]) p.solid.push(pbox(0.35, 6.2, 0.35, SC.steel, x, 1.0, z));
  p.solid.push(pbox(9.4, 0.5, 4.2, "#c8372d", 0, 7.0, 2.4));
  p.solid.push(pbox(10, 0.3, 5.0, "#3f4a52", 0, 7.5, 2.4));
  // Bullwheel.
  p.solid.push(paint(at(new THREE.CylinderGeometry(2.6, 2.6, 0.3, 18), 0, 6.6, 2.4), "#2d3338"));
  p.detail.push(pbox(1.2, 0.08, 4.0, "#e0b23a", 0, 1.0, 2.4));
  // Name band.
  // Name band, spanning the front posts (fixed to their faces).
  p.solid.push(pbox(8.95, 0.7, 0.1, "#f6f3ec", 0, 5.2, 4.42));
  p.solid.push(at(textGeometry(top ? "ASHCROWN PEAK" : "MEADOW STATION", 0.38, "#c8372d", 0.45), 0, 5.35, 4.54));
  return p;
}

/** Steel lattice pylon (height h, cross-arm across X); leg i of [(-,-), (+,-), (+,+), (-,+)] reaches `legDepth(i)` under y = 0. */
export function cablePylon(h: number, legDepth: (i: number) => number, lat: number): Geo {
  const t: Geo[] = [];
  const B = 1.6;
  const T = 0.6;
  const corner = (sx: number, sz: number, y: number) => {
    const f = Math.max(0, y) / h;
    const r = B + (T - B) * f;
    return v3(sx * r, y, sz * r);
  };
  const cs: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  cs.forEach(([sx, sz], i) => {
    const dep = legDepth(i);
    t.push(prod(corner(sx, sz, -dep), corner(sx, sz, h), 0.11, SC.steel, 5));
    // A concrete footing under each leg.
    const f = corner(sx, sz, -dep);
    t.push(pcyl(0.45, 0.55, 0.8, "#a8a49a", f.x, f.y - 0.4, f.z, 6));
  });
  const n = Math.max(3, Math.round(h / 3));
  for (let k = 0; k < n; k += 1) {
    const y0 = (k / n) * h;
    const y1 = ((k + 1) / n) * h;
    for (let i = 0; i < 4; i += 1) {
      const a = cs[i];
      const b = cs[(i + 1) % 4];
      t.push(prod(corner(a[0], a[1], y0), corner(b[0], b[1], y1), 0.045, SC.steel, 4));
    }
  }
  // Cross-arm + sheave trains.
  t.push(pbox(lat * 2 + 1.2, 0.45, 0.6, SC.steel, 0, h, 0));
  for (const s of [-1, 1]) t.push(pbox(0.35, 0.35, 2.2, "#2d3338", s * lat, h + 0.4, 0), pbox(0.4, 0.06, 2.4, "#c8372d", s * lat, h + 0.75, 0));
  return t.length ? mergeParts(t) : new THREE.BufferGeometry();
}

/** A cable-car cabin hanging under its carriage (carriage at y = 0, cabin below), travelling along +Z. */
export function cableCabin(): Geo {
  const t: Geo[] = [];
  t.push(pbox(0.5, 0.4, 1.6, "#2d3338", 0, -0.3, 0));
  t.push(prod(v3(0, -0.1, 0), v3(0, -3.0, 0), 0.07, "#2d3338", 5));
  t.push(pbox(2.2, 0.15, 0.2, "#2d3338", 0, -3.0, 0));
  t.push(rbox(2.4, 2.1, 3.0, "#d9302c", 0, -5.2, 0, 0.18));
  t.push(rbox(2.46, 0.8, 3.06, "#cfe6f2", 0, -4.1, 0, 0.1));
  t.push(rbox(2.5, 0.18, 3.1, "#f6f3ec", 0, -3.35, 0, 0.06));
  return mergeParts(t);
}

/** A park sign board on two posts: cream lines on brown, front +Z. Posts reach `below` under y = 0. */
export function parkSign(lines: string[], below: number, cap = 0.34): Geo {
  const t: Geo[] = [];
  const gap = cap * 0.55;
  const W = Math.max(...lines.map((l) => textWidth(l, cap))) + 0.8;
  const Hb = lines.length * cap + (lines.length - 1) * gap + 0.55;
  const y0 = 0.9;
  for (const x of [-W / 2 + 0.3, W / 2 - 0.3]) t.push(pbox(0.18, y0 + Hb + 0.15 + below, 0.18, "#4a3322", x, -below, -0.14));
  t.push(pbox(W + 0.16, Hb + 0.16, 0.08, "#3e2a1a", 0, y0 - 0.08, -0.04));
  t.push(pbox(W, Hb, 0.1, SC.signBrown, 0, y0, 0));
  t.push(pbox(W + 0.5, 0.12, 0.5, "#3e2a1a", 0, y0 + Hb + 0.08, -0.05));
  lines.forEach((line, i) => {
    t.push(at(textGeometry(line, cap, SC.signText, 0.45), 0, y0 + Hb - 0.28 - cap - i * (cap + gap), 0.06));
  });
  return mergeParts(t);
}

// ---------------------------------------------------------------------------
// Steam (soft billboards, one instanced draw, animated in the vertex shader)
// ---------------------------------------------------------------------------

const STEAM_VERT = /* glsl */ `
attribute vec3 aCenter;
attribute vec2 aSeed;
uniform float uTime;
uniform float uRise;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float speed = 0.12 + aSeed.x * 0.08;
  float life = fract(uTime * speed + aSeed.x * 7.13);
  vec3 c = aCenter;
  c.y += life * uRise * aSeed.y;
  c.x += sin(uTime * 0.6 + aSeed.x * 20.0) * 0.5 * life + life * life * 1.5;
  c.z += cos(uTime * 0.5 + aSeed.x * 13.0) * 0.5 * life + life * 0.6;
  float size = (0.9 + life * 4.2) * (0.8 + aSeed.x * 0.4) * aSeed.y;
  vAlpha = smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.4, 1.0, life));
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
  float a = atan(vUv.y, vUv.x);
  puff *= smoothstep(1.0, 0.7, r / (0.85 + 0.12 * sin(a * 5.0)));
  float alpha = puff * vAlpha * uOpacity;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(uTint, alpha);
}
`;

/** Rising puffs from `centers` (xyz triples); `seeds` (pairs: phase in [0, 1), scale). One draw call. */
export function createSteam(centers: number[], seeds: number[], opts: { tint?: THREE.ColorRepresentation; opacity?: number; rise?: number } = {}) {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.attributes.position);
  geometry.setAttribute("aCenter", new THREE.InstancedBufferAttribute(new Float32Array(centers), 3));
  geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(new Float32Array(seeds), 2));
  geometry.instanceCount = centers.length / 3;
  const base = opts.opacity ?? 0.42;
  const material = new THREE.ShaderMaterial({
    vertexShader: STEAM_VERT,
    fragmentShader: STEAM_FRAG,
    uniforms: { uTime: { value: 0 }, uRise: { value: opts.rise ?? 7 }, uTint: { value: new THREE.Color(opts.tint ?? 0xffffff) }, uOpacity: { value: base } },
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
  mesh.name = "ashcrown-steam";
  const day = new THREE.Color(opts.tint ?? 0xffffff);
  const night = day.clone().multiply(new THREE.Color(0.55, 0.6, 0.8));
  const update = (time: number) => {
    material.uniforms.uTime.value = time;
    const n = nightness();
    material.uniforms.uTint.value.copy(day).lerp(night, n);
    material.uniforms.uOpacity.value = base - 0.1 * n;
  };
  return { mesh, material, geometry, update, dispose: () => (geometry.dispose(), material.dispose(), quad.dispose()) };
}
