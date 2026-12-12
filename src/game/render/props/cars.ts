import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Shared road-vehicle models (mid fidelity, toon style): a saloon, hatchback,
 * estate, SUV, retro city car, pickup, panel van and campervan. Local space:
 * +Z = forward, ground at y = 0, centred on the wheelbase.
 *
 * Each body is a side silhouette (bonnet / cabin / boot profile with wheel
 * arches cut in) extruded across the car with rounded edges and a little
 * tumblehome, plus dark-glass panels (windscreen, side windows split by the
 * pillars, rear screen), wheels (tyre + rim + hub), head / tail lights,
 * bumpers, grille, plates and mirrors — ~440–620 triangles of body plus
 * ~290 of wheels.
 *
 * Two finishes:
 *  - `carGeometry(kind, colour)` (render/mainland/plateau/vehicles.ts):
 *    painted, wheels included, cached per kind + colour — parked cars;
 *  - `carModel(kind)`: body with a `paint` mask (1 = paintwork) and white
 *    paint for per-instance tinting, wheels listed separately so they can
 *    spin — moving traffic (render/traffic/vehicles.ts) and farm pickups.
 */

export type CarKind = "car" | "hatch" | "estate" | "suv" | "cinquecento" | "pickup" | "van" | "campervan";
export const CAR_KINDS: CarKind[] = ["car", "hatch", "estate", "suv", "cinquecento", "pickup", "van", "campervan"];

const GLASS = "#26324d";
const DARK = "#2a2c34";
const TRIM = "#d9dde3";
const TYRE = "#222329";
const RIM = "#c9cfd8";
const HEAD = "#fff6d6";
const TAIL = "#e2372d";
const PLATE = "#f4f4ee";

type ZY = [number, number];
/** A geometry part: `hex` null = paintwork (the car's colour). */
type Part = { g: THREE.BufferGeometry; hex: string | null };

type Spec = {
  L: number;
  W: number;
  /** Wheel radius, tyre width, axle z (front, rear). */
  R: number;
  tw: number;
  axles: [number, number];
  /** Underside of the body. */
  cl: number;
  /** Silhouette from the front-bottom corner over the top to the rear-bottom corner (arches are added). */
  top: ZY[];
  /** Second-tone upper body (closed polygon) — campervan. */
  upper?: { pts: ZY[]; hex: string };
  /** Cabin: tumblehome (m pulled in at the roof) from `belt` to `roof`. */
  belt: number;
  roof: number;
  tumble: number;
  /** Windscreen (base → top) and rear screen (top → base) lines on the silhouette. */
  screen: [ZY, ZY];
  back?: [ZY, ZY];
  /** Side glass: between y0 and y1, behind `front` / ahead of `rear` (lines) by the insets, split at `pillars`. */
  side: { y0: number; y1: number; front: [ZY, ZY]; rear: [ZY, ZY]; inF: number; inR: number; pillars: number[]; zMin?: number; zMax?: number };
  /** Lamps: [x (±), y (bottom), z (unused: they sit on the silhouette), w, h]. */
  head: [number, number, number, number, number];
  tail: [number, number, number, number, number];
  /** Bumpers: height band; their z (like the lamps') follows the silhouette. */
  bumper: { y: number; h: number; hex: string };
  mirror: ZY;
  extras?: (p: Part[], s: Spec) => void;
};

// ---------------------------------------------------------------- geometry helpers

const BEVEL_T = 0.07;
const BEVEL_S = 0.045;

/** Silhouette with wheel-arch notches cut into its bottom edge. */
function silhouette(s: Spec): ZY[] {
  const pts: ZY[] = [...s.top];
  const ra = s.R + 0.07;
  const bottom: ZY[] = [];
  const zr = s.top[s.top.length - 1][0];
  const zf = s.top[0][0];
  bottom.push([zr + 0.02, s.cl]);
  for (const zw of [...s.axles].sort((a, b) => a - b)) {
    bottom.push([zw - ra, s.cl]);
    for (let k = 0; k <= 8; k += 1) {
      const a = Math.PI - (k / 8) * Math.PI;
      bottom.push([zw + ra * Math.cos(a), Math.max(s.cl, s.R + ra * Math.sin(a))]);
    }
    bottom.push([zw + ra, s.cl]);
  }
  bottom.push([zf - 0.02, s.cl]);
  return [...pts, ...bottom];
}

