import type { KitLamp } from "../castle/common";
import type { WindowQuad } from "../castle/windows";
import { Mesher, shade, type V } from "./mesher";

/**
 * Port Cadence landmarks and street furniture written straight into
 * meshers: the striped cathedral with its campanile (the city's skyline
 * marker), city lamps (registered for the night light field), trams and
 * tram track with catenary.
 */

const CREAM = "#efe3c9";
const STRIPE = "#8e9a88";
const ROOF = "#c4553b";
const DOME = "#5f8f86";
const GOLD = "#e9b43c";
const DARK = "#2b2f38";

/** Banded wall (alternating stone courses) on an axis-aligned box's 4 sides. */
function bandedBox(m: Mesher, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, band = 1.5, base = -2) {
  m.box(x0, x1, base, y0, z0, z1, shade(CREAM, 0.85), 0b110011);
  let k = 0;
  for (let y = y0; y < y1 - 1e-3; y += band, k++) {
    const t = Math.min(y1, y + band);
    m.box(x0, x1, y, t, z0, z1, k % 2 ? STRIPE : CREAM, 0b110011);
  }
}

/** Gable roof along local Z over x0..x1 at eave height y, ridge rise r. */
function gableZ(m: Mesher, x0: number, x1: number, y: number, z0: number, z1: number, r: number, c = ROOF) {
  const xm = (x0 + x1) / 2;
  m.quad([x1 + 0.4, y, z1 + 0.3], [x1 + 0.4, y, z0 - 0.3], [xm, y + r, z0 - 0.3], [xm, y + r, z1 + 0.3], c);
  m.quad([x0 - 0.4, y, z0 - 0.3], [x0 - 0.4, y, z1 + 0.3], [xm, y + r, z1 + 0.3], [xm, y + r, z0 - 0.3], shade(c, 0.82));
  m.tri([x0, y, z1], [x1, y, z1], [xm, y + r, z1], CREAM);
  m.tri([x1, y, z0], [x0, y, z0], [xm, y + r, z0], CREAM);
}

function gableX(m: Mesher, x0: number, x1: number, y: number, z0: number, z1: number, r: number, c = ROOF) {
  const zm = (z0 + z1) / 2;
  m.quad([x0 - 0.3, y, z1 + 0.4], [x1 + 0.3, y, z1 + 0.4], [x1 + 0.3, y + r, zm], [x0 - 0.3, y + r, zm], c);
  m.quad([x1 + 0.3, y, z0 - 0.4], [x0 - 0.3, y, z0 - 0.4], [x0 - 0.3, y + r, zm], [x1 + 0.3, y + r, zm], shade(c, 0.82));
  m.tri([x1, y, z1], [x1, y, z0], [x1, y + r, zm], CREAM);
  m.tri([x0, y, z0], [x0, y, z1], [x0, y + r, zm], CREAM);
}

/** Dome: stacked rings from radius r at y up to the crown. */
function dome(m: Mesher, x: number, y: number, z: number, r: number, c: string, n = 12) {
  const rings = 5;
  for (let k = 0; k < rings; k++) {
    const a0 = (k / rings) * (Math.PI / 2);
    const a1 = ((k + 1) / rings) * (Math.PI / 2);
    const r0 = Math.cos(a0) * r;
    const r1 = Math.cos(a1) * r;
    m.prism(x, y + Math.sin(a0) * r, z, r0, (Math.sin(a1) - Math.sin(a0)) * r, n, k % 2 ? shade(c, 0.9) : c, k === rings - 1, r1);
  }
}

export type CathedralOut = { windows: WindowQuad[]; top: V };

/**
 * Cathedral of Saint-Rayon (local: nave along Z, west front at +Z facing the
 * square; ground at y 0). ≈ 64 m long, campanile 62 m.
 */
