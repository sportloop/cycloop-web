import * as THREE from "three";
import { Batch, C, G, beamMat, glow, mesh, part, parts, phase, rockGeo, rockMat, sheetMat, v3 } from "./landmarks-kit";
import type { PropDefinition } from "./types";

/**
 * Hero landmarks: one-off, chunky silhouettes that orient the rider around
 * the island. Static parts are merged per material (see landmarks-kit);
 * moving parts are named children driven by `animate`.
 */

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Shared little builders

/** Faceted rock pile; returns its approximate top height. */
function rockPile(b: Batch, rng: () => number, count: number, spread: number, size: number, hex?: string, oz = 0) {
  let top = 0;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + rng() * 0.6;
    const d = i === 0 ? 0 : spread * (0.45 + rng() * 0.55);
    const r = size * (i === 0 ? 1 : 0.5 + rng() * 0.45);
    const squash = 0.55 + rng() * 0.3;
    b.add(rockGeo(rng, r, squash), rockMat(hex), Math.cos(a) * d, 0, Math.sin(a) * d + oz, 0, rng() * TAU, 0);
    top = Math.max(top, r * squash * 1.3);
  }
  return top;
}

/** Round toon bush made of 3 blobs. */
function bush(b: Batch, x: number, y: number, z: number, s = 1) {
  b.add(G.sphere(0.6, 8, 6), C.green(), x, y + 0.45 * s, z, 0, 0, 0, s);
  b.add(G.sphere(0.45, 8, 6), C.greenDark(), x + 0.5 * s, y + 0.35 * s, z + 0.2 * s, 0, 0, 0, s);
  b.add(G.sphere(0.4, 8, 6), C.green(), x - 0.45 * s, y + 0.3 * s, z - 0.15 * s, 0, 0, 0, s);
}

/** Waving flag: unique plane geometry whose vertices are displaced in animate. */
function makeFlag(w: number, h: number, hex: string, name: string) {
  const geo = new THREE.PlaneGeometry(w, h, 8, 3);
  geo.translate(w / 2, 0, 0);
  geo.userData.base = Float32Array.from(geo.attributes.position.array as Float32Array);
  const m = mesh(geo, sheetMat(hex), 0, 0, 0, name);
  m.castShadow = false;
  return m;
}

