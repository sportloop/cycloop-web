export const clamp = (v: number, min: number, max: number) =>
  v < min ? min : v > max ? max : v;

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Positive modulo — wraps `v` into [0, m). */
export const wrap = (v: number, m: number) => ((v % m) + m) % m;

/**
 * Signed shortest distance from `a` to `b` on a loop of length `m`.
 * Positive when `b` is ahead of `a`.
 */
export const loopDelta = (a: number, b: number, m: number) => {
  const d = wrap(b - a, m);
  return d > m / 2 ? d - m : d;
};

/** Frame-rate independent exponential smoothing factor. */
export const damp = (lambda: number, dt: number) => 1 - Math.exp(-lambda * dt);

/** Mulberry32 — small, fast, deterministic PRNG. */
export function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
