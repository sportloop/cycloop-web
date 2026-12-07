import * as THREE from "three";
import { wrap } from "../../core/math";
import { MOUNTAIN, ROAD_WIDTH, SEA_LEVEL, naturalHeight, type World } from "../../world/island";
import { isOnTrafficCorridor } from "../../world/traffic";

/** Placement helpers: find meadows, hillsides, roadside perches and sea spots from the world itself. */

export type Spot = { x: number; z: number };

const VILLAGE_BEFORE = 560;
const VILLAGE_AFTER = 360;

export function slopeAt(x: number, z: number) {
  const d = 3;
  return (
    Math.hypot(naturalHeight(x + d, z) - naturalHeight(x - d, z), naturalHeight(x, z + d) - naturalHeight(x, z - d)) /
    (2 * d)
  );
}

export function inVillage(world: World, d: number) {
  const w = wrap(d, world.route.length);
  return w > world.route.length - VILLAGE_BEFORE || w < VILLAGE_AFTER;
}

/** Route distance of the nearest road point within `r`, or −1. */
function nearestD(world: World, x: number, z: number, r: number) {
  const n = world.route.nearest(x, z, r);
  return n ? n.index * world.route.step : -1;
}

/** Low, gentle, dry, off-road, away from the harbour village. */
export function isMeadow(world: World, x: number, z: number) {
  const h = naturalHeight(x, z);
  if (h < SEA_LEVEL + 2.5 || h > 60) return false;
  if (slopeAt(x, z) > 0.2) return false;
  if (world.route.nearest(x, z, 24)) return false;
  const d = nearestD(world, x, z, 170);
  if (d >= 0 && inVillage(world, d)) return false;
  return !isOnTrafficCorridor(x, z, 12);
}

/** Steep and high rocky slopes. */
export function isHillside(world: World, x: number, z: number) {
  const h = naturalHeight(x, z);
  if (h < 45) return false;
  const s = slopeAt(x, z);
  if (s < 0.28 || s > 0.9) return false;
  if (world.route.nearest(x, z, 14)) return false;
  return !isOnTrafficCorridor(x, z, 10);
}

/** Point at lateral `offset` (positive = right of travel) from the route at `d`. */
export function lateral(world: World, d: number, offset: number): Spot {
  const s = world.route.sample(d);
  return { x: s.x - s.tz * offset, z: s.z + s.tx * offset };
}

/** +1 if the sea is on the right of travel at `d` (nearest water within 600 m), else −1. */
export function seaSide(world: World, d: number) {
  const s = world.route.sample(d);
  for (let o = 10; o < 600; o += 10) {
    if (naturalHeight(s.x - s.tz * o, s.z + s.tx * o) < SEA_LEVEL - 0.5) return 1;
    if (naturalHeight(s.x + s.tz * o, s.z - s.tx * o) < SEA_LEVEL - 0.5) return -1;
  }
  return 1;
}

/**
 * Sample spots near the road (so riders actually see them): random route
 * distance, then a lateral offset in [minOff, maxOff] on either side.
 */
export function spotsNearRoad(
  world: World,
  rng: () => number,
  count: number,
  minOff: number,
  maxOff: number,
  ok: (x: number, z: number, d: number) => boolean,
  minSep = 0,
  tries = count * 120
): Spot[] {
  const out: Spot[] = [];
  for (let i = 0; i < tries && out.length < count; i += 1) {
    const d = rng() * world.route.length;
    const off = (minOff + rng() * (maxOff - minOff)) * (rng() < 0.5 ? -1 : 1);
    const p = lateral(world, d, off);
    if (minSep > 0 && out.some((o) => (o.x - p.x) ** 2 + (o.z - p.z) ** 2 < minSep * minSep)) continue;
    if (ok(p.x, p.z, d)) out.push(p);
  }
  return out;
}

/** Roadside verge spot (just off the tarmac) usable by perching birds etc. */
export function isVerge(world: World, x: number, z: number) {
  if (naturalHeight(x, z) < SEA_LEVEL + 0.8) return false;
  if (world.route.nearest(x, z, ROAD_WIDTH / 2 + 2)) return false;
  return !isOnTrafficCorridor(x, z, 3);
}

export function isDeepSea(x: number, z: number, depth = 3) {
  return naturalHeight(x, z) < SEA_LEVEL - depth;
}

/** Offshore spots seen from the coastal road: walk seaward until deep water, then a bit more. */
export function offshoreSpots(world: World, ds: number[], extra = 90): (Spot & { heading: number })[] {
  const out: (Spot & { heading: number })[] = [];
  for (const d of ds) {
    const side = seaSide(world, d);
    const s = world.route.sample(d);
    for (let o = 40; o < 700; o += 10) {
      const p = lateral(world, d, o * side);
      if (naturalHeight(p.x, p.z) < SEA_LEVEL - 13) {
        const q = lateral(world, d, (o + extra) * side);
        if (naturalHeight(q.x, q.z) < SEA_LEVEL - 13) out.push({ ...q, heading: Math.atan2(s.tx, s.tz) });
        break;
      }
    }
  }
  return out;
}

/** Somewhere above the mountain summit that's visible from the KOM. */
export function summitAnchor(world: World): Spot & { y: number } {
  const r = world.route;
  let best = 0;
  for (let i = 0; i < r.count; i += 1) if (r.elevations[i] > r.elevations[best]) best = i;
  const x = (r.xs[best] * 2 + MOUNTAIN.x) / 3;
  const z = (r.zs[best] * 2 + MOUNTAIN.z) / 3;
  let top = 0;
  for (let a = 0; a < 8; a += 1) {
    top = Math.max(top, naturalHeight(x + Math.cos(a) * 120, z + Math.sin(a) * 120));
  }
  return { x, z, y: Math.max(top, naturalHeight(MOUNTAIN.x, MOUNTAIN.z) * 0.8) };
}

const _up = new THREE.Vector3(0, 1, 0);
const _n = new THREE.Vector3();
const _qTilt = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();

/**
 * Compose an instance matrix standing on the ground: feet at heightAt,
 * yaw about +Y, tilted towards the terrain normal by `tilt` (0..1).
 * Returns the ground height.
 */
export function standOnGround(
  m: THREE.Matrix4,
  world: World,
  x: number,
  z: number,
  yaw: number,
  scale: number,
  tilt = 0.5,
  lift = 0
): number {
  const e = 0.8 * scale;
  const hx0 = world.heightAt(x - e, z);
  const hx1 = world.heightAt(x + e, z);
  const hz0 = world.heightAt(x, z - e);
  const hz1 = world.heightAt(x, z + e);
  const y = (hx0 + hx1 + hz0 + hz1) / 4;
  _n.set(-(hx1 - hx0) / (2 * e), 1, -(hz1 - hz0) / (2 * e)).normalize();
  _n.lerp(_up, 1 - tilt).normalize();
  _qTilt.setFromUnitVectors(_up, _n);
  _qYaw.setFromAxisAngle(_up, yaw);
  _qTilt.multiply(_qYaw);
  m.compose(_pos.set(x, y + lift, z), _qTilt, _scale.setScalar(scale));
  return y;
}

/** Shortest signed angle from a to b. */
export function angleDelta(a: number, b: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Cheap deterministic hash → [0,1). */
export function hash1(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
