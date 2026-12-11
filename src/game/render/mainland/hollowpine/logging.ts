import * as THREE from "three";
import type { World } from "../../../world/island";
import { HP } from "../../../world/terrain/hollowpine";
import { paint, type Geo } from "../../props/countryside-geo";
import { pbox, pcyl, prod } from "../../props/kit";
import { Builder, edgeFrames, kitOf } from "../features/common";
import { Pacer, nightQuad, tickPlateau } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { footprint, logGeo, logPile, nearestOnEdges, plankStack, put, rngOf, yawTo } from "./common";

/**
 * Hollowpine's logging (terrain: world/terrain/hollowpine.ts `HP.sawmill`,
 * `HP.clearcut`; road: the Logging Trail):
 *  - the sawmill yard beside the trail: the long open saw shed with its
 *    carriage and blade, the red mill house, a drying shed of plank stacks,
 *    the log deck, a timber truck and a loader;
 *  - log piles stacked at the trailside every few hundred metres;
 *  - stumps, slash heaps and piles in the clear-cut.
 */

export type LoggingSpec = {
  world: World;
  /** Logging Trail edge ids (piles along them; the yard beside the first). */
  trail: readonly string[];
  roadDist: (x: number, z: number) => number;
};

function shed(w: number, d: number, h: number, roof: string, post: string, fd: number): Geo[] {
  const parts: Geo[] = [];
  parts.push(pbox(w + 0.4, fd + 0.3, d + 0.4, "#8a857c", 0, -fd, 0));
  for (let x = -w / 2; x <= w / 2 + 0.01; x += w / Math.max(2, Math.round(w / 4))) for (const z of [-d / 2, d / 2]) parts.push(pbox(0.3, h, 0.3, post, x, 0.3, z));
  parts.push(pbox(w + 0.4, 0.3, 0.3, post, 0, h + 0.15, -d / 2), pbox(w + 0.4, 0.3, 0.3, post, 0, h + 0.15, d / 2));
  // Low gable roof: two slabs.
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(w + 1.6, 0.16, d / 2 + 1.2);
    g.rotateX(s * 0.42);
    parts.push(put(paint(g, roof), 0, h + 0.3 + (d / 4) * Math.tan(0.42), (s * (d / 2 + 1.2)) / 2));
  }
  return parts;
}

