/**
 * The Ashcrown road chain as one sampled centreline (all sections joined, in
 * chain order: V → climb → summit → back road → Wf → link), with the part
 * each sample belongs to. Built from the road graph by the kit factory.
 */

export type AshPath = {
  xs: Float32Array;
  ys: Float32Array;
  zs: Float32Array;
  txs: Float32Array;
  tzs: Float32Array;
  /** 0 climb, 1 back road, 2 link (world/roads/ashcrownPlan.ts PART). */
  part: Uint8Array;
  /** Paved half width per sample. */
  half: Float32Array;
  count: number;
  step: number;
  length: number;
  /** Chain distance of the climb's KOM line, the summit joint (the plateau's end) and Wf. */
  komS: number;
  summitS: number;
  wfS: number;
};

export type AshSample = { x: number; y: number; z: number; tx: number; tz: number; part: number; half: number };

export function sampleAsh(p: AshPath, s: number, out: AshSample = { x: 0, y: 0, z: 0, tx: 1, tz: 0, part: 0, half: 4 }): AshSample {
  const f = Math.max(0, Math.min(p.count - 1, s / p.step));
  const i = Math.min(p.count - 2, Math.floor(f));
  const t = f - i;
  out.x = p.xs[i] + (p.xs[i + 1] - p.xs[i]) * t;
  out.y = p.ys[i] + (p.ys[i + 1] - p.ys[i]) * t;
  out.z = p.zs[i] + (p.zs[i + 1] - p.zs[i]) * t;
  let tx = p.txs[i] + (p.txs[i + 1] - p.txs[i]) * t;
  let tz = p.tzs[i] + (p.tzs[i + 1] - p.tzs[i]) * t;
  const l = Math.hypot(tx, tz) || 1;
  tx /= l;
  tz /= l;
  out.tx = tx;
  out.tz = tz;
  out.part = p.part[t < 0.5 ? i : i + 1];
  out.half = p.half[t < 0.5 ? i : i + 1];
  return out;
}

/** Nearest sample index to (x, z) within [i0, i1). */
export function nearestAsh(p: AshPath, x: number, z: number, i0 = 0, i1 = p.count) {
  let best = Infinity;
  let bi = i0;
  for (let i = i0; i < i1; i += 1) {
    const d = (p.xs[i] - x) ** 2 + (p.zs[i] - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return { i: bi, s: bi * p.step, d: Math.sqrt(best) };
}

export type AshHairpin = {
  /** Number as signed for riders climbing (counts down to the summit). */
  n: number;
  part: number;
  cx: number;
  cz: number;
  r: number;
  /** Chain distance of the apex and the arc's half length. */
  s: number;
  halfArc: number;
  y: number;
};

export type AshKm = {
  /** Chain distance of the board. */
  s: number;
  /** Direction riders climb past it along the chain (+1 climb from V, −1 back road from Wf). */
  dir: 1 | -1;
  kmToGo: number;
  y: number;
  /** Average grade of the next kilometre (in the climbing direction). */
  grade: number;
  title: string;
};
