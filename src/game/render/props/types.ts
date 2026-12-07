import type * as THREE from "three";

/**
 * Contract for world props.
 *
 * A prop is a small self-contained model; the placement system (not the
 * prop) decides where it goes based on `zones`. Conventions:
 *  - Metres, +Y up. Origin at ground contact, centred on the footprint.
 *  - "Front" faces +Z. Props with orient "face-road" get +Z pointed at the road.
 *  - Use materials from `render/toon.ts` only (toonColor / toonMaterial /
 *    glowMaterial) so everything is cel-shaded with ink outlines.
 *  - Keep each prop light: aim for < 2k triangles and < 25 meshes. Reuse
 *    geometries/materials across instances (module-level caches are fine).
 *  - No DOM / canvas usage at build time (must be constructible in Node).
 *  - Set castShadow = true on meshes taller than ~0.5 m.
 */

export type PropZone =
  /** Quayside / waterfront of the harbour village (near the start line) */
  | "harbour"
  /** Between houses in the village */
  | "village"
  /** Beside the road anywhere on the loop, 5–9 m from the centre line */
  | "roadside"
  /** Open grassy fields at low altitude */
  | "meadow"
  /** Inside forest patches */
  | "forest"
  /** Sandy shore just above sea level */
  | "beach"
  /** Floating on / standing in the sea near the coast */
  | "water"
  /** Exposed rocky hillsides and the mountain */
  | "hillside"
  /** At or near the KOM summit */
  | "summit"
  /** Waterline along the coast: origin on the shoreline, +Z points out to sea (piers, kayaks) */
  | "shore";

export type PropOrientation = "face-road" | "along-road" | "random";

/**
 * How placement fits the prop to the terrain (heights are sampled on the
 * rendered terrain mesh at the centre + a ring of `radius` points):
 *  - "min":   upright, origin at the lowest sampled point (never floats; the
 *             uphill side is buried). Default for small props.
 *  - "align": tilted to the local slope normal (clamped by `maxTilt`) — bales,
 *             logs, rocks, boats on the sand, blankets.
 *  - "level": upright, origin at the highest sampled point; a stone foundation
 *             skirt (see `foundation`) is added down to the lowest point.
 *             Default for big props (radius >= 3).
 *  - "water": origin at sea level (floating things).
 */
export type GroundMode = "min" | "align" | "level" | "water";

export type Foundation = {
  /** "box" uses w × d (local axes), "round" uses w as the diameter. */
  shape: "box" | "round";
  w: number;
  d: number;
  color?: string;
};

export type PropDefinition = {
  id: string;
  name: string;
  zones: PropZone[];
  /** Footprint radius in metres, used for spacing / collision with roads */
  radius: number;
  /** Relative spawn frequency within its zones (1 = normal, 0.1 = rare) */
  weight: number;
  /** Optional cap on total instances in the world (landmarks: 1) */
  maxCount?: number;
  orient: PropOrientation;
  /** Terrain fitting (see GroundMode). Defaults: water zone → "water", radius >= 3 → "level", else "min". */
  ground?: GroundMode;
  /** Extra depth pushed into the ground in metres (default 0.04; bales/rocks ~0.1). */
  sink?: number;
  /** "align" only: max tilt in radians (default 0.3). */
  maxTilt?: number;
  /** Reject spots whose height range under the footprint exceeds this (metres). */
  maxDrop?: number;
  /** "level" only: plinth added under the prop down to the lowest terrain point. */
  foundation?: Foundation;
  build(rng: () => number): THREE.Object3D;
  /** Optional idle animation (flags, windmills, bobbing boats). `time` in seconds. */
  animate?(object: THREE.Object3D, time: number): void;
};
