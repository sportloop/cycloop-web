import type { RiderProfile, RiderState } from "../core/types";

/**
 * Wire protocol for multiplayer.
 *
 * Model: each client is authoritative for its own rider (it owns the
 * trainer, so it owns the physics) and broadcasts compact route-space
 * states at ~4 Hz. The server relays, and can sanity-check states by
 * re-running the shared physics in `core/` (speed vs. power/weight/grade).
 * Remote riders are rendered with snapshot interpolation.
 */

export const PROTOCOL_VERSION = 1;
export const STATE_BROADCAST_INTERVAL = 250; // ms

export type ClientMessage =
  | { t: "hello"; v: number; worldId: string; routeId: string; profile: RiderProfile }
  | { t: "state"; s: RiderState }
  | { t: "bye" };

export type ServerMessage =
  | { t: "welcome"; selfId: string; riders: RiderProfile[] }
  | { t: "join"; profile: RiderProfile }
  | { t: "leave"; id: string }
  | { t: "states"; states: RiderState[] }
  | { t: "error"; message: string };
