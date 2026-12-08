/**
 * The steam shuttle's timetable: one top-and-tailed train (a loco at each
 * end) working the single line between its two termini. It waits at the
 * Port Cadence platform, runs west (accelerating, cruising, braking) to the
 * Saltwind halt, waits, and runs back — a pure function of time, so the
 * train, the level crossing's barriers and anything else that cares agree.
 *
 * Distances are rail arc length (m from the Port Cadence buffers); the train
 * is described by its centre `c`.
 */

export type Timetable = {
  /** Line length (m). */
  length: number;
  /** Consist length, buffer to buffer (m). */
  trainLength: number;
  /** Gap kept to the buffer stops at each end (m). */
  stopGap: number;
  /** Cruise speed (m/s) and acceleration / braking (m/s²). */
  speed: number;
  accel: number;
  /** Wait at each terminus (s). */
  dwell: number;
  /** Clock offset (s). */
  offset: number;
  /** Derived: centre range, one-way run time and the full cycle. */
  cMin: number;
  cMax: number;
  run: number;
  period: number;
};

export function makeTimetable(length: number, trainLength: number, opt: Partial<Pick<Timetable, "stopGap" | "speed" | "accel" | "dwell" | "offset">> = {}): Timetable {
  const stopGap = opt.stopGap ?? 10;
  const speed = opt.speed ?? 19;
  const accel = opt.accel ?? 0.32;
  const dwell = opt.dwell ?? 50;
  const cMin = stopGap + trainLength / 2;
  const cMax = length - stopGap - trainLength / 2;
  const D = cMax - cMin;
  // Trapezoidal profile (triangular if the run is too short to reach cruise speed).
  const vTop = Math.min(speed, Math.sqrt(D * accel));
  const run = D / vTop + vTop / accel;
  return { length, trainLength, stopGap, speed: vTop, accel, dwell, offset: opt.offset ?? 0, cMin, cMax, run, period: 2 * (run + dwell) };
}

/** Distance covered `t` s into a run (0..D). */
function runDistance(tt: Timetable, t: number) {
  const D = tt.cMax - tt.cMin;
  const v = tt.speed;
  const ta = v / tt.accel;
  if (t <= 0) return 0;
  if (t >= tt.run) return D;
  if (t < ta) return 0.5 * tt.accel * t * t;
  if (t > tt.run - ta) {
    const r = tt.run - t;
    return D - 0.5 * tt.accel * r * r;
  }
  return 0.5 * v * ta + v * (t - ta);
}

/** Time into a run at which distance `d` is reached. */
function runTimeAt(tt: Timetable, d: number) {
  const D = tt.cMax - tt.cMin;
  const v = tt.speed;
  const ta = v / tt.accel;
  const da = 0.5 * v * ta;
  if (d <= 0) return 0;
  if (d >= D) return tt.run;
  if (d < da) return Math.sqrt((2 * d) / tt.accel);
  if (d > D - da) return tt.run - Math.sqrt((2 * (D - d)) / tt.accel);
  return ta + (d - da) / v;
}

export type TrainState = {
  /** Consist centre (rail arc length). */
  c: number;
  /** Direction of travel (+1 = west, away from Port Cadence; −1 = east). Kept while standing. */
  dir: 1 | -1;
  /** Speed (m/s). */
  v: number;
  /** Standing at a platform. */
  standing: boolean;
};

/** Where the train is at `time`. */
export function trainAt(tt: Timetable, time: number, out: TrainState = { c: 0, dir: 1, v: 0, standing: true }): TrainState {
  const p = (((time + tt.offset) % tt.period) + tt.period) % tt.period;
  const half = tt.run + tt.dwell;
  const west = p < half;
  const t = (west ? p : p - half) - tt.dwell;
  const d = runDistance(tt, t);
  out.dir = west ? 1 : -1;
  out.c = west ? tt.cMin + d : tt.cMax - d;
  out.standing = t <= 0 || t >= tt.run;
  out.v = out.standing ? 0 : (runDistance(tt, t + 0.25) - runDistance(tt, t - 0.25)) * 2;
  return out;
}

/**
 * The next (or current) time the train runs over rail point `s`: seconds
 * since its front reached it (`tau`, negative before) and how long it takes
 * to clear it (`clear`, front → tail).
 */
export function passAt(tt: Timetable, s: number, time: number): { tau: number; clear: number } {
  const L = tt.trainLength;
  const half = tt.run + tt.dwell;
  const T = time + tt.offset;
  const k0 = Math.floor(T / tt.period);
  let best: { tau: number; clear: number } | null = null;
  for (let k = k0 - 1; k <= k0 + 1; k += 1) {
    const base = k * tt.period + tt.dwell;
    // Westbound: front = c + L/2; eastbound: front = c − L/2.
    const passes: [number, number][] = [
      [base + runTimeAt(tt, s - L / 2 - tt.cMin), base + runTimeAt(tt, s + L / 2 - tt.cMin)],
      [base + half + runTimeAt(tt, tt.cMax - s - L / 2), base + half + runTimeAt(tt, tt.cMax - s + L / 2)],
    ];
    for (const [f, b] of passes) {
      if (b + 12 < T) continue;
      if (!best || f - T < -best.tau) best = { tau: T - f, clear: Math.max(0.5, b - f) };
    }
  }
  return best ?? { tau: -1e9, clear: 1 };
}