function waveFlag(flag: THREE.Object3D | null, t: number, amp = 0.18) {
  if (!flag) return;
  const geo = (flag as THREE.Mesh).geometry;
  const base = geo.userData.base as Float32Array;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = base[i * 3];
    pos.setZ(i, Math.sin(x * 2.2 - t * 5) * amp * x + Math.sin(x * 4.1 - t * 7.3) * 0.04 * x);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/** Arched door / window on a +Z facing wall. */
function arch(b: Batch, mat: THREE.Material, x: number, y: number, z: number, w: number, h: number, ry = 0) {
  b.add(G.box(w, h - w / 2, 0.12), mat, x, y + (h - w / 2) / 2, z, 0, ry, 0);
  // Rounded top
  b.add(G.disc(w / 2, 0.12, 12), mat, x, y + h - w / 2, z, 0, ry, 0);
}

// ---------------------------------------------------------------------------
// SUMMIT: hilltop chapel with bell tower

function buildChapel(rng: () => number) {
  const root = new THREE.Group();
  const b = new Batch();
  const W = 5;
  const L = 8;
  const H = 4;
  // Foundation plinth (sinks into slope)
  b.add(G.box(W + 1.2, 0.8, L + 1.2), C.stoneDark(), 0, 0, 0);
  b.add(G.box(1.8, 0.3, 1.2), C.stone(), 0, 0.15, L / 2 + 1.2);
  // Nave
  b.add(G.box(W, H, L), C.whitewash(), 0, 0.4 + H / 2, 0);
  b.add(G.gable(W + 0.7, 2.4, L + 0.6), C.terracotta(), 0, 0.4 + H, 0);
  // Front gable wall infill (whitewashed triangle under the eaves)
  b.add(G.gable(W, 2.0, 0.1), C.whitewash(), 0, 0.4 + H, L / 2 + 0.33);
  // Door + rose window + steps
  arch(b, C.woodDark(), 0, 0.4, L / 2 + 0.02, 1.4, 2.6);
  b.add(G.disc(0.5, 0.14, 16), C.sky(), 0, 0.4 + H + 0.75, L / 2 + 0.4);
  b.add(G.torus(0.52, 0.08, 4, 16), C.ochre(), 0, 0.4 + H + 0.75, L / 2 + 0.47);
  // Side windows (arched, sky blue)
  for (const s of [-1, 1]) {
    for (const z of [-2.2, 0.6]) {
      arch(b, C.sky(), s * (W / 2 + 0.02), 1.8, z, 0.7, 1.6, Math.PI / 2);
    }
    // Buttresses
    for (const z of [-L / 2 + 0.3, -0.8, L / 2 - 0.3]) b.add(G.box(0.5, 2.4, 0.6), C.whitewash(), s * (W / 2 + 0.2), 1.6, z);
  }
  // Apse at the back
  b.add(G.cyl(2, 2, H + 0.2, 14), C.whitewash(), 0, -0.4 + (H + 0.2) / 2, -L / 2);
  b.add(G.dome(2.25, 14, 4), C.terracotta(), 0, 0.4 + H - 0.6, -L / 2);

  // Bell tower, front-right
  const tx = W / 2 + 1.1;
  const tz = L / 2 - 1.3;
  const TH = 8.5;
  b.add(G.box(2.4, TH + 0.8, 2.4), C.whitewash(), tx, (TH + 0.8) / 2 - 0.4, tz);
  b.add(G.box(2.7, 0.3, 2.7), C.stone(), tx, 0.4 + TH, tz);
  arch(b, C.sky(), tx, 4.5, tz + 1.22, 0.5, 1.1);
  // Belfry posts
  const by = 0.4 + TH + 0.15;
  for (const [px, pz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    b.add(G.box(0.4, 2.2, 0.4), C.whitewash(), tx + px * 1.0, by + 1.1, tz + pz * 1.0);
  }
  b.add(G.box(2.7, 0.3, 2.7), C.stone(), tx, by + 2.35, tz);
  b.add(G.pyramid(2.9, 2.6), C.terracotta(), tx, by + 2.5 + 1.3, tz);
  // Cross
  b.add(G.box(0.12, 1.1, 0.12), C.gold(), tx, by + 5.3, tz);
  b.add(G.box(0.6, 0.12, 0.12), C.gold(), tx, by + 5.5, tz);
  // Bell axle
  b.add(G.box(2.0, 0.12, 0.12), C.woodDark(), tx, by + 1.9, tz);
  // Cypress tree and bushes for charm
  b.add(G.cone(0.6, 4.5, 8), C.greenDark(), -W / 2 - 1.1, 2.25, L / 2 - 0.4);
  b.add(G.cone(0.5, 3.6, 8), C.greenDark(), -W / 2 - 1.0, 1.8, -L / 2 + 0.6);
  bush(b, -W / 2 - 0.8, 0.2, -1.5, 0.9);
  bush(b, W / 2 + 0.7, 0.2, -2.6, 0.8);
  b.build(root);

  // Swinging bell
  const bell = new THREE.Group();
  bell.name = "bell";
  bell.position.set(tx, by + 1.9, tz);
  const bb = new Batch();
  const lathe = new THREE.LatheGeometry(
    [v3(0.05, 0, 0), v3(0.25, -0.05, 0), v3(0.35, -0.3, 0), v3(0.42, -0.65, 0), v3(0.55, -0.85, 0), v3(0.0, -0.85, 0)].map(
      (p) => new THREE.Vector2(p.x, p.y)
    ),
    12
  );
  bb.add(lathe, C.gold());
  bb.add(G.sphere(0.1, 6, 4), C.iron(), 0, -0.85, 0);
  bb.build(bell);
  root.add(bell);
  void rng;
  return root;
}

// ---------------------------------------------------------------------------
// SUMMIT: viewpoint with coin telescope + flag

function buildViewpoint(rng: () => number) {
  const root = new THREE.Group();
  const b = new Batch();
  // Round paved terrace
  b.add(G.cyl(3.2, 3.4, 0.7, 20), C.stone(), 0, 0, 0);
  b.add(G.cyl(3.0, 3.0, 0.1, 20), C.cream(), 0, 0.38, 0);
  // Parapet on the view (+Z) side: stone blocks on an arc
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI * (0.1 + (0.8 * i) / 8);
    b.add(G.box(1.1, 0.7 + rng() * 0.1, 0.45), C.stoneDark(), Math.cos(a) * 3.0, 0.75, Math.sin(a) * 3.0, 0, -a + Math.PI / 2, 0);
  }
  // Coin telescope (teal, chunky)
  const tx = 0.8;
  const tz = 1.6;
  b.add(G.cyl(0.35, 0.45, 0.2, 10), C.iron(), tx, 0.5, tz);
  b.add(G.cyl(0.12, 0.16, 1.1, 8), C.teal(), tx, 1.0, tz);
  b.add(G.box(0.3, 0.3, 0.3), C.teal(), tx, 1.62, tz);
  b.add(G.box(0.2, 0.12, 0.05), C.gold(), tx, 1.65, tz - 0.17);
  b.add(G.cyl(0.2, 0.26, 0.9, 10), C.teal(), tx, 1.95, tz + 0.05, -Math.PI / 2 + 0.25, 0, 0);
  b.add(G.cyl(0.29, 0.29, 0.1, 12), C.iron(), tx, 2.06, tz + 0.48, -Math.PI / 2 + 0.25, 0, 0);
  b.add(G.cyl(0.12, 0.1, 0.25, 8), C.iron(), tx, 1.85, tz - 0.45, -Math.PI / 2 + 0.25, 0, 0);
  // Bench
  b.add(G.box(1.8, 0.1, 0.5), C.wood(), -1.3, 0.9, 1.4);
  b.add(G.box(1.8, 0.45, 0.08), C.wood(), -1.3, 1.25, 1.15);
  for (const s of [-1, 1]) b.add(G.box(0.1, 0.5, 0.45), C.iron(), -1.3 + s * 0.75, 0.65, 1.4);
  // Signpost with arrows
  b.add(G.box(0.15, 2.4, 0.15), C.woodDark(), -2.0, 1.6, -0.8);
  b.add(G.box(1.2, 0.3, 0.06), C.yellow(), -1.6, 2.45, -0.8, 0, 0.3, 0);
  b.add(G.box(1.0, 0.3, 0.06), C.red(), -2.4, 2.0, -0.8, 0, -0.5, 0);
  // Flagpole
  b.add(G.cyl(0.06, 0.09, 7, 8), C.white(), 1.8, 0.4 + 3.5, -1.2);
  b.add(G.sphere(0.14, 8, 6), C.gold(), 1.8, 7.45, -1.2);
  b.add(G.cyl(0.3, 0.4, 0.3, 10), C.stoneDark(), 1.8, 0.55, -1.2);
  bush(b, -2.2, 0.35, -2.0, 0.7);
  b.build(root);

  const flag = makeFlag(2.4, 1.5, "#2d8fd0", "flag");
  flag.position.set(1.86, 6.5, -1.2);
  root.add(flag);
  // Sun disc stitched on the flag (moves with it rigidly — a separate small flag)
  const pennant = makeFlag(1.2, 0.5, "#f4cf3a", "flag2");
  pennant.position.set(1.86, 5.5, -1.2);
  root.add(pennant);
  return root;
}

// ---------------------------------------------------------------------------
// SUMMIT: KOM cairn + podium + polka-dot banner

function buildKom(rng: () => number) {
  const root = new THREE.Group();
  const b = new Batch();
  // Cairn: stacked flat stones
  let y = -0.2;
  const cx = -2.6;
  const cz = -1.2;
  for (let i = 0; i < 7; i++) {
    const r = 1.1 - i * 0.13;
    const g = rockGeo(rng, r, 0.45);
    b.add(g, rockMat("#a49a8a"), cx + (rng() - 0.5) * 0.2, y, cz + (rng() - 0.5) * 0.2, 0, rng() * TAU, 0);
    y += r * 0.55;
  }
  // Polka-dot cap stone & little flag
  b.add(G.sphere(0.35, 10, 8), C.white(), cx, y + 0.2, cz);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU;
    b.add(G.sphere(0.1, 6, 4), C.red(), cx + Math.cos(a) * 0.3, y + 0.25, cz + Math.sin(a) * 0.3);
  }
  // Podium: 2 – 1 – 3
  const steps: [number, number, THREE.Material][] = [
    [-1.1, 0.8, C.silver()],
    [0, 1.2, C.gold()],
    [1.1, 0.55, C.bronze()],
  ];
  for (const [x, h, band] of steps) {
    b.add(G.box(1.1, h + 0.3, 1.1), C.white(), x, (h + 0.3) / 2 - 0.3, 0.6);
    b.add(G.box(1.14, 0.18, 1.14), band, x, h - 0.1, 0.6);
    // Red dots on the front face
    b.add(G.cyl(0.14, 0.14, 0.05, 10), C.red(), x - 0.25, h * 0.45, 1.16, Math.PI / 2);
    b.add(G.cyl(0.1, 0.1, 0.05, 10), C.red(), x + 0.28, h * 0.25, 1.16, Math.PI / 2);
  }
  // Banner arch behind the podium (polka dot = King of the Mountains)
  for (const s of [-1, 1]) {
    b.add(G.cyl(0.1, 0.12, 4.4, 8), C.white(), s * 2.4, 2.0, -0.6);
    b.add(G.sphere(0.17, 8, 6), C.red(), s * 2.4, 4.25, -0.6);
  }
  b.add(G.box(4.6, 1.1, 0.12), C.white(), 0, 3.5, -0.6);
  for (let i = 0; i < 14; i++) {
    const x = -2.0 + (i % 7) * 0.66 + (i >= 7 ? 0.33 : 0);
    const yy = i >= 7 ? 3.25 : 3.75;
    b.add(G.cyl(0.15, 0.15, 0.16, 10), C.red(), x, yy, -0.6, Math.PI / 2);
  }
  // Ground-staked pennants
  for (let i = 0; i < 4; i++) {
    const x = -1.8 + i * 1.2;
    b.add(G.cone(0.2, 0.5, 4), i % 2 ? C.red() : C.white(), x, 4.6, -0.6, Math.PI, 0, 0);
  }
  b.build(root);
  return root;
}

