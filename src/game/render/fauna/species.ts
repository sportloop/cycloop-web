import type * as THREE from "three";
import {
  BUTTERFLY_SHOULDER,
  EAGLE_SHOULDER,
  GULL_SHOULDER,
  SWALLOW_SHOULDER,
  buildButterfly,
  buildCat,
  buildCow,
  buildDog,
  buildDragonfly,
  buildEagle,
  buildFish,
  buildGoat,
  buildGull,
  buildSheep,
  buildSwallow,
  buildWhale,
} from "./models";
import { createRigMesh, type RigMesh, type RigOptions } from "./rig";

/** Every species: geometry builder + rig tuning. Shared by the game systems and the dev page. */
export type Species = {
  id: string;
  build: () => THREE.BufferGeometry;
  rig: RigOptions;
  /** Ground speed while walking (m/s) and gait cycle radians per metre. */
  walk?: { speed: number; stride: number };
};

export const SPECIES = {
  cow: {
    id: "cow",
    build: buildCow,
    rig: { kind: "quad", quad: [0.45, 0.04, 0.35, 0.04], inkMax: 0.09, castShadow: true },
    walk: { speed: 0.7, stride: 4.2 },
  },
  sheep: {
    id: "sheep",
    build: buildSheep,
    rig: { kind: "quad", quad: [0.6, 0.04, 0.4, 0.05], inkMax: 0.06, castShadow: true },
    walk: { speed: 0.6, stride: 7 },
  },
  goat: {
    id: "goat",
    build: buildGoat,
    rig: { kind: "quad", quad: [0.55, 0.04, 0.6, 0.05], inkMax: 0.06, castShadow: true },
    walk: { speed: 0.7, stride: 7 },
  },
  dog: {
    id: "dog",
    build: buildDog,
    rig: { kind: "quad", quad: [0.75, 0.05, 0.5, 0.08], inkMax: 0.04, castShadow: true },
    walk: { speed: 2, stride: 9 },
  },
  cat: { id: "cat", build: buildCat, rig: { kind: "quad", quad: [0, 0, 0.35, 0], inkMax: 0.03, castShadow: true } },
  gull: {
    id: "gull",
    build: buildGull,
    rig: { kind: "wing", wing: [7, 0.55, 0.12, 0.7], shoulder: GULL_SHOULDER, inkMax: 0.035 },
  },
  swallow: {
    id: "swallow",
    build: buildSwallow,
    rig: { kind: "wing", wing: [16, 0.7, 0.05, 0.5], shoulder: SWALLOW_SHOULDER, inkMax: 0.02 },
  },
  eagle: {
    id: "eagle",
    build: buildEagle,
    rig: { kind: "wing", wing: [4, 0.45, 0.16, 0.6], shoulder: EAGLE_SHOULDER, inkMax: 0.06 },
  },
  butterfly: {
    id: "butterfly",
    build: buildButterfly,
    rig: { kind: "wing", wing: [17, 1.05, 0.55, 0], shoulder: BUTTERFLY_SHOULDER, inkMax: 0.008 },
  },
  dragonfly: {
    id: "dragonfly",
    build: buildDragonfly,
    rig: { kind: "wing", wing: [45, 0.35, 0.05, 0], shoulder: [0.008, 0.016, 0], inkMax: 0.006 },
  },
  fish: { id: "fish", build: buildFish, rig: { kind: "swim", swim: [14, 1, 0.35, 0], inkMax: 0.02 } },
  whale: { id: "whale", build: buildWhale, rig: { kind: "swim", swim: [1.2, 0, 8, 0], inkMax: 0.25 } },
} satisfies Record<string, Species>;

export type SpeciesId = keyof typeof SPECIES;

export function createSpeciesMesh(id: SpeciesId, count: number, overrides: Partial<RigOptions> = {}): RigMesh {
  const s: Species = SPECIES[id];
  const rig = createRigMesh(s.build(), count, { ...s.rig, ...overrides });
  rig.mesh.name = `fauna-${id}`;
  return rig;
}
