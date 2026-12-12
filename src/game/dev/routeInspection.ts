import type { World } from "../world/island";
import { LOOP_ROAD } from "../world/roadNetwork";

/**
 * Route-wide measurements for world/__tests__/routeInspection.test.ts: the
 * ride profile of every route and the drawn ground along every road a route
 * rides. Pure data (no three.js), so it runs in node.
 */

export type Finding = {
  check: "coverage" | "step" | "grade" | "climb-dip" | "terrain-over" | "drop";
  /** Edge the finding is on, and the edge distance (m). */
  edge: string;
  s: number;
  text: string;
};

/** Max rise between consecutive samples (m) — or the grade limit's own rise over a sample, if larger. */
export const MAX_STEP = 0.3;
export const MAX_GRADE = 0.16;
const GRADE_WINDOW = 10;
/** A KOM mustn't lose more than this (m) in its first `CLIMB_HEAD` m. */
export const CLIMB_DIP = 1.5;
const CLIMB_HEAD = 500;
/** Drawn terrain may stand this far over a road's surface (m) — the lattice's own rounding. */
const OVER = 0.5;
/**
 * Sheer drop: ground within `DROP_REACH` m of the paved edge more than `DROP` m
 * under the road, and steeper than 1:1 from the edge to there (a 2 m fall over
 * 4 m is an embankment, not a drop).
 */
const DROP = 2;
const DROP_REACH = 4;

/** Group consecutive hits on an edge into runs (one finding per run). */
function runs(found: { s: number; v: number; note: string }[], gap: number) {
  const out: { from: number; to: number; worst: number; note: string }[] = [];
  for (const f of found) {
    const last = out[out.length - 1];
    if (last && f.s - last.to <= gap) {
      last.to = f.s;
      if (f.v > last.worst) {
        last.worst = f.v;
        last.note = f.note;
      }
    } else out.push({ from: f.s, to: f.s, worst: f.v, note: f.note });
  }
  return out;
}