// ---------------------------------------------------------------------------
// HILLSIDE: ruined watchtower on a crag

function buildRuin(rng: () => number) {
  const root = new THREE.Group();
  const b = new Batch();
  // Crag
  rockPile(b, rng, 6, 3.6, 2.6, "#8d8478", -1.8);
  const base = 1.2;
  // Tower
  const R = 2.4;
  const TH = 9;
  b.add(G.cyl(R, R + 0.3, base + TH + 0.3, 16), C.stone(), 0, (base + TH - 0.3) / 2, 0);
  b.add(G.cyl(R + 0.35, R + 0.35, 0.4, 16), C.stoneDark(), 0, base + TH - 0.2, 0);
  // Crenellations with gaps (ruined)
  const n = 12;
  for (let i = 0; i < n; i++) {
    if (i % 2 === 1) continue;
    if (rng() < 0.3) continue;
    const a = (i / n) * TAU;
    const h = 0.6 + rng() * 0.6;
    b.add(G.box(1.0, h, 0.6), C.stone(), Math.cos(a) * (R + 0.05), base + TH + h / 2, Math.sin(a) * (R + 0.05), 0, -a + Math.PI / 2, 0);
  }
  // Arrow slits
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    const yy = base + 3 + (i % 2) * 3;
    b.add(G.box(0.25, 1.1, 0.2), C.black(), Math.cos(a) * (R + 0.08), yy, Math.sin(a) * (R + 0.08), 0, -a + Math.PI / 2, 0);
  }
  // Door
  arch(b, C.woodDark(), 0, base, R + 0.2, 1.1, 2.0);
  // Stone stairs up the crag to the door
  for (let i = 0; i < 3; i++) b.add(G.box(1.4, base - i * 0.4, 0.7), C.stoneDark(), 0, (base - i * 0.4) / 2, R + 0.5 + i * 0.6);
  // Broken curtain wall stepping down to one side
  const heights = [5, 4.2, 3.1, 2.4, 1.2];
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i] * (0.85 + rng() * 0.25);
    b.add(G.box(1.2, h, 0.9), C.stone(), -R - 0.4 - i * 1.15, base * 0.6 + h / 2 - 0.4, -0.6 - i * 0.35, 0, 0.3, 0);
  }
  // Fallen blocks
  for (let i = 0; i < 5; i++) {
    b.add(G.box(0.7, 0.5, 0.6), C.stone(), 2.5 + rng() * 2.5, 0.25, -1.5 + rng() * 3, rng(), rng() * TAU, rng() * 0.3);
  }
  // Ivy patches
  for (let i = 0; i < 5; i++) {
    const a = rng() * TAU;
    b.add(G.sphere(0.8, 8, 6), C.greenDark(), Math.cos(a) * R, base + 1 + rng() * 6, Math.sin(a) * R, 0, 0, 0, 1, 1.3, 0.4);
  }
  bush(b, 3.2, 0.5, 2.6, 1.2);
  bush(b, -3.5, 0.6, 2.4, 1.0);
  // Crow-tree: a gnarled pine on the crag
  b.strut(v3(3.0, 1.2, -2.6), v3(3.8, 5.2, -3.2), 0.22, C.woodDark(), 6, 0.12);
  b.add(G.sphere(1.3, 10, 6), C.greenDark(), 4.0, 5.6, -3.3, 0, 0, 0, 1.5, 0.5, 1.2);
  b.build(root);
  return root;
}

// ---------------------------------------------------------------------------
// HILLSIDE: red & white radio mast with guy wires

function buildMast(rng: () => number) {
  const root = new THREE.Group();
  const b = new Batch();
  const sections = 8;
  const SH = 4;
  const R = 0.75;
  const legs = [0, 1, 2].map((i) => (i / 3) * TAU + Math.PI / 2);
  const corner = (i: number, y: number) => v3(Math.cos(legs[i % 3]) * R, y, Math.sin(legs[i % 3]) * R);
  for (let s = 0; s < sections; s++) {
    const m = s % 2 === 0 ? C.red() : C.white();
    const y0 = s * SH;
    const y1 = y0 + SH;
    for (let i = 0; i < 3; i++) {
      b.strut(corner(i, y0), corner(i, y1), 0.09, m, 6);
      b.strut(corner(i, y0 + 0.05), corner(i + 1, y1 - 0.05), 0.04, m, 4);
      b.strut(corner(i, y1), corner(i + 1, y1), 0.05, m, 4);
    }
  }
  const top = sections * SH;
  // Top antenna spike + beacon housing
  b.strut(v3(0, top, 0), v3(0, top + 4, 0), 0.08, C.red(), 6, 0.04);
  b.add(G.cyl(0.9, 0.9, 0.15, 3), C.iron(), 0, top + 0.1, 0);
  // Dish antennas
  for (const [y, a] of [
    [14, 0.6],
    [22, 2.8],
  ]) {
    const dx = Math.cos(a) * (R + 0.5);
    const dz = Math.sin(a) * (R + 0.5);
    const dish = new THREE.Mesh(G.dome(0.8, 12, 4), C.white());
    dish.position.set(dx, y, dz);
    dish.lookAt(dx * 3, y, dz * 3);
    dish.rotateX(-Math.PI / 2);
    dish.updateMatrix();
    b.addMatrix(G.dome(0.8, 12, 4), C.white(), dish.matrix);
  }
  // Guy wires to three anchor blocks
  const anchorR = 9.5;
  for (let i = 0; i < 3; i++) {
    const a = legs[i] + Math.PI / 3;
    const ax = Math.cos(a) * anchorR;
    const az = Math.sin(a) * anchorR;
    b.add(G.box(0.9, 0.6, 0.9), C.stoneDark(), ax, 0.0, az);
    for (const h of [12, 24]) {
      b.strut(v3(ax, 0.3, az), v3(Math.cos(a) * 0.4, h, Math.sin(a) * 0.4), 0.025, C.ironFine(), 3);
    }
  }
  // Concrete pad and equipment hut
  b.add(G.box(3, 0.6, 3), C.stoneDark(), 0, 0, 0);
  b.add(G.box(2.6, 2.4, 2.0), C.cream(), 2.6, 1.0, 1.8);
  b.add(G.box(2.9, 0.25, 2.3), C.teal(), 2.6, 2.3, 1.8);
  b.add(G.box(0.8, 1.6, 0.06), C.teal(), 2.6, 0.9, 2.82);
  b.add(G.box(0.5, 0.4, 0.06), glow("#ffe9a6"), 3.5, 1.5, 2.82);
  void rng;
  b.build(root);

  const beacon = mesh(G.sphere(0.35, 10, 8), glow("#ff3b2f"), 0, top + 4.1, 0, "beacon");
  root.add(beacon);
  const beacon2 = mesh(G.sphere(0.25, 8, 6), glow("#ff3b2f"), 0, top * 0.5 + 0.1, R + 0.15, "beacon2");
  root.add(beacon2);
  return root;
}

// ---------------------------------------------------------------------------
// HARBOUR: striped lighthouse on rocks with rotating lamp

