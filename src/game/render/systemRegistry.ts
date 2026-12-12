import { createAtmosphereSystems } from "./atmosphere";
import { createEventSystems } from "./event";
import { createFaunaSystems } from "./fauna";
import { createFloraSystems } from "./flora/systems";
import { createMainlandSystem } from "./mainlandScene";
import { createNightSystems } from "./night";
import { createPropSystems } from "./props";
import { createRaceFxSystems } from "./race";
import { createSnowfallSystem } from "./snowfall";
import type { SystemFactory } from "./systems";
import { createTrafficSystems } from "./traffic";

/** Every dynamic world system, in update order. Each area owns its own module. */
export const SYSTEM_FACTORIES: SystemFactory[] = [
  ...createAtmosphereSystems(),
  createSnowfallSystem,
  ...createFloraSystems(),
  createMainlandSystem,
  ...createPropSystems(),
  ...createTrafficSystems(),
  ...createFaunaSystems(),
  ...createEventSystems(),
  ...createRaceFxSystems(),
  ...createNightSystems(),
];
