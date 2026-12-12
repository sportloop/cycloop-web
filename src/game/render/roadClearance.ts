import * as THREE from "three";
import type { World } from "../world/island";
import { ROAD_WIDTH } from "../world/island";
import { isSteps, type KitSteps } from "./mainland/steps";
import type { KitBuild } from "./mainland/types";

/**
 * Keeping scenery off the roads. Kits are placed from their own spec and
 * don't know which other roads pass by, so a bridge's parapet would run
 * across the mouth of a junction and a village's house stand on a lane that
 * was added later. `roadDistanceOf` tells a kit how far any road is;
 * `trimmed` cuts strips (railings, parapets, pavements, fences, quays) where
 * a road runs through them. `game/dev/worldAudit.ts` measures the result.
 */

/** Distance (m) from a point to the edge of the nearest road of any kind (negative on it; ≥ `max` beyond reach). */
export function roadDistanceOf(world: World, max = 40) {
  return (x: number, z: number) => {
    const d = world.traffic.edgeDistance(x, z, max);
    const loop = world.route.nearest(x, z, ROAD_WIDTH / 2 + max);
    return Math.min(d, loop ? loop.distance - ROAD_WIDTH / 2 : max, max);
  };
}

/** Level of the road surface at (x, z) (the highest road whose paved width covers it), else null — zebras, kerbs. */
export function roadSurfaceOf(world: World) {
  return (x: number, z: number): number | null => {
    let y: number | null = null;
    for (const r of world.traffic.roadsNear(x, z, 0.5)) {
      if (r.edge > 0.5) continue;
      const L = world.roads.edge(r.id)?.line;
      if (!L) continue;
      const i = Math.min(L.count - 1, Math.max(0, Math.round(r.s / L.step)));
      if (y === null || L.ys[i] > y) y = L.ys[i];
    }
    return y;
  };
}

/** Space over the tarmac that must stay clear (m above the surface), and how far inside the paved edge it starts. */
const LOW = 0.1;
const HIGH = 3;
const INSET = 0.1;

function inEnvelope(world: World, x: number, y: number, z: number) {
  if (world.traffic.edgeDistance(x, z, 2) > -INSET) return false;
  for (const r of world.traffic.roadsNear(x, z, 0)) {
    if (r.edge > -INSET) continue;
    const L = world.roads.edge(r.id)?.line;
    if (!L) continue;
    const i = Math.min(L.count - 1, Math.max(0, Math.round(r.s / L.step)));
    const dy = y - L.ys[i];
    if (dy > LOW && dy < HIGH) return true;
  }
  return false;
}

/** Drop a kit's triangles that stand in a road (sliced). */
export function* trimToRoads(world: World, root: THREE.Object3D): KitSteps<void> {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && m.geometry.attributes.position) meshes.push(m);
  });
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let t0 = performance.now();
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const pos = g.attributes.position as THREE.BufferAttribute;
    const n = g.index ? g.index.count : pos.count;
    const keep: number[] = [];
    let cut = false;
    for (let t = 0; t + 2 < n; t += 3) {
      const ids = g.index ? [g.index.getX(t), g.index.getX(t + 1), g.index.getX(t + 2)] : [t, t + 1, t + 2];
      a.fromBufferAttribute(pos, ids[0]).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(pos, ids[1]).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(pos, ids[2]).applyMatrix4(mesh.matrixWorld);
      const cx = (a.x + b.x + c.x) / 3;
      const cz = (a.z + b.z + c.z) / 3;
      const r = Math.sqrt(Math.max((a.x - cx) ** 2 + (a.z - cz) ** 2, (b.x - cx) ** 2 + (b.z - cz) ** 2, (c.x - cx) ** 2 + (c.z - cz) ** 2));
      let bad = false;
      if (world.traffic.edgeDistance(cx, cz, r + 1) < r) {
        const k = Math.min(16, Math.max(1, Math.ceil((r * 2) / 0.8)));
        for (let i = 0; i <= k && !bad; i += 1)
          for (let j = 0; j <= k - i && !bad; j += 1) {
            const u = i / k;
            const w = j / k;
            bad = inEnvelope(world, a.x + (b.x - a.x) * u + (c.x - a.x) * w, a.y + (b.y - a.y) * u + (c.y - a.y) * w, a.z + (b.z - a.z) * u + (c.z - a.z) * w);
          }
      }
      if (bad) cut = true;
      else keep.push(ids[0], ids[1], ids[2]);
      if (performance.now() - t0 > 2) {
        yield;
        t0 = performance.now();
      }
    }
    if (cut) g.setIndex(keep);
  }
}

