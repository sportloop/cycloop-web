import * as THREE from "three";
import type { World } from "../../../world/island";
import { paint, textGeometry, textWidth, type Geo } from "../../props/countryside-geo";
import { pbox, pcyl } from "../../props/kit";
import { Builder, edgeFrames, kitOf } from "../features/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { put, type XZ } from "./common";

/**
 * Hollowpine's forest signage: timber fingerposts at the junctions (an arm
 * per destination, pointing down the road that leads there), "HOLLOWPINE"
 * gateway boards on the village approaches and route boards at the start of
 * each Hollowpine route. Stroke-font lettering (no textures), one merged mesh.
 */

export type Fingerpost = { at: XZ; arms: { label: string; to: XZ }[] };
/** A board on two posts beside an edge, `s` m along it (negative: from its end), right (1) / left (-1). */
export type RouteBoard = { edge: string; s: number; side: 1 | -1; lines: string[] };

export type SignageSpec = {
  world: World;
  posts: Fingerpost[];
  boards: RouteBoard[];
  roadDist: (x: number, z: number) => number;
};

const WOOD = "#6b4529";
const POST = "#4f3420";
const INK = "#f3e6c4";
const CAP = 0.26;

/** Unit bearings of road arms leaving a junction (samples 26–34 m out on any edge). */
function roadArms(world: World, x: number, z: number) {
  const out: number[] = [];
  for (const e of world.roads.edges) {
    const L = e.line;
    for (let i = 0; i < L.count; i += 1) {
      const d = Math.hypot(L.xs[i] - x, L.zs[i] - z);
      if (d > 26 && d < 34) out.push(Math.atan2(L.zs[i] - z, L.xs[i] - x));
    }
  }
  return out;
}

const angDiff = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** A pointed arm board along local +X from the post, lettered on both faces. */
function arm(label: string): Geo[] {
  const len = textWidth(label, CAP) + 0.9;
  const parts: Geo[] = [];
  const shape = new THREE.Shape([new THREE.Vector2(0, -0.22), new THREE.Vector2(len - 0.35, -0.22), new THREE.Vector2(len, 0), new THREE.Vector2(len - 0.35, 0.22), new THREE.Vector2(0, 0.22)]);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: false });
  g.translate(0.12, 0, -0.03);
  parts.push(paint(g, WOOD));
  const cx = 0.12 + (len - 0.35) / 2;
  parts.push(put(textGeometry(label, CAP, INK), cx, -CAP / 2, 0.035));
  parts.push(put(textGeometry(label, CAP, INK), 0, -CAP / 2, 0, Math.PI).translate(cx, 0, -0.035));
  return parts;
}

export function* signageSteps(ctx: SiteContext, spec: SignageSpec): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = "hollowpine-signage";
  const b = new Builder();

  for (const fp of spec.posts) {
    const [jx, jz] = fp.at;
    // Post on the corner most clear of the roads.
    let best = { x: jx + 9, z: jz, d: -Infinity };
    for (let k = 0; k < 16; k += 1) {
      const a = (k / 16) * Math.PI * 2;
      const x = jx + Math.cos(a) * 10;
      const z = jz + Math.sin(a) * 10;
      const d = Math.min(spec.roadDist(x, z), 6);
      if (d > best.d + 0.01) best = { x, z, d };
    }
    if (best.d < 1.5) continue;
    const gy = ctx.heightAt(best.x, best.z);
    const h = 2.4 + fp.arms.length * 0.5;
    b.vc(pcyl(0.09, 0.11, h, POST, best.x, gy - 0.3, best.z, 6));
    b.vc(put(pbox(0.3, 0.12, 0.3, POST, 0, 0, 0), best.x, gy + h - 0.3, best.z));
    const arms = roadArms(spec.world, jx, jz);
    fp.arms.forEach((a, i) => {
      let bearing = Math.atan2(a.to[1] - jz, a.to[0] - jx);
      let nearest = Infinity;
      for (const r of arms) {
        const d = angDiff(r, bearing);
        if (d < nearest && d < 1.2) {
          nearest = d;
          bearing = r;
        }
      }
      // Local +X → (cos θ, -sin θ): θ = -bearing (bearing measured x → z).
      for (const p of arm(a.label)) b.vc(put(p, best.x, gy + h - 0.6 - i * 0.5, best.z, -bearing));
    });
  }

  for (const bd of spec.boards) {
    const fr = edgeFrames(spec.world, bd.edge, 0, Infinity, 2);
    if (!fr.length) continue;
    const s = bd.s >= 0 ? bd.s : fr[fr.length - 1].s + bd.s;
    const p = fr.reduce((q, f) => (Math.abs(f.s - s) < Math.abs(q.s - s) ? f : q), fr[0]);
    let off = 5;
    let x = p.x + p.rx * bd.side * off;
    let z = p.z + p.rz * bd.side * off;
    while (spec.roadDist(x, z) < 2.2 && off < 14) {
      off += 1;
      x = p.x + p.rx * bd.side * off;
      z = p.z + p.rz * bd.side * off;
    }
    const gy = ctx.heightAt(x, z);
    const cap = 0.42;
    const w = Math.max(...bd.lines.map((l) => textWidth(l, cap))) + 1.2;
    const hh = bd.lines.length * cap * 1.9 + 0.5;
    const parts: Geo[] = [];
    for (const sx of [-w / 2 + 0.2, w / 2 - 0.2]) parts.push(pcyl(0.12, 0.14, 2.0 + hh + 0.7, POST, sx, -0.4, 0, 6));
    parts.push(pbox(w, hh, 0.1, WOOD, 0, 1.6, 0));
    parts.push(pbox(w + 0.3, 0.1, 0.16, POST, 0, 1.55, 0), pbox(w + 0.3, 0.1, 0.16, POST, 0, 1.6 + hh, 0));
    // Little roof.
    for (const s2 of [-1, 1]) {
      const r = new THREE.BoxGeometry(w + 0.8, 0.08, 0.6);
      r.rotateX(s2 * 0.5);
      parts.push(put(paint(r, "#3f3a36"), 0, 1.6 + hh + 0.5, s2 * 0.25));
    }
    bd.lines.forEach((l, i) => {
      const y = 1.6 + hh - 0.35 - (i + 1) * cap * 1.9 + cap * 0.5;
      parts.push(put(textGeometry(l, cap, INK), 0, y, 0.06));
      parts.push(put(textGeometry(l, cap, INK), 0, y, -0.06, Math.PI));
    });
    // Face the oncoming rider: front (+Z) towards the road, angled a little back along it.
    const yaw = Math.atan2(-p.rx * bd.side, -p.rz * bd.side) - bd.side * 0.5;
    for (const g of parts) b.vc(put(g, x, gy, z, yaw));
  }
  yield;
  yield* b.buildSteps(root, false);
  return kitOf(root);
}
