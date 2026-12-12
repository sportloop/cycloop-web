import type * as THREE from "three";
import { BUILDING_RULES, registerBuilding } from "../standalone";
import type { Placement } from "../../props/parking";

/**
 * Seating rules for Mount Ashcrown's buildings and vehicles, and the record
 * the kits keep of them (`root.userData.seats`) for the guardrail test
 * (world/__tests__/ashcrownSeats.test.ts): every footprint on the drawn ground —
 * nothing floating, vehicles not sunk, buildings on flat-enough ground (their
 * plinth down to its lowest point) and within reach of a road.
 */

export type SeatKind = "building" | "mountain" | "station" | "vehicle";

export type Seat = {
  what: string;
  kind: SeatKind;
  /** Footprint centre, turn (local +Z → (sin yaw, cos yaw)) and size (w across local X, d along local Z). */
  x: number;
  z: number;
  yaw: number;
  w: number;
  d: number;
  /** Lowest point of the thing (plinth / footing / wheels). */
  base: number;
  /** Vehicles: height of each footprint corner as placed (tilted to the ground): (−w/2, −d/2), (w/2, −d/2), (w/2, d/2), (−w/2, d/2). */
  corners?: number[];
  /** Buildings: ground-floor level (world y); registered with the world-wide building audit (render/mainland/standalone.ts). */
  floor?: number;
  /** Buildings reached by a lane / drive the kit lays (not a network road): say which. */
  access?: string;
  /** Vehicles parked on a laid surface (a hairpin apron) at this height, not the drawn ground: the surface is backfilled down to the ground, so the footprint may stand up to `DECK_FLOAT` over it. */
  deck?: number;
  /** Built into the slope on purpose on a stone base / podium (say what): waives the flatness rule. */
  terraced?: string;
};

/**
 * Largest ground range (m) under a footprint, per kind: village buildings and
 * by the world-wide rule (BUILDING_RULES.range); mountain chalets / chapels
 * built into the meadow slope on a stone base storey / terrace, cable-car
 * stations on a podium (`terraced` past the rule); vehicles tilted to the slope.
 */
export const SEAT_RANGE: Record<SeatKind, number> = { building: BUILDING_RULES.range, mountain: 3.2, station: 6.5, vehicle: 1.3 };

/** Largest rise (m) of a decked vehicle's footprint over the drawn ground (the apron's grit backfill covers it). */
export const DECK_FLOAT = 0.7;

/** Largest tilt (rad) a parked vehicle takes up from the ground. */
const MAX_TILT = 0.14;

/**
 * Park a vehicle on the drawn ground: the plane through its footprint's
 * corners (tilt clamped), lowered until no corner is below its ground.
 * Null where it would float a corner more than 0.3 m (too steep / uneven).
 * Returns the centre height, pitch (about local X, + lifts the front) and
 * roll (about local Z, + lifts local +X) — Euler order YXZ with the yaw —
 * and the corner heights.
 */
export function parkOn(H: (x: number, z: number) => number, x: number, z: number, yaw: number, w: number, d: number) {
  const uv: [number, number][] = [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ];
  const g = uv.map(([u, v]) => H(...seatLocal(x, z, yaw, u, v)));
  // Slopes along local X (u) and local Z (v), from the corner pairs.
  const cl = (a: number) => Math.max(-Math.tan(MAX_TILT), Math.min(Math.tan(MAX_TILT), a));
  const su = cl((g[1] + g[2] - g[0] - g[3]) / (2 * w));
  const sv = cl((g[2] + g[3] - g[0] - g[1]) / (2 * d));
  let y0 = -Infinity;
  for (let k = 0; k < 4; k += 1) y0 = Math.max(y0, g[k] - su * uv[k][0] - sv * uv[k][1]);
  const corners = uv.map(([u, v]) => y0 + su * u + sv * v);
  if (corners.some((c, k) => c - g[k] > 0.3)) return null;
  return { y: y0, pitch: -Math.atan(sv), roll: Math.atan(su), corners };
}

/** World point of local (u across, v along) in a frame at (x, z) turned by yaw. */
export function seatLocal(x: number, z: number, yaw: number, u: number, v: number): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [x + u * c + v * s, z - u * s + v * c];
}

/** Ground points over a footprint (edges, corners and inside, ≤ `step` m apart). */
export function seatPoints(x: number, z: number, yaw: number, w: number, d: number, step = 1.5): [number, number][] {
  const nu = Math.max(1, Math.ceil(w / step));
  const nv = Math.max(1, Math.ceil(d / step));
  const out: [number, number][] = [];
  for (let i = 0; i <= nu; i += 1) for (let j = 0; j <= nv; j += 1) out.push(seatLocal(x, z, yaw, -w / 2 + (w * i) / nu, -d / 2 + (d * j) / nv));
  return out;
}

/** Lowest / highest ground under a footprint. */
export function seatGround(H: (x: number, z: number) => number, x: number, z: number, yaw: number, w: number, d: number) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const [px, pz] of seatPoints(x, z, yaw, w, d)) {
    const h = H(px, pz);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  return { lo, hi };
}

/** Record a seat on a kit's root (`root.userData.seats`). */
export function noteSeat(root: THREE.Object3D, s: Seat) {
  ((root.userData.seats ??= []) as Seat[]).push(s);
  if (s.kind !== "vehicle" && s.floor !== undefined)
    registerBuilding({ name: s.what, x: s.x, z: s.z, w: s.w, d: s.d, yaw: s.yaw, floor: s.floor, access: s.access, terraced: s.terraced });
}

/** Record a vehicle parked through render/props/parking.ts (its footprint rectangle, the wheels' plane at its corners). */
export function noteParked(root: THREE.Object3D, what: string, p: Placement, deck?: number) {
  const r = p.rect;
  noteSeat(root, { what, kind: "vehicle", x: r.x, z: r.z, yaw: r.yaw, w: r.hw * 2, d: r.hd * 2, base: Math.min(...p.corners), corners: p.corners, deck });
}
