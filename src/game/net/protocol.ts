import type { GameEvent } from "../core/events";
import type { RiderProfile, RiderState } from "../core/types";

/**
 * Wire protocol for multiplayer.
 *
 * Players: each client is authoritative for its own rider (it owns the
 * trainer, so it owns the physics) and sends compact route-space states at
 * ~4 Hz. The server carries every player forward between reports (and on
 * their last effort if reports stop), so bots — and everyone else — see
 * where they are now.
 *
 * AI riders: simulated once, on the server, with the same `core/` code the
 * offline game runs in the browser: a bunch on every route a player picks,
 * plus the island's ambient population riding every route both ways.
 *
 * Streaming: each client only hears about riders near them (interest
 * management, `server/room.ts`): `join` / `leave` as riders come in and out
 * of range, and binary state frames (`codec.ts`) at ~10 Hz stamped with the
 * server clock. Clients extrapolate every rider to the server's present
 * (`PredictedRiderController`), using ping/pong to learn the clock offset;
 * if the server goes quiet, riders replay their last effort until it's back.
 *
 * Reconnecting: `welcome` hands out a resume token; a `hello` with it takes
 * the rider back within the server's grace period (meanwhile the server
 * keeps them riding their last effort).
 */

export const PROTOCOL_VERSION = 3;
export const STATE_BROADCAST_INTERVAL = 250; // ms, client → server
export const SERVER_BROADCAST_INTERVAL = 100; // ms, server → clients
export const PING_INTERVAL = 1000; // ms

/** A rider entering your range: their profile and the handle state frames use for them. */
export type NetRider = { profile: RiderProfile; h: number };

export type ClientMessage =
  | {
      t: "hello";
      v: number;
      worldId: string;
      /** Home route: where your bunch rides */
      routeId: string;
      /** Position along `routeId` (m) — the bunch spawns around it */
      position: number;
      /** Bots wanted in your bunch */
      bots: number;
      profile: RiderProfile;
      /** Token from a previous `welcome`: take my rider back after a dropped connection */
      resume?: string;
    }
  /** `at`: the sender's estimate of the server clock when `s` was true (reports are stale by the trip). */
  | { t: "state"; s: RiderState; at?: number }
  /** Change home route (lobby route pick, dev teleport): bring a bunch there. */
  | { t: "route"; routeId: string; position: number }
  | { t: "bots"; count: number }
  /** Name, kit or body changed. */
  | { t: "profile"; profile: Pick<RiderProfile, "name" | "weight" | "height" | "appearance"> }
  /** `c`: client clock (ms) */
  | { t: "ping"; c: number }
  | { t: "bye" };

export type ServerMessage =
  /** `riders`: who's in range now. `time`: server clock. `resume`: token for reconnecting. */
  | { t: "welcome"; selfId: string; riders: NetRider[]; time: number; resume: string }
  | ({ t: "join" } & NetRider)
  | { t: "leave"; id: string }
  /** A rider you can see changed name, kit or body. */
  | { t: "profile"; profile: RiderProfile }
  | { t: "events"; events: GameEvent[] }
  /** `c`: the ping's client clock, `s`: server clock when answered */
  | { t: "pong"; c: number; s: number }
  | { t: "error"; message: string };
