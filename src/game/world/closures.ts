import { wrap } from "../core/math";
import type { World } from "./island";
import type { Centreline, RoadEdge, TeeNode } from "./roadNetwork";

/**
 * Where ROAD CLOSED barriers may stand: only across roads nobody can ride.
 * They are scenery, not route logic — the same for every route, never on a
 * road any route uses (a closed sign on your own road, or one that changes
 * with the route you picked, reads as a bug).
 *
 * A barrier goes across the mouth of a T-junction arm whose road no route
 * rides (a dead-end stub off a rideable road), a little way in from the
 * junction, facing the open road. The island's slip roads are closed at
 * their gores by the junction kit (world/roadNetwork.ts `Closure`); they're
 * unreachable too (see world/__tests__/closures.test.ts).
 */

export type ClosureArm = {
  /** Edge the barrier stands on (ridden by no route). */
  edge: string;
  s: number;
  x: number;
  y: number;
  z: number;
  /** Unit direction along the stub, away from the junction. */
  ax: number;
  az: number;
  half: number;
};

function lineAt(line: Centreline, s: number) {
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

/** Is any of an edge ridden by any route (sampled every 5 m)? */
export function edgeRidden(world: World, e: RoadEdge): boolean {
  const L = e.line.length;
  for (let s = 0; s <= L; s += 5) if (world.routes.some((r) => world.rides(r.id, e.id, s))) return true;
  return false;
}

/**
 * Is (x, z) on (or within `margin` m of the edge of) a road some route rides?
 * Checks every rideable edge's centreline near the spot.
 */
export function onRiddenRoad(world: World, x: number, z: number, margin = 0.3): boolean {
  for (const e of world.roads.edges) {
    const L = e.line;
    const reach = e.style.half + margin;
    for (let i = 0; i < L.count; i += 1) {
      const d = Math.hypot(L.xs[i] - x, L.zs[i] - z);
      if (d > reach + L.step) continue;
      // Lateral distance to the centreline at this sample.
      const lat = Math.abs((x - L.xs[i]) * -L.tzs[i] + (z - L.zs[i]) * L.txs[i]);
      const along = Math.abs((x - L.xs[i]) * L.txs[i] + (z - L.zs[i]) * L.tzs[i]);
      if (lat <= reach && along <= L.step * 0.6 && world.routes.some((r) => world.rides(r.id, e.id, i * L.step))) return true;
    }
  }
  return false;
}

/** The arm of a tee on its branch, `in` m beyond the mouth. */
function branchArm(t: TeeNode, inset: number): ClosureArm {
  const b = t.branch;
  const L = b.line.length;
  const s = t.attach === "start" ? t.sMouth + inset : L - t.sMouth - inset;
  const q = lineAt(b.line, s);
  const away = t.attach === "start" ? 1 : -1;
  return { edge: b.id, s, x: q.x, y: q.y, z: q.z, ax: q.tx * away, az: q.tz * away, half: b.style.half };
}

/** Barriers across every dead-end stub (a tee branch no route rides) where it leaves a road that is ridden. */
export function planClosures(world: World): ClosureArm[] {
  const out: ClosureArm[] = [];
  const ridden = new Map<string, boolean>();
  const isRidden = (e: RoadEdge) => {
    let r = ridden.get(e.id);
    if (r === undefined) ridden.set(e.id, (r = edgeRidden(world, e)));
    return r;
  };
  for (const t of world.roads.tees) {
    if (t.branch.hidden || t.parent.hidden) continue;
    if (isRidden(t.branch) || !isRidden(t.parent)) continue;
    const arm = branchArm(t, 9);
    // Never across a road someone rides (a stub can pass close to another road).
    if (onRiddenRoad(world, arm.x, arm.z, 1)) continue;
    out.push(arm);
  }
  return out;
}
