import { createNoise2D, fbm } from "../../core/noise";
import { lerp, smoothstep } from "../../core/math";

/**
 * The Spokes: a chain of small granite islets off the mainland's south-east
 * coast between E (the end of the white cliffs) and Port Cadence, strung
 * together by bridges (roads: world/roads/spokes.ts; dressing:
 * render/mainland/spokes). Pure, deterministic, cheap bounding-box early-out;
 * no world / road access (world/mainland.ts calls `spokesTerrain` from
 * `mainlandHeight`).
 *
 *  - Four islets (planning map P1–P4), each a rounded granite knoll with a
 *    grassy crown, knobbly rock shoulders that drop to the sea in low bluffs,
 *    and one sheltered sandy beach.
 *  - A shoal (the drowned ridge the islets are the tops of) along the chain,
 *    ~3–4 m under the surface, so the timber trestles and the stone arches
 *    stand in believable water, plus a scatter of skerries.
 *  - Tide-pool shelves: flat rock benches just above the water on the
 *    exposed sides (the kit puts the pools on them).
 */

const nS = createNoise2D(7331 + 9000 + 91);
const nK = createNoise2D(7331 + 9000 + 92);

export type XZ = [number, number];

export type Islet = {
  id: string;
  name: string;
  x: number;
  z: number;
  /** Half length along `yaw` and half width across it (m). */
  rx: number;
  rz: number;
  /** Long axis heading: radians from +x towards +z. */
  yaw: number;
  /** Crown height above the sea (m). */
  top: number;
  /** Sandy beach: world bearing of its middle (radians from +x towards +z) and half angle. */
  beach: { a: number; w: number };
  /** Tide-pool bench: world bearing and half angle. */
  shelf: { a: number; w: number };
  seed: number;
};

/**
 * Planning map P1–P4 (docs/cycloopia-map.py), pulled in towards the coast so
 * the hops between them stay short timber spans (≤ ~300 m) and the stone
 * crossings to the mainland stay medium arches (0.6–0.9 km).
 */
export const ISLETS: Islet[] = [
  { id: "hubholm", name: "Hubholm", x: 7632, z: -2704, rx: 250, rz: 170, yaw: 0.02, top: 12, beach: { a: 1.45, w: 0.5 }, shelf: { a: -2.0, w: 0.45 }, seed: 1 },
  { id: "lacewing", name: "Lacewing Isle", x: 8432, z: -2994, rx: 300, rz: 205, yaw: -0.55, top: 14, beach: { a: 0.95, w: 0.55 }, shelf: { a: 2.6, w: 0.4 }, seed: 2 },
  { id: "truers", name: "Truer's Rock", x: 9014, z: -3544, rx: 250, rz: 175, yaw: -0.88, top: 11, beach: { a: -2.5, w: 0.45 }, shelf: { a: 0.6, w: 0.55 }, seed: 3 },
  { id: "rimhead", name: "Rimhead", x: 9436, z: -4208, rx: 235, rz: 165, yaw: -1.25, top: 13, beach: { a: -2.85, w: 0.4 }, shelf: { a: 0.35, w: 0.5 }, seed: 4 },
];

/** Where the stone bridges leave the mainland: below E (end of the white cliffs) and south of Port Cadence. */
export const SHORE_E: XZ = [6905, -3020];
export const SHORE_F: XZ = [9512, -4962];

/** Small bare rocks round the chain (peak height `h`). */
export const SKERRIES: { x: number; z: number; r: number; h: number }[] = [
  { x: 7380, z: -2480, r: 26, h: 3.5 },
  { x: 7905, z: -2560, r: 18, h: 2.4 },
  { x: 8150, z: -3260, r: 34, h: 4.5 },
  { x: 8790, z: -2930, r: 22, h: 2.8 },
  { x: 8705, z: -3330, r: 14, h: 2 },
  { x: 9310, z: -3290, r: 30, h: 4 },
  { x: 9690, z: -4050, r: 24, h: 3.2 },
  { x: 9735, z: -4420, r: 40, h: 5.5 },
  { x: 9180, z: -4640, r: 16, h: 2.2 },
  { x: 7360, z: -2960, r: 15, h: 2 },
];

/** Chain spine (shoal centreline): shore → islets → shore. */
export const SPOKES_SPINE: XZ[] = [SHORE_E, ...ISLETS.map((i): XZ => [i.x, i.z]), SHORE_F];

/** World bounds of everything this module touches (+ blend margins). */
export const SPOKES_BOX = { minX: 6650, maxX: 10050, minZ: -5450, maxZ: -2150 };

