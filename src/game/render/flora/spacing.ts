import type { SpeciesId } from "./species";

/**
 * Tree spacing: no two crowns may interpenetrate. Two trees stand at least
 * `SPACING × (rA + rB)` apart, r = crown radius at the tree's scale. Pure
 * (no three.js) — the stream worker's scatter uses it too.
 */

/** Crown radius (m) of each tree species' model at scale 1 (95th-percentile vertex radius of the hi model). */
export const CROWN: Partial<Record<SpeciesId, number>> = {
  broadleaf: 2.8,
  pine: 2.45,
  pineSnow: 2.45,
  cypress: 1.25,
  palm: 4.2,
  cherry: 3.0,
  olive: 2.4,
  apple: 1.9,
  birch: 1.6,
  birchGold: 1.6,
  maple: 2.4,
  mapleRed: 2.4,
  bamboo: 2.5,
};

/** Crowns may touch, not interpenetrate: centres at least this × the radii sum apart. */
export const SPACING = 0.8;

/** Crown radius of a placed tree (0 for bushes, rocks, hedges and ground cover — they don't count). */
export const crownOf = (id: SpeciesId, s: number) => (CROWN[id] ?? 0) * s;

/** Minimum centre distance between two crowns of radii `a` and `b`. */
export const minGap = (a: number, b: number) => SPACING * (a + b);

/** The largest crown any scattered tree has (radius at the biggest scale used). */
export const MAX_CROWN = 4.2 * 1.6;

/** Spatial hash of placed crowns. */
export class TreeSpacing {
  private cells = new Map<number, number[]>();
  private readonly size: number;
  constructor(size = 8) {
    this.size = size;
  }
  private key(i: number, j: number) {
    return (i + 32768) * 65536 + (j + 32768);
  }
  /** Is a crown of radius `r` at (x, z) clear of every crown already added? */
  fits(x: number, z: number, r: number, maxOther = MAX_CROWN) {
    const reach = SPACING * (r + maxOther);
    const i0 = Math.floor((x - reach) / this.size);
    const i1 = Math.floor((x + reach) / this.size);
    const j0 = Math.floor((z - reach) / this.size);
    const j1 = Math.floor((z + reach) / this.size);
    for (let i = i0; i <= i1; i += 1)
      for (let j = j0; j <= j1; j += 1) {
        const c = this.cells.get(this.key(i, j));
        if (!c) continue;
        for (let k = 0; k < c.length; k += 3) {
          const g = SPACING * (r + c[k + 2]);
          const dx = c[k] - x;
          const dz = c[k + 1] - z;
          if (dx * dx + dz * dz < g * g) return false;
        }
      }
    return true;
  }
  add(x: number, z: number, r: number) {
    const k = this.key(Math.floor(x / this.size), Math.floor(z / this.size));
    let c = this.cells.get(k);
    if (!c) this.cells.set(k, (c = []));
    c.push(x, z, r);
  }
  /** `fits` then `add`. */
  claim(x: number, z: number, r: number) {
    if (!this.fits(x, z, r)) return false;
    this.add(x, z, r);
    return true;
  }
}
