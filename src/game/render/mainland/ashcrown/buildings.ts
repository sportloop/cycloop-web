import * as THREE from "three";
import { at, mergeParts, paint, type Geo } from "../../props/countryside-geo";
import { pball, pbox, pcyl, place, prod, rbox, v3, withSway } from "../../props/kit";
import { ASH } from "./props";

/**
 * The summit plateau's buildings and furniture as painted geometry (vertex
 * colours, local space, floor at y = 0, +Z = front): the alpine hotel, the
 * Crater Café, the souvenir kiosk, the observatory, the weather station, the
 * cyclists' monument, flags and a team car's roof rack.
 *
 * Every building is closed: walls run up to the underside of their roof (the
 * gables are part of the wall prism) and footings reach `FOOT` m into the
 * ground, so nothing floats or shows daylight on the plateau's slight fall.
 */

const FOOT = 1.2;
const STONE = "#b3a793";
const STONE_DARK = "#8f8473";
const RENDER = "#f3ecdc";
const TIMBER = "#a86f42";
const TIMBER_DARK = "#70482c";
const GLASS = "#34536e";
const FRAME = "#f8f4ea";
const SHUTTER = "#b5322e";
const SLATE = "#596273";

/** A prism running along X (`len` m, centred): its section given as [z, y] points. */
function prismX(section: [number, number][], len: number, hex: string): Geo {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(section.map(([z, y]) => new THREE.Vector2(z, y))), { depth: len, bevelEnabled: false, steps: 1 });
  g.rotateY(-Math.PI / 2);
  return paint(at(g, len / 2, 0, 0), hex);
}

/** The same along Z (section as [x, y]). */
function prismZ(section: [number, number][], len: number, hex: string): Geo {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(section.map(([x, y]) => new THREE.Vector2(x, y))), { depth: len, bevelEnabled: false, steps: 1 });
  return paint(at(g, 0, 0, -len / 2), hex);
}

/** Wall section of a gabled storey: `d` wide, up from `y0` to the eave and the ridge. */
const gable = (d: number, y0: number, eave: number, ridge: number): [number, number][] => [
  [-d / 2, y0],
  [d / 2, y0],
  [d / 2, eave],
  [0, ridge],
  [-d / 2, eave],
];

/** Section of the roof lying on that gable: both slopes as one chevron, `over` m past the walls, `t` thick. */
function chevron(d: number, eave: number, ridge: number, over: number, t: number): [number, number][] {
  const m = (ridge - eave) / (d / 2);
  const e = d / 2 + over;
  const ye = eave - m * over;
  const up = t * Math.hypot(1, m);
  return [
    [-e, ye],
    [0, ridge],
    [e, ye],
    [e, ye + up],
    [0, ridge + up],
    [-e, ye + up],
  ];
}

/** A window on a wall facing +Z at (x, y = sill, z), turned by `ry` about the building's centre. */
function windowGeo(x: number, y: number, z: number, w: number, h: number, shutter?: string): Geo[] {
  const out = [pbox(w + 0.24, h + 0.24, 0.1, FRAME, x, y - 0.12, z), pbox(w, h, 0.14, GLASS, x, y, z), pbox(0.07, h, 0.17, FRAME, x, y, z), pbox(w + 0.4, 0.1, 0.3, FRAME, x, y - 0.2, z + 0.05)];
  if (shutter) for (const s of [-1, 1]) out.push(pbox(w * 0.42, h + 0.16, 0.12, shutter, x + s * (w / 2 + 0.16 + w * 0.21), y - 0.08, z + 0.02));
  return out;
}

const turned = (parts: Geo[], ry: number) => place(mergeParts(parts), 0, 0, 0, ry);