export function cathedral(m: Mesher, glow: Mesher): { windows: Omit<WindowQuad, "seed">[]; top: V } {
  const wins: Omit<WindowQuad, "seed">[] = [];
  const zF = 24;
  const zB = -26;
  // Nave + aisles.
  bandedBox(m, -8, 8, 0, 21, zB, zF - 6);
  gableZ(m, -8, 8, 21, zB, zF - 6, 6);
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -14 : 8;
    const x1 = s < 0 ? -8 : 14;
    bandedBox(m, x0, x1, 0, 11, zB + 4, zF - 6);
    // Lean-to aisle roof.
    const xo = s < 0 ? x0 - 0.4 : x1 + 0.4;
    const xi = s < 0 ? x1 : x0;
    if (s < 0) m.quad([xo, 11, zB + 4], [xo, 11, zF - 6], [xi, 14, zF - 6], [xi, 14, zB + 4], ROOF);
    else m.quad([xo, 11, zF - 6], [xo, 11, zB + 4], [xi, 14, zB + 4], [xi, 14, zF - 6], ROOF);
    // Clerestory + aisle windows (arched, stained glass at night).
    for (let z = zB + 8; z < zF - 9; z += 6) {
      const xf = s * 8.02;
      const xa = s * 14.02;
      const yaw = s > 0 ? Math.PI / 2 : -Math.PI / 2;
      m.quad(...winQuad(xf, 15, z, s, 1.4, 4.2), DARK);
      m.quad(...winQuad(xa, 4.5, z, s, 1.3, 4.0), DARK);
      wins.push({ x: xf + s * 0.02, y: 17.1, z, yaw, w: 1.3, h: 4.0, kind: "church", arched: true });
      wins.push({ x: xa + s * 0.02, y: 6.5, z, yaw, w: 1.2, h: 3.8, kind: "church", arched: true });
    }
  }
  // Transept + crossing dome.
  const zt = -12;
  bandedBox(m, -20, 20, 0, 21, zt - 7, zt + 7);
  gableX(m, -20, 20, 21, zt - 7, zt + 7, 6);
  m.prism(0, 25, zt, 7.5, 6, 14, CREAM, false);
  for (let k = 0; k < 14; k++) {
    const a = ((k + 0.5) / 14) * Math.PI * 2;
    const x = Math.cos(a) * 7.55;
    const z = zt + Math.sin(a) * 7.55;
    wins.push({ x, y: 28, z, yaw: Math.atan2(Math.cos(a), Math.sin(a)), w: 1.0, h: 2.6, kind: "church", arched: true });
  }
  dome(m, 0, 31, zt, 8.2, DOME, 14);
  m.prism(0, 39, zt, 1.4, 3, 8, CREAM);
  m.prism(0, 42, zt, 1.6, 1.6, 8, DOME, true, 0.2);
  // Apse.
  m.prism(0, -2, zB, 8, 20, 12, CREAM, false);
  dome(m, 0, 18, zB, 8, ROOF, 12);
  // West front: portal, rose window, steps.
  bandedBox(m, -14, 14, 0, 24, zF - 6, zF);
  gableZ(m, -14, 14, 24, zF - 6, zF, 5);
  m.quad([-3.2, 0, zF + 0.03], [3.2, 0, zF + 0.03], [3.2, 7.5, zF + 0.03], [-3.2, 7.5, zF + 0.03], "#4a3526");
  m.tri([-3.2, 7.5, zF + 0.03], [3.2, 7.5, zF + 0.03], [0, 10, zF + 0.03], "#4a3526");
  for (let k = 0; k < 12; k++) {
    const a0 = (k / 12) * Math.PI * 2;
    const a1 = ((k + 1) / 12) * Math.PI * 2;
    m.tri([0, 16, zF + 0.05], [Math.cos(a0) * 3.6, 16 + Math.sin(a0) * 3.6, zF + 0.05], [Math.cos(a1) * 3.6, 16 + Math.sin(a1) * 3.6, zF + 0.05], k % 2 ? "#3a4a6a" : "#5a4a7a");
  }
  wins.push({ x: 0, y: 16, z: zF + 0.06, yaw: 0, w: 6.8, h: 6.8, kind: "church", arched: true });
  wins.push({ x: 0, y: 4.5, z: zF + 0.06, yaw: 0, w: 5.6, h: 6.5, kind: "church", arched: true });
  for (let k = 0; k < 4; k++) m.box(-9 + k * 0.4, 9 - k * 0.4, -0.6, 0.25 * (k + 1), zF, zF + 4.5 - k * 1.1, "#e6dccb", 0b010111);
  // Campanile beside the front (north side): 9 m square to 50 m, belfry, spire.
  const cx = -19;
  const cz = zF - 6;
  bandedBox(m, cx - 4.5, cx + 4.5, 0, 44, cz - 4.5, cz + 4.5, 2.2);
  m.box(cx - 5, cx + 5, 44, 45, cz - 5, cz + 5, CREAM);
  m.box(cx - 4.5, cx + 4.5, 45, 52, cz - 4.5, cz + 4.5, CREAM, 0b110011);
  for (const [nx, nz] of [
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
  ]) {
    const yaw = Math.atan2(nx, nz);
    for (const u of [-2, 2]) {
      const px = cx + nx * 4.53 + nz * u;
      const pz = cz + nz * 4.53 - nx * u;
      const rx = nz;
      const rz = -nx;
      m.quad([px - rx * 0.9, 46, pz - rz * 0.9], [px + rx * 0.9, 46, pz + rz * 0.9], [px + rx * 0.9, 50.5, pz + rz * 0.9], [px - rx * 0.9, 50.5, pz - rz * 0.9], DARK);
      wins.push({ x: px + nx * 0.03, y: 48.2, z: pz + nz * 0.03, yaw, w: 1.7, h: 4.3, kind: "church", arched: true });
    }
    // Clock face.
    const fx = cx + nx * 4.56;
    const fz = cz + nz * 4.56;
    const rx = nz;
    const rz = -nx;
    for (let k = 0; k < 10; k++) {
      const a0 = (k / 10) * Math.PI * 2;
      const a1 = ((k + 1) / 10) * Math.PI * 2;
      glow.tri([fx, 40, fz], [fx + rx * Math.cos(a0) * 1.6, 40 + Math.sin(a0) * 1.6, fz + rz * Math.cos(a0) * 1.6], [fx + rx * Math.cos(a1) * 1.6, 40 + Math.sin(a1) * 1.6, fz + rz * Math.cos(a1) * 1.6], "#fbf3dc");
    }
  }
  m.box(cx - 5, cx + 5, 52, 53, cz - 5, cz + 5, CREAM);
  m.prism(cx, 53, cz, 4.2, 9, 8, DOME, true, 0.4);
  m.prism(cx, 62, cz, 0.12, 1.2, 4, GOLD);
  m.box(cx - 0.6, cx + 0.6, 62.7, 62.9, cz - 0.08, cz + 0.08, GOLD);
  return { windows: wins, top: [cx, 63, cz] };
}

