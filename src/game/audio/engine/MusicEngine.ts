import * as Tone from "tone";
import { nextAdaptiveSection, nextSongSection, type MusicIntent, type Stinger, type Zone } from "../director";
import { ARRANGEMENTS, type ArrangementId, type BassStyle } from "../score/arrangements";
import { HOOKS, melody, sectionById, STEPS, type DrumStyle, type HookId, type Section, type SectionId, type VoiceType } from "../score/hooks";
import { chordIn, hz, thirdBelow } from "../score/theory";
import type { AudioSettings } from "../settings";
import { AmbienceBeds } from "./ambience";
import { Drums, makeArp, makeBass, makeBells, makeBrassSection, makeChimes, makeChoir, makePad, makeVoice, type Voice } from "./voices";

/**
 * Plays the Cycloopia score: a 16th-note sequencer over 4-bar passes. Each
 * pass is one section of the theme song (linear in the lobby, chosen by
 * effort while riding); the arrangement is fixed for a pass, layers and
 * situation are re-read every bar, and stingers wait for the next bar line.
 * Only plays what the director (../director.ts) decided.
 */

export type Volumes = Omit<AudioSettings, "cadenceTempo">;

/** Lead octave shifts for voices that sit high. */
const OCTAVE: Partial<Record<VoiceType, number>> = { whistle: 12, bell: 12 };

type Layers = {
  pad: boolean;
  bell: boolean;
  bass: boolean;
  drums: boolean;
  drumsFull: boolean;
  lead: boolean;
  leadFull: boolean;
  harm: boolean;
  choir: boolean;
  arp: boolean;
  crash: boolean;
  freewheel: boolean;
  heartbeat: boolean;
  roll: boolean;
  double: boolean;
  chant: boolean;
  counter: boolean;
  third: boolean;
};

export class MusicEngine {
  /** Called when a new section starts (dev overlay). */
  onSection: ((section: Section, arrangement: ArrangementId) => void) | null = null;

  private intent: MusicIntent;
  /** Snapshot of the intent at the current bar line. */
  private bar: MusicIntent;
  private arrangement: ArrangementId;
  private section: Section = sectionById("intro");
  private repeats = 0;
  private passes = 0;
  private step = 0;
  private playing = false;
  private repeatId: number | null = null;
  private lastBpm = 0;

