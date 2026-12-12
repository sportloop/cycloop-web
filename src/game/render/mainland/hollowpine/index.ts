import type { World } from "../../../world/island";
import { HOLLOWPINE_ROADS as HR } from "../../../world/roads/hollowpine";
import { SUSPENSION, susPoint } from "../../../world/terrain/hollowpine";
import type { MainlandKitFactory } from "../../mainlandKits";
import { bridgeName } from "../../roadBridges";
import { bounds, edgeFrames, edgeOf } from "../features/common";
import { narrowsViaductSteps, suspensionBridgeSteps, suspensionDistance } from "./bridges";
import { hollowpineDressingKits } from "./dressing";

/**
 * Hollowpine's kits (render/mainlandKits.ts adds them with one line): the
 * suspension bridge (drawn from ~10 km — the island's landmark from the
 * mainland), the Narrows viaduct, and the island dressing (dressing.ts:
 * lakes, falls, village, logging, signage).
 */
export function hollowpineKitFactories(world: World): MainlandKitFactory[] {
  const out: MainlandKitFactory[] = [];
  const hidesOf = (edge: string) => edgeOf(world, edge).bridges.map((_, k) => bridgeName(edge, k));
  const [mx, mz] = susPoint(SUSPENSION.end / 2);
  out.push({
    id: "hollowpine:suspension-bridge",
    at: { x: mx, z: mz },
    reach: SUSPENSION.end / 2 + 40,
    view: 10_000,
    dist: suspensionDistance,
    hides: hidesOf(HR.bridge),
    build: (ctx) => suspensionBridgeSteps(ctx, { world }),
  });
  const e = edgeOf(world, HR.narrows);
  const frames = edgeFrames(world, HR.narrows, 0, Infinity, 1.5);
  const bb = bounds(frames);
  out.push({
    id: "hollowpine:narrows-bridge",
    at: bb.at,
    reach: bb.reach + 20,
    view: 4_500,
    hides: hidesOf(HR.narrows),
    build: (ctx) => narrowsViaductSteps(ctx, { frames, half: e.style.half, otherRoad: (x, z) => world.traffic.roadsNear(x, z, 0.5).some((r) => r.id !== HR.narrows) }),
  });
  out.push(...hollowpineDressingKits(world));
  return out;
}
