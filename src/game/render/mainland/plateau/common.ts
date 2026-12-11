import * as THREE from "three";
import { ATMO_UNIFORMS } from "../../atmosphere/uniforms";
import { additiveMaterial } from "../../night/glow";
import { bakedGlowMaterial, bakedMaterial, clothMaterial } from "../../props/kit";
import type { PropDefinition } from "../../props/types";
import type { KitBuild, PathXZ } from "../types";
import { mergeSteps } from "../castle/common";
import { runSteps, type KitSteps } from "../steps";

/**
 * Shared plumbing for the plateau kit: path sampling, a per-material merge
 * sink (so every site ends up as a handful of draw calls), prop baking, the
 * night factor and a night-only additive glow (lit windows, lamp pools).
 */

export type Vec2 = { x: number; z: number };
export type Vec3 = { x: number; y: number; z: number };

// ---------------------------------------------------------------- night

/**
 * 0 by day .. 1 at night, derived from the shared `atmoGlow` uniform the sky
 * system drives (1 by day, up to 3.2 at night). Dev pages set it directly.
 */
export function nightFactor(): number {
  return THREE.MathUtils.clamp((ATMO_UNIFORMS.atmoGlow.value - 1) / 2.2, 0, 1);
}

/** Shared uniform for every plateau night-glow material (written by each kit's update). */
export const PLATEAU_UNIFORMS = {
  uNight: { value: 0 },
  uTime: { value: 0 },
};

let nightGlow: THREE.ShaderMaterial | null = null;
/**
 * Additive vertex-coloured glow that only shows at night (lit windows,
 * floodlight pools, café lights). `color` alpha (4th comp, optional) is the
 * night threshold so not every window switches on at once.
 */
