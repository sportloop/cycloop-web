import { WORLD_SIZE, type World } from "../../world/island";

/**
 * Resolution of the rendered terrain grid (GameRenderer builds it with 360
 * segments on "high"). Props sample this triangulated surface — not the
 * analytic height — so they sit on what is actually drawn.
 */
export const TERRAIN_SEGMENTS = 360;

/**
 * Height of the rendered terrain mesh at (x, z): PlaneGeometry triangulation
 * (a-b-d / b-c-d per cell) interpolated between `world.heightAt` vertices.
 */
export function createSurfaceSampler(world: World, segments = TERRAIN_SEGMENTS) {
  const step = WORLD_SIZE / segments;
  const half = WORLD_SIZE / 2;
  const cache = new Map<number, number>();
  const vh = (ix: number, iz: number) => {
    const key = ix * 100003 + iz;
    let h = cache.get(key);
    if (h === undefined) {
      h = world.heightAt(-half + ix * step, -half + iz * step);
      cache.set(key, h);
    }
    return h;
  };
  return (x: number, z: number) => {
    const gx = (x + half) / step;
    const gz = (z + half) / step;
    const ix = Math.max(0, Math.min(segments - 1, Math.floor(gx)));
    const iz = Math.max(0, Math.min(segments - 1, Math.floor(gz)));
    const fx = gx - ix;
    const fz = gz - iz;
    const ha = vh(ix, iz);
    const hb = vh(ix, iz + 1);
    const hc = vh(ix + 1, iz + 1);
    const hd = vh(ix + 1, iz);
    if (fx + fz <= 1) return ha + (hd - ha) * fx + (hb - ha) * fz;
    return hc + (hb - hc) * (1 - fx) + (hd - hc) * (1 - fz);
  };
}
