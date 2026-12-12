import { getWorld, ROAD_WIDTH } from "../island";
import { createMainlandScatter } from "../../render/workers/mainlandScatter";
import { ARCH_BEND, ARCH_HALF_SPAN, ARCH_REACH, archSpot } from "../../render/event/archFrame";
import { inspectRoutes, type Finding } from "../../dev/routeInspection";

/**
 * Route-wide inspection: every route, along its whole length, for the issue
 * classes riders report (steps and dips in the road, terrain over the road,
 * sheer drops beside it, gantries askew). Built scenery is inspected in the
 * browser: `__cycloopAudit()` (in the road) and `__cycloopPropAudit()`
 * (floating / buried), src/game/dev/.
 *
 * Real failures that belong to work in progress are listed in `KNOWN` with
 * their owner and reason instead of loosening a threshold; an entry that no
 * longer matches anything is reported so it can be dropped.
 */

const LEG_FOOT = 2;

type Known = { check: Finding["check"]; where: RegExp; from?: number; to?: number; owner: string; why: string };

/**
 * Known failures (route-agnostic: `where` matches the edge id the finding is
 * on, `from`/`to` the edge distance). Each needs an owner and a reason.
 */
const KNOWN: Known[] = [];

describe("route inspection", () => {
  const world = getWorld();
  const scatter = createMainlandScatter(world, {});
  const report = inspectRoutes(world, scatter.surface);
  const known = (f: Finding) => KNOWN.find((k) => k.check === f.check && k.where.test(f.edge) && (k.from === undefined || f.s >= k.from) && (k.to === undefined || f.s <= k.to));
  const unexplained = (check: Finding["check"]) => report.filter((f) => f.check === check && !known(f)).map((f) => f.text);

  afterAll(() => {
    const listed = report.filter((f) => known(f));
    if (listed.length) console.log(`route inspection — known failures (${listed.length}):\n` + listed.map((f) => `  [${known(f)!.owner}] ${f.text}`).join("\n"));
    const stale = KNOWN.filter((k) => !report.some((f) => known(f) === k));
    if (stale.length) console.log("route inspection — KNOWN entries that no longer match (drop them):\n" + stale.map((k) => `  ${k.check} ${k.where} (${k.owner})`).join("\n"));
  });

  it("covers every route", () => {
    expect(world.routes.length).toBeGreaterThan(30);
    expect(report.filter((f) => f.check === "coverage")).toEqual([]);
  });

  it("road profile: no step over 0.3 m between samples (or the 16 % grade's own rise)", () => {
    expect(unexplained("step")).toEqual([]);
  });

  it("road profile: no 10 m over 16 %", () => {
    expect(unexplained("grade")).toEqual([]);
  });

  it("climbs: no KOM loses over 1.5 m in its first 500 m", () => {
    expect(unexplained("climb-dip")).toEqual([]);
  });

  it("drawn terrain stays under every ridden road", () => {
    expect(unexplained("terrain-over")).toEqual([]);
  });

  it("no sheer drop beside a road: within 4 m of the edge the ground falls no more than 2 m, nor steeper than 1:1 (bridges, walled ledges excepted)", () => {
    expect(unexplained("drop")).toEqual([]);
  });

  it("gantries are square to the road, centred, and stand off the tarmac on the ground", () => {
    // Any road's paved edge (as render/roadClearance.ts roadDistanceOf, which needs three.js).
    const roadDistance = (x: number, z: number) => {
      const loop = world.route.nearest(x, z, ROAD_WIDTH / 2 + 40);
      return Math.min(world.traffic.edgeDistance(x, z, 40), loop ? loop.distance - ROAD_WIDTH / 2 : 40);
    };
    const bad: string[] = [];
    for (const r of world.routes) {
      const marks: [string, number][] = [["start", 0]];
      for (const sg of r.segments) marks.push([`${sg.id}-start`, sg.start], [`${sg.id}-end`, sg.end]);
      for (const [name, d] of marks) {
        const f = archSpot(r, d, roadDistance);
        if (Math.abs(f.d - d) > ARCH_REACH) bad.push(`${r.id} ${name}@${Math.round(d)}: moved ${Math.round(f.d - d)} m`);
        const e = world.toEdge(r.id, f.d);
        const edge = e && world.roads.edge(e.edge);
        if (!e || !edge) {
          bad.push(`${r.id} ${name}@${Math.round(d)}: not on a road`);
          continue;
        }
        const L = edge.line;
        const at = (s: number) => {
          const u = Math.max(0, Math.min((L.count - 1) * L.step, s)) / L.step;
          const i = Math.min(L.count - 2, Math.floor(u));
          const t = u - i;
          return { x: L.xs[i] + (L.xs[i + 1] - L.xs[i]) * t, y: L.ys[i] + (L.ys[i + 1] - L.ys[i]) * t, z: L.zs[i] + (L.zs[i + 1] - L.zs[i]) * t };
        };
        const c = at(e.s);
        const a = at(e.s - 3 * e.dir);
        const b = at(e.s + 3 * e.dir);
        const road = Math.atan2(b.x - a.x, b.z - a.z);
        const skew = Math.abs((((f.heading - road) * 180) / Math.PI + 540) % 360 - 180);
        // Off centre: lateral distance to the drawn centreline (route and edge distances can differ a little along the road).
        let off = Infinity;
        for (let k = -12; k <= 12; k += 0.5) {
          const p = at(e.s + k);
          const q = at(e.s + k + 0.5);
          const lx = q.x - p.x;
          const lz = q.z - p.z;
          const len = Math.hypot(lx, lz) || 1;
          const t = Math.max(0, Math.min(1, ((f.x - p.x) * lx + (f.z - p.z) * lz) / (len * len)));
          off = Math.min(off, Math.hypot(f.x - p.x - lx * t, f.z - p.z - lz * t));
        }
        const where = `${r.id} ${name}@${Math.round(d)}${f.d !== d ? `→${Math.round(f.d)}` : ""} (${e.edge} ${Math.round(e.s)}, ${Math.round(f.x)},${Math.round(f.z)})`;
        // At an edge's end the next edge carries on (the bend check covers the join).
        const atEnd = e.s < 3 || e.s > (L.count - 1) * L.step - 3;
        if (skew > 5 && !atEnd) bad.push(`${where}: ${skew.toFixed(1)}° off square`);
        if (f.bend > ARCH_BEND) bad.push(`${where}: on a ${f.bend.toFixed(0)}° bend`);
        if (off > 0.3) bad.push(`${where}: ${off.toFixed(2)} m off centre`);
        for (const side of [-1, 1]) {
          const [lx, lz] = f.legs[side < 0 ? 0 : 1];
          expect(Math.hypot(lx - f.x, lz - f.z)).toBeCloseTo(ARCH_HALF_SPAN, 3);
          if (roadDistance(lx, lz) < 0) bad.push(`${where}: ${side < 0 ? "left" : "right"} leg on the tarmac`);
          // Bridge decks: the leg stands on the deck, not the ground under it.
          if (edge.bridges.some(([p, q]) => e.s >= p - 4 && e.s <= q + 4)) continue;
          const gap = f.y - scatter.surface(lx, lz);
          // The leg's ballast block reaches LEG_FOOT under the road (render/event/arches.ts).
          if (gap > LEG_FOOT) bad.push(`${where}: ${side < 0 ? "left" : "right"} leg ${gap.toFixed(1)} m over the ground`);
          if (gap < -1.5) bad.push(`${where}: ${side < 0 ? "left" : "right"} leg ${(-gap).toFixed(1)} m into the ground`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
