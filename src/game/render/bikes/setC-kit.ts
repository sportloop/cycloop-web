import * as THREE from "three";
import { glowMaterial, toonColor } from "../toon";
import { curve, ink, mat, tube, v } from "./parts";

const rawTube = tube;

/**
 * Bespoke accessories for the set-C bikes (classic, touring, city, fat):
 * lugs, fenders, racks, panniers, baskets, lamps, kickstands …
 * Everything is built in world (bike) space, YZ is the bike plane.
 */

const glowCache = new Map<string, THREE.Material>();
export const glow = (hex: string) => {
  let m = glowCache.get(hex);
  if (!m) {
    m = glowMaterial(hex);
    glowCache.set(hex, m);
  }
  return m;
};

export const flat = (hex: string) => toonColor(hex, ink);

const lerp = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);

/** Mesh helper: geometry + material placed at `p`. */
export function mesh(geo: THREE.BufferGeometry, material: THREE.Material, p: THREE.Vector3) {
  const m = new THREE.Mesh(geo, material);
  m.position.copy(p);
  m.castShadow = true;
  return m;
}

/** Box centred at `c`. */
export const box = (c: THREE.Vector3, w: number, h: number, d: number, material: THREE.Material) =>
  mesh(new THREE.BoxGeometry(w, h, d), material, c);

/** Horizontal (along X) cylinder centred at `c` — BB shells, hubs, cogs. */
export function xCyl(c: THREE.Vector3, radius: number, width: number, material: THREE.Material, segments = 16) {
  const m = mesh(new THREE.CylinderGeometry(radius, radius, width, segments), material, c);
  m.rotation.z = Math.PI / 2;
  return m;
}

/** Mirror a builder for both sides (x = -1, +1). */
export function pair(fn: (s: -1 | 1) => THREE.Object3D | THREE.Object3D[]) {
  return [...[fn(-1)].flat(), ...[fn(1)].flat()];
}

export const sx = (p: THREE.Vector3, x: number) => p.clone().setX(x);

/**
 * Lugged joint: a short tapered sleeve starting at `joint` and pointing toward
 * `toward`, fatter than the tube so it reads as a lug with a point.
 */
export function lug(joint: THREE.Vector3, toward: THREE.Vector3, tubeR: number, material: THREE.Material, len = 0.05) {
  const dir = new THREE.Vector3().subVectors(toward, joint).normalize();
  return tube(joint, joint.clone().addScaledVector(dir, len), tubeR * 1.35, material, tubeR * 1.08);
}

/** Pair of fork blades from crown height to the axle with a forward rake bend near the bottom. */
export function forkBlades(crown: THREE.Vector3, axle: THREE.Vector3, hx: number, r: number, material: THREE.Material, rake = 0.025) {
  return pair((s) => {
    const a = sx(crown, s * hx * 0.8);
    const b = sx(lerp(crown, axle, 0.5), s * hx);
    const c = sx(lerp(crown, axle, 0.85), s * hx);
    c.z += rake * 0.6;
    return curve([a, b, c, sx(axle, s * hx)], r, material, 8);
  });
}

/** Two stays (chain- or seat-stays) from `a` (half-spacing ax) to `b` (half-spacing bx). */
export const stays = (a: THREE.Vector3, b: THREE.Vector3, ax: number, bx: number, r: number, material: THREE.Material, rB = r) =>
  pair((s) => tube(sx(a, s * ax), sx(b, s * bx), r, material, rB, 6));

/** Chain run at lateral offset `x` (for wide-chainline bikes). */
export function chainAt(bb: THREE.Vector3, rear: THREE.Vector3, ringR: number, cogR: number, x: number) {
  const m = mat.darkAlloy();
  return [
    tube(v(x, bb.y + ringR, bb.z), v(x, rear.y + cogR, rear.z), 0.004, m, 0.004, 4),
    tube(v(x, bb.y - ringR, bb.z), v(x, rear.y - cogR, rear.z), 0.004, m, 0.004, 4),
    xCyl(v(x, rear.y, rear.z), cogR, 0.02, m, 14),
  ];
}

/**
 * Fender arc around `axle` with radius `r`, from angle a0 to a1 (degrees,
 * 0 = straight up, +90 = forward). Flattened oval section `width` wide.
 */