/** Window quad on a side wall (x = const) facing ±x. */
function winQuad(x: number, y: number, z: number, s: number, w: number, h: number): [V, V, V, V] {
  const a: V = [x, y, z + s * (w / 2)];
  const b: V = [x, y, z - s * (w / 2)];
  return [a, b, [b[0], y + h, b[2]], [a[0], y + h, a[2]]];
}

// ---------------------------------------------------------------- lamps

const POLE = "#24303a";

/**
 * City lamp: fluted iron post, swan-neck arm(s) with lanterns (lanterns in
 * `glow`). Local: arm towards +Z. Returns the lantern heads (local).
 */
export function cityLamp(m: Mesher, glow: Mesher, double: boolean): V[] {
  m.prism(0, 0, 0, 0.2, 0.7, 6, POLE);
  m.prism(0, 0.7, 0, 0.1, 4.3, 6, POLE, true, 0.075);
  const heads: V[] = [];
  const arms: [number, number][] = double
    ? [
        [0, 1],
        [0, -1],
      ]
    : [[0, 1]];
  for (const [ax, az] of arms) {
    m.bar([0, 4.6, 0], [ax * 0.9, 4.95, az * 0.9], 0.07, POLE);
    m.bar([ax * 0.9, 4.95, az * 0.9], [ax * 1.05, 4.75, az * 1.05], 0.06, POLE);
    const hx = ax * 1.05;
    const hz = az * 1.05;
    m.prism(hx, 4.62, hz, 0.24, 0.12, 6, POLE, true, 0.1);
    glow.prism(hx, 4.2, hz, 0.15, 0.42, 6, "#ffd9a0", false, 0.21);
    heads.push([hx, 4.4, hz]);
  }
  if (double) m.prism(0, 5.0, 0, 0.1, 0.5, 6, POLE, true, 0.02);
  return heads;
}

