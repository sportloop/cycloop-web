import { createNoise2D } from "../core/noise";
import { smoothstep } from "../core/math";
import { NODE } from "./mainlandLayout";

/**
 * Mount Ashcrown's snow: where the snow line sits on its flanks and how much
 * snow lies at a point. Pure, cheap, deterministic (terrain painter, flora
 * scatter and the snowfall effect all read it).
 *
 * The line follows aspect (bearing from the summit S: 0 = east, 90 = south):
 * ~1,050 m on the sunny south face, ~930 m east and west, ~770 m on the north
 * face, and lowest (~710 m) on the shaded north-north-east lee under the
 * ridge — so the Ridge Tunnel's NE portal (726 m) is green and its north exit
 * (810 m) opens into snow. A little low-frequency noise keeps the edge from
 * reading as a contour line.
 */

const [SX, SZ] = NODE.S;
/** Beyond this distance from S there's no snow at all. */
const REACH = 5500;
/** Snow depth ramps from 0 at the line to full this far above it (m). */
const RAMP = 70;
const LOBE = (55 * Math.PI) / 180;

/** Own seed (not island.ts's WORLD_SEED: this module stays import-light so the world can use it without cycles). */
const noise = createNoise2D(8308);

/** Altitude (m) of the snow line at (x, z); Infinity away from Ashcrown. */
export function snowLineAt(x: number, z: number): number {
  const dx = x - SX;
  const dz = z - SZ;
  const d2 = dx * dx + dz * dz;
  if (d2 > REACH * REACH) return Infinity;
  const d = Math.sqrt(d2) || 1;
  const s = dz / d; // sin(bearing): +1 south, −1 north
  const c = dx / d; // cos(bearing): +1 east
  // Cold north-north-east lobe: cos(bearing + 55°), sharpened.
  const lobe = Math.max(0, c * Math.cos(LOBE) - s * Math.sin(LOBE));
  const l2 = lobe * lobe;
  const wobble = noise(x / 900, z / 900) * 18 + noise(x / 260 + 31, z / 260 - 7) * 7;
  return 945 + 105 * s - 155 * l2 * l2 + wobble;
}

/**
 * Snow cover 0..1 at (x, z) for ground height `y`. `slope` is rise / run:
 * steep faces shed snow (rock shows through from ~0.8, bare above ~1.6).
 */
export function snowCover(x: number, z: number, y: number, slope = 0): number {
  const line = snowLineAt(x, z);
  if (y <= line) return 0;
  const depth = smoothstep(0, RAMP, y - line);
  return slope > 0.8 ? depth * (1 - smoothstep(0.8, 1.6, slope) * 0.9) : depth;
}

/** Metres under the snow line where people still dress for the cold. */
const COLD_MARGIN = 60;

/**
 * Is it snowy (cold-weather clothes) at (x, z), height y? On or above the
 * snow line, or within `COLD_MARGIN` m under it — for spectators' and
 * walkers' dress (render/mainland/ashcrown, render/event crowds).
 */
export function isSnowy(x: number, z: number, y: number): boolean {
  return y > snowLineAt(x, z) - COLD_MARGIN;
}
