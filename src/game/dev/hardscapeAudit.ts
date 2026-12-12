import * as THREE from "three";
import { getWorld } from "../world/island";
import { mainlandKitFactories } from "../render/mainlandKits";
import { roadDistanceOf, roadSurfaceOf } from "../render/roadClearance";
import { isSteps } from "../render/mainland/steps";
import { createMainlandScatter } from "../render/workers/mainlandScatter";
import { TREE_SHAPE } from "../render/flora";
import { walkableOf, walkableProviders, walkableReadyNow } from "../render/walkable";
import { checkHardscape } from "../render/mainland/hardscapeCheck";
import { drawnGround } from "../render/mainland/drawnGround";

/**
 * Dev-only: the hardscape guardrail (render/mainland/hardscapeCheck.ts) over
 * every town's surface — builds the kits that lay one (market town,
 * villages, Chalkhaven; Port Cadence's plan), then meshes each surface's
 * bounds and checks it is closed, single-valued, what `walkTop` reports,
 * above the ground and off the roads. `await __cycloopHardscape()` on /ride (dev).
 */
export async function auditHardscapes(filter: RegExp = /^(market-town|village:|feature:cove-village)/, opts: { cadence?: boolean } = {}) {
  const world = getWorld();
  const scatter = createMainlandScatter(world, TREE_SHAPE);
  const roadDistance = roadDistanceOf(world);
  const failed: string[] = [];
  for (const f of mainlandKitFactories(world).filter((k) => filter.test(k.id))) {
    try {
      let k = f.build({ heightAt: scatter.surface, roadDistance, roadSurface: roadSurfaceOf(world), seed: 9000 });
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
    await new Promise((r) => setTimeout(r));
  }
  if (opts.cadence) {
    walkableOf(world);
    walkableReadyNow(9300, -7300, 10);
  }
  const ground = drawnGround(world.heightAt);
  const surface = roadSurfaceOf(world);
  const road = (x: number, z: number) => ({ d: world.traffic.edgeDistance(x, z, 4), y: surface(x, z) });
  const out: { id: string; tops: number; bad: string[] }[] = [];
  for (const p of walkableProviders()) {
    if (!p.hard) continue;
    if (p.id === "cadence-city" && !opts.cadence) continue;
    const r = checkHardscape(p.hard, p.x0, p.z0, p.x1, p.z1, { ground, road });
    out.push({ id: p.id, tops: r.tops, bad: r.bad });
    await new Promise((res) => setTimeout(res));
  }
  return { failed, surfaces: out };
}
