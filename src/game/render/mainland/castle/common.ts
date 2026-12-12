import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { addFloraKeepOut } from "../../flora";
import { runSteps, type KitSteps } from "../steps";
import { resolveFlushSteps } from "../flush";
import { rangesOf } from "../../props/countryside-geo";
import { bakedGlowMaterial, bakedMaterial, clothMaterial } from "../../props/kit";
import type { PathXZ, SiteContext } from "../types";

/**
 * Shared plumbing for the castle / market-town kit: resolved road paths +
 * corridor clearance, a footprint occupancy map, and a baker that merges
 * everything into a handful of chunked vertex-colour meshes (static solids,
 * small "detail" props that LOD out with distance, glows and wind cloth).
 */

export type Geo = THREE.BufferGeometry;

// ---------------------------------------------------------------- paths

export type ResolvedPath = {
  xs: Float64Array;
  ys: Float64Array;
  zs: Float64Array;
  /** Cumulative distance (m) at each vertex. */
  ds: Float64Array;
  length: number;
  closed: boolean;
};

export type PathSample = { x: number; y: number; z: number; tx: number; tz: number; d: number };

/** Copy a PathXZ, filling missing elevations from the terrain. */
export function resolvePath(path: PathXZ, ctx: SiteContext, closed = false): ResolvedPath {
  const pts = path.slice();
  if (closed && pts.length > 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (Math.hypot(a.x - b.x, a.z - b.z) > 1e-3) pts.push(a);
  }
  const n = pts.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const zs = new Float64Array(n);
  const ds = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    xs[i] = p.x;
    zs[i] = p.z;
    ys[i] = p.y ?? ctx.heightAt(p.x, p.z);
    if (i > 0) ds[i] = ds[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  }
  return { xs, ys, zs, ds, length: ds[n - 1] ?? 0, closed };
}

/** Position + unit tangent at distance `d` (clamped, or wrapped for closed paths). */
export function samplePath(p: ResolvedPath, d: number): PathSample {
  const n = p.xs.length;
  if (p.closed) d = ((d % p.length) + p.length) % p.length;
  else d = Math.min(p.length, Math.max(0, d));
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p.ds[mid] <= d) lo = mid;
    else hi = mid;
  }
  const seg = Math.max(1e-6, p.ds[hi] - p.ds[lo]);
  const t = Math.min(1, Math.max(0, (d - p.ds[lo]) / seg));
  const dx = p.xs[hi] - p.xs[lo];
  const dz = p.zs[hi] - p.zs[lo];
  const l = Math.hypot(dx, dz) || 1;
  return {
    x: p.xs[lo] + dx * t,
    y: p.ys[lo] + (p.ys[hi] - p.ys[lo]) * t,
    z: p.zs[lo] + dz * t,
    tx: dx / l,
    tz: dz / l,
    d,
  };
}

/** Nearest point on a path: distance, along-distance and road elevation there. */
export function nearestOnPath(p: ResolvedPath, x: number, z: number): { dist: number; d: number; y: number } {
  let best = Infinity;
  let bd = 0;
  let by = 0;
  for (let i = 0; i + 1 < p.xs.length; i++) {
    const ax = p.xs[i];
    const az = p.zs[i];
    const dx = p.xs[i + 1] - ax;
    const dz = p.zs[i + 1] - az;
    const l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2));
    const qx = ax + dx * t - x;
    const qz = az + dz * t - z;
    const d2 = qx * qx + qz * qz;
    if (d2 < best) {
      best = d2;
      bd = p.ds[i] + (p.ds[i + 1] - p.ds[i]) * t;
      by = p.ys[i] + (p.ys[i + 1] - p.ys[i]) * t;
    }
  }
  return { dist: Math.sqrt(best), d: bd, y: by };
}