/** Balcony: slab, posts and rails along X. */
function balcony(x0: number, x1: number, y: number, z: number, depth: number): Geo[] {
  const w = x1 - x0;
  const c = (x0 + x1) / 2;
  const out = [pbox(w, 0.2, depth, TIMBER_DARK, c, y - 0.2, z + depth / 2)];
  const zr = z + depth - 0.08;
  const n = Math.max(2, Math.round(w / 0.55));
  for (let k = 0; k <= n; k += 1) out.push(pbox(k % 4 ? 0.12 : 0.16, 0.95, 0.07, TIMBER, x0 + 0.08 + ((w - 0.16) * k) / n, y, zr));
  out.push(pbox(w, 0.1, 0.14, TIMBER_DARK, c, y + 0.95, zr));
  for (const x of [x0 + 0.08, x1 - 0.08]) out.push(pbox(0.1, 0.1, depth, TIMBER_DARK, x, y + 0.95, z + depth / 2));
  // Brackets under it, and flower boxes along the rail.
  for (let x = x0 + 0.5; x < x1; x += 2.6) out.push(prod(v3(x, y - 0.95, z), v3(x, y - 0.15, z + depth - 0.2), 0.08, TIMBER_DARK, 5));
  for (let x = x0 + 1.1; x < x1 - 0.8; x += 2.2) {
    out.push(pbox(1.2, 0.22, 0.25, TIMBER_DARK, x, y + 0.6, zr + 0.18));
    for (let k = -2; k <= 2; k += 1) out.push(pball(0.16, k % 2 ? "#e0405a" : "#f27ba6", x + k * 0.24, y + 0.88, zr + 0.2, 0.8, 5));
  }
  return out;
}

export const HOTEL = { w: 28, d: 13, bay: 8.4, bayOut: 2.2, signY: 11.15, signZ: 13 / 2 + 2.2 + 0.1 };

