import { edgeLength, isTourEdge } from "./grandTour";
import type { RoadNetwork } from "./roadNetwork";

/**
 * Ride-every-road progress and the achievements built on it.
 *
 * Every rideable road edge (world/grandTour.ts `isTourEdge`, minus the
 * `hidden` ones — the drawbridge deck and the velodrome track, ridden only
 * as part of their roads) is cut into `BUCKET_M` buckets; a bucket is ridden
 * once the rider's position falls in it on any route, either way. A road
 * counts as ridden at `RIDDEN_SHARE` of its buckets. Saved in localStorage
 * (per browser, like segment PBs).
 *
 * Achievements: Tour of Cycloopia — every road ridden (or a full lap of the
 * Tour of Cycloopia route, which rides them all).
 */

export const ROAD_COVERAGE_KEY = "cycloop:roads-ridden";
export const BUCKET_M = 20;
export const RIDDEN_SHARE = 0.9;

export type Achievement = { id: string; name: string; detail: string };

export const ACHIEVEMENTS = {
  tour: { id: "tour-of-cycloopia", name: "Tour of Cycloopia", detail: "Rode every road in Cycloopia" },
} satisfies Record<string, Achievement>;

export type CoverageRoad = { id: string; name: string; length: number };

/** The roads that count (registry order). */
export function coverageRoads(roads: RoadNetwork): CoverageRoad[] {
  return roads.edges.filter((e) => isTourEdge(e) && !e.hidden).map((e) => ({ id: e.id, name: e.name, length: edgeLength(e) }));
}

type Saved = { v: 1; edges: Record<string, string>; awards: Record<string, number> };

function encode(bits: Uint8Array): string {
  let s = "";
  for (const b of bits) s += String.fromCharCode(b);
  return btoa(s);
}

function decode(s: string, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  try {
    const raw = atob(s);
    for (let i = 0; i < Math.min(bytes, raw.length); i += 1) out[i] = raw.charCodeAt(i);
  } catch {
    // corrupt entry: start the road over
  }
  return out;
}

type Track = { road: CoverageRoad; buckets: number; bits: Uint8Array; covered: number; ridden: boolean };

export class RoadCoverage {
  private tracks = new Map<string, Track>();
  private awards: Record<string, number>;
  private last: { edge: string; b: number } | null = null;
  /** Something changed since the last `toJSON()`. */
  dirty = false;

  constructor(readonly roads: CoverageRoad[], saved?: Partial<Saved> | null) {
    this.awards = { ...(saved?.awards ?? {}) };
    for (const road of roads) {
      const buckets = Math.max(1, Math.ceil(road.length / BUCKET_M));
      const bytes = Math.ceil(buckets / 8);
      const bits = saved?.edges?.[road.id] ? decode(saved.edges[road.id], bytes) : new Uint8Array(bytes);
      // Bits past the end (the road got shorter) don't count.
      if (buckets % 8) bits[bytes - 1] &= (1 << buckets % 8) - 1;
      let covered = 0;
      for (const b of bits) for (let v = b; v; v &= v - 1) covered += 1;
      this.tracks.set(road.id, { road, buckets, bits, covered, ridden: covered >= RIDDEN_SHARE * buckets });
    }
  }

  private mark(t: Track, b: number) {
    if (b < 0 || b >= t.buckets) return;
    const m = 1 << (b & 7);
    if (t.bits[b >> 3] & m) return;
    t.bits[b >> 3] |= m;
    t.covered += 1;
    this.dirty = true;
  }

  /**
   * The rider is on `edge` at edge distance `s`. Returns the road if this
   * made it ridden. Consecutive visits on the same road fill the buckets in
   * between (a fast frame can skip one); jumps (teleports) don't.
   */
  visit(edge: string, s: number): CoverageRoad | null {
    const t = this.tracks.get(edge);
    if (!t) {
      this.last = null;
      return null;
    }
    const b = Math.floor(s / BUCKET_M);
    const prev = this.last?.edge === edge ? this.last.b : null;
    if (prev !== null && Math.abs(prev - b) <= 3) for (let k = Math.min(prev, b); k <= Math.max(prev, b); k += 1) this.mark(t, k);
    else this.mark(t, b);
    this.last = { edge, b };
    if (!t.ridden && t.covered >= RIDDEN_SHARE * t.buckets) {
      t.ridden = true;
      return t.road;
    }
    return null;
  }

  /** Forget the last position (after a teleport / route switch). */
  lift() {
    this.last = null;
  }

  isRidden(id: string) {
    return this.tracks.get(id)?.ridden ?? false;
  }

  /** Share of a road's buckets ridden (0..1). */
  share(id: string) {
    const t = this.tracks.get(id);
    return t ? t.covered / t.buckets : 0;
  }

  progress(): { ridden: number; total: number } {
    let ridden = 0;
    for (const t of this.tracks.values()) if (t.ridden) ridden += 1;
    return { ridden, total: this.tracks.size };
  }

  get complete() {
    const p = this.progress();
    return p.total > 0 && p.ridden === p.total;
  }

  hasAward(id: string) {
    return id in this.awards;
  }

  /** Grant an achievement; true if it's new. */
  award(id: string, at = Date.now()): boolean {
    if (id in this.awards) return false;
    this.awards[id] = at;
    this.dirty = true;
    return true;
  }

  toJSON(): Saved {
    const edges: Record<string, string> = {};
    for (const [id, t] of this.tracks) if (t.covered) edges[id] = encode(t.bits);
    return { v: 1, edges, awards: { ...this.awards } };
  }
}

export function loadCoverage(roads: RoadNetwork): RoadCoverage {
  let saved: Partial<Saved> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(ROAD_COVERAGE_KEY) || "null") as Partial<Saved> | null;
  } catch {
    saved = null;
  }
  return new RoadCoverage(coverageRoads(roads), saved);
}

export function saveCoverage(c: RoadCoverage) {
  try {
    localStorage.setItem(ROAD_COVERAGE_KEY, JSON.stringify(c.toJSON()));
    c.dirty = false;
  } catch {
    // storage unavailable
  }
}
