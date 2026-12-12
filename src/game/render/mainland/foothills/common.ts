import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { addShaderPatch, toonVertexColors } from "../../toon";
import { ATMO_UNIFORMS } from "../../atmosphere/uniforms";
import { prep, rangesOf, seeded, type Geo } from "../../props/countryside-geo";
import type { KitBuild, PathXZ } from "../types";
import { mergeSteps } from "../castle/common";
import type { KitSteps } from "../steps";
import { resolveFlush } from "../flush";

/**
 * Shared helpers for the foothills kits: seeded rng, polygon / path maths,
 * a vertex-coloured "masonry" material (world-space stone courses / paving
 * drawn in the shader where a part asks for it) and build bookkeeping.
 */

export type XZ = { x: number; z: number };
export type Pt = { x: number; z: number; y?: number };

export const rngFor = (seed: number, salt: number) => seeded(((seed * 2654435761) ^ (salt * 40503)) >>> 0);

// ---------------------------------------------------------------------------
// Polygon / path maths

export function pointInPolygon(x: number, z: number, poly: PathXZ): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function polygonBounds(poly: PathXZ) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  return { minX, maxX, minZ, maxZ };
}

export function polygonArea(poly: PathXZ) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j].x + poly[i].x) * (poly[j].z - poly[i].z);
  return Math.abs(a / 2);
}

/** Distance from a point to a segment. */
export function distToSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

/** Distance to an open polyline (or closed when `closed`). */
export function distToPath(x: number, z: number, path: PathXZ, closed = false): number {
  let d = Infinity;
  const n = path.length;
  if (n === 1) return Math.hypot(x - path[0].x, z - path[0].z);
  for (let i = 0; i < n - (closed ? 0 : 1); i++) {
    const a = path[i];
    const b = path[(i + 1) % n];
    d = Math.min(d, distToSegment(x, z, a.x, a.z, b.x, b.z));
  }
  return d;
}

export function pathLength(path: PathXZ) {
  let l = 0;
  for (let i = 1; i < path.length; i++) l += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
  return l;
}

export type PathSample = { x: number; z: number; y: number | undefined; s: number; tx: number; tz: number };

/** Point at arc length `s` (clamped) with unit tangent; `y` interpolated when the path carries it. */
export function samplePath(path: PathXZ, s: number, cum?: number[]): PathSample {
  const c = cum ?? cumulative(path);
  const total = c[c.length - 1];
  const t = Math.max(0, Math.min(total, s));
  let i = 1;
  while (i < c.length - 1 && c[i] < t) i++;
  const a = path[i - 1];
  const b = path[i];
  const seg = Math.max(1e-6, c[i] - c[i - 1]);
  const f = (t - c[i - 1]) / seg;
  const tx = (b.x - a.x) / seg;
  const tz = (b.z - a.z) / seg;
  const y = a.y !== undefined && b.y !== undefined ? a.y + (b.y - a.y) * f : (a.y ?? b.y);
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, y, s: t, tx, tz };
}

export function cumulative(path: PathXZ): number[] {
  const c = [0];
  for (let i = 1; i < path.length; i++) c.push(c[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z));
  return c;
}

/** Evenly resampled points along a path (inclusive of both ends). */
export function resample(path: PathXZ, step: number): PathSample[] {
  const c = cumulative(path);
  const total = c[c.length - 1];
  const n = Math.max(1, Math.round(total / step));
  const out: PathSample[] = [];
  for (let i = 0; i <= n; i++) out.push(samplePath(path, (i / n) * total, c));
  return out;
}

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Cheap 2D value noise in [0, 1] (deterministic). */
export function vnoise(x: number, z: number, seed = 0) {
  const h = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = h(ix, iz) + (h(ix + 1, iz) - h(ix, iz)) * ux;
  const b = h(ix, iz + 1) + (h(ix + 1, iz + 1) - h(ix, iz + 1)) * ux;
  return a + (b - a) * uz;
}

export const fbm = (x: number, z: number, seed = 0) => vnoise(x, z, seed) * 0.6 + vnoise(x * 2.3 + 5.1, z * 2.3 - 3.7, seed + 1) * 0.4;

// ---------------------------------------------------------------------------
// Geometry helpers

