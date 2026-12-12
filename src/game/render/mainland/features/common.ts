import * as THREE from "three";
import type { World } from "../../../world/island";
import type { RoadEdge } from "../../../world/roadNetwork";
import type { Geo } from "../../props/countryside-geo";
import { houseGeometry, type HouseSpec } from "../../structures";
import { registerBuilding } from "../standalone";
import { masonry, masonryMaterial, measure, mergeVCSteps } from "../foothills/common";
import { runSteps, type KitSteps } from "../steps";
import { resolveFlush, resolveFlushSteps } from "../flush";
import { Pacer, Sink } from "../plateau/common";

export { Pacer };
import type { KitBuild } from "../types";

/**
 * Shared helpers for the feature kits (gorge, dam, Via Recta, white cliffs,
 * saltings, strand): road-edge sampling, a road frame, and a builder that
 * collects painted parts per material (vertex-coloured toon, masonry with
 * stone courses, glow, cloth, night glow) into a few merged meshes.
 */

export type P3 = { x: number; y: number; z: number };
/** A road sample with its unit tangent and right-of-travel normal. */
export type Frame = P3 & { s: number; tx: number; tz: number; rx: number; rz: number };

export function edgeOf(world: World, id: string): RoadEdge {
  const e = world.roads.edges.find((r) => r.id === id);
  if (!e) throw new Error(`feature kits: no road edge "${id}"`);
  return e;
}

/** Frames along an edge (y = road surface) from s0 to s1 every `step` m (s1 < s0 walks it backwards). */
export function edgeFrames(world: World, id: string, s0 = 0, s1 = Infinity, step = 2): Frame[] {
  const L = edgeOf(world, id).line;
  const len = L.closed ? L.count * L.step : (L.count - 1) * L.step;
  const a = Math.max(0, Math.min(len, s0));
  const b = Math.max(0, Math.min(len, s1));
  const n = Math.max(1, Math.round(Math.abs(b - a) / step));
  const out: Frame[] = [];
  const dir = b >= a ? 1 : -1;
  for (let k = 0; k <= n; k += 1) {
    const s = a + ((b - a) * k) / n;
    const f = s / L.step;
    const i = Math.min(Math.floor(f), L.closed ? L.count - 1 : L.count - 2);
    const j = L.closed ? (i + 1) % L.count : i + 1;
    const t = f - i;
    const tx = L.txs[i] * dir;
    const tz = L.tzs[i] * dir;
    out.push({
      s,
      x: L.xs[i] + (L.xs[j] - L.xs[i]) * t,
      y: L.ys[i] + (L.ys[j] - L.ys[i]) * t,
      z: L.zs[i] + (L.zs[j] - L.zs[i]) * t,
      tx,
      tz,
      rx: -tz,
      rz: tx,
    });
  }
  return out;
}

/** Edge length (m). */
export function edgeLength(world: World, id: string) {
  const L = edgeOf(world, id).line;
  return L.closed ? L.count * L.step : (L.count - 1) * L.step;
}