/** The Grand Hotel Ashcrown: stone ground floor, rendered middle, timber top under a broad slate roof, with a gabled centre bay. */
export function hotel(): Geo {
  const { w: W, d: D, bay: BW, bayOut: BO } = HOTEL;
  const p: Geo[] = [];
  const f = D / 2;
  const E = 9.8;
  const R = 15.2;
  // Footing, three storeys, attic.
  p.push(pbox(W + 0.5, FOOT + 0.35, D + 0.5, STONE_DARK, 0, -FOOT, 0));
  p.push(pbox(W, 3.7, D, STONE, 0, 0.2, 0));
  p.push(pbox(W - 0.2, 3.1, D - 0.2, RENDER, 0, 3.85, 0));
  p.push(pbox(W + 0.1, 0.24, D + 0.1, TIMBER_DARK, 0, 3.8, 0));
  p.push(prismX(gable(D, 6.85, E, R), W, TIMBER));
  p.push(pbox(W + 0.14, 0.24, D + 0.14, TIMBER_DARK, 0, 6.8, 0));
  p.push(prismX(chevron(D, E, R, 1.5, 0.34), W + 2.8, SLATE));
  // Ridge cap and barge boards.
  p.push(pbox(W + 2.9, 0.26, 0.5, "#454d5c", 0, R + 0.42, 0));
  for (const s of [-1, 1]) {
    const b = prismX(chevron(D, E - 0.28, R - 0.28, 1.5, 0.3), 0.22, TIMBER_DARK);
    p.push(at(b, s * (W / 2 + 1.3), 0, 0));
  }
  // Centre bay: the full height, a gable facing the road; its roof runs back into the main one.
  const bz0 = 1;
  const bl = f + BO - bz0;
  const bc = bz0 + bl / 2;
  const BE = 10.2;
  const BR = 14.4;
  p.push(pbox(BW + 0.4, FOOT + 0.35, bl + 0.2, STONE_DARK, 0, -FOOT, bc));
  p.push(pbox(BW, 3.7, bl, STONE, 0, 0.2, bc));
  p.push(at(prismZ(gable(BW, 3.85, BE, BR), bl, RENDER), 0, 0, bc));
  p.push(pbox(BW + 0.1, 0.24, bl + 0.1, TIMBER_DARK, 0, 3.8, bc));
  p.push(pbox(BW + 0.12, 0.2, bl + 0.12, TIMBER_DARK, 0, 6.85, bc));
  p.push(at(prismZ(chevron(BW, BE, BR, 1.1, 0.3), bl + 1.3, SLATE), 0, 0, bc + 0.65));
  p.push(at(prismZ(chevron(BW, BE - 0.26, BR - 0.26, 1.1, 0.28), 0.22, TIMBER_DARK), 0, 0, f + BO + 1.2));
  const bf = f + BO;
  // Entrance: double door under a timber canopy on posts, two steps.
  p.push(pbox(3.0, 2.8, 0.12, TIMBER_DARK, 0, 0.3, bf), pbox(1.25, 2.4, 0.18, GLASS, -0.68, 0.4, bf), pbox(1.25, 2.4, 0.18, GLASS, 0.68, 0.4, bf));
  p.push(pbox(4.6, 0.3, 2.2, STONE_DARK, 0, 0, bf + 1.1), pbox(5.4, 0.15, 3, STONE_DARK, 0, 0, bf + 1.4));
  for (const s of [-1, 1]) p.push(pbox(0.22, 3.1, 0.22, TIMBER_DARK, s * 2.1, 0.2, bf + 1.9));
  p.push(pbox(5.2, 0.24, 2.6, SLATE, 0, 3.25, bf + 1.2));
  for (const s of [-1, 1]) p.push(...windowGeo(s * 3.1, 1.2, bf, 1.1, 1.5));
  for (const x of [-2.5, 0, 2.5]) p.push(...windowGeo(x, 4.85, bf, 1.2, 1.5, SHUTTER));
  for (const x of [-2.3, 0, 2.3]) p.push(...windowGeo(x, 7.8, bf, 1.2, 1.6));
  // Wings, front and back.
  for (const x of [-12, -9.2, -6.4, 6.4, 9.2, 12]) {
    p.push(...windowGeo(x, 1.1, f, 1.7, 1.9));
    p.push(...windowGeo(x, 4.75, f - 0.1, 1.1, 1.55, SHUTTER));
    p.push(...windowGeo(x, 7.6, f, 1.1, 1.5));
  }
  for (const s of [-1, 1]) {
    const a = s < 0 ? -W / 2 + 0.4 : BW / 2 + 0.2;
    const b = s < 0 ? -BW / 2 - 0.2 : W / 2 - 0.4;
    p.push(...balcony(a, b, 7.15, f, 1.25));
  }
  const rear: Geo[] = [];
  for (const x of [-11.5, -7.7, -3.8, 0, 3.8, 7.7, 11.5]) {
    rear.push(...windowGeo(x, 1.2, f, 1.3, 1.5));
    rear.push(...windowGeo(x, 4.75, f - 0.1, 1.1, 1.5, SHUTTER));
    rear.push(...windowGeo(x, 7.6, f, 1.1, 1.4));
  }
  p.push(turned(rear, Math.PI));
  for (const ry of [Math.PI / 2, -Math.PI / 2]) {
    const side: Geo[] = [];
    for (const x of [-3.6, 0, 3.6]) {
      side.push(...windowGeo(x, 1.2, W / 2, 1.2, 1.5));
      side.push(...windowGeo(x, 4.75, W / 2 - 0.1, 1.1, 1.5, SHUTTER));
      side.push(...windowGeo(x, 7.6, W / 2, 1.1, 1.4));
    }
    side.push(...windowGeo(0, 11, W / 2, 1.3, 1.5));
    p.push(turned(side, ry));
  }
  // Chimneys through the back slope.
  for (const x of [-8.5, 8.5]) p.push(pbox(1.2, 5.2, 1.0, STONE, x, 12, -2.4), pbox(1.5, 0.25, 1.3, STONE_DARK, x, 17.2, -2.4));
  return mergeParts(p);
}

export const CAFE = { w: 15, d: 8, terrace: 7, deck: 0.3, signY: 4.35, signZ: 8 / 2 + 1.25 };

