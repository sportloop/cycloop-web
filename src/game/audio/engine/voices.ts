import * as Tone from "tone";
import type { PadType } from "../score/arrangements";
import type { VoiceType } from "../score/hooks";
import { sampleSet, type InstrumentId } from "../samples";

/**
 * Instruments: a recorded sampler when one is listed in samples.ts and has
 * loaded, otherwise a synth fallback with the same role and level. Every
 * voice exposes `play` and an output gain; callers never see which one sounds.
 */

/** Anything Tone can trigger (mono and poly synths, samplers, plucks). Method syntax keeps it bivariant. */
interface Triggerable {
  volume: Tone.Param<"decibels">;
  triggerAttackRelease(note: Tone.Unit.Frequency | Tone.Unit.Frequency[], duration: Tone.Unit.Time, time?: Tone.Unit.Time, velocity?: number): unknown;
  dispose(): unknown;
}

export class Voice {
  readonly out = new Tone.Gain(1);
  private sampler: Tone.Sampler | null = null;
  private samplerReady = false;
  private extras: Tone.ToneAudioNode[] = [];

  constructor(
    readonly type: string,
    private synth: Triggerable & Tone.ToneAudioNode,
    chain: Tone.ToneAudioNode[],
    /** Mono synths take one note at a time. */
    private mono: boolean,
    sampleId?: InstrumentId
  ) {
    synth.chain(...chain, this.out);
    this.extras = chain;
    const set = sampleId ? sampleSet(sampleId) : null;
    if (set) {
      // Samples are peak-normalised (−1 dBFS), like a full-scale oscillator: the synth's level carries over.
      this.sampler = new Tone.Sampler({
        urls: set.urls,
        release: set.release,
        volume: synth.volume.value,
        onload: () => {
          this.samplerReady = true;
        },
      }).connect(this.out);
    }
  }

  /** Frequencies in Hz. Overlapping triggers on a mono voice are dropped, not thrown. */
  play(freqs: number | number[], duration: number, time: number, velocity = 0.8) {
    try {
      if (this.sampler && this.samplerReady) this.sampler.triggerAttackRelease(freqs, duration, time, velocity);
      else this.synth.triggerAttackRelease(this.mono && Array.isArray(freqs) ? freqs[0] : freqs, duration, time, velocity);
    } catch {
      // A mono voice asked to start twice at the same instant: skip.
    }
  }

  dispose(after = 4) {
    // Let tails ring out before freeing the nodes.
    setTimeout(() => {
      this.synth.dispose();
      this.sampler?.dispose();
      this.extras.forEach((n) => n.dispose());
      this.out.dispose();
    }, after * 1000);
  }
}

const vol = <T extends { volume: Tone.Param<"decibels"> }>(node: T, db: number) => {
  node.volume.value = db;
  return node;
};

