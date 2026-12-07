import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { PART, RigBuilder } from "./rig";

/**
 * Chunky, cute critter models. All face +Z, stand on y = 0, metres.
 * Each returns rigged geometry (see rig.ts) for a single InstancedMesh.
 */

type V3 = [number, number, number];

const ball = (seg = 8, rings = 5) => new THREE.SphereGeometry(1, seg, rings);
const box = (w: number, h: number, d: number, r = 0.08) =>
  new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
const cyl = (rt: number, rb: number, h: number, seg = 6) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, true);
const cone = (r: number, h: number, seg = 6) => new THREE.ConeGeometry(r, h, seg, 1, true);

/** Add a mirrored pair (x and −x). */
function pair(
  b: RigBuilder,
  make: () => THREE.BufferGeometry,
  color: string,
  part: number,
  partMirror: number,
  pivot: V3,
  at: { p: V3; r?: V3; s?: V3 }
) {
  b.add(make(), color, part, pivot, at);
  const r = at.r ?? [0, 0, 0];
  b.add(make(), color, partMirror, [-pivot[0], pivot[1], pivot[2]], {
    p: [-at.p[0], at.p[1], at.p[2]],
    r: [r[0], -r[1], -r[2]],
    s: at.s,
  });
}

/* ------------------------------------------------------------------ cows */

export function buildCow() {
  const b = new RigBuilder();
  const white = "#f7f3ea";
  const black = "#2d2733";
  const pink = "#f5a3b5";
  b.add(box(1.0, 0.85, 1.8, 0.3), white, PART.body, [0, 0, 0], { p: [0, 1.08, 0] });
  // patches
  b.add(ball(), black, PART.body, [0, 0, 0], { p: [0.42, 1.15, 0.25], s: [0.12, 0.3, 0.4] });
  b.add(ball(), black, PART.body, [0, 0, 0], { p: [-0.42, 1.05, -0.35], s: [0.12, 0.28, 0.36] });
  b.add(ball(), black, PART.body, [0, 0, 0], { p: [0.12, 1.47, -0.45], s: [0.32, 0.08, 0.3] });
  b.add(ball(), pink, PART.body, [0, 0, 0], { p: [0, 0.66, -0.42], s: [0.2, 0.14, 0.2] });
  // legs
  const legs: [number, number, number][] = [
    [PART.legFL, 0.3, 0.6],
    [PART.legFR, -0.3, 0.6],
    [PART.legBL, 0.3, -0.62],
    [PART.legBR, -0.3, -0.62],
  ];
  for (const [part, x, z] of legs) {
    b.add(cyl(0.12, 0.11, 0.78), white, part, [x, 0.85, z], { p: [x, 0.47, z] });
    b.add(cyl(0.125, 0.13, 0.14), black, part, [x, 0.85, z], { p: [x, 0.07, z] });
  }
  // neck + head
  const hp: V3 = [0, 1.28, 0.62];
  b.add(box(0.42, 0.48, 0.5, 0.15), white, PART.head, hp, { p: [0, 1.32, 0.9] });
  b.add(box(0.56, 0.54, 0.56, 0.2), white, PART.head, hp, { p: [0, 1.42, 1.2] });
  b.add(box(0.5, 0.3, 0.26, 0.12), pink, PART.head, hp, { p: [0, 1.26, 1.5] });
  pair(b, () => ball(), black, PART.head, PART.head, hp, { p: [0.11, 1.27, 1.63], s: [0.04, 0.05, 0.02] });
  pair(b, () => ball(), black, PART.head, PART.head, hp, { p: [0.2, 1.5, 1.46], s: [0.06, 0.075, 0.04] });
  pair(b, () => ball(), "#ffffff", PART.head, PART.head, hp, { p: [0.21, 1.53, 1.49], s: [0.022, 0.022, 0.01] });
  pair(b, () => cone(0.06, 0.24), "#f3e6c0", PART.head, PART.head, hp, { p: [0.22, 1.74, 1.12], r: [0, 0, -0.6] });
  pair(b, () => ball(), white, PART.head, PART.head, hp, { p: [0.38, 1.55, 1.1], r: [0, 0, -0.3], s: [0.16, 0.05, 0.09] });
  pair(b, () => ball(), black, PART.head, PART.head, hp, { p: [0.15, 1.6, 1.34], s: [0.13, 0.11, 0.14] });
  // bell
  b.add(cyl(0.05, 0.1, 0.14), "#ffc83d", PART.head, hp, { p: [0, 1.0, 1.0] });
  b.add(cyl(0.23, 0.23, 0.05, 10), "#d8423a", PART.head, hp, { p: [0, 1.14, 0.92], r: [0.35, 0, 0] });
  // tail
  const tp: V3 = [0, 1.38, -0.88];
  b.add(cyl(0.035, 0.035, 0.7, 5), white, PART.tail, tp, { p: [0, 1.05, -0.93] });
  b.add(ball(), black, PART.tail, tp, { p: [0, 0.66, -0.93], s: [0.08, 0.13, 0.08] });
  return b.build();
}

