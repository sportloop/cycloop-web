import type { VoiceType } from "./score/hooks";
import type { PadType } from "./score/arrangements";
import { RECORDED_AMBIENCE, RECORDED_INSTRUMENTS } from "./samples.generated";

/**
 * Recorded assets for the hybrid soundtrack. The score is code; instruments
 * and ambience are real recordings where we have them (all CC0 / public
 * domain — public/audio/CREDITS.md). Anything missing falls back to the
 * built-in synth / generated noise, so the game always has sound.
 *
 * The file list is generated: edit scripts/audio/sources.mjs and run
 * `node scripts/audio/import.mjs` (see docs/cycloopia-audio.md).
 */

export type InstrumentId = VoiceType | `pad-${PadType}` | "bass";
export type AmbienceId = "road" | "gravel" | "wind" | "water" | "birds" | "crowd";

export type SampleSet = {
  /** Note name → URL (best format for this browser). */
  urls: Record<string, string>;
  /** Release (s): sustained instruments fade quickly, plucked ones ring. */
  release: number;
};

const RELEASE: Partial<Record<InstrumentId, number>> = { flute: 0.35, brass: 0.3, "pad-brass": 0.8, "pad-strings": 0.9 };

/** Opus where the browser decodes it, else AAC. */
function format(): "webm" | "m4a" {
  if (typeof document === "undefined") return "m4a";
  return document.createElement("audio").canPlayType('audio/webm; codecs="opus"') ? "webm" : "m4a";
}

let fmt: "webm" | "m4a" | null = null;
const ext = () => (fmt ??= format());

/** The recorded set for an instrument, or null (use the synth). */
export function sampleSet(id: InstrumentId): SampleSet | null {
  const notes = RECORDED_INSTRUMENTS[id];
  if (!notes?.length) return null;
  return {
    urls: Object.fromEntries(notes.map((n) => [n, `/audio/instruments/${id}/${n.replace("#", "s")}.${ext()}`])),
    release: RELEASE[id] ?? 1.2,
  };
}

/** The recorded loop for an ambience bed, or null (use the generated stand-in). */
export function ambienceUrl(id: AmbienceId): string | null {
  return (RECORDED_AMBIENCE as readonly string[]).includes(id) ? `/audio/ambience/${id}.${ext()}` : null;
}
