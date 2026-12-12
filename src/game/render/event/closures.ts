import * as THREE from "three";
import type { World } from "../../world/island";
import { planClosures } from "../../world/closures";
import { barrierTexture, coneParts } from "../traffic/junction";
import { box, merge, type Part } from "../traffic/kit";
import { toonMaterial, toonVertexColors } from "../toon";

/**
 * ROAD CLOSED barriers across dead-end stubs no route can ride
 * (world/closures.ts `planClosures`): static scenery, the same whatever
 * route is followed, never on a rideable road. Two draw calls.
 */

function place(part: Part, x: number, y: number, z: number, dx: number, dz: number) {
  const m = new THREE.Matrix4().makeRotationY(Math.atan2(dx, dz));
  m.setPosition(x, y, z);
  part.applyMatrix4(m);
  return part;
}

export function createStaticClosures(world: World): THREE.Object3D | null {
  const closed = planClosures(world);
  if (!closed.length) return null;

  const solid: Part[] = [];
  const boards: Part[] = [];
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
  }

  const root = new THREE.Group();
  root.name = "road-closures";
  const solidMesh = new THREE.Mesh(merge(solid), toonVertexColors({ thickness: 0.003 }));
  solidMesh.castShadow = true;
  root.add(solidMesh);
  const boardMesh = new THREE.Mesh(merge(boards), toonMaterial({ map: barrierTexture() }, { thickness: 0.003 }));
  boardMesh.castShadow = true;
  root.add(boardMesh);
  return root;
}
