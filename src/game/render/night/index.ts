import type { SystemFactory } from "../systems";
import { NIGHT_LIGHT_UNIFORMS } from "./lightField";
import { createBikeLightSystem } from "./bikeLights";
import { createStreetLightSystem } from "./streetLights";

export { NIGHT_LIGHT_UNIFORMS, applyNightLight } from "./lightField";

/** Night lighting: street lamps / lit windows and bike lamps. Hidden (no cost) by day. */
export function createNightSystems(): SystemFactory[] {
  if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
    (window as unknown as { __cycloopNight?: unknown }).__cycloopNight = { uniforms: NIGHT_LIGHT_UNIFORMS };
  }
  return [createStreetLightSystem, createBikeLightSystem];
}