/** Lamp registration record (world). */
export function lampRecord(x: number, y: number, z: number, yaw: number, head: V, range = 15, intensity = 3.0): KitLamp {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  return {
    id: "cadence-city-lamp",
    x,
    y,
    z,
    yaw,
    head: { x: x + head[0] * c + head[2] * s, y: y + head[1], z: z - head[0] * s + head[2] * c },
    range,
    intensity,
  };
}

// ---------------------------------------------------------------- trams

const TRAM_RED = "#d9362b";
const TRAM_WHITE = "#f4f1ea";

/** Three-section low-floor tram along local Z (length ≈ 30 m), rails at y 0. */
export function tram(m: Mesher, glow: Mesher) {
  const W = 2.4;
  const sections = [
    [-15, -5.4],
    [-5, 5],
    [5.4, 15],
  ];
  for (let k = 0; k < sections.length; k++) {
    const [z0, z1] = sections[k];
    m.box(-W / 2, W / 2, 0.35, 1.0, z0, z1, TRAM_RED, 0b110011);
    m.box(-W / 2, W / 2, 1.0, 2.45, z0, z1, DARK, 0b110011);
    m.box(-W / 2, W / 2, 2.45, 3.25, z0, z1, TRAM_WHITE, 0b110111, "#c9ccd0");
    // Window glow at night (cabin lights).
    for (const s of [-1, 1]) glow.quad(...sideStrip(s * (W / 2 + 0.01), 1.15, 2.3, z0 + 0.5, z1 - 0.5, s), "#fff2c8");
    if (k === 1) {
      m.box(-0.5, 0.5, 3.25, 3.55, -1, 1, "#7d848c");
      m.bar([0, 3.55, -0.6], [0, 4.6, 0.4], 0.06, DARK);
      m.bar([0, 4.6, 0.4], [0, 4.7, -0.9], 0.06, DARK);
    }
  }
  // Bellows between sections.
  for (const z of [-5.2, 5.2]) m.box(-W / 2 + 0.15, W / 2 - 0.15, 0.4, 3.1, z - 0.2, z + 0.2, "#3a3d44", 0b110011);
  // Sloping cab ends.
  for (const s of [-1, 1]) {
    const z = s * 15;
    const t = s * 16.1;
    const q = (x: number, y: number, zz: number): V => [x, y, zz];
    if (s > 0) {
      m.quad(q(-W / 2, 0.35, z), q(W / 2, 0.35, z), q(W / 2 - 0.2, 1.0, t), q(-W / 2 + 0.2, 1.0, t), TRAM_RED);
      m.quad(q(-W / 2 + 0.2, 1.0, t), q(W / 2 - 0.2, 1.0, t), q(W / 2 - 0.1, 2.6, z + 0.5), q(-W / 2 + 0.1, 2.6, z + 0.5), DARK);
      m.quad(q(-W / 2 + 0.1, 2.6, z + 0.5), q(W / 2 - 0.1, 2.6, z + 0.5), q(W / 2, 3.25, z), q(-W / 2, 3.25, z), TRAM_WHITE);
      glow.quad(q(-0.9, 0.7, t + 0.02), q(-0.6, 0.7, t + 0.02), q(-0.6, 0.85, t + 0.02), q(-0.9, 0.85, t + 0.02), "#fff6d8");
      glow.quad(q(0.6, 0.7, t + 0.02), q(0.9, 0.7, t + 0.02), q(0.9, 0.85, t + 0.02), q(0.6, 0.85, t + 0.02), "#fff6d8");
    } else {
      m.quad(q(W / 2, 0.35, z), q(-W / 2, 0.35, z), q(-W / 2 + 0.2, 1.0, t), q(W / 2 - 0.2, 1.0, t), TRAM_RED);
      m.quad(q(W / 2 - 0.2, 1.0, t), q(-W / 2 + 0.2, 1.0, t), q(-W / 2 + 0.1, 2.6, z - 0.5), q(W / 2 - 0.1, 2.6, z - 0.5), DARK);
      m.quad(q(W / 2 - 0.1, 2.6, z - 0.5), q(-W / 2 + 0.1, 2.6, z - 0.5), q(-W / 2, 3.25, z), q(W / 2, 3.25, z), TRAM_WHITE);
    }
    // Side fills of the nose.
    for (const sx of [-1, 1]) m.tri([sx * (W / 2), 0.35, z], [sx * (W / 2 - 0.2), 1.0, t], [sx * (W / 2), 3.25, z], s * sx > 0 ? TRAM_RED : shade(TRAM_RED, 0.8));
  }
  // Bogies.
  for (const z of [-11, 0, 11]) m.box(-1.0, 1.0, 0.0, 0.4, z - 1.2, z + 1.2, "#1d1f24", 0b110011);
}