/** Melody voices (lead, harmony, counter-melody, low line). `trim` in dB. */
export function makeVoice(type: VoiceType, trim = 0): Voice {
  switch (type) {
    case "synth":
      return new Voice(type, vol(new Tone.MonoSynth({ oscillator: { type: "square" }, envelope: { attack: 0.005, decay: 0.25, sustain: 0.5, release: 0.25 }, filter: { Q: 1 }, filterEnvelope: { attack: 0.005, decay: 0.25, sustain: 0.35, release: 0.3, baseFrequency: 500, octaves: 3 } }), -14 + trim), [], true, type);
    case "saw":
      return new Voice(type, vol(new Tone.MonoSynth({ oscillator: { type: "fatsawtooth", count: 3, spread: 25 }, envelope: { attack: 0.01, decay: 0.3, sustain: 0.7, release: 0.4 }, filterEnvelope: { attack: 0.01, decay: 0.4, sustain: 0.5, release: 0.4, baseFrequency: 900, octaves: 2.5 } }), -18 + trim), [], true, type);
    case "brass":
      return new Voice(type, vol(new Tone.MonoSynth({ oscillator: { type: "sawtooth" }, envelope: { attack: 0.04, decay: 0.2, sustain: 0.8, release: 0.3 }, filter: { Q: 1.5 }, filterEnvelope: { attack: 0.06, decay: 0.3, sustain: 0.6, release: 0.3, baseFrequency: 300, octaves: 3.2 } }), -13 + trim), [], true, type);
    case "rhodes":
      return new Voice(type, vol(new Tone.FMSynth({ harmonicity: 3, modulationIndex: 1.8, oscillator: { type: "sine" }, modulation: { type: "sine" }, envelope: { attack: 0.003, decay: 1.4, sustain: 0.15, release: 1 }, modulationEnvelope: { attack: 0.003, decay: 0.5, sustain: 0, release: 0.5 } }), -5 + trim), [], true, type);
    case "pluck":
      return new Voice(type, vol(new Tone.PluckSynth({ attackNoise: 1.2, dampening: 3800, resonance: 0.9 }), 0 + trim), [], true, type);
    case "harp":
      return new Voice(type, vol(new Tone.PluckSynth({ attackNoise: 0.4, dampening: 6000, resonance: 0.97 }), -2 + trim), [], true, type);
    case "flute":
      return new Voice(type, vol(new Tone.Synth({ oscillator: { type: "triangle" }, envelope: { attack: 0.07, decay: 0.1, sustain: 0.85, release: 0.35 } }), -8 + trim), [new Tone.Vibrato(5.2, 0.1)], true, type);
    case "whistle":
      return new Voice(type, vol(new Tone.Synth({ oscillator: { type: "sine" }, envelope: { attack: 0.03, decay: 0.05, sustain: 0.9, release: 0.15 }, portamento: 0.03 }), -11 + trim), [new Tone.Vibrato(6, 0.08)], true, type);
    case "steelpan":
      return new Voice(type, vol(new Tone.FMSynth({ harmonicity: 2, modulationIndex: 2.5, envelope: { attack: 0.002, decay: 0.9, sustain: 0, release: 0.6 }, modulationEnvelope: { attack: 0.002, decay: 0.25, sustain: 0, release: 0.2 } }), -5 + trim), [], true, type);
    case "bell":
    default:
      return new Voice(type, vol(new Tone.FMSynth({ harmonicity: 3.5, modulationIndex: 5, envelope: { attack: 0.002, decay: 1.6, sustain: 0, release: 1.2 }, modulationEnvelope: { attack: 0.002, decay: 0.6, sustain: 0, release: 0.5 } }), -11 + trim), [], true, "bell");
  }
}

/** Chord pads (polyphonic). */
export function makePad(type: PadType): Voice {
  const id: InstrumentId = `pad-${type}`;
  let synth: Tone.PolySynth;
  const chain: Tone.ToneAudioNode[] = [];
  switch (type) {
    case "synthwave":
      synth = vol(new Tone.PolySynth(Tone.Synth, { oscillator: { type: "fatsawtooth", count: 3, spread: 30 }, envelope: { attack: 0.2, decay: 0.3, sustain: 0.8, release: 1.2 } }), -24);
      chain.push(new Tone.Filter(1400, "lowpass"));
      break;
    case "glass":
      synth = vol(new Tone.PolySynth(Tone.FMSynth, { harmonicity: 3, modulationIndex: 1.5, envelope: { attack: 0.8, decay: 0.5, sustain: 0.7, release: 2 } }), -21);
      break;
    case "strings":
      synth = vol(new Tone.PolySynth(Tone.Synth, { oscillator: { type: "fatsawtooth", count: 3, spread: 18 }, envelope: { attack: 0.6, decay: 0.3, sustain: 0.8, release: 1.5 } }), -25);
      chain.push(new Tone.Filter(1800, "lowpass"));
      break;
    case "brass":
      synth = vol(new Tone.PolySynth(Tone.MonoSynth, { oscillator: { type: "sawtooth" }, envelope: { attack: 0.15, decay: 0.3, sustain: 0.8, release: 0.8 }, filterEnvelope: { attack: 0.2, decay: 0.4, sustain: 0.6, release: 0.8, baseFrequency: 250, octaves: 2.5 } }), -22);
      break;
    case "warm":
    default:
      synth = vol(new Tone.PolySynth(Tone.Synth, { oscillator: { type: "fattriangle", count: 3, spread: 20 }, envelope: { attack: 0.4, decay: 0.3, sustain: 0.8, release: 1.2 } }), -19);
      break;
  }
  synth.maxPolyphony = 12;
  return new Voice(type, synth, chain, false, id);
}

