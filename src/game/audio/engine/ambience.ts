import * as Tone from "tone";
import type { Ambience } from "../director";
import { ambienceUrl, type AmbienceId } from "../samples";

/**
 * The world's sound beds: road, gravel, wind, water, birds and crowd. Each
 * bed plays its recorded loop (samples.ts) when there is one, else a
 * generated stand-in, through its own level control. Crowd extras (claps on
 * the beat, the crowd singing the hook, roars) are driven by MusicEngine.
 */

/** Level of each bed at full intensity (recordings are normalised to −20 LUFS; the road sits back). */
const BED_GAIN: Record<AmbienceId, number> = { road: 0.45, gravel: 0.45, wind: 0.5, water: 0.55, birds: 1, crowd: 0.45 };

/** Player-facing mixer channels (settings sliders). */
export type AmbienceChannel = "road" | "wind" | "water" | "nature" | "spectators";
export const CHANNEL_OF: Record<AmbienceId, AmbienceChannel> = {
  road: "road",
  gravel: "road",
  wind: "wind",
  water: "water",
  birds: "nature",
  crowd: "spectators",
};

export class AmbienceBeds {
  readonly out = new Tone.Gain(1);
  /** Low-pass for tunnels. */
  readonly filter = new Tone.Filter(20000, "lowpass");
  readonly roar = new Tone.Gain(0);
  readonly claps: Tone.NoiseSynth;
  readonly clapLevel = new Tone.Gain(0);
  readonly chantLevel = new Tone.Gain(0);
  readonly chant: Tone.PolySynth;
  private levels = new Map<AmbienceId, Tone.Gain>();
  /** One fader per channel, between the beds and the tunnel filter. */
  readonly channels: Record<AmbienceChannel, Tone.Gain>;
  private nodes: Tone.ToneAudioNode[] = [];
  private bird: Tone.Synth | null = null;
  private birdBusy = 0;
  private birdLevel = 0;
  private timer: ReturnType<typeof setInterval>;

