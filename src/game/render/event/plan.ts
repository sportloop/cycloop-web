import { wrap } from "../../core/math";
import type { Route } from "../../core/route";
import type { SegmentDefinition } from "../../core/segments";
import type { World } from "../../world/island";
import { bridgeDeckAt } from "../../world/bridgeDeck";
import { roadDistanceOf } from "../roadClearance";
import { ARCH_HALF_SPAN, archSpot, type ArchSpot } from "./archFrame";
import { BARRIER_LATERAL, eventLayout, type EventLayout } from "./layout";

/**
 * Race-day dressing as world props, the same whichever route or direction
 * is ridden: every timed segment on the map gets its gantries, crowds,
 * barriers, billboards and slogans once. Only segment *timing* is route and
 * direction aware (event clock, superfans' chase); a KOM banner seen from the
 * wrong side just faces the other way.
 *
 * - Segments are deduplicated across routes (a segment shared by several
 *   routes — `kom` on the island loop, the island tour and the grand tour —
 *   is one place on the map) and laid out on the shortest route that rides
 *   them (`eventLayout`).
 * - Gantries (`gates`) are merged where two directions' lines meet: one arch,
 *   each face labelled for the riders approaching it.
 * - The layouts are split into compact `sites` (a long climb's start, middle
 *   and summit are kilometres apart) that the event systems stream in and
 *   out by distance.
 * - Barrier runs are laid in world space along the road-edge offset curve
 *   and clipped (`siteBarriers`): never on a paved surface (junction mouths,
 *   other roads, the inside of a tight bend), never across a gantry leg,
 *   never crossing or overlapping another run (lower site index wins).
 * - Spectators are filtered against all of that (`sitePeopleFilter`).
 *
 * Pure functions of the world (memoised per world).
 */

export type GateStyle = "start" | "climb-start" | "climb-end" | "sprint-start" | "sprint-end";

/** One face of a gantry: what riders approaching it on `route` read. */
export type GateFace = { route: Route; d: number; style: GateStyle; seg: SegmentDefinition | null };

export type Gate = {
  id: string;
  /** Spot + heading (local Z along `front.route`'s travel). */
  spot: ArchSpot;
  /** Faces riders on the front route (local -Z side). */
  front: GateFace;
  /** The other direction's line at the same spot (local +Z side), if any. */
  back: GateFace | null;
};

export type Site = {
  index: number;
  key: string;
  route: Route;
  seg: SegmentDefinition;
  layout: EventLayout;
  x: number;
  z: number;
  r: number;
};

export type EventPlan = { world: World; gates: Gate[]; sites: Site[]; roadDistance: (x: number, z: number) => number };

const plans = new WeakMap<World, EventPlan>();

type Unique = { route: Route; seg: SegmentDefinition; sx: number; sz: number; ex: number; ez: number; etx: number; etz: number };

/** Every physical segment once, on the shortest route riding it. */
export function uniqueSegments(world: World): Unique[] {
  const out: Unique[] = [];
  const routes = [...world.routes].sort((a, b) => a.length - b.length || (a.id < b.id ? -1 : 1));
  for (const route of routes) {
    for (const seg of route.segments) {
      const s = route.sample(wrap(seg.start, route.length));
      const e = route.sample(wrap(seg.end, route.length));
      const dup = out.some((u) => Math.hypot(u.sx - s.x, u.sz - s.z) < 30 && Math.hypot(u.ex - e.x, u.ez - e.z) < 30 && u.etx * e.tx + u.etz * e.tz > 0);
      if (!dup) out.push({ route, seg, sx: s.x, sz: s.z, ex: e.x, ez: e.z, etx: e.tx, etz: e.tz });
    }
  }
  return out;
}

const PRIORITY: Record<GateStyle, number> = { "climb-end": 4, "sprint-end": 3, start: 2, "climb-start": 1, "sprint-start": 1 };