export function fender(axle: THREE.Vector3, r: number, a0: number, a1: number, width: number, material: THREE.Material) {
  const pts: THREE.Vector3[] = [];
  const n = 10;
  for (let i = 0; i <= n; i += 1) {
    const a = THREE.MathUtils.degToRad(a0 + ((a1 - a0) * i) / n);
    pts.push(v(0, axle.y + Math.cos(a) * r, axle.z + Math.sin(a) * r));
  }
  const thick = 0.008;
  const m = curve(pts, thick, material, 10);
  m.scale.x = width / (thick * 2);
  const g = new THREE.Group();
  g.add(m);
  // stays from the axle to the fender's trailing end
  const endA = THREE.MathUtils.degToRad(a1 * 0.85);
  const end = v(0, axle.y + Math.cos(endA) * r, axle.z + Math.sin(endA) * r);
  g.add(...pair((s) => tube(sx(axle, s * 0.055), sx(end, s * (width / 2 + 0.003)), 0.003, mat.alloy(), 0.003, 4)));
  return g;
}

/** Point on a fender arc (for mounting lamps/flaps). */
export const arcPoint = (axle: THREE.Vector3, r: number, deg: number) => {
  const a = THREE.MathUtils.degToRad(deg);
  return v(0, axle.y + Math.cos(a) * r, axle.z + Math.sin(a) * r);
};

/**
 * Rack platform at height `y` from z0 (rear) to z1 (front), half-width `hw`.
 * Legs drop to the axle eyelets, front struts run to `strutTo` (seat-stays).
 */
export function rack(axle: THREE.Vector3, y: number, z0: number, z1: number, hw: number, strutTo: THREE.Vector3, material: THREE.Material, slats = 3) {
  const g = new THREE.Group();
  const r = 0.005;
  const tube = (a: THREE.Vector3, b: THREE.Vector3, rr: number, m: THREE.Material) => rawTube(a, b, rr, m, rr, 4);
  for (const s of [-1, 1]) {
    g.add(tube(v(s * hw, y, z0), v(s * hw, y, z1), r, material));
    // legs to axle
    g.add(tube(v(s * hw, y, z0 + 0.03), v(s * 0.06, axle.y + 0.02, axle.z), r, material));
    g.add(tube(v(s * hw, y, z1 - 0.06), v(s * 0.06, axle.y + 0.02, axle.z + 0.01), r, material));
    // forward strut
    g.add(tube(v(s * hw * 0.6, y, z1), sx(strutTo, s * Math.abs(strutTo.x)), r, material));
  }
  for (let i = 0; i <= slats; i += 1) {
    const z = z0 + ((z1 - z0) * i) / slats;
    g.add(tube(v(-hw, y, z), v(hw, y, z), r, material));
  }
  g.add(tube(v(0, y, z0), v(0, y, z1), r, material));
  return g;
}

/** Pannier bag hanging on side `s`; `c` is the bag centre. */
export function pannier(c: THREE.Vector3, w: number, h: number, d: number, body: THREE.Material, trim: THREE.Material) {
  const g = new THREE.Group();
  g.add(box(c, w, h, d, body));
  const s = Math.sign(c.x) || 1;
  // roll-top / flap
  g.add(box(v(c.x, c.y + h / 2 - h * 0.12, c.z), w + 0.012, h * 0.26, d + 0.012, trim));
  // straps & reflector
  for (const dz of [-d * 0.25, d * 0.25]) g.add(box(v(c.x + s * (w / 2 + 0.004), c.y + h * 0.1, c.z + dz), 0.004, h * 0.5, 0.018, trim));
  g.add(box(v(c.x + s * (w / 2 + 0.006), c.y - h * 0.18, c.z - d * 0.35), 0.004, 0.03, 0.05, flat("#f4f4f0")));
  return g;
}

/** Open-topped wicker basket; `c` is the centre of the base. */
export function basket(c: THREE.Vector3, w: number, h: number, d: number, wicker: THREE.Material, band: THREE.Material) {
  const g = new THREE.Group();
  const t = 0.008;
  g.add(box(v(c.x, c.y, c.z), w, t, d, wicker));
  const midY = c.y + h / 2;
  g.add(
    box(v(c.x - w / 2, midY, c.z), t, h, d, wicker),
    box(v(c.x + w / 2, midY, c.z), t, h, d, wicker),
    box(v(c.x, midY, c.z - d / 2), w, h, t, wicker),
    box(v(c.x, midY, c.z + d / 2), w, h, t, wicker)
  );
  // weave bands + rim
  for (const fy of [0.3, 0.65, 1]) {
    const y = c.y + h * fy;
    const r = fy === 1 ? 0.008 : 0.005;
    const t2 = r * 2 + t;
    g.add(
      box(v(c.x, y, c.z - d / 2), w + t2, r * 2, t2, band),
      box(v(c.x, y, c.z + d / 2), w + t2, r * 2, t2, band),
      box(v(c.x - w / 2, y, c.z), t2, r * 2, d, band),
      box(v(c.x + w / 2, y, c.z), t2, r * 2, d, band)
    );
  }
  return g;
}

