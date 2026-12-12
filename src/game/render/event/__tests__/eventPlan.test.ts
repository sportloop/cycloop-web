/**
 * Guardrails for the world event layer (render/event/plan.ts): the barrier
 * runs of every site, as built, never cross or overlap each other, never stand
 * across a gantry or on tarmac; spectators stand on the drawn ground (or a
 * pavement / bridge footway), and dress for the cold above the snow line.
 */
import { getWorld } from "../../../world/island";
import { CITY_ZONE } from "../../mainland/cadence/plan";
import { mainlandScatterOf } from "../../workers/tasks";
import { TREE_SHAPE } from "../../flora";
import { isWintry, layoutSpectators } from "../crowd";
import { Hat } from "../person";
import { eventPlan, hitsGate, segDist2, siteBarriers, sitePeopleFilter, type BarrierUnit } from "../plan";

const world = getWorld();
const plan = eventPlan(world);

describe("event plan", () => {
  test("gates and sites cover the world's segments", () => {
    expect(plan.gates.length).toBeGreaterThan(40);
    expect(plan.sites.length).toBeGreaterThan(40);
    // One gantry per spot: no two gates' legs within 4 m of each other.
    const clash: string[] = [];
    for (let i = 0; i < plan.gates.length; i += 1)
      for (let j = i + 1; j < plan.gates.length; j += 1) {
        const a = plan.gates[i].spot;
        const b = plan.gates[j].spot;
        if (Math.hypot(a.x - b.x, a.z - b.z) < 4) clash.push(`${plan.gates[i].id} ~ ${plan.gates[j].id}`);
      }
    expect(clash).toEqual([]);
  });

  test("barrier runs never overlap, cross, straddle a gantry or stand on tarmac", () => {
    type U = BarrierUnit & { key: string; run: number; k: number };
    const all: U[] = [];
    let run = 0;
    for (const s of plan.sites)
      for (const r of siteBarriers(plan, s.index)) {
        r.units.forEach((u, k) => all.push({ ...u, key: `${s.key}/${r.area}/${r.side}#${k}`, run, k }));
        run += 1;
      }
    expect(all.length).toBeGreaterThan(1000);

    const bad: string[] = [];
    // Pairwise clearance via a coarse grid.
    const cell = 6;
    const grid = new Map<string, number[]>();
    all.forEach((u, i) => {
      const k = `${Math.floor((u.ax + u.bx) / 2 / cell)},${Math.floor((u.az + u.bz) / 2 / cell)}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
    });
    all.forEach((u, i) => {
      const cx = Math.floor((u.ax + u.bx) / 2 / cell);
      const cz = Math.floor((u.az + u.bz) / 2 / cell);
      for (let di = -1; di <= 1; di += 1)
        for (let dj = -1; dj <= 1; dj += 1)
          for (const j of grid.get(`${cx + di},${cz + dj}`) ?? []) {
            if (j <= i) continue;
            const v = all[j];
            // Consecutive units of one run share an end (by design, 5 cm apart).
            if (u.run === v.run && Math.abs(u.k - v.k) === 1 && !all[Math.max(i, j)].gap) continue;
            const d2 = segDist2(u.ax, u.az, u.bx, u.bz, v.ax, v.az, v.bx, v.bz);
            if (d2 < 0.3 * 0.3) bad.push(`overlap ${u.key} / ${v.key} (${Math.sqrt(d2).toFixed(2)} m)`);
          }
      if (hitsGate(plan.gates, u.ax, u.az, u.bx, u.bz)) bad.push(`gantry ${u.key}`);
      for (const [x, z] of [
        [u.ax, u.az],
        [(u.ax + u.bx) / 2, (u.az + u.bz) / 2],
        [u.bx, u.bz],
      ])
        if (plan.roadDistance(x, z) < 0.25) {
          bad.push(`tarmac ${u.key} @ ${x.toFixed(1)},${z.toFixed(1)}`);
          break;
        }
    });
    expect(bad.slice(0, 40)).toEqual([]);
  });

  test("spectators stand on the ground, clear of barriers, and wrap up in the snow", () => {
    const ground = mainlandScatterOf(world, TREE_SHAPE).surface;
    const floating: string[] = [];
    const sunk: string[] = [];
    const cold: string[] = [];
    let total = 0;
    let wintry = 0;
    for (const s of plan.sites) {
      const accept = sitePeopleFilter(plan, s.index);
      for (const { people } of layoutSpectators(world, s.layout, accept))
        for (const p of people) {
          total += 1;
          const g = ground(p.x, p.z);
          const city = p.x > CITY_ZONE.x0 && p.x < CITY_ZONE.x1 && p.z > CITY_ZONE.z0 && p.z < CITY_ZONE.z1;
          const tag = `${s.key} ${s.route.id}@${p.d.toFixed(0)} (${p.x.toFixed(1)},${p.z.toFixed(1)})`;
          // Feet at or just under the drawn ground (a footway / pavement may lift them).
          if (p.y > g + 0.05 && !city && p.y - g > 0.05) {
            // Bridge footways are the only other raised floor; they sit well over the ground.
            if (p.y - g < 2) floating.push(`${tag} +${(p.y - g).toFixed(2)}`);
          }
          // Feet take the lowest point of a 0.25 m footprint (no hovering on slopes): a little under the centre is fine.
          if (p.y < g - 0.2) sunk.push(`${tag} ${(p.y - g).toFixed(2)}`);
          if (isWintry(p.x, p.y, p.z)) {
            wintry += 1;
            const hat = Math.floor((p.look[0] % 32) / 8);
            if (hat !== Hat.Beanie) cold.push(tag);
          }
        }
    }
    expect(total).toBeGreaterThan(5000);
    expect(wintry).toBeGreaterThan(50);
    expect(floating.slice(0, 20)).toEqual([]);
    expect(sunk.slice(0, 20)).toEqual([]);
    expect(cold).toEqual([]);
  });
});