/** Polyphonic helpers that don't change with the arrangement. */
export function makeBass(): Voice {
  return new Voice("bass", vol(new Tone.MonoSynth({ oscillator: { type: "sawtooth" }, envelope: { attack: 0.005, decay: 0.2, sustain: 0.6, release: 0.15 }, filter: { Q: 1.5 }, filterEnvelope: { attack: 0.005, decay: 0.18, sustain: 0.3, release: 0.2, baseFrequency: 120, octaves: 2.6 } }), -11), [], true, "bass");
}

export function makeChoir(): Voice {
  return new Voice("choir", vol(new Tone.PolySynth(Tone.Synth, { oscillator: { type: "fatsine", count: 3, spread: 25 }, envelope: { attack: 0.08, decay: 0.2, sustain: 0.8, release: 0.5 } }), -9), [new Tone.Filter({ frequency: 900, type: "bandpass", Q: 0.9 })], false);
}

export function makeArp(): Voice {
  return new Voice("arp", vol(new Tone.Synth({ oscillator: { type: "square" }, envelope: { attack: 0.002, decay: 0.12, sustain: 0, release: 0.05 } }), -24), [], true);
}

export function makeBells(): Voice {
  return new Voice("bells", vol(new Tone.PolySynth(Tone.FMSynth, { harmonicity: 3.5, modulationIndex: 6, envelope: { attack: 0.001, decay: 1.4, sustain: 0, release: 1 }, modulationEnvelope: { attack: 0.001, decay: 0.4, sustain: 0, release: 0.4 } }), -9), [], false, "bell");
}

export function makeBrassSection(): Voice {
  return new Voice("brass-section", vol(new Tone.PolySynth(Tone.MonoSynth, { oscillator: { type: "sawtooth" }, envelope: { attack: 0.03, decay: 0.2, sustain: 0.8, release: 0.6 }, filterEnvelope: { attack: 0.05, decay: 0.3, sustain: 0.7, release: 0.6, baseFrequency: 350, octaves: 3.4 } }), -16), [], false, "brass");
}

export function makeChimes(): Voice {
  return new Voice("chimes", vol(new Tone.PolySynth(Tone.Synth, { oscillator: { type: "triangle" }, envelope: { attack: 0.002, decay: 0.25, sustain: 0, release: 0.2 } }), -10), [], false);
}

/** Drum kit: each piece is mono; one hit per piece per step. */
export class Drums {
  readonly out = new Tone.Gain(0.9);
  private nodes: Tone.ToneAudioNode[] = [];
  readonly kick = this.add(vol(new Tone.MembraneSynth({ pitchDecay: 0.03, octaves: 6, envelope: { attack: 0.001, decay: 0.35, sustain: 0, release: 0.1 } }), -5));
  readonly tom = this.add(vol(new Tone.MembraneSynth({ pitchDecay: 0.05, octaves: 2.5, envelope: { attack: 0.001, decay: 0.6, sustain: 0, release: 0.2 } }), -7));
  readonly snare = this.noise({ type: "white" }, 0.16, 1800, "highpass", -13);
  readonly hat = this.noise({ type: "white" }, 0.035, 8000, "highpass", -20);
  readonly clap = this.noise({ type: "white" }, 0.1, 1400, "bandpass", -9, 1.2);
  readonly shaker = this.noise({ type: "white" }, 0.05, 5000, "highpass", -23);
  readonly brush = this.noise({ type: "pink" }, 0.14, 3500, "bandpass", -15, 0.6);
  readonly crash = this.noise({ type: "white" }, 1.6, 4500, "highpass", -21);

  private add<T extends Tone.ToneAudioNode>(n: T): T {
    n.connect(this.out);
    this.nodes.push(n);
    return n;
  }

  private noise(noise: { type: "white" | "pink" }, decay: number, freq: number, type: BiquadFilterType, db: number, Q = 1) {
    const n = vol(new Tone.NoiseSynth({ noise, envelope: { attack: 0.001, decay, sustain: 0 } }), db);
    const f = new Tone.Filter({ frequency: freq, type, Q });
    n.chain(f, this.out);
    this.nodes.push(n, f);
    return n;
  }

  /** Fire-and-forget hit; a double trigger at one instant is skipped. */
  hit(fn: () => void) {
    try {
      fn();
    } catch {
      // overlapping trigger on a mono piece
    }
  }

  dispose() {
    this.nodes.forEach((n) => n.dispose());
    this.out.dispose();
  }
}
