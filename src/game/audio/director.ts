import type { ArrangementId } from "./score/arrangements";
import { ARRANGEMENTS } from "./score/arrangements";
import { sectionById, SONG, type SectionId } from "./score/hooks";
import type { AudioFrame, MusicCue } from "./types";

/**
 * Turns ride snapshots into musical intent: which arrangement, how much
 * energy, what situation, what tempo, how loud each ambience bed is, and
 * which stingers to fire. Pure and deterministic (time is passed in), so the
 * rules are unit-tested; the Tone.js side (engine/MusicEngine.ts) only plays
 * what this decides, on bar lines.
 */

export type Zone = 1 | 2 | 3 | 4 | 5;
export type Group = "solo" | "small" | "bunch";
export type Situation = "normal" | "breakaway" | "dropped" | "descent" | "tunnel" | "kom" | "sprint";
export type Stinger = "bell" | "kom" | "sprint" | "pb" | "interval-start" | "interval-end";
/** lobby / summary play the theme song start to finish; ride follows the rider. */
export type Playback = "song" | "adaptive";

export type Ambience = { road: number; gravel: number; wind: number; water: number; birds: number; crowd: number };

export type MusicIntent = {
  playback: Playback;
  arrangement: ArrangementId;
  zone: Zone;
  group: Group;
  situation: Situation;
  /** 0..6 — semitones the KOM build has climbed */
  komStep: number;
  altitude: number;
  bpm: number;
  amb: Ambience;
};

export type DirectorSettings = {
  /** Music tempo follows your cadence (else a steady 92 bpm). */
  cadenceTempo: boolean;
};

/** Power / FTP upper bounds of zones 1–4 (zone 5 above). */
export const ZONE_BOUNDS = [0.55, 0.75, 0.9, 1.05] as const;
const ZONE_MARGIN = 0.03;
const ZONE_HOLD = 4;
const POWER_TAU = 10;
/** Spikes count up to this much of FTP: a 3 s jump moves the music a zone, not three. */
const RATIO_CAP = 1.3;
const TEMPO_TAU = 3;
const ARRANGEMENT_HOLD = 6;
const DROPPED_HOLD = 30;
const KOM_ZONE = 1000;
export const STEADY_BPM = 92;
const STINGER_GAP = 4;
const NEW_ROAD_GAP = 45;

const zoneOf = (ratio: number): Zone => (ZONE_BOUNDS.findIndex((b) => ratio < b) + 1 || 5) as Zone;

export const groupOf = (size: number): Group => (size <= 1 ? "solo" : size <= 5 ? "small" : "bunch");

export class MusicDirector {
  private t = -1;
  private effort = 0;
  private zone: Zone = 2;
  private zoneAt = -Infinity;
  private bpm = STEADY_BPM;
  private arrangement: ArrangementId = "base";
  private pending: { id: ArrangementId; since: number } | null = null;
  private descending = false;
  private droppedAt = -Infinity;
  private lastStingerAt = -Infinity;
  private lastNewRoadAt = -Infinity;

  constructor(public settings: DirectorSettings = { cadenceTempo: true }) {}

  /** Lobby / summary: the theme song in its home arrangement, quiet world. */
  idle(): MusicIntent {
    return {
      playback: "song",
      arrangement: "base",
      zone: 3,
      group: "small",
      situation: "normal",
      komStep: 0,
      altitude: 0,
      bpm: STEADY_BPM,
      amb: { road: 0, gravel: 0, wind: 0.15, water: 0.25, birds: 0.35, crowd: 0 },
    };
  }

