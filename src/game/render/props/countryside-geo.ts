import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { toonColor, toonVertexColors } from "../toon";
import { resolveFlush } from "../mainland/flush";

/**
 * Shared geometry helpers for vegetation + countryside props.
 *
 * Everything produced here is non-indexed with `position`, `normal` and
 * `color` attributes (no uv) so parts can be merged freely and drawn with a
 * single vertex-coloured toon material.
 */

export type Geo = THREE.BufferGeometry;

const tmpColor = new THREE.Color();
const tmpColor2 = new THREE.Color();

/** Strip uv, de-index; keeps existing normals. */
export function prep(geo: Geo): Geo {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.attributes.uv) g.deleteAttribute("uv");
  if (g.attributes.uv1) g.deleteAttribute("uv1");
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

/** Recompute normals as faceted (one normal per triangle). */
export function faceted(geo: Geo): Geo {
  const g = prep(geo);
  g.deleteAttribute("normal");
  g.computeVertexNormals();
  return g;
}

/** Weld coincident vertices and recompute smooth normals, then de-index. */
export function smooth(geo: Geo): Geo {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const name of Object.keys(g.attributes)) if (name !== "position") g.deleteAttribute(name);
  g = mergeVertices(g, 1e-4);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** Flat colour for every vertex. */
