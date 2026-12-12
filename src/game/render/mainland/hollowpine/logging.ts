import * as THREE from "three";
import type { World } from "../../../world/island";
import { HP } from "../../../world/terrain/hollowpine";
import { paint, type Geo } from "../../props/countryside-geo";
import { pbar, pbox, pcyl, prod } from "../../props/kit";
import { Builder, edgeFrames, kitOf } from "../features/common";
import { Pacer, nightQuad, tickPlateau } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { registerBuilding } from "../standalone";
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
  // Forwarder parked beside the mill house, crane folded over its load.
  for (const p of forwarderParts("parked", rng)) parts.push(put(p, -16.5, 0.3, -11, Math.PI / 2));
  return { parts, lit };
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Wheel (tyre with chunky tread blocks + rim) on an axle along X, centred at (x, r, z). */
function lugWheel(r: number, w: number, x: number, z: number): Geo[] {
  const t = new THREE.CylinderGeometry(r, r, w, 14);
  t.rotateZ(Math.PI / 2);
  const out = [put(paint(t, "#1f2024"), x, r, z)];
  const rim = new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.03, 8);
  rim.rotateZ(Math.PI / 2);
  out.push(put(paint(rim, "#e0b23a"), x, r, z));
  for (let k = 0; k < 10; k += 1) {
    const a = (k / 10) * Math.PI * 2;
    const g = new THREE.BoxGeometry(w * 0.9, 0.09, 0.2);
    g.rotateX(a);
    g.translate(0, Math.cos(a) * (r + 0.02), Math.sin(a) * (r + 0.02));
    out.push(put(paint(g, "#2a2b30"), x, r, z));
  }
  return out;
}

/**
 * Eight-wheel forwarder (~10.5 m, local +Z forward, ground y = 0): articulated
 * chassis (engine unit + cab in front, load unit behind), a bogie of two
 * wheels each side on both units, the knuckle-boom crane on its pillar
 * behind the cab with rotator and grapple, the headboard grid, three pairs
 * of bunk stakes and a load of logs. `working`: the crane reaches out to the
 * side with a log in the grapple; `parked`: folded over the load.
 */
