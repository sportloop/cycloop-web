/**
 * Sliced kit builds. A kit may expose its build as a generator that `yield`s
 * between bounded pieces of work (a house, a merge bucket, a batch of flora
 * keep-outs…); the mainland scene (render/mainlandScene.ts) runs it a few
 * milliseconds per frame through the shared work queue, so even the biggest
 * kits never stall a frame. The plain synchronous builders stay available
 * (dev pages, tests) via `runSteps`.
 */
export type KitSteps<T> = Generator<void, T, void>;

/** Run a sliced build to completion (synchronous). */
export function runSteps<T>(steps: KitSteps<T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** Is this a sliced build (a generator) rather than a finished one? */
export function isSteps<T>(x: T | KitSteps<T>): x is KitSteps<T> {
  return !!x && typeof (x as KitSteps<T>).next === "function" && typeof (x as KitSteps<T>)[Symbol.iterator] === "function";
}

/** Yields from a sliced build once `ms` of work has passed since the last yield. */
export class Pacer {
  private t = performance.now();
  constructor(private ms = 1) {}
  *tick(): KitSteps<void> {
    if (performance.now() - this.t < this.ms) return;
    yield;
    this.t = performance.now();
  }
}
