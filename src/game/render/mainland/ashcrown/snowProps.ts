import * as THREE from "three";
import { mergeParts, paintGradient, type Geo } from "../../props/countryside-geo";
import { PINE_TIERS, pineGeometry, pineTree, type TreeGeometry } from "../../props/vegetation";

/**
 * Mount Ashcrown above the snow line (world/snow.ts): snow-laden pines (the
 * road-kit prop and the flora species) and snow banks. Painted geometry
 * (vertex colours, local space, ground at y = 0, +Z = front).
 */

const SNOW_LIT = "#f8fbff";
const SNOW_SHADE = "#c6d6ec";

/**
 * A snow cap over a pine tier: a cone sharing the tier's apex, a touch wider,
 * reaching from `apexY` down to `baseY` (radius `r` there), its hem scalloped
 * and dripping so the tier's green tips show beneath. `seed` turns the
 * scallops (match the tier's own lobes).
 */
function snowCap(r: number, baseY: number, apexY: number, seg: number, seed: number, lobes = 6): Geo {
  const h = apexY - baseY;
  const g = new THREE.ConeGeometry(r, h, seg, 1);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const rr = Math.hypot(x, z);
    if (rr > 1e-4 && y < 0) {
      const lobe = (Math.cos((Math.atan2(z, x) + seed) * lobes) + 1) / 2;
      const k = 1 + 0.08 * lobe;
      x *= k;
      z *= k;
      y -= h * 0.12 * lobe;
    }
    pos.setXYZ(i, x, y + baseY + h / 2, z);
  }
  g.computeVertexNormals();
  return paintGradient(g, SNOW_SHADE, SNOW_LIT, baseY - h * 0.1, apexY);
}

/** The flora pine (render/props/vegetation `pineTree`) with snow on every tier; same size and impostor shape. */
/** pineGeometry(variant) with a snow cap on every tier. */
function snowLadenPine(variant: number): Geo {
  const tiers = PINE_TIERS;
  return mergeParts([pineGeometry(variant), ...tiers.map(([r, h, y], i) => snowCap(r * (i === tiers.length - 1 ? 0.9 : 0.78), y + h * (i === tiers.length - 1 ? 0.15 : 0.3), y + h + 0.08, 12, i * 0.7))]);
}

export function snowPineTree(): TreeGeometry {
  const hi = snowLadenPine(0);
  // Impostor: pineTree's cones, capped like the hi tiers.
  const lo = mergeParts([pineTree().lo, ...PINE_TIERS.map(([r, h, y], i) => snowCap(r * (i === PINE_TIERS.length - 1 ? 0.95 : 0.85), y + h * 0.3, y + h + 0.06, 7, 0, 3))]);
  return { hi, lo, canopyBase: 1.6, height: 8.8 };
}

/** A snow-laden forest pine, height `h`: the flora snow pine (same model as `forestPine` in props.ts) in a random variant. */
export function snowyPine(rng: () => number, h: number): Geo {
  const g = snowLadenPine(1 + Math.floor(rng() * 997));
  const k = h / 8.8;
  return g.scale(k, k, k);
}

/**
 * A lumpy snow bank ploughed off the road: ~`len` m along +X (centred), `h` m
 * high, ~1.6 m deep, base at y = 0, its steep front face towards +Z (the
 * road), sloping back towards −Z.
 */
export function snowBank(len: number, h: number, rng: () => number): Geo {
  const nx = Math.max(4, Math.round(len / 0.8));
  const nz = 5;
  const depth = 1.6;
  const g = new THREE.PlaneGeometry(len, depth, nx, nz);
  g.rotateX(-Math.PI / 2); // plane in XZ, +Y up; row v runs −Z → +Z
  const pos = g.attributes.position;
  // Per-column height jitter: a few smooth lumps along the bank.
  const ph1 = rng() * 6.28;
  const ph2 = rng() * 6.28;
  const f1 = (1.3 + rng()) / Math.max(2, len);
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const u = x / len + 0.5; // 0..1 along
    const v = z / depth + 0.5; // 0 back … 1 front
    // Cross-section: gentle back slope, rounded crest at ~60%, steep front.
    const prof = v < 0.6 ? Math.sin((v / 0.6) * Math.PI * 0.5) : Math.cos(((v - 0.6) / 0.4) * Math.PI * 0.5) ** 0.6;
    // Taper the ends to the ground.
    const end = Math.min(1, Math.min(u, 1 - u) * 6);
    const lump = 1 + 0.16 * Math.sin(x * f1 * 6.28 + ph1) + 0.08 * Math.sin(x * 2.3 + ph2) + (rng() - 0.5) * 0.08;
    const y = v <= 0 || v >= 1 ? 0 : h * prof * Math.sqrt(end) * lump;
    pos.setXYZ(i, x, Math.max(0, y), z + (v > 0.6 ? (rng() - 0.5) * 0.08 : 0));
  }
  g.computeVertexNormals();
  return paintGradient(g, SNOW_SHADE, SNOW_LIT, 0, h * 0.9);
}