/** The Crater Café: a stone refuge under a red roof, a big timber terrace with parasols in front. */
export function cafe(): Geo {
  const { w: W, d: D, terrace: T, deck } = CAFE;
  const p: Geo[] = [];
  const f = D / 2;
  const E = 4.2;
  const R = 7.4;
  p.push(pbox(W + 0.4, FOOT + deck, D + 0.4, STONE_DARK, 0, -FOOT, 0));
  p.push(pbox(W, 4.0, D, STONE, 0, deck - 0.1, 0));
  p.push(prismX(gable(D, 4.0, E, R), W, TIMBER));
  p.push(pbox(W + 0.1, 0.22, D + 0.1, TIMBER_DARK, 0, 3.95, 0));
  p.push(prismX(chevron(D, E, R, 1.1, 0.28), W + 2, "#a8443a"));
  p.push(pbox(W + 2.1, 0.22, 0.44, "#82342d", 0, R + 0.32, 0));
  for (const s of [-1, 1]) p.push(at(prismX(chevron(D, E - 0.24, R - 0.24, 1.1, 0.26), 0.2, TIMBER_DARK), s * (W / 2 + 0.9), 0, 0));
  // Front: double door, two big windows each side (the sign board stands on the eave).
  p.push(pbox(2.2, 2.5, 0.12, TIMBER_DARK, 0, deck, f), pbox(0.9, 2.1, 0.18, GLASS, -0.5, deck + 0.15, f), pbox(0.9, 2.1, 0.18, GLASS, 0.5, deck + 0.15, f));
  for (const x of [-5.6, -2.9, 2.9, 5.6]) p.push(...windowGeo(x, 1.25, f, 1.7, 1.55));
  for (const s of [-1, 1]) p.push(pbox(0.14, 1.5, 0.14, TIMBER_DARK, s * 2.2, 3.4, f + 1.0));
  const rear: Geo[] = [];
  for (const x of [-5, -1.7, 1.7, 5]) rear.push(...windowGeo(x, 1.4, f, 1.1, 1.3, SHUTTER));
  p.push(turned(rear, Math.PI));
  for (const ry of [Math.PI / 2, -Math.PI / 2]) {
    const side: Geo[] = [];
    for (const x of [-2, 2]) side.push(...windowGeo(x, 1.4, W / 2, 1.1, 1.3, SHUTTER));
    side.push(...windowGeo(0, 4.7, W / 2, 1, 1.1));
    p.push(turned(side, ry));
  }
  p.push(pbox(1.1, 3.6, 0.9, STONE, 4.2, 5.4, -1.8), pbox(1.35, 0.22, 1.15, STONE_DARK, 4.2, 9, -1.8));
  // Terrace: deck on a footing, rail with a gap for the steps, tables, parasols, stools.
  const tw = W + 1;
  const zt = f + T;
  p.push(pbox(tw, FOOT + deck, T, "#a37a52", 0, -FOOT, f + T / 2));
  for (let k = 1; k < 8; k += 1) p.push(pbox(tw, 0.015, 0.06, "#85603d", 0, deck, f + (T * k) / 8));
  p.push(pbox(3, 0.15, 0.9, "#8d6845", 0, 0, zt + 0.45));
  const rail = (x0: number, z0: number, x1: number, z1: number) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.6));
    for (let k = 0; k <= n; k += 1) p.push(pbox(0.1, 0.95, 0.1, TIMBER_DARK, x0 + ((x1 - x0) * k) / n, deck, z0 + ((z1 - z0) * k) / n));
    for (const y of [deck + 0.5, deck + 0.95]) p.push(prod(v3(x0, y, z0), v3(x1, y, z1), 0.05, TIMBER, 5));
  };
  const hx = tw / 2 - 0.1;
  rail(-hx, f + 0.4, -hx, zt - 0.1);
  rail(hx, f + 0.4, hx, zt - 0.1);
  rail(-hx, zt - 0.1, -1.6, zt - 0.1);
  rail(1.6, zt - 0.1, hx, zt - 0.1);
  CAFE_TABLES.forEach(([x, z], k) => {
    p.push(pcyl(0.6, 0.6, 0.07, FRAME, x, deck + 0.73, z, 12), pcyl(0.05, 0.05, 0.73, "#555b63", x, deck, z, 6), pcyl(0.3, 0.35, 0.06, "#555b63", x, deck, z, 8));
    p.push(pcyl(0.04, 0.04, 1.7, "#e9e4d8", x, deck + 0.8, z, 6));
    p.push(at(paint(new THREE.ConeGeometry(1.75, 0.65, 8), k % 2 ? "#f2c84b" : ASH.red), x, deck + 2.7, z));
    for (const s of [-1, 1]) p.push(pcyl(0.24, 0.24, 0.06, TIMBER, x + s * 1.0, deck + 0.42, z, 8), pcyl(0.04, 0.16, 0.42, "#555b63", x + s * 1.0, deck, z, 6));
  });
  // Bike rack beside the steps, on the ground.
  for (let k = 0; k < 6; k += 1) p.push(prod(v3(3 + k * 0.75, -0.2, zt + 1.1), v3(3 + k * 0.75, 0.8, zt + 1.1), 0.035, "#4a4f57", 5));
  p.push(prod(v3(2.8, 0.8, zt + 1.1), v3(7, 0.8, zt + 1.1), 0.04, "#4a4f57", 5));
  return mergeParts(p);
}

