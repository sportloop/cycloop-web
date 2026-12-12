import type { World } from "../../../world/island";
import { spokesBridges } from "../../../world/roads/spokes";
import { ISLETS } from "../../../world/terrain/spokes";
import type { MainlandKitFactory } from "../../mainlandKits";
import { bridgeName } from "../../roadBridges";
import { bounds, edgeFrames, edgeOf } from "../features/common";
import { stoneBridgeSteps, woodBridgeSteps } from "./bridges";
import { isletSteps } from "./islets";

/**
 * The Spokes' kits (render/mainlandKits.ts adds them with one line): one per
 * crossing (replacing the generic bridge mesh of its deck section) and one
 * per islet. All sliced builds (generators); each is a few merged meshes
 * plus a distance-culled detail group.
 */
export function spokesKitFactories(world: World): MainlandKitFactory[] {
  const out: MainlandKitFactory[] = [];
  for (const br of spokesBridges()) {
    const e = edgeOf(world, br.edge);
    const frames = edgeFrames(world, br.edge, 0, Infinity, br.kind === "stone" ? 1.5 : 2);
    const bb = bounds(frames);
    const hides = e.bridges.map((_, k) => bridgeName(br.edge, k));
    const spec = { frames, half: e.style.half, name: br.name, otherRoad: (x: number, z: number) => world.traffic.roadsNear(x, z, 0.5).some((r) => r.id !== br.edge) };
    out.push({
      id: `spokes:${br.edge}`,
      at: bb.at,
      reach: bb.reach + 20,
      view: 3200,
      hides,
      build: (ctx) => (br.kind === "stone" ? stoneBridgeSteps(ctx, spec) : woodBridgeSteps(ctx, spec)),
    });
  }
  const roadDist = (x: number, z: number) => world.traffic.edgeDistance(x, z, 60);
  for (const islet of ISLETS) {
    out.push({
      id: `spokes:islet:${islet.id}`,
      at: { x: islet.x, z: islet.z },
      reach: islet.rx * 1.2,
      view: islet.id === "rimhead" ? 4500 : 2800,
      build: (ctx) => isletSteps(ctx, { islet, roadDist }),
    });
  }
  return out;
}
