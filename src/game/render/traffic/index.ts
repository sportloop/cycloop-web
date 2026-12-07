import type { SystemFactory } from "../systems";
import { createFarmWorkSystem } from "./farmwork";
import { createJunctionSystem } from "./junction";
import { createBalloonSystem, createFarmSystem, createFerrySystem } from "./movers";
import { createVehicleSystem } from "./vehicles";

/** Systems owned by this area. Return factories; the renderer instantiates them. */
export function createTrafficSystems(): SystemFactory[] {
  return [createJunctionSystem, createVehicleSystem, createFerrySystem, createFarmSystem, createFarmWorkSystem, createBalloonSystem];
}