function buildGates(world: World, uniques: Unique[], roadDistance: (x: number, z: number) => number): Gate[] {
  const faces: GateFace[] = [];
  // Start / finish lines (one per route start; dedupe below).
  for (const route of [...world.routes].sort((a, b) => a.length - b.length || (a.id < b.id ? -1 : 1))) faces.push({ route, d: 0, style: "start", seg: null });
  for (const u of uniques) {
    const climb = u.seg.kind === "climb";
    faces.push({ route: u.route, d: u.seg.start, style: climb ? "climb-start" : "sprint-start", seg: u.seg });
    faces.push({ route: u.route, d: u.seg.end, style: climb ? "climb-end" : "sprint-end", seg: u.seg });
  }
  const order = faces.map((f, i) => ({ f, i })).sort((a, b) => PRIORITY[b.f.style] - PRIORITY[a.f.style] || a.i - b.i);
  const gates: Gate[] = [];
  for (const { f } of order) {
    const spot = archSpot(f.route, wrap(f.d, f.route.length), roadDistance);
    const hx = Math.sin(spot.heading);
    const hz = Math.cos(spot.heading);
    let merged = false;
    let blocked = false;
    for (const g of gates) {
      const dist = Math.hypot(g.spot.x - spot.x, g.spot.z - spot.z);
      if (dist > 16) continue;
      const dot = hx * Math.sin(g.spot.heading) + hz * Math.cos(g.spot.heading);
      if (dot < -0.85 && !g.back && dist < 14) {
        g.back = f;
        merged = true;
      } else blocked = true;
      break;
    }
    if (merged || blocked) continue;
    gates.push({ id: "", spot, front: f, back: null });
  }
  gates.forEach((g, i) => (g.id = `${g.front.style}-${g.front.seg?.id ?? g.front.route.id}-${i}`));
  return gates;
}

/** Route-distance clusters of a layout's dressing (gap > 300 m splits). */
function splitLayout(layout: EventLayout): EventLayout[] {
  type Item = { from: number; to: number; put: (l: EventLayout) => void };
  const items: Item[] = [];
  for (const z of layout.zones) items.push({ from: z.from, to: z.to, put: (l) => l.zones.push(z) });
  for (const b of layout.barriers) items.push({ from: b.from, to: b.to, put: (l) => l.barriers.push(b) });
  for (const b of layout.billboards) items.push({ from: b.d, to: b.d, put: (l) => l.billboards.push(b) });
  if (layout.roadWriting.to > layout.roadWriting.from) items.push({ from: layout.roadWriting.from, to: layout.roadWriting.to, put: (l) => (l.roadWriting = layout.roadWriting) });
  if (layout.kom) {
    // The superfans' homes (render/event/superfans.ts).
    const E = layout.kom.end;
    const S = layout.kom.start;
    const home = Math.max(E - 560, S + (E - S) * 0.35);
    const kom = layout.kom;
    items.push({ from: home, to: Math.max(E - 470, S + (E - S) * 0.5), put: (l) => (l.kom = kom) });
  }
  items.sort((a, b) => a.from - b.from);
  const out: EventLayout[] = [];
  let cur: EventLayout | null = null;
  let end = -Infinity;
  for (const it of items) {
    if (!cur || it.from - end > 300) {
      cur = { ...layout, kom: undefined, zones: [], barriers: [], billboards: [], roadWriting: { from: 0, to: 0 }, bunting: [], arches: [] };
      out.push(cur);
      end = -Infinity;
    }
    it.put(cur);
    end = Math.max(end, it.to);
  }
  return out;
}

function bounds(route: Route, layout: EventLayout) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const z of layout.zones) (lo = Math.min(lo, z.from)), (hi = Math.max(hi, z.to));
  for (const b of layout.barriers) (lo = Math.min(lo, b.from)), (hi = Math.max(hi, b.to));
  for (const b of layout.billboards) (lo = Math.min(lo, b.d)), (hi = Math.max(hi, b.d));
  if (layout.roadWriting.to > layout.roadWriting.from) (lo = Math.min(lo, layout.roadWriting.from)), (hi = Math.max(hi, layout.roadWriting.to));
  if (layout.kom) {
    const E = layout.kom.end;
    (lo = Math.min(lo, E - 600)), (hi = Math.max(hi, E - 400));
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const n = Math.max(1, Math.ceil((hi - lo) / 15));
  for (let k = 0; k <= n; k += 1) {
    const s = route.sample(wrap(lo + ((hi - lo) * k) / n, route.length));
    minX = Math.min(minX, s.x);
    maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z);
    maxZ = Math.max(maxZ, s.z);
  }
  const x = (minX + maxX) / 2;
  const z = (minZ + maxZ) / 2;
  return { x, z, r: Math.hypot(maxX - minX, maxZ - minZ) / 2 + 20 };
}