/** Road corridors the kit must keep clear (centre line + half width incl. shoulders). */
export class Corridors {
  readonly list: { path: ResolvedPath; half: number }[] = [];
  private boxes: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];

  add(path: ResolvedPath, half: number) {
    this.list.push({ path, half });
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < path.xs.length; i++) {
      minX = Math.min(minX, path.xs[i]);
      maxX = Math.max(maxX, path.xs[i]);
      minZ = Math.min(minZ, path.zs[i]);
      maxZ = Math.max(maxZ, path.zs[i]);
    }
    this.boxes.push({ minX: minX - half, maxX: maxX + half, minZ: minZ - half, maxZ: maxZ + half });
  }

  /** Signed clearance: distance from (x, z) to the nearest corridor edge (negative = inside). */
  clearance(x: number, z: number, cap = 60): number {
    let best = cap;
    this.list.forEach((c, i) => {
      const b = this.boxes[i];
      if (x < b.minX - best || x > b.maxX + best || z < b.minZ - best || z > b.maxZ + best) return;
      best = Math.min(best, nearestOnPath(c.path, x, z).dist - c.half);
    });
    return best;
  }

  /** True when a circle of radius r at (x, z) stays `margin` clear of every corridor. */
  clear(x: number, z: number, r: number, margin = 0.3) {
    return this.clearance(x, z, r + margin + 1) > r + margin;
  }

  /** Every point of an oriented rectangle (centre, yaw, w along local X, d along local Z) clear. */
  rectClear(x: number, z: number, yaw: number, w: number, d: number, margin = 0.3) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const nu = Math.max(2, Math.ceil(w / 2.5));
    const nv = Math.max(2, Math.ceil(d / 2.5));
    for (let i = 0; i <= nu; i++) {
      for (let j = 0; j <= nv; j++) {
        const u = -w / 2 + (w * i) / nu;
        const v = -d / 2 + (d * j) / nv;
        if (this.clearance(x + u * c + v * s, z - u * s + v * c, margin + 1) <= margin) return false;
      }
    }
    return true;
  }
}

/** Occupied footprints (circles) so dressing doesn't overlap. */
export class Occupancy {
  readonly items: { x: number; z: number; r: number }[] = [];
  free(x: number, z: number, r: number, margin = 0) {
    return this.items.every((o) => (o.x - x) ** 2 + (o.z - z) ** 2 >= (o.r + r + margin) ** 2);
  }
  add(x: number, z: number, r: number) {
    this.items.push({ x, z, r });
  }
  /** Oriented rectangle approximated by a row of circles along its long side. */
  rectCircles(x: number, z: number, yaw: number, w: number, d: number) {
    const long = w >= d;
    const L = long ? w : d;
    const S = long ? d : w;
    const n = Math.max(1, Math.ceil(L / S));
    const out: { x: number; z: number; r: number }[] = [];
    const ax = long ? Math.cos(yaw) : Math.sin(yaw);
    const az = long ? -Math.sin(yaw) : Math.cos(yaw);
    for (let i = 0; i < n; i++) {
      const u = n === 1 ? 0 : -L / 2 + S / 2 + (i * (L - S)) / (n - 1);
      out.push({ x: x + ax * u, z: z + az * u, r: S / 2 });
    }
    return out;
  }
  rectFree(x: number, z: number, yaw: number, w: number, d: number, shrink = 0.85) {
    return this.rectCircles(x, z, yaw, w, d).every((c) => this.free(c.x, c.z, c.r * shrink));
  }
  addRect(x: number, z: number, yaw: number, w: number, d: number) {
    for (const c of this.rectCircles(x, z, yaw, w, d)) this.add(c.x, c.z, c.r);
  }
}

/** Min / max terrain height over an oriented rectangle. */
export function rectHeights(ctx: SiteContext, x: number, z: number, yaw: number, w: number, d: number) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  let lo = Infinity;
  let hi = -Infinity;
  for (const [u, v] of [
    [0, 0],
    [-0.5, -0.5],
    [0.5, -0.5],
    [-0.5, 0.5],
    [0.5, 0.5],
    [0, 0.5],
    [0, -0.5],
    [0.5, 0],
    [-0.5, 0],
  ]) {
    const h = ctx.heightAt(x + u * w * c + v * d * s, z - u * w * s + v * d * c);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  return { lo, hi };
}

