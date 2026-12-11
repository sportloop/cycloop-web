import type { StreamTask, StreamResult } from "./tasks";

/**
 * A small pool of module Web Workers (render/workers/stream.worker.ts) that
 * run deterministic, CPU-heavy streaming generation off the main thread:
 * terrain tiles (heights / normals / colours / LOD error / morph targets),
 * mainland tree scatter, the island's terrain at load.
 *
 * Each worker builds its own `getWorld()` (deterministic, so results are
 * bit-identical to the main-thread path in tasks.ts, which is the fallback
 * for SSR / tests / browsers without module workers). Results come back as
 * transferred ArrayBuffers; the main thread only wraps them in
 * BufferGeometry / meshes.
 *
 * Tasks wait on the main thread until a worker is free and are dispatched in
 * priority order *at dispatch time* (`priority()` is re-read, so route
 * lookahead / U-turns re-order what hasn't started yet). Cancelled tasks that
 * haven't started are dropped; started ones finish and are ignored.
 */

type Pending = {
  id: number;
  task: StreamTask;
  priority: () => number;
  resolve: (r: StreamResult) => void;
  reject: (e: unknown) => void;
  cancelled: boolean;
};

export type StreamWorkerStats = {
  workers: number;
  ready: number;
  pending: number;
  inFlight: number;
  done: number;
  failed: number;
  /** Each worker's world build (ms). */
  worldMs: number[];
  /** Worker compute per task kind: [count, total ms, max ms]. */
  tasks: Record<string, [number, number, number]>;
};

export type TaskHandle<T> = { promise: Promise<T>; cancel: () => void };

/** In flight per worker: one running + one queued (hides the message round trip). */
const DEPTH = 2;

export class StreamWorkers {
  private workers: { w: Worker; busy: number; ready: boolean }[] = [];
  private pending: Pending[] = [];
  private inFlight = new Map<number, { p: Pending; worker: number }>();
  private seq = 1;
  private disposed = false;
  readonly stats: StreamWorkerStats = { workers: 0, ready: 0, pending: 0, inFlight: 0, done: 0, failed: 0, worldMs: [], tasks: {} };

  constructor(count: number) {
    for (let i = 0; i < count; i += 1) {
      const w = new Worker(new URL("./stream.worker.ts", import.meta.url), { type: "module", name: `cycloop-stream-${i}` });
      const slot = { w, busy: 0, ready: false };
      w.onmessage = (e: MessageEvent) => this.onMessage(i, e.data);
      w.onerror = (e) => {
        console.error("stream worker error", e.message);
        // A worker that can't start (bundler / CSP): fail its tasks over to the main thread.
        this.failWorker(i);
      };
      this.workers.push(slot);
      // Build the world now, before the first task needs it.
      w.postMessage({ type: "init" });
    }
    this.stats.workers = count;
  }

  /** Queue a task; resolves with its (transferred) result. */
  run<T extends StreamResult>(task: StreamTask, priority: () => number = () => 0): TaskHandle<T> {
    let p!: Pending;
    const promise = new Promise<T>((resolve, reject) => {
      p = { id: this.seq++, task, priority, resolve: resolve as (r: StreamResult) => void, reject, cancelled: false };
    });
    this.pending.push(p);
    this.pump();
    return {
      promise,
      cancel: () => {
        if (p.cancelled) return;
        p.cancelled = true;
        const i = this.pending.indexOf(p);
        if (i >= 0) this.pending.splice(i, 1);
      },
    };
  }

  /** Dispatch the most urgent pending tasks to free workers (call every frame; also runs on each result). */
  pump() {
    if (this.disposed || !this.pending.length) return;
    let free = 0;
    for (const s of this.workers) if (s.busy < DEPTH) free += DEPTH - s.busy;
    if (!free) return;
    // Priorities are re-read now; Infinity = not wanted yet.
    const ranked: [number, Pending][] = [];
    for (const p of this.pending) {
      const pr = p.priority();
      if (pr < Infinity) ranked.push([pr, p]);
    }
    if (!ranked.length) return;
    ranked.sort((a, b) => a[0] - b[0]);
    for (const [, p] of ranked) {
      // Least-loaded worker (ready ones first).
      let best = -1;
      for (let i = 0; i < this.workers.length; i += 1) {
        const s = this.workers[i];
        if (s.busy >= DEPTH) continue;
        if (best < 0 || s.busy < this.workers[best].busy || (s.ready && !this.workers[best].ready && s.busy === this.workers[best].busy)) best = i;
      }
      if (best < 0) break;
      this.pending.splice(this.pending.indexOf(p), 1);
      this.workers[best].busy += 1;
      this.inFlight.set(p.id, { p, worker: best });
      this.workers[best].w.postMessage({ type: "task", id: p.id, task: p.task });
    }
    this.stats.pending = this.pending.length;
    this.stats.inFlight = this.inFlight.size;
  }

