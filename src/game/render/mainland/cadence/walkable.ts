import type { World } from "../../../world/island";
import { expectWalkable, registerWalkable } from "../../walkable";
import { CITY_SEED, cityRoads } from "./cityRoads";
import { CITY_ZONE, cityPlanReady, cityPlanSteps } from "./plan";

/**
 * Port Cadence's walkable surface (render/walkable.ts): the city plan's
 * hardscape, once the plan is worked out — driven a slice at a time by any
 * placer waiting on it (the city tiles and the crit kit share the same build).
 */
export function declareCadenceWalkable(world: World) {
  const key = `${CITY_SEED}|${cityRoads(world).length}`;
  const bounds = { x0: CITY_ZONE.x0, x1: CITY_ZONE.x1, z0: CITY_ZONE.z0, z1: CITY_ZONE.z1 };
  registerWalkable({
    id: "cadence-city",
    ...bounds,
    top: (x, z) => cityPlanReady(key)?.hard.walkTop(x, z) ?? null,
    get hard() {
      return cityPlanReady(key)?.hard;
    },
  });
  expectWalkable({
    id: "cadence-city",
    ...bounds,
    ready: () => !!cityPlanReady(key),
    drive: () => cityPlanSteps(cityRoads(world), world.heightAt, CITY_SEED),
  });
}
