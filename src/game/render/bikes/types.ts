import type * as THREE from "three";

/**
 * Contract for a bicycle design.
 *
 * Coordinate conventions (metres, for a rider of 178 cm — the whole rider+bike
 * is uniformly scaled for other heights):
 *  - +Z is forward (direction of travel), +Y is up, X is lateral.
 *  - Origin is on the ground, roughly midway between the wheel contact points.
 *  - Wheels: each is an Object3D positioned AT ITS AXLE; the renderer spins it
 *    by setting `rotation.x` (wheel plane is the local YZ plane). Wheel bottom
 *    must touch y = 0, i.e. axle.y === wheelRadius.
 *  - Cranks: two Object3Ds (left x<0, right x>0) positioned at the bottom
 *    bracket; renderer sets `rotation.x`. At rotation 0 the crank arm points
 *    straight DOWN (-Y) and the pedal sits at (0, -crankLength, 0) locally.
 *    Cranks are driven 180° apart by the renderer.
 *  - The rider is posed from `anchors`: hips sit on `saddle`, feet on the
 *    pedals, hands on `hands` (x = half the grip width, use a positive value).
 *    The leg chain is thigh 0.43 + shin 0.45 m, so keep the distance from
 *    saddle to the bottom bracket within ~0.68–0.76 m or the legs can't reach.
 */
export type BikeAnchors = {
  wheelRadius: number;
  rearAxle: THREE.Vector3;
  frontAxle: THREE.Vector3;
  bottomBracket: THREE.Vector3;
  crankLength: number;
  /** Top-centre of the saddle */
  saddle: THREE.Vector3;
  /** Right-hand grip position; the left hand mirrors x */
  hands: THREE.Vector3;
  /** 0 = bolt-upright (city bike) … 1 = flat-backed (time-trial) */
  posture: number;
};

export type BikeColors = {
  /** Main frame paint */
  frame: string;
  /** Secondary colour: decals, bar tape, saddle detail */
  accent: string;
};

export type BikeBuild = {
  /** Static parts: frame, fork, bars, saddle, accessories */
  frame: THREE.Group;
  rearWheel: THREE.Object3D;
  frontWheel: THREE.Object3D;
  /** [left, right] */
  cranks: [THREE.Object3D, THREE.Object3D];
  anchors: BikeAnchors;
};

export type BikeCategory =
  | "road"
  | "aero"
  | "tt"
  | "gravel"
  | "cyclocross"
  | "mtb"
  | "classic"
  | "track"
  | "touring"
  | "city"
  | "fat"
  | "e-bike";

export type BikeDesign = {
  id: string;
  name: string;
  category: BikeCategory;
  /** One-line description shown in the garage */
  description: string;
  /** Suggested default paint (used when the catalog entry has no colourways) */
  defaultColors: BikeColors;
  /**
   * Build a fresh bike. Geometry must be per-build (it is disposed when the
   * rider swaps bikes); materials should come from the shared caches
   * (`mat.*` / `toonColor`). A material created per build should set
   * `material.userData.perInstance = true` so it gets disposed too (mark shared
   * geometry with `geometry.userData.shared = true`). See `disposeBikeBuild`.
   */
  build(colors: BikeColors): BikeBuild;
};
