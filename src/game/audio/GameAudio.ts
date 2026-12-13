import { MusicDirector, type MusicIntent } from "./director";
import { MusicEngine } from "./engine/MusicEngine";
import type { Section } from "./score/hooks";
import type { ArrangementId } from "./score/arrangements";
import type { AudioSettings } from "./settings";
import type { AudioFrame, AudioSink, MusicCue } from "./types";

/**
 * The ride's soundtrack: director (rules) + music engine (Tone.js). Loaded
 * on demand (it pulls in Tone.js), created from a user gesture, and handed to
 * the game engine as its `AudioSink`.
 *
 *   lobby / summary → the theme song, start to finish, quiet world
 *   riding          → adaptive: effort, place and moments drive the music
 */

export type AudioPhase = "lobby" | "riding" | "summary";

export class GameAudio implements AudioSink {
  private director: MusicDirector;
  private music: MusicEngine;
  private phase: AudioPhase = "lobby";
  private intent: MusicIntent;
  /** Last section / arrangement (dev overlay: `__cycloopAudio`). */
  now: { section: Section | null; arrangement: ArrangementId; intent: MusicIntent };

  constructor(context: AudioContext, settings: AudioSettings) {
    this.director = new MusicDirector({ cadenceTempo: settings.cadenceTempo });
    this.intent = this.director.idle();
    this.music = MusicEngine.create(context, this.intent);
    this.now = { section: null, arrangement: this.intent.arrangement, intent: this.intent };
    this.music.onSection = (section, arrangement) => {
      this.now = { ...this.now, section, arrangement };
    };
    this.music.setVolumes(settings);
    this.music.start();
  }

  setPhase(phase: AudioPhase) {
    if (phase === this.phase) return;
    this.phase = phase;
    if (phase !== "riding") this.apply(this.director.idle());
  }

  setSettings(s: AudioSettings) {
    this.director.settings = { cadenceTempo: s.cadenceTempo };
    this.music.setVolumes(s);
  }

  frame(f: AudioFrame) {
    if (this.phase !== "riding") return;
    this.apply(this.director.update(f, performance.now() / 1000));
  }

  cue(c: MusicCue) {
    if (this.phase !== "riding") return;
    const stinger = this.director.cue(c, performance.now() / 1000);
    if (stinger) this.music.stinger(stinger);
  }

  dispose() {
    this.music.dispose();
  }

  private apply(intent: MusicIntent) {
    this.intent = intent;
    this.now = { ...this.now, intent };
    this.music.setIntent(intent);
  }
}
