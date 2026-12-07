import type { SystemFactory } from "../systems";
import { createParticleSystem } from "./particles";
import { createRainSystem } from "./rain";
import { createSkySystem } from "./skySystem";

export { ToonPostPipeline, type ToonPostOptions, type ToonPostSettings } from "./post";
export * from "./preferences";

/** Systems owned by this area. Return factories; the renderer instantiates them. */
export function createAtmosphereSystems(): SystemFactory[] {
  // Sky first: it advances `env` before anything else reads it this frame.
  return [createSkySystem, createRainSystem, createParticleSystem];
}
