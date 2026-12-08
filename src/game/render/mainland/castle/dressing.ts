import * as THREE from "three";
import { at, paint, paintBy, textGeometry } from "../../props/countryside-geo";
import { FLOWERS, PAL, merge, pbox, pcyl, withSway } from "../../props/kit";
import { oliveTree } from "../../props/vegetation";
import { STONE, archShape, flagCloth, type LocalWindow } from "./buildings";
import type { Geo } from "./common";
import { Mesher } from "./house";

/**
 * Dressing pieces for the middle of the castle climb and the summit
 * courtyard: hillside chapel, wayside shrines, terraced dry-stone walls,
 * olive trees, banner poles, fête pavilions, carts, barrels, flower tubs and
 * the KOM podium. Local space, vertex-coloured, front = +Z, ground at y 0;
 * each piece is a few hundred triangles at most so they bake cheaply.
 */

const pickR = <T>(rng: () => number, arr: readonly T[]) => arr[Math.floor(rng() * arr.length) % arr.length];

// ---------------------------------------------------------------- chapel

/**
 * Small hillside chapel (≈ 7 × 11 m): whitewashed nave, terracotta roof,
 * bell-gable over the door, round apse, a porch bench. Front +Z.
 * `foundation`: plinth depth below the floor.
 */
export function chapelGeometry(foundation: number): { geo: Geo; windows: LocalWindow[]; size: { w: number; d: number } } {
  const W = 6.4;
  const L = 10;
  const H = 5.2;
  const m = new Mesher();
  const wall = "#f4ecdc";
  const quoin = "#dccbaa";
  m.box(0, -foundation, -L / 2, W + 0.8, foundation + 0.35, L + 0.8, STONE.dark, "+x-x+y+z-z", { low: STONE.deep });
  m.box(0, 0, -L / 2, W, H, L, wall, "+x-x+z-z");
  for (const sx of [-1, 1]) for (const z of [0, -L]) m.box((sx * W) / 2, 0, z, 0.35, H, 0.35, quoin, "+x-x+z-z");
  // Gable roof (ridge along Z).
  const rh = W * 0.42;
  const xe = W / 2 + 0.45;
  const ye = H - 0.4 * (rh / (W / 2));
  const z0 = 0.4;
  const z1 = -L - 0.4;
  const top = H + rh;
  m.quad([xe, ye, z0], [xe, ye, z1], [0, top, z1], [0, top, z0], STONE.roof, [STONE.roof, STONE.roof, STONE.roofDark, STONE.roofDark]);
  m.quad([-xe, ye, z1], [-xe, ye, z0], [0, top, z0], [0, top, z1], STONE.roof, [STONE.roof, STONE.roof, STONE.roofDark, STONE.roofDark]);
  m.quad([xe, ye, z1], [xe, ye, z0], [W / 2, H, z0], [W / 2, H, z1], STONE.roofDark);
  m.quad([-xe, ye, z0], [-xe, ye, z1], [-W / 2, H, z1], [-W / 2, H, z0], STONE.roofDark);
  m.tri([-W / 2, H, 0], [W / 2, H, 0], [0, top - 0.1, 0], wall);
  m.tri([W / 2, H, -L], [-W / 2, H, -L], [0, top - 0.1, -L], wall);
  // Bell gable above the front: pierced wall with a bell.
  const bg = 0.02;
  m.box(0, top - 0.6, bg, 2.4, 3.4, 0.5, wall, "+x-x+z-z");
  m.tri([-1.2, top + 2.8, bg + 0.25], [1.2, top + 2.8, bg + 0.25], [0, top + 3.6, bg + 0.25], wall);
  m.tri([1.2, top + 2.8, bg - 0.25], [-1.2, top + 2.8, bg - 0.25], [0, top + 3.6, bg - 0.25], wall);
  m.quad([1.2, top + 2.8, bg + 0.25], [1.2, top + 2.8, bg - 0.25], [0, top + 3.6, bg - 0.25], [0, top + 3.6, bg + 0.25], STONE.roofDark);
  m.quad([-1.2, top + 2.8, bg - 0.25], [-1.2, top + 2.8, bg + 0.25], [0, top + 3.6, bg + 0.25], [0, top + 3.6, bg - 0.25], STONE.roofDark);
  m.panel(0, top + 0.4, bg + 0.26, 1.0, 1.7, "#3a3140");
  m.blob(0, top + 0.95, bg + 0.3, 0.32, 0.38, 0.18, STONE.gold);
  // Cross on top.
  m.box(0, top + 3.6, bg, 0.12, 1.0, 0.12, STONE.gold, "+x-x+z-z+y");
  m.box(0, top + 4.2, bg, 0.6, 0.12, 0.12, STONE.gold, "+x-x+z-z+y-y");
  const parts: Geo[] = [m.build()];
  const windows: LocalWindow[] = [];
  // Door + rose window + side windows.
  archShape(parts, 0, 0, 0.03, 1.6, 2.9, "#6a3f22", 0.1);
  archShape(parts, 0, 0, 0.01, 2.1, 3.3, quoin, 0.06);
  const rose = new THREE.CylinderGeometry(0.55, 0.55, 0.1, 10);
  rose.rotateX(Math.PI / 2);
  parts.push(paint(at(rose, 0, H - 0.2, 0.05), "#3f6fae"));
  windows.push({ p: new THREE.Vector3(0, H - 0.2, 0.09), w: 1.0, h: 1.0, kind: "church", arched: true });
  for (const s of [-1, 1])
    for (const z of [-3, -7]) {
      archShape(parts, s * (W / 2 + 0.02), 1.8, z, 0.7, 1.9, STONE.glass, 0.08, (s * Math.PI) / 2);
      windows.push({ p: new THREE.Vector3(s * (W / 2 + 0.08), 1.8 + 0.95, z), w: 0.66, h: 1.85, kind: "church", arched: true, yaw: (s * Math.PI) / 2 });
    }
  // Apse.
  const apse = new THREE.CylinderGeometry(W / 2 - 0.5, W / 2 - 0.5, H - 1.2, 10, 1, true, Math.PI / 2, Math.PI);
  parts.push(paint(at(apse, 0, (H - 1.2) / 2, -L), wall));
  const apseRoof = new THREE.ConeGeometry(W / 2 - 0.2, 1.8, 10, 1, true, Math.PI / 2, Math.PI);
  parts.push(paint(at(apseRoof, 0, H - 1.2 + 0.9, -L), STONE.roof));
  // Steps.
  for (let i = 0; i < 3; i++) parts.push(pbox(3.2 - i * 0.5, 0.16, 1.2 - i * 0.3, STONE.cap, 0, -0.3 + i * 0.15, 0.7 - i * 0.15));
  return { geo: merge(parts), windows, size: { w: W + 1, d: L + W / 2 + 1.5 } };
}