export function eventPlan(world: World): EventPlan {
  const cached = plans.get(world);
  if (cached) return cached;
  const roadDistance = roadDistanceOf(world);
  const uniques = uniqueSegments(world);
  const gates = buildGates(world, uniques, roadDistance);
  const sites: Site[] = [];
  const usedIds = new Map<string, number>();
  for (const u of uniques) {
    const full = eventLayout(world, u.route, [u.seg]);
    // Approach billboards belong to a sprint's run-in.
    if (!full.sprint) full.billboards = [];
    const n = usedIds.get(u.seg.id) ?? 0;
    usedIds.set(u.seg.id, n + 1);
    const base = n ? `${u.seg.id}~${n + 1}` : u.seg.id;
    splitLayout(full).forEach((layout, part) => {
      const key = `${base}#${part}`;
      const index = sites.length;
      layout.idPrefix = `${key}:`;
      // Distinct crowd seeds per site (zones restart at 0 in every layout).
      layout.zones = layout.zones.map((z) => ({ ...z, seed: z.seed + index * 17 }));
      sites.push({ index, key, route: u.route, seg: u.seg, layout, ...bounds(u.route, layout) });
    });
  }
  const plan = { world, gates, sites, roadDistance };
  plans.set(world, plan);
  return plan;
}

// ---------------------------------------------------------------------------
// Barriers
// ---------------------------------------------------------------------------

/** Barrier unit length (m) and the gap between units. */
export const BARRIER_UNIT = 2.4;
const UNIT_GAP = 0.05;

export type BarrierUnit = {
  /** Ends (the run's direction of travel A → B), height of the feet. */
  ax: number;
  az: number;
  bx: number;
  bz: number;
  y: number;
  /** Road side of the route (+1 right of travel). */
  side: 1 | -1;
  /** A gap (skipped units) before this one: ad boards restart. */
  gap: boolean;
  /** Route distance of the unit's middle (deck footways). */
  d: number;
};
export type BarrierRun = { area: "kom" | "sprint"; side: 1 | -1; units: BarrierUnit[]; route: Route };

/** Squared distance between segments p1-p2 and q1-q2 (2D). */
export function segDist2(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number) {
  const cross = (ux: number, uz: number, vx: number, vz: number) => ux * vz - uz * vx;
  const d1 = cross(bx - ax, bz - az, cx - ax, cz - az);
  const d2 = cross(bx - ax, bz - az, dx - ax, dz - az);
  const d3 = cross(dx - cx, dz - cz, ax - cx, az - cz);
  const d4 = cross(dx - cx, dz - cz, bx - cx, bz - cz);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  const pt = (px: number, pz: number, sx: number, sz: number, ex: number, ez: number) => {
    const vx = ex - sx;
    const vz = ez - sz;
    const l = vx * vx + vz * vz;
    const t = l > 0 ? Math.max(0, Math.min(1, ((px - sx) * vx + (pz - sz) * vz) / l)) : 0;
    return (sx + vx * t - px) ** 2 + (sz + vz * t - pz) ** 2;
  };
  return Math.min(pt(ax, az, cx, cz, dx, dz), pt(bx, bz, cx, cz, dx, dz), pt(cx, cz, ax, az, bx, bz), pt(dx, dz, ax, az, bx, bz));
}

/** Spatial hash of segments. */
export class SegmentIndex {
  private cells = new Map<number, number[]>();
  readonly segs: number[] = [];
  constructor(private cell = 8) {}
  private key(i: number, j: number) {
    return (i + 32768) * 65536 + (j + 32768);
  }
  add(ax: number, az: number, bx: number, bz: number) {
    const id = this.segs.length / 4;
    this.segs.push(ax, az, bx, bz);
    const c = this.cell;
    for (let i = Math.floor(Math.min(ax, bx) / c); i <= Math.floor(Math.max(ax, bx) / c); i += 1)
      for (let j = Math.floor(Math.min(az, bz) / c); j <= Math.floor(Math.max(az, bz) / c); j += 1) {
        const k = this.key(i, j);
        const list = this.cells.get(k);
        if (list) list.push(id);
        else this.cells.set(k, [id]);
      }
    return id;
  }
  /** Ids of segments within `r` of segment a-b (`skip` excluded). */
  near(ax: number, az: number, bx: number, bz: number, r: number, skip = -1): number[] {
    const c = this.cell;
    const out = new Set<number>();
    for (let i = Math.floor((Math.min(ax, bx) - r) / c); i <= Math.floor((Math.max(ax, bx) + r) / c); i += 1)
      for (let j = Math.floor((Math.min(az, bz) - r) / c); j <= Math.floor((Math.max(az, bz) + r) / c); j += 1) {
        for (const id of this.cells.get(this.key(i, j)) ?? []) {
          if (id === skip || out.has(id)) continue;
          const s = this.segs;
          if (segDist2(ax, az, bx, bz, s[id * 4], s[id * 4 + 1], s[id * 4 + 2], s[id * 4 + 3]) < r * r) out.add(id);
        }
      }
    return [...out];
  }
}

