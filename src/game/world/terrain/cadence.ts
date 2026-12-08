import { createNoise2D, fbm } from "../../core/noise";
import { clamp, lerp, smoothstep } from "../../core/math";

/**
 * Port Cadence terrain (pure, deterministic, no world access), composed onto
 * the mainland's padded height in world/mainland.ts:
 *  - Harbour Hill: a suburban hill north of downtown, steeper on its harbour
 *    (east) side, with a flat-topped viewpoint knoll;
 *  - the waterfront: a straight sea wall along the promenade (land at quay
 *    level behind it, deep water in front), the reclaimed container terminal
 *    north of it, the marina basin and its mouth (the drawbridge spans it).
 *
 * Everything here is in world metres (+z = south). The kit
 * (render/mainland/cadence) and the roads (world/roads/cadence.ts) read the
 * same constants.
 */

const noise = createNoise2D(7331 + 4242);

/** Harbour Hill's south face (towards the city) is this much steeper than the dome. */
export const HILL_SOUTH = 1.18;

/** Harbour Hill: summit (viewpoint knoll), radius of the dome, height above the plain. */
export const HARBOUR_HILL = { x: 9760, z: -8660, r: 600, h: 74, knoll: 46 };

/** Quay level of the waterfront (promenade, docks) and the water depth in front of the walls. */
export const QUAY_Y = 3.8;
const DEEP = -5.5;

/** Promenade sea wall: x of the wall face between z0 (north) and z1 (south). */
export const SEA_WALL = { x: 10440, z0: -8000, z1: -6620 };

/** Container terminal (reclaimed land): west edge follows the old coast, east quay at x1. */
export const DOCKS = { x0: 10200, x1: 10680, z0: -8700, z1: -8062 };

/** Marina basin (still water inside the city) and its mouth to the sea under the drawbridge. */
export const MARINA = { x0: 10130, x1: 10372, z0: -8120, z1: -7958 };
export const MARINA_MOUTH = { x0: 10360, x1: 10760, z0: -8058, z1: -8016 };

/** World box this module can touch. */
const BOX = { minX: 9050, maxX: 10900, minZ: -9350, maxZ: -6450 };

function inRect(x: number, z: number, r: { x0: number; x1: number; z0: number; z1: number }, m = 0) {
  return x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m;
}

/** Signed distance outside a rect (negative inside). */
function rectSD(x: number, z: number, r: { x0: number; x1: number; z0: number; z1: number }) {
  const dx = Math.max(r.x0 - x, x - r.x1);
  const dz = Math.max(r.z0 - z, z - r.z1);
  return dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz);
}

/** Harbour Hill's height above the plain at (x, z). */
export function harbourHillRise(x: number, z: number) {
  const H = HARBOUR_HILL;
  const dx = x - H.x;
  const dz = z - H.z;
  // Steeper towards the harbour (east): the dome is squeezed on that side.
  const sx = dx > 0 ? 0.78 : 1.08;
  const d = Math.hypot(dx / sx, dz * (dz > 0 ? HILL_SOUTH : 1.05));
  if (d >= H.r) return 0;
  const u = d / H.r;
  let h = H.h * 0.5 * (1 + Math.cos(Math.PI * u));
  // Flat viewpoint knoll on top.
  h = Math.min(h, H.h - 3 + 3 * smoothstep(0, H.knoll, H.knoll - d));
  // A little lumpiness on the flanks.
  h += fbm(noise, x / 260, z / 260, 2) * 2 * smoothstep(0.15, 0.45, u) * (1 - smoothstep(0.8, 1, u));
  return h;
}

/** True where the Port Cadence waterfront may change the ground. */
export function cadenceAffects(x: number, z: number) {
  return x > BOX.minX && x < BOX.maxX && z > BOX.minZ && z < BOX.maxZ;
}

/** Waterfront water (marina, its mouth, the sea in front of the walls) — the drawbridge spans the mouth. */
export function cadenceWaterAt(x: number, z: number): number | null {
  if (inRect(x, z, MARINA) || inRect(x, z, MARINA_MOUTH)) return 0;
  return null;
}

/** Port Cadence's modifications on top of the mainland's padded height `h`. */
export function cadenceTerrain(x: number, z: number, h: number): number {
  if (!cadenceAffects(x, z)) return h;
  h += harbourHillRise(x, z);

  // --- Waterfront: land at quay level behind the walls, deep water in front.
  const quay = QUAY_Y + fbm(noise, x / 90, z / 90, 2) * 0.12;
  const W = SEA_WALL;
  if (z > W.z0 - 80 && z < W.z1 + 160 && x > W.x - 420) {
    // Sea-wall stretch (the ends fade into the natural coast).
    const fade = smoothstep(W.z1 + 160, W.z1, z) * smoothstep(W.z0 - 80, W.z0, z) * smoothstep(W.x - 420, W.x - 300, x);
    const d = W.x - x;
    const target = d >= 0 ? lerp(h, quay, smoothstep(280, 80, d)) : lerp(quay, DEEP, smoothstep(0, 5, -d));
    h = lerp(h, target, fade);
  }
  const D = DOCKS;
  const sd = rectSD(x, z, D);
  if (sd < 60) {
    if (sd <= 0) h = quay;
    else if (h < 0.5) h = Math.min(h, lerp(quay, DEEP, smoothstep(0, 5, sd)));
    else h = lerp(quay, h, smoothstep(0, 60, sd));
  }

  // --- Marina basin and its mouth (water inside the docks).
  for (const r of [MARINA, MARINA_MOUTH]) {
    const rd = rectSD(x, z, r);
    if (rd < 4) h = Math.min(h, lerp(DEEP, h, clamp((rd + 1) / 5, 0, 1)));
  }
  return h;
}

/** Downtown's paved plain (the city kit's zone, plus the promenade up to the sea wall). */
const CITY_PAD = { x0: 8360, x1: SEA_WALL.x, z0: -8130, z1: -6440 };

/**
 * Land cover: downtown Port Cadence is paved and built up — mark it as a
 * site pad ("cadence-city") so the flora scatter and ground cover keep off
 * it (the kit plants its own street trees). Harbour Hill's slopes stay
 * green (suburban gardens).
 */
export function cadenceZones(x: number, z: number, out: { pad: number; padId: string }) {
  if (x < CITY_PAD.x0 - 40 || x > CITY_PAD.x1 + 40 || z < CITY_PAD.z0 - 40 || z > CITY_PAD.z1 + 40) return;
  const edge = Math.min(x - CITY_PAD.x0, CITY_PAD.x1 - x, z - CITY_PAD.z0, CITY_PAD.z1 - z);
  let w = smoothstep(-30, 10, edge);
  if (w <= 0) return;
  w *= 1 - smoothstep(6, 11, harbourHillRise(x, z));
  if (w > out.pad) {
    out.pad = w;
    out.padId = "cadence-city";
  }
}