// ---------------------------------------------------------------- shrine

/** Wayside shrine: stone pillar with a niche, little tiled roof, flowers at its foot (front +Z). */
export function shrineGeometry(rng: () => number): Geo {
  const m = new Mesher();
  m.box(0, -0.6, 0, 1.3, 0.9, 1.0, STONE.dark, "+x-x+y+z-z");
  m.box(0, 0.3, 0, 0.9, 2.1, 0.7, "#f1e7d3", "+x-x+z-z");
  m.panel(0, 1.25, 0.36, 0.56, 0.8, "#2f5a9a");
  m.blob(0, 1.6, 0.4, 0.14, 0.24, 0.08, "#fbf6ec");
  m.blob(0, 1.9, 0.41, 0.11, 0.11, 0.06, STONE.gold);
  // Roof.
  m.quad([-0.65, 2.35, 0.55], [0.65, 2.35, 0.55], [0.65, 2.85, 0], [-0.65, 2.85, 0], STONE.roof);
  m.quad([0.65, 2.35, -0.55], [-0.65, 2.35, -0.55], [-0.65, 2.85, 0], [0.65, 2.85, 0], STONE.roofDark);
  m.tri([0.6, 2.4, 0.5], [0.6, 2.4, -0.5], [0.6, 2.82, 0], "#f1e7d3");
  m.tri([-0.6, 2.4, -0.5], [-0.6, 2.4, 0.5], [-0.6, 2.82, 0], "#f1e7d3");
  m.box(0, 2.85, 0, 0.08, 0.5, 0.08, STONE.iron, "+x-x+z-z+y");
  m.box(0, 3.1, 0, 0.32, 0.08, 0.08, STONE.iron, "+x-x+z-z+y-y");
  // Flowers + candle lantern.
  for (let i = 0; i < 4; i++) m.blob(-0.45 + i * 0.3, 0.38, 0.62, 0.17, 0.14, 0.14, i % 2 ? PAL.leaf : pickR(rng, FLOWERS));
  m.box(0.32, 0.3, 0.5, 0.16, 0.24, 0.16, "#fbe6a2", "+x-x+z-z+y");
  return m.build();
}