/** Terrace tables (café local x, z): seated guests go either side (± 1.0 m in x). */
export const CAFE_TABLES: [number, number][] = [
  [-5.6, 6.2],
  [-2.8, 8.9],
  [2.8, 8.9],
  [5.6, 6.2],
  [-5.8, 9.4],
  [5.8, 9.4],
];

export const KIOSK = { w: 4.6, d: 3.2, signY: 3.05, signZ: 3.2 / 2 + 0.55 };

/** Souvenir kiosk: a timber hut with a counter, striped awning, a jersey rail and a postcard stand. */
export function kiosk(): Geo {
  const { w: W, d: D } = KIOSK;
  const p: Geo[] = [];
  const f = D / 2;
  p.push(pbox(W + 0.3, FOOT + 0.15, D + 0.3, STONE_DARK, 0, -FOOT, 0));
  p.push(pbox(W, 2.6, D, "#3f7f86", 0, 0.1, 0));
  p.push(prismX(gable(D, 2.6, 2.75, 3.9), W, "#3f7f86"));
  p.push(prismX(chevron(D, 2.75, 3.9, 0.5, 0.16), W + 0.8, SLATE));
  // Counter opening with shelves of things behind.
  p.push(pbox(3.4, 1.25, 0.08, "#26323a", 0, 1.1, f), pbox(3.8, 0.12, 0.6, TIMBER, 0, 1.0, f + 0.25));
  for (let k = 0; k < 9; k += 1) p.push(pbox(0.22, 0.3, 0.1, ["#e2483d", "#f6c945", "#2f7fd1", "#f8f4ea"][k % 4], -1.5 + k * 0.37, 1.15 + (k % 2) * 0.55, f + 0.03));
  // Awning in stripes.
  for (let k = 0; k < 8; k += 1) {
    const g = new THREE.BoxGeometry(0.475, 0.07, 1.35);
    g.rotateX(0.32);
    p.push(at(paint(g, k % 2 ? FRAME : ASH.red), -1.66 + k * 0.475, 2.42, f + 0.62));
  }
  // Jersey rail (polka dot, yellow, green) on the right wall side, postcards on the left.
  p.push(prod(v3(2.6, 1.75, f + 0.4), v3(4.4, 1.75, f + 0.4), 0.04, "#4a4f57", 5));
  for (const x of [2.6, 4.4]) p.push(pcyl(0.05, 0.05, 1.95, "#4a4f57", x, -0.2, f + 0.4, 5));
  ([FRAME, "#f6c945", "#3c9a56"] as const).forEach((c, k) => {
    const x = 2.95 + k * 0.55;
    p.push(pbox(0.42, 0.62, 0.1, c, x, 1.05, f + 0.4));
    for (const s of [-1, 1]) p.push(pbox(0.14, 0.26, 0.1, c, x + s * 0.24, 1.4, f + 0.4));
    if (k === 0) for (const [a, b] of [[-0.1, 1.2], [0.1, 1.35], [-0.1, 1.5]]) p.push(pball(0.055, ASH.red, x + a, b, f + 0.45, 1, 5));
  });
  p.push(pcyl(0.05, 0.05, 1.8, "#4a4f57", -3.1, -0.2, f + 0.5, 5));
  for (let k = 0; k < 3; k += 1) p.push(pbox(0.55, 0.36, 0.5, ["#64c3e8", "#f27ba6", "#7cc855"][k], -3.1, 0.45 + k * 0.42, f + 0.5));
  return mergeParts(p);
}