/** Front-most (dir 1) / rear-most (dir -1) point of the silhouette's top edge at height y, bevel included. */
function endAt(s: Spec, y: number, dir: 1 | -1) {
  const pts = s.top;
  let best = dir > 0 ? -Infinity : Infinity;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const [z0, y0] = pts[i];
    const [z1, y1] = pts[i + 1];
    if ((y - y0) * (y - y1) > 0 || y0 === y1) continue;
    const z = z0 + ((z1 - z0) * (y - y0)) / (y1 - y0);
    best = dir > 0 ? Math.max(best, z) : Math.min(best, z);
  }
  if (!Number.isFinite(best)) best = dir > 0 ? pts[0][0] : pts[pts.length - 1][0];
  return best + dir * BEVEL_S;
}

/** Half width of the body at height y (cabin tumblehome). */
function halfW(s: Spec, y: number) {
  const f = THREE.MathUtils.clamp((y - s.belt) / (s.roof - s.belt), 0, 1);
  return s.W / 2 - s.tumble * f;
}

/** Extrude a (z, y) outline across the car's width with rounded edges + tumblehome. */
function extrude(s: Spec, outline: ZY[], width = s.W): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  const D = width - 2 * BEVEL_T;
  const g = new THREE.ExtrudeGeometry(shape, { depth: D, bevelEnabled: true, bevelThickness: BEVEL_T, bevelSize: BEVEL_S, bevelSegments: 1, steps: 1, curveSegments: 1 });
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 1) {
    // (sx, sy, sz) → (-(sz - D/2), sy, sx): a proper rotation (keeps the winding).
    const sx = p.getX(i);
    const sy = p.getY(i);
    const x = -(p.getZ(i) - D / 2);
    const k = halfW(s, sy) / (s.W / 2);
    p.setXYZ(i, x * k, sy, sx);
  }
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  const out = g.index ? g.toNonIndexed() : g;
  out.computeVertexNormals();
  return out;
}

/** Flat polygon (fan-triangulated, convex) facing `out`. */
function panel(pts: THREE.Vector3[], out: THREE.Vector3): THREE.BufferGeometry {
  const pos: number[] = [];
  const a = pts[0];
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 1; i < pts.length - 1; i += 1) {
    const b = pts[i];
    const c = pts[i + 1];
    u.subVectors(b, a);
    v.subVectors(c, a);
    const flip = u.cross(v).dot(out) < 0;
    const [p, q] = flip ? [c, b] : [b, c];
    pos.push(a.x, a.y, a.z, p.x, p.y, p.z, q.x, q.y, q.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Clip a convex (z, y) polygon to the half-plane n·p ≤ c. */
function clip(poly: ZY[], nz: number, ny: number, c: number): ZY[] {
  const out: ZY[] = [];
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const dp = nz * p[0] + ny * p[1] - c;
    const dq = nz * q[0] + ny * q[1] - c;
    if (dp <= 0) out.push(p);
    if (dp <= 0 !== dq <= 0) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/** Half-plane "behind" a line by `inset` (normal = the line's outward side: forward-up for a windscreen). */
function behind(poly: ZY[], [a, b]: [ZY, ZY], inset: number): ZY[] {
  const dz = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dz, dy);
  // Outward normal: (dy, -dz) for a base→top windscreen line, a top→base rear line.
  const nz = dy / l;
  const ny = -dz / l;
  return clip(poly, nz, ny, nz * a[0] + ny * a[1] - inset);
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y + h / 2, z);
  return g;
}

function cylX(r: number, w: number, seg: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, w, seg);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

/** Glass on the line a→b (fractions t0..t1 along it), inset `ix` from the sides, lifted off the body. */
function lineGlass(s: Spec, [a, b]: [ZY, ZY], t0: number, t1: number, ix: number): THREE.BufferGeometry {
  const dz = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dz, dy);
  const out = new THREE.Vector3(0, -dz / l, dy / l);
  const lift = BEVEL_S + 0.012;
  const pt = (t: number, side: number) => {
    const z = a[0] + dz * t + out.z * lift;
    const y = a[1] + dy * t + out.y * lift;
    return new THREE.Vector3(side * (halfW(s, y) - ix), y, z);
  };
  return panel([pt(t0, -1), pt(t0, 1), pt(t1, 1), pt(t1, -1)], out);
}