const SHOAL_DEPTH = -3.4;
const SHOAL_HALF = 230;
const SHOAL_BLEND = 260;

/** Islet-local coordinates (u along the long axis, v across). */
export function isletLocal(i: Islet, x: number, z: number) {
  const dx = x - i.x;
  const dz = z - i.z;
  const c = Math.cos(i.yaw);
  const s = Math.sin(i.yaw);
  return { u: dx * c + dz * s, v: -dx * s + dz * c };
}

/** Angular difference a − b wrapped to (−π, π]. */
const angDiff = (a: number, b: number) => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d <= -Math.PI) d += Math.PI * 2;
  return d;
};

/** Shoreline radius factor of an islet at world bearing `a` (wobbly). */
function rim(i: Islet, a: number) {
  return 1 + 0.11 * Math.sin(3 * a + i.seed * 1.7) + 0.07 * Math.sin(5 * a + i.seed * 2.9) + 0.04 * Math.sin(8 * a + i.seed);
}

/**
 * Normalised radius of (x, z) on islet `i` (1 = the shoreline bluff), plus
 * the beach / shelf weights there.
 */
export function isletK(i: Islet, x: number, z: number) {
  const { u, v } = isletLocal(i, x, z);
  const a = Math.atan2(z - i.z, x - i.x);
  const r = Math.hypot(u / i.rx, v / i.rz);
  const k = r / rim(i, a);
  const beach = 1 - smoothstep(i.beach.w * 0.55, i.beach.w, Math.abs(angDiff(a, i.beach.a)));
  const shelf = 1 - smoothstep(i.shelf.w * 0.5, i.shelf.w, Math.abs(angDiff(a, i.shelf.a)));
  return { k, beach, shelf, a };
}

/** Ground height of islet `i` at (x, z) (−∞ well clear of it). */
function isletHeight(i: Islet, x: number, z: number) {
  const { k, beach, shelf } = isletK(i, x, z);
  if (k > 1.6) return -Infinity;
  // Granite: rounded whalebacks with knobbly tors, not smooth noise hills.
  // Domes and tors: ridged noise (sharp-crested knolls) on a gentle swell.
  const ridge = 1 - Math.abs(nK(x / 70 + i.seed * 13, z / 70));
  const knob = ridge * ridge * 5.5 + Math.abs(nK(x / 23, z / 23 + i.seed)) * 1.4 + fbm(nS, x / 120 + i.seed * 7, z / 120, 2) * 1.6 - 2.2;
  // Crown: a gently domed top falling off towards the shoulders.
  const crown = i.top * (1 - 0.45 * smoothstep(0.1, 0.85, k)) + knob * smoothstep(0.95, 0.4, k);
  // Rocky shore: the shoulder falls to the top of a low granite cliff (~4.5–6 m), which
  // drops sheer to the water, then a rocky foot shelving into the shoal.
  const bluff = 5.2 + knob * 0.4;
  let h: number;
  if (k < 0.8) h = crown;
  else if (k < 0.945) h = lerp(crown, bluff, smoothstep(0.8, 0.945, k));
  else if (k < 0.985) h = lerp(bluff, -0.6, (k - 0.945) / 0.04);
  else h = lerp(-0.6, SHOAL_DEPTH - 0.6, smoothstep(0.985, 1.2, k));
  // Tide-pool benches: the shoulder steps down to a flat rock shelf just awash.
  if (shelf > 0) {
    const bench = 0.55 + Math.abs(nK(x / 9, z / 9)) * 0.35;
    const sh = k < 0.86 ? h : k < 1.14 ? lerp(h, bench, smoothstep(0.86, 0.93, k)) : lerp(bench, SHOAL_DEPTH, smoothstep(1.14, 1.3, k));
    h = lerp(h, Math.min(h, sh), shelf);
  }
  // Beach: the crown sweeps down to a sandy shelf instead of a bluff.
  if (beach > 0) {
    const sand = k < 0.74 ? crown : k < 1.06 ? lerp(Math.min(crown, 4.2), 0.15, smoothstep(0.78, 1.06, k)) : lerp(0.15, SHOAL_DEPTH, smoothstep(1.06, 1.3, k));
    const blend = k < 0.74 ? crown : lerp(crown, sand, smoothstep(0.74, 0.82, k));
    h = lerp(h, blend, beach);
  }
  return h;
}

/** Seaward unit normal of the coast here (south-east). */
const SEAWARD: XZ = [0.64, 0.768];