/** Yaw that turns local +Z towards (fx, fz). */
export const yawFacing = (fx: number, fz: number) => Math.atan2(fx, fz);

// ---------------------------------------------------------------- baking

type AnyMat = THREE.Material & { color?: THREE.Color; vertexColors?: boolean; map?: unknown; transparent?: boolean };

/**
 * Bake layers: "solid" always shown (landmarks, walls), "near" / "far" are
 * swapped per chunk at the LOD distance (detailed houses vs. block proxies),
 * "detail" (furniture) hides beyond the detail distance.
 */
export type BakeLayer = "solid" | "near" | "far" | "detail";

type Bucket = { material: THREE.Material; geos: Geo[]; shadow: boolean; layer: BakeLayer; cx: number; cz: number };

/**
 * Collects geometry and props, converting flat toon / glow materials to the
 * shared vertex-colour ones (exactly like prop placement does) so the whole
 * site ends up as a few merged meshes. Solids are chunked on a grid so they
 * frustum-cull; "detail" chunks (furniture, bikes, stalls…) also hide past
 * `detailFar`. Glow and cloth are one mesh each.
 */
export class KitBaker {
  private buckets = new Map<string, Bucket>();
  private tmp = new THREE.Matrix4();
  /**
   * `chunk`: grid for the always-on solids; `lodChunk`: finer grid for the
   * LOD-swapped houses and the detail props, so the swap (and frustum /
   * shadow-camera culling) happens per small block of houses, not per 200 m.
   */
  constructor(
    private chunk = 140,
    private lodChunk = 64
  ) {}

