import type * as THREE from "three";

/**
 * Shared contract for the mainland feature kits. Kits build self-contained
 * scenery from a placement spec; the world foundation decides where things go
 * and hands in the terrain sampler, so kits never import world state directly.
 */
export type SiteContext = {
  /** Final (carved) terrain height in world space. */
  heightAt: (x: number, z: number) => number;
  /** Distance (m) to the edge of the nearest road (negative on it) — any road, not just the kit's own. */
  roadDistance?: (x: number, z: number) => number;
  /** Surface level of the road at (x, z) (null off the roads) — zebras and kerbs painted on another road. */
  roadSurface?: (x: number, z: number) => number | null;
  /** Deterministic seed for this site. */
  seed: number;
};

/** A polyline in world XZ (metres), optionally with road elevations. */
export type PathXZ = ReadonlyArray<{ x: number; z: number; y?: number }>;

/** A built piece of scenery plus optional per-frame animation and disposal. */
export type KitBuild = {
  object: THREE.Object3D;
  /** Called every frame with elapsed seconds and the camera position (for LOD / animation). */
  update?: (time: number, camera: THREE.Vector3) => void;
  dispose: () => void;
  /** Approximate stats, for budgeting. */
  stats?: { drawCalls: number; triangles: number };
};
