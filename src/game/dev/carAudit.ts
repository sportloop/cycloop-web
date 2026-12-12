import * as THREE from "three";
import { getWorld } from "../world/island";
import { mainlandKitFactories, type MainlandKitFactory } from "../render/mainlandKits";
import { roadDistanceOf } from "../render/roadClearance";
import { isSteps } from "../render/mainland/steps";
import { recordBuildings, takeBuildings, type Standalone } from "../render/mainland/standalone";
import { localToWorld, recordParking, rectsOverlap, takeParking, type BayMark, type ParkedCar, type PlanRect } from "../render/props/parking";
import { createMainlandScatter } from "../render/workers/mainlandScatter";
import { TREE_SHAPE } from "../render/flora";

/**
 * Parked vehicles and lot markings (render/props/parking.ts), checked across
 * every kit that places them: builds the kits for real (recording), then
 *  - no two vehicles' footprints overlap (any kits),
 *  - none overlaps a registered building (render/mainland/standalone.ts),
 *  - none stands on a carriageway (its footprint ≥ `ROAD_CLEAR` m off every road edge),
 *  - every tyre on its surface (≤ `WHEEL_FLOAT` over, not under it) and, off
 *    decks, near the drawn ground,
 *  - every bay line within `MARK_GAP` m of the surface under it (a ray down
 *    through the built kit) and not under anything.
 * `await __cycloopCarAudit()` in the console of /ride (dev), or
 * `node /tmp/cycloop/caraudit.mjs`; the guardrail test runs it on the kits
 * that park (world/__tests__/parkedCars.test.ts).
 */

export type CarHit = { kit: string; what: string; problem: string; x: number; z: number };

export const ROAD_CLEAR = 0.15;
export const WHEEL_FLOAT = 0.1;
export const MARK_GAP = 0.03;

export type CarAuditResult = { kits: number; cars: number; marks: number; hits: CarHit[]; failed: string[]; perKit: Record<string, number> };

/** Build the given kits (recording) and check what they park. */
export async function auditParkingKits(
  factories: MainlandKitFactory[],
  env: { ground: (x: number, z: number) => number; roadDistance: (x: number, z: number) => number },
  yieldEvery?: () => Promise<void>,
): Promise<CarAuditResult> {
  const { ground, roadDistance } = env;
  const cars: ParkedCar[] = [];
  const buildings: (Standalone & { kit: string })[] = [];
  const hits: CarHit[] = [];
  const failed: string[] = [];
  const perKit: Record<string, number> = {};
  let marks = 0;
  let seed = 1;
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const o = new THREE.Vector3();
  for (const f of factories) {
    recordParking(f.id);
    recordBuildings(f.id);
    let obj: THREE.Object3D | null = null;
    let dispose: (() => void) | null = null;
    try {
      let k = f.build({ heightAt: ground, roadDistance, seed: 9000 + seed++ });
      if (isSteps(k)) {
        const steps = k;
        for (;;) {
          const r = steps.next();
          if (r.done) {
            k = r.value;
            break;
          }
        }
      }
      k.update?.(0, new THREE.Vector3(f.at?.x ?? 0, 100, f.at?.z ?? 0));
      obj = k.object;
      dispose = () => k.dispose();
    } catch (err) {
      failed.push(`${f.id}: ${(err as Error).message}`);
    }
    const got = takeParking();
    buildings.push(...takeBuildings());
    cars.push(...got.cars);
    if (got.cars.length) perKit[f.id] = got.cars.length;
    // Bay lines against the kit's own built surfaces.
    if (obj && got.marks.length) {
      obj.updateMatrixWorld(true);
      for (const m of got.marks as BayMark[]) {
        marks += 1;
        let worst = 0;
        let at: [number, number, number] | null = null;
        let covered: [number, number, number] | null = null;
        for (const p of m.points) {
          o.set(p[0], p[1] + 0.12, p[2]);
          ray.set(o, down);
          ray.far = 1.2;
          const hs = ray.intersectObject(obj, true).map((h) => h.point.y);
          const under = hs.filter((y) => y < p[1] - 0.004);
          const surface = under.length ? Math.max(...under) : -Infinity;
          const gap = p[1] - surface;
          if (gap > worst) {
            worst = gap;
            at = p;
          }
          if (hs.some((y) => y > p[1] + 0.004)) covered = p;
        }
        if (worst > MARK_GAP && at) hits.push({ kit: m.kit, what: "bay line", problem: `floats ${worst === Infinity ? "over nothing" : `${(worst * 100).toFixed(1)} cm`} over its surface`, x: Math.round(at[0]), z: Math.round(at[2]) });
        if (covered) hits.push({ kit: m.kit, what: "bay line", problem: "under a surface", x: Math.round(covered[0]), z: Math.round(covered[2]) });
      }
    }
    dispose?.();
    await yieldEvery?.();
  }
  recordParking(null);
  recordBuildings(null);

  const corners = (r: PlanRect) =>
    [
      [-r.hw, -r.hd],
      [r.hw, -r.hd],
      [r.hw, r.hd],
      [-r.hw, r.hd],
      [0, -r.hd],
      [0, r.hd],
      [-r.hw, 0],
      [r.hw, 0],
    ].map(([u, v]) => localToWorld(r.x, r.z, r.yaw, u, v));
  for (let i = 0; i < cars.length; i += 1) {
    const c = cars[i];
    const hit = (problem: string) => hits.push({ kit: c.kit, what: c.what, problem, x: Math.round(c.rect.x), z: Math.round(c.rect.z) });
    for (let j = i + 1; j < cars.length; j += 1) {
      const d = cars[j];
      if (Math.abs(d.rect.x - c.rect.x) > 12 || Math.abs(d.rect.z - c.rect.z) > 12) continue;
      if (rectsOverlap(c.rect, d.rect)) hit(`overlaps ${d.what} (${d.kit})`);
    }
    for (const b of buildings) {
      if (Math.abs(b.x - c.rect.x) > 40 || Math.abs(b.z - c.rect.z) > 40) continue;
      if (rectsOverlap(c.rect, { x: b.x, z: b.z, yaw: b.yaw, hw: b.w / 2, hd: b.d / 2 })) hit(`overlaps ${b.name} (${b.kit})`);
    }
    const road = Math.min(...corners(c.rect).map(([x, z]) => roadDistance(x, z)));
    if (road < ROAD_CLEAR) hit(`on the carriageway (${road.toFixed(2)} m from the edge)`);
    for (const w of c.wheels) {
      if (w.y - w.ground > WHEEL_FLOAT) hit(`tyre ${(w.y - w.ground).toFixed(2)} m over its surface`);
      if (w.ground - w.y > 0.01) hit(`tyre ${(w.ground - w.y).toFixed(2)} m into its surface`);
      if (!c.deck) {
        const g = ground(w.x, w.z);
        if (w.y - g > 0.35) hit(`tyre ${(w.y - g).toFixed(2)} m over the ground`);
        if (g - w.y > 0.05) hit(`tyre ${(g - w.y).toFixed(2)} m under the ground`);
      }
    }
  }
  return { kits: factories.length, cars: cars.length, marks, hits, failed, perKit };
}

/** Every mainland kit (dev, in the browser). */
export async function auditCars(filter = ""): Promise<CarAuditResult> {
  const world = getWorld();
  const scatter = createMainlandScatter(world, TREE_SHAPE);
  const kits = mainlandKitFactories(world).filter((k) => k.id.includes(filter));
  return auditParkingKits(kits, { ground: scatter.surface, roadDistance: roadDistanceOf(world) }, () => new Promise((r) => setTimeout(r)));
}