/** Wheel at (x, z): tyre + rim. */
function wheelParts(r: number, w: number, x: number, z: number): Part[] {
  return [
    { g: cylX(r, w, 10, x, r, z), hex: TYRE },
    { g: cylX(r * 0.64, w + 0.02, 8, x, r, z), hex: RIM },
  ];
}

// ---------------------------------------------------------------- model assembly

function assemble(s: Spec): { body: Part[]; wheels: [number, number, number, number][] } {
  const p: Part[] = [];
  p.push({ g: extrude(s, silhouette(s)), hex: null });
  if (s.upper) p.push({ g: extrude(s, s.upper.pts), hex: s.upper.hex });

  // Glass.
  p.push({ g: lineGlass(s, s.screen, 0.07, 0.93, 0.11), hex: GLASS });
  if (s.back) p.push({ g: lineGlass(s, s.back, 0.08, 0.92, 0.14), hex: GLASS });
  const sd = s.side;
  let win: ZY[] = [
    [sd.zMax ?? 9, sd.y0],
    [sd.zMax ?? 9, sd.y1],
    [sd.zMin ?? -9, sd.y1],
    [sd.zMin ?? -9, sd.y0],
  ];
  win = behind(win, sd.front, sd.inF);
  win = behind(win, sd.rear, sd.inR);
  const cuts = [...sd.pillars].sort((a, b) => b - a);
  const panes: ZY[][] = [];
  let rest = win;
  for (const zc of cuts) {
    panes.push(clip(rest, -1, 0, -(zc + 0.05))); // z ≥ zc + 0.05
    rest = clip(rest, 1, 0, zc - 0.05); // z ≤ zc - 0.05
  }
  panes.push(rest);
  for (const pane of panes) {
    if (pane.length < 3) continue;
    for (const side of [-1, 1]) {
      const pts = pane.map(([z, y]) => new THREE.Vector3(side * (halfW(s, y) + 0.012), y, z));
      p.push({ g: panel(pts, new THREE.Vector3(side, 0, 0)), hex: GLASS });
    }
  }

  // Lamps, bumpers, grille, plates, mirrors.
  // Lenses / grille / bumpers sit on the silhouette's ends at their height (proud by ~2 cm).
  const [hx, hy, , hw, hh] = s.head;
  const [tx, ty, , tww, th] = s.tail;
  const hz = endAt(s, hy + hh / 2, 1);
  const tz = endAt(s, ty + th / 2, -1);
  for (const k of [-1, 1]) {
    p.push({ g: box(hw, hh, 0.08, k * hx, hy, hz - 0.02), hex: HEAD });
    p.push({ g: box(tww, th, 0.08, k * tx, ty, tz + 0.02), hex: TAIL });
  }
  const b = s.bumper;
  const bf = endAt(s, b.y + b.h / 2, 1);
  const br = endAt(s, b.y + b.h / 2, -1);
  p.push({ g: box(s.W + 0.04, b.h, 0.24, 0, b.y, bf - 0.04), hex: b.hex });
  p.push({ g: box(s.W + 0.04, b.h, 0.24, 0, b.y, br + 0.04), hex: b.hex });
  p.push({ g: box(Math.max(0.3, hx * 2 - hw - 0.1), Math.max(0.1, hh * 0.8), 0.06, 0, hy - 0.01, endAt(s, hy, 1) - 0.01), hex: DARK });
  p.push({ g: box(0.5, 0.12, 0.03, 0, b.y + b.h * 0.25, bf + 0.085), hex: PLATE });
  p.push({ g: box(0.5, 0.12, 0.03, 0, b.y + b.h + 0.06, endAt(s, b.y + b.h + 0.12, -1) - 0.005), hex: PLATE });
  const [mz, my] = s.mirror;
  for (const k of [-1, 1]) {
    const x = k * (halfW(s, my) + BEVEL_S + 0.07);
    p.push({ g: box(0.15, 0.13, 0.08, x, my, mz), hex: null });
    p.push({ g: box(0.09, 0.04, 0.05, x - k * 0.1, my + 0.04, mz + 0.01), hex: DARK });
  }
  s.extras?.(p, s);

  const x = s.W / 2 - s.tw / 2 - 0.04;
  const wheels: [number, number, number, number][] = [];
  for (const z of s.axles) for (const k of [-1, 1]) wheels.push([k * x, z, s.R, s.tw]);
  return { body: p, wheels };
}

// ---------------------------------------------------------------- the line-up