export function forwarderParts(pose: "parked" | "working", rng: () => number): Geo[] {
  const Y = "#e7b02e";
  const FRAME = "#2e3035";
  const GLASS = "#27303a";
  const p: Geo[] = [];
  const R = 0.66;
  const W = 0.6;
  const track = 1.12;
  // --- Front unit: frame, engine hood, cab.
  p.push(pbox(1.7, 0.55, 3.9, FRAME, 0, 0.85, 2.35));
  {
    const hood = new THREE.BoxGeometry(1.9, 1.0, 1.9);
    const pos = hood.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i += 1) if (pos.getY(i) > 0 && pos.getZ(i) > 0) pos.setY(i, pos.getY(i) - 0.32); // sloping nose
    hood.computeVertexNormals();
    p.push(put(paint(hood, Y), 0, 1.9, 3.35));
  }
  p.push(pbox(1.6, 0.06, 0.1, "#1b1c20", 0, 2.0, 4.31)); // grille slot
  p.push(pcyl(0.08, 0.08, 1.0, "#3b3d42", 0.62, 2.1, 2.7, 6)); // exhaust
  // Cab: yellow shell, glass all round, white roof with lamps.
  p.push(pbox(1.9, 0.45, 1.8, Y, 0, 1.4, 1.35));
  p.push(pbox(1.86, 1.25, 1.76, GLASS, 0, 1.85, 1.35));
  for (const x of [-0.9, 0.9]) for (const z of [0.5, 2.2]) p.push(pbox(0.1, 1.25, 0.1, Y, x, 1.85, z));
  p.push(pbox(2.05, 0.16, 1.95, "#f2efe6", 0, 3.1, 1.35));
  for (const x of [-0.6, 0.6]) p.push(pbox(0.22, 0.14, 0.1, "#fff3c4", x, 3.12, 2.33));
  p.push(pbox(0.5, 0.06, 0.5, Y, 0.95, 1.3, 1.6)); // step
  // --- Articulation joint.
  p.push(pcyl(0.34, 0.34, 0.75, FRAME, 0, 0.78, 0.2, 10));
  // --- Rear (load) unit frame.
  p.push(pbox(1.4, 0.5, 6.4, FRAME, 0, 0.85, -3.2));
  p.push(pbox(2.5, 0.12, 5.3, "#3b3d42", 0, 1.35, -3.65)); // load bed
  // Bogies: two axles each side per unit, a housing between them.
  for (const [zc, half] of [
    [2.95, 0.78],
    [-3.85, 0.8],
  ] as const) {
    for (const s of [-1, 1]) {
      p.push(pbox(0.36, 0.42, half * 2 + 0.3, FRAME, s * (track - 0.42), 0.45, zc));
      for (const dz of [-half, half]) for (const g of lugWheel(R, W, s * track, zc + dz)) p.push(g);
    }
  }
  // --- Headboard grid (protects the cab from the load).
  {
    const z = -0.85;
    for (const x of [-1.25, 1.25]) p.push(pbox(0.12, 2.1, 0.12, Y, x, 1.45, z));
    p.push(pbox(2.62, 0.12, 0.12, Y, 0, 3.5, z));
    for (let x = -1.0; x <= 1.01; x += 0.4) p.push(pbox(0.05, 2.0, 0.05, FRAME, x, 1.5, z));
    for (const y of [2.15, 2.85]) p.push(pbox(2.5, 0.05, 0.05, FRAME, 0, y, z));
  }
  // --- Bunk stakes (three pairs, leaning out a touch) + bolsters.
  for (const z of [-2.15, -3.75, -5.35]) {
    p.push(pbox(2.6, 0.16, 0.22, Y, 0, 1.45, z));
    for (const s of [-1, 1]) p.push(prod(V(s * 1.22, 1.5, z), V(s * 1.36, 3.25, z), 0.07, Y, 6));
  }
  // --- The load: logs along Z in a rounded stack between the stakes.
  {
    const rows = [6, 5, 4];
    rows.forEach((n, row) => {
      for (let i = 0; i < n; i += 1) {
        const r = 0.17 + rng() * 0.05;
        const x = (i - (n - 1) / 2) * 0.4;
        const len = 5.0 + rng() * 0.6;
        const log = logGeo(len, r);
        log.rotateY(Math.PI / 2);
        p.push(put(log, x, 1.6 + row * 0.33, -3.55 + (rng() - 0.5) * 0.35));
      }
    });
  }
  // --- Crane: pillar behind the cab, main boom, knuckle, telescopic stick, rotator, grapple.
  const base = V(0, 1.45, -0.35);
  p.push(pcyl(0.42, 0.48, 0.35, FRAME, base.x, base.y, base.z, 10)); // slewing ring
  const pillarTop = V(0, 3.05, -0.35);
  p.push(prod(V(0, 1.75, -0.35), pillarTop, 0.24, Y, 8));
  let knuckle: THREE.Vector3;
  let tip: THREE.Vector3;
  if (pose === "parked") {
    // Boom folded back over the bunk, the grapple resting on top of the load (~2.5 m).
    knuckle = V(0.1, 4.75, -2.5);
    tip = V(0.15, 4.4, -5.0);
  } else {
    knuckle = V(2.6, 4.9, -2.2);
    tip = V(5.6, 3.6, -3.0);
  }
  p.push(pbar(pillarTop, knuckle, 0.3, Y, 0.36));
  p.push(pbar(knuckle, tip, 0.24, Y, 0.28));
  const ext = tip.clone().add(tip.clone().sub(knuckle).setLength(0.45));
  p.push(pbar(tip, ext, 0.16, "#c9cdd3", 0.18)); // telescopic extension
  for (const j of [pillarTop, knuckle]) {
    const g = new THREE.CylinderGeometry(0.2, 0.2, 0.5, 10);
    g.rotateZ(Math.PI / 2);
    p.push(put(paint(g, FRAME), j.x, j.y, j.z));
  }
  // Lift + fold cylinders (rams alongside the booms).
  const mid = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);
  p.push(prod(V(0, 2.1, -0.05).add(V(0.22, 0, 0)), mid(pillarTop, knuckle, 0.45).add(V(0.22, -0.12, 0)), 0.09, "#c9cdd3", 6));
  p.push(prod(mid(pillarTop, knuckle, 0.6).add(V(0, 0.22, 0)), mid(knuckle, tip, 0.25).add(V(0, 0.22, 0)), 0.08, "#c9cdd3", 6));
  // Hoses.
  p.push(prod(mid(pillarTop, knuckle, 0.2).add(V(-0.2, 0.15, 0)), mid(knuckle, tip, 0.5).add(V(-0.16, 0.18, 0)), 0.035, "#1b1c20", 4));
  // Rotator + grapple hanging below the tip.
  const hang = V(ext.x, ext.y - 0.55, ext.z);
  p.push(prod(ext, hang, 0.06, FRAME, 6));
  p.push(pcyl(0.16, 0.16, 0.28, FRAME, hang.x, hang.y - 0.28, hang.z, 8));
  const gTop = hang.y - 0.32;
  for (const s of [-1, 1]) {
    // Two curved jaws (two straight segments each), closing under the rotator.
    const a = V(hang.x + s * 0.12, gTop, hang.z);
    const b = V(hang.x + s * 0.55, gTop - 0.45, hang.z);
    const c = V(hang.x + s * 0.18, gTop - 0.95, hang.z);
    p.push(pbar(a, b, 0.09, Y, 0.5), pbar(b, c, 0.08, Y, 0.45));
  }
  if (pose === "working") {
    // A log held in the grapple, crosswise.
    const log = logGeo(4.6, 0.2);
    log.rotateY(Math.PI / 2);
    p.push(put(log, hang.x, gTop - 0.9, hang.z));
  }
  return p;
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
    // The flattest yard within ~90 m along the trail, either side (a mill on a
    // slope would hang off a plinth or be dug in), clear of every road.
    let best = { side: 1, score: -Infinity, x: 0, z: 0 };
    for (let t = -90; t <= 90; t += 5)
      for (const side of [-1, 1]) {
        const x = n.x + n.tx * t - n.tz * side * 26;
        const z = n.z + n.tz * t + n.tx * side * 26;
        // The buildings' strip (52 × 13 m along the trail) decides: the yard's far corners may slope.
        const f = footprint(ctx.heightAt, x, z, 52, 13, tyaw + Math.PI / 2);
        const clear = Math.min(spec.roadDist(x, z) - 14, ...[-1, 1].flatMap((a) => [-1, 1].map((c) => spec.roadDist(x + n.tx * a * 24 - n.tz * c * 13, z + n.tz * a * 24 + n.tx * c * 13))));
        if (clear < 2) continue;
        const score = Math.min(clear, 10) * 0.2 - (f.hi - f.lo) * 3 - Math.abs(t) * 0.01;
        if (score > best.score) best = { side, score, x, z };
      }
    // Local +Z faces the trail; local X runs along it.
    const yaw = yawTo(n.tz * best.side, -n.tx * best.side);
    const f = footprint(ctx.heightAt, best.x, best.z, 50, 28, yaw);
    // Yard level: the saw shed's floor (y) and the mill house's (y + 0.5) not dug into the ground under them.
    const at = (lx: number, lz: number) => [best.x + lx * Math.cos(yaw) + lz * Math.sin(yaw), best.z - lx * Math.sin(yaw) + lz * Math.cos(yaw)] as const;
    const fShed = footprint(ctx.heightAt, ...at(0, 0), 26, 8, yaw);
    const fHouse = footprint(ctx.heightAt, ...at(-18, 0), 9, 8, yaw);
    const y = Math.max(fShed.hi - 0.3, fHouse.hi - 0.8, (f.hi + f.lo) / 2);
    const mill = sawmillParts(y - f.lo + 1, rng);
    {
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      registerBuilding({ name: "sawmill house", x: best.x - 18 * c, z: best.z + 18 * s, w: 9, d: 8, yaw, floor: y + 0.5 });
      registerBuilding({ name: "saw shed", x: best.x, z: best.z, w: 26, d: 8, yaw, floor: y });
    }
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
      if (rng() < 0.04) {
        // On the lowest ground under the 6 m pile (it was seated on the stump's spot, up the slope).
        let lo = ctx.heightAt(x + 4, z - 3);
        for (let q = 0; q < 6; q += 1) lo = Math.min(lo, ctx.heightAt(x + 4 + Math.cos(q) * 3, z - 3 + Math.sin(q) * 3));
        for (const p of logPile(6, 0.28, 6, 3, rng)) b.vc(put(p, x + 4, lo, z - 3, rng() * 6));
      }
    }
  }
  // A forwarder at work in the clear-cut: on the flattest clear spot near its middle, loading from a pile.
  {
    const [cx, cz] = HP.clearcut;
    let best: { x: number; z: number; yaw: number; lo: number; score: number } | null = null;
    for (let i = 0; i < 60; i += 1) {
      const a = (i / 60) * Math.PI * 2 * 7.3;
      const r = 30 + (i / 60) * 140;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (spec.roadDist(x, z) < 12) continue;
      const yaw = a + Math.PI / 2;
      const f = footprint(ctx.heightAt, x, z, 3.2, 11, yaw);
      const score = -(f.hi - f.lo) - r * 0.004;
      if (!best || score > best.score) best = { x, z, yaw, lo: f.lo, score };
    }
    if (best && best.score > -1.2) {
      for (const p of forwarderParts("working", rng)) b.vc(put(p, best.x, best.lo, best.z, best.yaw));
      // The pile it's loading from, beside it under the crane.
      const c = Math.cos(best.yaw);
      const s = Math.sin(best.yaw);
      const px = best.x + 6.2 * c - 3.2 * s;
      const pz = best.z - 6.2 * s - 3.2 * c;
      const f = footprint(ctx.heightAt, px, pz, 5, 3, best.yaw);
      for (const p of logPile(5, 0.24, 5, 3, rng)) b.vc(put(p, px, f.lo, pz, best.yaw + Math.PI / 2));
    }
  }
  yield;
  yield* b.buildSteps(root);
  return kitOf(root, (t) => tickPlateau(t));
}
