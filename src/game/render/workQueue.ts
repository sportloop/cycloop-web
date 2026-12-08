import type * as THREE from "three";

/**
 * Deferred, time-sliced scene work (streaming): building far road tiles,
 * mainland kits, anything that would otherwise stall a frame or the load.
 *
 * Jobs run most-urgent-first (`priority()`, an effective distance in m —
 * usually `queue.focus.boxCost(...)`, which ranks by arrival along the local
 * rider's route as well as camera distance; re-evaluated every frame,
 * `Infinity` = not wanted yet) within a per-frame budget the renderer sets:
 * generous while the scene warms up, tight while riding. A job's `run()`
 * returns `true` while it has more slices to do; long jobs should check
 * `queue.timeLeft()` and yield (return true) when it runs out.
 *
 * Systems reach the queue through the scene (`workQueueOf(scene)`), so any
 * module can stream its own content (e.g. vegetation pop-in policy) and share
 * one frame budget with the rest of the world.
 */

export type WorkJob = {
  id: string;
  /** Lower runs first (effective distance, m). `Infinity`: skip for now. */
  priority: () => number;
  /** Do one slice; return true if the job wants to run again. */
  run: () => boolean | void;
};

export type WorkQueueStats = {
  queued: number;
  ran: number;
  ms: number;
  lastMs: number;
  budgetMs: number;
  /** Longest single slices seen (ms), by job id prefix — dev stats. */
  slowest: Record<string, number>;
  /** Longest whole frame of queue work (ms). */
  worstMs: number;
};

/**
 * Where streaming should look: the camera plus the local rider's road ahead.
 * `boxCost` is an effective distance (m): the camera's own surroundings
 * (within `NEAR`) by plain distance; further out, things along the route
 * ahead by how far the rider has to ride to reach them (+ their offset from
 * the road), and everything else by camera distance × `OFF_ROUTE` — so a
 * castle 1.5 km up the road outranks a field 900 m behind. The renderer
 * refreshes it every frame (U-turns / route switches re-rank at once).
 */
export class StreamFocus {
  readonly cam = { x: 0, y: 0, z: 0 };
  /** Lookahead samples along the route: x, z, metres ahead. */
  private ahead = new Float64Array(0);
  private count = 0;
  /** Rider speed (m/s) and the lookahead window it gave (m). */
  speed = 0;
  window = 0;
  /** Off-route radial distances count this much more (beyond `NEAR`). */
  static OFF_ROUTE = 1.8;
  static NEAR = 260;

  setCamera(x: number, y: number, z: number) {
    this.cam.x = x;
    this.cam.y = y;
    this.cam.z = z;
  }

  /** Route samples ahead of the rider: [x, z, s] triples (s = metres along from the rider). */
  setAhead(samples: ArrayLike<number>, count: number, speed: number, window: number) {
    if (this.ahead.length < count * 3) this.ahead = new Float64Array(count * 3 + 30);
    for (let i = 0; i < count * 3; i += 1) this.ahead[i] = samples[i];
    this.count = count;
    this.speed = speed;
    this.window = window;
  }

  /** Effective distance (m) to an axis-aligned XZ box. */
  boxCost(minX: number, minZ: number, maxX: number, maxZ: number) {
    const c = this.cam;
    const dc = Math.hypot(Math.max(minX - c.x, 0, c.x - maxX), Math.max(minZ - c.z, 0, c.z - maxZ));
    let best = dc <= StreamFocus.NEAR ? dc : StreamFocus.NEAR + (dc - StreamFocus.NEAR) * StreamFocus.OFF_ROUTE;
    const a = this.ahead;
    for (let i = 0; i < this.count; i += 1) {
      const s = a[i * 3 + 2];
      if (s >= best) break;
      const x = a[i * 3];
      const z = a[i * 3 + 1];
      const d = Math.hypot(Math.max(minX - x, 0, x - maxX), Math.max(minZ - z, 0, z - maxZ));
      const v = s + d;
      if (v < best) best = v;
    }
    return best;
  }

  /** Effective distance (m) given a distance function (long, thin things: rivers, railways). */
  costBy(dist: (x: number, z: number) => number) {
    const c = this.cam;
    const dc = dist(c.x, c.z);
    let best = dc <= StreamFocus.NEAR ? dc : StreamFocus.NEAR + (dc - StreamFocus.NEAR) * StreamFocus.OFF_ROUTE;
    const a = this.ahead;
    for (let i = 0; i < this.count; i += 2) {
      const s = a[i * 3 + 2];
      if (s >= best) break;
      const v = s + dist(a[i * 3], a[i * 3 + 1]);
      if (v < best) best = v;
    }
    return best;
  }

  /** Effective distance (m) to a disc. */
  pointCost(x: number, z: number, r = 0) {
    return Math.max(0, this.boxCost(x - r, z - r, x + r, z + r));
  }
}

export class WorkQueue {
  private jobs = new Map<string, WorkJob>();
  /** Per-frame budget (ms); the renderer adapts it. */
  budgetMs = 4;
  /** Route-aware ranking for streamed content (see `StreamFocus`). */
  readonly focus = new StreamFocus();
  private deadline = Infinity;
  readonly stats: WorkQueueStats = { queued: 0, ran: 0, ms: 0, lastMs: 0, budgetMs: 4, slowest: {}, worstMs: 0 };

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

  /** Milliseconds left in this frame's budget (inside `run`; Infinity outside). */
  timeLeft() {
    return this.deadline === Infinity ? Infinity : this.deadline - performance.now();
  }

  /** Run due jobs most-urgent-first until the budget is spent (always at least one slice if any is due). */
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
    this.deadline = t0 + budgetMs;
    for (const [, job] of order) {
      if (performance.now() - t0 > budgetMs && this.stats.lastMs > 0) break;
      let again = false;
      const ts = performance.now();
      try {
        again = !!job.run();
      } catch (err) {
        console.error(`work job ${job.id} failed`, err);
      }
      const dt = performance.now() - ts;
      const key = job.id.split(":")[0];
      if (dt > (this.stats.slowest[key] ?? 0)) this.stats.slowest[key] = Math.round(dt * 10) / 10;
      if (!again) this.jobs.delete(job.id);
      this.stats.ran += 1;
      this.stats.lastMs = performance.now() - t0 || 1e-3;
    }
    this.deadline = Infinity;
    this.stats.ms += this.stats.lastMs;
    if (this.stats.lastMs > this.stats.worstMs) this.stats.worstMs = this.stats.lastMs;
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

/** Scene userData key: upload an object's geometry to the GPU within a per-frame byte budget. */
const UPLOAD = "uploadGeometry";
export type GeometryUploader = (object: THREE.Object3D) => Promise<void>;

export function installUploader(scene: THREE.Scene, upload: GeometryUploader) {
  scene.userData[UPLOAD] = upload;
}

/**
 * Upload `object`'s (currently visible-by-default) meshes' buffers to the GPU
 * a few per frame, before it's shown, so revealing a big kit doesn't stall a
 * frame on megabytes of vertex data. Resolves once done (immediately if the
 * renderer didn't install an uploader).
 */
export function uploadGeometry(scene: THREE.Scene, object: THREE.Object3D): Promise<void> {
  const up = scene.userData[UPLOAD] as GeometryUploader | undefined;
  return up ? up(object) : Promise.resolve();
}

/** Warm shaders, then pre-upload geometry: resolve when `object` can be shown without a hitch. */
export function prepareForDisplay(scene: THREE.Scene, object: THREE.Object3D): Promise<void> {
  return warmShaders(scene, object).then(() => uploadGeometry(scene, object));
}