/* ----------------------------------------------------------------- sheep */

export function buildSheep() {
  const b = new RigBuilder();
  const wool = "#fbf8f1";
  const face = "#2f2935";
  const puff = (p: V3, r: number) => b.add(new THREE.IcosahedronGeometry(1, 1), wool, PART.body, [0, 0, 0], { p, s: [r, r, r] });
  puff([0, 0.75, 0], 0.4);
  puff([0.2, 0.78, 0.25], 0.3);
  puff([-0.2, 0.78, 0.25], 0.3);
  puff([0.2, 0.76, -0.25], 0.3);
  puff([-0.2, 0.76, -0.25], 0.3);
  puff([0, 0.98, 0.1], 0.28);
  puff([0, 0.95, -0.2], 0.27);
  puff([0, 0.72, 0.38], 0.27);
  puff([0, 0.72, -0.38], 0.26);
  const legs: [number, number, number][] = [
    [PART.legFL, 0.16, 0.25],
    [PART.legFR, -0.16, 0.25],
    [PART.legBL, 0.16, -0.25],
    [PART.legBR, -0.16, -0.25],
  ];
  for (const [part, x, z] of legs) b.add(cyl(0.055, 0.05, 0.55), face, part, [x, 0.55, z], { p: [x, 0.27, z] });
  const hp: V3 = [0, 0.86, 0.42];
  b.add(box(0.3, 0.36, 0.38, 0.13), face, PART.head, hp, { p: [0, 0.9, 0.66] });
  b.add(new THREE.IcosahedronGeometry(1, 1), wool, PART.head, hp, { p: [0, 1.1, 0.6], s: [0.17, 0.12, 0.15] });
  pair(b, () => ball(), face, PART.head, PART.head, hp, { p: [0.21, 0.96, 0.6], r: [0, 0, -0.3], s: [0.11, 0.04, 0.06] });
  pair(b, () => ball(), "#ffffff", PART.head, PART.head, hp, { p: [0.08, 0.96, 0.84], s: [0.045, 0.05, 0.02] });
  pair(b, () => ball(), "#16121a", PART.head, PART.head, hp, { p: [0.08, 0.955, 0.855], s: [0.022, 0.03, 0.01] });
  b.add(new THREE.IcosahedronGeometry(1, 1), wool, PART.tail, [0, 0.8, -0.5], { p: [0, 0.78, -0.55], s: [0.1, 0.1, 0.1] });
  return b.build();
}

/* ------------------------------------------------------------------ goat */

export function buildGoat() {
  const b = new RigBuilder();
  const coat = "#f1ebe0";
  const dark = "#4a3c34";
  const horn = "#8f8478";
  b.add(box(0.42, 0.48, 0.95, 0.18), coat, PART.body, [0, 0, 0], { p: [0, 0.78, 0] });
  b.add(ball(), dark, PART.body, [0, 0, 0], { p: [0, 0.98, -0.05], s: [0.16, 0.06, 0.4] });
  const legs: [number, number, number][] = [
    [PART.legFL, 0.14, 0.35],
    [PART.legFR, -0.14, 0.35],
    [PART.legBL, 0.14, -0.35],
    [PART.legBR, -0.14, -0.35],
  ];
  for (const [part, x, z] of legs) {
    b.add(cyl(0.055, 0.045, 0.6), coat, part, [x, 0.6, z], { p: [x, 0.3, z] });
    b.add(cyl(0.05, 0.055, 0.1), dark, part, [x, 0.6, z], { p: [x, 0.05, z] });
  }
  const hp: V3 = [0, 0.95, 0.4];
  b.add(box(0.2, 0.36, 0.22, 0.08), coat, PART.head, hp, { p: [0, 1.05, 0.5], r: [-0.3, 0, 0] });
  b.add(box(0.24, 0.26, 0.38, 0.1), coat, PART.head, hp, { p: [0, 1.24, 0.66], r: [0.35, 0, 0] });
  b.add(cone(0.05, 0.18), dark, PART.head, hp, { p: [0, 1.02, 0.76], r: [Math.PI, 0, 0] });
  pair(b, () => cone(0.045, 0.32), horn, PART.head, PART.head, hp, { p: [0.07, 1.45, 0.52], r: [-0.9, 0, -0.2] });
  pair(b, () => ball(), coat, PART.head, PART.head, hp, { p: [0.17, 1.3, 0.6], r: [0, 0, 0.5], s: [0.11, 0.035, 0.05] });
  pair(b, () => ball(), "#ffd34d", PART.head, PART.head, hp, { p: [0.11, 1.3, 0.75], s: [0.04, 0.04, 0.03] });
  pair(b, () => ball(), "#16121a", PART.head, PART.head, hp, { p: [0.125, 1.3, 0.765], s: [0.02, 0.012, 0.02] });
  b.add(cone(0.05, 0.16), dark, PART.tail, [0, 0.95, -0.46], { p: [0, 1.04, -0.5], r: [-0.6, 0, 0] });
  return b.build();
}