/** Nearest edge distance to a point (brute force over samples). */
export function nearestS(world: World, id: string, x: number, z: number) {
  const L = edgeOf(world, id).line;
  let best = Infinity;
  let bi = 0;
  for (let i = 0; i < L.count; i += 1) {
    const d = (L.xs[i] - x) ** 2 + (L.zs[i] - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return { s: bi * L.step, d: Math.sqrt(best) };
}

/** Centre + radius of a point set (kit culling). */
export function bounds(pts: ReadonlyArray<{ x: number; z: number }>) {
  let x = 0;
  let z = 0;
  for (const p of pts) {
    x += p.x;
    z += p.z;
  }
  x /= pts.length || 1;
  z /= pts.length || 1;
  let r = 0;
  for (const p of pts) r = Math.max(r, Math.hypot(p.x - x, p.z - z));
  return { at: { x, z }, reach: r };
}

/** Painted part placed by a world transform (yaw about Y, then translate). */
export function placed(geo: Geo, x: number, y: number, z: number, yaw = 0): Geo {
  if (yaw) geo.rotateY(yaw);
  geo.translate(x, y, z);
  return geo;
}

/** Yaw that turns local +Z onto direction (dx, dz). */
export const yawTo = (dx: number, dz: number) => Math.atan2(dx, dz);

/**
 * Collects parts per material and emits merged meshes. `vc` / `glow` /
 * `cloth` / `night` go through the plateau `Sink` (shared materials);
 * `stone` parts get stone courses (foothills masonry material).
 */
export class Builder {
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
  build(parent: THREE.Object3D, shadow = true) {
    return runSteps(this.buildSteps(parent, shadow));
  }
  /** `build`, sliced (merges copied a bounded chunk per step). */
  *buildSteps(parent: THREE.Object3D, shadow = true): KitSteps<THREE.Mesh[]> {
    const out = yield* this.sink.buildSteps(parent, shadow);
    if (this.stoneParts.length) {
      yield;
      const g = yield* mergeVCSteps(this.stoneParts);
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

/**
 * `computeVertexNormals()` of a non-indexed triangle soup (`pos` → `nrm`), a
 * bounded chunk per step: cb × ab per triangle stored as f32, then
 * normalised like `normalizeNormals` — the same values, bit for bit.
 */
export function* flatNormalsSteps(pos: ArrayLike<number>, nrm: Float32Array, per = 54_000): KitSteps<void> {
  const n = pos.length - (pos.length % 9);
  for (let i = 0; i < n; i += per) {
    const e = Math.min(n, i + per);
    for (let t = i; t < e; t += 9) {
      const ax = pos[t], ay = pos[t + 1], az = pos[t + 2];
      const bx = pos[t + 3], by = pos[t + 4], bz = pos[t + 5];
      const cbx = pos[t + 6] - bx, cby = pos[t + 7] - by, cbz = pos[t + 8] - bz;
      const abx = ax - bx, aby = ay - by, abz = az - bz;
      const nx = cby * abz - cbz * aby;
      const ny = cbz * abx - cbx * abz;
      const nz = cbx * aby - cby * abx;
      for (let v = 0; v < 9; v += 3) {
        nrm[t + v] = nx;
        nrm[t + v + 1] = ny;
        nrm[t + v + 2] = nz;
      }
    }
    for (let k = i; k < e; k += 3) {
      const x = nrm[k], y = nrm[k + 1], z = nrm[k + 2];
      // Vector3.normalize: multiplyScalar(1 / (length || 1)).
      const r = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      nrm[k] = x * r;
      nrm[k + 1] = y * r;
      nrm[k + 2] = z * r;
    }
    yield;
  }
}

/** Faceted triangle soup with per-vertex colour (rock faces, cliffs): non-indexed so normals stay flat. */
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
  tri(a: P3, b: P3, c: P3, ca: string | THREE.Color, cb?: string | THREE.Color, cc?: string | THREE.Color) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (const k of [ca, cb ?? ca, cc ?? ca]) {
      if (typeof k === "string") this.c.set(k);
      else this.c.copy(k);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
  }
  quad(a: P3, b: P3, c: P3, d: P3, col: string | THREE.Color) {
    this.tri(a, b, c, col);
    this.tri(a, c, d, col);
  }
  get empty() {
    return this.pos.length === 0;
  }
  /**
   * `geometry()`, sliced: arrays filled and flat normals computed a bounded
   * chunk per step (same arithmetic as `computeVertexNormals`, bit for bit).
   */
  *geometrySteps(): KitSteps<Geo> {
    const CH = 60_000;
    const n = this.pos.length;
    const pos = new Float32Array(n);
    const col = new Float32Array(this.col.length);
    for (let i = 0; i < n; i += CH) {
      const e = Math.min(n, i + CH);
      for (let k = i; k < e; k += 1) {
        pos[k] = this.pos[k];
        col[k] = this.col[k];
      }
      yield;
    }
    // Flush faces between parts (positions only: normals follow).
    const tmp = new THREE.BufferGeometry();
    tmp.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    tmp.setAttribute("color", new THREE.BufferAttribute(col, 3));
    yield* resolveFlushSteps(tmp, this.ranges());
    const nrm = new Float32Array(n);
    yield* flatNormalsSteps(pos, nrm);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
    g.computeBoundingSphere();
    return g;
  }
  geometry(): Geo {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    resolveFlush(g, this.ranges());
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** Wrap a root into a KitBuild with stats + disposal (shared materials are left alone). */
export function kitOf(root: THREE.Object3D, update?: KitBuild["update"], owned: { dispose(): void }[] = []): KitBuild {
  return {
    object: root,
    update,
    dispose: () => {
      root.removeFromParent();
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && !m.geometry.userData.shared) m.geometry.dispose();
        if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
      });
      for (const d of owned) d.dispose();
    },
    stats: measure(root),
  };
}

/** Tiny deterministic hash noise in [-1, 1]. */
export function hashN(a: number, b: number) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** A cottage (structures' house) with the floor at the highest ground under it, front facing yaw (+Z rotated). */
export function cottage(
  b: Builder,
  heightAt: (x: number, z: number) => number,
  x: number,
  z: number,
  yaw: number,
  opts: Partial<HouseSpec> & { w: number; d: number; seed: number; name?: string },
) {
  const spec: HouseSpec = {
    floors: 2,
    extra: 0.4,
    wall: "#f1e6cf",
    trim: "#ffffff",
    roof: ["#b4553a", "#9c4630"],
    shutter: "#3f7f8f",
    roofType: "gable",
    shop: null,
    balcony: false,
    flowers: 0.5,
    chimney: 1,
    doorX: 0,
    ...opts,
  };
  let hi = -Infinity;
  let lo = Infinity;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const [u, v] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
    [0, 0],
  ]) {
    const lx = (u * spec.w) / 2;
    const lz = (v * spec.d) / 2;
    const h = heightAt(x + lx * c + lz * s, z - lx * s + lz * c);
    hi = Math.max(hi, h);
    lo = Math.min(lo, h);
  }
  const y = hi + 0.25;
  const { geo } = houseGeometry(spec, y - lo + 0.4);
  b.vc(placed(geo, x, y, z, yaw));
  registerBuilding({ name: opts.name ?? "cottage", x, z, w: spec.w, d: spec.d, yaw, floor: y });
  return y;
}
