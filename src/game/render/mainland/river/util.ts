import * as THREE from "three";
import { createRng } from "../../../core/math";
import type { PathXZ } from "../types";

/**
 * Shared helpers for the river-valley kit: arc-length path resampling with
 * frames, camera windowing along a path (so 10 km of river only draws what is
 * near the camera), deterministic RNG and small maths.
 */

export { createRng };

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth01 = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/** Smooth 1D value noise in [0, 1] (deterministic). */
export function noise1(x: number, seed = 0) {
  const i = Math.floor(x);
  const f = x - i;
  const h = (n: number) => {
    const s = Math.sin((n + seed * 17.13) * 127.1) * 43758.5453;
    return s - Math.floor(s);
  };
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}

/** Hash of two numbers into [0, 1). */
export function hash2(a: number, b: number) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * A path resampled at a fixed arc-length step. Frames: tangent (tx, tz) and the
 * right-hand normal (rx, rz) = (-tz, tx) — the same convention as render/road.ts.
 */
export type Stations = {
  count: number;
  step: number;
  length: number;
  xs: Float32Array;
  zs: Float32Array;
  /** Path elevations if the input carried `y`, else NaN. */
  ys: Float32Array;
  txs: Float32Array;
  tzs: Float32Array;
};

/**
 * Resample a polyline (Catmull-Rom smoothed through its points) at `step`
 * metres. Keeps optional `y` (interpolated linearly by arc length).
 */
export function resample(path: PathXZ, step: number, smoothCurve = true): Stations {
  if (path.length < 2) throw new Error("river kit: path needs at least 2 points");
  // 1. Densify with a centripetal-ish uniform Catmull-Rom.
  const dense: { x: number; z: number; y: number }[] = [];
  const P = (i: number) => path[clamp(i, 0, path.length - 1)];
  for (let i = 0; i < path.length - 1; i += 1) {
    const p0 = P(i - 1);
    const p1 = P(i);
    const p2 = P(i + 1);
    const p3 = P(i + 2);
    const segLen = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const n = smoothCurve ? Math.max(1, Math.ceil(segLen / Math.max(0.5, step * 0.5))) : 1;
    for (let k = 0; k < n; k += 1) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      const y1 = p1.y ?? NaN;
      const y2 = p2.y ?? NaN;
      dense.push({
        x: smoothCurve ? cr(p0.x, p1.x, p2.x, p3.x) : p1.x + (p2.x - p1.x) * t,
        z: smoothCurve ? cr(p0.z, p1.z, p2.z, p3.z) : p1.z + (p2.z - p1.z) * t,
        y: y1 + (y2 - y1) * t,
      });
    }
  }
  const last = path[path.length - 1];
  dense.push({ x: last.x, z: last.z, y: last.y ?? NaN });

  // 2. Cumulative length.
  const cum = new Float64Array(dense.length);
  for (let i = 1; i < dense.length; i += 1) cum[i] = cum[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z);
  const length = cum[dense.length - 1];
  const count = Math.max(2, Math.round(length / step) + 1);
  const realStep = length / (count - 1);
  const xs = new Float32Array(count);
  const zs = new Float32Array(count);
  const ys = new Float32Array(count);
  let j = 0;
  for (let k = 0; k < count; k += 1) {
    const s = k * realStep;
    while (j < dense.length - 2 && cum[j + 1] < s) j += 1;
    const span = cum[j + 1] - cum[j] || 1;
    const t = clamp((s - cum[j]) / span, 0, 1);
    xs[k] = dense[j].x + (dense[j + 1].x - dense[j].x) * t;
    zs[k] = dense[j].z + (dense[j + 1].z - dense[j].z) * t;
    ys[k] = dense[j].y + (dense[j + 1].y - dense[j].y) * t;
  }
  const txs = new Float32Array(count);
  const tzs = new Float32Array(count);
  for (let k = 0; k < count; k += 1) {
    const a = Math.max(0, k - 1);
    const b = Math.min(count - 1, k + 1);
    const dx = xs[b] - xs[a];
    const dz = zs[b] - zs[a];
    const l = Math.hypot(dx, dz) || 1;
    txs[k] = dx / l;
    tzs[k] = dz / l;
  }
  return { count, step: realStep, length, xs, zs, ys, txs, tzs };
}

