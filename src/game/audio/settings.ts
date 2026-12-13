/** Player audio preferences (localStorage). No Tone.js here. */

/** Mixer channels, each 0..1. */
export const AUDIO_CHANNELS = [
  { id: "master", label: "Master" },
  { id: "music", label: "Music" },
  { id: "road", label: "Road & bike" },
  { id: "wind", label: "Wind" },
  { id: "water", label: "Water" },
  { id: "nature", label: "Birds & nature" },
  { id: "spectators", label: "Spectators" },
] as const;

export type AudioChannel = (typeof AUDIO_CHANNELS)[number]["id"];

export type AudioSettings = Record<AudioChannel, number> & {
  /** Music tempo follows your cadence (else a steady tempo). */
  cadenceTempo: boolean;
};

const KEY = "cycloop:audio";

export const DEFAULT_AUDIO: AudioSettings = {
  master: 0.9,
  music: 0.7,
  road: 0.5,
  wind: 0.7,
  water: 0.8,
  nature: 0.8,
  spectators: 0.8,
  cadenceTempo: true,
};

const unit = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);

export function loadAudioSettings(): AudioSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<AudioSettings> & { ambience?: number };
    const out = { ...DEFAULT_AUDIO };
    for (const { id } of AUDIO_CHANNELS) out[id] = unit(raw[id], DEFAULT_AUDIO[id]);
    out.cadenceTempo = typeof raw.cadenceTempo === "boolean" ? raw.cadenceTempo : DEFAULT_AUDIO.cadenceTempo;
    return out;
  } catch {
    return DEFAULT_AUDIO;
  }
}

export function saveAudioSettings(s: AudioSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // storage unavailable
  }
}