/** The observatory: a drum with a white dome, its slit open to the sky, and a flat-roofed annex. */
export function summitObservatory(): Geo {
  const p: Geo[] = [];
  const R = 6.2;
  p.push(pcyl(R + 0.5, R + 0.5, FOOT + 0.3, STONE_DARK, 0, -FOOT, 0, 28));
  p.push(pcyl(R, R, 5.2, "#e2dccf", 0, 0.2, 0, 28));
  p.push(pcyl(R + 0.3, R + 0.3, 0.5, "#aca496", 0, 5.2, 0, 28));
  p.push(at(paint(new THREE.SphereGeometry(R + 0.05, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), ASH.dome), 0, 5.65, 0));
  // The slit (a dark gore of the sphere, proud of the dome) with a rail down either side, and the telescope's nose.
  p.push(at(paint(new THREE.SphereGeometry(R + 0.16, 3, 12, Math.PI / 2 - 0.13, 0.26, 0.18, 1.2), "#28313d"), 0, 5.65, 0));
  for (const s of [-1, 1]) p.push(at(paint(new THREE.SphereGeometry(R + 0.3, 1, 12, Math.PI / 2 + s * 0.15 - 0.025, 0.05, 0.1, 1.32), "#c8c6bf"), 0, 5.65, 0));
  p.push(prod(v3(0, 8.2, 3.2), v3(0, 10.6, 6.6), 0.55, "#e8e5dc", 10));
  for (const a of [-0.9, 0.9, Math.PI - 0.6, Math.PI, Math.PI + 0.6]) p.push(turned(windowGeo(0, 2, R - 0.02, 1, 1.4), a));
  // Annex.
  p.push(pbox(8.3, FOOT + 0.3, 6.3, STONE_DARK, 8.8, -FOOT, 0));
  p.push(pbox(8, 3.5, 6, "#e2dccf", 8.8, 0.2, 0), pbox(8.5, 0.35, 6.5, "#8e8a85", 8.8, 3.6, 0));
  p.push(pbox(1.3, 2.3, 0.12, "#3a4656", 9.6, 0.3, 3), pbox(1.8, 0.2, 1, STONE_DARK, 9.6, 0.1, 3.5));
  for (const x of [7, 11.6]) p.push(...windowGeo(x, 1.4, 3, 1, 1.2));
  p.push(prod(v3(11.5, 3.9, -1.6), v3(11.5, 10.5, -1.6), 0.08, "#9aa2ab", 5), prod(v3(10.6, 9.4, -1.6), v3(12.4, 9.4, -1.6), 0.05, "#9aa2ab", 5));
  const dish = new THREE.SphereGeometry(1, 12, 5, 0, Math.PI * 2, 0, 1.0);
  dish.rotateX(-0.9);
  p.push(at(paint(dish, "#d5d8da"), 8, 4.3, -1.2), pcyl(0.1, 0.1, 0.9, "#9aa2ab", 8, 3.9, -1.2, 6));
  return mergeParts(p);
}