export function nightGlowMaterial(): THREE.ShaderMaterial {
  if (nightGlow) return nightGlow;
  nightGlow = additiveMaterial({
    uniforms: { uNight: PLATEAU_UNIFORMS.uNight },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float aOn;
      uniform float uNight;
      varying vec3 vCol;
      void main() {
        float on = smoothstep(aOn, aOn + 0.12, uNight);
        vCol = color * on;
        if (on <= 0.0) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      void main() { gl_FragColor = vec4(vCol, 0.0); }
    `,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  return nightGlow;
}

/** Update the shared plateau uniforms (cheap; every kit calls it). */
export function tickPlateau(time: number) {
  PLATEAU_UNIFORMS.uNight.value = nightFactor();
  PLATEAU_UNIFORMS.uTime.value = time;
}

// ---------------------------------------------------------------- paths

export type PathFrame = { x: number; y: number; z: number; tx: number; tz: number; s: number };

/** Arc-length sampler over a polyline (y from the path when given, else heightAt). */
export class PathSampler {
  readonly pts: { x: number; z: number; y?: number }[];
  readonly cum: number[] = [0];
  readonly length: number;
  constructor(
    path: PathXZ,
    private heightAt?: (x: number, z: number) => number
  ) {
    this.pts = path.map((p) => ({ ...p }));
    for (let i = 1; i < this.pts.length; i++) {
      this.cum.push(this.cum[i - 1] + Math.hypot(this.pts[i].x - this.pts[i - 1].x, this.pts[i].z - this.pts[i - 1].z));
    }
    this.length = this.cum[this.cum.length - 1];
  }

  /** Frame at arc length `s` (clamped). */
  at(s: number, out: PathFrame = { x: 0, y: 0, z: 0, tx: 0, tz: 1, s: 0 }): PathFrame {
    const n = this.pts.length;
    s = THREE.MathUtils.clamp(s, 0, this.length);
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = this.pts[lo];
    const b = this.pts[hi];
    const seg = this.cum[hi] - this.cum[lo] || 1;
    const t = (s - this.cum[lo]) / seg;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.tx = (b.x - a.x) / seg;
    out.tz = (b.z - a.z) / seg;
    if (a.y !== undefined && b.y !== undefined) out.y = a.y + (b.y - a.y) * t;
    else out.y = this.heightAt ? this.heightAt(out.x, out.z) : 0;
    out.s = s;
    return out;
  }

  /** Arc length of the closest point on the path to (x, z), and its distance. */
  project(x: number, z: number): { s: number; d: number; side: number } {
    let best = { s: 0, d: Infinity, side: 1 };
    for (let i = 0; i + 1 < this.pts.length; i++) {
      const a = this.pts[i];
      const b = this.pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const L2 = dx * dx + dz * dz || 1;
      const t = THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / L2, 0, 1);
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.d) {
        // Right of travel is (-tz, tx) in this codebase (see render/road.ts).
        const side = (x - px) * -dz + (z - pz) * dx >= 0 ? 1 : -1;
        best = { s: this.cum[i] + Math.sqrt(L2) * t, d, side };
      }
    }
    return best;
  }
}

/** Right-hand normal of a travel direction (matches render/road.ts: (-tz, tx)). */
export const rightOf = (tx: number, tz: number) => ({ x: -tz, z: tx });

// ---------------------------------------------------------------- merge sink

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpS = new THREE.Vector3();
const tmpP = new THREE.Vector3();

/** Compose a TRS matrix (yaw-first Euler 'YXZ'). */
export function trs(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, s = 1, out = new THREE.Matrix4()) {
  tmpE.set(rx, ry, rz, "YXZ");
  tmpQ.setFromEuler(tmpE);
  return out.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(s, s, s));
}

/**
 * Collects geometry per material and merges it into one mesh each. The
 * vertex-coloured baked prop material, the cloth (wind sway) material and
 * the glow materials are the shared ones from `props/kit.ts`, so a site's
 * whole static body is usually 2–4 draw calls.
 */
/**
 * `geometry.computeBoundingSphere()` for a plain (non-morphed) geometry, a
 * bounded number of vertices per step — same arithmetic as three's.
 */
export function* boundingSphereSteps(geo: THREE.BufferGeometry, per = 120_000): KitSteps<void> {
  const p = geo.attributes.position as THREE.BufferAttribute | undefined;
  if (!p || p.count < per || Object.keys(geo.morphAttributes).length) {
    geo.computeBoundingSphere();
    return;
  }
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < p.count; i += per) {
    const e = Math.min(p.count, i + per);
    for (let k = i; k < e; k += 1) {
      // Box3.expandByPoint.
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      z0 = Math.min(z0, z);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      z1 = Math.max(z1, z);
    }
    yield;
  }
  const c = new THREE.Vector3(x0, y0, z0).add(new THREE.Vector3(x1, y1, z1)).multiplyScalar(0.5);
  let r2 = 0;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i += per) {
    const e = Math.min(p.count, i + per);
    for (let k = i; k < e; k += 1) r2 = Math.max(r2, c.distanceToSquared(v.fromBufferAttribute(p, k)));
    yield;
  }
  const r = Math.sqrt(r2);
  // NaN positions: let three compute (and report) it.
  if (Number.isNaN(r)) geo.computeBoundingSphere();
  else geo.boundingSphere = new THREE.Sphere(c, r);
}

/**
 * Time-sliced build helper: `yield* pace.tick()` inside a kit's loops yields
 * once ~`ms` of work has gone by since the last resume (KitSteps builds).
 */
export class Pacer {
  private t = performance.now();
  constructor(private ms = 1) {}
  *tick(): KitSteps<void> {
    if (performance.now() - this.t < this.ms) return;
    yield;
    this.t = performance.now();
  }
}

export class Sink {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private order: THREE.Material[] = [];

  add(geo: THREE.BufferGeometry, mat: THREE.Material = bakedMaterial(), m?: THREE.Matrix4) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (m) g.applyMatrix4(m);
    if (!g.attributes.normal) g.computeVertexNormals();
    let list = this.parts.get(mat);
    if (!list) {
      this.parts.set(mat, (list = []));
      this.order.push(mat);
    }
    list.push(g);
    return this;
  }

  /** Vertex-coloured static part. */
  vc(geo: THREE.BufferGeometry, m?: THREE.Matrix4) {
    return this.add(geo, bakedMaterial(), m);
  }

  cloth(geo: THREE.BufferGeometry, m?: THREE.Matrix4) {
    return this.add(geo, clothMaterial(), m);
  }

  /** Always-glowing (brighter at night) vertex-coloured part — lamp heads, signal lenses. */
  glow(geo: THREE.BufferGeometry, m?: THREE.Matrix4) {
    return this.add(geo, bakedGlowMaterial(), m);
  }

  /** Night-only additive glow (needs `color` + `aOn`). */
  night(geo: THREE.BufferGeometry, m?: THREE.Matrix4) {
    return this.add(geo, nightGlowMaterial(), m);
  }

  /** Bake every mesh of a prop's object tree (world transform `m`). InstancedMeshes are skipped. */
  prop(obj: THREE.Object3D, m: THREE.Matrix4) {
    obj.updateMatrixWorld(true);
    const local = new THREE.Matrix4();
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (o as THREE.InstancedMesh).isInstancedMesh || !mesh.visible) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      local.multiplyMatrices(m, mesh.matrixWorld);
      const mat = mats[0];
      // Flat-colour toon / glow materials collapse into the shared vertex-colour ones.
      const plain = mat as THREE.MeshToonMaterial;
      if (!plain.vertexColors && !plain.map && plain.color && !(mat as THREE.ShaderMaterial).isShaderMaterial) {
        const g = vcolorLinear(mesh.geometry, plain.color);
        if (plain.isMeshToonMaterial) this.add(g, mat.side === THREE.DoubleSide ? clothMaterial() : bakedMaterial(), local);
        else this.add(g, bakedGlowMaterial(), local);
        return;
      }
      this.add(mesh.geometry, mat, local);
    });
    return this;
  }

  isEmpty() {
    return this.parts.size === 0;
  }

  /** Emit one mesh per material into `parent`. */
  build(parent: THREE.Object3D, shadow = true): THREE.Mesh[] {
    return runSteps(this.buildSteps(parent, shadow));
  }

  /** `build`, sliced: merges are copied a bounded chunk per step (same meshes). */
  *buildSteps(parent: THREE.Object3D, shadow = true): KitSteps<THREE.Mesh[]> {
    const out: THREE.Mesh[] = [];
    for (const mat of this.order) {
      const geos = this.parts.get(mat)!;
      // Keep only attributes every part has (vertex colours, sway, aOn…).
      const names = Object.keys(geos[0].attributes).filter((n) => n !== "uv" && n !== "uv1" && geos.every((g) => g.attributes[n] && g.attributes[n].itemSize === geos[0].attributes[n].itemSize));
      const keepUv = !!(mat as THREE.MeshToonMaterial).map && geos.every((g) => g.attributes.uv);
      if (keepUv) names.push("uv");
      const clean = geos.map((g) => {
        for (const n of Object.keys(g.attributes)) if (!names.includes(n)) g.deleteAttribute(n);
        g.morphAttributes = {};
        g.clearGroups();
        return g;
      });
      const merged = yield* mergeSteps(clean);
      if (!merged) continue;
      yield* boundingSphereSteps(merged);
      const mesh = new THREE.Mesh(merged, mat);
      const lit = (mat as THREE.MeshToonMaterial).isMeshToonMaterial;
      mesh.castShadow = shadow && lit;
      mesh.receiveShadow = lit;
      if (!lit) mesh.renderOrder = 2;
      parent.add(mesh);
      out.push(mesh);
    }
    this.parts.clear();
    this.order = [];
    return out;
  }
}

/** Bake a PropDefinition into a sink at a world transform. */
export function bakeProp(sink: Sink, def: PropDefinition, rng: () => number, m: THREE.Matrix4) {
  sink.prop(def.build(rng), m);
}

// ---------------------------------------------------------------- night quads

/**
 * A vertical night-glow quad (window / shop front) facing direction `yaw`
 * (+Z rotated by yaw), centred at (x, y, z).
 */
export function nightQuad(x: number, y: number, z: number, yaw: number, w: number, h: number, color: THREE.ColorRepresentation, on: number, out = 0.03): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  g.translate(0, 0, out);
  g.applyMatrix4(trs(x, y, z, yaw));
  return withNight(g, color, on);
}

/** Flat night-glow pool on the ground (a disc-ish polygon). */
export function nightPool(x: number, y: number, z: number, r: number, color: THREE.ColorRepresentation, on: number, heightAt?: (x: number, z: number) => number): THREE.BufferGeometry {
  const seg = 12;
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color(color);
  const yy = (px: number, pz: number) => (heightAt ? heightAt(px, pz) : y) + 0.08;
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const p0 = [x + Math.cos(a0) * r, z + Math.sin(a0) * r];
    const p1 = [x + Math.cos(a1) * r, z + Math.sin(a1) * r];
    pos.push(x, yy(x, z), z, p1[0], yy(p1[0], p1[1]), p1[1], p0[0], yy(p0[0], p0[1]), p0[1]);
    col.push(c.r, c.g, c.b, 0, 0, 0, 0, 0, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute("aOn", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(on), 1));
  return g;
}

export function withNight(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, on: number) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute("aOn", new THREE.BufferAttribute(new Float32Array(n).fill(on), 1));
  if (g.attributes.uv) g.deleteAttribute("uv");
  return g;
}

// ---------------------------------------------------------------- canvas labels

/** Canvas texture (browser only); returns null under SSR / node tests. */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) return null;
  draw(g);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Shrink a font until `text` fits `maxW` px. */
export function fitFont(g: CanvasRenderingContext2D, text: string, maxW: number, size: number, weight = 900, family = "Rubik, system-ui, sans-serif") {
  let s = size;
  g.font = `${weight} ${s}px ${family}`;
  while (g.measureText(text).width > maxW && s > 10) {
    s -= 2;
    g.font = `${weight} ${s}px ${family}`;
  }
  return s;
}

// ---------------------------------------------------------------- build helpers

export function countStats(root: THREE.Object3D): { drawCalls: number; triangles: number } {
  let drawCalls = 0;
  let triangles = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    drawCalls += 1;
    const g = m.geometry;
    const tri = (g.index ? g.index.count : g.attributes.position.count) / 3;
    const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
    triangles += tri * inst;
  });
  return { drawCalls, triangles: Math.round(triangles) };
}

/** Dispose geometries (and non-shared materials listed in `own`) below `root`. */
export function disposeTree(root: THREE.Object3D, own: THREE.Material[] = [], textures: (THREE.Texture | null | undefined)[] = []) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.geometry.dispose();
  });
  for (const m of own) m.dispose();
  for (const t of textures) t?.dispose();
  root.removeFromParent();
}

export function finishBuild(object: THREE.Object3D, update: KitBuild["update"], own: THREE.Material[] = [], textures: (THREE.Texture | null | undefined)[] = []): KitBuild {
  return {
    object,
    update,
    dispose: () => disposeTree(object, own, textures),
    stats: countStats(object),
  };
}

/** Lowest / highest terrain under a rectangle footprint (local w × d, rotated by yaw). */
export function footprintRange(heightAt: (x: number, z: number) => number, x: number, z: number, w: number, d: number, yaw: number) {
  let lo = Infinity;
  let hi = -Infinity;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const u of [-0.5, 0, 0.5]) {
    for (const v of [-0.5, 0, 0.5]) {
      const lx = u * w;
      const lz = v * d;
      const h = heightAt(x + lx * c + lz * s, z - lx * s + lz * c);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  return { lo, hi };
}

/** Paint every vertex of a geometry (VC) — re-export-friendly helper. */
export function vcolor(geo: THREE.BufferGeometry, hex: string) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  if (g.attributes.uv) g.deleteAttribute("uv");
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

/** Paint with an already-linear colour (material.color). */
function vcolorLinear(geo: THREE.BufferGeometry, c: THREE.Color) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.sway) g.setAttribute("sway", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}