/* ------------------------------------------------------------------- dog */

export function buildDog() {
  const b = new RigBuilder();
  const fur = "#e88a3a";
  const cream = "#fff3df";
  b.add(box(0.32, 0.32, 0.64, 0.13), fur, PART.body, [0, 0, 0], { p: [0, 0.46, 0] });
  b.add(ball(), cream, PART.body, [0, 0, 0], { p: [0, 0.4, 0.12], s: [0.13, 0.12, 0.26] });
  b.add(cyl(0.15, 0.15, 0.05, 10), "#d8423a", PART.head, [0, 0.58, 0.26], { p: [0, 0.6, 0.31], r: [1.2, 0, 0] });
  const legs: [number, number, number][] = [
    [PART.legFL, 0.1, 0.22],
    [PART.legFR, -0.1, 0.22],
    [PART.legBL, 0.1, -0.22],
    [PART.legBR, -0.1, -0.22],
  ];
  for (const [part, x, z] of legs) {
    b.add(cyl(0.055, 0.05, 0.34), fur, part, [x, 0.38, z], { p: [x, 0.2, z] });
    b.add(ball(), cream, part, [x, 0.38, z], { p: [x, 0.04, z + 0.02], s: [0.06, 0.045, 0.075] });
  }
  const hp: V3 = [0, 0.58, 0.28];
  b.add(box(0.36, 0.32, 0.32, 0.13), fur, PART.head, hp, { p: [0, 0.74, 0.42] });
  b.add(box(0.2, 0.15, 0.18, 0.06), cream, PART.head, hp, { p: [0, 0.68, 0.62] });
  b.add(ball(), "#1d1820", PART.head, hp, { p: [0, 0.73, 0.71], s: [0.035, 0.03, 0.03] });
  pair(b, () => ball(), cream, PART.head, PART.head, hp, { p: [0.11, 0.7, 0.55], s: [0.08, 0.07, 0.04] });
  pair(b, () => cone(0.07, 0.16, 4), fur, PART.head, PART.head, hp, { p: [0.11, 0.96, 0.4], r: [0, 0.78, -0.15] });
  pair(b, () => ball(), "#1d1820", PART.head, PART.head, hp, { p: [0.09, 0.8, 0.58], s: [0.03, 0.04, 0.02] });
  // curly tail
  const tp: V3 = [0, 0.58, -0.3];
  b.add(new THREE.TorusGeometry(0.08, 0.04, 6, 10, Math.PI * 1.5), fur, PART.tail, tp, { p: [0, 0.68, -0.34], r: [0, Math.PI / 2, 0] });
  b.add(ball(), cream, PART.tail, tp, { p: [0, 0.75, -0.3], s: [0.045, 0.045, 0.045] });
  return b.build();
}

/* ------------------------------------------------------------------- cat */