function buildLighthouse(rng: () => number) {
  const root = new THREE.Group();
  const b = new Batch();
  rockPile(b, rng, 7, 3.6, 2.6, "#867c70");
  const base = 1.4;
  b.add(G.cyl(3.0, 3.2, base + 0.8, 18), C.stone(), 0, (base + 0.8) / 2, 0);
  // Striped tapered tower
  const bands = 6;
  const BH = 2.3;
  const r0 = 2.2;
  const r1 = 1.45;
  const y0 = base + 0.8;
  for (let i = 0; i < bands; i++) {
    const rb = r0 + ((r1 - r0) * i) / bands;
    const rt = r0 + ((r1 - r0) * (i + 1)) / bands;
    b.add(G.cyl(rt, rb, BH, 16, true), i % 2 === 0 ? C.white() : C.red(), 0, y0 + BH * (i + 0.5), 0);
  }
  const topY = y0 + bands * BH;
  // Windows spiralling up + door
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 2 + i * 1.1;
    const yy = y0 + 3 + i * 2.7;
    const r = r0 + ((r1 - r0) * (yy - y0)) / (bands * BH);
    b.add(G.box(0.45, 0.7, 0.2), glow("#ffe39a"), Math.cos(a) * r, yy, Math.sin(a) * r, 0, -a + Math.PI / 2, 0);
  }
  arch(b, C.navy(), 0, y0, r0 + 0.05, 1.0, 1.9);
  // Gallery deck + railing
  b.add(G.cyl(2.3, 1.6, 0.5, 18), C.iron(), 0, topY + 0.25, 0);
  b.add(G.torus(2.15, 0.06, 4, 24), C.iron(), 0, topY + 1.4, 0, Math.PI / 2);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    b.add(G.box(0.08, 0.9, 0.08), C.iron(), Math.cos(a) * 2.15, topY + 0.95, Math.sin(a) * 2.15);
  }
  // Lantern room
  b.add(G.cyl(1.25, 1.25, 0.5, 12), C.red(), 0, topY + 0.75, 0);
  b.add(G.cyl(1.15, 1.15, 1.9, 12, true), glow("#fff2b3"), 0, topY + 1.95, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    b.add(G.box(0.1, 1.9, 0.1), C.iron(), Math.cos(a) * 1.18, topY + 1.95, Math.sin(a) * 1.18);
  }
  b.add(G.cone(1.5, 1.4, 12), C.red(), 0, topY + 3.6, 0);
  b.add(G.sphere(0.25, 8, 6), C.iron(), 0, topY + 4.4, 0);
  b.add(G.box(0.05, 1.0, 0.05), C.iron(), 0, topY + 4.9, 0);
  b.add(G.box(0.6, 0.2, 0.04), C.iron(), 0.25, topY + 5.2, 0);
  // Small keeper's hut on the rocks
  b.add(G.box(2.4, 3.0, 1.8), C.white(), -3.4, 1.5, -2.0);
  b.add(G.gable(2.7, 1.0, 2.0), C.red(), -3.4, 3.0, -2.0, 0, Math.PI / 2, 0);
  b.add(G.box(0.5, 0.5, 0.06), glow("#ffe39a"), -3.4, 2.1, -1.08);
  b.build(root);

  // Rotating lamp: bright core + two translucent beams
  const lamp = new THREE.Group();
  lamp.name = "lamp";
  lamp.position.set(0, topY + 1.95, 0);
  const core = mesh(G.sphere(0.5, 10, 8), glow("#fffbe0"));
  lamp.add(core);
  for (const s of [-1, 1]) {
    const beam = new THREE.Mesh(G.cone(1.4, 14, 12), beamMat());
    beam.rotation.z = (s * Math.PI) / 2;
    beam.position.x = s * 7.2;
    beam.renderOrder = 2;
    lamp.add(beam);
  }
  root.add(lamp);
  return root;
}

// ---------------------------------------------------------------------------
// HARBOUR: clock tower

function buildClockTower(rng: () => number) {
  const root = new THREE.Group();
  const b = new Batch();
  const W = 3;
  const H = 11;
  b.add(G.box(W + 0.8, 1.6, W + 0.8), C.stoneDark(), 0, 0.4, 0);
  b.add(G.box(W, H, W), C.ochre(), 0, 1.2 + H / 2, 0);
  // Quoins (stone corners)
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    for (let i = 0; i < 9; i++) {
      const w = i % 2 ? 0.5 : 0.7;
      b.add(G.box(w, 0.5, w), C.cream(), sx * (W / 2 - w / 2 + 0.04), 1.6 + i * 1.15, sz * (W / 2 - w / 2 + 0.04));
    }
  }
  // Door & windows on all sides
  arch(b, C.woodDark(), 0, 1.2, W / 2 + 0.01, 1.2, 2.4);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const nx = Math.sin(a);
    const nz = Math.cos(a);
    arch(b, C.sky(), nx * (W / 2 + 0.01), 5.5, nz * (W / 2 + 0.01), 0.6, 1.4, a);
  }
  // Cornice under clock stage
  const cy = 1.2 + H;
  b.add(G.box(W + 0.5, 0.35, W + 0.5), C.cream(), 0, cy - 3.0, 0);
  b.add(G.box(W + 0.6, 0.4, W + 0.6), C.cream(), 0, cy + 0.2, 0);
  // Clock faces
  const faceY = cy - 1.5;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const nx = Math.sin(a);
    const nz = Math.cos(a);
    const d = W / 2 + 0.06;
    b.add(G.disc(1.05, 0.12, 20), C.cream(), nx * d, faceY, nz * d, 0, a, 0);
    b.add(G.torus(1.05, 0.1, 4, 20), C.gold(), nx * (d + 0.06), faceY, nz * (d + 0.06), 0, a, 0);
    // Hour ticks
    for (let k = 0; k < 12; k++) {
      const t = (k / 12) * TAU;
      const lx = Math.cos(t) * 0.82;
      const ly = Math.sin(t) * 0.82;
      const tx = nx * (d + 0.07) + Math.cos(a) * lx;
      const tz = nz * (d + 0.07) - Math.sin(a) * lx;
      b.add(G.box(0.08, k % 3 === 0 ? 0.22 : 0.12, 0.03), C.black(), tx, faceY + ly, tz, 0, a, -t + Math.PI / 2);
    }
  }
  // Open belfry with bell, then roof
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    b.add(G.box(0.45, 2.2, 0.45), C.ochre(), sx * 1.25, cy + 1.5, sz * 1.25);
  }
  b.add(G.box(W + 0.6, 0.35, W + 0.6), C.cream(), 0, cy + 2.75, 0);
  b.add(G.pyramid(W + 0.9, 3.2), C.teal(), 0, cy + 2.9 + 1.6, 0);
  b.add(G.sphere(0.2, 8, 6), C.gold(), 0, cy + 6.6, 0);
  // Weather vane
  b.add(G.box(0.06, 1.2, 0.06), C.iron(), 0, cy + 7.1, 0);
  b.add(G.cone(0.15, 0.4, 4), C.iron(), 0.5, cy + 7.3, 0, 0, 0, -Math.PI / 2);
  b.add(G.box(0.8, 0.05, 0.05), C.iron(), 0.1, cy + 7.3, 0);
  b.add(G.box(0.3, 0.3, 0.03), C.iron(), -0.35, cy + 7.3, 0);
  // Bell
  b.add(G.cyl(0.4, 0.75, 1.0, 12), C.gold(), 0, cy + 1.4, 0);
  // Benches + planters at the base
  for (const s of [-1, 1]) {
    b.add(G.box(0.9, 0.7, 0.9), C.terracotta(), s * 2.6, 0.35, 1.8);
    bush(b, s * 2.6, 0.5, 1.8, 0.6);
  }
  void rng;
  b.build(root);

  // Clock hands (one hour + one minute hand per face)
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const d = W / 2 + 0.2;
    const face = new THREE.Group();
    face.position.set(Math.sin(a) * d, faceY, Math.cos(a) * d);
    face.rotation.y = a;
    const hb = new Batch();
    const hour = new THREE.Group();
    hour.name = `hand-h${i}`;
    hb.add(G.box(0.12, 0.55, 0.04), C.black(), 0, 0.25, 0);
    hb.build(hour, false);
    const min = new THREE.Group();
    min.name = `hand-m${i}`;
    min.position.z = 0.04;
    hb.add(G.box(0.08, 0.85, 0.04), C.black(), 0, 0.38, 0);
    hb.build(min, false);
    face.add(hour, min);
    face.add(mesh(G.sphere(0.1, 6, 4), C.gold(), 0, 0, 0.06));
    root.add(face);
  }
  return root;
}