/** Tag a painted geometry with masonry strength (0 = plain, 1 = stone courses, 2 = paving / cobbles on top faces). */
export function masonry(geo: Geo, amount = 1): Geo {
  const g = prep(geo);
  const arr = new Float32Array(g.attributes.position.count).fill(amount);
  g.setAttribute("aMortar", new THREE.BufferAttribute(arr, 1));
  return g;
}

/** Merge painted parts (position / normal / color, optional aMortar). */
export function mergeVC(parts: Geo[]): Geo {
  const clean = parts.map(cleanVC);
  const merged = mergeGeometries(clean, false);
  if (!merged) throw new Error("mergeVC: incompatible geometries");
  resolveFlush(merged, rangesOf(clean));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** A part in `mergeVC`'s layout: position / normal / color / aMortar, non-indexed. */
function cleanVC(p: Geo): Geo {
  const g = prep(p);
  for (const name of Object.keys(g.attributes)) {
    if (name !== "position" && name !== "normal" && name !== "color" && name !== "aMortar") g.deleteAttribute(name);
  }
  if (!g.attributes.color) {
    const c = new Float32Array(g.attributes.position.count * 3).fill(1);
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  }
  if (!g.attributes.aMortar) g.setAttribute("aMortar", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1));
  g.morphAttributes = {};
  return g;
}

/** Vertices prepared per step by `mergeVCSteps`. */
const CLEAN_STEP = 12_000;

/** `mergeVC`, sliced (mainland/steps.ts): parts prepared a few at a time, then copied in bounded steps — same result. */
export function* mergeVCSteps(parts: Geo[]): KitSteps<Geo> {
  const clean: Geo[] = [];
  let work = 0;
  for (const p of parts) {
    clean.push(cleanVC(p));
    work += p.attributes.position.count;
    if (work > CLEAN_STEP) {
      work = 0;
      yield;
    }
  }
  const merged = yield* mergeSteps(clean);
  if (!merged) throw new Error("mergeVC: incompatible geometries");
  yield;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** Apply a yaw + translation to a geometry (in place). */
export function yawAt(geo: Geo, x: number, y: number, z: number, yaw: number): Geo {
  if (yaw) geo.rotateY(yaw);
  geo.translate(x, y, z);
  return geo;
}

/** Raw triangle soup builder (non-indexed, faceted normals, per-vertex colour + mortar). */
export class Soup {
  pos: number[] = [];
  col: number[] = [];
  mor: number[] = [];
  private c = new THREE.Color();
  color(hex: string | THREE.Color) {
    if (typeof hex === "string") this.c.set(hex);
    else this.c.copy(hex);
    return this;
  }
  tri(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, mortar = 0, ca?: THREE.Color, cb?: THREE.Color, cc?: THREE.Color) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (const k of [ca, cb, cc]) {
      const col = k ?? this.c;
      this.col.push(col.r, col.g, col.b);
    }
    this.mor.push(mortar, mortar, mortar);
  }
  quad(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, d: THREE.Vector3Like, mortar = 0) {
    this.tri(a, b, c, mortar);
    this.tri(a, c, d, mortar);
  }
  get count() {
    return this.pos.length / 9;
  }
  geometry(): Geo {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("aMortar", new THREE.Float32BufferAttribute(this.mor, 1));
    g.computeVertexNormals();
    return g;
  }
}

// ---------------------------------------------------------------------------
// Materials

