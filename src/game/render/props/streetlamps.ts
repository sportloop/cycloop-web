import * as THREE from "three";
import { wrap } from "../../core/math";
import { ROAD_WIDTH, SEA_LEVEL, type World } from "../../world/island";
import { LANE_HALF, getLandscape, landAt } from "../../world/landscape";
import { isOnTrafficCorridor } from "../../world/traffic";
import { villageFootprints } from "../structures";
import { PAL, geoCache, glowMesh, merge, pball, pcyl, prod, v3, vcMesh } from "./kit";
import type { PropDefinition } from "./types";

/**
 * Street lighting plan: lamps along both sides of the village / harbour
 * street (alternating sides, ~30 m apart, set back on the verge) plus one at
 * every farmstead gate and farmhouse. Pure function of the world; placement
 * bakes the lamp props (their lanterns end up in the shared glow material,
 * which blooms at night) and the night systems add pools + halos at the
 * lantern positions (`LAMP_HEADS`).
 */

export type PlannedLamp = {
  id: string;
  x: number;
  z: number;
  /** +Z of the prop (the lantern arm) points this way. */
  yaw: number;
  /** Unit direction placement may slide the lamp along to find a free spot. */
  ax: number;
  az: number;
};

/** Lantern centre in prop-local space, light range and intensity for each lamp prop. */
export const LAMP_HEADS: Record<string, { x: number; y: number; z: number; range: number; intensity: number }> = {
  "harbour-street-lamp": { x: 0, y: 2.8, z: 0.68, range: 12, intensity: 2.8 },
  "village-banner-lamp": { x: 0, y: 3.75, z: 0, range: 13, intensity: 3.2 },
  "farm-yard-lamp": { x: 0, y: 2.95, z: 0.62, range: 11, intensity: 2.8 },
};

const VILLAGE_FROM = -515;
const VILLAGE_TO = 315;
const SPACING = 29;
/** Lamp post distance from the centre line: on the verge; behind the crowd rows along the sprint barriers. */
const SETBACK = ROAD_WIDTH / 2 + 2.5;
const SETBACK_CROWD = ROAD_WIDTH / 2 + 5.5;

const cache = new WeakMap<World, PlannedLamp[]>();

