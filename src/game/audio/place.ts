import type { World } from "../world/island";
import { SEA_LEVEL } from "../world/island";
import { CASTLE, CITY, STADIUM, TOWN, VOLCANO } from "../world/mainlandLayout";
import { regionAt } from "../world/regions";
import { snowLineAt } from "../world/snow";
import type { ArrangementId } from "./score/arrangements";

/**
 * Where you are, musically: the regional arrangement, how much open water is
 * around you, and whether you're in a tunnel. Pure (reads world data only);
 * the engine calls it ~10× a second.
 */

const near = (x: number, z: number, [px, pz]: readonly [number, number], r: number) => (x - px) ** 2 + (z - pz) ** 2 < r * r;

/** Summit climbs start feeling like the mountain this high (m). */
const ASHCROWN_FROM = 220;

export function arrangementAt(routeId: string, x: number, y: number, z: number, water: number): ArrangementId {
  if (routeId.startsWith("port-cadence-crit")) return "night";
  if (near(x, z, STADIUM, 380)) return "velodrome";
  const region = regionAt(x, z);
  if (!region || region.id === "spokes") return "coast";
  if (region.id === "hollowpine") return "hollowpine";
  if (region.id === "cycloop") return "base";
  // Grand Cycloop (the mainland).
  if (y > snowLineAt(x, z) - 40) return "snow";
  if (near(x, z, [VOLCANO.x, VOLCANO.z], 3600) && y > ASHCROWN_FROM) return "ashcrown";
  if (near(x, z, CITY, 1500)) return "cadence";
  if (near(x, z, CASTLE, 900) || near(x, z, TOWN, 700)) return "castle";
  if (water > 0.35) return "coast";
  return "base";
}

const RINGS = [
  [150, 8],
  [400, 12],
] as const;

/** Fraction of points on two rings around (x, z) that are open water: 0 inland, ~0.5 on a beach, 1 on a bridge out at sea. */
export function waterAround(world: World, x: number, z: number): number {
  let wet = 0;
  let n = 0;
  for (const [r, count] of RINGS) {
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2;
      if (world.heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r) < SEA_LEVEL + 0.5) wet += 1;
      n += 1;
    }
  }
  return wet / n;
}

/** Ground well above the road at your spot: you're in a tunnel. */
export const inTunnel = (world: World, x: number, y: number, z: number) => world.heightAt(x, z) - y > 5;

/** Height for the music's "altitude" (thin air): sea level → 0, the volcano's summit → ~1. */
export const altitudeOf = (y: number) => Math.max(0, Math.min(1, y / 1400));

export type Place = { arrangement: ArrangementId; water: number; inTunnel: boolean; altitude: number };

export function placeAt(world: World, routeId: string, x: number, y: number, z: number): Place {
  const water = waterAround(world, x, z);
  return { arrangement: arrangementAt(routeId, x, y, z, water), water, inTunnel: inTunnel(world, x, y, z), altitude: altitudeOf(y) };
}