/** Instanced things that may stand on a carriageway (vehicles, by name; or flagged `userData.onRoad`). */
const ROAD_USERS = /car|bus|tram|train|van|truck|bike|rider|traffic|marking|zebra|stud/i;

/**
 * The last guard: hide any instance (a tree, prop, person, piece of
 * furniture) whose foot stands on a ridden or driven carriageway — on the
 * paved width (0.3 m inside its edge) at the road's level. Placers keep off
 * roads by their own rules; this catches what they missed, and
 * `game/dev/worldAudit.ts` / `feetAudit.ts` report what is left (sliced).
 */
export function* offRoadInstances(world: World, root: THREE.Object3D): KitSteps<number> {
  root.updateMatrixWorld(true);
  const list: THREE.InstancedMesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.InstancedMesh;
    if (m.isInstancedMesh && !m.userData.onRoad && !ROAD_USERS.test(m.name || m.parent?.name || "")) list.push(m);
  });
  const m4 = new THREE.Matrix4();
  const foot = new THREE.Vector3();
  const head = new THREE.Vector3();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  let hidden = 0;
  let t0 = performance.now();
  for (const inst of list) {
    const g = inst.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox!;
    if (!Number.isFinite(bb.min.y)) continue;
    const person = !!g.attributes.aAnim;
    const cx = person ? 0 : (bb.min.x + bb.max.x) / 2;
    const cz = person ? 0 : (bb.min.z + bb.max.z) / 2;
    const fy = person ? 0 : bb.min.y;
    let cut = false;
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, m4);
      m4.premultiply(inst.matrixWorld);
      foot.set(cx, fy, cz).applyMatrix4(m4);
      if (world.traffic.edgeDistance(foot.x, foot.z, 2) > -0.3) continue;
      head.set(cx, bb.max.y, cz).applyMatrix4(m4);
      if (head.y - foot.y < 0.25) continue;
      for (const r of world.traffic.roadsNear(foot.x, foot.z, 0)) {
        if (r.edge > -0.3) continue;
        const L = world.roads.edge(r.id)?.line;
        if (!L) continue;
        const y = L.ys[Math.min(L.count - 1, Math.max(0, Math.round(r.s / L.step)))];
        if (Math.abs(foot.y - y) < 0.4) {
          // (Instance matrices are local to the mesh: hide it in place.)
          inst.setMatrixAt(i, zero);
          cut = true;
          hidden += 1;
          break;
        }
      }
      if (performance.now() - t0 > 2) {
        yield;
        t0 = performance.now();
      }
    }
    if (cut) {
      inst.instanceMatrix.needsUpdate = true;
      if (process.env.NODE_ENV !== "production") console.warn(`[roadClearance] hid instances of "${inst.name || inst.parent?.name}" standing on a road`);
    }
  }
  return hidden;
}

/** A kit build with every instance that stands on a carriageway hidden (see `offRoadInstances`). */
export function* guarded(world: World, built: KitBuild | KitSteps<KitBuild>): KitSteps<KitBuild> {
  const kit = isSteps(built) ? yield* built : built;
  yield* offRoadInstances(world, kit.object);
  return kit;
}

/** A kit build with its strips cut where roads pass through (see `trimToRoads`). */
export function* trimmed(world: World, built: KitBuild | KitSteps<KitBuild>): KitSteps<KitBuild> {
  const kit = isSteps(built) ? yield* built : built;
  yield* trimToRoads(world, kit.object);
  return kit;
}
