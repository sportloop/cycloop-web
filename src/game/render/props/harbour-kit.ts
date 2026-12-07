import * as THREE from "three";
import { glowMaterial, toonColor } from "../toon";

/**
 * Tiny modelling kit for harbour / village props.
 *
 * Every primitive is a shared unit geometry scaled per mesh, so building many
 * instances allocates no new geometry. Materials come from the cached
 * `toonColor` / `glowMaterial` helpers.
 */

const Y = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------- geometries

const geoCache = new Map<string, THREE.BufferGeometry>();
function cached<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = geoCache.get(key) as T | undefined;
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

/** Unit cube centred on origin. */
const unitBox = () => cached("box", () => new THREE.BoxGeometry(1, 1, 1));
/** Unit cylinder (diameter 1, height 1) centred on origin. */
const unitCyl = (seg: number) => cached(`cyl${seg}`, () => new THREE.CylinderGeometry(0.5, 0.5, 1, seg));
/** Tapered unit cylinder: top radius = `ratio` * bottom. */
const unitTaper = (ratio: number, seg: number) =>
  cached(`taper${ratio}|${seg}`, () => new THREE.CylinderGeometry(0.5 * ratio, 0.5, 1, seg));
const unitSphere = (w: number, h: number) => cached(`sph${w}x${h}`, () => new THREE.SphereGeometry(0.5, w, h));
const unitCone = (seg: number) => cached(`cone${seg}`, () => new THREE.ConeGeometry(0.5, 1, seg));
/** One pie wedge of a cone (for striped parasols / awnings). */
const coneWedge = (seg: number, i: number) =>
  cached(`wedge${seg}|${i}`, () => new THREE.ConeGeometry(0.5, 1, 2, 1, true, (i / seg) * Math.PI * 2, (Math.PI * 2) / seg));
const unitTorus = (tube: number, arc: number) =>
  cached(`torus${tube.toFixed(3)}|${arc.toFixed(3)}`, () => new THREE.TorusGeometry(1, tube, 5, 10, arc));

// ----------------------------------------------------------------- materials

export const c = (hex: string) => toonColor(hex);
export const fine = (hex: string) => toonColor(hex, { thickness: 0.0025 });
export const glow = (() => {
  const cache = new Map<string, THREE.MeshBasicMaterial>();
  return (hex: string) => {
    let m = cache.get(hex);
    if (!m) {
      m = glowMaterial(hex);
      cache.set(hex, m);
    }
    return m;
  };
})();

/** Warm Ghibli-seaside palette. */
export const P = {
  wood: "#a8703f",
  woodDark: "#7a4b2a",
  woodLight: "#d8a96a",
  plank: "#c08a55",
  stone: "#e3d6bf",
  stoneDark: "#b8a68a",
  terracotta: "#d9683b",
  white: "#fbf6ec",
  cream: "#f6e7c4",
  iron: "#2c3138",
  ironGreen: "#2f5a4f",
  rope: "#d9bf86",
  red: "#e2483d",
  blue: "#2f7fd1",
  sky: "#64c3e8",
  teal: "#2aa69a",
  yellow: "#f6c945",
  orange: "#f08a2b",
  green: "#5fae4a",
  leaf: "#3f8f3d",
  pink: "#f27ba6",
  purple: "#9a6fd8",
  water: "#4fc4e0",
  black: "#26242b",
};

// ------------------------------------------------------------------ meshes

type Mat = THREE.Material;

function finish(m: THREE.Mesh, height: number, topY: number) {
  // Anything tall, or anything sizeable that is lifted off the ground, casts.
  const size = Math.max(m.scale.x, m.scale.y, m.scale.z, height);
  m.castShadow = height > 0.4 || (topY > 0.5 && size > 0.15) || size > 0.6;
  m.receiveShadow = true;
  return m;
}

/** Box whose bottom sits at `y`. */
export function box(w: number, h: number, d: number, mat: Mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(unitBox(), mat);
  m.scale.set(w, h, d);
  m.position.set(x, y + h / 2, z);
  return finish(m, h, y + h);
}

/** Vertical cylinder whose bottom sits at `y`. */
export function cyl(r: number, h: number, mat: Mat, x = 0, y = 0, z = 0, seg = 8) {
  const m = new THREE.Mesh(unitCyl(seg), mat);
  m.scale.set(r * 2, h, r * 2);
  m.position.set(x, y + h / 2, z);
  return finish(m, h, y + h);
}

