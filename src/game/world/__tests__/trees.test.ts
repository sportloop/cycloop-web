import { getWorld } from "../island";
import { createMainlandScatter, finish, SCATTER_CELL } from "../../render/workers/mainlandScatter";
import { crownOf, minGap } from "../../render/flora/spacing";
import type { SpeciesId } from "../../render/flora/species";

/**
 * Guardrail: tree crowns never interpenetrate — two trees stand at least
 * SPACING × (sum of crown radii) apart (render/flora/spacing.ts), within a
 * scatter cell and across cell edges, world-wide.
 */
type T = { id: SpeciesId; x: number; z: number; r: number };

function overlaps(trees: T[]): string[] {
  const bad: string[] = [];
  const grid = new Map<string, T[]>();
  const G = 16;
  for (const t of trees) {
    const k = `${Math.floor(t.x / G)},${Math.floor(t.z / G)}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(t);
  }
  for (const t of trees) {
    const i0 = Math.floor(t.x / G);
    const j0 = Math.floor(t.z / G);
    for (let i = i0 - 1; i <= i0 + 1; i += 1)
      for (let j = j0 - 1; j <= j0 + 1; j += 1)
        for (const u of grid.get(`${i},${j}`) ?? []) {
          if (u === t || u.x < t.x || (u.x === t.x && u.z <= t.z)) continue;
          const d = Math.hypot(u.x - t.x, u.z - t.z);
          if (d < minGap(t.r, u.r) - 1e-6) bad.push(`${t.id}@${t.x.toFixed(1)},${t.z.toFixed(1)} × ${u.id}@${u.x.toFixed(1)},${u.z.toFixed(1)}: ${d.toFixed(2)} m < ${minGap(t.r, u.r).toFixed(2)}`);
        }
  }
  return bad;
}

describe("tree spacing", () => {
  const world = getWorld();
  const scatter = createMainlandScatter(world, {});

  it("mainland scatter: no two crowns interpenetrate, within or across cells", () => {
    // 2 × 2 cell blocks (so cell edges are checked) across the regions:
    // plateau, foothills, Ashcrown's flanks, river valley, coast, Hollowpine's forest.
    const blocks: [number, number][] = [
      [4300, -7700], [6100, -8100], [5200, -4200], [4600, -13300], [2300, -14500], [1500, -13300],
      [7000, -11100], [3000, -2300], [-3200, -14000], [-4600, -12600], [9000, -15600], [800, -9000],
    ];
    let n = 0;
    const bad: string[] = [];
    for (const [x, z] of blocks) {
      const cx = Math.floor(x / SCATTER_CELL);
      const cz = Math.floor(z / SCATTER_CELL);
      const trees: T[] = [];
      for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        for (const [id, list] of finish(scatter.cell(cx + dx, cz + dz))) {
          for (const p of list) {
            const r = crownOf(id, p.s);
            if (r > 0) trees.push({ id, x: p.x, z: p.z, r });
          }
        }
      }
      n += trees.length;
      bad.push(...overlaps(trees));
    }
    expect(n).toBeGreaterThan(5000);
    expect(bad.slice(0, 20)).toEqual([]);
  }, 120_000);
});