// ---------------------------------------------------------------------------
// HARBOUR: ferris wheel

const GONDOLAS = 12;
const WHEEL_R = 8.5;
const HUB_Y = 11;

function buildFerris(rng: () => number) {
  const root = new THREE.Group();
  const b = new Batch();
  // Platform and ticket booth
  b.add(G.box(8, 0.6, 5), C.stone(), 0, 0, 0);
  b.add(G.box(3.2, 0.3, 2.2), C.wood(), 0, 0.45, 2.0);
  b.add(G.box(1.6, 2.2, 1.4), C.cream(), 5.4, 1.1, 2.6);
  b.add(G.pyramid(2.0, 1.2), C.red(), 5.4, 2.8, 2.6);
  b.add(G.box(0.9, 0.6, 0.06), glow("#ffe39a"), 5.4, 1.4, 3.31);
  // A-frame supports on both sides of the wheel
  for (const sz of [-1, 1]) {
    const z = sz * 1.3;
    const hub = v3(0, HUB_Y, z);
    b.strut(v3(-4.6, 0, z + sz * 1.0), hub, 0.28, C.white(), 8, 0.2);
    b.strut(v3(4.6, 0, z + sz * 1.0), hub, 0.28, C.white(), 8, 0.2);
    b.strut(v3(-2.6, 5, z + sz * 0.5), v3(2.6, 5, z + sz * 0.5), 0.14, C.white(), 6);
    b.add(G.box(1.0, 0.4, 1.0), C.stoneDark(), -4.6, 0.2, z + sz * 1.0);
    b.add(G.box(1.0, 0.4, 1.0), C.stoneDark(), 4.6, 0.2, z + sz * 1.0);
  }
  b.add(G.disc(0.35, 3.2, 10), C.iron(), 0, HUB_Y, 0);
  b.build(root);

  // Rotating wheel
  const wheel = new THREE.Group();
  wheel.name = "wheel";
  wheel.position.set(0, HUB_Y, 0);
  const w = new Batch();
  const pastel = [C.red(), C.yellow(), C.teal(), C.orange(), C.sky(), C.green()];
  for (const z of [-0.8, 0.8]) {
    w.add(G.torus(WHEEL_R, 0.16, 5, 40), C.white(), 0, 0, z);
    w.add(G.torus(WHEEL_R * 0.55, 0.1, 4, 28), C.red(), 0, 0, z);
    w.add(G.disc(0.8, 0.3, 12), C.red(), 0, 0, z);
  }
  for (let i = 0; i < GONDOLAS; i++) {
    const a = (i / GONDOLAS) * TAU;
    const p = v3(Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, 0);
    for (const z of [-0.8, 0.8]) {
      w.strut(v3(0, 0, z), v3(p.x, p.y, z), 0.06, C.white(), 4);
    }
    w.strut(v3(p.x, p.y, -0.85), v3(p.x, p.y, 0.85), 0.07, C.iron(), 4);
    // Bulbs on rim
    w.add(G.sphere(0.16, 6, 4), glow("#fff1a8"), Math.cos(a + TAU / GONDOLAS / 2) * WHEEL_R, Math.sin(a + TAU / GONDOLAS / 2) * WHEEL_R, 0.98);
  }
  w.build(wheel);
  // Gondolas hang from each rim point and counter-rotate to stay upright.
  for (let i = 0; i < GONDOLAS; i++) {
    const a = (i / GONDOLAS) * TAU;
    const g = new THREE.Group();
    g.name = `gondola${i}`;
    g.position.set(Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, 0);
    const gb = new Batch();
    const col = pastel[i % pastel.length];
    gb.add(G.box(0.08, 0.6, 0.08), C.iron(), 0, -0.3, 0);
    gb.add(G.cyl(0.7, 0.8, 0.9, 8), col, 0, -1.2, 0);
    gb.add(G.cyl(0.72, 0.72, 0.5, 8, true), glow("#cfe8ff"), 0, -1.55 + 0.6, 0);
    gb.add(G.cone(0.95, 0.5, 8), col, 0, -0.45, 0);
    gb.add(G.cyl(0.8, 0.6, 0.35, 8), C.white(), 0, -1.8, 0);
    gb.build(g);
    wheel.add(g);
  }
  root.add(wheel);
  void rng;
  return root;
}

// ---------------------------------------------------------------------------
// WATER: little two-masted sailing ship at anchor

function hullShape(len: number, beam: number) {
  const s = new THREE.Shape();
  const h = len / 2;
  const bw = beam / 2;
  s.moveTo(-bw * 0.8, -h);
  s.lineTo(bw * 0.8, -h);
  s.quadraticCurveTo(bw * 1.05, -h * 0.4, bw, 0);
  s.quadraticCurveTo(bw * 0.9, h * 0.6, 0, h);
  s.quadraticCurveTo(-bw * 0.9, h * 0.6, -bw, 0);
  s.quadraticCurveTo(-bw * 1.05, -h * 0.4, -bw * 0.8, -h);
  return s;
}

/** Shape in XY, extruded along Z, rotated so shape-Y becomes +Z (bow) and extrusion goes up. */
function hullSlab(len: number, beam: number, depth: number) {
  const g = new THREE.ExtrudeGeometry(hullShape(len, beam), { depth, bevelEnabled: false, curveSegments: 6 });
  g.rotateX(Math.PI / 2);
  g.translate(0, depth, 0);
  return g;
}