/** Sitting cat (loaf-ish). */
export function buildCat() {
  const b = new RigBuilder();
  const fur = "#f2f2f2";
  const pinkN = "#f28aa0";
  b.add(ball(), fur, PART.body, [0, 0, 0], { p: [0, 0.2, -0.02], s: [0.17, 0.2, 0.19] });
  pair(b, () => ball(), fur, PART.body, PART.body, [0, 0, 0], { p: [0.1, 0.1, -0.06], s: [0.08, 0.1, 0.13] });
  pair(b, () => cyl(0.035, 0.035, 0.24), fur, PART.body, PART.body, [0, 0, 0], { p: [0.06, 0.12, 0.12] });
  pair(b, () => ball(), fur, PART.body, PART.body, [0, 0, 0], { p: [0.06, 0.015, 0.15], s: [0.045, 0.025, 0.06] });
  const hp: V3 = [0, 0.36, 0.06];
  b.add(ball(), fur, PART.head, hp, { p: [0, 0.46, 0.08], s: [0.15, 0.13, 0.13] });
  pair(b, () => cone(0.06, 0.12, 4), fur, PART.head, PART.head, hp, { p: [0.08, 0.58, 0.06], r: [0, 0.78, -0.25] });
  pair(b, () => ball(), "#9be35a", PART.head, PART.head, hp, { p: [0.055, 0.48, 0.19], s: [0.032, 0.04, 0.02] });
  pair(b, () => ball(), "#16121a", PART.head, PART.head, hp, { p: [0.055, 0.48, 0.2], s: [0.01, 0.03, 0.01] });
  b.add(ball(), pinkN, PART.head, hp, { p: [0, 0.445, 0.205], s: [0.018, 0.013, 0.01] });
  const tp: V3 = [0, 0.05, -0.2];
  b.add(cyl(0.032, 0.036, 0.28, 6), fur, PART.tail, tp, { p: [0, 0.15, -0.27], r: [-0.55, 0, 0] });
  b.add(cyl(0.03, 0.032, 0.2, 6), fur, PART.tail, tp, { p: [0, 0.34, -0.33], r: [0.35, 0, 0] });
  b.add(ball(), fur, PART.tail, tp, { p: [0, 0.44, -0.3], s: [0.034, 0.034, 0.034] });
  return b.build();
}

/* ----------------------------------------------------------------- birds */

type WingSpec = {
  shoulder: V3;
  inner: { len: number; chord: number; color: string };
  tip: { len: number; chord: number; color: string; sweep: number; tipColor?: string };
};

function wings(b: RigBuilder, w: WingSpec) {
  const [sx, sy, sz] = w.shoulder;
  const ix = sx + w.inner.len / 2;
  const tx = sx + w.inner.len * 0.92;
  pair(b, () => ball(8, 5), w.inner.color, PART.wingL, PART.wingR, [0, 0, 0], {
    p: [ix, sy, sz],
    s: [w.inner.len / 2 + 0.02, w.inner.chord * 0.12, w.inner.chord / 2],
  });
  pair(b, () => ball(8, 5), w.tip.color, PART.tipL, PART.tipR, [tx, sy, sz], {
    p: [tx + w.tip.len / 2, sy, sz - w.tip.sweep / 2],
    r: [0, w.tip.sweep / w.tip.len, 0],
    s: [w.tip.len / 2, w.inner.chord * 0.1, w.tip.chord / 2],
  });
  if (w.tip.tipColor) {
    pair(b, () => ball(8, 5), w.tip.tipColor, PART.tipL, PART.tipR, [tx, sy, sz], {
      p: [tx + w.tip.len * 0.85, sy, sz - w.tip.sweep * 0.85],
      r: [0, w.tip.sweep / w.tip.len, 0],
      s: [w.tip.len * 0.2, w.inner.chord * 0.1 + 0.005, w.tip.chord * 0.38],
    });
  }
}

export const GULL_SHOULDER: V3 = [0.09, 0.05, 0.05];
export function buildGull() {
  const b = new RigBuilder();
  const white = "#ffffff";
  const grey = "#a9b8c8";
  b.add(ball(), white, PART.body, [0, 0, 0], { p: [0, 0, 0], s: [0.13, 0.13, 0.32] });
  b.add(ball(), grey, PART.body, [0, 0, 0], { p: [0, 0.07, -0.05], s: [0.1, 0.06, 0.24] });
  const hp: V3 = [0, 0.05, 0.2];
  b.add(ball(), white, PART.head, hp, { p: [0, 0.1, 0.3], s: [0.1, 0.1, 0.11] });
  b.add(cone(0.03, 0.15, 5), "#ffc531", PART.head, hp, { p: [0, 0.085, 0.45], r: [Math.PI / 2, 0, 0] });
  b.add(ball(), "#e8452e", PART.head, hp, { p: [0, 0.07, 0.43], s: [0.012, 0.015, 0.02] });
  pair(b, () => ball(), "#16121a", PART.head, PART.head, hp, { p: [0.065, 0.13, 0.34], s: [0.022, 0.026, 0.02] });
  b.add(ball(), grey, PART.tail, [0, 0.02, -0.25], { p: [0, 0.03, -0.38], s: [0.09, 0.02, 0.13] });
  pair(b, () => cyl(0.012, 0.012, 0.16, 4), "#f29a3a", PART.body, PART.body, [0, 0, 0], { p: [0.05, -0.17, -0.02] });
  wings(b, {
    shoulder: GULL_SHOULDER,
    inner: { len: 0.4, chord: 0.24, color: grey },
    tip: { len: 0.42, chord: 0.17, color: grey, sweep: 0.14, tipColor: "#22202a" },
  });
  return b.build();
}

