/**
 * Worker tasks (render/workers/tasks.ts) must give the main thread exactly what the in-thread path
 * would have built. (Terrain-node / island-terrain parity needs `three`,
 * which this jest setup cannot load; those were checked with an ESM-aware
 * config — see render/workers/terrainNode.ts.)
 */
import { getWorld } from "../../../world/island";
import { createMainlandScatter, finish, packBins, unpackBins, type ShapeTable } from "../mainlandScatter";
import { isSteps, runSteps } from "../../mainland/steps";

const world = getWorld();
const SHAPE: ShapeTable = { broadleaf: [0.82, 1.2, 0.05], maple: [0.85, 1.18, 0.05], birch: [0.85, 1.3, 0.07] };

describe("stream worker tasks", () => {
  test("flora scatter: packed bins round-trip exactly and match the main-thread scatter", () => {
    const bins = finish(createMainlandScatter(world, SHAPE).cell(14, -12));
    expect([...bins.values()].reduce((s, l) => s + l.length, 0)).toBeGreaterThan(0);
    const back = unpackBins(packBins(bins));
    expect([...back.keys()]).toEqual([...bins.keys()]);
    for (const [id, list] of bins) expect(back.get(id)).toEqual(list);
    // A fresh scatter (as in a worker) gives the same trees.
    const again = finish(createMainlandScatter(world, SHAPE).cell(14, -12));
    for (const [id, list] of bins) expect(again.get(id)).toEqual(list);
  });

  test("runSteps / isSteps", () => {
    function* g() {
      yield;
      yield;
      return 7;
    }
    expect(isSteps(g())).toBe(true);
    expect(isSteps({ root: null })).toBe(false);
    expect(runSteps(g())).toBe(7);
  });
});
