import * as THREE from "three";
import { createRng, wrap } from "../../core/math";
import type { Route } from "../../core/route";
import { WORLD_SEED, type World } from "../../world/island";
import type { Centreline, TeeNode } from "../../world/roadNetwork";
import { barrierTexture, coneParts, MARSHAL } from "../traffic/junction";
import { box, merge, type Part } from "../traffic/kit";
import { toonMaterial, toonVertexColors } from "../toon";
import { createFolk, type FolkSpec } from "./folk";
import { CrowdAnim } from "./people";
import { Item } from "./person";

/**
 * Race-day closures where a route passes a T-junction of the road graph
 * (world/roadNetwork.ts `TeeNode`): every arm the route doesn't ride gets a
 * line of cones, ROAD CLOSED boards across it and a marshal facing the
 * riders — the loop past a turn-off, or a side road the route goes by.
 * Built per route (only the followed rider's route is shown, like the rest of
 * the route dressing): three draw calls.
 */

type Arm = { edge: string; s: number; x: number; y: number; z: number; ax: number; az: number; half: number };

function lineAt(line: Centreline, s: number): { x: number; y: number; z: number; tx: number; tz: number } {
  const L = line.closed ? line.count * line.step : (line.count - 1) * line.step;
  const f = (line.closed ? wrap(s, L) : Math.max(0, Math.min(L, s))) / line.step;
  const i = Math.min(Math.floor(f), line.closed ? line.count - 1 : line.count - 2);
  const n = line.closed ? (i + 1) % line.count : i + 1;
  const t = f - i;
  const lerp = (a: ArrayLike<number>) => a[i] + (a[n] - a[i]) * t;
  const tx = lerp(line.txs);
  const tz = lerp(line.tzs);
  const l = Math.hypot(tx, tz) || 1;
  return { x: lerp(line.xs), y: lerp(line.ys), z: lerp(line.zs), tx: tx / l, tz: tz / l };
}

/** The three arms of a tee, each a little way out from the mouth, pointing away from the junction. */
function armsOf(t: TeeNode): Arm[] {
  const out: Arm[] = [];
  const p = t.parent;
  const reach = t.wTop + t.radius + 7;
  for (const dir of [-1, 1]) {
    const s = t.sParent + dir * reach;
    const q = lineAt(p.line, s);
    out.push({ edge: p.id, s: p.line.closed ? wrap(s, p.line.length) : s, x: q.x, y: q.y, z: q.z, ax: q.tx * dir, az: q.tz * dir, half: p.style.half });
  }
  const b = t.branch;
  const L = b.line.length;
  const sb = t.attach === "start" ? t.sMouth + 9 : L - t.sMouth - 9;
  const q = lineAt(b.line, sb);
  const away = t.attach === "start" ? 1 : -1;
  out.push({ edge: b.id, s: sb, x: q.x, y: q.y, z: q.z, ax: q.tx * away, az: q.tz * away, half: b.style.half });
  return out;
}

function place(part: Part, x: number, y: number, z: number, dx: number, dz: number) {
  const m = new THREE.Matrix4().makeRotationY(Math.atan2(dx, dz));
  m.setPosition(x, y, z);
  part.applyMatrix4(m);
  return part;
}

export function createRouteClosures(world: World, route: Route): THREE.Object3D | null {
  const closed: Arm[] = [];
  for (const t of world.roads.tees) {
    const arms = armsOf(t);
    const ridden = arms.map((a) => world.rides(route.id, a.edge, a.s));
    if (!ridden.some(Boolean)) continue; // the route doesn't come through here
    arms.forEach((a, k) => {
      if (!ridden[k]) closed.push(a);
    });
  }
  if (!closed.length) return null;

  const solid: Part[] = [];
  const boards: Part[] = [];
  const marshals: FolkSpec[] = [];
  const cone = coneParts();
  for (const a of closed) {
    // Right of the arm's outward direction; boards face back towards the junction.
    const rx = -a.az;
    const rz = a.ax;
    const fx = -a.ax;
    const fz = -a.az;
    const span = a.half * 2 - 0.4;
    const n = span > 6 ? 2 : 1;
    const w = span / n;
    for (let k = 0; k < n; k += 1) {
      const l = -span / 2 + w * (k + 0.5);
      const bx = a.x + rx * l;
      const bz = a.z + rz * l;
      for (const e of [-w / 2 + 0.2, w / 2 - 0.2]) {
        for (const f of [-1, 1]) {
          const leg = box(0.08, 1.25, 0.08, 0, 0.6, 0, "#f4f4f4");
          leg.rotateX(f * 0.25);
          solid.push(place(leg, bx + rx * e, a.y + 0.06, bz + rz * e, fx, fz));
        }
      }
      const board = new THREE.BoxGeometry(w - 0.1, (w - 0.1) / 4, 0.06);
      board.translate(0, 0.72 + (w - 0.1) / 8, 0);
      boards.push(place(board as Part, bx, a.y + 0.06, bz, fx, fz));
    }
    // Cone line in front of the boards.
    for (let l = -a.half + 0.5; l <= a.half - 0.5 + 1e-6; l += 1.3) {
      for (const c of cone) {
        const g = c.clone();
        g.translate(a.x + fx * 1.6 + rx * l, a.y + 0.06, a.z + fz * 1.6 + rz * l);
        solid.push(g);
      }
    }
    // Marshal on the verge beside the boards, facing the junction.
    const side = (Math.round(a.s) % 2) * 2 - 1;
    const mx = a.x + fx * 0.8 + rx * side * (a.half + 1.1);
    const mz = a.z + fz * 0.8 + rz * side * (a.half + 1.1);
    marshals.push({ x: mx, y: Math.max(world.heightAt(mx, mz), a.y - 0.3) + 0.06, z: mz, yaw: Math.atan2(fx, fz), anim: CrowdAnim.Marshal, item: Item.Flag, dress: MARSHAL });
  }

  const root = new THREE.Group();
  root.name = `closures:${route.id}`;
  const solidMesh = new THREE.Mesh(merge(solid), toonVertexColors({ thickness: 0.003 }));
  solidMesh.castShadow = true;
  root.add(solidMesh);
  const boardMesh = new THREE.Mesh(merge(boards), toonMaterial({ map: barrierTexture() }, { thickness: 0.003 }));
  boardMesh.castShadow = true;
  root.add(boardMesh);
  root.add(createFolk(marshals, createRng(WORLD_SEED + 4870)));
  return root;
}