  private bucket(material: THREE.Material, layer: BakeLayer, x: number, z: number, attrs: string) {
    // Glow on a layered prop (lamp lanterns) follows its layer + chunk, so it hides with the
    // pole instead of floating on its own at distance (dev/propAudit.ts found them).
    const chunked = material === bakedMaterial() || (material === bakedGlowMaterial() && layer !== "solid");
    const size = layer === "solid" ? this.chunk : this.lodChunk;
    const cx = chunked ? Math.floor(x / size) : 0;
    const cz = chunked ? Math.floor(z / size) : 0;
    const l = chunked ? layer : "solid";
    const key = `${material.uuid}|${cx},${cz}|${l}|${attrs}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { material, geos: [], shadow: false, layer: l, cx, cz };
      this.buckets.set(key, b);
    }
    return b;
  }

  /** Add a vertex-coloured geometry (consumed) with an optional world matrix. */
  geo(geo: Geo, matrix?: THREE.Matrix4, layer: BakeLayer = "solid", material: THREE.Material = bakedMaterial(), shadow = true) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (matrix) {
      g.applyMatrix4(matrix);
      if (matrix.determinant() < 0) flipWinding(g);
    }
    const keep = material === clothMaterial() ? ["position", "normal", "color", "sway"] : ["position", "normal", "color"];
    for (const name of Object.keys(g.attributes)) if (!keep.includes(name)) g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.color) return;
    g.morphAttributes = {};
    g = g.index ? g.toNonIndexed() : g;
    g.computeBoundingBox();
    const c = g.boundingBox!.getCenter(new THREE.Vector3());
    const b = this.bucket(material, layer, c.x, c.z, Object.keys(g.attributes).sort().join(","));
    b.geos.push(g);
    b.shadow ||= shadow;
  }

  /** Bake a prop object (any toon / glow / cloth meshes) at a world transform. */
  object(obj: THREE.Object3D, x: number, y: number, z: number, yaw = 0, layer: BakeLayer = "detail", scale = 1) {
    const holder = new THREE.Group();
    holder.position.set(x, y, z);
    holder.rotation.y = yaw;
    holder.scale.setScalar(scale);
    holder.add(obj);
    holder.updateMatrixWorld(true);
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.visible) return;
      const src = mesh.material as AnyMat;
      let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      const { material, paint } = convert(src);
      if (paint) {
        const n = g.attributes.position.count;
        const arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) arr.set([paint.r, paint.g, paint.b], i * 3);
        g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      }
      if (material !== bakedMaterial() && material !== bakedGlowMaterial() && material !== clothMaterial()) {
        // Unbakeable (textured / transparent): keep as its own bucket.
        g = g.clone();
        g.applyMatrix4(this.tmp.copy(mesh.matrixWorld));
        for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
        const b = this.bucket(material, "solid", 0, 0, Object.keys(g.attributes).sort().join(","));
        b.geos.push(g);
        return;
      }
      this.geo(g, this.tmp.copy(mesh.matrixWorld), layer, material, mesh.castShadow);
    });
    holder.remove(obj);
  }

  /** Emit meshes. Returns the root plus LOD info for `update`. */
  build(name: string) {
    return runSteps(this.buildSteps(name));
  }

  /** `build`, one merged bucket per step (see mainland/steps.ts). */
  *buildSteps(name: string): KitSteps<{ root: THREE.Group; details: THREE.Mesh[]; near: Map<string, THREE.Mesh>; far: Map<string, THREE.Mesh>; triangles: number }> {
    const root = new THREE.Group();
    root.name = name;
    const details: THREE.Mesh[] = [];
    const near = new Map<string, THREE.Mesh>();
    const far = new Map<string, THREE.Mesh>();
    let triangles = 0;
    /** Layered solids by layer + chunk, and the layered glow to hang under them. */
    const owners = new Map<string, THREE.Mesh>();
    const glows: [string, THREE.Mesh][] = [];
    for (const b of this.buckets.values()) {
      if (!b.geos.length) continue;
      const merged = yield* mergeSteps(b.geos);
      if (!merged) continue;
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const m = new THREE.Mesh(merged, b.material);
      const glow = b.material === bakedGlowMaterial();
      // Shadows: solids (landmarks, walls) and the detailed near houses only —
      // distance proxies and small furniture never reach the shadow map.
      m.castShadow = b.shadow && !glow && b.material !== clothMaterial() && b.layer !== "far" && b.layer !== "detail";
      m.receiveShadow = !glow;
      m.name = `${name}:${b.layer}:${b.cx},${b.cz}`;
      triangles += merged.attributes.position.count / 3;
      if (glow && b.layer !== "solid") {
        glows.push([`${b.layer}|${b.cx},${b.cz}`, m]);
        yield;
        continue;
      }
      if (b.material === bakedMaterial()) owners.set(`${b.layer}|${b.cx},${b.cz}`, m);
      if (b.layer === "detail") details.push(m);
      if (b.layer === "near") near.set(`${b.cx},${b.cz}`, m);
      if (b.layer === "far") far.set(`${b.cx},${b.cz}`, m);
      root.add(m);
      yield;
    }
    // Layered glow: a child of its layer's solid mesh in the same chunk (shown / hidden with it).
    for (const [key, m] of glows) {
      // Same layer + chunk, else a neighbouring chunk of that layer (a prop's glow can centre across a chunk line).
      let owner = owners.get(key);
      if (!owner) {
        const [layer, c] = key.split("|");
        const [cx, cz] = c.split(",").map(Number);
        for (let dx = -1; dx <= 1 && !owner; dx++) for (let dz = -1; dz <= 1 && !owner; dz++) owner = owners.get(`${layer}|${cx + dx},${cz + dz}`);
      }
      (owner ?? root).add(m);
    }
    this.buckets.clear();
    return { root, details, near, far, triangles };
  }
}

function convert(src: AnyMat): { material: THREE.Material; paint: THREE.Color | null } {
  if (src === clothMaterial()) return { material: src, paint: null };
  const patches = ((src.userData.shaderPatches as { key: string }[] | undefined) ?? []).map((p) => p.key);
  const plainPatches = patches.every((k) => k === "atmo" || k === "atmo-glow" || k === "ink-mask" || k === "night-light");
  const plain = !src.map && !src.transparent && src.side === THREE.FrontSide && plainPatches;
  if (plain && (src as THREE.MeshToonMaterial).isMeshToonMaterial) return { material: bakedMaterial(), paint: src.vertexColors ? null : src.color! };
  if (plain && (src as THREE.MeshBasicMaterial).isMeshBasicMaterial) return { material: bakedGlowMaterial(), paint: src.vertexColors ? null : src.color! };
  return { material: src, paint: null };
}

function flipWinding(geo: Geo) {
  for (const name of Object.keys(geo.attributes)) {
    const attr = geo.attributes[name] as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const s = attr.itemSize;
    for (let i = 0; i < attr.count; i += 3) {
      for (let c = 0; c < s; c++) {
        const t = arr[(i + 1) * s + c];
        arr[(i + 1) * s + c] = arr[(i + 2) * s + c];
        arr[(i + 2) * s + c] = t;
      }
    }
  }
}

/**
 * Distance LOD: detail chunks hide beyond `detailFar`; per chunk the detailed
 * houses ("near") swap to block proxies ("far") beyond `lodFar`.
 */
export function kitLod(built: { details: THREE.Mesh[]; near: Map<string, THREE.Mesh>; far: Map<string, THREE.Mesh> }, detailFar: number, lodFar: number) {
  const sphere = (m: THREE.Mesh) => m.geometry.boundingSphere!;
  const details = built.details.map((m) => ({ m, c: sphere(m).center.clone(), r: sphere(m).radius }));
  const keys = new Set([...built.near.keys(), ...built.far.keys()]);
  const pairs = [...keys].map((k) => {
    const n = built.near.get(k);
    const f = built.far.get(k);
    const ref = sphere((n ?? f)!);
    return { n, f, c: ref.center.clone(), r: ref.radius };
  });
  return (camera: THREE.Vector3) => {
    for (const d of details) d.m.visible = d.c.distanceTo(camera) - d.r < detailFar;
    for (const p of pairs) {
      const close = p.c.distanceTo(camera) - p.r < lodFar;
      if (p.n) p.n.visible = close || !p.f;
      if (p.f) p.f.visible = !close;
    }
  };
}

/** Count draw calls (meshes) and triangles under a root. */
export function meshStats(root: THREE.Object3D) {
  let drawCalls = 0;
  let triangles = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    drawCalls += 1;
    const g = m.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return { drawCalls, triangles: Math.round(triangles) };
}

/** Lamp registration record (matches `render/night/streetLights` placed props + LAMP_HEADS). */
export type KitLamp = {
  /** Prop id of the lamp model (keys of `LAMP_HEADS` in props/streetlamps.ts). */
  id: string;
  /** Prop origin (ground contact) + yaw, exactly like placement's `placed` records. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Lantern centre in world space, light range (m) and intensity. */
  head: { x: number; y: number; z: number };
  range: number;
  intensity: number;
};

/**
 * Floor level for a building lot on sloping ground, or null when the lot is
 * too steep to build on believably. The floor sits at the street in front of
 * the door (`frontGround`, e.g. pavement top), never below the terrain along
 * the facade; the hillside may bury the back of the house (up to `backBury`)
 * but not the facade, and the stone plinth down to the lowest terrain may be
 * at most `maxPlinth` tall. `frontStep` is how far the door sits above the
 * street (steps are added for it).
 */
export function lotLevel(
  ctx: SiteContext,
  x: number,
  z: number,
  yaw: number,
  w: number,
  d: number,
  frontGround: number,
  opts: { maxStep?: number; backBury?: number; maxPlinth?: number } = {}
): { y: number; lo: number; frontStep: number } | null {
  const maxStep = opts.maxStep ?? 1.0;
  const backBury = opts.backBury ?? 2.4;
  const maxPlinth = opts.maxPlinth ?? 4.8;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const H = (u: number, v: number) => ctx.heightAt(x + u * c + v * s, z - u * s + v * c);
  const nu = Math.max(2, Math.ceil(w / 2.5));
  const nv = Math.max(2, Math.ceil(d / 2.5));
  // Terrain along the facade (just in front of the wall).
  let frontMax = -Infinity;
  for (let i = 0; i <= nu; i++) frontMax = Math.max(frontMax, H(-w / 2 + (w * i) / nu, d / 2 + 0.3));
  const y = Math.max(frontGround + 0.12, frontMax + 0.05);
  const frontStep = y - 0.12 - frontGround;
  if (frontStep > maxStep) return null;
  // Footprint (slightly expanded): nothing may rise above the allowance, which grows towards the back.
  let lo = Infinity;
  for (let j = 0; j <= nv; j++) {
    const t = j / nv; // 0 = back, 1 = front
    const v = -d / 2 - 0.6 + (d + 1.2) * t;
    const allow = y + 0.6 + (1 - t) * (backBury - 0.6);
    for (let i = 0; i <= nu; i++) {
      const u = -w / 2 - 0.6 + ((w + 1.2) * i) / nu;
      const h = H(u, v);
      if (h > allow) return null;
      if (j > 0 && j < nv && i > 0 && i < nu) lo = Math.min(lo, h);
      else lo = Math.min(lo, H(Math.max(-w / 2, Math.min(w / 2, u)), Math.max(-d / 2, Math.min(d / 2, v))));
    }
  }
  if (y - lo > maxPlinth) return null;
  return { y, lo, frontStep: Math.max(0, frontStep) };
}

/**
 * Keep flora out of a kit's footprints a few discs per step: every disc scans
 * the live flora instances, so a town's hundreds of discs are spread over
 * frames instead of stalling one.
 */
export function* keepOutSteps(discs: { x: number; z: number; r: number }[], per = 3): KitSteps<void> {
  for (let i = 0; i < discs.length; i += per) {
    addFloraKeepOut(discs.slice(i, i + per));
    if (i + per < discs.length) yield;
  }
}

/** Floats copied per step by `mergeSteps`. */
const MERGE_STEP = 240_000;

/**
 * `mergeGeometries(geos, false)` for the baker's non-indexed, same-layout
 * geometries, copied a slice at a time (same result, bit for bit). Falls back
 * to `mergeGeometries` for anything else (indexed, morphs, mixed layouts).
 * Flush faces between parts are resolved (mainland/flush.ts).
 */
export function* mergeSteps(geos: Geo[]): KitSteps<Geo | null> {
  const first = geos[0];
  const names = Object.keys(first.attributes);
  const plain = geos.every(
    (g) =>
      !g.index &&
      Object.keys(g.morphAttributes).length === 0 &&
      Object.keys(g.attributes).length === names.length &&
      names.every((n) => {
        const a = g.attributes[n] as THREE.BufferAttribute;
        const f = first.attributes[n] as THREE.BufferAttribute;
        return !!a && !(a as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && a.itemSize === f.itemSize && a.normalized === f.normalized && a.array.constructor === f.array.constructor;
      })
  );
  if (!plain) return mergeGeometries(geos, false);
  const out = new THREE.BufferGeometry();
  let copied = 0;
  for (const n of names) {
    const f = first.attributes[n] as THREE.BufferAttribute;
    let len = 0;
    for (const g of geos) len += (g.attributes[n] as THREE.BufferAttribute).array.length;
    const Arr = f.array.constructor as new (n: number) => THREE.TypedArray;
    const arr = new Arr(len);
    let o = 0;
    for (const g of geos) {
      const src = (g.attributes[n] as THREE.BufferAttribute).array;
      arr.set(src, o);
      o += src.length;
      copied += src.length;
      if (copied > MERGE_STEP) {
        copied = 0;
        yield;
      }
    }
    out.setAttribute(n, new THREE.BufferAttribute(arr, f.itemSize, f.normalized));
  }
  // Parts flush with each other in different colours: the smaller one stands proud (no z-fighting; mainland/flush).
  yield* resolveFlushSteps(out, rangesOf(geos));
  return out;
}

