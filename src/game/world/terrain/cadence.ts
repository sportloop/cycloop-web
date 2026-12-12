import { createNoise2D, fbm } from "../../core/noise";
import { clamp, lerp, smoothstep } from "../../core/math";
import { CANAL, OLD_TOWN, OLD_TOWN_KICK_BEARING, PORT_QUAY_Y, ROLLERS, cityWaterSD, oldTownFlank } from "../cadenceLayout";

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

/** Downtown (levelled plain under the old town, the harbour quarter and the business district). */
const DOWNTOWN = { x: 9080, z: -7420, rx: 720, rz: 520 };

/** World box this module can touch. */
const BOX = { minX: 8300, maxX: 10900, minZ: -9350, maxZ: -6450 };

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

/** Waterfront water (marina, its mouth, the Vieux Port, its channel and the canal) — level 0, or null on land. */
export function cadenceWaterAt(x: number, z: number): number | null {
  if (inRect(x, z, MARINA) || inRect(x, z, MARINA_MOUTH)) return 0;
  if (x > 8400 && x < 10200 && z > -8050 && z < -7200 && cityWaterSD(x, z) < 0) return 0;
  return null;
}

/**
 * Old Town hill's height above the plain: a flat plateau (the cathedral
 * square) and flanks of bearing-dependent length (`OLD_TOWN_FLANKS`), eased
 * in at the foot and rounded at the plateau's edge — on the east flank (the
 * cathedral climb) the top fifth is ~1.8× as steep as the rest: the kick
 * into the square.
 */
export function oldTownRise(x: number, z: number) {
  const O = OLD_TOWN;
  const dx = x - O.x;
  const dz = z - O.z;
  if (Math.abs(dx) > 420 || Math.abs(dz) > 420) return 0;
  const d = Math.hypot(dx, dz) - O.plateau;
  if (d <= 0) return O.rise;
  const L = oldTownFlank(x, z);
  if (d >= L) return 0;
  // Kick weight: 1 straight down the climb's bearing, fading out by ±60°.
  let da = Math.abs(Math.atan2(dz, dx) - OLD_TOWN_KICK_BEARING);
  if (da > Math.PI) da = 2 * Math.PI - da;
  const kick = 1 - smoothstep(0.5, 1.05, da);
  const u = d / L;
  return O.rise * (1 - lerp(flankShape(u, 0), flankShape(u, 1), kick));
}

/** Integrated flank profile: 0 at the plateau edge → 1 at the foot, eased at both ends; `kick` 1: the top fifth 1.8× as steep. */
function flankShape(u: number, kick: 0 | 1) {
  // Slope k(u), integrated numerically on a fixed table.
  const T = (FLANK[kick] ??= (() => {
    const n = 400;
    const k = (t: number) => (kick && t < 0.18 ? 1.8 : 1) * smoothstep(0, 0.05, t + 0.015) * (1 - smoothstep(0.8, 1, t));
    const acc = new Float64Array(n + 1);
    for (let i = 1; i <= n; i += 1) acc[i] = acc[i - 1] + k((i - 0.5) / n) / n;
    for (let i = 0; i <= n; i += 1) acc[i] /= acc[n];
    return acc;
  })());
  const f = clamp(u, 0, 1) * (T.length - 1);
  const i = Math.min(T.length - 2, Math.floor(f));
  return T[i] + (T[i + 1] - T[i]) * (f - i);
}
const FLANK: (Float64Array | undefined)[] = [];

/** The business district's three rollers: low rises across the crit's east-bound street. */
export function rollersRise(x: number, z: number) {
  if (x < 8890 || x > 9420 || z < -7240 || z > -7090) return 0;
  // (Each rise is drawn ~25 % lower by the road's smoothing: heights are set for the ridden result.)
  let h = 0;
  for (const r of ROLLERS) {
    const u = Math.abs(x - r.x) / (r.len / 2);
    if (u >= 1) continue;
    const lat = Math.abs(z - r.z);
    h += r.h * 0.5 * (1 + Math.cos(Math.PI * u)) * (1 - smoothstep(30, 62, lat));
  }
  return h;
}

/** Quay walls: the ground steps from quay level to the water's floor within this many metres of the wall face. */
const WALL = 2.5;

/** Port Cadence's modifications on top of the mainland's padded height `h`. */
export function cadenceTerrain(x: number, z: number, h: number): number {
  if (!cadenceAffects(x, z)) return h;
  // Downtown's plain levelled (the mainland's plain noise takes out to ±1 m): the
  // quay, the market street and the rollers' troughs ride flat.
  const core = Math.hypot((x - DOWNTOWN.x) / DOWNTOWN.rx, (z - DOWNTOWN.z) / DOWNTOWN.rz);
  if (core < 1.4) h = lerp(h, 5.3 + fbm(noise, x / 520, z / 520, 2) * 0.35, 1 - smoothstep(0.85, 1.4, core));
  h += harbourHillRise(x, z);
  h += oldTownRise(x, z) + rollersRise(x, z);

  // --- Vieux Port, its channel and the canal: quay-level banks, walled water.
  if (x > 8400 && x < 10200 && z > -8050 && z < -7140) {
    const wd = cityWaterSD(x, z);
    if (wd < 60) {
      const quayLevel = PORT_QUAY_Y + fbm(noise, x / 70, z / 70, 2) * 0.06;
      // Ground eased down to the quay over ~45 m (the canal's banks a little steeper).
      const reach = x < 9570 && Math.abs(z - canalZ(x)) < 80 ? 34 : 45;
      if (wd > 0) h = lerp(quayLevel, h, smoothstep(6, reach, wd));
      else h = lerp(quayLevel, DEEP, smoothstep(0, WALL, -wd));
    }
  }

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

/** Canal centreline z at x (the canal runs west → east). */
function canalZ(x: number) {
  const L = CANAL.line;
  if (x <= L[0][0]) return L[0][1];
  for (let i = 0; i + 1 < L.length; i += 1) if (x <= L[i + 1][0]) return lerp(L[i][1], L[i + 1][1], (x - L[i][0]) / (L[i + 1][0] - L[i][0]));
  return L[L.length - 1][1];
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