// ---------------------------------------------------------------- terraces

/** Dry-stone terrace wall between two world points (bottom follows the terrain, top level-ish). */
export function terraceWall(ax: number, ay: number, az: number, bx: number, by: number, bz: number, h = 1.1): Geo {
  const m = new Mesher();
  const dx = bx - ax;
  const dz = bz - az;
  const L = Math.hypot(dx, dz) || 1;
  const nx = (-dz / L) * 0.3;
  const nz = (dx / L) * 0.3;
  const top = "#d2c4a8";
  const face = "#b9a98d";
  const lo = "#9c8c72";
  const a0: [number, number, number] = [ax - nx, ay - 0.4, az - nz];
  const b0: [number, number, number] = [bx - nx, by - 0.4, bz - nz];
  const a1: [number, number, number] = [ax - nx, ay + h, az - nz];
  const b1: [number, number, number] = [bx - nx, by + h, bz - nz];
  const a2: [number, number, number] = [ax + nx, ay + h, az + nz];
  const b2: [number, number, number] = [bx + nx, by + h, bz + nz];
  const a3: [number, number, number] = [ax + nx, ay - 0.4, az + nz];
  const b3: [number, number, number] = [bx + nx, by - 0.4, bz + nz];
  m.quad(b0, a0, a1, b1, face, [lo, lo, face, face]);
  m.quad(a3, b3, b2, a2, face, [lo, lo, face, face]);
  m.quad(a1, a2, b2, b1, top);
  return m.build();
}

let olive: { hi: Geo; lo: Geo } | null = null;
/** Olive tree (hi / impostor), cached; caller clones. */
export function oliveGeo(): { hi: Geo; lo: Geo } {
  if (!olive) {
    const t = oliveTree();
    const strip = (g: Geo) => {
      const c = g.index ? g.toNonIndexed() : g.clone();
      for (const n of Object.keys(c.attributes)) if (!["position", "normal", "color"].includes(n)) c.deleteAttribute(n);
      return c;
    };
    olive = { hi: strip(t.hi), lo: strip(t.lo) };
  }
  return { hi: olive.hi.clone(), lo: olive.lo.clone() };
}

// ---------------------------------------------------------------- banners, tents, carts

/** Tall wooden pole with a cross-bar and a long hanging heraldic banner. Returns solid + cloth (local). */
export function bannerPole(h: number, colours: [string, string], phase: number): { pole: Geo; cloth: Geo } {
  const pole = merge([
    pcyl(0.08, 0.1, h, "#5c3b22", 0, 0, 0, 6),
    pbox(1.7, 0.1, 0.1, "#5c3b22", 0.0, h - 0.5, 0),
    pcyl(0.13, 0.13, 0.16, STONE.gold, 0, h, 0, 6),
  ]);
  const bw = 1.4;
  const bh = Math.min(4.2, h * 0.55);
  const cloth = flagCloth(bh, bw, colours, true, phase);
  // flagCloth runs along +X from the hoist; hang it: +X → −Y.
  cloth.rotateZ(-Math.PI / 2);
  cloth.translate(0, h - 0.55, 0.12);
  // Re-weight the sway to grow downwards.
  const sway = cloth.attributes.sway;
  const pos = cloth.attributes.position;
  for (let i = 0; i < pos.count; i++) sway.setX(i, Math.max(0, (h - 0.55 - pos.getY(i)) / bh) * 0.8);
  cloth.translate(-bw / 2 + 0.7, 0, 0);
  return { pole, cloth };
}

