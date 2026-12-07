import type { SystemFactory } from "../systems";
import { createBirds } from "./birds";
import { createHerds } from "./herds";
import { createInsects } from "./insects";
import { createSeaLife } from "./sea";
import { createVillagePets } from "./village";

/** Systems owned by this area. Return factories; the renderer instantiates them. */
export function createFaunaSystems(): SystemFactory[] {
  return [createHerds, createBirds, createVillagePets, createInsects, createSeaLife];
}