function sideStrip(x: number, y0: number, y1: number, z0: number, z1: number, s: number): [V, V, V, V] {
  return s > 0
    ? [
        [x, y0, z1],
        [x, y0, z0],
        [x, y1, z0],
        [x, y1, z1],
      ]
    : [
        [x, y0, z0],
        [x, y0, z1],
        [x, y1, z1],
        [x, y1, z0],
      ];
}

/** Tram stop shelter (local: platform along Z, shelter back at −X). */
export function tramStop(m: Mesher, glow: Mesher) {
  m.box(-1.6, 1.6, 0, 0.3, -14, 14, "#d6d0c4", 0b110111, "#e2dccf");
  m.box(-1.5, -1.38, 0.3, 2.7, -4, 4, "#9fc6d6", 0b110011);
  m.box(-1.6, 1.0, 2.7, 2.85, -4.2, 4.2, "#2f5a4f");
  for (const z of [-3.9, 3.9]) m.prism(0.8, 0.3, z, 0.06, 2.4, 6, POLE);
  glow.quad([-1.36, 1.0, 3.5], [-1.36, 1.0, 1.5], [-1.36, 2.4, 1.5], [-1.36, 2.4, 3.5], "#cfe8ff");
  m.box(-1.2, -0.5, 0.3, 0.75, -2.5, 0.5, "#7a4b2a");
}

// ---------------------------------------------------------------- the square, the market, the harbour light

const STONE = "#e6dccb";
const STONE_DK = "#c9bca5";
const WATER = "#6fb6c9";
const IRON_GREEN = "#2f4a44";
const GLASS_ROOF = "#cfe3e6";

