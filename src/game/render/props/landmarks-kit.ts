import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { glowMaterial, toonColor, toonMaterial } from "../toon";

/**
 * Small modelling kit for the landmark props: cached primitive geometries,
 * cached toon materials and a `Batch` that merges static parts per material
 * so each landmark ends up as a handful of draw calls.
 */

export const UP = new THREE.Vector3(0, 1, 0);
export const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------------------
// Materials

/** Shared palette. Thicker ink on big silhouettes, finer on small details. */
export const C = {
  whitewash: () => toonColor("#f6f0e1"),
  cream: () => toonColor("#fff4d6"),
  terracotta: () => toonColor("#d0583c"),
  stone: () => toonColor("#c9b89a"),
  stoneDark: () => toonColor("#8f8270"),
  wood: () => toonColor("#8a5a34"),
  woodDark: () => toonColor("#5c3b22"),
  red: () => toonColor("#d8392f"),
  white: () => toonColor("#fbfbf7"),
  navy: () => toonColor("#26406e"),
  teal: () => toonColor("#2d8f8a"),
  green: () => toonColor("#5aa84a"),
  greenDark: () => toonColor("#3b7d3a"),
  gold: () => toonColor("#e9b43c"),
  silver: () => toonColor("#c7ccd6"),
  bronze: () => toonColor("#c27a3e"),
  iron: () => toonColor("#3c3f4a", { thickness: 0.0025 }),
  ironFine: () => toonColor("#3c3f4a", { thickness: 0 }),
  ochre: () => toonColor("#e9b765"),
  sky: () => toonColor("#5b8fd6"),
  yellow: () => toonColor("#f4cf3a"),
  orange: () => toonColor("#f08a2c"),
  vermilion: () => toonColor("#e2482f"),
  black: () => toonColor("#26232a"),
  rope: () => toonColor("#d9c49a", { thickness: 0 }),
  wicker: () => toonColor("#b98845"),
  tan: () => toonColor("#cdb07a"),
};

const matCache = new Map<string, THREE.Material>();
function cachedMat<T extends THREE.Material>(key: string, make: () => T): T {
  let m = matCache.get(key) as T | undefined;
  if (!m) {
    m = make();
    matCache.set(key, m);
  }
  return m;
}

/** Rock material. Rock geometry is non-indexed, so normals are already faceted. */
export const rockMat = (hex = "#9b8f80") => toonColor(hex);

/** Double-sided toon material (sails, flags, balloon skirts). */
export const sheetMat = (hex: string) => cachedMat(`sheet|${hex}`, () => toonMaterial({ color: hex, side: THREE.DoubleSide }));

/** Cached unlit glow material. */
export const glow = (hex: string) => cachedMat(`glow|${hex}`, () => glowMaterial(hex));

/** Soft translucent light beam (lighthouse). */
export const beamMat = () =>
  cachedMat("beam", () => {
    const m = glowMaterial("#fff6c8");
    m.transparent = true;
    m.opacity = 0.28;
    m.depthWrite = false;
    m.side = THREE.DoubleSide;
    return m;
  });

// ---------------------------------------------------------------------------
// Geometries

const geoCache = new Map<string, THREE.BufferGeometry>();
function cachedGeo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = geoCache.get(key) as T | undefined;
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

