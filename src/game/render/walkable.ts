import type { Hardscape } from "./mainland/hardscape";
import type { World } from "../world/island";
import { drawnGround } from "./mainland/drawnGround";
import { roadSurfaceOf } from "./roadClearance";
import { declareCadenceWalkable } from "./mainland/cadence/walkable";

/**
 * Where feet go: ONE query for the top of whatever is walkable at (x, z) —
 * a town's hardscape (pavement, square, quay), else a road's surface, else
 * the ground as drawn. Every placer of standing things (event crowds,
 * superfans, barriers and their feet, hay bales, gantry feet, crit fans,
 * street furniture, lamps, town folk, trees) asks this, so nothing stands on
 * the terrain under a raised pavement (buried ankles) or floats over it.
 *
 * Towns feed it: each registers a provider over its bounds — Port Cadence
 * from its city plan (render/mainland/cadence/plan.ts, one hardscape for the
 * whole city), the villages and the market town from their kits. A provider
 * that isn't there yet can be waited for (`walkableReady`): Port Cadence's
 * plan is driven to completion a slice at a time, a kit-fed one is waited on
 * (bounded) — so sliced placers (event sites) yield until the surface under
 * them is known.
 */

export type Bounds = { x0: number; x1: number; z0: number; z1: number };

export type WalkableProvider = Bounds & {
  id: string;
  /** Top of the walkable surface here, or null (not this town's hardscape: a carriageway, outside). */
  top: (x: number, z: number) => number | null;
  /** The surface itself (dev audits: game/dev/hardscapeAudit.ts). */
  hard?: Hardscape;
};

/** A town whose surface is on its way: `drive` advances its plan (sliced); `ready` says it's there (default: registered). */
export type WalkableExpected = Bounds & { id: string; ready?: () => boolean; drive?: () => Generator<void, unknown> };

const providers = new Map<string, WalkableProvider>();
const expected = new Map<string, WalkableExpected>();
const drivers = new Map<string, Generator<void, unknown>>();

/** Every registered town surface (dev audits). */
export function walkableProviders(): WalkableProvider[] {
  return [...providers.values()];
}

const listeners = new Set<(p: WalkableProvider) => void>();

/** Hear of each town surface as it is registered (scenery scattered before it clears off its paving). */
export function onWalkableRegistered(cb: (p: WalkableProvider) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Register (or replace) a town's walkable surface. */
export function registerWalkable(p: WalkableProvider) {
  providers.set(p.id, p);
  drivers.delete(p.id);
  for (const cb of listeners) cb(p);
}

/** Declare a town whose surface will be registered (placers near it wait for it). */
export function expectWalkable(e: WalkableExpected) {
  if (!expected.has(e.id)) expected.set(e.id, e);
}

/** Is any town's surface pending over the disc (x, z, r)? */
function pendingNear(x: number, z: number, r: number) {
  const out: WalkableExpected[] = [];
  for (const e of expected.values()) if (!(e.ready ? e.ready() : providers.has(e.id)) && x + r > e.x0 && x - r < e.x1 && z + r > e.z0 && z - r < e.z1) out.push(e);
  return out;
}

/**
 * Wait (sliced) until every town surface over the disc is known: plans with a
 * driver are advanced, kit-fed ones are waited for — at most `maxMs`, then
 * placement goes ahead on what is known.
 */
export function* walkableReady(x: number, z: number, r: number, maxMs = 15000): Generator<void, void> {
  const t0 = typeof performance !== "undefined" ? performance.now() : 0;
  for (;;) {
    const list = pendingNear(x, z, r);
    if (!list.length) return;
    let drove = false;
    for (const e of list) {
      if (!e.drive) continue;
      let g = drivers.get(e.id);
      if (!g) drivers.set(e.id, (g = e.drive()));
      const res = g.next();
      drove = true;
      if (res.done) drivers.delete(e.id);
    }
    if (!drove && typeof performance !== "undefined" && performance.now() - t0 > maxMs) return;
    yield;
  }
}

/** `walkableReady`, run to completion (tests, synchronous placers). */
export function walkableReadyNow(x: number, z: number, r: number) {
  const g = walkableReady(x, z, r, 0);
  for (let i = 0; i < 1e7; i++) if (g.next().done) return;
}

/** Provider top at (x, z), or null (no town's hardscape here). */
export function hardscapeTop(x: number, z: number): number | null {
  for (const p of providers.values()) {
    if (x < p.x0 || x > p.x1 || z < p.z0 || z > p.z1) continue;
    const y = p.top(x, z);
    if (y !== null) return y;
  }
  return null;
}

/** Test hook: forget every registered surface. */
export function resetWalkable() {
  providers.clear();
  expected.clear();
  drivers.clear();
}

export type Walkable = {
  /** Top of the walkable surface at (x, z): hardscape, else a road, else the drawn ground. */
  topAt: (x: number, z: number) => number;
  /**
   * Floor under a footprint of radius `r` at (x, z): the hardscape / road top
   * at its centre, or the lowest drawn ground under it (never hovering on
   * convex ground).
   */
  floorAt: (x: number, z: number, r?: number) => number;
  /** What's there: "hard" (a town's hardscape), "road", or "ground". */
  kindAt: (x: number, z: number) => "hard" | "road" | "ground";
};

const cache = new WeakMap<World, Walkable>();

export function walkableOf(world: World): Walkable {
  let w = cache.get(world);
  if (w) return w;
  const ground = drawnGround(world.heightAt);
  const road = roadSurfaceOf(world);
  declareCadenceWalkable(world);
  const kindAt = (x: number, z: number) => (hardscapeTop(x, z) !== null ? "hard" : road(x, z) !== null ? "road" : "ground");
  const topAt = (x: number, z: number) => hardscapeTop(x, z) ?? road(x, z) ?? ground(x, z);
  const floorAt = (x: number, z: number, r = 0.25) => {
    const h = hardscapeTop(x, z);
    if (h !== null) return h;
    const rd = road(x, z);
    if (rd !== null) return rd;
    let y = ground(x, z);
    if (r > 0) for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) y = Math.min(y, ground(x + dx, z + dz));
    return y;
  };
  w = { topAt, floorAt, kindAt };
  cache.set(world, w);
  return w;
}

/** Shorthand: `walkableOf(world).topAt`. */
export function walkableTopAt(world: World) {
  return walkableOf(world).topAt;
}