function buildShip(rng: () => number) {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  hull.name = "ship";
  root.add(hull);
  const b = new Batch();
  const L = 13;
  const B = 3.8;
  b.add(hullSlab(L * 0.92, B * 0.86, 0.8), C.red(), 0, -0.4, 0);
  b.add(hullSlab(L, B, 1.5), C.navy(), 0, 0.4, 0);
  b.add(hullSlab(L * 1.01, B * 1.02, 0.18), C.white(), 0, 1.9, 0);
  b.add(hullSlab(L * 0.94, B * 0.9, 0.1), C.wood(), 0, 1.85, 0);
  // Portholes (both sides)
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const z = -3.5 + i * 2.0;
      b.add(G.cyl(0.18, 0.18, 0.1, 10), glow("#ffe39a"), s * (B / 2 - 0.02 - Math.abs(z) * 0.03), 1.15, z, 0, 0, Math.PI / 2);
    }
  }
  // Stern cabin
  b.add(G.box(2.4, 1.4, 2.6), C.white(), 0, 2.6, -4.2);
  b.add(G.box(2.7, 0.2, 2.9), C.wood(), 0, 3.4, -4.2);
  for (const s of [-1, 1]) b.add(G.box(0.06, 0.5, 1.6), glow("#ffe39a"), s * 1.21, 2.7, -4.2);
  b.add(G.box(1.4, 0.5, 0.06), glow("#ffe39a"), 0, 2.7, -2.89);
  // Bowsprit
  b.strut(v3(0, 2.1, 5.6), v3(0, 2.8, 9.0), 0.1, C.woodDark(), 6);
  // Masts
  const masts: [number, number][] = [
    [2.0, 11],
    [-1.8, 9.5],
  ];
  for (const [z, h] of masts) {
    b.add(G.cyl(0.12, 0.18, h, 8), C.woodDark(), 0, 1.9 + h / 2, z);
    b.add(G.disc(0.08, 4.2, 6), C.woodDark(), 0, 3.6, z - 2.0);
    b.add(G.cyl(0.35, 0.35, 0.3, 8), C.woodDark(), 0, 1.9 + h * 0.8, z);
    // Rigging down to the rails
    for (const s of [-1, 1]) b.strut(v3(0, 1.9 + h - 0.3, z), v3(s * B * 0.48, 2.0, z - 0.6), 0.02, C.ironFine(), 3);
  }
  // Forestay from front mast to bowsprit tip
  b.strut(v3(0, 1.9 + 11 - 0.3, 2.0), v3(0, 2.8, 9.0), 0.025, C.ironFine(), 3);
  // Lifebuoys on the cabin
  for (const s of [-1, 1]) b.add(G.torus(0.3, 0.09, 6, 12), C.orange(), s * 1.24, 2.6, -3.4, 0, Math.PI / 2, 0);
  // Anchor chain
  b.strut(v3(1.4, 1.9, 5.2), v3(2.4, -0.4, 7.4), 0.05, C.iron(), 4);
  b.build(hull);

  // Sails (curved sheets, slightly bellied) — merged into the hull group
  const sb = new Batch();
  for (const [z, h] of masts) {
    const sailH = h * 0.72;
    const sail = new THREE.CylinderGeometry(5, 5, sailH, 10, 1, true, -0.42, 0.84);
    // Belly the sheet out sideways (+X): cylinder segment faces +Z by default; rotate so it spans along Z.
    sb.add(sail, sheetMat("#fff7e6"), 4.7, 3.7 + sailH / 2, z - 2.0 + 0.1, 0, -Math.PI / 2, 0);
  }
  // Jib: triangle from foremast to bowsprit
  const jib = new THREE.BufferGeometry();
  jib.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([0, 2.8, 2.4, 0, 11.6, 2.25, 0, 2.9, 8.6], 3)
  );
  jib.computeVertexNormals();
  sb.add(jib, sheetMat("#fff7e6"));
  sb.build(hull, false);
  // Pennant at the top
  const flag = makeFlag(1.6, 0.5, "#d8392f", "flag");
  flag.position.set(0, 1.9 + 11 + 0.1, 2.0);
  flag.rotation.y = Math.PI / 2;
  hull.add(flag);
  void rng;
  return root;
}

// ---------------------------------------------------------------------------
// WATER: navigation buoy cluster

function buildBuoys(rng: () => number) {
  const root = new THREE.Group();
  const spots = [
    { x: 0, z: 0, kind: "light" },
    { x: 2.8, z: 1.4, kind: "can" },
    { x: -2.6, z: 1.8, kind: "cone" },
    { x: 1.2, z: -2.8, kind: "ball" },
    { x: -1.8, z: -2.2, kind: "ball" },
  ];
  spots.forEach((s, i) => {
    const g = new THREE.Group();
    g.name = `buoy${i}`;
    g.position.set(s.x, 0, s.z);
    g.rotation.y = rng() * TAU;
    const b = new Batch();
    if (s.kind === "light") {
      // Big striped channel marker with cage and lamp
      b.add(G.cyl(1.2, 1.0, 1.0, 14), C.red(), 0, 0.1, 0);
      b.add(G.cyl(1.25, 1.25, 0.2, 14), C.white(), 0, 0.6, 0);
      b.add(G.cyl(0.6, 0.9, 1.4, 12), C.red(), 0, 1.4, 0);
      b.add(G.cyl(0.62, 0.62, 0.4, 12), C.white(), 0, 1.6, 0);
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * TAU;
        b.strut(v3(Math.cos(a) * 0.5, 2.1, Math.sin(a) * 0.5), v3(Math.cos(a) * 0.2, 3.6, Math.sin(a) * 0.2), 0.05, C.red(), 4);
      }
      b.add(G.cone(0.6, 0.6, 4), C.red(), 0, 4.2, 0);
      b.add(G.cyl(0.2, 0.2, 0.15, 8), C.iron(), 0, 3.6, 0);
      b.build(g);
      g.add(mesh(G.sphere(0.22, 8, 6), glow("#7dff8a"), 0, 3.8, 0, "buoyLamp"));
    } else if (s.kind === "can") {
      b.add(G.cyl(0.55, 0.55, 1.6, 12), C.green(), 0, 0.5, 0);
      b.add(G.cyl(0.58, 0.58, 0.25, 12), C.white(), 0, 0.9, 0);
      b.add(G.torus(0.6, 0.06, 4, 14), C.iron(), 0, 1.3, 0, Math.PI / 2);
      b.build(g);
    } else if (s.kind === "cone") {
      b.add(G.cyl(0.6, 0.7, 0.8, 12), C.red(), 0, 0.0, 0);
      b.add(G.cone(0.6, 1.4, 12), C.red(), 0, 1.1, 0);
      b.add(G.cyl(0.45, 0.5, 0.25, 12), C.white(), 0, 0.8, 0);
      b.build(g);
    } else {
      b.add(G.sphere(0.55, 12, 8), C.orange(), 0, 0.2, 0);
      b.add(G.torus(0.22, 0.05, 4, 10), C.iron(), 0, 0.82, 0);
      b.build(g);
    }
    root.add(g);
  });
  // Mooring line between two balls
  const lb = new Batch();
  lb.strut(v3(1.2, 0.2, -2.8), v3(-1.8, 0.2, -2.2), 0.04, C.rope(), 4);
  lb.build(root, false);
  return root;
}

// ---------------------------------------------------------------------------
// MEADOW: tethered hot-air balloon

const BALLOON_PROFILE = [
  [0.0, 0],
  [0.9, 0.2],
  [1.8, 1.2],
  [3.2, 3.2],
  [4.3, 5.4],
  [4.6, 7.0],
  [4.3, 8.6],
  [3.3, 10.0],
  [1.8, 10.9],
  [0.0, 11.2],
].map(([x, y]) => new THREE.Vector2(x, y));

