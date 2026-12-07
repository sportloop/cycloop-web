import type { RiderId } from "./types";

/**
 * Discrete things that happen during a ride. Produced by the engine (and,
 * later, the server) each frame; consumed by renderer systems (crowds cheer,
 * riders celebrate, camera cuts) and the HUD (callouts).
 *
 * Keep these serialisable — they are the multiplayer event vocabulary.
 */
export type GameEvent =
  | { type: "segment-start"; riderId: RiderId; segmentId: string }
  | { type: "segment-complete"; riderId: RiderId; segmentId: string; elapsed: number; isPersonalBest: boolean; rank?: number }
  | { type: "overtake"; riderId: RiderId; passedId: RiderId }
  | { type: "caught"; riderId: RiderId; byId: RiderId }
  | { type: "attack"; riderId: RiderId }
  | { type: "group-formed"; riderIds: RiderId[] }
  | { type: "dropped"; riderId: RiderId; fromGroupOf: RiderId }
  | { type: "lap"; riderId: RiderId; lap: number };

export type GameEventType = GameEvent["type"];
