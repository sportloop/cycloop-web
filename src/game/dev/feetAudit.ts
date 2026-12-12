import * as THREE from "three";
import { getWorld } from "../world/island";
import { walkableOf } from "../render/walkable";

/**
 * Dev-only: everything instanced in the live scene round a point (people,
 * barriers, bales, furniture, trees, props) measured against the ground it
 * stands on. Each instance's foot is the bottom of its geometry's box; where
 * that foot is within half a metre of `walkableOf(world).topAt` it is
 * standing there, and must stand *on* it (±3 cm: no buried ankles, no
 * hovering), and nothing stands on a ridden / driven carriageway.
 * `await __cycloopFeet()` in the console of /ride (dev).
 */

export type FeetHit = { mesh: string; kind: "buried" | "floating" | "on-road"; n: number; worst: number; x: number; z: number };

const TOL = 0.03;
const NEAR = 0.5;

export function auditFeet(scene: THREE.Object3D, at: { x: number; z: number }, radius = 300, opts: { tol?: number; skip?: RegExp } = {}) {
  const world = getWorld();
  const walk = walkableOf(world);
  const tol = opts.tol ?? TOL;
  const skip = opts.skip ?? /rider|bike|bot|traffic|car|bus|tram|train|cloud|bird|water|sky|marker|audit/i;
  const hits = new Map<string, FeetHit>();
  const m = new THREE.Matrix4();
  const foot = new THREE.Vector3();
  const head = new THREE.Vector3();
  let checked = 0;
  const by: Record<string, number> = {};
  scene.updateMatrixWorld(true);
  const add = (mesh: string, kind: FeetHit["kind"], d: number, x: number, z: number) => {
    const k = `${mesh}|${kind}`;
    const h = hits.get(k);
    if (!h) hits.set(k, { mesh, kind, n: 1, worst: d, x: Math.round(x), z: Math.round(z) });
    else {
      h.n += 1;
      if (Math.abs(d) > Math.abs(h.worst)) {
        h.worst = d;
        h.x = Math.round(x);
        h.z = Math.round(z);
      }
    }
  };
  scene.traverse((o) => {
    const inst = o as THREE.InstancedMesh;
    if (!inst.isInstancedMesh || !o.visible) return;
    const name = o.name || o.parent?.name || (Array.isArray(inst.material) ? "" : inst.material.name) || `?${o.parent?.parent?.name ?? ""}:${inst.geometry.attributes.position?.count ?? 0}`;
    if (skip.test(name)) return;
    const g = inst.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox!;
    if (!Number.isFinite(bb.min.y)) return;
    // People (the crowd shader's geometry) stand on their origin; a held flag hangs below and aside in the bind pose.
    const person = !!g.attributes.aAnim;
    const cx = person ? 0 : (bb.min.x + bb.max.x) / 2;
    const cz = person ? 0 : (bb.min.z + bb.max.z) / 2;
    const footY = typeof g.userData.footY === "number" ? g.userData.footY : person ? 0 : bb.min.y;
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, m);
      m.premultiply(inst.matrixWorld);
      foot.set(cx, footY, cz).applyMatrix4(m);
      if ((foot.x - at.x) ** 2 + (foot.z - at.z) ** 2 > radius * radius) continue;
      head.set(cx, bb.max.y, cz).applyMatrix4(m);
      // Standing things only (not flat decals, not hidden zero-scale slots).
      if (head.y - foot.y < 0.25) continue;
      const kind = walk.kindAt(foot.x, foot.z);
      const top = walk.topAt(foot.x, foot.z);
      const d = foot.y - top;
      if (Math.abs(d) > NEAR) continue;
      checked += 1;
      by[name] = (by[name] ?? 0) + 1;
      if (kind === "road" && world.traffic.edgeDistance(foot.x, foot.z, 2) < -0.3) add(name, "on-road", d, foot.x, foot.z);
      else if (kind === "hard" && d < -tol) add(name, "buried", d, foot.x, foot.z);
      else if (kind === "hard" && d > tol && d < 0.3) add(name, "floating", d, foot.x, foot.z);
    }
  });
  return { checked, by, hits: [...hits.values()].sort((p, q) => q.n - p.n) };
}