/** Clearance (m) a barrier keeps from a gantry leg, and how far its line is extended past the legs. */
const LEG_CLEAR = 1.2;
const LINE_EXT = 1.6;
/** Minimum spacing (m) between barrier units of different runs / sides. */
const RUN_CLEAR = 0.35;

/** Does segment a-b cross / touch a gantry (its legs or the line between them, extended)? */
export function hitsGate(gates: Gate[], ax: number, az: number, bx: number, bz: number) {
  for (const g of gates) {
    const s = g.spot;
    if (Math.abs(s.x - ax) > 30 || Math.abs(s.z - az) > 30) continue;
    const [l0, l1] = s.legs;
    const ux = (l1[0] - l0[0]) / (ARCH_HALF_SPAN * 2);
    const uz = (l1[1] - l0[1]) / (ARCH_HALF_SPAN * 2);
    const e0x = l0[0] - ux * LINE_EXT;
    const e0z = l0[1] - uz * LINE_EXT;
    const e1x = l1[0] + ux * LINE_EXT;
    const e1z = l1[1] + uz * LINE_EXT;
    if (segDist2(ax, az, bx, bz, e0x, e0z, e1x, e1z) < 0.3 * 0.3) return true;
    for (const [lx, lz] of s.legs) if (segDist2(ax, az, bx, bz, lx, lz, lx, lz) < LEG_CLEAR * LEG_CLEAR) return true;
  }
  return false;
}

/**
 * Barrier runs for a layout, laid along the road-edge offset curve: units are
 * chords of the curve (continuous round the outside of a bend), skipped where
 * the curve folds back or runs over tarmac (the inside of a tight bend, a
 * junction mouth, another road), across a gantry, or within `RUN_CLEAR` of
 * a unit already in `taken` (which they're added to).
 */
export function layoutBarriers(world: World, layout: EventLayout, gates: Gate[], taken: SegmentIndex, roadDistance = roadDistanceOf(world)): BarrierRun[] {
  const route = layout.route;
  const L = route.length;
  const runs: BarrierRun[] = [];
  for (const run of layout.barriers) {
    for (const side of [-1, 1] as const) {
      // Offset polyline, 0.5 m steps.
      const pts: { x: number; z: number; y: number; tx: number; tz: number; lat: number; ok: boolean }[] = [];
      for (let d = run.from; d <= run.to + 1e-6; d += 0.5) {
        const dd = wrap(d, L);
        const s = route.sample(dd);
        const lat = BARRIER_LATERAL + route.halfWidthAt(dd) - 4;
        // On a deck without a footway the parapet is the barrier (a unit there would stand in it).
        const deck = bridgeDeckAt(world, route.id, dd);
        pts.push({ x: s.x - s.tz * lat * side, z: s.z + s.tx * lat * side, y: s.y - 0.24, tx: s.tx, tz: s.tz, lat, ok: !(deck && !deck.footway) });
      }
      const units: BarrierUnit[] = [];
      let gap = false;
      let prev = -1;
      // Cursor on the polyline: segment k, parameter t.
      const at = (k: number, t: number) => ({ x: pts[k].x + (pts[k + 1].x - pts[k].x) * t, z: pts[k].z + (pts[k + 1].z - pts[k].z) * t });
      let ck = 0;
      let ct = 0;
      while (ck < pts.length - 1) {
        const a = at(ck, ct);
        // Chord end: the first point along the curve one unit (straight line) from a.
        let ek = -1;
        let et = 0;
        for (let k = ck; k < pts.length - 1; k += 1) {
          const p0 = k === ck ? a : pts[k];
          const q = pts[k + 1];
          if (Math.hypot(q.x - a.x, q.z - a.z) < BARRIER_UNIT) continue;
          // |p0 + (q - p0)s - a| = UNIT, s in [0, 1].
          const vx = q.x - p0.x;
          const vz = q.z - p0.z;
          const wx = p0.x - a.x;
          const wz = p0.z - a.z;
          const A = vx * vx + vz * vz;
          const B = 2 * (vx * wx + vz * wz);
          const C = wx * wx + wz * wz - BARRIER_UNIT * BARRIER_UNIT;
          const sol = (-B + Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A);
          const sk = Math.min(1, Math.max(0, sol));
          ek = k;
          et = k === ck ? ct + (1 - ct) * sk : sk;
          break;
        }
        if (ek < 0) break;
        const b = at(ek, et);
        const ux = (b.x - a.x) / BARRIER_UNIT;
        const uz = (b.z - a.z) / BARRIER_UNIT;
        const mid = pts[Math.min(pts.length - 1, Math.round((ck + ct + ek + et) / 2))];
        let ok = true;
        for (let k = ck; k <= ek + 1 && ok; k += 1) ok = pts[k].ok;
        // Runs along the road (the offset curve folds back on the inside of a tight bend).
        if (ok && ux * mid.tx + uz * mid.tz < 0.8) ok = false;
        // Off every paved surface, and not over this route's own road (the inside of a bend).
        if (ok)
          for (const [x, z] of [
            [a.x, a.z],
            [(a.x + b.x) / 2, (a.z + b.z) / 2],
            [b.x, b.z],
          ]) {
            const near = route.nearest(x, z, mid.lat);
            if (roadDistance(x, z) < 0.3 || (near && near.distance < mid.lat - 0.35)) {
              ok = false;
              break;
            }
          }
        if (ok && hitsGate(gates, a.x, a.z, b.x, b.z)) ok = false;
        if (ok && taken.near(a.x, a.z, b.x, b.z, RUN_CLEAR, prev).length) ok = false;
        if (ok) {
          prev = taken.add(a.x, a.z, b.x, b.z);
          const midK = Math.min(pts.length - 1, Math.round((ck + ct + ek + et) / 2));
          units.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, y: Math.min(pts[ck].y, mid.y, pts[ek + 1].y), side, gap, d: wrap(run.from + midK * 0.5, L) });
          gap = false;
        } else {
          gap = true;
          prev = -1;
        }
        // Next unit: a small gap further along.
        let rest = UNIT_GAP;
        ck = ek;
        ct = et;
        while (ck < pts.length - 1) {
          const segLen = Math.hypot(pts[ck + 1].x - pts[ck].x, pts[ck + 1].z - pts[ck].z) || 1e-6;
          const left = (1 - ct) * segLen;
          if (left > rest) {
            ct += rest / segLen;
            break;
          }
          rest -= left;
          ck += 1;
          ct = 0;
        }
      }
      if (units.length) runs.push({ area: run.area, side, units, route });
    }
  }
  return runs;
}