/** Interpolated sample at distance `s` along the stations. */
export function sampleAt(st: Stations, s: number) {
  const f = clamp(s / st.step, 0, st.count - 1);
  const i = Math.min(st.count - 2, Math.floor(f));
  const t = f - i;
  const tx = lerp(st.txs[i], st.txs[i + 1], t);
  const tz = lerp(st.tzs[i], st.tzs[i + 1], t);
  const l = Math.hypot(tx, tz) || 1;
  return {
    x: lerp(st.xs[i], st.xs[i + 1], t),
    z: lerp(st.zs[i], st.zs[i + 1], t),
    y: lerp(st.ys[i], st.ys[i + 1], t),
    tx: tx / l,
    tz: tz / l,
    /** right-hand normal */
    rx: -tz / l,
    rz: tx / l,
  };
}

/** Nearest station (distance along + signed lateral offset, + = right). Brute force over a stride. */
export function nearestOnStations(st: Stations, x: number, z: number) {
  let best = Infinity;
  let bi = 0;
  const stride = Math.max(1, Math.floor(st.count / 400));
  for (let i = 0; i < st.count; i += stride) {
    const d = (st.xs[i] - x) ** 2 + (st.zs[i] - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  const lo = Math.max(0, bi - stride);
  const hi = Math.min(st.count - 1, bi + stride);
  for (let i = lo; i <= hi; i += 1) {
    const d = (st.xs[i] - x) ** 2 + (st.zs[i] - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  const lateral = (x - st.xs[bi]) * -st.tzs[bi] + (z - st.zs[bi]) * st.txs[bi];
  const along = (x - st.xs[bi]) * st.txs[bi] + (z - st.zs[bi]) * st.tzs[bi];
  return { s: clamp(bi * st.step + along, 0, st.length), lateral, distance: Math.sqrt(best), index: bi };
}

/**
 * Tracks which stretch of a path is near the camera. `update` returns true when
 * the [s0, s1] window changed (by more than a cell) so callers only touch GPU
 * state occasionally. Empty window = s0 > s1.
 */
export class PathWindow {
  s0 = 1;
  s1 = 0;
  private lastX = Infinity;
  private lastZ = Infinity;
  private stride: number;
  constructor(
    private st: Stations,
    /** Visible radius (m). */
    public radius: number,
    /** Window snapping (m) — keeps updates rare. */
    private snap = 60
  ) {
    this.stride = Math.max(1, Math.round(Math.min(20, radius * 0.1) / st.step));
  }
  update(camera: THREE.Vector3): boolean {
    if ((camera.x - this.lastX) ** 2 + (camera.z - this.lastZ) ** 2 < 25) return false;
    this.lastX = camera.x;
    this.lastZ = camera.z;
    const st = this.st;
    const r2 = (this.radius + this.stride * st.step) ** 2;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < st.count; i += this.stride) {
      const d = (st.xs[i] - camera.x) ** 2 + (st.zs[i] - camera.z) ** 2;
      if (d < r2) {
        const s = i * st.step;
        if (s < lo) lo = s;
        if (s > hi) hi = s;
      }
    }
    let s0 = 1;
    let s1 = 0;
    if (hi >= lo) {
      s0 = Math.max(0, Math.floor((lo - this.radius * 0.25) / this.snap) * this.snap);
      s1 = Math.min(st.length, Math.ceil((hi + this.radius * 0.25) / this.snap) * this.snap);
    }
    if (s0 === this.s0 && s1 === this.s1) return false;
    this.s0 = s0;
    this.s1 = s1;
    return true;
  }
}

/** Lower-bound search on a sorted Float32/number array. */
export function lowerBound(arr: ArrayLike<number>, v: number) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Count triangles of a geometry (indexed or not). */
export function triCount(g: THREE.BufferGeometry) {
  return Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3);
}

/** Local frame placing kit-local (x right, y up, z forward) at an origin with a heading. */
export function frame(originX: number, originZ: number, heading: number) {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return {
    /** local (x, z) → world (x, z). Heading = atan2(dx, dz) of local +z. */
    toWorld(x: number, z: number): [number, number] {
      return [originX + x * c + z * s, originZ - x * s + z * c];
    },
    matrix(y = 0) {
      return new THREE.Matrix4().makeRotationY(heading).setPosition(originX, y, originZ);
    },
  };
}

/** Recursively dispose geometries owned by a kit (materials are shared/cached). */
export function disposeTree(root: THREE.Object3D, extra: { dispose(): void }[] = []) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.geometry && !m.geometry.userData.shared) m.geometry.dispose();
    if ((o as THREE.BatchedMesh).isBatchedMesh) (o as THREE.BatchedMesh).dispose();
  });
  for (const e of extra) e.dispose();
}

/** Count draw calls + triangles of everything under `root` (visible or not). */
export function measure(root: THREE.Object3D) {
  let drawCalls = 0;
  let triangles = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    drawCalls += 1;
    const g = m.geometry;
    const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
    triangles += triCount(g) * inst;
  });
  return { drawCalls, triangles };
}