/** Round striped fête pavilion (medieval tournament tent) with a pennant. Front +Z. */
export function pavilionGeometry(colours: [string, string], r = 2.6, h = 2.4): { geo: Geo; cloth: Geo } {
  const n = 12;
  const m = new Mesher();
  const rt = r + 0.25;
  const roofH = r * 0.95;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const c = i % 2 ? colours[1] : colours[0];
    const p = (a: number, rr: number, y: number): [number, number, number] => [Math.sin(a) * rr, y, Math.cos(a) * rr];
    // Walls (front two panels open as the entrance).
    if (i !== 0 && i !== n - 1) m.quad(p(a0, r, 0), p(a1, r, 0), p(a1, r, h), p(a0, r, h), c);
    else m.quad(p(a1, r, h), p(a0, r, h), p(a0, r, h - 0.5), p(a1, r, h - 0.5), c);
    // Inner side (visible through the entrance).
    m.quad(p(a1, r - 0.02, 0), p(a0, r - 0.02, 0), p(a0, r - 0.02, h), p(a1, r - 0.02, h), "#f3e6c8");
    // Scalloped valance + cone roof.
    m.quad(p(a0, rt, h - 0.45), p(a1, rt, h - 0.45), p(a1, rt, h), p(a0, rt, h), i % 2 ? colours[0] : colours[1]);
    m.tri(p(a0, rt, h), p(a1, rt, h), [0, h + roofH, 0], c);
    m.tri(p(a1, rt, h), p(a0, rt, h), [0, h, 0], "#e8d9b8");
  }
  m.box(0, h + roofH - 0.1, 0, 0.08, 1.4, 0.08, "#5c3b22", "+x-x+z-z+y");
  const pen = new THREE.BufferGeometry();
  pen.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0.35, 0, 0, -0.35, 0, 1.6, 0, 0]), 3));
  pen.computeVertexNormals();
  const cloth = withSway(paint(pen, colours[0]), (q) => (q.x / 1.6) * 1.3, r);
  cloth.translate(0.05, h + roofH + 0.9, 0);
  return { geo: m.build(), cloth };
}

/** Hay cart: plank bed with sides, two spoked wheels, shafts, a heap of hay or barrels. Along local Z. */
export function cartGeometry(rng: () => number, hay = true): Geo {
  const m = new Mesher();
  const wood = "#a8703f";
  const dark = "#7a4b2a";
  m.box(0, 0.75, 0, 1.6, 0.14, 2.6, wood, "+x-x+y+z-z-y");
  for (const s of [-1, 1]) m.box(s * 0.78, 0.89, 0, 0.06, 0.45, 2.6, dark, "+x-x+y+z-z");
  m.box(0, 0.89, -1.28, 1.6, 0.45, 0.06, dark, "+x-x+y+z-z");
  for (const s of [-1, 1]) m.box(s * 0.35, 0.6, 1.9, 0.08, 0.08, 1.8, dark, "+x-x+y-y+z");
  const parts: Geo[] = [m.build()];
  for (const s of [-1, 1]) {
    const wheel = new THREE.TorusGeometry(0.55, 0.07, 3, 10);
    wheel.rotateY(Math.PI / 2);
    parts.push(paint(at(wheel, s * 0.9, 0.55, -0.2), dark));
    const hub = new THREE.CylinderGeometry(0.1, 0.1, 0.2, 6);
    hub.rotateZ(Math.PI / 2);
    parts.push(paint(at(hub, s * 0.9, 0.55, -0.2), "#3a2a1a"));
    for (let k = 0; k < 3; k++) {
      const sp = new THREE.BoxGeometry(0.05, 1.05, 0.05);
      sp.rotateX((k * Math.PI) / 3);
      parts.push(paint(at(sp, s * 0.9, 0.55, -0.2), dark));
    }
  }
  if (hay) {
    const g = new THREE.IcosahedronGeometry(1, 0);
    g.scale(0.85, 0.55, 1.3);
    parts.push(paint(at(g, 0, 1.25, -0.05), PAL.straw));
  } else {
    for (const [x, z] of [
      [-0.35, -0.6],
      [0.35, -0.6],
      [0, 0.4],
    ])
      parts.push(barrelGeometry(rng).translate(x, 0.82, z));
  }
  return merge(parts);
}