  /** Tasks waiting + running. */
  get size() {
    return this.pending.length + this.inFlight.size;
  }

  private onMessage(i: number, msg: { type: string; id?: number; result?: StreamResult; error?: string; worldMs?: number; ms?: number }) {
    const slot = this.workers[i];
    if (msg.type === "ready") {
      slot.ready = true;
      this.stats.ready += 1;
      if (msg.worldMs !== undefined) this.stats.worldMs.push(Math.round(msg.worldMs));
      this.pump();
      return;
    }
    const f = msg.id !== undefined ? this.inFlight.get(msg.id) : undefined;
    if (!f) return;
    this.inFlight.delete(msg.id!);
    slot.busy -= 1;
    if (msg.ms !== undefined) {
      const t = (this.stats.tasks[f.p.task.kind] ??= [0, 0, 0]);
      t[0] += 1;
      t[1] = Math.round(t[1] + msg.ms);
      t[2] = Math.max(t[2], Math.round(msg.ms));
    }
    if (msg.type === "done") {
      this.stats.done += 1;
      if (!f.p.cancelled) f.p.resolve(msg.result!);
    } else {
      this.stats.failed += 1;
      if (!f.p.cancelled) f.p.reject(new Error(msg.error ?? "stream task failed"));
    }
    this.pump();
  }

  private failWorker(i: number) {
    const slot = this.workers[i];
    slot.w.terminate();
    slot.busy = DEPTH; // never picked again
    for (const [id, f] of this.inFlight) {
      if (f.worker !== i) continue;
      this.inFlight.delete(id);
      // Back of the line on the remaining workers (or the main thread if none are left).
      this.pending.push(f.p);
    }
    if (this.workers.every((s) => s.busy >= DEPTH && !s.ready)) {
      this.dead = true;
      const left = this.pending.splice(0);
      for (const p of left) if (!p.cancelled) p.reject(new WorkerUnavailable());
    }
    this.pump();
  }

  /** Every worker failed to start: callers fall back to the main thread. */
  dead = false;

  dispose() {
    this.disposed = true;
    for (const s of this.workers) s.w.terminate();
    this.workers = [];
    for (const p of this.pending) p.cancelled = true;
    this.pending = [];
  }
}

/** Rejection reason when no worker could run a task (callers then run it on the main thread). */
export class WorkerUnavailable extends Error {
  constructor() {
    super("stream workers unavailable");
  }
}

let shared: StreamWorkers | null | undefined;

/** Worker count: leave the main thread + compositor a core, cap at 3. */
function defaultCount() {
  const hc = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  return Math.max(1, Math.min(3, hc - 2));
}

let started = false;

/**
 * Allow the pool to start (the renderer calls this once the first frame is
 * up). Until then `streamWorkers()` is null and everything is generated on
 * the main thread: spinning up workers — each builds its own world, seconds
 * of CPU — while the main thread is loading only competes with it for cores.
 */
export function startStreamWorkers() {
  started = true;
  return streamWorkers();
}

/**
 * The page-wide stream worker pool (once started, see `startStreamWorkers`).
 * Opt-in with `?workers=N` (`?workers=auto`: one per spare core, ≤ 3).
 * Null otherwise, before the start, or where module workers aren't available
 * (SSR, tests): callers then run tasks.ts on the main thread, time-sliced.
 *
 * Off by default: measured (Dec 2026, 3 runs each, first 60 s of a ride on
 * causeway-castle / grand-cycloop / island-loop) the main-thread path had the
 * same time to first frame and worst frame, and about half the >50 ms frames
 * (median 7 / 3 / 6 vs 12 / 7 / 13 with workers) — each worker rebuilding the
 * whole world (0.4–0.7 s, seconds under load) and the result hand-off cost
 * more than the sliced inline generation they replace.
 */
export function streamWorkers(): StreamWorkers | null {
  if (!started) return null;
  if (shared !== undefined) return shared && !shared.dead ? shared : null;
  shared = null;
  if (typeof window === "undefined" || typeof Worker === "undefined") return null;
  try {
    const q = new URLSearchParams(window.location.search);
    const w = q.get("workers");
    if (!w || w === "0") return null;
    const n = w === "auto" ? defaultCount() : Number(w) || defaultCount();
    shared = new StreamWorkers(n);
  } catch (err) {
    console.warn("stream workers unavailable, generating on the main thread", err);
    shared = null;
  }
  return shared;
}