/** Fountain of the cathedral square (local, ground y 0): a round basin, two tiers, a gilt figure. */
export function fountain(m: Mesher, glow: Mesher, r: number) {
  // Steps + rim.
  m.prism(0, -0.6, 0, r + 1.6, 0.85, 24, STONE_DK);
  m.prism(0, 0.25, 0, r + 0.6, 0.15, 24, STONE);
  m.prism(0, 0.4, 0, r, 0.65, 24, STONE, false);
  // Inner wall of the rim + the water.
  m.prism(0, 0.4, 0, r - 0.5, 0.65, 24, STONE_DK, false);
  m.flip(m.pos.length - 24 * 9 * 2);
  m.prism(0, 0.3, 0, r - 0.5, 0.5, 24, WATER, true);
  // Column and tiers.
  m.prism(0, 0.8, 0, 1.1, 1.6, 10, STONE);
  m.prism(0, 2.4, 0, 3.4, 0.35, 16, STONE, true, 3.0);
  m.prism(0, 2.75, 0, 2.9, 0.12, 16, WATER, true);
  m.prism(0, 2.75, 0, 0.6, 1.8, 8, STONE);
  m.prism(0, 4.5, 0, 1.6, 0.3, 12, STONE, true, 1.3);
  m.prism(0, 4.8, 0, 0.35, 1.0, 6, STONE);
  // Gilt figure on top.
  m.prism(0, 5.8, 0, 0.35, 1.4, 6, GOLD, true, 0.2);
  m.prism(0, 7.2, 0, 0.22, 0.4, 6, GOLD, true, 0.05);
  // Water jets (pale, glowing a little at night).
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const x = Math.cos(a) * (r - 1.6);
    const z = Math.sin(a) * (r - 1.6);
    glow.bar([x, 0.8, z], [x * 0.55, 2.2, z * 0.55], 0.12, "#dff3f7");
  }
  glow.prism(0, 5.0, 0, 0.12, 0.9, 5, "#e8f7fa", true, 0.02);
}

/**
 * Market hall straddling the course (local: hall along Z, length L, width W,
 * floor y 0 at the road; the street runs through the middle): cast-iron
 * columns down both sides, arched trusses, a glazed ridge roof, glazed
 * gable screens above the portals, and market stalls in the aisles.
 */
