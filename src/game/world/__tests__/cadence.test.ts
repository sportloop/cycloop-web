// The city plan is pure data, but its modules share files with the mesh builders (three's ESM build doesn't load under this jest config).
// The city plan is pure data, but shares mesher.ts (three's Color for its colour cache; three's ESM build doesn't load under this jest config).
jest.mock("three", () => ({
  Color: class {
    r = 0;
    g = 0;
    b = 0;
    set() {
      return this;
    }
  },
}));
import { getWorld } from "../island";
import { CRIT_COURSE, PORT_QUAY_Y, cityWaterSD, fillets } from "../cadenceLayout";
import { CITY_ZONE, cityPlan, type CityRoad } from "../../render/mainland/cadence/plan";
import { checkHardscape } from "../../render/mainland/hardscapeCheck";
import { drawnGround } from "../../render/mainland/drawnGround";
import { roadSurfaceOf } from "../../render/roadClearance";

/**
 * Port Cadence's crit course (world/cadenceLayout.ts): the lap, its prime
 * and sprint, a course that isn't a street grid, and a city plan that keeps
 * its buildings off the roads and out of the water.
 */
describe("Port Cadence crit", () => {
  const world = getWorld();
  const edge = world.roads.edges.find((e) => e.id === "cadence-crit")!;
  const L = edge.line;
  const lap = L.count * L.step;

  it("is a ~2.4 km lap with ~20 m of climbing", () => {
    expect(L.closed).toBe(true);
    expect(lap).toBeGreaterThan(2300);
    expect(lap).toBeLessThan(2550);
    let gain = 0;
    for (let i = 0; i < L.count; i++) gain += Math.max(0, L.ys[(i + 1) % L.count] - L.ys[i]);
    expect(gain).toBeGreaterThan(17);
    expect(gain).toBeLessThan(27);
    // The Old Town hill tops out 12–16 m above the harbour quay.
    let top = -Infinity;
    for (let i = 0; i < L.count; i++) top = Math.max(top, L.ys[i]);
    expect(top - PORT_QUAY_Y).toBeGreaterThan(12);
    expect(top - PORT_QUAY_Y).toBeLessThan(16);
  });

  it("primes on the Cathedral climb (~5%, kicking to ~8%) and sprints on the flat quay", () => {
    const route = world.routeById("port-cadence-crit");
    const prime = route.segments.find((s) => s.id === "crit-prime")!;
    const sprint = route.segments.find((s) => s.id === "crit-sprint")!;
    expect(prime.kind).toBe("climb");
    const len = prime.end - prime.start;
    expect(len).toBeGreaterThan(180);
    expect(len).toBeLessThan(340);
    const y = (s: number) => route.elevations[Math.min(route.count - 1, Math.round(s / route.step))];
    const avg = (y(prime.end) - y(prime.start)) / len;
    expect(avg).toBeGreaterThan(0.04);
    expect(avg).toBeLessThan(0.065);
    let steepest = 0;
    for (let s = prime.start; s + 20 <= prime.end; s += 2) steepest = Math.max(steepest, (y(s + 20) - y(s)) / 20);
    expect(steepest).toBeGreaterThan(0.07);
    expect(steepest).toBeLessThan(0.1);
    // The quay sprint: the last 200 m to the line (off the flag turn, over the canal mouth), flat, by the water.
    expect(sprint.end).toBeGreaterThan(route.length - 20);
    expect(Math.abs(y(sprint.end) - y(sprint.start)) / (sprint.end - sprint.start)).toBeLessThanOrEqual(0.012);
    for (let s = sprint.start; s <= sprint.end; s += 2) expect(Math.abs(y(s) - y(sprint.end))).toBeLessThan(1.6);
    const k = Math.round((sprint.start + sprint.end) / 2 / route.step);
    expect(cityWaterSD(route.xs[k], route.zs[k])).toBeLessThan(25);
    // The reverse has its own prime and quay sprint.
    const rev = world.routeById("port-cadence-crit-reverse");
    expect(rev.segments.map((s) => s.id).sort()).toEqual(["crit-prime-rev", "crit-quay-drag-rev", "crit-sprint-rev"]);
  });

  it("is not a right-angle street grid", () => {
    const deg = fillets(CRIT_COURSE).map((f) => (Math.abs(f.turn) * 180) / Math.PI);
    const corners = deg.filter((d) => d >= 40);
    const square = corners.filter((d) => d >= 80 && d <= 100);
    // A few square corners (the hairpin's two halves, the market and the canal bridge) among many others.
    expect(square.length).toBeLessThanOrEqual(4);
    expect(corners.length - square.length).toBeGreaterThanOrEqual(3);
    // The straights run on many bearings (not two axes).
    const bearings = new Set<number>();
    for (let k = 0; k < CRIT_COURSE.length; k++) {
      const [ax, az] = CRIT_COURSE[k];
      const [bx, bz] = CRIT_COURSE[(k + 1) % CRIT_COURSE.length];
      const b = ((Math.atan2(bz - az, bx - ax) * 180) / Math.PI + 360) % 180;
      bearings.add(Math.round(b / 15) % 12);
    }
    expect(bearings.size).toBeGreaterThanOrEqual(5);
    // The flag turn is ~135°.
    expect(deg[0]).toBeGreaterThan(125);
    expect(deg[0]).toBeLessThan(140);
  });

  // The city's rideable roads (as render/mainland/cadence/index.ts collects them).
  const cityRoadsOf = (): CityRoad[] => {
    const Z = CITY_ZONE;
    return world.roads.edges
      .filter((e) => !e.hidden && e.id !== "cadence-lido-pier-deck")
      .filter((e) => {
        for (let i = 0; i < e.line.count; i += 4) if (e.line.xs[i] > Z.x0 - 60 && e.line.xs[i] < Z.x1 + 60 && e.line.zs[i] > Z.z0 - 60 && e.line.zs[i] < Z.z1 + 60) return true;
        return false;
      })
      .map((e) => {
        const n = e.line.count + (e.line.closed ? 1 : 0);
        const pick = (a: ArrayLike<number>) => Float64Array.from({ length: n }, (_, i) => a[i % e.line.count]);
        const walk = e.id === "cadence-crit" ? 6 : e.id === "cadence-boulevard" ? 7 : e.id === "cadence-stadium-boulevard" ? 8 : e.id === "cadence-promenade" ? 6 : 4.5;
        return { id: e.id, xs: pick(e.line.xs), ys: pick(e.line.ys), zs: pick(e.line.zs), half: e.style.half, walk, closed: e.line.closed, side: e.id === "cadence-promenade" ? 1 : undefined };
      });
  };
  const planOf = () => cityPlan(cityRoadsOf(), world.heightAt, 88_404);

  it("keeps the city's buildings off the roads and out of the water", () => {
    const plan = planOf();
    expect(plan.lots.length).toBeGreaterThan(800);
    const bad: string[] = [];
    for (const lot of plan.lots) {
      const c = Math.cos(lot.yaw);
      const s = Math.sin(lot.yaw);
      const w = lot.spec.w / 2;
      const d = lot.spec.d / 2;
      for (const [u, v] of [
        [0, 0],
        [w, d],
        [-w, d],
        [w, -d],
        [-w, -d],
      ]) {
        const x = lot.x + u * c + v * s;
        const z = lot.z - u * s + v * c;
        if (world.traffic.edgeDistance(x, z, 8) < 0.5) bad.push(`lot ${lot.id} on a road @${x.toFixed(0)},${z.toFixed(0)}`);
        if (cityWaterSD(x, z) < 0) bad.push(`lot ${lot.id} in the water @${x.toFixed(0)},${z.toFixed(0)}`);
      }
    }
    expect(bad.slice(0, 20)).toEqual([]);
  });

  it("keeps the pavement off the carriageways, and side streets run through into the road", () => {
    const plan = planOf();
    const hard = plan.hard;
    const ground = drawnGround(world.heightAt);
    expect(plan.zebras.length).toBeGreaterThan(50);
    const bad: string[] = [];
    // Across every road and street, inside the kerb line: no pavement (other than well under a bridge deck).
    const across = (id: string | number, xs: ArrayLike<number>, zs: ArrayLike<number>, half: number, ys?: ArrayLike<number>) => {
      for (let i = 0; i + 1 < xs.length; i++) {
        const dx = xs[i + 1] - xs[i];
        const dz = zs[i + 1] - zs[i];
        const l = Math.hypot(dx, dz) || 1;
        for (const lat of [-0.95, -0.5, 0, 0.5, 0.95]) {
          const x = xs[i] - (dz / l) * lat * half;
          const z = zs[i] + (dx / l) * lat * half;
          if (x < CITY_ZONE.x0 || x > CITY_ZONE.x1 || z < CITY_ZONE.z0 || z > CITY_ZONE.z1) continue;
          const w = hard.walkTop(x, z);
          if (w !== null && (!ys || w > ys[i] - 0.6)) bad.push(`pavement on ${id} @${x.toFixed(1)},${z.toFixed(1)}`);
        }
      }
    };
    for (const r of plan.roads) across(r.id, r.xs, r.zs, r.half, r.ys);
    for (const st of plan.streets)
      across(
        st.id,
        st.pts.map((p) => p[0]),
        st.pts.map((p) => p[1]),
        st.half,
      );
    // Each mouth reaches the road's edge, and a zebra crosses it.
    let mouths = 0;
    for (const st of plan.streets)
      for (const m of st.mouths) {
        if (!m) continue;
        mouths++;
        const e = world.traffic.edgeDistance(m.x, m.z, 4);
        if (Math.abs(e) > 0.6) bad.push(`street ${st.id} mouth ${e.toFixed(2)} m off the road's edge`);
      }
    expect(mouths).toBeGreaterThan(60);
    const crossed = plan.streets.filter((st) => st.mouths.some((m) => m && plan.zebras.some((z) => Math.hypot((z.ax + z.bx) / 2 - m.x, (z.az + z.bz) / 2 - m.z) < 12))).length;
    expect(crossed / plan.streets.filter((st) => st.mouths.some(Boolean)).length).toBeGreaterThan(0.6);
    // Both ends of every zebra land on pavement, dished to the crossing's level.
    for (const zb of plan.zebras)
      for (const [x, z, y, s] of [
        [zb.ax, zb.az, zb.ay, -1],
        [zb.bx, zb.bz, zb.by, 1],
      ]) {
        const ux = (zb.bx - zb.ax) * s;
        const uz = (zb.bz - zb.az) * s;
        const l = Math.hypot(ux, uz) || 1;
        // (Just past the kerb line: marching squares trims a few cm off a curved kerb.)
        const t = [0.6, 1, 1.4].map((d) => hard.walkTop(x + (ux / l) * d, z + (uz / l) * d)).find((v) => v !== null) ?? null;
        if (t === null) bad.push(`zebra end in the road @${x.toFixed(1)},${z.toFixed(1)}`);
        // (Where the road runs in a cutting the dished kerb stops at the drawn ground: no grass through the paving.)
        else if (Math.abs(t - y) > 0.12 && t > ground(x, z) + 0.12) bad.push(`zebra end kerb ${(t - y).toFixed(2)} m @${x.toFixed(1)},${z.toFixed(1)}`);
      }
    expect(bad.slice(0, 20)).toEqual([]);
  });

  it("meshes the pavement as one closed, single-valued surface that walkTop matches", () => {
    const plan = planOf();
    const ground = drawnGround(world.heightAt);
    const surface = roadSurfaceOf(world);
    const road = (x: number, z: number) => ({ d: world.traffic.edgeDistance(x, z, 4), y: surface(x, z) });
    const bad: string[] = [];
    // Three 96 m windows on the lap (old-town corner, the climb, the quay).
    for (const at of [300, 900, 1500]) {
      const i = Math.round(at / L.step);
      const r = checkHardscape(plan.hard, L.xs[i] - 48, L.zs[i] - 48, L.xs[i] + 48, L.zs[i] + 48, { ground, road });
      expect(r.tops).toBeGreaterThan(500);
      bad.push(...r.bad.map((b) => `@${at}: ${b}`));
    }
    expect(bad.slice(0, 20)).toEqual([]);
  });

  it("stands street trees and lamps on the pavement, never on a carriageway", () => {
    const plan = planOf();
    const bad: string[] = [];
    const things = [...plan.trees.map((t) => ({ ...t, what: "tree", r: 1.2 })), ...plan.lamps.map((l) => ({ ...l, what: "lamp", r: 0.4 }))];
    expect(things.length).toBeGreaterThan(200);
    for (const t of things) {
      const top = plan.hard.walkTop(t.x, t.z);
      if (top === null) bad.push(`${t.what} off the pavement @${t.x.toFixed(1)},${t.z.toFixed(1)}`);
      else if (Math.abs(top - t.y) > 0.03) bad.push(`${t.what} ${(t.y - top).toFixed(2)} m off the pavement top @${t.x.toFixed(1)},${t.z.toFixed(1)}`);
      // Footprint clear of every road (the world's, not only the plan's) and street.
      if (world.traffic.edgeDistance(t.x, t.z, 4) < t.r - 0.15) bad.push(`${t.what} on a road @${t.x.toFixed(1)},${t.z.toFixed(1)}`);
      if (plan.hard.kerbDistance(t.x, t.z) < t.r - 0.01) bad.push(`${t.what} over a kerb @${t.x.toFixed(1)},${t.z.toFixed(1)}`);
    }
    expect(bad.slice(0, 20)).toEqual([]);
  });
});
