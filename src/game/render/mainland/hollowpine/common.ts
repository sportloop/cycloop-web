import * as THREE from "three";
import type { World } from "../../../world/island";
import { paintBy, type Geo } from "../../props/countryside-geo";
import { pbox, prod } from "../../props/kit";

/**
 * Shared bits for the Hollowpine dressing kits: a seeded RNG, yaw placement,
 * timber / log parts and nearest-road lookups over a few edges.
 */

export type XZ = readonly [number, number];

/** Small deterministic RNG (mulberry32). */
export function rngOf(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Yaw about Y, then translate (in place). */
export function put(g: Geo, x: number, y: number, z: number, yaw = 0): Geo {
  if (yaw) g.rotateY(yaw);
  g.translate(x, y, z);
  return g;
}

/** Yaw turning local +Z onto (dx, dz). */
export const yawTo = (dx: number, dz: number) => Math.atan2(dx, dz);

export const BARK = "#6a4a30";
export const CUT = "#dcb57c";

/** A log lying along local X (centred, axis at y = r): bark with pale cut ends. */
export function logGeo(len: number, r: number, seg = 7): Geo {
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1);
  g.rotateZ(Math.PI / 2);
  g.translate(0, r, 0);
  return paintBy(g, (_p, n, out) => {
    out.set(Math.abs(n.x) > 0.9 ? CUT : BARK);
  });
}

/** A pile of logs along local X: `rows` layers, each one log fewer (a pyramid), bottom on y = 0. */
export function logPile(len: number, r: number, base: number, rows: number, rng: () => number): Geo[] {
  const out: Geo[] = [];
  for (let row = 0; row < rows; row += 1) {
    const n = base - row;
    if (n <= 0) break;
    for (let i = 0; i < n; i += 1) {
      const rr = r * (0.85 + rng() * 0.3);
      const z = (i - (n - 1) / 2) * r * 2.02;
      const y = row * r * 1.75;
      const l = len * (0.92 + rng() * 0.16);
      out.push(put(logGeo(l, rr), (rng() - 0.5) * 0.5, y, z));
    }
  }
  // Two stakes holding the pile.
  const h = rows * r * 1.75 + r;
  for (const s of [-1, 1]) {
    const z = s * (base * r + 0.15);
    out.push(prod(new THREE.Vector3(-len * 0.3, 0, z), new THREE.Vector3(-len * 0.3, h, z), 0.07, "#5a3e27", 5));
    out.push(prod(new THREE.Vector3(len * 0.3, 0, z), new THREE.Vector3(len * 0.3, h, z), 0.07, "#5a3e27", 5));
  }
  return out;
}

/** A plank stack along local X. */
export function plankStack(len: number, w: number, layers: number): Geo[] {
  const out: Geo[] = [];
  for (let k = 0; k < layers; k += 1) {
    out.push(pbox(len, 0.12, w, k % 2 ? "#d7b27a" : "#c9a06a", 0, 0.18 + k * 0.17, 0));
    if (k % 3 === 0) for (const x of [-len * 0.4, 0, len * 0.4]) out.push(pbox(0.1, 0.05, w + 0.1, "#7d5a3a", x, 0.13 + k * 0.17, 0));
  }
  out.push(pbox(len * 0.95, 0.15, w * 0.9, "#6e5a44", 0, 0, 0));
  return out;
}

/** Nearest sample on the given edges to (x, z): point, unit tangent, distance and edge id. */
export function nearestOnEdges(world: World, ids: readonly string[], x: number, z: number) {
  let best = { d: Infinity, x: 0, y: 0, z: 0, tx: 1, tz: 0, id: "", s: 0 };
  for (const id of ids) {
    const e = world.roads.edges.find((r) => r.id === id);
    if (!e) continue;
    const L = e.line;
    for (let i = 0; i < L.count; i += 1) {
      const d = Math.hypot(L.xs[i] - x, L.zs[i] - z);
      if (d < best.d) best = { d, x: L.xs[i], y: L.ys[i], z: L.zs[i], tx: L.txs[i], tz: L.tzs[i], id, s: i * L.step };
    }
  }
  return best;
}

/** Highest / lowest terrain under a yawed w × d rectangle. */
export function footprint(heightAt: (x: number, z: number) => number, x: number, z: number, w: number, d: number, yaw: number) {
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

/** Polyline length + point at arc length. */
export function polyAt(pts: readonly XZ[], s: number) {
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const L = Math.hypot(bx - ax, bz - az);
    if (s <= acc + L || i + 2 === pts.length) {
      const t = Math.max(0, Math.min(1, (s - acc) / (L || 1)));
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, tx: (bx - ax) / (L || 1), tz: (bz - az) / (L || 1) };
    }
    acc += L;
  }
  const [x, z] = pts[pts.length - 1];
  return { x, z, tx: 1, tz: 0 };
}
export function polyLength(pts: readonly XZ[]) {
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i += 1) acc += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  return acc;
}
