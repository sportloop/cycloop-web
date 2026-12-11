import { getWorld } from "../island";
import { createZones, mainlandZones } from "../mainland";
import { fieldAt, mainlandCover } from "../mainlandFields";
import { createMainlandScatter, finish, SCATTER_CELL } from "../../render/workers/mainlandScatter";
import { mainlandSignagePlan } from "../../render/workers/signagePlan";

/**
 * Guardrails: rules every region has to keep, checked over the whole world.
 * (Built scenery standing in roads: `__cycloopAudit()`, src/game/dev/worldAudit.ts.)
 */
describe("world audit", () => {
  const world = getWorld();
  const scatter = createMainlandScatter(world, {});

  it("no road is buried: the drawn terrain stays below every road's surface", () => {
    const bad: string[] = [];
    for (const r of world.routeRoads) {
      if (r.hidden) continue;
      for (let i = 4; i < r.count - 4; i += 3) {
        const s = i * 2;
        if (r.bridges.some(([a, b]) => s >= a - 8 && s <= b + 8)) continue;
        for (const o of [-0.95, 0, 0.95]) {
          const lat = o * r.half;
          const x = r.xs[i] - r.tzs[i] * lat;
          const z = r.zs[i] + r.txs[i] * lat;
          const over = scatter.surface(x, z) - (r.ys[i] + (r.bank ? r.bank[i] * lat : 0));
          if (over > 0.5) bad.push(`${r.id} @${s} m: ${over.toFixed(2)} m over`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("no sign stands on a road or off the ground", () => {
    const plan = mainlandSignagePlan(world);
    expect(plan.items.length).toBeGreaterThan(150);
    const bad = plan.items.filter((s) => world.traffic.edgeDistance(s.x, s.z, 6) < 0.3 || Math.abs(world.heightAt(s.x, s.z) - s.y) > 1.5);
    expect(bad.map((s) => s.id)).toEqual([]);
    // No two warnings together facing the same riders.
    const warn = plan.items.filter((s) => s.kind === "warning");
    const twins = warn.filter((a, i) => warn.some((b, j) => j < i && Math.hypot(a.x - b.x, a.z - b.z) < 30 && Math.cos(a.heading - b.heading) > 0.7));
    expect(twins.map((s) => s.id)).toEqual([]);
  });

  it("trees stand on the ground, off roads and out of lavender and sunflowers", () => {
    const Z = createZones();
    const cover = { woods: 0, farm: 0, kind: 0 as 0 | 1 | 2 };
    const bad: string[] = [];
    let n = 0;
    // A spread of cells: plateau, foothills, Ashcrown's flanks, the coast.
    for (const [x, z] of [[4300, -7700], [6100, -8100], [5200, -4200], [4600, -13300], [2300, -14500], [1500, -13300], [7000, -11100], [3000, -2300]]) {
      const bins = finish(scatter.cell(Math.floor(x / SCATTER_CELL), Math.floor(z / SCATTER_CELL)));
      for (const [id, list] of bins)
        for (const t of list) {
          n += 1;
          if (t.y > scatter.surface(t.x, t.z) + 0.01) bad.push(`${id} floats at ${t.x},${t.z}`);
          if (world.traffic.edgeDistance(t.x, t.z, 4) < 0.5) bad.push(`${id} on a road at ${t.x},${t.z}`);
          mainlandZones(t.x, t.z, Z);
          mainlandCover(t.x, t.z, t.y, 0, Z, cover);
          if (cover.farm > 0.5 && /lavender|sunflower/.test(fieldAt(t.x, t.z, cover.kind).use)) bad.push(`${id} in a crop at ${t.x},${t.z}`);
        }
    }
    expect(n).toBeGreaterThan(100);
    expect(bad).toEqual([]);
  });
});