function sawmillParts(fd: number, rng: () => number) {
  const parts: Geo[] = [];
  const lit: [number, number, number][] = [];
  // Saw shed (open), carriage rails, blade.
  for (const p of shed(26, 8, 4.4, "#5b5f63", "#6b4529", fd)) parts.push(p);
  for (const s of [-0.6, 0.6]) parts.push(pbox(24, 0.12, 0.12, "#3a3a3a", 0, 0.95, s));
  parts.push(pbox(4, 0.6, 1.8, "#7a7f84", -4, 1.05, 0));
  parts.push(put(logGeo(9, 0.42), -4, 1.6, 0));
  {
    const blade = new THREE.CylinderGeometry(1.1, 1.1, 0.06, 20);
    blade.rotateX(Math.PI / 2);
    parts.push(put(paint(blade, "#cfd3d6"), 3, 1.9, 0));
    parts.push(pbox(1.4, 2.4, 2.4, "#c8372d", 3, 0.3, -1.9));
  }
  // Mill house (red boards, white trim) at the shed's west end.
  parts.push(pbox(9, fd + 0.5, 8, "#8a857c", -18, -fd, 0));
  parts.push(pbox(8.6, 5.4, 7.6, "#9b3328", -18, 0.5, 0));
  for (let y = 1; y < 5.8; y += 0.45) parts.push(pbox(8.7, 0.04, 7.7, "#7f2a21", -18, y, 0));
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(9.8, 0.18, 5.6);
    g.rotateX(s * 0.62);
    parts.push(put(paint(g, "#3f4448"), -18, 7.25, s * 2.3));
  }
  {
    const tri = new THREE.Shape([new THREE.Vector2(-3.8, 0), new THREE.Vector2(3.8, 0), new THREE.Vector2(0, 2.7)]);
    const g = new THREE.ExtrudeGeometry(tri, { depth: 8.6, bevelEnabled: false });
    g.rotateY(Math.PI / 2);
    g.translate(-22.3, 5.9, 0);
    parts.push(paint(g, "#9b3328"));
  }
  for (const x of [-20.5, -15.5]) {
    parts.push(pbox(1.2, 1.3, 0.08, "#f3eee2", x, 2.8, 3.82), pbox(1.0, 1.1, 0.1, "#27303a", x, 2.9, 3.83));
    lit.push([x, 3.45, 3.9]);
  }
  parts.push(pbox(1.3, 2.3, 0.1, "#f3eee2", -18, 0.5, 3.82));
  // Chimney stack (boiler).
  parts.push(pcyl(0.45, 0.55, 9, "#5a5650", -21, 0.5, -2.6, 8));
  // Drying shed with plank stacks (east, behind).
  for (const p of shed(14, 6, 3.4, "#4b4440", "#7a5232", fd)) parts.push(put(p, 22, 0, -6));
  for (const x of [17.5, 22, 26.5]) for (const p of plankStack(3.6, 1.6, 8 + Math.floor(rng() * 6))) parts.push(put(p, x, 0.3, -6, Math.PI / 2));
  // Log deck: big piles in front of the shed.
  for (const [x, z] of [
    [-6, -12],
    [4, -12],
    [14, 8],
  ]) for (const p of logPile(9, 0.36, 8, 5, rng)) parts.push(put(p, x, 0.3, z));
  // Timber truck: cab + bolsters + a load.
  {
    const t: Geo[] = [];
    t.push(pbox(2.5, 2.4, 2.6, "#d9a43a", 0, 0.9, 5.4), pbox(2.3, 0.8, 0.1, "#27303a", 0, 2.3, 6.71));
    t.push(pbox(2.4, 0.4, 10.5, "#333333", 0, 0.8, -1.2));
    for (const z of [5.0, -2.5, -4.2, -6]) for (const s of [-1, 1]) {
      const w = new THREE.CylinderGeometry(0.55, 0.55, 0.4, 10);
      w.rotateZ(Math.PI / 2);
      t.push(put(paint(w, "#1e1e1e"), s * 1.1, 0.55, z));
    }
    for (const z of [1.5, -2.5, -5.8]) for (const s of [-1, 1]) t.push(pbox(0.12, 1.8, 0.12, "#333", s * 1.15, 1.2, z));
    for (const p of logPile(9.5, 0.3, 4, 3, rng)) t.push(put(p, 0, 1.2, -2.2, Math.PI / 2));
    for (const p of t) parts.push(put(p, 8, 0.3, 13, 1.45));
  }
  // Loader (wheeled, yellow) with a grapple.
  {
    const t: Geo[] = [];
    t.push(pbox(2.2, 1.2, 4.2, "#e0b23a", 0, 0.9, 0), pbox(1.8, 1.6, 1.6, "#e0b23a", 0, 2.1, -0.8), pbox(1.6, 1.0, 0.08, "#27303a", 0, 2.5, 0.02));
    for (const z of [-1.3, 1.3]) for (const s of [-1, 1]) {
      const w = new THREE.CylinderGeometry(0.75, 0.75, 0.55, 10);
      w.rotateZ(Math.PI / 2);
      t.push(put(paint(w, "#1e1e1e"), s * 1.2, 0.75, z));
    }
    t.push(prod(new THREE.Vector3(0, 2, 1.4), new THREE.Vector3(0, 3.4, 4.4), 0.16, "#e0b23a", 6), pbox(1.2, 0.6, 0.6, "#555", 0, 2.9, 4.6));
    for (const p of t) parts.push(put(p, -14, 0.3, -10, 2.2));
  }
  return { parts, lit };
}

/** A stump: short cut trunk with a pale top. */
function stump(r: number, h: number): Geo {
  const g = new THREE.CylinderGeometry(r * 0.9, r * 1.15, h, 7);
  g.translate(0, h / 2 - 0.1, 0);
  const p = paint(g, "#6a4a30");
  const top = p.attributes.position;
  const col = p.attributes.color;
  const c = new THREE.Color("#dcb57c");
  for (let i = 0; i < top.count; i += 1) if (top.getY(i) > h - 0.15) col.setXYZ(i, c.r, c.g, c.b);
  return p;
}

