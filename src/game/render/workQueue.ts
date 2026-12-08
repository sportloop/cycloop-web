import type * as THREE from "three";

/**
 * Deferred, time-sliced scene work (streaming): building far road tiles,
 * mainland kits, anything that would otherwise stall a frame or the load.
 *
 * Jobs run nearest-first (`priority()`, usually the camera distance in m;
 * re-evaluated every frame, `Infinity` = not wanted yet) within a per-frame
 * budget the renderer sets: generous while the scene warms up, tight while
 * riding. A job's `run()` returns `true` while it has more slices to do.
 *
 * Systems reach the queue through the scene (`workQueueOf(scene)`), so any
 * module can stream its own content (e.g. vegetation pop-in policy) and share
 * one frame budget with the rest of the world.
 */

export type WorkJob = {
  id: string;
  /** Lower runs first (camera distance, m). `Infinity`: skip for now. */
  priority: () => number;
  /** Do one slice; return true if the job wants to run again. */
  run: () => boolean | void;
};

export type WorkQueueStats = { queued: number; ran: number; ms: number; lastMs: number; budgetMs: number };

export class WorkQueue {
  private jobs = new Map<string, WorkJob>();
  /** Per-frame budget (ms); the renderer adapts it. */
  budgetMs = 4;
  readonly stats: WorkQueueStats = { queued: 0, ran: 0, ms: 0, lastMs: 0, budgetMs: 4 };

  /** Queue (or replace) a job. */
  add(job: WorkJob) {
    this.jobs.set(job.id, job);
  }

  remove(id: string) {
    this.jobs.delete(id);
  }

  has(id: string) {
    return this.jobs.has(id);
  }

  get size() {
    return this.jobs.size;
  }

  /** Run due jobs nearest-first until the budget is spent (always at least one slice if any is due). */
  run(budgetMs = this.budgetMs) {
    this.stats.budgetMs = budgetMs;
    this.stats.queued = this.jobs.size;
    this.stats.lastMs = 0;
    if (!this.jobs.size) return;
    const t0 = performance.now();
    const order: [number, WorkJob][] = [];
    for (const j of this.jobs.values()) {
      const p = j.priority();
      if (p < Infinity) order.push([p, j]);
    }
    if (!order.length) return;
    order.sort((a, b) => a[0] - b[0]);
    for (const [, job] of order) {
      if (performance.now() - t0 > budgetMs && this.stats.lastMs > 0) break;
      let again = false;
      try {
        again = !!job.run();
      } catch (err) {
        console.error(`work job ${job.id} failed`, err);
      }
      if (!again) this.jobs.delete(job.id);
      this.stats.ran += 1;
      this.stats.lastMs = performance.now() - t0 || 1e-3;
    }
    this.stats.ms += this.stats.lastMs;
    this.stats.queued = this.jobs.size;
  }
}

const KEY = "workQueue";

/** The renderer's shared work queue (published on `scene.userData`). */
export function workQueueOf(scene: THREE.Scene): WorkQueue | null {
  return (scene.userData[KEY] as WorkQueue | undefined) ?? null;
}

export function installWorkQueue(scene: THREE.Scene, queue: WorkQueue) {
  scene.userData[KEY] = queue;
}

/** Scene userData key: compile an object's shaders off the main thread before it is shown. */
const WARM = "warmShaders";
export type ShaderWarmer = (object: THREE.Object3D) => Promise<void>;

export function installShaderWarmer(scene: THREE.Scene, warm: ShaderWarmer) {
  scene.userData[WARM] = warm;
}

/**
 * Compile `object`'s materials in the background (KHR_parallel_shader_compile)
 * and resolve once they're ready to draw, so showing it doesn't stall a frame.
 * Resolves immediately if the renderer didn't install a warmer.
 */
export function warmShaders(scene: THREE.Scene, object: THREE.Object3D): Promise<void> {
  const warm = scene.userData[WARM] as ShaderWarmer | undefined;
  return warm ? warm(object) : Promise.resolve();
}
