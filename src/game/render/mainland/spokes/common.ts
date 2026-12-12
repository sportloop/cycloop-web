import * as THREE from "three";
import { paint } from "../../props/countryside-geo";
import { HARBOUR_PROPS } from "../../props/harbour";
import { pball } from "../../props/kit";
import { masonry, masonryMaterial, mergeVC } from "../foothills/common";
import { Sink } from "../plateau/common";
import type { KitSteps } from "../steps";
import { resolveFlush } from "../flush";
import type { KitBuild } from "../types";

/**
 * Shared bits for The Spokes' kits (render/mainland/spokes): a sliced
 * per-material builder (vertex-colour toon, glow, cloth, masonry with stone
 * courses), granite boulders, wind-bent pines, gull flocks, sea spray and
 * bobbing boats. Everything static merges into a few meshes per kit; the
 * moving bits are tiny instanced meshes / groups.
 */

export type Geo = THREE.BufferGeometry;
export type P3 = { x: number; y: number; z: number };

/** Granite (pinkish grey, lichen-flecked) and timber palettes. */
export const GRANITE = ["#b9aca5", "#a99d97", "#c6bab1", "#9c918d", "#b3a79c"];
export const LICHEN = ["#d8c25a", "#c9cf86", "#e3d9b0"];
export const TIMBER = { pile: "#5b4330", beam: "#6e5038", deck: "#8a6442", rail: "#a87b50", brace: "#634832", weathered: "#8f8a7e" };
export const STONE = { face: "#c7bba6", dark: "#a99d88", coping: "#ddd3c1", pier: "#b5a993" };

/** Collects parts per material; `buildSteps` emits one merged mesh each, a bounded chunk per step. */
export class SpokesBuilder {
  readonly sink = new Sink();
  private stoneParts: Geo[] = [];
  vc(geo: Geo, m?: THREE.Matrix4) {
    this.sink.vc(geo, m);
    return this;
  }
  glow(geo: Geo, m?: THREE.Matrix4) {
    this.sink.glow(geo, m);
    return this;
  }
  cloth(geo: Geo, m?: THREE.Matrix4) {
    this.sink.cloth(geo, m);
    return this;
  }
  /** Masonry (stone courses; `amount` 1 = walls, 2 = paving on top faces). */
  stone(geo: Geo, amount = 1) {
    this.stoneParts.push(masonry(geo, amount));
    return this;
  }
  get empty() {
    return this.sink.isEmpty() && this.stoneParts.length === 0;
  }
  *buildSteps(parent: THREE.Object3D, shadow = true): KitSteps<THREE.Mesh[]> {
    const out = this.sink.isEmpty() ? [] : yield* this.sink.buildSteps(parent, shadow);
    if (this.stoneParts.length) {
      yield;
      const g = mergeVC(this.stoneParts);
      const m = new THREE.Mesh(g, masonryMaterial());
      m.castShadow = shadow;
      m.receiveShadow = true;
      parent.add(m);
      out.push(m);
      this.stoneParts = [];
    }
    return out;
  }
}

/** Faceted triangle soup with per-vertex colour (non-indexed: flat normals). */
export class Facets {
  pos: number[] = [];
  col: number[] = [];
  private c = new THREE.Color();
  /** First vertex of each part (a solid: `closedStrip` marks its own): flush faces between parts are resolved (mainland/flush.ts). */
  starts: number[] = [];
  /** Start a new part here. */
  part() {
    const v = this.pos.length / 3;
    if (this.starts[this.starts.length - 1] !== v) this.starts.push(v);
    return this;
  }
  /** Each part's first vertex and vertex count (everything before the first mark is one part). */
  ranges() {
    const n = this.pos.length / 3;
    const s = [0, ...this.starts.filter((v) => v > 0 && v < n), n];
    const r: number[] = [];
    for (let i = 0; i + 1 < s.length; i += 1) if (s[i + 1] > s[i]) r.push(s[i], s[i + 1] - s[i]);
    return r;
  }
  tri(a: P3, b: P3, c: P3, col: string) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.c.set(col);
    for (let k = 0; k < 3; k += 1) this.col.push(this.c.r, this.c.g, this.c.b);
  }
  /** Quad a-b-c-d (counter-clockwise seen from the front). */
  quad(a: P3, b: P3, c: P3, d: P3, col: string) {
    this.tri(a, b, c, col);
    this.tri(a, c, d, col);
  }
  get empty() {
    return this.pos.length === 0;
  }
  geometry(): Geo {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    resolveFlush(g, this.ranges());
    g.computeVertexNormals();
    return g;
  }
}