/** Weather station: instrument hut, louvred screen and a lattice mast (~13 m). */
export function weatherStation(): Geo {
  const p: Geo[] = [];
  p.push(pbox(3.9, FOOT + 0.15, 3.1, STONE_DARK, 0, -FOOT, 0));
  p.push(pbox(3.6, 2.4, 2.8, FRAME, 0, 0.1, 0), prismX(gable(2.8, 2.4, 2.5, 3.1), 3.6, FRAME), prismX(chevron(2.8, 2.5, 3.1, 0.35, 0.14), 4.2, "#c8473b"));
  p.push(pbox(0.9, 1.9, 0.1, "#3a4656", -0.8, 0.15, 1.4), ...windowGeo(0.9, 1, 1.4, 0.8, 0.8));
  // Stevenson screen.
  for (const x of [3.3, 4.1]) for (const z of [0.4, 1.1]) p.push(pbox(0.08, 1.5, 0.08, FRAME, x, -0.3, z));
  for (let k = 0; k < 5; k += 1) p.push(pbox(1.1, 0.09, 1.0, k % 2 ? "#e6e2d6" : FRAME, 3.7, 1.2 + k * 0.16, 0.75));
  p.push(pbox(1.2, 0.1, 1.1, FRAME, 3.7, 2.02, 0.75));
  // Lattice mast.
  const H = 13;
  const r = 0.42;
  const leg = (k: number, y: number) => v3(-4 + Math.cos((k * Math.PI * 2) / 3) * r, y, Math.sin((k * Math.PI * 2) / 3) * r);
  p.push(pbox(1.6, FOOT + 0.1, 1.6, STONE_DARK, -4, -FOOT, 0));
  for (let k = 0; k < 3; k += 1) {
    p.push(prod(leg(k, 0), leg(k, H), 0.06, k ? FRAME : ASH.red, 5));
    for (let y = 0; y < H - 0.1; y += 1.3) p.push(prod(leg(k, y), leg(k + 1, y + 1.3), 0.035, Math.floor(y / 2.6) % 2 ? ASH.red : FRAME, 4));
  }
  p.push(prod(v3(-5.3, H, 0), v3(-2.7, H, 0), 0.05, "#9aa2ab", 5), prod(v3(-4, H, 0), v3(-4, H + 1.4, 0), 0.04, "#9aa2ab", 5));
  for (const a of [0, 2.1, 4.2]) p.push(pball(0.16, ASH.red, -5.3 + Math.cos(a) * 0.35, H + 0.4, Math.sin(a) * 0.35, 1, 6), prod(v3(-5.3, H + 0.4, 0), v3(-5.3 + Math.cos(a) * 0.35, H + 0.4, Math.sin(a) * 0.35), 0.025, "#9aa2ab", 4));
  p.push(prod(v3(-5.3, H, 0), v3(-5.3, H + 0.45, 0), 0.03, "#9aa2ab", 4));
  p.push(pbox(0.9, 0.1, 0.25, ASH.red, -2.6, H + 0.35, 0), prod(v3(-2.7, H, 0), v3(-2.7, H + 0.4, 0), 0.03, "#9aa2ab", 4));
  for (const [x, z] of [[-9, 0], [-1.6, 4.4], [-1.6, -4.4]]) p.push(prod(v3(-4, 9.5, 0), v3(x, -0.3, z), 0.025, "#8d949b", 4));
  return mergeParts(p);
}

