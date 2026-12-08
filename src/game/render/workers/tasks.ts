import type { World } from "../../world/island";
import { islandTerrainData, islandTerrainTransfer, type IslandTerrainData } from "../terrain";
import { createMainlandScatter, finish, packBins, type PackedBins, type ShapeTable } from "./mainlandScatter";
import type { SignagePlan } from "../../world/signage";
import { mainlandSignagePlan } from "./signagePlan";
import { buildTerrainNode, terrainNodeTransfer, type TerrainNodeData, type TerrainNodeSpec } from "./terrainNode";

/**
 * Streaming generation tasks: run by the stream workers (stream.worker.ts)
 * or, without workers, inline on the main thread — the same code either way,
 * so results are bit-identical.
 */
export type StreamTask =
  | ({ kind: "terrain-node" } & TerrainNodeSpec)
  | { kind: "island-terrain"; segments: number }
  | { kind: "flora-cell"; cx: number; cz: number; shape: ShapeTable }
  | { kind: "signage-plan" };

export type StreamResult = TerrainNodeData | IslandTerrainData | PackedBins | SignagePlan;

const scatters = new WeakMap<World, ReturnType<typeof createMainlandScatter>>();

export function runStreamTask(world: World, task: StreamTask): { result: StreamResult; transfer: ArrayBuffer[] } {
  switch (task.kind) {
    case "terrain-node": {
      const d = buildTerrainNode(world, task);
      return { result: d, transfer: terrainNodeTransfer(d) };
    }
    case "island-terrain": {
      const d = islandTerrainData(world, task.segments);
      return { result: d, transfer: islandTerrainTransfer(d) };
    }
    case "signage-plan":
      return { result: mainlandSignagePlan(world), transfer: [] };
    case "flora-cell": {
      let s = scatters.get(world);
      if (!s) scatters.set(world, (s = createMainlandScatter(world, task.shape)));
      const p = packBins(finish(s.cell(task.cx, task.cz)));
      return { result: p, transfer: p.data.map((a) => a.buffer as ArrayBuffer) };
    }
  }
}

/** The scatter generator for a world (main-thread fallback, time-sliced by rows). */
export function mainlandScatterOf(world: World, shape: ShapeTable) {
  let s = scatters.get(world);
  if (!s) scatters.set(world, (s = createMainlandScatter(world, shape)));
  return s;
}
