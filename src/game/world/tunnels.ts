import type { World } from "./island";

/**
 * Road tunnels' portals (from the route roads' `tunnels` spans): where the
 * road enters the hill. Pure; for placement rules (signs, props) that must
 * keep clear of a portal's cut face and masonry.
 */
export type Portal = { x: number; y: number; z: number; tx: number; tz: number };

const cache = new WeakMap<World, Portal[]>();

export function tunnelPortals(world: World): Portal[] {
  let out = cache.get(world);
  if (out) return out;
  out = [];
  for (const r of world.routeRoads) {
    for (const [s0, s1] of r.tunnels ?? []) {
      for (const [s, dir] of [
        [s0, 1],
        [s1, -1],
      ] as const) {
        const i = Math.max(0, Math.min(r.count - 1, Math.round(s / 2)));
        out.push({ x: r.xs[i], y: r.ys[i], z: r.zs[i], tx: r.txs[i] * dir, tz: r.tzs[i] * dir });
      }
    }
  }
  cache.set(world, out);
  return out;
}

/** True within `r` m of a tunnel portal (its cut face reaches ~17 m either side of the road). */
export function nearTunnelPortal(world: World, x: number, z: number, r: number): boolean {
  return tunnelPortals(world).some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < r * r);
}
