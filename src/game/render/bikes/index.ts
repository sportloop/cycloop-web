import type * as THREE from "three";
import { modelById } from "../../catalog/data";
import { roadEndurance } from "./road";
import { BIKES_A } from "./setA";
import { BIKES_B } from "./setB";
import { BIKES_C } from "./setC";
import { BIKES_D } from "./setD";
import { BIKES_E } from "./setE";
import { BIKES_F } from "./setF";
import type { BikeBuild, BikeColors, BikeDesign } from "./types";

/** Every registered design (house bikes + brand bikes as builders add them). */
export const BIKES: BikeDesign[] = [roadEndurance, ...BIKES_A, ...BIKES_B, ...BIKES_C, ...BIKES_D, ...BIKES_E, ...BIKES_F];

const byId = new Map(BIKES.map((b) => [b.id, b]));

/** Registered designs whose catalog entry is "built" (what players and bots can ride). */
export const BUILT_BIKES: BikeDesign[] = (() => {
  const built = BIKES.filter((b) => modelById(b.id)?.status === "built");
  return built.length ? built : BIKES;
})();

export function isRegistered(id: string | undefined): boolean {
  return !!id && byId.has(id);
}

export function bikeById(id: string | undefined): BikeDesign {
  return (id && byId.get(id)) || roadEndurance;
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Deterministic bike for riders that haven't chosen one (AI riders) — built bikes only. */
export function bikeForRider(riderId: string, chosen?: string): BikeDesign {
  if (chosen) return bikeById(chosen);
  return BUILT_BIKES[hash(riderId) % BUILT_BIKES.length];
}

/** Deterministic catalog colourway for an AI rider on `design` (falls back to the design default). */
export function colorsForRider(riderId: string, design: BikeDesign): BikeColors {
  const ways = modelById(design.id)?.colorways ?? [];
  if (!ways.length) return design.defaultColors;
  const c = ways[hash(`${riderId}:paint`) % ways.length];
  return { frame: c.frame, accent: c.accent };
}

/**
 * Free a bike build's GPU resources. Geometry is per-build; materials are
 * mostly shared caches (toonColor), so only materials flagged
 * `userData.perInstance` are disposed. Textures flagged `sharedTexture` are kept.
 */
export function disposeBikeBuild(build: BikeBuild) {
  const roots: THREE.Object3D[] = [build.frame, build.rearWheel, build.frontWheel, ...build.cranks];
  for (const root of roots) {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (!mesh.geometry.userData?.shared) mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) if (m?.userData?.perInstance) m.dispose();
    });
  }
}