/** Vertical tapered cylinder (top radius = r * ratio), bottom at `y`. */
export function taper(r: number, ratio: number, h: number, mat: Mat, x = 0, y = 0, z = 0, seg = 8) {
  const m = new THREE.Mesh(unitTaper(ratio, seg), mat);
  m.scale.set(r * 2, h, r * 2);
  m.position.set(x, y + h / 2, z);
  return finish(m, h, y + h);
}

/** Sphere / ellipsoid centred at (x,y,z). */
export function ball(r: number, mat: Mat, x = 0, y = 0, z = 0, sy = 1, detail: "lo" | "hi" = "lo") {
  const m = new THREE.Mesh(detail === "hi" ? unitSphere(10, 7) : unitSphere(6, 4), mat);
  m.scale.set(r * 2, r * 2 * sy, r * 2);
  m.position.set(x, y, z);
  return finish(m, r * 2 * sy, y + r * sy);
}

/** Cone with base at `y`. */
export function cone(r: number, h: number, mat: Mat, x = 0, y = 0, z = 0, seg = 8) {
  const m = new THREE.Mesh(unitCone(seg), mat);
  m.scale.set(r * 2, h, r * 2);
  m.position.set(x, y + h / 2, z);
  return finish(m, h, y + h);
}

/** Striped cone (parasol canopy): alternating wedge colours. Base at `y`. */
export function stripedCone(r: number, h: number, mats: Mat[], seg = 8, y = 0) {
  const g = new THREE.Group();
  for (let i = 0; i < seg; i++) {
    const m = new THREE.Mesh(coneWedge(seg, i), mats[i % mats.length]);
    m.scale.set(r * 2, h, r * 2);
    m.position.y = y + h / 2;
    m.castShadow = true;
    g.add(m);
  }
  return g;
}

/** Round rod between two points (cached unit cylinder, oriented). */
export function rod(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, mat: Mat, seg = 6) {
  const a = new THREE.Vector3(ax, ay, az);
  const b = new THREE.Vector3(bx, by, bz);
  const dir = b.clone().sub(a);
  const len = dir.length();
  const m = new THREE.Mesh(unitCyl(seg), mat);
  m.scale.set(r * 2, len, r * 2);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(Y, dir.normalize());
  return finish(m, Math.abs(by - ay), Math.max(ay, by));
}

/** Square-section bar between two points. */
export function bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, mat: Mat) {
  const a = new THREE.Vector3(ax, ay, az);
  const b = new THREE.Vector3(bx, by, bz);
  const dir = b.clone().sub(a);
  const len = dir.length();
  const m = new THREE.Mesh(unitBox(), mat);
  m.scale.set(w, len, w);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(Y, dir.normalize());
  return finish(m, Math.abs(by - ay), Math.max(ay, by));
}

/** Torus arc in the XY plane, starting on +X going counter-clockwise (radius R, tube radius t). */
export function arc(R: number, t: number, arcLen: number, mat: Mat) {
  const m = new THREE.Mesh(unitTorus(t / R, arcLen), mat);
  m.scale.setScalar(R);
  m.castShadow = true;
  return m;
}

export function group(...children: THREE.Object3D[]) {
  const g = new THREE.Group();
  for (const ch of children) g.add(ch);
  return g;
}

export const pick = <T>(rng: () => number, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];
export const range = (rng: () => number, a: number, b: number) => a + (b - a) * rng();

/**
 * Lookup of a named animated child, memoised per root (survives clone()
 * because we look the child up by name, not by stored reference).
 */
const animCache = new WeakMap<THREE.Object3D, Map<string, THREE.Object3D | null>>();
export function part(root: THREE.Object3D, name: string): THREE.Object3D | null {
  let m = animCache.get(root);
  if (!m) {
    m = new Map();
    animCache.set(root, m);
  }
  if (!m.has(name)) m.set(name, root.getObjectByName(name) ?? null);
  return m.get(name)!;
}

/** Per-instance phase: build-time random + world position so clones differ. */
export function phase(root: THREE.Object3D) {
  return ((root.userData.phase as number) ?? 0) + root.position.x * 0.37 + root.position.z * 0.23;
}
