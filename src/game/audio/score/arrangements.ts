import type { DrumStyle, VoiceType } from "./hooks";
import type { ModeId } from "./theory";

/**
 * Regional arrangements: the same theme recoloured per place. "hook" means
 * the section's own home voice / drums (A synth + motorik, B brass + stomp,
 * C whistle + island). Pure data.
 */

export type ArrangementId = "base" | "cadence" | "night" | "ashcrown" | "snow" | "hollowpine" | "castle" | "coast" | "velodrome";
export type PadType = "warm" | "synthwave" | "glass" | "strings" | "brass";
export type BassStyle = "pulse" | "funk" | "walk" | "long";

export type Arrangement = {
  name: string;
  mode: ModeId;
  lead: VoiceType | "hook";
  pad: PadType;
  bass: BassStyle;
  drums: DrumStyle | "hook";
  /** Base reverb send 0..1 */
  verb: number;
  /** Ambience character 0..1 (scaled live by speed, water nearby, crowds). */
  birds: number;
  wind: number;
};

export const ARRANGEMENTS: Record<ArrangementId, Arrangement> = {
  base: { name: "Cycloop Island", mode: "major", lead: "hook", pad: "warm", bass: "pulse", drums: "hook", verb: 0.22, birds: 0.3, wind: 0.2 },
  cadence: { name: "Port Cadence", mode: "major", lead: "rhodes", pad: "warm", bass: "funk", drums: "funk", verb: 0.18, birds: 0.05, wind: 0.1 },
  night: { name: "Night crit", mode: "dorian", lead: "saw", pad: "synthwave", bass: "pulse", drums: "synthwave", verb: 0.32, birds: 0, wind: 0.15 },
  ashcrown: { name: "Mount Ashcrown", mode: "minor", lead: "flute", pad: "strings", bass: "long", drums: "frame", verb: 0.4, birds: 0.1, wind: 0.5 },
  snow: { name: "Ashcrown snow line", mode: "lydian", lead: "bell", pad: "glass", bass: "long", drums: "none", verb: 0.55, birds: 0, wind: 0.7 },
  hollowpine: { name: "Hollowpine", mode: "major", lead: "pluck", pad: "strings", bass: "walk", drums: "brush", verb: 0.3, birds: 0.6, wind: 0.15 },
  castle: { name: "Castle & Roman road", mode: "dorian", lead: "harp", pad: "brass", bass: "long", drums: "frame", verb: 0.38, birds: 0.3, wind: 0.25 },
  coast: { name: "Coast & islets", mode: "mixolydian", lead: "steelpan", pad: "warm", bass: "walk", drums: "island", verb: 0.25, birds: 0.2, wind: 0.3 },
  velodrome: { name: "Velodrome", mode: "major", lead: "saw", pad: "brass", bass: "pulse", drums: "motorik", verb: 0.3, birds: 0, wind: 0.2 },
};