function buildBalloon(rng: () => number) {
  const root = new THREE.Group();
  const ground = new Batch();
  // Anchor stake, sandbags, crate
  ground.add(G.cyl(0.18, 0.12, 1.0, 6), C.woodDark(), 0, 0.3, 0);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    ground.add(G.sphere(0.35, 8, 6), C.tan(), Math.cos(a) * 2.6, 0.2, Math.sin(a) * 2.6, 0, rng(), 0, 1, 0.6, 1);
  }
  ground.add(G.box(0.9, 0.7, 0.7), C.wood(), 2.2, 0.35, 1.8, 0, 0.3, 0);
  ground.build(root);

  const sway = new THREE.Group();
  sway.name = "balloon";
  root.add(sway);
  const b = new Batch();
  const BY = 3.6; // basket floor
  // Tether rope from stake to basket
  b.strut(v3(0, 0.8, 0), v3(0, BY, 0), 0.04, C.rope(), 4);
  // Basket
  b.add(G.box(1.6, 1.1, 1.6), C.wicker(), 0, BY + 0.55, 0);
  b.add(G.box(1.75, 0.18, 1.75), C.woodDark(), 0, BY + 1.15, 0);
  // Hanging sandbags on basket
  for (const s of [-1, 1]) b.add(G.sphere(0.2, 6, 4), C.tan(), s * 0.88, BY + 0.6, 0.3, 0, 0, 0, 0.8, 1.2, 0.8);
  // Ropes basket -> envelope skirt
  const EY = BY + 3.2;
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    b.strut(v3(sx * 0.75, BY + 1.2, sz * 0.75), v3(sx * 0.75, EY + 0.25, sz * 0.75), 0.03, C.rope(), 3);
  }
  // Burner frame
  b.add(G.cyl(0.35, 0.35, 0.4, 8), C.iron(), 0, BY + 2.1, 0);
  // Envelope gores, alternating colours
  const gores = 12;
  const colours = [C.red(), C.yellow(), C.red(), C.teal()];
  for (let i = 0; i < gores; i++) {
    const lathe = new THREE.LatheGeometry(BALLOON_PROFILE, 3, (i / gores) * TAU, TAU / gores);
    b.add(lathe, colours[i % colours.length], 0, EY, 0);
  }
  // Belt band around the widest part
  b.add(G.torus(4.62, 0.14, 4, 36), C.white(), 0, EY + 7.0, 0, Math.PI / 2);
  // Skirt between basket ropes and envelope mouth
  b.add(G.cyl(0.9, 1.1, 0.6, 10, true), sheetMat("#f08a2c"), 0, EY - 0.1, 0);
  b.build(sway);
  const flame = mesh(G.cone(0.28, 0.9, 8), glow("#ffb22e"), 0, BY + 2.7, 0, "flame");
  flame.castShadow = false;
  sway.add(flame);
  return root;
}

// ---------------------------------------------------------------------------
// MEADOW: vermilion torii gateway with stone lanterns

function kasagiGeo(span: number, h: number, depth: number) {
  const s = new THREE.Shape();
  const hw = span / 2;
  s.moveTo(-hw, h * 1.6);
  s.quadraticCurveTo(-hw * 0.6, h * 0.1, 0, 0.0);
  s.quadraticCurveTo(hw * 0.6, h * 0.1, hw, h * 1.6);
  s.lineTo(hw, h * 2.4);
  s.quadraticCurveTo(hw * 0.6, h, 0, h);
  s.quadraticCurveTo(-hw * 0.6, h, -hw, h * 2.4);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -depth / 2);
  return g;
}

function buildTorii(rng: () => number) {
  const root = new THREE.Group();
  const b = new Batch();
  const span = 5;
  const PH = 6.2;
  for (const s of [-1, 1]) {
    const x = (s * span) / 2;
    b.add(G.cyl(0.32, 0.38, PH, 12), C.vermilion(), x, PH / 2, 0);
    b.add(G.cyl(0.46, 0.5, 0.6, 12), C.black(), x, 0.3, 0);
    b.add(G.cyl(0.42, 0.42, 0.25, 12), C.stoneDark(), x, -0.05, 0);
  }
  // Nuki tie beam
  b.add(G.box(span + 1.6, 0.4, 0.35), C.vermilion(), 0, PH - 1.4, 0);
  // Gakuzuka centre strut + name plaque
  b.add(G.box(0.3, 1.2, 0.3), C.vermilion(), 0, PH - 0.6, 0);
  b.add(G.box(0.8, 1.0, 0.12), C.black(), 0, PH - 0.65, 0.2);
  b.add(G.box(0.55, 0.75, 0.06), C.gold(), 0, PH - 0.65, 0.27);
  // Shimaki (red) under kasagi (black, upswept)
  b.add(kasagiGeo(span + 2.4, 0.4, 0.6), C.vermilion(), 0, PH, 0);
  b.add(kasagiGeo(span + 3.0, 0.32, 0.75), C.black(), 0, PH + 0.42, 0);
  // Stone lanterns (toro) on both sides in front
  for (const s of [-1, 1]) {
    const x = s * 3.6;
    const z = 1.6;
    b.add(G.box(0.9, 0.3, 0.9), C.stone(), x, 0.1, z);
    b.add(G.cyl(0.16, 0.2, 1.1, 8), C.stone(), x, 0.8, z);
    b.add(G.box(0.7, 0.2, 0.7), C.stone(), x, 1.4, z);
    b.add(G.box(0.5, 0.5, 0.5), glow("#ffd98a"), x, 1.75, z);
    b.add(G.pyramid(1.1, 0.5), C.stone(), x, 2.25, z);
    b.add(G.sphere(0.12, 6, 4), C.stone(), x, 2.55, z);
  }
  // Stepping stones through the gate
  for (let i = 0; i < 6; i++) {
    const z = 3.2 - i * 1.2;
    b.add(G.cyl(0.55, 0.6, 0.2, 7), C.stoneDark(), (rng() - 0.5) * 0.4, 0.02, z, 0, rng() * TAU, 0);
  }
  bush(b, -4.4, 0, -1.2, 0.9);
  bush(b, 4.3, 0, -1.4, 0.8);
  b.build(root);
  // Shimenawa-style hanging paper streamers that flutter
  for (let i = 0; i < 3; i++) {
    const f = makeFlag(0.25, 0.6, "#fbfbf7", `streamer${i}`);
    f.rotation.z = -Math.PI / 2;
    f.position.set(-0.9 + i * 0.9, PH - 1.65, 0.25);
    root.add(f);
  }
  return root;
}

// ---------------------------------------------------------------------------
// Definitions

