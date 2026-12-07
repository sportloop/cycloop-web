import * as THREE from "three";
import type { SegmentDefinition } from "../core/segments";
import type { World } from "../world/island";
import { createVegetation, getLodRegistry, resetLodRegistry } from "./flora";
import { PROPS } from "./props";
import { placeProps } from "./props/placement";
import { createVillage, createWindTurbines } from "./structures";

export { updateLods, type LodChunk } from "./flora";

export type Animated = {
  update: (time: number) => void;
  /** When set, the object is hidden (and not animated) beyond `cullDistance`. */
  object?: THREE.Object3D;
  cullDistance?: number;
};

/** Static world dressing built once at load. Dynamic things live in `systems`. */
export function createScenery(world: World, segments: SegmentDefinition[]) {
  resetLodRegistry();
  const animated: Animated[] = [];
  const group = new THREE.Group();
  group.add(createVegetation(world), createVillage(world), createWindTurbines(world, animated));
  const props = placeProps(world, segments, PROPS);
  group.add(props.group);
  animated.push(...props.animated);
  // Race gantries are per route (and direction): see event/index.ts.
  return { group, animated, lods: getLodRegistry() };
}