export function inspectRoutes(world: World, ground: (x: number, z: number) => number): Finding[] {
  const out: Finding[] = [];

  // --- Ride profile, per route (what the rider feels) -------------------------------
  const seen = new Set<string>();
  for (const r of world.routes) {
    if (r.count < 10) out.push({ check: "coverage", edge: "", s: 0, text: `${r.id}: only ${r.count} samples` });
    const where = (d: number) => {
      const e = world.toEdge(r.id, d);
      return e ? { edge: e.edge, s: Math.round(e.s) } : { edge: "?", s: 0 };
    };
    const once = (key: string) => {
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    };
    const maxStep = Math.max(MAX_STEP, MAX_GRADE * r.step) + 1e-3;
    const w = Math.max(1, Math.round(GRADE_WINDOW / r.step));
    const steps: { s: number; v: number; note: string }[] = [];
    const grades: { s: number; v: number; note: string }[] = [];
    // Open (point-to-point) routes: the last sample doesn't join the first.
    for (let i = 1; i < r.count; i += 1) {
      const d = Math.abs(r.elevations[i] - r.elevations[i - 1]);
      if (d > maxStep) steps.push({ s: i * r.step, v: d, note: `${d.toFixed(2)} m` });
      if (i >= w) {
        const g = Math.abs(r.elevations[i] - r.elevations[i - w]) / (w * r.step);
        if (g > MAX_GRADE + 1e-3) grades.push({ s: i * r.step, v: g, note: `${(g * 100).toFixed(1)} %` });
      }
    }
    for (const [check, list] of [["step", steps], ["grade", grades]] as const)
      for (const run of runs(list, 20)) {
        const at = where(run.from);
        if (!once(`${check}|${at.edge}|${Math.round(at.s / 50)}`)) continue;
        out.push({ check, ...at, text: `${r.id} ${Math.round(run.from)}–${Math.round(run.to)} m (${at.edge} ${at.s}): ${check} ${run.note}` });
      }
    for (const sg of r.segments) {
      if (sg.kind !== "climb") continue;
      const e0 = r.elevationAt(sg.start);
      let lo = e0;
      let loAt = sg.start;
      for (let d = sg.start; d <= Math.min(sg.end, sg.start + CLIMB_HEAD); d += r.step) {
        const e = r.elevationAt(d);
        if (e < lo) {
          lo = e;
          loAt = d;
        }
      }
      if (e0 - lo > CLIMB_DIP) {
        const at = where(loAt);
        out.push({ check: "climb-dip", ...at, text: `${r.id} ${sg.id}: drops ${(e0 - lo).toFixed(1)} m by ${Math.round(loAt)} m (start ${Math.round(sg.start)}; ${at.edge} ${at.s})` });
      }
    }
  }

  // --- Drawn ground along every ridden road -----------------------------------------
  const ridden = new Map<string, string>();
  for (const r of world.routes) for (const l of world.legs(r.id)) if (!ridden.has(l.edge)) ridden.set(l.edge, r.id);
  const ledgeOf = new Map(world.routeRoads.filter((q) => q.ledge).map((q) => [q.id, q] as const));
  for (const [id, routeId] of ridden) {
    const e = world.roads.edge(id);
    if (!e || e.hidden) continue;
    const L = e.line;
    const half = e.style.half;
    const rr = ledgeOf.get(id);
    const over: { s: number; v: number; note: string }[] = [];
    const drop: { s: number; v: number; note: string }[] = [];
    for (let i = 2; i < L.count - 2; i += 2) {
      const s = i * L.step;
      if (e.bridges.some(([a, b]) => s >= a - 8 && s <= b + 8)) continue;
      // Tunnels: the rock over the road is the tunnel's own (world/__tests__/ashcrown.test.ts checks the bore).
      if (e.tunnels?.some(([a, b]) => s >= a - 4 && s <= b + 4)) continue;
      // The loop road's overpass over the carriageway (world/traffic.ts junction).
      const overpass = id === LOOP_ROAD && Math.abs(s - world.traffic.junction.routeD) < 60;
      const y = (lat: number) => L.ys[i] + (e.bank ? e.bank[i] * lat : 0);
      for (const o of [-0.95, 0, 0.95]) {
        const lat = o * half;
        const d = ground(L.xs[i] - L.tzs[i] * lat, L.zs[i] + L.txs[i] * lat) - y(lat);
        if (d > OVER) over.push({ s, v: d, note: `${d.toFixed(1)} m over @${Math.round(L.xs[i])},${Math.round(L.zs[i])}` });
      }
      for (const side of [-1, 1]) {
        let worst = 0;
        for (let off = 1; off <= DROP_REACH; off += 1) {
          const lat = side * (half + off);
          const x = L.xs[i] - L.tzs[i] * lat;
          const z = L.zs[i] + L.txs[i] * lat;
          // Another road alongside (junction mouths, parallel lanes) isn't a drop.
          if (world.traffic.edgeDistance(x, z, 2) < 0) continue;
          const fall = y(side * half) - ground(x, z);
          if (fall > Math.max(DROP, off + 0.5)) worst = Math.max(worst, fall);
        }
        // Ledge roads (RouteRoad.ledge) are cliff roads with a parapet on the drop side (river / Ashcrown kits).
        const ledge = rr?.ledge ? rr.ledge[Math.min(rr.count - 1, Math.round((s / rr.length) * (rr.count - 1)))] > 0.5 : false;
        if (worst > 0 && !overpass && !ledge) {
          drop.push({ s, v: worst, note: `${worst.toFixed(1)} m ${side < 0 ? "left" : "right"} @${Math.round(L.xs[i])},${Math.round(L.zs[i])}` });
        }
      }
    }
    for (const run of runs(over, 12))
      out.push({ check: "terrain-over", edge: id, s: run.from, text: `${id} ${run.from}–${run.to} (e.g. ${routeId}): terrain ${run.note}` });
    for (const run of runs(drop, 12))
      out.push({ check: "drop", edge: id, s: run.from, text: `${id} ${run.from}–${run.to} (e.g. ${routeId}): drop ${run.note}` });
  }
  return out;
}
