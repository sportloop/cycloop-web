import { AIR_DENSITY, DEFAULT_CRR } from "./physics";
import { clamp, damp } from "./math";

/**
 * Translates what's happening in the game world into smart-trainer commands.
 *
 *  - "sim":  road gradient → FTMS Indoor Bike Simulation (resistance follows the road)
 *  - "erg":  workout target → FTMS Set Target Power
 *  - "off":  leave the trainer alone (e.g. power meter only)
 *
 * Pure logic, no Bluetooth: the output is a command object for the device
 * layer to write. This keeps rate limiting & mapping unit-testable.
 */

export type TrainerMode = "sim" | "erg" | "off";

export type SimulationCommand = {
  type: "simulation";
  /** Gradient in percent, already scaled by trainer difficulty */
  grade: number;
  /** m/s, + = headwind */
  windSpeed: number;
  crr: number;
  /** Wind resistance coefficient, kg/m (0.5·ρ·CdA) */
  cw: number;
};

export type TargetPowerCommand = { type: "targetPower"; watts: number };

export type TrainerCommand = SimulationCommand | TargetPowerCommand;

export type TrainerSettings = {
  /**
   * Trainer difficulty 0..1 — how much of the real gradient you feel.
   * 0.5 (Zwift's default) means a 10% climb feels like 5%. Speed in the
   * game is never affected — only the resistance in your legs.
   */
  difficulty: number;
  /** Fraction of descent gradient applied (descents feel odd at full) */
  descentScale: number;
  /** Physical limits of most direct-drive trainers */
  minGrade: number;
  maxGrade: number;
};

export const DEFAULT_TRAINER_SETTINGS: TrainerSettings = {
  difficulty: 0.5,
  descentScale: 0.5,
  minGrade: -10,
  maxGrade: 20,
};

export type TrainerFrame = {
  mode: TrainerMode;
  /** Real road gradient (rise/run) under the rider */
  grade: number;
  /** Current draft fraction 0..1 */
  draft: number;
  /** Rider aero (CdA, m²) */
  cda: number;
  /** ERG target, W */
  targetPower: number | null;
  /** Rolling-resistance multiplier of the surface under the wheels (gravel > 1); default 1. */
  rolling?: number;
};

const SIM_MIN_INTERVAL = 1000;
const ERG_MIN_INTERVAL = 500;
const KEEPALIVE = 5000;
const GRADE_EPSILON = 0.1; // percent
const CW_EPSILON = 0.02;

export function mapGrade(roadGrade: number, s: TrainerSettings): number {
  const pct = roadGrade * 100;
  const scaled = pct >= 0 ? pct * s.difficulty : pct * s.difficulty * s.descentScale;
  return clamp(scaled, s.minGrade, s.maxGrade);
}

export class TrainerController {
  settings: TrainerSettings;
  private smoothedGrade = 0;
  private lastSent: TrainerCommand | null = null;
  private lastSentAt = -Infinity;
  private lastMode: TrainerMode | null = null;
  private lastUpdate: number | null = null;

  constructor(settings: Partial<TrainerSettings> = {}) {
    this.settings = { ...DEFAULT_TRAINER_SETTINGS, ...settings };
  }

  /** Grade currently being applied (after difficulty and smoothing). */
  get appliedGrade() {
    return this.smoothedGrade;
  }

  /** Force the next update to send, e.g. after a reconnect or settings change. */
  invalidate() {
    this.lastSent = null;
    this.lastSentAt = -Infinity;
  }

  update(now: number, frame: TrainerFrame): TrainerCommand | null {
    const dt = this.lastUpdate === null ? 0 : (now - this.lastUpdate) / 1000;
    this.lastUpdate = now;

    if (frame.mode !== this.lastMode) {
      this.lastMode = frame.mode;
      this.invalidate();
    }

    if (frame.mode === "off") return null;

    if (frame.mode === "erg") {
      if (frame.targetPower === null) return null;
      const watts = Math.round(frame.targetPower);
      const prev = this.lastSent?.type === "targetPower" ? this.lastSent.watts : null;
      const elapsed = now - this.lastSentAt;
      if (elapsed < ERG_MIN_INTERVAL) return null;
      if (prev !== null && Math.abs(prev - watts) < 1 && elapsed < KEEPALIVE) return null;
      return this.commit(now, { type: "targetPower", watts });
    }

    // Simulation mode: ease the target grade so resistance doesn't jolt.
    const target = mapGrade(frame.grade, this.settings);
    this.smoothedGrade =
      dt === 0 && this.lastSent === null
        ? target
        : this.smoothedGrade + (target - this.smoothedGrade) * damp(1.5, dt);

    const command: SimulationCommand = {
      type: "simulation",
      grade: Math.round(this.smoothedGrade * 100) / 100,
      windSpeed: 0,
      crr: Math.round(DEFAULT_CRR * (frame.rolling ?? 1) * 10000) / 10000,
      cw: Math.round(0.5 * AIR_DENSITY * frame.cda * (1 - frame.draft) * 100) / 100,
    };
    const prev = this.lastSent?.type === "simulation" ? this.lastSent : null;
    const elapsed = now - this.lastSentAt;
    if (elapsed < SIM_MIN_INTERVAL) return null;
    if (
      prev &&
      Math.abs(prev.grade - command.grade) < GRADE_EPSILON &&
      Math.abs(prev.cw - command.cw) < CW_EPSILON &&
      prev.crr === command.crr &&
      elapsed < KEEPALIVE
    ) {
      return null;
    }
    return this.commit(now, command);
  }

  private commit(now: number, command: TrainerCommand) {
    this.lastSent = command;
    this.lastSentAt = now;
    return command;
  }
}
