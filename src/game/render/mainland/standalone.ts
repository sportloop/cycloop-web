/**
 * Standalone buildings out in the country (farmhouses, cottages, keepers'
 * houses, huts, chapels — not town lots): every one has to make sense where
 * it stands. Kits register them here (`registerBuilding`) so the dev audit
 * (src/game/dev/buildingAudit.ts, `__cycloopBuildingAudit()`) can check
 * them all world-wide, and seat them with `flattestSite`.
 *
 * The rules (`BUILDING_RULES`):
 *  - flat enough: the drawn ground under the footprint varies < 1.5 m
 *    (no house hanging off a slope on a tall plinth, none dug in);
 *  - reachable: within 40 m of a road / track (or it declares its own
 *    access: a jetty, a path along a wall — `access`);
 *  - dry: not standing in the sea or a lake (unless it is a boathouse /
 *    jetty hut — `water`).
 */

export const BUILDING_RULES = {
  /** Max ground height range under the footprint (m). */
  range: 1.5,
  /** Max exposed plinth: floor above the lowest ground under the footprint (m). */
  plinth: 2,
  /** Max floor below the highest ground under it (dug in), m. */
  dug: 0.4,
  /** Max distance from the footprint's edge to a road (m). */
  access: 40,
};

export type Standalone = {
  /** What it is ("keeper's cottage", "lock cottage 2"...). */
  name: string;
  x: number;
  z: number;
  /** Footprint (m) along local X / Z, turned by `yaw` (three.js Y rotation). */
  w: number;
  d: number;
  yaw: number;
  /** Ground-floor level (world y). */
  floor: number;
  /** Stands at / over the water on purpose (boathouse, jetty hut): skip the dry-land check. */
  water?: boolean;
  /** Reached some other way than a road within `BUILDING_RULES.access` (say how). */
  access?: string;
  /**
   * Built into a slope on purpose, on a stepped / concrete base (say what):
   * waives the flatness and plinth rules (not the dug-in one). E.g. a lift
   * station whose line is fixed.
   */
  terraced?: string;
};

let log: (Standalone & { kit: string })[] | null = null;
let kitName = "";

/** Dev audit: start recording the buildings kits register (as `kit`), or stop. */
export function recordBuildings(kit: string | null) {
  if (kit === null) {
    log = null;
    return;
  }
  log ??= [];
  kitName = kit;
}

export function takeBuildings() {
  const out = log ?? [];
  if (log) log = [];
  return out;
}

/** Register a standalone building (no-op unless the dev audit records). */
export function registerBuilding(b: Standalone) {
  log?.push({ ...b, kit: kitName });
}

/** Ground under a footprint (5 × 5 samples): lowest, highest. */
export function footprintGround(heightAt: (x: number, z: number) => number, x: number, z: number, w: number, d: number, yaw: number) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= 4; i += 1)
    for (let j = 0; j <= 4; j += 1) {
      const lx = (i / 4 - 0.5) * w;
      const lz = (j / 4 - 0.5) * d;
      const h = heightAt(x + lx * c + lz * s, z - lx * s + lz * c);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  return { lo, hi };
}

/**
 * The flattest spot for a footprint near (x, z): rings out to `search` m,
 * keeping `ok(x, z)` (road access, clear of the road, the kit's own rules).
 * Prefers the given spot while it is flat enough; returns null when nothing
 * within reach is (then the kit leaves the building out).
 */
export function flattestSite(
  heightAt: (x: number, z: number) => number,
  x: number,
  z: number,
  w: number,
  d: number,
  yaw: number,
  search: number,
  ok: (x: number, z: number) => boolean = () => true,
  maxRange = BUILDING_RULES.range * 0.8,
): { x: number; z: number; lo: number; hi: number } | null {
  let best: { x: number; z: number; lo: number; hi: number } | null = null;
  const consider = (px: number, pz: number) => {
    if (!ok(px, pz)) return;
    const g = footprintGround(heightAt, px, pz, w, d, yaw);
    if (!best || g.hi - g.lo < best.hi - best.lo) best = { x: px, z: pz, ...g };
  };
  consider(x, z);
  if (best && best!.hi - best!.lo <= maxRange) return best;
  for (let r = 4; r <= search; r += 4) {
    const n = Math.max(6, Math.round((r * Math.PI * 2) / 5));
    for (let k = 0; k < n; k += 1) {
      const a = (k / n) * Math.PI * 2;
      consider(x + Math.cos(a) * r, z + Math.sin(a) * r);
    }
    if (best && best!.hi - best!.lo <= maxRange) return best;
  }
  const b = best as { x: number; z: number; lo: number; hi: number } | null;
  return b && b.hi - b.lo <= BUILDING_RULES.range ? b : null;
}

/**
 * `flattestSite` keeping a building off the road but within reach of it:
 * its footprint `clear` m or more from the road edge, its centre at most
 * `reach` m from it.
 */
export function roadsideSite(
  heightAt: (x: number, z: number) => number,
  roadDistance: ((x: number, z: number) => number) | undefined,
  x: number,
  z: number,
  w: number,
  d: number,
  yaw: number,
  search: number,
  clear = 3,
  reach = BUILDING_RULES.access,
) {
  const half = Math.hypot(w, d) / 2;
  const ok = (px: number, pz: number) => {
    if (!roadDistance) return true;
    const r = roadDistance(px, pz);
    return r >= half + clear && r <= reach;
  };
  return flattestSite(heightAt, x, z, w, d, yaw, search, ok);
}