export const SWALLOW_SHOULDER: V3 = [0.04, 0.025, 0.03];
export function buildSwallow() {
  const b = new RigBuilder();
  const blue = "#2a3f8f";
  b.add(ball(), blue, PART.body, [0, 0, 0], { s: [0.06, 0.06, 0.15] });
  b.add(ball(), "#fff8ec", PART.body, [0, 0, 0], { p: [0, -0.018, 0], s: [0.052, 0.045, 0.12] });
  const hp: V3 = [0, 0.02, 0.09];
  b.add(ball(), blue, PART.head, hp, { p: [0, 0.03, 0.14], s: [0.05, 0.05, 0.055] });
  b.add(ball(), "#e2572c", PART.head, hp, { p: [0, 0.01, 0.17], s: [0.035, 0.03, 0.03] });
  b.add(cone(0.012, 0.04, 4), "#16121a", PART.head, hp, { p: [0, 0.03, 0.205], r: [Math.PI / 2, 0, 0] });
  pair(b, () => cone(0.012, 0.18, 4), blue, PART.tail, PART.tail, [0, 0.0, -0.12], { p: [0.03, 0, -0.22], r: [-Math.PI / 2, 0.3, 0] });
  pair(b, () => cyl(0.006, 0.006, 0.06, 3), "#3a2a2a", PART.body, PART.body, [0, 0, 0], { p: [0.02, -0.07, 0] });
  wings(b, {
    shoulder: SWALLOW_SHOULDER,
    inner: { len: 0.14, chord: 0.09, color: blue },
    tip: { len: 0.22, chord: 0.07, color: blue, sweep: 0.14 },
  });
  return b.build();
}

export const EAGLE_SHOULDER: V3 = [0.14, 0.07, 0.06];
export function buildEagle() {
  const b = new RigBuilder();
  const brown = "#6e4a2c";
  const dark = "#3e2a1c";
  b.add(ball(), brown, PART.body, [0, 0, 0], { s: [0.2, 0.2, 0.5] });
  const hp: V3 = [0, 0.08, 0.35];
  b.add(ball(), "#fbf6ec", PART.head, hp, { p: [0, 0.12, 0.5], s: [0.14, 0.14, 0.17] });
  b.add(cone(0.06, 0.16, 5), "#f7b52c", PART.head, hp, { p: [0, 0.1, 0.68], r: [Math.PI / 2 + 0.3, 0, 0] });
  pair(b, () => ball(), "#16121a", PART.head, PART.head, hp, { p: [0.09, 0.16, 0.56], s: [0.025, 0.03, 0.025] });
  b.add(ball(), "#fbf6ec", PART.tail, [0, 0.02, -0.4], { p: [0, 0.02, -0.65], s: [0.18, 0.03, 0.22] });
  wings(b, {
    shoulder: EAGLE_SHOULDER,
    inner: { len: 0.65, chord: 0.5, color: brown },
    tip: { len: 0.6, chord: 0.38, color: brown, sweep: 0.08, tipColor: dark },
  });
  return b.build();
}

/* ---------------------------------------------------------------- insects */

