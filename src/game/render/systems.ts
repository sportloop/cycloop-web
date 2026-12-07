import type * as THREE from "three";
import type { GameEvent } from "../core/events";
import type { SegmentDefinition } from "../core/segments";
import type { RiderId, RiderState } from "../core/types";
import type { World } from "../world/island";
import type { EnvironmentState } from "./environment";

/**
 * Contract for dynamic world systems (traffic, fauna, crowds, particles…).
 *
 * A system owns a root Object3D added to the scene once, and gets one
 * `update` per rendered frame. Systems must be:
 *  - self-contained: no reaching into other systems or the engine;
 *  - cheap: instancing / shader animation, cull by distance from the camera;
 *  - deterministic where it matters for multiplayer: anything other riders
 *    should see identically (traffic, ferries, balloons) is a pure function of
 *    `ctx.time` (world clock) + seed, never Math.random.
 */
export type RiderSnapshot = {
  id: RiderId;
  state: RiderState;
  /** World-space position (already placed on the road). */
  position: THREE.Vector3;
  /** Heading in radians (atan2(tx, tz)). */
  heading: number;
  isLocal: boolean;
  /** Bike lamp mounts (world matrices, refreshed every frame by the rider view). */
  lights?: BikeLightMounts;
};

/**
 * Where a rider's bike lamps sit. Matrices map lamp-local space (+Z = the way
 * the lamp shines, +Y up, metres; already includes the rider's height scale)
 * to world space and follow the bike's pitch and rock.
 */
export type BikeLightMounts = {
  front: THREE.Matrix4;
  rear: THREE.Matrix4;
  /** Lamp size multiplier (chunky MTB / city lamps > 1, clip-on track lamps < 1). */
  size: number;
  /** Rear lamp pulses slowly instead of burning steady. */
  pulse: boolean;
  /** Stable per-rider 0..1 value (phase offsets). */
  seed: number;
};

export type FrameContext = {
  /** World clock in seconds (monotonic while rendering). */
  time: number;
  dt: number;
  camera: THREE.PerspectiveCamera;
  cameraPosition: THREE.Vector3;
  /** The rider the camera follows. */
  focus: RiderSnapshot | null;
  riders: readonly RiderSnapshot[];
  /** Events emitted since the previous frame. */
  events: readonly GameEvent[];
  env: EnvironmentState;
  world: World;
};

export type SystemInit = {
  world: World;
  /** The default route's segments (scenery). Route-specific systems use `world.routeById(id).segments`. */
  segments: SegmentDefinition[];
  /** Route the followed rider starts on (`ctx.focus.state.routeId` tracks it live). */
  routeId?: string;
  quality: "high" | "low";
  env: EnvironmentState;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
};

export interface WorldSystem {
  readonly name: string;
  readonly object: THREE.Object3D;
  update(ctx: FrameContext): void;
  dispose?(): void;
}

export type SystemFactory = (init: SystemInit) => WorldSystem | null;