export function marketHall(m: Mesher, glow: Mesher, L: number, W: number, H: number, rng: () => number) {
  const hw = W / 2;
  const eave = H - 3;
  const n = Math.max(4, Math.round(L / 8));
  const zs: number[] = [];
  for (let i = 0; i <= n; i++) zs.push(-L / 2 + (L * i) / n);
  for (const z of zs) {
    for (const s of [-1, 1]) {
      const x = s * hw;
      m.prism(x, 0, z, 0.32, 0.5, 8, IRON_GREEN);
      m.prism(x, 0.5, z, 0.18, eave - 0.5, 8, IRON_GREEN);
      m.prism(x, eave - 0.4, z, 0.3, 0.4, 8, IRON_GREEN);
    }
    // Arched truss: two rafters + a curved tie (segments).
    const seg = 10;
    let prev: V | null = null;
    for (let k = 0; k <= seg; k++) {
      const t = k / seg;
      const x = -hw + W * t;
      const y = eave + Math.sin(t * Math.PI) * 2.2;
      const p: V = [x, y, z];
      if (prev) m.bar(prev, p, 0.22, IRON_GREEN);
      prev = p;
    }
    m.bar([-hw, eave, z], [0, H, z], 0.2, IRON_GREEN);
    m.bar([0, H, z], [hw, eave, z], 0.2, IRON_GREEN);
  }
  // Eave beams + ridge.
  for (const s of [-1, 1]) m.bar([s * hw, eave, -L / 2], [s * hw, eave, L / 2], 0.3, IRON_GREEN);
  m.bar([0, H, -L / 2], [0, H, L / 2], 0.3, IRON_GREEN);
  // Glazed roof (both slopes, a little overhang) + its glazing bars.
  const o = 0.8;
  m.quad([hw + o, eave - 0.3, L / 2 + 0.5], [hw + o, eave - 0.3, -L / 2 - 0.5], [0, H + 0.15, -L / 2 - 0.5], [0, H + 0.15, L / 2 + 0.5], GLASS_ROOF);
  m.quad([-hw - o, eave - 0.3, -L / 2 - 0.5], [-hw - o, eave - 0.3, L / 2 + 0.5], [0, H + 0.15, L / 2 + 0.5], [0, H + 0.15, -L / 2 - 0.5], shade(GLASS_ROOF, 0.9));
  // Underside (seen from the street: lighter, so the roof reads as glass from below).
  m.quad([0, H + 0.1, L / 2 + 0.5], [0, H + 0.1, -L / 2 - 0.5], [hw + o, eave - 0.35, -L / 2 - 0.5], [hw + o, eave - 0.35, L / 2 + 0.5], "#e9f3f2");
  m.quad([0, H + 0.1, -L / 2 - 0.5], [0, H + 0.1, L / 2 + 0.5], [-hw - o, eave - 0.35, L / 2 + 0.5], [-hw - o, eave - 0.35, -L / 2 - 0.5], "#e1ecec");
  for (let z = -L / 2; z <= L / 2 + 0.01; z += 2.6) {
    m.bar([hw + o, eave - 0.25, z], [0, H + 0.2, z], 0.06, IRON_GREEN);
    m.bar([-hw - o, eave - 0.25, z], [0, H + 0.2, z], 0.06, IRON_GREEN);
  }
  // Gable screens above the portals (glass in an iron frame), clear of the street below `eave`.
  for (const s of [-1, 1]) {
    const z = s * (L / 2);
    const tri: [V, V, V] = [
      [-hw, eave, z],
      [hw, eave, z],
      [0, H, z],
    ];
    if (s > 0) m.tri(tri[0], tri[1], tri[2], GLASS_ROOF);
    else m.tri(tri[1], tri[0], tri[2], GLASS_ROOF);
    m.box(-hw, hw, eave - 0.9, eave, z - 0.2, z + 0.2, IRON_GREEN, 0b111111);
    // Name board over the portal.
    m.box(-5.5, 5.5, eave + 0.2, eave + 1.5, z - 0.25 * s, z + 0.05 * s, "#1f3a34", 0b111111);
    m.box(-5.1, 5.1, eave + 0.4, eave + 1.3, z + 0.06 * s, z + 0.1 * s, "#f6e7c4", 0b111111);
    // Clock in the gable.
    for (let k = 0; k < 12; k++) {
      const a0 = (k / 12) * Math.PI * 2;
      const a1 = ((k + 1) / 12) * Math.PI * 2;
      const zz = z + s * 0.12;
      const c = (a: number): V => [Math.cos(a) * 1.1, eave + 1.0 + 0.9 + Math.sin(a) * 1.1, zz];
      if (s > 0) glow.tri([0, eave + 1.9, zz], c(a0), c(a1), "#fbf3dc");
      else glow.tri([0, eave + 1.9, zz], c(a1), c(a0), "#fbf3dc");
    }
  }
  // Stalls in both aisles (between the pavement and the columns): counters, produce, striped canopies.
  const PRODUCE = ["#e2483d", "#f29f2a", "#f6c945", "#6aa84f", "#a64ca6", "#f4f1ea", "#c0392b", "#8fc15a"];
  for (const s of [-1, 1]) {
    for (let z = -L / 2 + 4; z < L / 2 - 4; z += 6.5) {
      const x = s * (hw - 1.6);
      m.box(x - 0.8, x + 0.8, 0, 0.95, z - 2.4, z + 2.4, "#8a5a36", 0b111111);
      for (let k = 0; k < 4; k++) m.box(x - 0.65, x + 0.65, 0.95, 1.15, z - 2.2 + k * 1.15, z - 1.2 + k * 1.15, PRODUCE[Math.floor(rng() * PRODUCE.length)], 0b110111);
      const c = PRODUCE[Math.floor(rng() * 4)];
      const xi = x - s * 1.2;
      const xo = x + s * 1.0;
      if (s > 0) m.quad([xi, 2.6, z - 2.6], [xi, 2.6, z + 2.6], [xo, 3.1, z + 2.6], [xo, 3.1, z - 2.6], c);
      else m.quad([xi, 2.6, z + 2.6], [xi, 2.6, z - 2.6], [xo, 3.1, z - 2.6], [xo, 3.1, z + 2.6], c);
      m.bar([xi, 0, z - 2.5], [xi, 2.6, z - 2.5], 0.06, "#5c5f66");
      m.bar([xi, 0, z + 2.5], [xi, 2.6, z + 2.5], 0.06, "#5c5f66");
    }
  }
  // Hanging lanterns down the hall (glow).
  // Each hangs on a rod from the roof's underside.
  for (let z = -L / 2 + 6; z < L / 2; z += 12)
    for (const x of [-hw + 3, hw - 3]) {
      glow.prism(x, eave - 1.6, z, 0.3, 0.55, 6, "#ffe2a8", true, 0.18);
      const roof = eave - 0.35 + (H + 0.1 - (eave - 0.35)) * (1 - Math.abs(x) / (hw + o));
      m.bar([x, eave - 1.1, z], [x, roof + 0.05, z], 0.04, IRON_GREEN);
    }
}