export const BUTTERFLY_SHOULDER: V3 = [0.012, 0.0, 0.0];
/** White wings — tinted per instance via instanceColor. */
export function buildButterfly() {
  const b = new RigBuilder();
  b.add(ball(6, 4), "#1d1820", PART.body, [0, 0, 0], { s: [0.014, 0.014, 0.075] });
  b.add(ball(6, 4), "#1d1820", PART.body, [0, 0, 0], { p: [0, 0.006, 0.07], s: [0.016, 0.016, 0.016] });
  pair(b, () => ball(8, 4), "#ffffff", PART.wingL, PART.wingR, [0, 0, 0], {
    p: [0.075, 0, 0.03],
    r: [0, 0.35, 0],
    s: [0.07, 0.006, 0.05],
  });
  pair(b, () => ball(8, 4), "#ffffff", PART.wingL, PART.wingR, [0, 0, 0], {
    p: [0.055, 0, -0.035],
    r: [0, -0.4, 0],
    s: [0.05, 0.006, 0.04],
  });
  pair(b, () => ball(6, 4), "#2a2230", PART.wingL, PART.wingR, [0, 0, 0], {
    p: [0.11, 0.004, 0.045],
    s: [0.022, 0.006, 0.02],
  });
  return b.build();
}

export function buildDragonfly() {
  const b = new RigBuilder();
  b.add(ball(6, 4), "#2f7de1", PART.body, [0, 0, 0], { p: [0, 0, -0.06], s: [0.012, 0.012, 0.11] });
  b.add(ball(6, 4), "#1fb8a0", PART.body, [0, 0, 0], { p: [0, 0.004, 0.04], s: [0.018, 0.018, 0.03] });
  pair(b, () => ball(6, 4), "#3ae07a", PART.body, PART.body, [0, 0, 0], { p: [0.012, 0.01, 0.075], s: [0.014, 0.014, 0.014] });
  for (const z of [0.045, 0.015]) {
    pair(b, () => ball(8, 4), "#dff6ff", PART.wingL, PART.wingR, [0, 0, 0], {
      p: [0.075, 0.016, z],
      s: [0.075, 0.004, 0.014],
    });
  }
  return b.build();
}

/* ------------------------------------------------------------------ water */

export function buildFish() {
  const b = new RigBuilder();
  b.add(ball(), "#7ec8ec", PART.body, [0, 0, 0], { p: [0, 0, 0.02], s: [0.06, 0.11, 0.26] });
  b.add(ball(), "#2f6fa8", PART.body, [0, 0, 0], { p: [0, 0.045, 0.0], s: [0.045, 0.07, 0.22] });
  b.add(cone(0.1, 0.16, 4), "#2f6fa8", PART.body, [0, 0, 0], { p: [0, 0, -0.3], r: [-Math.PI / 2, 0, 0], s: [0.3, 1, 1] });
  pair(b, () => ball(), "#16121a", PART.body, PART.body, [0, 0, 0], { p: [0.045, 0.02, 0.18], s: [0.018, 0.022, 0.018] });
  return b.build();
}

export function buildWhale() {
  const b = new RigBuilder();
  const back = "#3c4f70";
  const belly = "#e7eef6";
  b.add(ball(14, 9), back, PART.body, [0, 0, 0], { p: [0, 0, 0.5], s: [1.8, 1.6, 6.8] });
  b.add(ball(12, 8), belly, PART.body, [0, 0, 0], { p: [0, -0.55, 1.6], s: [1.45, 1.15, 5.2] });
  b.add(ball(10, 6), back, PART.body, [0, 0, 0], { p: [0, 0.2, -5.2], s: [0.9, 0.9, 2.6] });
  b.add(cone(0.4, 0.8, 5), back, PART.body, [0, 0, 0], { p: [0, 1.55, -2.6], r: [-0.7, 0, 0] });
  pair(b, () => ball(10, 6), belly, PART.body, PART.body, [0, 0, 0], {
    p: [2.3, -0.9, 2.4],
    r: [0, -0.55, -0.45],
    s: [2.4, 0.16, 0.6],
  });
  // flukes
  pair(b, () => ball(10, 6), back, PART.body, PART.body, [0, 0, 0], {
    p: [1.05, 0.2, -7.4],
    r: [0, 0.45, 0],
    s: [1.5, 0.14, 0.7],
  });
  for (const [x, z] of [
    [0, 6.5],
    [0.5, 5.6],
    [-0.5, 5.6],
    [0, 4.6],
  ])
    b.add(ball(6, 4), "#2c3c58", PART.body, [0, 0, 0], { p: [x, 1.05 - (6.5 - z) * 0.05, z], s: [0.18, 0.12, 0.18] });
  pair(b, () => ball(), "#16121a", PART.body, PART.body, [0, 0, 0], { p: [1.35, -0.2, 4.4], s: [0.12, 0.14, 0.12] });
  return b.build();
}