export function* loggingSteps(ctx: SiteContext, spec: LoggingSpec): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = "hollowpine-logging";
  const b = new Builder();
  const pace = new Pacer(1);
  const rng = rngOf(ctx.seed ^ 0x10991);

  // --- Sawmill yard: beside the trail on its clearer side, long side along the trail.
  {
    const n = nearestOnEdges(spec.world, spec.trail, HP.sawmill[0], HP.sawmill[1]);
    const tyaw = yawTo(n.tx, n.tz);
    let best = { side: 1, score: -Infinity, x: 0, z: 0 };
    for (const side of [-1, 1]) {
      const x = n.x - n.tz * side * 26;
      const z = n.z + n.tx * side * 26;
      const f = footprint(ctx.heightAt, x, z, 46, 26, tyaw + Math.PI / 2);
      const score = spec.roadDist(x, z) - (f.hi - f.lo) * 3;
      if (score > best.score) best = { side, score, x, z };
    }
    // Local +Z faces the trail; local X runs along it.
    const yaw = yawTo(n.x - best.x, n.z - best.z);
    const f = footprint(ctx.heightAt, best.x, best.z, 50, 28, yaw);
    const y = (f.hi + f.lo) / 2 + 0.2;
    const mill = sawmillParts(y - f.lo + 1, rng);
    for (const p of mill.parts) b.vc(put(p, best.x, y, best.z, yaw));
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (const [lx, ly, lz] of mill.lit) b.sink.night(nightQuad(best.x + lx * c + lz * s, y + ly, best.z - lx * s + lz * c, yaw, 0.9, 1.0, "#ffcf7a", 0.3));
    // Yard gravel pad.
    const pad = new THREE.CircleGeometry(1, 16);
    pad.rotateX(-Math.PI / 2);
    pad.scale(30, 1, 18);
    b.vc(put(paint(pad, "#a08f76"), best.x, y + 0.05, best.z, yaw));
  }
  yield* pace.tick();

  // --- Trailside log piles every ~320 m (the side away from the road's downhill).
  for (const id of spec.trail) {
    const fr = edgeFrames(spec.world, id, 0, Infinity, 8);
    let next = 140 + rng() * 120;
    for (const p of fr) {
      if (p.s < next) continue;
      yield* pace.tick();
      next = p.s + 260 + rng() * 160;
      const side = rng() < 0.5 ? 1 : -1;
      const off = 7.5 + rng() * 2;
      const x = p.x + p.rx * side * off;
      const z = p.z + p.rz * side * off;
      if (spec.roadDist(x, z) < 4.5) continue;
      const yaw = yawTo(p.tx, p.tz) + Math.PI / 2;
      const f = footprint(ctx.heightAt, x, z, 8, 3, yaw);
      if (f.hi - f.lo > 1.6) continue;
      for (const g of logPile(7 + rng() * 2, 0.3 + rng() * 0.08, 6 + Math.floor(rng() * 3), 4, rng)) b.vc(put(g, x, f.lo, z, yaw));
    }
  }

  // --- Clear-cut: stumps, slash heaps, a couple of piles.
  {
    const [cx, cz] = HP.clearcut;
    let k = 0;
    for (let i = 0; i < 260 && k < 170; i += 1) {
      if (i % 20 === 0) yield* pace.tick();
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * 210;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (spec.roadDist(x, z) < 3) continue;
      const g = ctx.heightAt(x, z);
      b.vc(put(stump(0.25 + rng() * 0.2, 0.4 + rng() * 0.5), x, g, z, rng() * 6));
      k += 1;
      if (rng() < 0.12) {
        // Slash: a low brown-green heap of branches.
        const h = new THREE.IcosahedronGeometry(1.4 + rng(), 0);
        h.scale(1.6, 0.45, 1);
        b.vc(put(paint(h, rng() < 0.5 ? "#6d5a3a" : "#5b6a3a"), x + 2, g + 0.2, z + 1, rng() * 6));
      }
      if (rng() < 0.04) for (const p of logPile(6, 0.28, 6, 3, rng)) b.vc(put(p, x + 4, g, z - 3, rng() * 6));
    }
  }
  yield;
  yield* b.buildSteps(root);
  return kitOf(root, (t) => tickPlateau(t));
}