/**
 * Harbour light (local, ground y 0): a round tower in red and white bands on
 * a stone plinth, a gallery with a rail, the lantern room (glow) and a cap.
 * Returns the lantern's height.
 */
export function lighthouse(m: Mesher, glow: Mesher, r: number, h: number): number {
  m.prism(0, -1, 0, r + 1.6, 1.6, 16, STONE_DK);
  m.prism(0, 0.6, 0, r + 1.2, 0.25, 16, STONE, true);
  const bands = 6;
  const top = h - 4;
  for (let k = 0; k < bands; k++) {
    const y0 = 0.6 + ((top - 0.6) * k) / bands;
    const y1 = 0.6 + ((top - 0.6) * (k + 1)) / bands;
    const r0 = r - (r * 0.32 * k) / bands;
    const r1 = r - (r * 0.32 * (k + 1)) / bands;
    m.prism(0, y0, 0, r0, y1 - y0, 16, k % 2 ? "#f4f1ea" : "#d9362b", false, r1);
  }
  // Door + two little windows.
  m.box(-0.6, 0.6, 0.6, 2.8, r - 0.05, r + 0.08, "#2b3a4a", 0b010000);
  for (const y of [7, 11]) m.box(-0.3, 0.3, y, y + 0.8, r * (1 - 0.32 * (y / top)) - 0.1, r * (1 - 0.32 * (y / top)) + 0.05, DARK, 0b010000);
  const rt = r * 0.68;
  // Gallery + rail.
  m.prism(0, top, 0, rt + 1.0, 0.3, 16, "#3a3f46", true);
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    m.bar([Math.cos(a) * (rt + 0.9), top + 0.3, Math.sin(a) * (rt + 0.9)], [Math.cos(a) * (rt + 0.9), top + 1.3, Math.sin(a) * (rt + 0.9)], 0.06, "#3a3f46");
    const b = ((k + 1) / 16) * Math.PI * 2;
    m.bar([Math.cos(a) * (rt + 0.9), top + 1.3, Math.sin(a) * (rt + 0.9)], [Math.cos(b) * (rt + 0.9), top + 1.3, Math.sin(b) * (rt + 0.9)], 0.06, "#3a3f46");
  }
  // Lantern room (glazing glows), cap.
  m.prism(0, top + 0.3, 0, rt * 0.8, 0.5, 12, "#3a3f46", false);
  glow.prism(0, top + 0.8, 0, rt * 0.78, 1.9, 12, "#fff1c4", false);
  m.prism(0, top + 2.7, 0, rt * 0.92, 0.25, 12, "#d9362b", true);
  m.prism(0, top + 2.95, 0, rt * 0.85, 1.4, 12, "#d9362b", true, 0.15);
  m.prism(0, top + 4.35, 0, 0.12, 0.8, 4, "#3a3f46");
  return top + 1.75;
}