  constructor() {
    this.filter.connect(this.out);
    const fader = () => new Tone.Gain(1).connect(this.filter);
    this.channels = { road: fader(), wind: fader(), water: fader(), nature: fader(), spectators: fader() };
    this.nodes.push(...Object.values(this.channels));
    const beds: AmbienceId[] = ["road", "gravel", "wind", "water", "birds", "crowd"];
    for (const id of beds) {
      const level = new Tone.Gain(0).connect(this.channels[CHANNEL_OF[id]]);
      this.levels.set(id, level);
      this.nodes.push(level);
      const url = ambienceUrl(id);
      if (url) {
        const player = new Tone.Player({ url, loop: true, fadeIn: 1, fadeOut: 1, onload: () => player.start() }).connect(level);
        this.nodes.push(player);
        if (id === "crowd") this.roarFrom(player);
      } else this.generated(id, level);
    }
    this.roar.connect(this.channels.spectators);
    this.claps = new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.06, sustain: 0 } });
    this.claps.volume.value = -8;
    const clapF = new Tone.Filter({ frequency: 1600, type: "bandpass", Q: 0.9 });
    this.claps.chain(clapF, this.clapLevel, this.channels.spectators);
    this.chant = new Tone.PolySynth(Tone.Synth, { oscillator: { type: "fatsawtooth", count: 5, spread: 45 }, envelope: { attack: 0.06, decay: 0.2, sustain: 0.7, release: 0.4 } });
    this.chant.volume.value = -16;
    const vowel = new Tone.Filter({ frequency: 750, type: "bandpass", Q: 1.8 });
    const soften = new Tone.Filter(2200, "lowpass");
    this.chant.chain(vowel, soften, this.chantLevel, this.channels.spectators);
    this.nodes.push(this.claps, clapF, this.chant, vowel, soften, this.clapLevel, this.chantLevel, this.roar);
    this.timer = setInterval(() => this.tickBirds(), 150);
  }

  /** Generated stand-ins until recordings are added. */
  private generated(id: AmbienceId, level: Tone.Gain) {
    const keep = <T extends Tone.ToneAudioNode>(n: T) => {
      this.nodes.push(n);
      return n;
    };
    switch (id) {
      case "road": {
        const f = keep(new Tone.Filter(350, "lowpass")).connect(level);
        keep(new Tone.Noise("brown")).connect(f).start();
        keep(new Tone.LFO(0.7, 250, 460)).connect(f.frequency).start();
        break;
      }
      case "gravel": {
        // Crunch: band-passed noise, chopped quickly.
        const chop = keep(new Tone.Gain(0.6)).connect(level);
        const f = keep(new Tone.Filter({ frequency: 1800, type: "bandpass", Q: 0.7 })).connect(chop);
        keep(new Tone.Noise("white")).connect(f).start();
        keep(new Tone.LFO(13, 0.25, 1)).connect(chop.gain).start();
        break;
      }
      case "wind": {
        const gust = keep(new Tone.Gain(1)).connect(level);
        const f = keep(new Tone.Filter({ frequency: 900, type: "bandpass", Q: 0.6 })).connect(gust);
        keep(new Tone.Noise("pink")).connect(f).start();
        keep(new Tone.LFO(0.13, 500, 1700)).connect(f.frequency).start();
        keep(new Tone.LFO(0.21, 0.45, 1)).connect(gust.gain).start();
        break;
      }
      case "water": {
        const wave = keep(new Tone.Gain(1)).connect(level);
        const f = keep(new Tone.Filter(1100, "lowpass")).connect(wave);
        keep(new Tone.Noise("pink")).connect(f).start();
        keep(new Tone.LFO(0.11, 0.12, 1)).connect(wave.gain).start();
        keep(new Tone.LFO(0.07, 600, 1500)).connect(f.frequency).start();
        break;
      }
      case "birds": {
        this.bird = keep(new Tone.Synth({ oscillator: { type: "sine" }, envelope: { attack: 0.005, decay: 0.05, sustain: 0.3, release: 0.03 } }));
        this.bird.volume.value = -24;
        this.bird.connect(level);
        break;
      }
      case "crowd": {
        const f = keep(new Tone.Filter({ frequency: 1100, type: "bandpass", Q: 0.8 }));
        f.connect(level);
        keep(new Tone.Noise("pink")).connect(f).start();
        keep(new Tone.LFO(0.25, 800, 1500)).connect(f.frequency).start();
        this.roarFrom(f);
        break;
      }
    }
  }

  private roarFrom(source: Tone.ToneAudioNode) {
    source.connect(this.roar);
  }

  private tickBirds() {
    if (!this.bird || Math.random() > this.birdLevel * 0.12) return;
    const now = Tone.now();
    if (now < this.birdBusy) return;
    const t0 = now + 0.02;
    const base = 2200 + Math.random() * 1800;
    const n = 2 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i += 1) {
      const t = t0 + i * 0.11;
      const f = base * (1 + Math.random() * 0.12);
      try {
        this.bird.triggerAttackRelease(f, 0.07, t, 0.3 + Math.random() * 0.5);
        this.bird.frequency.exponentialRampToValueAtTime(f * 1.45, t + 0.06);
      } catch {
        // overlapping chirp
      }
    }
    this.birdBusy = t0 + n * 0.11 + 0.1;
  }

  set(amb: Ambience, tunnel: boolean, at?: number) {
    for (const [id, level] of this.levels) level.gain.rampTo(amb[id] * BED_GAIN[id], 0.4, at);
    this.birdLevel = amb.birds;
    this.clapLevel.gain.rampTo(amb.crowd, 0.3, at);
    this.chantLevel.gain.rampTo(amb.crowd > 0.5 ? (amb.crowd - 0.5) * 2 : 0, 0.5, at);
    this.filter.frequency.rampTo(tunnel ? 900 : 20000, 0.4, at);
  }

  setChannels(levels: Record<AmbienceChannel, number>) {
    for (const [id, g] of Object.entries(this.channels) as [AmbienceChannel, Tone.Gain][]) g.gain.rampTo(levels[id], 0.2);
  }

  /** A cheer: the crowd swells for `hold` s then settles. */
  cheer(level: number, hold: number) {
    const t = Tone.now();
    const g = this.roar.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(level * 0.55, t + 0.35);
    g.linearRampToValueAtTime(level * 0.4, t + 0.35 + hold);
    g.linearRampToValueAtTime(0, t + hold + 3);
  }

  /** Crowd claps on a beat: a few hands, slightly ragged. */
  clapAt(time: number) {
    for (let i = 0; i < 5; i += 1) {
      try {
        this.claps.triggerAttackRelease(0.04, time + i * 0.008 + Math.random() * 0.004, 0.4 + Math.random() * 0.6);
      } catch {
        // overlapping
      }
    }
  }

  dispose() {
    clearInterval(this.timer);
    this.nodes.forEach((n) => n.dispose());
    this.filter.dispose();
    this.out.dispose();
  }
}