  private readonly limiter = new Tone.Limiter(-1).toDestination();
  private readonly musicVol = new Tone.Gain(0.8);
  private readonly reverb = new Tone.Reverb({ decay: 3.8, preDelay: 0.02, wet: 0.22 });
  private readonly delay = new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.45, wet: 0 });
  private readonly filter = new Tone.Filter({ frequency: 18000, type: "lowpass", rolloff: -24 });
  private readonly roarDuck = new Tone.Gain(1);
  private readonly speedDuck = new Tone.Gain(1);
  private readonly musicIn = new Tone.Gain(1);
  private readonly leadBus = new Tone.Gain(1);
  private readonly padBus = new Tone.Gain(1);
  private readonly ambVol = new Tone.Gain(1);

  private lead!: Voice;
  private harm!: Voice;
  private counter!: Voice;
  private third!: Voice;
  private pad!: Voice;
  private readonly bass = makeBass();
  private readonly choir = makeChoir();
  private readonly arp = makeArp();
  private readonly bells = makeBells();
  private readonly brass = makeBrassSection();
  private readonly chimes = makeChimes();
  private readonly drums = new Drums();
  private readonly freewheel: Tone.NoiseSynth;
  private readonly beds = new AmbienceBeds();

  /**
   * Builds the audio graph on `context` (create and resume it inside a user
   * gesture — see audio/unlock.ts). A generous look-ahead rides through the
   * renderer's occasional long frames without audible gaps.
   */
  static create(context: AudioContext, intent: MusicIntent): MusicEngine {
    Tone.setContext(new Tone.Context({ context, latencyHint: "playback", lookAhead: 0.3 }));
    return new MusicEngine(intent);
  }

  private constructor(intent: MusicIntent) {
    this.intent = intent;
    this.bar = intent;
    this.arrangement = intent.arrangement;
    this.musicIn.chain(this.speedDuck, this.roarDuck, this.filter, this.delay, this.reverb, this.musicVol, this.limiter);
    this.leadBus.connect(this.musicIn);
    this.padBus.connect(this.musicIn);
    for (const v of [this.bass, this.choir, this.arp, this.bells, this.brass, this.chimes]) v.out.connect(this.musicIn);
    this.drums.out.connect(this.musicIn);
    this.freewheel = new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.0005, decay: 0.006, sustain: 0 } });
    this.freewheel.volume.value = -14;
    this.freewheel.chain(new Tone.Filter(6000, "highpass"), this.beds.channels.road);
    this.beds.out.chain(this.ambVol, this.limiter);
    this.rebuild(true);
    this.applyMix();
  }

  // ---------------------------------------------------------------- control

  start() {
    if (this.playing) return;
    const transport = Tone.getTransport();
    this.step = 0;
    this.passes = 0;
    this.repeats = 0;
    this.section = sectionById("intro");
    transport.bpm.value = this.tempo();
    this.repeatId = transport.scheduleRepeat((time) => {
      const st = this.step;
      this.step = (this.step + 1) % STEPS;
      this.tick(time, st);
    }, "16n");
    transport.start("+0.05");
    this.playing = true;
  }

  stop() {
    if (!this.playing) return;
    const transport = Tone.getTransport();
    transport.stop();
    if (this.repeatId !== null) transport.clear(this.repeatId);
    this.repeatId = null;
    this.playing = false;
  }

  get isPlaying() {
    return this.playing;
  }

  setIntent(intent: MusicIntent) {
    const songChanged = intent.playback !== this.intent.playback;
    this.intent = intent;
    if (songChanged) {
      // Lobby ↔ ride: start the new form from its top on the next pass.
      this.section = sectionById(intent.playback === "song" ? "outro" : "intro");
      this.repeats = 0;
    }
    this.applyMix();
  }

  setVolumes(v: Volumes) {
    // Master scales both buses ahead of the shared limiter.
    this.musicVol.gain.rampTo(v.music * v.master * 0.9, 0.2);
    this.ambVol.gain.rampTo(v.master, 0.2);
    this.beds.setChannels(v);
  }

  stinger(s: Stinger) {
    const t = this.playing ? Tone.getTransport().nextSubdivision("1m") : Tone.now() + 0.05;
    const tr = this.transpose();
    switch (s) {
      case "bell":
        this.bellSignature(t, tr, 0.6);
        break;
      case "kom": {
        this.bellSignature(t, tr, 0.8);
        const head = melody(this.section.main, "major").filter((n) => n !== null).slice(0, 4);
        const sx = 0.09;
        head.forEach((n, i) => this.brass.play(hz(n!.midi + tr), sx * 0.9, t + 0.7 + i * sx, 0.9));
        const t2 = t + 0.7 + head.length * sx;
        this.brass.play([62, 66, 69, 74].map((m) => hz(m + tr)), 2.4, t2, 1);
        this.bells.play([74, 78, 81, 86].map((m) => hz(m + tr)), 2, t2, 0.6);
        this.drums.hit(() => this.drums.crash.triggerAttackRelease(2, t2, 1));
        this.drums.hit(() => this.drums.kick.triggerAttackRelease("C1", 0.4, t2, 1));
        this.later(t2, () => this.cheer(1, 3));
        break;
      }
      case "sprint": {
        [62, 66, 69, 74, 78, 81].forEach((m, i) => this.chimes.play(hz(m + tr), 0.2, t + i * 0.06, 0.9));
        this.brass.play([62, 66, 69, 74].map((m) => hz(m + tr)), 1.6, t + 0.4, 0.9);
        this.drums.hit(() => this.drums.crash.triggerAttackRelease(1.6, t + 0.4, 0.9));
        this.later(t + 0.4, () => this.cheer(0.8, 2));
        break;
      }
      case "pb": {
        const head = melody(this.section.main, "major").filter((n) => n !== null).slice(0, 5);
        head.forEach((n, i) => this.bells.play(hz(n!.midi + 12 + tr), 0.8, t + i * 0.14, 0.7));
        this.bellSignature(t + head.length * 0.14 + 0.2, tr + 12, 0.5);
        break;
      }
      case "interval-start":
        [62, 66, 69, 74, 78].forEach((m, i) => this.chimes.play(hz(m + tr), 0.2, t + i * 0.07, 0.9));
        this.drums.hit(() => this.drums.crash.triggerAttackRelease(0.6, t + 0.35, 0.5));
        break;
      case "interval-end":
        [81, 78, 76, 74].forEach((m, i) => this.bells.play(hz(m + tr), 1.2, t + i * 0.22, 0.45));
        break;
    }
  }

  dispose() {
    this.stop();
    for (const v of [this.lead, this.harm, this.counter, this.third, this.pad, this.bass, this.choir, this.arp, this.bells, this.brass, this.chimes]) v.dispose(0);
    for (const n of [this.drums, this.beds, this.freewheel, this.limiter, this.musicVol, this.reverb, this.delay, this.filter, this.roarDuck, this.speedDuck, this.musicIn, this.leadBus, this.padBus, this.ambVol]) n.dispose();
  }

  // ---------------------------------------------------------------- derived

  private get arr() {
    return ARRANGEMENTS[this.arrangement];
  }

  private leadType(): VoiceType {
    return this.arr.lead === "hook" ? HOOKS[this.section.main].lead : this.arr.lead;
  }

  private drumStyle(): DrumStyle {
    const d = this.arr.drums === "hook" ? HOOKS[this.section.main].drums : this.arr.drums;
    return this.bar.situation === "sprint" && d === "none" ? "motorik" : d;
  }

  private zone(): Zone {
    return this.bar.playback === "song" ? this.section.energy : this.bar.zone;
  }

  private transpose() {
    const key = this.section.key ?? 0;
    return (this.bar.situation === "sprint" && !key ? 2 : 0) + (this.bar.situation === "kom" ? this.bar.komStep : 0) + key;
  }

  private tempo() {
    return Math.round(this.intent.bpm * (this.intent.situation === "sprint" ? 1.08 : 1));
  }

  private layers(): Layers {
    const z = this.zone();
    const sit = this.bar.situation;
    const sc = this.section;
    const L: Layers = {
      pad: true,
      bell: z <= 2,
      bass: z >= 2,
      drums: z >= 3 && this.drumStyle() !== "none",
      drumsFull: z >= 4,
      lead: z >= 3,
      leadFull: z >= 4,
      harm: z >= 4 && (this.bar.group !== "solo" || z >= 5),
      choir: z >= 4 && this.bar.group === "bunch",
      arp: z >= 5,
      crash: z >= 5,
      freewheel: false,
      heartbeat: false,
      roll: false,
      double: false,
      chant: this.bar.amb.crowd > 0.5,
      counter: !!sc.counter,
      third: !!sc.third,
    };
    if (sc.teaser) Object.assign(L, { lead: true, leadFull: false });
    if (sc.end) Object.assign(L, { lead: true, leadFull: true, drums: false });
    if (this.bar.altitude > 0.6) L.bass = false;
    if (this.bar.altitude > 0.75) L.drums = false;
    switch (sit) {
      case "breakaway":
        Object.assign(L, { lead: true, leadFull: true, harm: false, choir: false, arp: false, bass: false, drums: false, heartbeat: true, crash: false, counter: false, third: false });
        break;
      case "dropped":
        Object.assign(L, { harm: false, choir: false, arp: false, counter: false, third: false });
        break;
      case "descent":
        Object.assign(L, { drums: false, freewheel: true });
        break;
      case "kom":
        L.roll = z >= 3;
        break;
      case "sprint":
        Object.assign(L, { arp: true, drums: true, drumsFull: true, double: true, lead: true, leadFull: true, bass: true });
        break;
      default:
        break;
    }
    return L;
  }

  // ---------------------------------------------------------------- sequencer

  private onPass(time: number) {
    this.passes += 1;
    if (this.passes > 1) {
      const prev = this.section.id;
      const next: SectionId =
        this.bar.playback === "song" ? nextSongSection(prev) : nextAdaptiveSection(prev, this.repeats, this.bar.zone, this.bar.situation);
      this.repeats = next === prev ? this.repeats + 1 : 0;
      this.section = sectionById(next);
    }
    const moved = this.intent.arrangement !== this.arrangement;
    this.arrangement = this.intent.arrangement;
    this.rebuild(false);
    if (moved) this.bellSignature(time + 0.05, 0, 0.45);
    this.applyMix(time);
    this.onSection?.(this.section, this.arrangement);
  }

  /** Swap voices whose type changed (section's home voice, new arrangement). */
  private rebuild(force: boolean) {
    const lt = this.leadType();
    if (force || this.lead.type !== lt) {
      if (!force) {
        this.lead.dispose();
        this.harm.dispose();
      }
      this.lead = makeVoice(lt);
      this.harm = makeVoice(lt, -7);
      this.lead.out.connect(this.leadBus);
      this.harm.out.connect(this.leadBus);
    }
    const ct: VoiceType = lt === "bell" ? "whistle" : "bell";
    if (force || this.counter.type !== ct) {
      if (!force) this.counter.dispose();
      this.counter = makeVoice(ct, -3);
      this.counter.out.connect(this.leadBus);
    }
    const tt: VoiceType = lt === "pluck" ? "harp" : "pluck";
    if (force || this.third.type !== tt) {
      if (!force) this.third.dispose();
      this.third = makeVoice(tt, -4);
      this.third.out.connect(this.leadBus);
    }
    const pt = this.arr.pad;
    if (force || this.pad.type !== pt) {
      if (!force) this.pad.dispose();
      this.pad = makePad(pt);
      this.pad.out.connect(this.padBus);
    }
  }

  private tick(time: number, st: number) {
    const s = st & 15;
    if (s === 0) this.bar = this.intent;
    if (st === 0) this.onPass(time);
    const bar = st >> 4;
    const mode = this.arr.mode;
    const tr = this.transpose();
    const sx = Tone.Time("16n").toSeconds();
    const L = this.layers();
    const sc = this.section;
    const ch = chordIn(HOOKS[sc.main].chords[bar], mode);
    const oct = OCTAVE[this.leadType()] ?? 0;

    if (L.pad && s === 0) this.pad.play(ch.pad.map((m) => hz(m + tr)), sx * 16 * 0.95, time, 0.55);
    if (L.bell && st === 0) this.bellSignature(time, tr, 0.55);
    if (L.bass) this.bassStep(time, s, ch.bass + tr, sx);

    if (L.counter && sc.counter) this.line(sc.counter, st, mode, (m, d) => this.counter.play(hz(m + tr + 12), d, time, 0.55), sx);
    if (L.third && sc.third) this.line(sc.third, st, mode, (m, d) => this.third.play(hz(m + tr - 12), d, time, 0.8), sx);
    if (sc.end && st === 50) this.bellSignature(time, tr, 0.7);

    const m = melody(sc.main, mode)[st];
    if (m) {
      const dur = m.len * sx * 0.92;
      if (L.lead && (L.leadFull || bar === 0)) this.lead.play(hz(m.midi + tr + oct), dur, time, L.leadFull ? 0.85 : 0.6);
      if (L.harm) this.harm.play(hz(thirdBelow(m.midi, mode) + tr + oct), dur, time, 0.6);
      if (L.choir) this.choir.play([hz(m.midi + tr - 12), hz(thirdBelow(m.midi, mode) + tr - 12)], dur, time, 0.5);
      if (L.chant) {
        try {
          this.beds.chant.triggerAttackRelease([hz(m.midi + tr - 12), hz(m.midi + tr - 24)], dur, time, 0.7);
        } catch {
          // overlapping
        }
      }
    }

    if (L.arp) {
      const notes = [...ch.pad, ch.pad[0] + 12];
      this.arp.play(hz(notes[s % 4] + tr + 12), sx * 0.8, time, s % 4 === 0 ? 0.8 : 0.5);
    }
    this.drumStep(time, st, s, bar, L);
    if (L.freewheel) this.drums.hit(() => this.freewheel.triggerAttackRelease(0.004, time, (s % 2 ? 0.2 : 0.35) * (0.8 + Math.random() * 0.4)));
    if (this.bar.amb.crowd > 0.35 && s % 4 === 0) this.beds.clapAt(time);
    if (this.bar.amb.crowd > 0.25 && st === 32 && Math.random() < this.bar.amb.crowd * 0.5) this.later(time, () => this.cheer(0.35 + this.bar.amb.crowd * 0.3, 1 + Math.random()));

    if (s === 0) {
      const b = this.tempo();
      if (b !== this.lastBpm) {
        Tone.getTransport().bpm.rampTo(b, 0.8, time);
        this.lastBpm = b;
      }
    }
  }

  private line(id: HookId, st: number, mode: Parameters<typeof melody>[1], play: (midi: number, dur: number) => void, sx: number) {
    const n = melody(id, mode)[st];
    if (n) play(n.midi, n.len * sx * 0.92);
  }

  private bassStep(time: number, s: number, b: number, sx: number) {
    const style: BassStyle = this.bar.situation === "sprint" ? "pulse" : this.arr.bass;
    let n: number | null = null;
    let d = sx * 1.6;
    let v = 0.8;
    if (style === "pulse" && s % 2 === 0) {
      n = b;
      v = s % 4 === 0 ? 0.9 : 0.6;
    } else if (style === "funk") {
      const pat: Record<number, number> = { 0: 0, 3: 12, 6: 0, 10: 7, 12: 12, 14: 0 };
      if (s in pat) {
        n = b + pat[s];
        d = sx * 0.9;
      }
    } else if (style === "walk") {
      const pat: Record<number, number> = { 0: 0, 4: 7, 8: 12, 12: 7 };
      if (s in pat) {
        n = b + pat[s];
        d = sx * 3.6;
      }
    } else if (style === "long" && s === 0) {
      n = b;
      d = sx * 15;
      v = 0.7;
    }
    if (n !== null) this.bass.play(hz(n), d, time, v);
  }

  private drumStep(time: number, st: number, s: number, bar: number, L: Layers) {
    const h = { kick: 0, snare: 0, hat: 0, clap: 0, shaker: 0, brush: 0, tom: 0, tomNote: "D2" };
    if (L.heartbeat) {
      if (s === 0 || s === 8) h.kick = 0.9;
      if (s === 2 || s === 10) h.kick = 0.45;
    }
    if (L.drums) {
      const full = L.drumsFull;
      switch (this.drumStyle()) {
        case "motorik":
          if (s % 4 === 0) h.kick = 0.9;
          if (full && (s === 4 || s === 12)) h.snare = 0.9;
          if (s % 2 === 0) h.hat = s % 4 === 2 ? 0.7 : 0.4;
          break;
        case "stomp":
          if (s === 0 || s === 8 || (full && s === 10)) h.kick = 1;
          if (full && (s === 4 || s === 12)) h.clap = 1;
          if (!full && s % 4 === 2) h.hat = 0.5;
          break;
        case "funk":
          if ([0, 6, 10].includes(s)) h.kick = 0.9;
          if (full && (s === 4 || s === 12)) h.snare = 0.9;
          if (full && (s === 7 || s === 15)) h.snare = 0.25;
          h.hat = s % 2 ? 0.25 : 0.55;
          break;
        case "synthwave":
          if (s % 4 === 0) h.kick = 0.95;
          if (full && (s === 4 || s === 12)) {
            h.snare = 1;
            h.clap = 0.6;
          }
          if (s % 4 === 2) h.hat = 0.6;
          break;
        case "brush":
          if (full && (s === 4 || s === 12)) h.brush = 0.9;
          else if (s % 2 === 0) h.brush = s % 4 === 0 ? 0.5 : 0.3;
          if (s === 0 || s === 8) h.kick = 0.45;
          break;
        case "frame":
          if ([0, 6, 8, 11].includes(s)) {
            h.tom = s === 0 ? 1 : 0.6;
            h.tomNote = s === 0 || s === 8 ? "D2" : "A2";
          }
          if (full && s % 2 === 0) h.shaker = s % 4 === 2 ? 0.6 : 0.3;
          break;
        case "island":
          if ([0, 6, 12].includes(s)) h.kick = 0.7;
          if (s % 2 === 0) h.shaker = s % 4 === 2 ? 0.7 : 0.35;
          if (full && (s === 4 || s === 12)) h.clap = 0.45;
          break;
        case "none":
          break;
      }
      if (L.double) {
        if (s % 2 === 0) h.kick = Math.max(h.kick, 0.6);
        h.hat = Math.max(h.hat, s % 2 ? 0.35 : 0.6);
      }
    }
    if (L.roll && bar === 3) h.snare = Math.max(h.snare, 0.15 + 0.7 * (s / 15) * (s % 2 || s > 8 ? 1 : 0.6));
    const d = this.drums;
    if (L.crash && st === 0 && L.drums) d.hit(() => d.crash.triggerAttackRelease(1.5, time, 0.7));
    if (h.kick) d.hit(() => d.kick.triggerAttackRelease("C1", 0.3, time, h.kick));
    if (h.tom) d.hit(() => d.tom.triggerAttackRelease(h.tomNote, 0.5, time, h.tom));
    if (h.snare) d.hit(() => d.snare.triggerAttackRelease(0.12, time, h.snare));
    if (h.hat) d.hit(() => d.hat.triggerAttackRelease(0.03, time, h.hat));
    if (h.shaker) d.hit(() => d.shaker.triggerAttackRelease(0.04, time, h.shaker));
    if (h.brush) d.hit(() => d.brush.triggerAttackRelease(0.1, time, h.brush));
    if (h.clap)
      d.hit(() => {
        d.clap.triggerAttackRelease(0.02, time, h.clap);
        d.clap.triggerAttackRelease(0.02, time + 0.011, h.clap * 0.8);
        d.clap.triggerAttackRelease(0.08, time + 0.022, h.clap * 0.9);
      });
  }

  // ---------------------------------------------------------------- mix

  /** The bike-bell signature: F#→D, rung twice. */
  private bellSignature(t: number, tr: number, v: number) {
    for (const [n, dt] of [
      [78, 0],
      [74, 0.11],
      [78, 0.42],
      [74, 0.53],
    ] as const)
      this.bells.play(hz(n + tr), 0.9, t + dt, v);
  }

  /** Crowd roar, and the music ducks under it. */
  private cheer(level: number, hold: number) {
    this.beds.cheer(level, hold);
    const t = Tone.now();
    const g = this.roarDuck.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(1 - 0.45 * level, t + 0.3);
    g.linearRampToValueAtTime(1 - 0.3 * level, t + 0.3 + hold);
    g.linearRampToValueAtTime(1, t + hold + 3);
  }

  /** Run `fn` on the main thread when audio time `t` arrives. */
  private later(t: number, fn: () => void) {
    setTimeout(fn, Math.max(0, (t - Tone.now()) * 1000));
  }

  /** `at`: audio time to ramp from (inside the sequencer callback); default now. */
  private applyMix(at?: number) {
    const i = this.intent;
    const sit = i.situation;
    let cut = 1200 + 17000 * (1 - i.altitude) ** 2;
    if (sit === "dropped") cut = Math.min(cut, 650);
    if (sit === "tunnel") cut = Math.min(cut, 1500);
    this.filter.frequency.rampTo(cut, 0.4, at);
    const arr = ARRANGEMENTS[this.arrangement];
    this.reverb.wet.rampTo(Math.min(0.85, arr.verb + i.altitude * 0.3 + (sit === "descent" ? 0.25 : 0) + (sit === "tunnel" ? 0.25 : 0)), 0.4, at);
    this.delay.wet.rampTo(sit === "tunnel" ? 0.35 : sit === "descent" ? 0.12 : 0, 0.4, at);
    this.padBus.gain.rampTo(sit === "breakaway" ? 0.35 : 1, 0.4, at);
    this.leadBus.gain.rampTo(sit === "dropped" ? 0.6 : 1, 0.4, at);
    // Music sits back as the wind gets loud.
    this.speedDuck.gain.rampTo(1 - 0.35 * i.amb.wind, 0.3, at);
    this.beds.set(i.amb, sit === "tunnel", at);
  }
}