/** The cyclists' monument: a bronze rider out of the saddle, arm raised, on a stepped plinth (~6 m; plate on +Z; the rider faces +X). */
export function cyclistMonument(): Geo {
  const p: Geo[] = [];
  const B = "#8a5a33";
  const BD = "#6b4426";
  p.push(pbox(7, FOOT + 0.25, 4.6, STONE_DARK, 0, -FOOT, 0), pbox(6, 0.3, 3.6, STONE, 0, 0.25, 0), rbox(4.8, 1.7, 2.0, "#ddd5c4", 0, 0.55, 0, 0.08));
  const y0 = 2.25;
  const k = 1.75;
  const P = (x: number, y: number, z: number) => v3(x * k, y0 + y * k, z * k);
  const rod = (a: [number, number, number], b: [number, number, number], r: number, c = B) => p.push(prod(P(...a), P(...b), r * k, c, 8));
  for (const x of [-0.52, 0.54]) {
    p.push(paint(at(new THREE.TorusGeometry(0.34 * k, 0.035 * k, 6, 22), x * k, y0 + 0.36 * k, 0), BD));
    for (let a = 0; a < 4; a += 1) rod([x + Math.cos((a * Math.PI) / 4) * 0.34, 0.36 + Math.sin((a * Math.PI) / 4) * 0.34, 0], [x - Math.cos((a * Math.PI) / 4) * 0.34, 0.36 - Math.sin((a * Math.PI) / 4) * 0.34, 0], 0.008, BD);
  }
  // Frame.
  rod([-0.52, 0.36, 0], [-0.02, 0.32, 0], 0.022, BD);
  rod([-0.02, 0.32, 0], [-0.16, 0.86, 0], 0.028, BD);
  rod([-0.16, 0.84, 0], [-0.52, 0.36, 0], 0.02, BD);
  rod([-0.02, 0.32, 0], [0.4, 0.78, 0], 0.03, BD);
  rod([-0.14, 0.8, 0], [0.38, 0.86, 0], 0.028, BD);
  rod([0.36, 0.95, 0], [0.54, 0.36, 0], 0.026, BD);
  rod([0.36, 0.95, -0.2], [0.36, 0.95, 0.2], 0.022, BD);
  rod([-0.3, 0.9, 0], [-0.04, 0.9, 0], 0.045, BD);
  // Rider: legs, torso, arms, head.
  const hip: [number, number, number] = [-0.02, 1.06, 0];
  const sh: [number, number, number] = [0.2, 1.56, 0];
  rod([hip[0], hip[1], 0.1], [0.24, 0.72, 0.1], 0.075);
  rod([0.24, 0.72, 0.1], [0.06, 0.24, 0.1], 0.055);
  rod([0.0, 0.2, 0.1], [0.18, 0.22, 0.1], 0.045);
  rod([hip[0], hip[1], -0.1], [0.14, 0.82, -0.1], 0.075);
  rod([0.14, 0.82, -0.1], [-0.08, 0.5, -0.1], 0.055);
  rod([-0.12, 0.46, -0.1], [0.05, 0.47, -0.1], 0.045);
  rod(hip, sh, 0.15);
  p.push(pball(0.16 * k, B, sh[0] * k, y0 + sh[1] * k, 0, 1, 10), pball(0.16 * k, B, hip[0] * k, y0 + hip[1] * k, 0, 1, 10));
  rod([sh[0], sh[1], -0.14], [0.36, 1.26, -0.2], 0.05);
  rod([0.36, 1.26, -0.2], [0.38, 0.97, -0.18], 0.045);
  rod([sh[0], sh[1], 0.14], [0.26, 1.86, 0.22], 0.05);
  rod([0.26, 1.86, 0.22], [0.36, 2.14, 0.2], 0.045);
  p.push(pball(0.07 * k, B, 0.37 * k, y0 + 2.18 * k, 0.2 * k, 1, 8));
  rod([sh[0], sh[1], 0], [0.28, 1.74, 0], 0.06);
  p.push(pball(0.125 * k, B, 0.3 * k, y0 + 1.82 * k, 0, 1.15, 10), pball(0.135 * k, BD, 0.28 * k, y0 + 1.89 * k, 0, 0.7, 10));
  return mergeParts(p);
}

/** A flagpole (8 m) … */
export function flagPole(): Geo {
  return mergeParts([pcyl(0.06, 0.1, 8.2, "#e9eaec", 0, -0.2, 0, 8), pball(0.14, "#f2c84b", 0, 8.1, 0, 1, 8), pbox(0.7, FOOT + 0.15, 0.7, STONE_DARK, 0, -FOOT, 0)]);
}

/** … and its flag: vertical stripes of `colours` (cloth; streams towards +X). */
export function flagCloth(colours: readonly string[], phase: number): Geo {
  const W = 2.4;
  const n = colours.length;
  const parts = colours.map((c, k) => {
    const g = new THREE.PlaneGeometry(W / n, 1.5, 3, 2);
    return paint(at(g, 0.08 + (W * (k + 0.5)) / n, 7.05, 0), c);
  });
  return withSway(mergeParts(parts), (p) => Math.max(0, p.x - 0.1) * 0.55, phase);
}

/** Wooden bench (1.9 m, facing +Z). */
export function bench(): Geo {
  return mergeParts([pbox(1.9, 0.09, 0.5, TIMBER, 0, 0.42, 0), pbox(1.9, 0.4, 0.07, TIMBER, 0, 0.6, -0.24), pbox(0.12, 0.62, 0.45, STONE_DARK, -0.75, -0.2, 0), pbox(0.12, 0.62, 0.45, STONE_DARK, 0.75, -0.2, 0)]);
}

/** Coin telescope on a post (looks towards +Z). */
export function telescope(): Geo {
  const tube = new THREE.CylinderGeometry(0.17, 0.12, 0.8, 8).rotateX(Math.PI / 2);
  return mergeParts([paint(at(tube, 0, 1.4, 0.05), "#2c5e8f"), pcyl(0.07, 0.1, 1.5, "#555b63", 0, -0.2, 0, 6)]);
}