const siteRuns = new WeakMap<EventPlan, Map<number, BarrierRun[]>>();

/** Sites whose bounds overlap site i's (by index). */
export function overlapping(plan: EventPlan, i: number, pad = 30): number[] {
  const a = plan.sites[i];
  const out: number[] = [];
  for (const b of plan.sites) if (b.index !== i && Math.hypot(a.x - b.x, a.z - b.z) < a.r + b.r + pad) out.push(b.index);
  return out;
}

/**
 * Site i's barrier runs, clipped against every lower-index site it overlaps
 * (so the result doesn't depend on which sites happen to be built).
 */
export function siteBarriers(plan: EventPlan, i: number): BarrierRun[] {
  let memo = siteRuns.get(plan);
  if (!memo) siteRuns.set(plan, (memo = new Map()));
  const got = memo.get(i);
  if (got) return got;
  // Lower overlapping sites first (recursively memoised), then this one against them.
  const taken = new SegmentIndex();
  for (const j of overlapping(plan, i).filter((j) => j < i)) for (const run of siteBarriers(plan, j)) for (const u of run.units) taken.add(u.ax, u.az, u.bx, u.bz);
  const runs = layoutBarriers(plan.world, plan.sites[i].layout, plan.gates, taken, plan.roadDistance);
  memo.set(i, runs);
  return runs;
}

/** All barrier units of the sites overlapping site i (and its own), indexed. */
function barriersAround(plan: EventPlan, i: number): SegmentIndex {
  const idx = new SegmentIndex();
  for (const j of [i, ...overlapping(plan, i)]) for (const run of siteBarriers(plan, j)) for (const u of run.units) idx.add(u.ax, u.az, u.bx, u.bz);
  return idx;
}

/** Is (x, z) within r of a gantry leg? */
export function nearGateLeg(gates: Gate[], x: number, z: number, r: number) {
  for (const g of gates) {
    const s = g.spot;
    if (Math.abs(s.x - x) > ARCH_HALF_SPAN + r + 1 || Math.abs(s.z - z) > ARCH_HALF_SPAN + r + 1) continue;
    for (const [lx, lz] of s.legs) if ((lx - x) ** 2 + (lz - z) ** 2 < r * r) return true;
  }
  return false;
}

/** A spectator test for site i: clear of gantry legs and every barrier around (people stand behind them, not in them). */
export function sitePeopleFilter(plan: EventPlan, i: number): (x: number, z: number) => boolean {
  const idx = barriersAround(plan, i);
  return (x, z) => !nearGateLeg(plan.gates, x, z, 1.4) && !idx.near(x, z, x, z, 0.55).length;
}