/** Tiny deterministic hash in [0, 1). */
export function hash01(a: number, b: number) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** A granite boulder: a squashed, rotated icosahedron in one of the granite tones. */
export function boulder(x: number, y: number, z: number, r: number, seed: number, squash = 0.6): Geo {
  const g = new THREE.IcosahedronGeometry(r, 0);
  g.scale(1 + hash01(seed, 1) * 0.5, squash + hash01(seed, 2) * 0.3, 1 + hash01(seed, 3) * 0.4);
  g.rotateY(hash01(seed, 4) * Math.PI * 2);
  g.rotateZ((hash01(seed, 5) - 0.5) * 0.3);
  g.translate(x, y, z);
  return paint(g, GRANITE[Math.floor(hash01(seed, 6) * GRANITE.length)]);
}

/**
 * A wind-bent maritime pine: trunk leaning away from the sea (`leanX`, `leanZ`
 * unit), a flat umbrella crown of two or three stacked discs.
 */
export function pine(x: number, y: number, z: number, h: number, leanX: number, leanZ: number, seed: number): Geo[] {
  const lean = 0.18 + hash01(seed, 9) * 0.16;
  const tx = x + leanX * h * lean;
  const tz = z + leanZ * h * lean;
  const out: Geo[] = [];
  const trunk = new THREE.CylinderGeometry(0.16 * (h / 9), 0.3 * (h / 9), h, 5, 1);
  trunk.translate(0, h / 2, 0);
  // Shear the trunk towards the lean.
  const p = trunk.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 1) {
    const t = p.getY(i) / h;
    p.setX(i, p.getX(i) + leanX * h * lean * t * t);
    p.setZ(i, p.getZ(i) + leanZ * h * lean * t * t);
  }
  trunk.translate(x, y, z);
  out.push(paint(trunk, "#6b4a35"));
  const greens = ["#2f6e3a", "#3a7d40", "#2a6235"];
  const tiers = 2 + Math.floor(hash01(seed, 7) * 2);
  for (let k = 0; k < tiers; k += 1) {
    const r = h * (0.46 - k * 0.09) * (0.9 + hash01(seed, 10 + k) * 0.3);
    const cy = y + h * (0.8 + k * 0.12);
    const disc = new THREE.SphereGeometry(r, 7, 4);
    disc.scale(1, 0.34, 1);
    disc.translate(tx + leanX * k * 0.6 + (hash01(seed, 20 + k) - 0.5) * 1.2, cy, tz + leanZ * k * 0.6 + (hash01(seed, 30 + k) - 0.5) * 1.2);
    out.push(paint(disc, greens[(k + seed) % greens.length]));
  }
  return out;
}

/** A gorse / sea-thrift clump. */
export function shrub(x: number, y: number, z: number, r: number, seed: number): Geo {
  const cols = ["#4f8f3a", "#5f9a45", "#6f8f3c", "#7aa04a"];
  const g = pball(r, cols[seed % cols.length], x, y + r * 0.35, z, 0.6, 6);
  if (hash01(seed, 3) > 0.6) {
    // Yellow gorse flowers.
    const f = pball(r * 0.45, "#f2cf3a", x + r * 0.3, y + r * 0.6, z - r * 0.2, 0.5, 5);
    return mergeVC([g, f]);
  }
  return g;
}