/** Distance from (x, z) to the chain spine; negative on the landward side. */
function spineDistance(x: number, z: number) {
  let best = Infinity;
  let side = 1;
  for (let k = 0; k + 1 < SPOKES_SPINE.length; k += 1) {
    const [ax, az] = SPOKES_SPINE[k];
    const [bx, bz] = SPOKES_SPINE[k + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const ex = x - ax - dx * t;
    const ez = z - az - dz * t;
    const d = Math.hypot(ex, ez);
    if (d < best) {
      best = d;
      side = ex * SEAWARD[0] + ez * SEAWARD[1] < 0 ? -1 : 1;
    }
  }
  return best * side;
}

/** Height of a skerry at (x, z) (−∞ clear of it). */
function skerryHeight(x: number, z: number) {
  let h = -Infinity;
  for (const s of SKERRIES) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d > s.r * 2) continue;
    const a = Math.atan2(z - s.z, x - s.x);
    const rr = s.r * (1 + 0.25 * Math.sin(a * 3 + s.x) + 0.12 * Math.sin(a * 5 + s.z));
    const kk = d / rr;
    const knob = Math.abs(nK(x / 6, z / 6)) * 0.8 + 0.6;
    h = Math.max(h, lerp(SHOAL_DEPTH - 1, s.h * knob * (1 - 0.7 * smoothstep(0.2, 1, kk)), 1 - smoothstep(0.85, 1.5, kk)));
  }
  return h;
}

/** Mainland height with The Spokes (called last in `mainlandHeight`). */
export function spokesTerrain(x: number, z: number, h: number): number {
  const B = SPOKES_BOX;
  if (x < B.minX || x > B.maxX || z < B.minZ || z > B.maxZ) return h;
  // The shoal: raise deep water to a few metres under the surface along the
  // chain, and the sound between the chain and the coast to a sandy ~4–6 m
  // (no deep hole trapped inshore of the islets).
  if (h < SHOAL_DEPTH + 1) {
    const sd = spineDistance(x, z);
    const d = Math.abs(sd);
    const half = sd < 0 ? SHOAL_HALF + 700 : SHOAL_HALF;
    if (d < half + SHOAL_BLEND) {
      const floor = SHOAL_DEPTH + fbm(nS, x / 220, z / 220, 2) * 1.1 - Math.min(d, 600) * 0.004;
      const w = 1 - smoothstep(half, half + SHOAL_BLEND, d);
      h = Math.max(h, lerp(h, floor, w));
    }
  }
  for (const i of ISLETS) {
    if (Math.abs(x - i.x) > i.rx * 1.9 || Math.abs(z - i.z) > i.rx * 1.9) continue;
    const ih = isletHeight(i, x, z);
    if (ih > h) h = ih;
  }
  const sk = skerryHeight(x, z);
  if (sk > h) h = sk;
  return h;
}

/** The islet (x, z) stands on (k < 1.05), or null. */
export function isletAt(x: number, z: number): Islet | null {
  for (const i of ISLETS) {
    if (Math.abs(x - i.x) > i.rx * 1.5 || Math.abs(z - i.z) > i.rx * 1.5) continue;
    if (isletK(i, x, z).k < 1.05) return i;
  }
  return null;
}

/** Point on islet `i` at world bearing `a` (radians from +x towards +z) and normalised radius `k`. */
export function isletPoint(i: Islet, a: number, k: number): XZ {
  const dx = Math.cos(a);
  const dz = Math.sin(a);
  let s = 0;
  while (s < i.rx * 2 && isletK(i, i.x + dx * s, i.z + dz * s).k < k) s += 1;
  return [i.x + dx * s, i.z + dz * s];
}

export const isletById = (id: string) => ISLETS.find((i) => i.id === id)!;

/** Rimhead light: on the islet's seaward (south-east) shoulder. */
export function spokesLighthouse(): XZ {
  return isletPoint(isletById("rimhead"), 1.1, 0.72);
}

/**
 * Land-cover tweaks on the islets (world/mainland.ts calls this at the end of
 * `mainlandZones`): sun-bleached maritime turf with sandy patches on the
 * crowns (the cliffs and tors stay rock-coloured by slope).
 */
export function spokesZones(x: number, z: number, out: { dune: number; ridge: number }) {
  const B = SPOKES_BOX;
  if (x < B.minX || x > B.maxX || z < B.minZ || z > B.maxZ) return;
  for (const i of ISLETS) {
    if (Math.abs(x - i.x) > i.rx * 1.4 || Math.abs(z - i.z) > i.rx * 1.4) continue;
    const k = isletK(i, x, z).k;
    if (k > 1.05) continue;
    const w = 1 - smoothstep(0.6, 0.92, k);
    out.ridge = Math.max(out.ridge, 0.65 * w);
    out.dune = Math.max(out.dune, 0.22 * w);
  }
}
