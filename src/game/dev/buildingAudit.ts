import * as THREE from "three";
import { getWorld, SEA_LEVEL } from "../world/island";
import { mainlandKitFactories } from "../render/mainlandKits";
import { roadDistanceOf } from "../render/roadClearance";
import { isSteps } from "../render/mainland/steps";
import { BUILDING_RULES, footprintGround, recordBuildings, takeBuildings, type Standalone } from "../render/mainland/standalone";
import { createMainlandScatter } from "../render/workers/mainlandScatter";

/**
 * Dev-only check that every standalone building (render/mainland/standalone.ts)
 * makes sense where it stands: builds every mainland kit for real and checks
 * the buildings they register against BUILDING_RULES — flat ground under the
 * footprint, no tall plinth hanging off a slope, none dug in, dry, a road
 * within reach. `await __cycloopBuildingAudit()` in the console of /ride
 * (dev), or `node /tmp/cycloop/buildaudit.mjs`.
 */

export type BuildingHit = { kit: string; name: string; problems: string[]; x: number; z: number; range: number; plinth: number; road: number };

export async function auditBuildings(filter = ""): Promise<{ buildings: number; hits: BuildingHit[]; failed: string[]; kits: number; perKit: Record<string, number> }> {
  const world = getWorld();
  const scatter = createMainlandScatter(world, {});
  const ground = scatter.surface;
  const roadDistance = roadDistanceOf(world);
  const hits: BuildingHit[] = [];
  const failed: string[] = [];
  const perKit: Record<string, number> = {};
  let total = 0;
  let seed = 1;
  const check = (b: Standalone & { kit: string }) => {
    total += 1;
    perKit[b.kit] = (perKit[b.kit] ?? 0) + 1;
    const g = footprintGround(ground, b.x, b.z, b.w, b.d, b.yaw);
    const problems: string[] = [];
    const range = g.hi - g.lo;
    const plinth = b.floor - g.lo;
    // Over the water (boathouses, mills) the bed under it may drop away: only "dug in" counts there.
    if (!b.water && !b.terraced && range > BUILDING_RULES.range) problems.push(`uneven ${range.toFixed(1)} m`);
    if (!b.water && !b.terraced && plinth > BUILDING_RULES.plinth) problems.push(`hangs ${plinth.toFixed(1)} m over the ground`);
    if (g.hi - b.floor > BUILDING_RULES.dug) problems.push(`dug in ${(g.hi - b.floor).toFixed(1)} m`);
    if (!b.water && g.lo < SEA_LEVEL + 0.2) problems.push("in the water");
    const road = roadDistance(b.x, b.z) - Math.hypot(b.w, b.d) / 2;
    if (!b.access && road > BUILDING_RULES.access) problems.push(`no road within ${BUILDING_RULES.access} m (${road.toFixed(0)} m)`);
    if (road < 0) problems.push("on a road");
    if (problems.length) hits.push({ kit: b.kit, name: b.name, problems, x: Math.round(b.x), z: Math.round(b.z), range, plinth, road });
  };
  const kits = mainlandKitFactories(world).filter((k) => k.id.includes(filter));
  for (const f of kits) {
    recordBuildings(f.id);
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
      k.dispose();
    } catch (err) {
      failed.push(`${f.id}: ${(err as Error).message}`);
    }
    for (const b of takeBuildings()) check(b);
    await new Promise((r) => setTimeout(r));
  }
  recordBuildings(null);
  return { buildings: total, hits, failed, kits: kits.length, perKit };
}
