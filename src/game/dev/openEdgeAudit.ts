import * as THREE from "three";
import type { World } from "../world/island";
import { mainlandKitFactories } from "../render/mainlandKits";
import { roadDistanceOf } from "../render/roadClearance";
import { isSteps } from "../render/mainland/steps";
import { createMainlandScatter } from "../render/workers/mainlandScatter";
import { openEdges } from "../render/mainland/solid";
import type { KitBuild } from "../render/mainland/types";

/**
 * Dev / test inspection for "exposed internal faces": builds the given kits
 * and lists the open edges (render/mainland/solid.ts `openEdges`) a rider can
 * see from the road — within `reach` m of any road's edge, between `below` m
 * under and `above` m over its surface — on walls (faces within ~45° of
 * vertical: a wall, kerb or parapet face that stops in mid air shows its
 * hollow inside). Ignored: the open bottom of something standing on a
 * surface (a horizontal open edge with its face above it), edges shorter
 * than `minLen` (the ends of thin rails / bars), and flat decals: a one-sided
 * sheet lying within `decal` m in front of a parallel face of the same mesh
 * (lettering on a name board, a painted stripe) has no inside to show.
 */

export type OpenEdgeHit = { kit: string; mesh: string; x: number; y: number; z: number; len: number; road: string; lat: number; dy: number };

const CELL = 8;

function roadSamples(world: World) {
  const grid = new Map<string, { id: string; x: number; y: number; z: number; tx: number; tz: number; half: number }[]>();
  for (const e of world.roads.edges) {
    const L = e.line;
    for (let i = 0; i < L.count; i += 1) {
      const k = `${Math.floor(L.xs[i] / CELL)},${Math.floor(L.zs[i] / CELL)}`;
      const r = { id: e.id, x: L.xs[i], y: L.ys[i], z: L.zs[i], tx: L.txs[i], tz: L.tzs[i], half: e.style.half };
      const list = grid.get(k);
      if (list) list.push(r);
      else grid.set(k, [r]);
    }
  }
  return grid;
}

export function openEdgeAudit(world: World, kitIds: RegExp, opts: { reach?: number; below?: number; above?: number; minLen?: number; decal?: number } = {}) {
  const reach = opts.reach ?? 4;
  const below = opts.below ?? 0.4;
  const above = opts.above ?? 2.5;
  const minLen = opts.minLen ?? 0.12;
  const decal = opts.decal ?? 0.1;
  const ray = new THREE.Raycaster();
  const grid = roadSamples(world);
  const near = (x: number, y: number, z: number) => {
    const ci = Math.floor(x / CELL);
    const cj = Math.floor(z / CELL);
    let best: { road: string; lat: number; dy: number } | null = null;
    for (let i = -1; i <= 1; i += 1)
      for (let j = -1; j <= 1; j += 1)
        for (const r of grid.get(`${ci + i},${cj + j}`) ?? []) {
          const dx = x - r.x;
          const dz = z - r.z;
          if (Math.abs(dx * r.tx + dz * r.tz) > 1.6) continue;
          const lat = Math.abs(dx * -r.tz + dz * r.tx);
          const dy = y - r.y;
          if (lat > r.half + reach || dy < -below || dy > above) continue;
          if (!best || lat < best.lat) best = { road: r.id, lat, dy };
        }
    return best;
  };
  const scatter = createMainlandScatter(world, {});
  const roadDistance = roadDistanceOf(world);
  const hits: OpenEdgeHit[] = [];
  let kits = 0;
  for (const f of mainlandKitFactories(world).filter((k) => kitIds.test(k.id))) {
    kits += 1;
    let k = f.build({ heightAt: scatter.surface, roadDistance, seed: 1 });
    if (isSteps(k)) {
      const steps = k;
      for (;;) {
        const r = steps.next();
        if (r.done) {
          k = r.value as KitBuild;
          break;
        }
      }
    }
    const kit = k as KitBuild;
    kit.object.updateMatrixWorld(true);
    kit.object.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh || mesh.userData.auditSkip) return;
      const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      const probe = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      /** A face of this mesh parallel to (n) within `decal` m behind point p: the sheet at p is a decal on it. */
      const backed = (p: THREE.Vector3, n: THREE.Vector3) => {
        ray.set(p.clone().addScaledVector(n, 0.002), n.clone().negate());
        ray.near = 0.004;
        ray.far = decal + 0.002;
        return ray.intersectObject(probe, false).some((h) => h.face && h.face.normal.dot(n) > 0.95);
      };
      for (const e of openEdges(g)) {
        const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y, e.b.z - e.a.z);
        if (len < minLen) continue;
        const m = { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2, z: (e.a.z + e.b.z) / 2 };
        // Face normal of the open edge's triangle: only walls count.
        const u = { x: e.b.x - e.a.x, y: e.b.y - e.a.y, z: e.b.z - e.a.z };
        const w = { x: e.c.x - e.a.x, y: e.c.y - e.a.y, z: e.c.z - e.a.z };
        const nx = u.y * w.z - u.z * w.y;
        const ny = u.z * w.x - u.x * w.z;
        const nz = u.x * w.y - u.y * w.x;
        if (Math.abs(ny) > 0.7 * Math.hypot(nx, ny, nz)) continue;
        const at = near(m.x, m.y, m.z);
        if (!at) continue;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const cen = new THREE.Vector3((e.a.x + e.b.x + e.c.x) / 3, (e.a.y + e.b.y + e.c.y) / 3, (e.a.z + e.b.z + e.c.z) / 3);
        if (backed(cen, new THREE.Vector3(nx / nl, ny / nl, nz / nl))) continue;
        // Near-horizontal (a footing follows sloping ground: up to ~11°).
        if (Math.abs(e.b.y - e.a.y) < 0.2 * len) {
          // An open bottom (the face rises from the edge) stands on something: not a hole.
          const rises = e.c.y > m.y + 0.01;
          // A face rising to the road surface (an abutment / deck end under the tarmac's edge) meets it.
          if (!rises && Math.abs(at.dy) < 0.05) continue;
          if (rises) continue;
        }
        hits.push({ kit: f.id, mesh: mesh.name || mesh.parent?.name || "?", x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 100) / 100, z: Math.round(m.z * 10) / 10, len: Math.round(len * 100) / 100, road: at.road, lat: Math.round(at.lat * 100) / 100, dy: Math.round(at.dy * 100) / 100 });
      }
      g.dispose();
    });
    kit.dispose();
  }
  return { kits, hits };
}
