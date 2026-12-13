import type { ArrangementId } from "./score/arrangements";

/**
 * The engine ↔ audio boundary. The game engine knows nothing about Tone.js:
 * it hands an `AudioSink` a snapshot of the ride ~10× a second and raises
 * cues for moments. Pure types.
 */

/** Moments the engine reports (local rider only). */
export type MusicCue =
  | "kom" // finished a climb segment
  | "sprint" // finished a sprint segment
  | "pb" // personal best on a segment
  | "achievement"
  | "lap"
  | "new-road"
  | "interval-up" // structured workout: harder interval starts
  | "interval-down" // recovery starts
  | "dropped" // you lost the wheel
  | "regrouped"; // you're in a group again

export type AudioFrame = {
  riding: boolean;
  paused: boolean;
  /** rpm */
  cadence: number;
  /** W, 3 s mean */
  power3s: number;
  ftp: number;
  /** km/h */
  speed: number;
  /** % */
  grade: number;
  groupSize: number;
  segment: { kind: "climb" | "sprint"; remaining: number } | null;
  /** Clear of the bunch by ≥ 5 s. */
  breakaway: boolean;
  routeId: string;
  /** Where you are, musically (see audio/place.ts). */
  arrangement: ArrangementId;
  /** 0..1 open water around you */
  water: number;
  inTunnel: boolean;
  /** 0..1 (sea level → ~1400 m) */
  altitude: number;
  /** Route surface code (core/route.ts SURFACE_CODES). */
  surface: number;
};

export interface AudioSink {
  frame(frame: AudioFrame): void;
  cue(cue: MusicCue): void;
}
