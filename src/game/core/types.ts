/**
 * Shared rider data model.
 *
 * `RiderState` is intentionally small and flat: it is exactly what gets
 * broadcast over the network in multiplayer. Position is expressed in
 * route-space (distance + lateral offset) rather than world XYZ, so it is
 * compact, deterministic to render and trivially validated server-side.
 */

export type RiderId = string;

export type RiderKind = "local" | "bot" | "remote";

export type RiderAppearance = {
  jersey: string;
  /** Secondary jersey/helmet colour */
  accent: string;
  skin: string;
  /** Bike paint colour */
  bike: string;
  /** Bike secondary paint (decals, bar tape); falls back to `accent` */
  bikeAccent?: string;
  /** Bike design id (see render/bikes); falls back to the default road bike */
  bikeModel?: string;
  // Optional kit customisation — anything missing is derived deterministically from the rider id.
  kitPattern?: KitPattern;
  helmet?: string;
  socks?: string;
  shoes?: string;
  gloves?: string;
  hair?: string;
  hairStyle?: HairStyle;
  /** Race number printed on the jersey back (1–999) */
  raceNumber?: number;
};

export type KitPattern = "solid" | "stripes" | "hoops" | "sash" | "polka" | "gradient";
export type HairStyle = "short" | "ponytail" | "bun" | "spiky";

export type RiderProfile = {
  id: RiderId;
  name: string;
  kind: RiderKind;
  /** kg — drives climbing speed */
  weight: number;
  /** cm — drives aerodynamic drag */
  height: number;
  appearance: RiderAppearance;
  /** AI riders only: what other clients need to know about them (they can't see the bot's brain). */
  npc?: NpcInfo;
};

export type NpcInfo = {
  /** Pace partner: holds a steady W/kg */
  pacer: boolean;
  /** Threshold power (W) */
  ftp: number;
};

export type RiderState = {
  id: RiderId;
  routeId: string;
  /** Total distance ridden (monotonic, not wrapped) — metres */
  distance: number;
  /**
   * Where `distance` sits on `routeId`: the rider's position along the route
   * is `distance + routeOffset` (unwrapped; see `routePos`). Only changes when
   * the rider jumps onto another route (U-turn, route pick, dev teleport), so
   * `distance` itself stays monotonic.
   */
  routeOffset: number;
  /** Lateral offset from centre line, metres (+ = right) */
  lateral: number;
  /** m/s */
  speed: number;
  /** W */
  power: number;
  /** rpm */
  cadence: number;
  /** bpm (0 = unknown) */
  heartRate: number;
  /** Fraction of aero drag saved by drafting, 0..1 */
  draft: number;
  /** Crank angle (radians) — purely cosmetic, drives pedalling animation */
  crank: number;
  /** Simulation time (ms) at which this state was produced */
  time: number;
};

export type SensorInput = {
  power: number;
  cadence: number;
  heartRate: number;
};

export function createRiderState(id: RiderId, routeId: string, distance = 0, lateral = 0): RiderState {
  return {
    id,
    routeId,
    distance,
    routeOffset: 0,
    lateral,
    speed: 0,
    power: 0,
    cadence: 0,
    heartRate: 0,
    draft: 0,
    crank: 0,
    time: 0,
  };
}

/**
 * Position along the rider's own route (unwrapped, metres). Only compare
 * these between riders on the same `routeId`.
 */
export function routePos(s: RiderState): number {
  return s.distance + (s.routeOffset || 0);
}

/** Can these two riders be compared along the road (same route and direction)? */
export function sameRoute(a: RiderState, b: RiderState): boolean {
  return a.routeId === b.routeId;
}
