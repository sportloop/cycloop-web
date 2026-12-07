import * as THREE from "three";

/**
 * Shared uniform objects injected into every toon material by the atmosphere
 * shader patches (see `toon.ts`). Because the *same objects* are referenced
 * from every program, updating `.value` once per frame updates them all.
 */
export const ATMO_UNIFORMS = {
  /** World clock, seconds. */
  atmoTime: { value: 0 },
  /** xy = cloud-shadow scroll offset (m), z = cover 0..1, w = shadow strength 0..1. */
  atmoCloud: { value: new THREE.Vector4(0, 0, 0.25, 0.4) },
  /** Surface wetness 0..1. */
  atmoWet: { value: 0 },
  /** Sky colour reflected by wet surfaces (linear). */
  atmoSky: { value: new THREE.Color("#bfeaff") },
  /** Direction towards the key light (sun or moon), world space. */
  atmoKeyDir: { value: new THREE.Vector3(-0.45, 0.72, 0.52).normalize() },
  /** Key light colour × intensity (linear). */
  atmoKeyColor: { value: new THREE.Color(1, 0.95, 0.85) },
  /** Multiplier for `glowMaterial` (lamps, windows) — >1 at night so they bloom. */
  atmoGlow: { value: 1 },
  /**
   * 1 while the ToonPostPipeline renders its scene pass: materials that opt
   * out of ink write alpha 0, which the outline pass reads as a mask.
   * 0 otherwise so plain renderers (alpha canvases) are unaffected.
   */
  atmoMask: { value: 0 },
};