export function paint(geo: Geo, hex: string): Geo {
  const g = prep(geo);
  tmpColor.set(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    arr[i * 3] = tmpColor.r;
    arr[i * 3 + 1] = tmpColor.g;
    arr[i * 3 + 2] = tmpColor.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Vertical colour gradient (in the geometry's current space). */
export function paintGradient(geo: Geo, bottomHex: string, topHex: string, y0?: number, y1?: number): Geo {
  const g = prep(geo);
  if (y0 === undefined || y1 === undefined) {
    g.computeBoundingBox();
    y0 = y0 ?? g.boundingBox!.min.y;
    y1 = y1 ?? g.boundingBox!.max.y;
  }
  const a = new THREE.Color(bottomHex);
  const b = new THREE.Color(topHex);
  const pos = g.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  const span = Math.max(1e-6, y1 - y0);
  for (let i = 0; i < pos.count; i += 1) {
    const t = Math.min(1, Math.max(0, (pos.getY(i) - y0) / span));
    tmpColor.copy(a).lerp(b, t);
    arr[i * 3] = tmpColor.r;
    arr[i * 3 + 1] = tmpColor.g;
    arr[i * 3 + 2] = tmpColor.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Per-vertex colour from a callback (position + normal). */
export function paintBy(
  geo: Geo,
  fn: (p: THREE.Vector3, n: THREE.Vector3, out: THREE.Color) => void
): Geo {
  const g = prep(geo);
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const arr = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    fn(p, n, tmpColor2);
    arr[i * 3] = tmpColor2.r;
    arr[i * 3 + 1] = tmpColor2.g;
    arr[i * 3 + 2] = tmpColor2.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Per-triangle colour (e.g. stripes on an umbrella). */
export function paintFaces(geo: Geo, fn: (face: number, centroid: THREE.Vector3) => string): Geo {
  const g = prep(geo);
  const pos = g.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let f = 0; f < pos.count / 3; f += 1) {
    c.set(0, 0, 0);
    for (let k = 0; k < 3; k += 1) c.add(v.fromBufferAttribute(pos, f * 3 + k));
    c.multiplyScalar(1 / 3);
    tmpColor.set(fn(f, c));
    for (let k = 0; k < 3; k += 1) {
      const i = f * 3 + k;
      arr[i * 3] = tmpColor.r;
      arr[i * 3 + 1] = tmpColor.g;
      arr[i * 3 + 2] = tmpColor.b;
    }
  }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Duplicate a single-sided sheet with reversed winding so it reads from both sides. */
export function doubleSided(geo: Geo, flipNormals = true): Geo {
  const g = prep(geo);
  const pos = g.attributes.position.array as Float32Array;
  const nor = g.attributes.normal.array as Float32Array;
  const col = g.attributes.color?.array as Float32Array | undefined;
  const n = pos.length;
  const P = new Float32Array(n * 2);
  const N = new Float32Array(n * 2);
  const C = new Float32Array(n * 2);
  P.set(pos);
  N.set(nor);
  if (col) C.set(col);
  for (let f = 0; f < n / 9; f += 1) {
    // reverse order: v0, v2, v1
    const order = [0, 2, 1];
    for (let k = 0; k < 3; k += 1) {
      const src = f * 9 + order[k] * 3;
      const dst = n + f * 9 + k * 3;
      for (let c = 0; c < 3; c += 1) {
        P[dst + c] = pos[src + c];
        N[dst + c] = flipNormals ? -nor[src + c] : nor[src + c];
        if (col) C[dst + c] = col[src + c];
      }
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(P, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  out.setAttribute("color", new THREE.BufferAttribute(C, 3));
  return out;
}

export function at(geo: Geo, x: number, y: number, z: number): Geo {
  geo.translate(x, y, z);
  return geo;
}

/** First vertex and vertex count of each (non-indexed) part of a merge, in order. */
export function rangesOf(parts: Geo[]) {
  const r = new Int32Array(parts.length * 2);
  let v = 0;
  parts.forEach((g, i) => {
    const n = g.index ? g.index.count : g.attributes.position.count;
    r[i * 2] = v;
    r[i * 2 + 1] = n;
    v += n;
  });
  return r;
}

/** Merge painted parts; keeps the parts' own normals (smooth blobs stay smooth). */
export function mergeParts(parts: Geo[]): Geo {
  const clean = parts.map((p) => {
    const g = prep(p);
    for (const name of Object.keys(g.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "color") g.deleteAttribute(name);
    }
    g.morphAttributes = {};
    return g;
  });
  const merged = mergeGeometries(clean, false);
  if (!merged) throw new Error("mergeParts: incompatible geometries");
  // Parts flush with each other in different colours: the smaller one stands proud (no z-fighting; mainland/flush).
  resolveFlush(merged, rangesOf(clean));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** Deterministic tiny PRNG (mulberry32) so cached geometry is identical every build. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Noise + blobs
// ---------------------------------------------------------------------------

/** Cheap smooth pseudo-noise in [-1, 1], deterministic in position. */
export function noise3(x: number, y: number, z: number, seed: number) {
  const s = seed * 1.618;
  return (
    0.55 * Math.sin(x * 1.7 + s) * Math.sin(y * 2.1 + s * 1.3) * Math.sin(z * 1.9 + s * 0.7 + 1.1) +
    0.3 * Math.sin(x * 3.3 - y * 2.7 + s * 2.1) * Math.cos(z * 3.1 + x * 0.9 - s) +
    0.15 * Math.sin((x + y + z) * 5.3 + s * 3.7)
  );
}

/**
 * Puffy, slightly lumpy blob — the core building block of the anime canopy.
 * Smooth normals so the toon ramp gives clean, round light bands.
 */
export function blob(
  radius: number,
  detail: number,
  seed: number,
  amp = 0.1,
  scale: [number, number, number] = [1, 1, 1],
  flatBottom?: number
): Geo {
  const base = new THREE.IcosahedronGeometry(1, detail);
  base.deleteAttribute("uv");
  base.deleteAttribute("normal");
  const g = mergeVertices(base, 1e-4);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i).normalize();
    const d = 1 + amp * noise3(v.x * 1.6, v.y * 1.6, v.z * 1.6, seed);
    v.multiplyScalar(radius * d);
    v.set(v.x * scale[0], v.y * scale[1], v.z * scale[2]);
    if (flatBottom !== undefined && v.y < flatBottom) v.y = flatBottom + (v.y - flatBottom) * 0.15;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** Tapered cylinder segment from point a to point b (for trunks, legs, spars). */
export function limb(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, segments = 6, open = false): Geo {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(rb, ra, len, segments, 1, open);
  g.translate(0, len / 2, 0);
  const dir = new THREE.Vector3().subVectors(b, a).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  g.applyQuaternion(q);
  g.translate(a.x, a.y, a.z);
  return g;
}

/** Box from p to q (axis-aligned centre/size helper). */
export function box(w: number, h: number, d: number, x: number, y: number, z: number): Geo {
  return at(new THREE.BoxGeometry(w, h, d), x, y, z);
}

// ---------------------------------------------------------------------------
// Materials + mesh helpers
// ---------------------------------------------------------------------------

let vMat: THREE.MeshToonMaterial | null = null;
let vMatFine: THREE.MeshToonMaterial | null = null;

/** Shared vertex-coloured toon material (with ink outline). */
export function vertexMat(fine = false): THREE.MeshToonMaterial {
  if (fine) return (vMatFine ??= toonVertexColors({ thickness: 0.0025 }));
  return (vMat ??= toonVertexColors());
}

/** Material for painted text / decals: no outline so glyphs stay crisp. */
export const decalMat = (hex: string) => toonColor(hex, { thickness: 0 });

export function mesh(geo: Geo, material: THREE.Material = vertexMat(), shadow?: boolean): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  if (!geo.boundingBox) geo.computeBoundingBox();
  const tall = geo.boundingBox!.max.y - geo.boundingBox!.min.y > 0.5;
  m.castShadow = shadow ?? tall;
  m.receiveShadow = true;
  return m;
}

/** Lazily build-once cache keyed by string. */
export function cached<T>(store: Map<string, T>, key: string, make: () => T): T {
  let v = store.get(key);
  if (v === undefined) {
    v = make();
    store.set(key, v);
  }
  return v;
}

// ---------------------------------------------------------------------------
// Stroke font — text built from flat quads (no canvas)
// ---------------------------------------------------------------------------

export type Stroke = [number, number, number, number, number?];

/** Glyphs on a 2 × 4 grid, y up. Optional 5th value = thickness multiplier. */
const GLYPHS: Record<string, Stroke[]> = {
  "0": [[0, 0, 2, 0], [2, 0, 2, 4], [2, 4, 0, 4], [0, 4, 0, 0]],
  "1": [[1.1, 0, 1.1, 4], [1.1, 4, 0.3, 3.2], [0.3, 0, 1.9, 0]],
  "2": [[0, 4, 2, 4], [2, 4, 2, 2], [2, 2, 0, 2], [0, 2, 0, 0], [0, 0, 2, 0]],
  "3": [[0, 4, 2, 4], [2, 4, 2, 0], [2, 0, 0, 0], [0.6, 2, 2, 2]],
  "4": [[0, 4, 0, 1.6], [0, 1.6, 2, 1.6], [1.5, 3, 1.5, 0]],
  "5": [[2, 4, 0, 4], [0, 4, 0, 2], [0, 2, 2, 2], [2, 2, 2, 0], [2, 0, 0, 0]],
  "6": [[2, 4, 0, 4], [0, 4, 0, 0], [0, 0, 2, 0], [2, 0, 2, 2], [2, 2, 0, 2]],
  "7": [[0, 4, 2, 4], [2, 4, 0.8, 0]],
  "8": [[0, 0, 2, 0], [2, 0, 2, 4], [2, 4, 0, 4], [0, 4, 0, 0], [0, 2, 2, 2]],
  "9": [[2, 0, 2, 4], [2, 4, 0, 4], [0, 4, 0, 2], [0, 2, 2, 2], [0, 0, 2, 0]],
  "%": [[0, 0, 2, 4], [0.35, 3.5, 0.35, 3.5, 2], [1.65, 0.5, 1.65, 0.5, 2]],
  S: [[2, 4, 0, 4], [0, 4, 0, 2], [0, 2, 2, 2], [2, 2, 2, 0], [2, 0, 0, 0]],
  U: [[0, 4, 0, 0], [0, 0, 2, 0], [2, 0, 2, 4]],
  M: [[0, 0, 0, 4], [0, 4, 1, 1.8], [1, 1.8, 2, 4], [2, 4, 2, 0]],
  I: [[1, 0, 1, 4], [0.3, 4, 1.7, 4], [0.3, 0, 1.7, 0]],
  T: [[0, 4, 2, 4], [1, 4, 1, 0]],
  K: [[0, 0, 0, 4], [0, 1.8, 2, 4], [0.7, 2.5, 2, 0]],
  P: [[0, 0, 0, 4], [0, 4, 2, 4], [2, 4, 2, 2], [2, 2, 0, 2]],
  O: [[0, 0, 2, 0], [2, 0, 2, 4], [2, 4, 0, 4], [0, 4, 0, 0]],
  L: [[0, 4, 0, 0], [0, 0, 2, 0]],
  C: [[2, 4, 0, 4], [0, 4, 0, 0], [0, 0, 2, 0]],
  E: [[2, 4, 0, 4], [0, 4, 0, 0], [0, 0, 2, 0], [0, 2, 1.5, 2]],
  ">": [[0, 4, 2, 2], [2, 2, 0, 0]],
  "<": [[2, 4, 0, 2], [0, 2, 2, 0]],
  "-": [[0.3, 2, 1.7, 2]],
  ".": [[1, 0.2, 1, 0.2, 1.3]],
  A: [[0, 0, 1, 4], [1, 4, 2, 0], [0.45, 1.6, 1.55, 1.6]],
  B: [[0, 0, 0, 4], [0, 4, 1.6, 4], [1.6, 4, 1.6, 2], [0, 2, 2, 2], [2, 2, 2, 0], [2, 0, 0, 0]],
  D: [[0, 0, 0, 4], [0, 4, 1.4, 4], [1.4, 4, 2, 3], [2, 3, 2, 1], [2, 1, 1.4, 0], [1.4, 0, 0, 0]],
  F: [[2, 4, 0, 4], [0, 4, 0, 0], [0, 2, 1.5, 2]],
  G: [[2, 4, 0, 4], [0, 4, 0, 0], [0, 0, 2, 0], [2, 0, 2, 1.8], [2, 1.8, 1.1, 1.8]],
  H: [[0, 0, 0, 4], [2, 0, 2, 4], [0, 2, 2, 2]],
  N: [[0, 0, 0, 4], [0, 4, 2, 0], [2, 0, 2, 4]],
  R: [[0, 0, 0, 4], [0, 4, 2, 4], [2, 4, 2, 2], [2, 2, 0, 2], [0.8, 2, 2, 0]],
  W: [[0, 4, 0.4, 0], [0.4, 0, 1, 2.2], [1, 2.2, 1.6, 0], [1.6, 0, 2, 4]],
  Y: [[0, 4, 1, 2], [2, 4, 1, 2], [1, 2, 1, 0]],
  Z: [[0, 4, 2, 4], [2, 4, 0, 0], [0, 0, 2, 0]],
  V: [[0, 4, 1, 0], [1, 0, 2, 4]],
  " ": [],
};

/**
 * Flat text in the XY plane facing +Z, horizontally centred on x = 0 with the
 * baseline at y = 0. `height` is the cap height in metres.
 */
export function textGeometry(text: string, height: number, hex: string, weight = 0.42): Geo {
  const u = height / 4;
  const advance = 3;
  const chars = text.toUpperCase().split("");
  const width = (chars.length * advance - 1) * u;
  const segs: Stroke[] = [];
  chars.forEach((ch, i) => {
    const ox = i * advance * u - width / 2;
    for (const [x1, y1, x2, y2, w] of GLYPHS[ch] ?? []) segs.push([ox + x1 * u, y1 * u, ox + x2 * u, y2 * u, w]);
  });
  return strokeGeometry(segs, u * weight * 2, hex);
}

/**
 * Flat stroked line segments in the XY plane facing +Z (metres).
 * Each segment: [x1, y1, x2, y2, thicknessMultiplier?]. Ends are squared off
 * and extended by half the thickness so joints close neatly.
 */
export function strokeGeometry(segs: Stroke[], thickness: number, hex: string): Geo {
  const verts: number[] = [];
  const d = new THREE.Vector2();
  const n = new THREE.Vector2();
  for (const [ax, ay, bx, by, wMul = 1] of segs) {
    const h = (thickness * wMul) / 2;
    d.set(bx - ax, by - ay);
    if (d.lengthSq() < 1e-12) d.set(1, 0);
    d.normalize();
    n.set(-d.y, d.x);
    const p = [
      [ax - d.x * h - n.x * h, ay - d.y * h - n.y * h],
      [bx + d.x * h - n.x * h, by + d.y * h - n.y * h],
      [bx + d.x * h + n.x * h, by + d.y * h + n.y * h],
      [ax - d.x * h + n.x * h, ay - d.y * h + n.y * h],
    ];
    for (const k of [0, 1, 2, 0, 2, 3]) verts.push(p[k][0], p[k][1], 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  const normals = new Float32Array(verts.length);
  for (let i = 0; i < normals.length; i += 3) normals[i + 2] = 1;
  g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return paint(g, hex);
}

/** Text width in metres for a given cap height (matches textGeometry). */
export const textWidth = (text: string, height: number) => ((text.length * 3 - 1) * height) / 4;