const MASONRY_PATCH = {
  key: "fh-masonry",
  apply(shader: THREE.WebGLProgramParametersWithUniforms) {
    let vs = shader.vertexShader;
    vs = vs.replace(
      "void main() {",
      `attribute float aMortar;
varying float vFhMortar;
varying vec3 vFhWorld;
varying vec3 vFhNormal;
void main() {`
    );
    vs = vs.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
{
  vec4 fhP = vec4(transformed, 1.0);
  vec3 fhN = objectNormal;
  #ifdef USE_INSTANCING
    fhP = instanceMatrix * fhP;
    fhN = mat3(instanceMatrix) * fhN;
  #endif
  vFhWorld = (modelMatrix * fhP).xyz;
  vFhNormal = normalize(mat3(modelMatrix) * fhN);
  vFhMortar = aMortar;
}`
    );
    shader.vertexShader = vs;
    let fs = shader.fragmentShader;
    fs = fs.replace(
      "void main() {",
      `varying float vFhMortar;
varying vec3 vFhWorld;
varying vec3 vFhNormal;
float fhHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {`
    );
    fs = fs.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
if (vFhMortar > 0.01) {
  vec3 n = normalize(vFhNormal);
  vec2 uv;
  float paving = step(0.75, abs(n.y));
  if (paving > 0.5) {
    uv = vFhWorld.xz / vec2(0.55, 0.42);
  } else {
    vec3 t = normalize(vec3(-n.z, 0.0, n.x) + 1e-5);
    uv = vec2(dot(vFhWorld, t) / 0.95, vFhWorld.y / 0.42);
  }
  float row = floor(uv.y);
  uv.x += row * 0.5 + fhHash(vec2(row, 3.7)) * 0.3;
  vec2 cell = floor(uv);
  vec2 f = fract(uv);
  vec2 fw = max(fwidth(uv), vec2(1e-4));
  float lineW = 0.07;
  float mx = smoothstep(lineW - fw.x, lineW + fw.x, f.x) * smoothstep(lineW - fw.x, lineW + fw.x, 1.0 - f.x);
  float my = smoothstep(lineW - fw.y, lineW + fw.y, f.y) * smoothstep(lineW - fw.y, lineW + fw.y, 1.0 - f.y);
  float fade = 1.0 - smoothstep(0.25, 0.6, max(fw.x, fw.y));
  float joint = (1.0 - mx * my) * fade;
  float tone = (fhHash(cell) - 0.5) * 0.16 * fade;
  float k = min(vFhMortar, 1.0);
  diffuseColor.rgb *= 1.0 + tone * k;
  diffuseColor.rgb *= 1.0 - joint * 0.32 * k;
}`
    );
    shader.fragmentShader = fs;
  },
};

let masonryMat: THREE.MeshToonMaterial | null = null;
/** Vertex-coloured toon material with world-space stone courses where `aMortar` > 0. */
export function masonryMaterial(): THREE.MeshToonMaterial {
  if (!masonryMat) {
    masonryMat = toonVertexColors();
    addShaderPatch(masonryMat, MASONRY_PATCH);
  }
  return masonryMat;
}

let masonryFlatMat: THREE.MeshToonMaterial | null = null;
/** Same as `masonryMaterial` but without ink (ground-hugging surfaces). */
export function masonryGroundMaterial(): THREE.MeshToonMaterial {
  if (!masonryFlatMat) {
    masonryFlatMat = toonVertexColors({ thickness: 0 });
    addShaderPatch(masonryFlatMat, MASONRY_PATCH);
  }
  return masonryFlatMat;
}

/** 0 by day → 1 at night (derived from the shared glow multiplier the sky system drives). */
export function nightness() {
  return Math.min(1, Math.max(0, (ATMO_UNIFORMS.atmoGlow.value - 1) / 2.2));
}

// ---------------------------------------------------------------------------
// Bookkeeping

export function meshOf(geo: Geo, material: THREE.Material, castShadow = true, receiveShadow = true) {
  const m = new THREE.Mesh(geo, material);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  return m;
}

/** Count meshes (incl. currently hidden ones = worst case) + triangles (instanced meshes multiply by count). */
export function measure(root: THREE.Object3D) {
  let drawCalls = 0;
  let triangles = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return; // hidden meshes count too (worst case)
    drawCalls += 1;
    const g = m.geometry;
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
    const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
    triangles += tris * inst;
  });
  return { drawCalls, triangles: Math.round(triangles) };
}

/** Dispose every geometry under `root` plus the listed materials / textures (shared cached materials are left alone). */
export function disposer(root: THREE.Object3D, owned: { dispose(): void }[] = []) {
  return () => {
    root.removeFromParent();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
      if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
    });
    for (const d of owned) d.dispose();
  };
}

export function finish(root: THREE.Object3D, update?: KitBuild["update"], owned: { dispose(): void }[] = []): KitBuild {
  return { object: root, update, dispose: disposer(root, owned), stats: measure(root) };
}