export const G = {
  box: (w: number, h: number, d: number) => cachedGeo(`box|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d)),
  cyl: (rt: number, rb: number, h: number, seg = 12, open = false) =>
    cachedGeo(`cyl|${rt}|${rb}|${h}|${seg}|${open}`, () => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open)),
  cone: (r: number, h: number, seg = 12) => cachedGeo(`cone|${r}|${h}|${seg}`, () => new THREE.ConeGeometry(r, h, seg)),
  /** Cylinder lying along Z (discs, clock faces, wheels). */
  disc: (r: number, h: number, seg = 16) =>
    cachedGeo(`disc|${r}|${h}|${seg}`, () => new THREE.CylinderGeometry(r, r, h, seg).rotateX(Math.PI / 2)),
  sphere: (r: number, ws = 12, hs = 8) => cachedGeo(`sph|${r}|${ws}|${hs}`, () => new THREE.SphereGeometry(r, ws, hs)),
  dome: (r: number, ws = 16, hs = 6) =>
    cachedGeo(`dome|${r}|${ws}|${hs}`, () => new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, 0, Math.PI / 2)),
  torus: (R: number, r: number, rs = 6, ts = 32) => cachedGeo(`tor|${R}|${r}|${rs}|${ts}`, () => new THREE.TorusGeometry(R, r, rs, ts)),
  /** Square pyramid roof, edges aligned to X/Z. `w` = base width. */
  pyramid: (w: number, h: number) =>
    cachedGeo(`pyr|${w}|${h}`, () => {
      const g = new THREE.ConeGeometry(w / Math.SQRT2, h, 4);
      g.rotateY(Math.PI / 4);
      return g;
    }),
  /** Gable roof prism running along Z: base width `w`, ridge height `h`, length `l`. Base at y=0. */
  gable: (w: number, h: number, l: number) =>
    cachedGeo(`gab|${w}|${h}|${l}`, () => {
      const s = new THREE.Shape();
      s.moveTo(-w / 2, 0);
      s.lineTo(w / 2, 0);
      s.lineTo(0, h);
      s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: l, bevelEnabled: false });
      g.translate(0, 0, -l / 2);
      return g;
    }),
};

/** A jittered faceted boulder. Unique geometry (seeded by rng). Base sits at y≈0. */
export function rockGeo(rng: () => number, r: number, squash = 0.7): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  // Icosahedron is non-indexed: displace shared positions consistently by hashing.
  const offsets = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let k = offsets.get(key);
    if (k === undefined) {
      k = 0.78 + rng() * 0.38;
      offsets.set(key, k);
    }
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * squash, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  g.computeBoundingBox();
  // Sink slightly so it beds into sloped terrain (never more than 0.4 m).
  g.translate(0, -g.boundingBox!.min.y - Math.min(0.4, r * 0.25), 0);
  return g;
}

// ---------------------------------------------------------------------------
// Batching

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpS = new THREE.Vector3();
const tmpP = new THREE.Vector3();

/**
 * Collects static parts and merges them into one mesh per material.
 * Geometries are cloned + transformed, so cached sources stay untouched.
 */
export class Batch {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = sx,
    sz = sx
  ) {
    tmpQ.setFromEuler(tmpE.set(rx, ry, rz));
    tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(sx, sy, sz));
    return this.addMatrix(geo, mat, tmpM);
  }

  addMatrix(geo: THREE.BufferGeometry, mat: THREE.Material, m: THREE.Matrix4) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "uv") g.deleteAttribute(name);
    }
    if (!g.attributes.uv) {
      g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    g.clearGroups();
    g.applyMatrix4(m);
    const list = this.parts.get(mat) ?? [];
    list.push(g);
    this.parts.set(mat, list);
    return this;
  }

  /** Cylinder strut between two points. */
  strut(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, seg = 6, rb = r) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    tmpQ.setFromUnitVectors(UP, dir.normalize());
    tmpM.compose(tmpP.addVectors(a, b).multiplyScalar(0.5), tmpQ, tmpS.set(1, len, 1));
    return this.addMatrix(G.cyl(rb, r, 1, seg, true), mat, tmpM);
  }

  /** Emit merged meshes into `parent` (or a new group). */
  build(parent: THREE.Object3D = new THREE.Group(), shadow = true): THREE.Object3D {
    for (const [mat, geos] of this.parts) {
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const m = new THREE.Mesh(merged, mat);
      const isGlow = mat instanceof THREE.MeshBasicMaterial;
      m.castShadow = shadow && !isGlow;
      m.receiveShadow = !isGlow;
      parent.add(m);
    }
    this.parts.clear();
    return parent;
  }
}

/** Plain mesh helper for animated / standalone parts. */
export function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, name?: string) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = !(mat instanceof THREE.MeshBasicMaterial);
  m.receiveShadow = true;
  if (name) m.name = name;
  return m;
}

/** Looks up a named child once per root and caches the reference. */
const lookup = new WeakMap<THREE.Object3D, Map<string, THREE.Object3D | null>>();
export function part(root: THREE.Object3D, name: string): THREE.Object3D | null {
  let m = lookup.get(root);
  if (!m) {
    m = new Map();
    lookup.set(root, m);
  }
  if (!m.has(name)) m.set(name, root.getObjectByName(name) ?? null);
  return m.get(name)!;
}

/** All named children with a prefix (cached). */
const lookupAll = new WeakMap<THREE.Object3D, Map<string, THREE.Object3D[]>>();
export function parts(root: THREE.Object3D, prefix: string): THREE.Object3D[] {
  let m = lookupAll.get(root);
  if (!m) {
    m = new Map();
    lookupAll.set(root, m);
  }
  let list = m.get(prefix);
  if (!list) {
    list = [];
    root.traverse((o) => {
      if (o.name.startsWith(prefix)) list!.push(o);
    });
    m.set(prefix, list);
  }
  return list;
}

/** Stable per-instance phase so duplicate landmarks don't move in lockstep. */
export function phase(root: THREE.Object3D): number {
  if (root.userData.phase === undefined) root.userData.phase = ((root.id * 2.399) % (Math.PI * 2)) as number;
  return root.userData.phase as number;
}