const roofRails = (p: Part[], s: Spec, z0: number, z1: number) => {
  for (const k of [-1, 1]) {
    const x = k * (halfW(s, s.roof) - 0.12);
    p.push({ g: box(0.05, 0.05, z0 - z1, x, s.roof + BEVEL_S, (z0 + z1) / 2), hex: DARK });
    for (const z of [z0 - 0.08, z1 + 0.08]) p.push({ g: box(0.07, 0.07, 0.1, x, s.roof + BEVEL_S - 0.02, z), hex: DARK });
  }
};

const SPECS: Record<CarKind, Spec> = {
  // Four-door saloon (~4.4 m): long bonnet, fastback cabin, separate boot.
  car: {
    L: 4.4, W: 1.8, R: 0.32, tw: 0.22, axles: [1.36, -1.32], cl: 0.22,
    top: [[2.18, 0.3], [2.24, 0.5], [2.2, 0.68], [1.95, 0.77], [0.86, 0.9], [0.0, 1.4], [-0.95, 1.41], [-1.55, 0.98], [-2.08, 0.95], [-2.2, 0.86], [-2.21, 0.44], [-2.14, 0.3]],
    belt: 0.9, roof: 1.41, tumble: 0.16,
    screen: [[0.86, 0.9], [0.0, 1.4]],
    back: [[-0.95, 1.41], [-1.55, 0.98]],
    side: { y0: 0.96, y1: 1.33, front: [[0.86, 0.9], [0.0, 1.4]], rear: [[-0.95, 1.41], [-1.55, 0.98]], inF: 0.07, inR: 0.12, pillars: [-0.28] },
    head: [0.6, 0.58, 2.17, 0.36, 0.12], tail: [0.62, 0.66, -2.2, 0.34, 0.14],
    bumper: { y: 0.26, h: 0.22, hex: DARK }, mirror: [0.72, 0.94],
  },
  // Five-door hatchback (~4 m): short tail, steep hatch.
  hatch: {
    L: 3.95, W: 1.74, R: 0.31, tw: 0.21, axles: [1.24, -1.24], cl: 0.2,
    top: [[1.95, 0.3], [2.01, 0.5], [1.97, 0.68], [1.65, 0.79], [0.8, 0.9], [0.0, 1.46], [-1.5, 1.45], [-1.9, 1.0], [-1.97, 0.9], [-1.98, 0.42], [-1.92, 0.3]],
    belt: 0.9, roof: 1.46, tumble: 0.15,
    screen: [[0.8, 0.9], [0.0, 1.46]],
    back: [[-1.5, 1.45], [-1.9, 1.0]],
    side: { y0: 0.96, y1: 1.38, front: [[0.8, 0.9], [0.0, 1.46]], rear: [[-1.5, 1.45], [-1.9, 1.0]], inF: 0.07, inR: 0.26, pillars: [-0.45] },
    head: [0.58, 0.58, 1.93, 0.34, 0.12], tail: [0.62, 0.78, -1.98, 0.2, 0.24],
    bumper: { y: 0.25, h: 0.22, hex: DARK }, mirror: [0.66, 0.94],
  },
  // Estate (~4.65 m): long roof to an upright tailgate, roof rails, rear quarter windows.
  estate: {
    L: 4.65, W: 1.8, R: 0.32, tw: 0.22, axles: [1.44, -1.4], cl: 0.22,
    top: [[2.3, 0.3], [2.36, 0.5], [2.32, 0.68], [2.05, 0.78], [1.0, 0.9], [0.15, 1.43], [-2.05, 1.45], [-2.28, 1.0], [-2.33, 0.9], [-2.34, 0.42], [-2.27, 0.3]],
    belt: 0.9, roof: 1.45, tumble: 0.15,
    screen: [[1.0, 0.9], [0.15, 1.43]],
    back: [[-2.05, 1.45], [-2.28, 1.0]],
    side: { y0: 0.96, y1: 1.37, front: [[1.0, 0.9], [0.15, 1.43]], rear: [[-2.05, 1.45], [-2.28, 1.0]], inF: 0.07, inR: 0.14, pillars: [-0.18, -1.35] },
    head: [0.6, 0.58, 2.29, 0.36, 0.12], tail: [0.66, 0.8, -2.33, 0.2, 0.26],
    bumper: { y: 0.26, h: 0.22, hex: DARK }, mirror: [0.86, 0.94],
    extras: (p, s) => roofRails(p, s, 0.0, -1.9),
  },
  // SUV / crossover (~4.5 m): tall, high belt, chunky wheels, cladding, rails, spare on the tailgate.
  suv: {
    L: 4.5, W: 1.88, R: 0.38, tw: 0.26, axles: [1.38, -1.36], cl: 0.3,
    top: [[2.24, 0.4], [2.3, 0.62], [2.26, 0.96], [1.9, 1.02], [0.95, 1.08], [0.22, 1.7], [-1.95, 1.72], [-2.2, 1.12], [-2.25, 1.02], [-2.26, 0.5], [-2.19, 0.4]],
    belt: 1.08, roof: 1.72, tumble: 0.14,
    screen: [[0.95, 1.08], [0.22, 1.7]],
    back: [[-1.95, 1.72], [-2.2, 1.12]],
    side: { y0: 1.14, y1: 1.63, front: [[0.95, 1.08], [0.22, 1.7]], rear: [[-1.95, 1.72], [-2.2, 1.12]], inF: 0.07, inR: 0.16, pillars: [-0.32, -1.4] },
    head: [0.64, 0.84, 2.25, 0.4, 0.13], tail: [0.7, 1.0, -2.25, 0.2, 0.28],
    bumper: { y: 0.34, h: 0.3, hex: "#3a3d46" }, mirror: [0.8, 1.14],
    extras: (p, s) => {
      roofRails(p, s, 0.05, -1.75);
      // Black arch cladding + sill.
      for (const k of [-1, 1]) p.push({ g: box(0.04, 0.16, 2.2, k * (s.W / 2 + 0.03), 0.32, 0.01), hex: "#3a3d46" });
      // Spare wheel on the tailgate.
      const g = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 12);
      g.rotateX(Math.PI / 2);
      g.translate(0, 0.86, -2.39);
      p.push({ g, hex: TYRE });
      const c = new THREE.CylinderGeometry(0.2, 0.2, 0.24, 8);
      c.rotateX(Math.PI / 2);
      c.translate(0, 0.86, -2.4);
      p.push({ g: c, hex: null });
    },
  },
  // Retro city car (~3.55 m): round nose, round lamps, cream roof.
  cinquecento: {
    L: 3.55, W: 1.62, R: 0.29, tw: 0.19, axles: [1.12, -1.12], cl: 0.2,
    top: [[1.76, 0.3], [1.82, 0.48], [1.79, 0.66], [1.6, 0.77], [1.2, 0.83], [0.74, 0.88], [0.1, 1.4], [-0.2, 1.46], [-0.95, 1.45], [-1.35, 1.36], [-1.6, 1.0], [-1.72, 0.86], [-1.78, 0.6], [-1.74, 0.36], [-1.64, 0.3]],
    belt: 0.88, roof: 1.46, tumble: 0.17,
    screen: [[0.74, 0.88], [0.1, 1.4]],
    back: [[-1.35, 1.36], [-1.6, 1.0]],
    side: { y0: 0.94, y1: 1.37, front: [[0.74, 0.88], [0.1, 1.4]], rear: [[-1.35, 1.36], [-1.6, 1.0]], inF: 0.07, inR: 0.1, pillars: [-0.75] },
    head: [0.52, 0.6, 1.79, 0.2, 0.2], tail: [0.6, 0.66, -1.76, 0.14, 0.18],
    bumper: { y: 0.26, h: 0.12, hex: TRIM }, mirror: [0.6, 0.92],
    extras: (p, s) => {
      // Cream roof panel.
      const roof = extrude(s, [[0.06, 1.44], [-0.2, 1.48], [-0.95, 1.47], [-1.3, 1.4], [-1.3, 1.36], [-0.95, 1.42], [0.06, 1.4]], s.W - 0.36);
      p.push({ g: roof, hex: "#f6f4ee" });
    },
  },
  // Pickup (~5.25 m): crew-less single cab, open bed with walls and tailgate.
  pickup: {
    L: 5.25, W: 1.9, R: 0.4, tw: 0.28, axles: [1.68, -1.6], cl: 0.32,
    top: [[2.6, 0.45], [2.66, 0.7], [2.62, 1.0], [2.25, 1.07], [1.05, 1.13], [0.42, 1.84], [-0.52, 1.86], [-0.6, 1.14], [-0.6, 0.82], [-2.6, 0.82], [-2.62, 0.5], [-2.55, 0.45]],
    belt: 1.13, roof: 1.86, tumble: 0.14,
    screen: [[1.05, 1.13], [0.42, 1.84]],
    side: { y0: 1.19, y1: 1.77, front: [[1.05, 1.13], [0.42, 1.84]], rear: [[-0.52, 1.86], [-0.6, 1.14]], inF: 0.07, inR: 0.1, pillars: [] },
    head: [0.64, 0.84, 2.62, 0.38, 0.14], tail: [0.86, 0.95, -2.66, 0.12, 0.3],
    bumper: { y: 0.36, h: 0.26, hex: TRIM }, mirror: [0.95, 1.2],
    extras: (p, s) => {
      // Bed walls, tailgate, floor liner, cab back window.
      const x = s.W / 2 - 0.05;
      for (const k of [-1, 1]) p.push({ g: box(0.1, 0.34, 2.02, k * x, 0.8, -1.6), hex: null });
      p.push({ g: box(s.W, 0.34, 0.08, 0, 0.8, -2.6), hex: null });
      p.push({ g: box(s.W - 0.2, 0.02, 1.9, 0, 0.86, -1.62), hex: "#33353d" });
      p.push({ g: box(1.1, 0.4, 0.02, 0, 1.34, -0.66), hex: GLASS });
      for (const k of [-1, 1]) p.push({ g: box(0.1, 0.03, 0.5, k * x, 1.14, -1.6), hex: DARK }); // rail caps
    },
  },
  // Panel van (~5.1 m): short bonnet, tall box, cab windows only, two rear-door windows.
  van: {
    L: 5.1, W: 1.98, R: 0.37, tw: 0.24, axles: [1.75, -1.7], cl: 0.3,
    top: [[2.55, 0.42], [2.62, 0.65], [2.58, 0.98], [2.35, 1.12], [1.95, 1.22], [1.2, 2.2], [1.0, 2.3], [-2.5, 2.3], [-2.56, 2.2], [-2.57, 0.45], [-2.5, 0.42]],
    belt: 1.22, roof: 2.3, tumble: 0.05,
    screen: [[1.95, 1.22], [1.2, 2.2]],
    side: { y0: 1.3, y1: 2.08, front: [[1.95, 1.22], [1.2, 2.2]], rear: [[0.38, 2.3], [0.38, 1.2]], inF: 0.08, inR: 0.0, pillars: [] },
    head: [0.7, 0.84, 2.6, 0.34, 0.16], tail: [0.86, 1.0, -2.58, 0.14, 0.34],
    bumper: { y: 0.34, h: 0.26, hex: DARK }, mirror: [1.55, 1.4],
    extras: (p, s) => {
      for (const k of [-1, 1]) p.push({ g: panel([[0.08, 1.5], [0.86, 1.5], [0.86, 2.08], [0.08, 2.08]].map(([x, y]) => new THREE.Vector3(k * x, y, -2.57 - BEVEL_S - 0.012)), new THREE.Vector3(0, 0, -1)), hex: GLASS });
      // Sliding-door seam + handle.
      for (const k of [-1, 1]) {
        p.push({ g: box(0.02, 1.7, 0.03, k * (s.W / 2 + 0.006), 0.5, -0.9), hex: DARK });
        p.push({ g: box(0.03, 0.05, 0.22, k * (s.W / 2 + 0.01), 1.2, -0.7), hex: DARK });
      }
    },
  },
  // Campervan (~4.5 m): two-tone bus with bay windscreen, side windows and a pop-top.
  campervan: {
    L: 4.5, W: 1.82, R: 0.34, tw: 0.22, axles: [1.2, -1.2], cl: 0.28,
    top: [[2.22, 0.45], [2.3, 0.75], [2.28, 1.15], [-2.26, 1.15], [-2.26, 0.5], [-2.19, 0.45]],
    upper: { pts: [[2.28, 1.15], [2.14, 1.93], [1.98, 2.0], [-2.08, 2.0], [-2.24, 1.88], [-2.26, 1.15]], hex: "#f3ecdc" },
    belt: 1.15, roof: 2.0, tumble: 0.08,
    screen: [[2.28, 1.2], [2.14, 1.93]],
    back: [[-2.24, 1.88], [-2.26, 1.2]],
    side: { y0: 1.33, y1: 1.86, front: [[2.28, 1.15], [2.14, 1.93]], rear: [[-2.24, 1.88], [-2.26, 1.15]], inF: 0.12, inR: 0.15, pillars: [1.25, 0.1, -1.05] },
    head: [0.62, 0.9, 2.3, 0.22, 0.22], tail: [0.74, 0.98, -2.28, 0.12, 0.24],
    bumper: { y: 0.36, h: 0.16, hex: TRIM }, mirror: [1.9, 1.5],
    extras: (p, s) => {
      // Pop-top roof and a badge on the nose.
      p.push({ g: box(s.W - 0.42, 0.22, 2.6, 0, 2.0 + BEVEL_S, -0.35), hex: null });
      const badge = new THREE.CylinderGeometry(0.13, 0.13, 0.04, 10);
      badge.rotateX(Math.PI / 2);
      badge.translate(0, 0.98, 2.34);
      p.push({ g: badge, hex: TRIM });
    },
  },
};