/** Wooden barrel (8-sided, hoops). */
export function barrelGeometry(_rng?: () => number): Geo {
  return merge([pcyl(0.34, 0.34, 0.9, "#9a6436", 0, 0, 0, 8), pcyl(0.36, 0.36, 0.08, "#3a3d46", 0, 0.15, 0, 8), pcyl(0.36, 0.36, 0.08, "#3a3d46", 0, 0.67, 0, 8)]);
}

/** Stone flower tub with a mound of flowers. */
export function flowerTub(rng: () => number): Geo {
  const m = new Mesher();
  m.box(0, 0, 0, 1.0, 0.55, 1.0, "#d8ccb4", "+x-x+z-z+y", { low: "#b9ab93" });
  m.blob(0, 0.62, 0, 0.48, 0.3, 0.48, PAL.leaf);
  const col = pickR(rng, FLOWERS);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng();
    m.blob(Math.cos(a) * 0.26, 0.78 + (i % 2) * 0.06, Math.sin(a) * 0.26, 0.1, 0.09, 0.1, col);
  }
  return m.build();
}

/** Hay bale (seat for spectators). */
export function hayBale(): Geo {
  const m = new Mesher();
  m.box(0, 0, 0, 1.2, 0.5, 0.6, PAL.straw, "+x-x+y+z-z", { top: PAL.strawLight, low: PAL.strawDark });
  return m.build();
}

// ---------------------------------------------------------------- KOM finish

/**
 * KOM podium + polka-dot backdrop arch (front +Z): three stepped blocks
 * (2 · 1 · 3), "KOM" lettering on the arch, flower tubs either side.
 */
export function komPodiumGeometry(rng: () => number): Geo {
  const m = new Mesher();
  const white = "#fbf6ec";
  const red = "#e2483d";
  m.box(0, 0, 0, 1.6, 1.0, 1.4, white, "+x-x+y+z-z", { top: red });
  m.box(-1.65, 0, 0, 1.6, 0.7, 1.4, white, "+x-x+y+z-z", { top: red });
  m.box(1.65, 0, 0, 1.6, 0.45, 1.4, white, "+x-x+y+z-z", { top: red });
  // Backdrop.
  m.box(0, 0, -1.4, 6.6, 3.8, 0.2, white, "+x-x+y+z-z");
  for (const s of [-1, 1]) m.box(s * 3.4, 0, -1.4, 0.3, 4.6, 0.3, "#c7ccd6", "+x-x+y+z-z");
  m.box(0, 4.2, -1.4, 7.1, 0.8, 0.3, red, "+x-x+y+z-z-y");
  const parts: Geo[] = [m.build()];
  // Polka dots.
  const dot = new THREE.CircleGeometry(0.2, 8);
  for (let i = 0; i < 26; i++) {
    const x = -3 + ((i * 0.618 * 6) % 6);
    const y = 0.4 + ((i * 0.37 * 3.2) % 3.2);
    parts.push(paint(at(dot.clone(), x, y, -1.29), red));
  }
  for (const [x, n] of [
    [0, "1"],
    [-1.65, "2"],
    [1.65, "3"],
  ] as const) {
    const h = x === 0 ? 1.0 : x < 0 ? 0.7 : 0.45;
    parts.push(at(textGeometry(n, 0.32, red, 0.6), x, h * 0.45, 0.71));
  }
  parts.push(at(textGeometry("KOM", 0.55, white, 0.55), 0, 4.35, -1.24));
  for (const s of [-1, 1]) parts.push(flowerTub(rng).translate(s * 2.9, 0, 0.6));
  return merge(parts);
}

/** Paint a flat lawn / flower-bed disc patch (top only, terrain-hugging is the caller's job). */
export function lawnDisc(r: number, hex = "#6fa84a", rim = "#cdbfa4"): Geo {
  const parts: Geo[] = [];
  const g = new THREE.CircleGeometry(r, 16);
  g.rotateX(-Math.PI / 2);
  parts.push(paintBy(g, (_p, _n, out) => out.set(hex)));
  const ring = new THREE.RingGeometry(r, r + 0.35, 16);
  ring.rotateX(-Math.PI / 2);
  parts.push(paint(at(ring, 0, 0.02, 0), rim));
  return merge(parts);
}
