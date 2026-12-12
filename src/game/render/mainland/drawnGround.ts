import { WORLD_SIZE } from "../../world/island";

/**
 * The ground as the terrain mesh draws it at its finest level: the island's
 * 8.9 m lattice (360 segments over 3,200 m) continued over the mainland
 * (render/terrainStream.ts leaves), each square split along the same
 * diagonal. Surfaces laid over the ground (town hardscape) stand on this
 * rather than on `heightAt`, so the terrain never shows through them where
 * its triangles bulge over the true height. Memoised per sampler.
 */
const cache = new WeakMap<(x: number, z: number) => number, (x: number, z: number) => number>();

export function drawnGround(heightAt: (x: number, z: number) => number): (x: number, z: number) => number {
  let f = cache.get(heightAt);
  if (f) return f;
  const seg = 360;
  const step = WORLD_SIZE / seg;
  const half = WORLD_SIZE / 2;
  const nodes = new Map<number, number>();
  const H = (i: number, j: number) => {
    const k = i * 65536 + j;
    let h = nodes.get(k);
    if (h === undefined) {
      if (nodes.size > 400_000) nodes.clear();
      h = heightAt(-half + i * step, -half + j * step);
      nodes.set(k, h);
    }
    return h;
  };
  f = (x: number, z: number) => {
    const gx = (x + half) / step;
    const gz = (z + half) / step;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const ha = H(ix, iz);
    const hb = H(ix, iz + 1);
    const hd = H(ix + 1, iz);
    if (fx + fz <= 1) return ha + (hd - ha) * fx + (hb - ha) * fz;
    const hc = H(ix + 1, iz + 1);
    return hc + (hb - hc) * (1 - fx) + (hd - hc) * (1 - fz);
  };
  cache.set(heightAt, f);
  return f;
}