  /** `t` in seconds (any monotonic clock). */
  update(f: AudioFrame, t: number): MusicIntent {
    // The first frame snaps to where you are; after that everything eases.
    const first = this.t < 0;
    const dt = first ? 0 : Math.min(2, Math.max(0, t - this.t));
    this.t = t;
    const ease = (tau: number) => (first ? 1 : 1 - Math.exp(-dt / tau));

    // Effort: smoothed power / FTP, zones with a margin and a minimum hold so they don't flap.
    const ratio = f.ftp > 0 ? Math.min(RATIO_CAP, f.power3s / f.ftp) : 0;
    this.effort += (ratio - this.effort) * ease(POWER_TAU);
    const target = zoneOf(this.effort);
    if (target !== this.zone && t - this.zoneAt >= ZONE_HOLD) {
      const bound = ZONE_BOUNDS[Math.min(target, this.zone) - 1];
      const clear = target > this.zone ? this.effort >= bound + ZONE_MARGIN : this.effort < bound - ZONE_MARGIN;
      if (clear) {
        this.zone = target;
        this.zoneAt = t;
      }
    }

    // Tempo: cadence (pedalling) or steady. Coasting holds the last tempo.
    if (!this.settings.cadenceTempo) this.bpm = STEADY_BPM;
    else if (f.cadence >= 40) this.bpm += (Math.min(108, Math.max(72, f.cadence)) - this.bpm) * ease(TEMPO_TAU);

    // Arrangement: only after you've been somewhere new for a few seconds (borders, bridges).
    if (f.arrangement === this.arrangement) this.pending = null;
    else if (!this.pending || this.pending.id !== f.arrangement) this.pending = { id: f.arrangement, since: t };
    else if (t - this.pending.since >= ARRANGEMENT_HOLD) {
      this.arrangement = f.arrangement;
      this.pending = null;
    }

    // Descent with hysteresis: in at −4 % and 38 km/h, out at −2 % or 30 km/h.
    if (this.descending) this.descending = f.grade < -2 && f.speed > 30;
    else this.descending = f.grade < -4 && f.speed > 38;

    const group = groupOf(f.groupSize);
    const dropped = t - this.droppedAt < DROPPED_HOLD && group === "solo";
    let situation: Situation = "normal";
    let komStep = 0;
    if (f.inTunnel) situation = "tunnel";
    else if (f.segment?.kind === "climb" && f.segment.remaining <= KOM_ZONE) {
      situation = "kom";
      komStep = Math.max(0, Math.min(6, Math.floor((1 - f.segment.remaining / KOM_ZONE) * 7)));
    } else if (f.segment?.kind === "sprint") situation = "sprint";
    else if (this.descending) situation = "descent";
    else if (f.breakaway) situation = "breakaway";
    else if (dropped) situation = "dropped";

    const arr = ARRANGEMENTS[this.arrangement];
    const speed = Math.max(0, f.speed);
    const gravel = f.surface === 1 || f.surface === 3 || f.surface === 4;
    const road = f.paused ? 0 : Math.min(1, 0.15 + speed / 45);
    let crowd = this.arrangement === "velodrome" ? 0.6 : this.arrangement === "night" ? 0.45 : this.arrangement === "cadence" ? 0.12 : 0;
    if (situation === "kom") crowd = Math.max(crowd, 0.2 + komStep * 0.12);
    if (situation === "sprint") crowd = Math.max(crowd, 0.6);

    return {
      playback: "adaptive",
      arrangement: this.arrangement,
      zone: f.paused ? 1 : this.zone,
      group,
      situation: f.paused ? "normal" : situation,
      komStep,
      altitude: Math.min(1, Math.max(0, f.altitude)),
      bpm: Math.round(this.bpm),
      amb: {
        road: gravel ? road * 0.5 : road,
        gravel: gravel ? road : 0,
        wind: f.paused ? arr.wind * 0.3 : Math.min(1, (arr.wind * 0.5 + speed / 60 + f.altitude * 0.3) * (situation === "descent" ? 1.4 : 1)),
        water: f.water,
        birds: arr.birds * Math.max(0.2, 1 - speed / 80),
        crowd: f.paused ? 0 : Math.min(1, crowd),
      },
    };
  }

  /** A moment happened: returns the stinger to play, if any. Also tracks dropped / regrouped. */
  cue(c: MusicCue, t: number): Stinger | null {
    if (c === "dropped") {
      this.droppedAt = t;
      return null;
    }
    if (c === "regrouped") {
      this.droppedAt = -Infinity;
      return null;
    }
    const stinger: Stinger =
      c === "kom" ? "kom" : c === "sprint" ? "sprint" : c === "pb" || c === "achievement" ? "pb" : c === "interval-up" ? "interval-start" : c === "interval-down" ? "interval-end" : "bell";
    // KOMs always land; everything else keeps a gap so moments don't pile up.
    if (stinger !== "kom" && t - this.lastStingerAt < STINGER_GAP) return null;
    if (c === "new-road") {
      if (t - this.lastNewRoadAt < NEW_ROAD_GAP) return null;
      this.lastNewRoadAt = t;
    }
    this.lastStingerAt = t;
    return stinger;
  }
}

// ---------------------------------------------------------------- sections

/** Linear song: the next section. */
export const nextSongSection = (cur: SectionId): SectionId => SONG[(SONG.findIndex((s) => s.id === cur) + 1) % SONG.length].id;

const FULLER: Partial<Record<SectionId, SectionId>> = { v1: "v2", c1: "c2", b1: "b2", c2: "f" };
const BASE_BY_ZONE: Record<Zone, SectionId> = { 1: "intro", 2: "b1", 3: "v1", 4: "c1", 5: "c2" };

/**
 * Adaptive: effort picks the section at each pass (horizontal resequencing).
 * Staying in a section promotes it to its fuller version (v1→v2, c1→c2→final).
 */
export function nextAdaptiveSection(cur: SectionId, repeats: number, zone: Zone, situation: Situation): SectionId {
  const base = situation === "sprint" ? "f" : situation === "kom" ? "c1" : BASE_BY_ZONE[zone];
  const inPlace = cur === base || FULLER[base] === cur;
  if (!inPlace) return base;
  const fuller = FULLER[cur];
  return repeats >= 1 && fuller && zone >= 3 ? fuller : cur;
}

export { sectionById };