const LANDMARK_LIST: PropDefinition[] = [
  {
    id: "landmark-summit-chapel",
    name: "Hilltop chapel",
    zones: ["summit"],
    radius: 6.5,
    weight: 1,
    maxCount: 1,
    orient: "face-road",
    build: buildChapel,
    animate(o, t) {
      const bell = part(o, "bell");
      if (bell) bell.rotation.x = Math.sin(t * 1.6 + phase(o)) * 0.12;
    },
  },
  {
    id: "landmark-summit-viewpoint",
    name: "Summit viewpoint",
    zones: ["summit"],
    radius: 4.2,
    weight: 1,
    maxCount: 1,
    orient: "face-road",
    build: buildViewpoint,
    animate(o, t) {
      waveFlag(part(o, "flag"), t + phase(o));
      waveFlag(part(o, "flag2"), t * 1.2 + phase(o) + 1, 0.25);
    },
  },
  {
    id: "landmark-kom-podium",
    name: "KOM cairn & podium",
    zones: ["summit"],
    radius: 4,
    weight: 1,
    maxCount: 1,
    orient: "face-road",
    build: buildKom,
  },
  {
    id: "landmark-ruined-tower",
    name: "Ruined watchtower",
    zones: ["hillside"],
    radius: 8.5,
    weight: 1,
    maxCount: 1,
    orient: "face-road",
    build: buildRuin,
  },
  {
    id: "landmark-radio-mast",
    name: "Radio mast",
    zones: ["hillside"],
    radius: 10,
    weight: 1,
    maxCount: 1,
    orient: "random",
    build: buildMast,
    animate(o, t) {
      const blink = (Math.sin(t * 3 + phase(o)) > 0.4 ? 1 : 0.35) as number;
      part(o, "beacon")?.scale.setScalar(blink);
      part(o, "beacon2")?.scale.setScalar(1.35 - blink);
    },
  },
  {
    id: "landmark-lighthouse",
    name: "Striped lighthouse",
    zones: ["harbour"],
    radius: 5.5,
    weight: 1,
    maxCount: 1,
    orient: "face-road",
    build: buildLighthouse,
    animate(o, t) {
      const lamp = part(o, "lamp");
      if (lamp) lamp.rotation.y = t * 0.9 + phase(o);
    },
  },
  {
    id: "landmark-clock-tower",
    name: "Harbour clock tower",
    zones: ["harbour"],
    radius: 3.5,
    weight: 1,
    maxCount: 1,
    orient: "face-road",
    build: buildClockTower,
    animate(o, t) {
      // Ticks at 1 game-minute per real second, hour hand follows.
      const minutes = 10 * 60 + Math.floor(t);
      const m = -((minutes % 60) / 60) * TAU;
      const h = -(((minutes / 60) % 12) / 12) * TAU;
      for (let i = 0; i < 4; i++) {
        const mh = part(o, `hand-m${i}`);
        const hh = part(o, `hand-h${i}`);
        if (mh) mh.rotation.z = m;
        if (hh) hh.rotation.z = h;
      }
    },
  },
  {
    id: "landmark-ferris-wheel",
    name: "Harbour ferris wheel",
    zones: ["harbour"],
    radius: 10,
    weight: 1,
    maxCount: 1,
    orient: "face-road",
    build: buildFerris,
    animate(o, t) {
      const wheel = part(o, "wheel");
      if (!wheel) return;
      const a = t * 0.07 + phase(o);
      wheel.rotation.z = a;
      const gs = parts(o, "gondola");
      for (let i = 0; i < gs.length; i++) gs[i].rotation.z = -a + Math.sin(t * 1.3 + i) * 0.05;
    },
  },
  {
    id: "landmark-sailing-ship",
    name: "Anchored sailing ship",
    zones: ["water"],
    radius: 9,
    weight: 1,
    maxCount: 1,
    orient: "random",
    build: buildShip,
    animate(o, t) {
      const p = phase(o);
      const ship = part(o, "ship");
      if (ship) {
        ship.position.y = Math.sin(t * 0.8 + p) * 0.15;
        ship.rotation.z = Math.sin(t * 0.6 + p) * 0.04;
        ship.rotation.x = Math.sin(t * 0.45 + p + 1) * 0.02;
      }
      waveFlag(part(o, "flag"), t + p, 0.2);
    },
  },
  {
    id: "landmark-buoys",
    name: "Buoy cluster",
    zones: ["water"],
    radius: 4.5,
    weight: 1,
    maxCount: 2,
    orient: "random",
    build: buildBuoys,
    animate(o, t) {
      const p = phase(o);
      const bs = parts(o, "buoy");
      for (let i = 0; i < bs.length; i++) {
        const b = bs[i];
        if (b.name === "buoyLamp") {
          b.scale.setScalar(Math.sin(t * 2.5 + p) > 0.6 ? 1.3 : 0.4);
          continue;
        }
        b.position.y = Math.sin(t * 1.1 + i * 1.7 + p) * 0.12;
        b.rotation.x = Math.sin(t * 0.9 + i) * 0.06;
        b.rotation.z = Math.cos(t * 0.8 + i * 2) * 0.06;
      }
    },
  },
  {
    id: "landmark-hot-air-balloon",
    name: "Tethered hot-air balloon",
    zones: ["meadow"],
    radius: 5.5,
    weight: 1,
    maxCount: 1,
    orient: "random",
    build: buildBalloon,
    animate(o, t) {
      const p = phase(o);
      const s = part(o, "balloon");
      if (s) {
        s.rotation.x = Math.sin(t * 0.5 + p) * 0.045;
        s.rotation.z = Math.sin(t * 0.37 + p + 2) * 0.05;
        s.rotation.y = t * 0.05;
      }
      const f = part(o, "flame");
      if (f) f.scale.set(1, 0.7 + Math.abs(Math.sin(t * 9 + p)) * 0.6, 1);
    },
  },
  {
    id: "landmark-torii-gate",
    name: "Vermilion gateway",
    zones: ["meadow"],
    radius: 5,
    weight: 1,
    maxCount: 1,
    orient: "face-road",
    build: buildTorii,
    animate(o, t) {
      const ss = parts(o, "streamer");
      for (let i = 0; i < ss.length; i++) waveFlag(ss[i], t * 0.7 + i + phase(o), 0.35);
    },
  },
];

/** Terrain fitting per landmark (see GroundMode in types.ts). */
const GROUNDING: Record<string, Partial<PropDefinition>> = {
  "landmark-summit-chapel": { ground: "level", foundation: { shape: "box", w: 10.2, d: 10.4, color: "#b8a68a" }, maxDrop: 4 },
  "landmark-summit-viewpoint": { ground: "level", foundation: { shape: "round", w: 6.9, d: 6.9, color: "#b8a68a" }, maxDrop: 3 },
  "landmark-kom-podium": { ground: "min", sink: 0.12, maxDrop: 3 },
  "landmark-ruined-tower": { ground: "min", sink: 0.35, maxDrop: 6 },
  "landmark-radio-mast": { ground: "min", sink: 0.2, maxDrop: 6 },
  "landmark-lighthouse": { ground: "min", sink: 0.3, maxDrop: 5 },
  "landmark-clock-tower": { ground: "level", foundation: { shape: "box", w: 3.9, d: 3.9, color: "#8f8270" }, maxDrop: 3 },
  "landmark-ferris-wheel": { ground: "level", foundation: { shape: "box", w: 10.4, d: 5.2, color: "#b8a68a" }, maxDrop: 2.5 },
  "landmark-hot-air-balloon": { ground: "min", sink: 0.1, maxDrop: 4 },
  "landmark-torii-gate": { ground: "min", sink: 0.15, maxDrop: 3 },
};

export const LANDMARK_PROPS: PropDefinition[] = LANDMARK_LIST.map((d) => ({ ...d, ...GROUNDING[d.id] }));