/** Gulls wheeling round (cx, y, cz): one instanced mesh, updated per frame. */
export function gullFlock(cx: number, y: number, cz: number, n: number, seed: number, radius = 30): { object: THREE.Object3D; update: (t: number) => void } {
  const wings = new THREE.BufferGeometry();
  wings.setAttribute("position", new THREE.Float32BufferAttribute([0, 0.02, 0.1, -0.75, 0.18, -0.05, 0, 0.02, -0.1, 0, 0.02, -0.1, 0.75, 0.18, -0.05, 0, 0.02, 0.1], 3));
  wings.computeVertexNormals();
  const geo = mergeVC([pball(0.14, "#fbfbf7", 0, 0, 0, 0.7, 6), paint(wings, "#eeeeea"), pball(0.04, "#f4b23a", 0, 0, 0.17, 1, 4)]);
  const mat = gullMaterial();
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.name = "spokes-gulls";
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  const birds: { r: number; w: number; ph: number; h: number; ox: number; oz: number }[] = [];
  for (let k = 0; k < n; k += 1)
    birds.push({
      r: radius * (0.5 + hash01(seed, k) * 0.9),
      w: (0.22 + hash01(seed, k + 50) * 0.2) * (hash01(seed, k + 80) < 0.5 ? -1 : 1),
      ph: hash01(seed, k + 99) * 6.28,
      h: y + hash01(seed, k + 120) * 12,
      ox: (hash01(seed, k + 140) - 0.5) * radius * 0.6,
      oz: (hash01(seed, k + 160) - 0.5) * radius * 0.6,
    });
  const o = new THREE.Object3D();
  const update = (t: number) => {
    birds.forEach((b, k) => {
      const a = b.ph + t * b.w;
      o.position.set(cx + b.ox + Math.cos(a) * b.r, b.h + Math.sin(t * 0.7 + b.ph) * 1.6, cz + b.oz + Math.sin(a) * b.r);
      o.rotation.set(0, -a + (b.w > 0 ? 0 : Math.PI), Math.sin(t * 3 + b.ph) * 0.25 * Math.sign(b.w));
      o.scale.set(1.4, 1.4 * (0.8 + Math.sin(t * 5 + b.ph) * 0.3), 1.4);
      o.updateMatrix();
      mesh.setMatrixAt(k, o.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { object: mesh, update };
}

let gullMat: THREE.MeshToonMaterial | null = null;
function gullMaterial() {
  gullMat ??= new THREE.MeshToonMaterial({ vertexColors: true, side: THREE.DoubleSide });
  return gullMat;
}

let sprayMat: THREE.MeshBasicMaterial | null = null;
let sprayGeo: Geo | null = null;
/**
 * Sea spray bursting on exposed rocks: white puffs that swell and sink back
 * on a staggered rhythm (one instanced mesh; no transparency sorting).
 */
export function sprayBursts(points: { x: number; z: number; dir: number }[], seed: number): { object: THREE.Object3D; update: (t: number) => void } {
  sprayMat ??= new THREE.MeshBasicMaterial({ color: "#ffffff" });
  if (!sprayGeo) {
    sprayGeo = new THREE.IcosahedronGeometry(1, 1);
    sprayGeo.userData.shared = true;
  }
  const per = 4;
  const mesh = new THREE.InstancedMesh(sprayGeo, sprayMat, points.length * per);
  mesh.name = "spokes-spray";
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  const o = new THREE.Object3D();
  const update = (t: number) => {
    points.forEach((p, i) => {
      const period = 5.5 + hash01(seed, i) * 3;
      const u = ((t + hash01(seed, i + 7) * period) % period) / period;
      // Burst during the first ~35% of the cycle, then nothing.
      const k = u < 0.35 ? u / 0.35 : 0;
      for (let j = 0; j < per; j += 1) {
        const s = k > 0 ? Math.sin(Math.PI * Math.min(1, k * (1 + j * 0.15))) * (1.2 + j * 0.5) : 0;
        const spread = 1.5 + j * 1.1;
        o.position.set(p.x + Math.cos(p.dir + j) * spread * k, 0.6 + k * (2.5 + j * 1.3), p.z + Math.sin(p.dir + j) * spread * k);
        o.scale.setScalar(Math.max(0.001, s));
        o.updateMatrix();
        mesh.setMatrixAt(i * per + j, o.matrix);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { object: mesh, update };
}

/** A harbour boat prop baked into a few meshes, riding the swell at (x, z). */
export function bobbingBoat(id: string, rng: () => number, x: number, z: number, yaw: number): { object: THREE.Object3D; update: (t: number) => void } {
  const def = HARBOUR_PROPS.find((p) => p.id === id)!;
  const sink = new Sink();
  sink.prop(def.build(rng), new THREE.Matrix4());
  const g = new THREE.Group();
  g.name = `spokes-${id}`;
  sink.build(g);
  g.position.set(x, 0, z);
  g.rotation.y = yaw;
  const ph = rng() * 6.28;
  return {
    object: g,
    update: (t) => {
      g.position.y = Math.sin(t * 1.1 + ph) * 0.08;
      g.rotation.z = Math.sin(t * 0.9 + ph * 1.3) * 0.05;
      g.rotation.x = Math.sin(t * 0.7 + ph * 0.7) * 0.03;
    },
  };
}

/** Wrap a root into a KitBuild with stats and disposal (shared materials / geometries are left alone). */
export function spokesKit(root: THREE.Object3D, update?: KitBuild["update"]): KitBuild {
  let drawCalls = 0;
  let triangles = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    drawCalls += 1;
    const g = m.geometry;
    const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
    triangles += ((g.index ? g.index.count : g.attributes.position.count) / 3) * inst;
  });
  return {
    object: root,
    update,
    dispose: () => {
      root.removeFromParent();
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && !m.geometry.userData.shared) m.geometry.dispose();
      });
    },
    stats: { drawCalls, triangles: Math.round(triangles) },
  };
}

/** Distance LOD for a kit: `near` objects hide beyond `far` m (from their bounding sphere). */
export function lodSwitch(near: THREE.Object3D[], far: number) {
  const spheres = near.map((o) => {
    const box = new THREE.Box3().setFromObject(o);
    const s = box.getBoundingSphere(new THREE.Sphere());
    return { o, c: s.center, r: s.radius };
  });
  return (camera: THREE.Vector3) => {
    for (const s of spheres) s.o.visible = s.c.distanceTo(camera) - s.r < far;
  };
}