export function plannedStreetLamps(world: World): PlannedLamp[] {
  const hit = cache.get(world);
  if (hit) return hit;
  const route = world.route;
  const L = route.length;
  const out: PlannedLamp[] = [];
  const houses = villageFootprints(world);
  const keepOut = [0, ...world.segments.flatMap((s) => [s.start, s.end])];
  const sprint = world.segments.find((s) => s.kind === "sprint");
  const inCrowd = (d: number) => !!sprint && wrap(d - sprint.end + 265 + L / 2, L) - L / 2 > 0 && wrap(d - sprint.end - 40 + L / 2, L) - L / 2 < 0;

  const freeOfHouses = (x: number, z: number, r: number) => houses.every((h) => (h.x - x) ** 2 + (h.z - z) ** 2 > (h.r + r) ** 2);
  const ok = (x: number, z: number, roadY: number) => {
    if (route.nearest(x, z, ROAD_WIDTH / 2 + 1.2)) return false;
    if (isOnTrafficCorridor(x, z, 1)) return false;
    const h = world.heightAt(x, z);
    if (h < SEA_LEVEL + 0.5 || Math.abs(h - roadY) > 2.2) return false;
    return freeOfHouses(x, z, 0.9);
  };

  // Village & harbour street.
  let side = 1;
  let k = 0;
  for (let d = VILLAGE_FROM; d <= VILLAGE_TO; d += SPACING, k += 1) {
    const jitter = (((k * 7919) % 13) / 13 - 0.5) * 5;
    const dd = wrap(d + jitter, L);
    side = -side;
    // Keep clear of arches (start/finish, segment banners) and the café terrace crowd.
    if (keepOut.some((a) => Math.abs(wrap(dd - a + L / 2, L) - L / 2) < 7)) continue;
    if (side < 0 && dd > 126 && dd < 174) continue;
    const s = route.sample(dd);
    const setback = inCrowd(dd) ? SETBACK_CROWD : SETBACK;
    for (const sd of [side, -side]) {
      const x = s.x - s.tz * setback * sd;
      const z = s.z + s.tx * setback * sd;
      if (!ok(x, z, s.y)) continue;
      out.push({ id: "harbour-street-lamp", x, z, yaw: Math.atan2(s.tz * sd, -s.tx * sd), ax: s.tx, az: s.tz });
      break;
    }
  }

  // Farmsteads: a lamp by the yard entrance and one in front of the farmhouse.
  const plan = getLandscape();
  for (const f of plan.farmsteads) {
    const [mx, mz] = f.mouth;
    let ux = f.x - mx;
    let uz = f.z - mz;
    const len = Math.hypot(ux, uz) || 1;
    ux /= len;
    uz /= len;
    for (const s of [1, -1]) {
      const x = mx + ux * 5 - uz * (LANE_HALF + 1.6) * s;
      const z = mz + uz * 5 + ux * (LANE_HALF + 1.6) * s;
      if (route.nearest(x, z, ROAD_WIDTH / 2 + 2) || isOnTrafficCorridor(x, z, 1)) continue;
      if (landAt(x, z).dirt < LANE_HALF + 0.3 || world.heightAt(x, z) < SEA_LEVEL + 1) continue;
      // Arm reaches over the lane.
      out.push({ id: "farm-yard-lamp", x, z, yaw: Math.atan2(uz * s, -ux * s), ax: ux, az: uz });
      break;
    }
    const house = plan.features.find((ft) => ft.kind === "farmhouse" && ft.estate === f.estate);
    if (house) {
      const fx = Math.sin(house.yaw);
      const fz = Math.cos(house.yaw);
      // Beside the front door, a little out from the wall, arm towards the house front.
      const x = house.x + fx * 7.6 + fz * 3.2;
      const z = house.z + fz * 7.6 - fx * 3.2;
      if (!route.nearest(x, z, ROAD_WIDTH / 2 + 2) && !isOnTrafficCorridor(x, z, 1) && world.heightAt(x, z) > SEA_LEVEL + 1) {
        out.push({ id: "farm-yard-lamp", x, z, yaw: house.yaw + Math.PI, ax: fz, az: -fx });
      }
    }
  }
  cache.set(world, out);
  return out;
}

// ------------------------------------------------------------------ farm lamp

function farmLamp(): { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const solid = merge([
    pcyl(0.09, 0.11, 3.35, PAL.wood, 0, -0.15, 0, 7),
    pcyl(0.12, 0.12, 0.08, PAL.woodDark, 0, 3.18, 0, 7),
    // Bracket arm + brace.
    prod(v3(0, 3.1, 0), v3(0, 3.1, 0.66), 0.03, PAL.iron, 5),
    prod(v3(0, 2.75, 0.04), v3(0, 3.08, 0.42), 0.022, PAL.iron, 4),
    // Enamel shade (dark green, pale inside) over the bulb.
    pcyl(0.035, 0.2, 0.13, PAL.ironGreen, 0, 2.98, 0.62, 10),
    pcyl(0.012, 0.012, 0.1, PAL.iron, 0, 3.04, 0.62, 4),
  ]);
  const glow = merge([pball(0.075, "#ffe2a0", 0, 2.95, 0.62, 1, 8)]);
  return { solid, glow };
}

export const farmYardLampProp: PropDefinition = {
  id: "farm-yard-lamp",
  name: "Farmyard lamp post",
  zones: [],
  radius: 0.4,
  weight: 0,
  orient: "face-road",
  build() {
    const g = new THREE.Group();
    const solid = vcMesh(geoCache("farmLamp", () => farmLamp().solid));
    solid.castShadow = true;
    g.add(solid, glowMesh(geoCache("farmLampGlow", () => farmLamp().glow)));
    return g;
  },
};

export const STREET_LAMP_PROPS: PropDefinition[] = [farmYardLampProp];