// ---------------------------------------------------------------- finishes

function colourise(g: THREE.BufferGeometry, hex: string, paintMask: number | null): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (name !== "position" && name !== "normal") out.deleteAttribute(name);
  if (!out.attributes.normal) out.computeVertexNormals();
  const c = new THREE.Color(hex);
  const n = out.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) col.set([c.r, c.g, c.b], i * 3);
  out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  if (paintMask !== null) out.setAttribute("paint", new THREE.BufferAttribute(new Float32Array(n).fill(paintMask), 1));
  return out;
}

function merged(parts: THREE.BufferGeometry[]) {
  const g = mergeGeometries(parts, false)!;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Painted car with its wheels (position / normal / color). Not cached — see `carGeometry`. */
export function buildCarGeometry(kind: CarKind, colour: string): THREE.BufferGeometry {
  const { body, wheels } = assemble(SPECS[kind]);
  const parts = body.map((p) => colourise(p.g, p.hex ?? colour, null));
  for (const [x, z, r, w] of wheels) for (const p of wheelParts(r, w, x, z)) parts.push(colourise(p.g, p.hex!, null));
  return merged(parts);
}

export type CarModel = {
  /** Body without wheels: `color` (paintwork white) + `paint` (1 = paintwork) for per-instance tinting. */
  geometry: THREE.BufferGeometry;
  /** [x, z, radius, width] per wheel (centre height = radius). */
  wheels: [number, number, number, number][];
  length: number;
  width: number;
  /** Lamp lenses: head (front) and tail (rear) centres, [x (±), y, z]. */
  head: [number, number, number];
  tail: [number, number, number];
  roof: number;
};

const models = new Map<string, CarModel>();

/**
 * Body + wheel layout for instanced / animated use. `colour` given: paint baked in and
 * `paint` = 0 everywhere (a fixed-colour vehicle); omitted: white paintwork, `paint` = 1 there.
 */
export function carModel(kind: CarKind, colour?: string): CarModel {
  const key = `${kind}|${colour ?? ""}`;
  let m = models.get(key);
  if (m) return m;
  const s = SPECS[kind];
  const { body, wheels } = assemble(s);
  const geometry = merged(body.map((p) => colourise(p.g, p.hex ?? colour ?? "#ffffff", p.hex === null && !colour ? 1 : 0)));
  m = {
    geometry,
    wheels,
    length: s.L,
    width: s.W,
    head: [s.head[0], s.head[1] + s.head[4] / 2, endAt(s, s.head[1] + s.head[4] / 2, 1) + 0.025],
    tail: [s.tail[0], s.tail[1] + s.tail[4] / 2, endAt(s, s.tail[1] + s.tail[4] / 2, -1) - 0.025],
    roof: s.roof + BEVEL_S,
  };
  models.set(key, m);
  return m;
}

/** Roof height (m) of each kind — for things carried on top (bikes, boards). */
export function carRoofHeight(kind: CarKind) {
  return SPECS[kind].roof + BEVEL_S;
}

/** Wheel geometry for spinning instanced wheels: unit radius and width, axle along X. */
export function unitWheelGeometry(): THREE.BufferGeometry {
  const parts = wheelParts(1, 1, 0, 0).map((p) => {
    p.g.translate(0, -1, 0);
    return colourise(p.g, p.hex!, 0);
  });
  // Spoke-ish lug so the spin reads.
  parts.push(colourise(box(1.08, 0.16, 0.5, 0, -0.08, 0), DARK, 0));
  return merged(parts);
}