/** Headlamp facing +Z with a glowing lens; `c` is the lamp centre. */
export function lamp(c: THREE.Vector3, r: number, body: THREE.Material, lens = "#fff3b0", dir: 1 | -1 = 1) {
  const g = new THREE.Group();
  const housing = mesh(new THREE.CylinderGeometry(r, r * 0.75, r * 1.6, 10), body, c);
  housing.rotation.x = (dir * Math.PI) / 2;
  const glass = mesh(new THREE.CircleGeometry(r * 0.85, 10), glow(lens), v(c.x, c.y, c.z + dir * (r * 0.8 + 0.001)));
  if (dir < 0) glass.rotation.y = Math.PI;
  g.add(housing, glass);
  return g;
}

/** Single-leg kickstand from `pivot` to `foot` (foot rests on the ground). */
export function kickstand(pivot: THREE.Vector3, foot: THREE.Vector3, material: THREE.Material) {
  return [
    tube(pivot, foot, 0.009, material, 0.007, 6),
    box(v(foot.x, foot.y + 0.006, foot.z), 0.03, 0.012, 0.05, material),
    xCyl(pivot, 0.016, 0.03, material, 10),
  ];
}

/** Water bottle lying along a tube from a→b, offset `off` perpendicular (in YZ, toward +Y side). */
export function bottle(a: THREE.Vector3, b: THREE.Vector3, off: number, body: THREE.Material, cap: THREE.Material) {
  const dir = new THREE.Vector3().subVectors(b, a).normalize();
  const n = v(0, dir.z, -dir.y);
  if (n.y < 0) n.negate();
  const a2 = a.clone().addScaledVector(n, off);
  const b2 = b.clone().addScaledVector(n, off);
  const capEnd = b2.clone().addScaledVector(dir, 0.03);
  return [tube(a2, b2, 0.034, body, 0.034, 10), tube(b2, capEnd, 0.018, cap, 0.014, 8)];
}

/** Coil spring (saddle springs) from bottom `a` straight up `h`. */
export function spring(a: THREE.Vector3, h: number, r: number, material: THREE.Material) {
  const pts: THREE.Vector3[] = [];
  const turns = 2;
  const n = turns * 4;
  for (let i = 0; i <= n; i += 1) {
    const t = (i / n) * turns * Math.PI * 2;
    pts.push(v(a.x + Math.cos(t) * r, a.y + (h * i) / n, a.z + Math.sin(t) * r));
  }
  return curve(pts, 0.0025, material, n);
}

/** Lighter tyre tessellation (6 radial × 36 around) for skinny tyres — keeps loaded bikes under budget. */
export function lightenTyre(w: THREE.Object3D) {
  const t = w.children[0] as THREE.Mesh;
  const g = t.geometry as THREE.TorusGeometry;
  if (g.type === "TorusGeometry") {
    const { radius, tube: tr } = g.parameters;
    g.dispose();
    t.geometry = new THREE.TorusGeometry(radius, tr, 6, 36);
  }
  return w;
}

/** Chainring at x on the drive side, lower poly than the shared one. */
export function ring(bb: THREE.Vector3, radius: number, material: THREE.Material, x = 0.055) {
  return xCyl(v(x, bb.y, bb.z), radius, 0.006, material, 24);
}

/** Drop bar like parts.dropBar but lighter (12-segment bends). `hands` = right hood. */
export function dropBarLite(hands: THREE.Vector3, material: THREE.Material) {
  const x = hands.x;
  const c = hands;
  const g = new THREE.Group();
  g.add(tube(v(-x, c.y, c.z - 0.06), v(x, c.y, c.z - 0.06), 0.013, material));
  for (const s of [-1, 1]) {
    g.add(
      curve(
        [v(s * x, c.y, c.z - 0.06), v(s * x, c.y + 0.01, c.z + 0.03), v(s * x, c.y - 0.06, c.z + 0.08), v(s * x, c.y - 0.14, c.z + 0.04), v(s * x, c.y - 0.15, c.z - 0.04)],
        0.012,
        material,
        12
      ),
      tube(v(s * x, c.y - 0.005, c.z - 0.005), v(s * x, c.y + 0.03, c.z + 0.05), 0.016, mat.black(), 0.016, 6)
    );
  }
  return g;
}
