import * as THREE from "three";
import { SEA_LEVEL, WORLD_SEED, WORLD_SIZE, type World } from "../../world/island";
import { createRng } from "../../core/math";
import { createNoise2D } from "../../core/noise";
import { createZones, mainlandZones } from "../../world/mainland";
import { fieldAt, FIELD_LOOKS, mainlandCover, type MainlandCover } from "../../world/mainlandFields";
import { REGIONS, inBounds } from "../../world/regions";
import { isOnTrafficCorridor } from "../../world/traffic";
import type { FrameContext, SystemFactory, WorldSystem } from "../systems";
import { StreamFocus, warmShaders, workQueueOf } from "../workQueue";
import { streamWorkers, WorkerUnavailable, type TaskHandle } from "../workers/pool";
import { SCATTER_CELL, unpackBins, type Bins, type PackedBins } from "../workers/mainlandScatter";
import { mainlandScatterOf } from "../workers/tasks";
import { TREE_SHAPE, floraLevels, levelChunk, levelMesh, updateLods, type LodChunk, type Placement } from "./index";
import { getSpecies, type SpeciesId } from "./species";
import { hardscapeTop, onWalkableRegistered } from "../walkable";

/**
 * Mainland vegetation, streamed: the same species as the island, scattered
 * lazily per 400 m cell from the mainland's zones (the scatter itself —
 * woods, stands, pines, cypress, hedgerows… — lives in
 * workers/mainlandScatter.ts and runs in the stream workers; time-sliced
 * here by rows without them).
 *
 * Continuous LOD — trees exist at every distance, nothing pops next to you:
 * - Every cell within FAR is scattered (most urgent first: the rider's road
 *   ahead, then around the camera). Its trees go into 1,600 m impostor tiles
 *   at once, so the horizon fills in long before you get there.
 * - Cells within NEAR_BUILD (well beyond the mid range) get hi + mid meshes in
 *   small sub-chunks; the shader cross-fades hi ↔ mid ↔ lo per instance
 *   (see `floraLevels`), the CPU only toggles whole sub-chunks.
 * - Only tiny ground cover (grass, flowers, reeds) is spawned around the
 *   camera, in 50 m cells, and it grows out of the ground with distance.
 */

const CELL = SCATTER_CELL;
const TILE = 1600;
const PER_TILE = TILE / CELL;
/** Build hi/mid meshes for cells this close (> the largest mid range + a cell of slack). */
const NEAR_BUILD = 520;
const NEAR_DROP = 760;
const COVER_CELL = 50;
/** Impostor-tile meshes hold at most this many trees (bounded build steps). */
const LO_PIECE = 2500;
/** Ground cover cells within this get built (≥ the largest cover range). */
const COVER_BUILD = 95;
const COVER_DROP = 150;
const FAR = 3200;
const KEEP = 4200;
type Cell = {
  key: string;
  cx: number;
  cz: number;
  trees: Bins | null;
  /** In-progress scatter on the main thread (no workers; time-sliced by rows). */
  work: Generator<void, Bins, void> | null;
  /** Scatter running in a stream worker. */
  task: TaskHandle<PackedBins> | null;
  near: { group: THREE.Group; chunks: LodChunk[] } | null;
};
type CoverCell = { key: string; group: THREE.Group; chunks: LodChunk[] };
type Tile = { key: string; tx: number; tz: number; lo: THREE.Group | null; chunks: LodChunk[]; built: number };

export function createMainlandFlora(world: World) {
  const group = new THREE.Group();
  group.name = "flora-mainland";
  const floraRoot = group;
  const spec = getSpecies;
  // Warm the shared species + their LOD materials now (load time), not mid-ride.
  const warmup = new THREE.Group();
  for (const id of ["broadleaf", "pine", "pineSnow", "cypress", "olive", "birch", "maple", "bush", "rock", "hedge", "grass", "poppy", "daisy", "cornflower", "reeds"] as SpeciesId[]) {
    for (const lv of floraLevels(spec(id))) warmup.add(new THREE.InstancedMesh(lv.geo, lv.material, 1));
  }
  // Mainland + Hollowpine (the streamed, non-Cycloop regions): one bounds over both.
  const streamedLand = REGIONS.filter((r) => r.streamed && r.id !== "cycloop").map((r) => r.bounds);
  const mainland = {
    minX: Math.min(...streamedLand.map((b) => b.minX)),
    maxX: Math.max(...streamedLand.map((b) => b.maxX)),
    minZ: Math.min(...streamedLand.map((b) => b.minZ)),
    maxZ: Math.max(...streamedLand.map((b) => b.maxZ)),
  };
  const cells = new Map<string, Cell>();
  const coverCells = new Map<string, CoverCell>();
  const tiles = new Map<string, Tile>();
  const Z = createZones();
  const cover: MainlandCover = { woods: 0, farm: 0, kind: 0 };
  const flowers = createNoise2D(WORLD_SEED + 32);
  const stats = { cells: 0, trees: 0, ms: 0, worstMs: 0, near: 0, cover: 0, worst: {} as Record<string, number>, rows: 0, rowMs: 0, inWorker: 0 };
  const timed = <T>(k: string, f: () => T): T => {
    const t = performance.now();
    const r = f();
    stats.worst[k] = Math.max(stats.worst[k] ?? 0, performance.now() - t);
    return r;
  };
  const half = WORLD_SIZE / 2;
  // Scatter + the drawn (memoised) terrain lattice it stands trees on.
  const scatter = mainlandScatterOf(world, TREE_SHAPE);
  const surface = scatter.surface;
  /** Route-aware ranking of cells (set by the system from the work queue). */
  let focus: StreamFocus | null = null;

  /** Trees, rocks and bushes keep off every town's paving (render/walkable.ts). Returns whether any went. */
  const offPaving = (bins: Bins, b?: { x0: number; x1: number; z0: number; z1: number }) => {
    let cut = false;
    for (const [id, list] of bins) {
      const keep = list.filter((p) => (b && (p.x < b.x0 || p.x > b.x1 || p.z < b.z0 || p.z > b.z1)) || hardscapeTop(p.x, p.z) === null);
      if (keep.length !== list.length) {
        bins.set(id, keep);
        cut = true;
      }
    }
    return cut;
  };
  // A town registered after its cells were scattered: clear its paving and rebuild those cells.
  const unlisten = onWalkableRegistered((p) => {
    for (const c of [...coverCells.values()]) {
      const [cx, cz] = c.key.split(",").map(Number);
      const x0 = cx * COVER_CELL;
      const z0 = cz * COVER_CELL;
      if (x0 > p.x1 || x0 + COVER_CELL < p.x0 || z0 > p.z1 || z0 + COVER_CELL < p.z0) continue;
      disposeGroup(c.group);
      coverCells.delete(c.key);
      liveDirty = true;
    }
    for (const c of cells.values()) {
      if (!c.trees) continue;
      const x0 = c.cx * CELL;
      const z0 = c.cz * CELL;
      if (x0 > p.x1 || x0 + CELL < p.x0 || z0 > p.z1 || z0 + CELL < p.z0) continue;
      if (!offPaving(c.trees, p)) continue;
      pendingTiles.add(tileOf(Math.floor(c.cx / PER_TILE), Math.floor(c.cz / PER_TILE)));
      if (c.near) {
        disposeGroup(c.near.group);
        c.near = null;
        liveDirty = true;
      }
    }
  });

  const scattered = (cell: Cell, bins: Bins) => {
    offPaving(bins);
    cell.trees = bins;
    cell.work = null;
    cell.task = null;
    stats.cells += 1;
    for (const l of bins.values()) stats.trees += l.length;
    pendingTiles.add(tileOf(Math.floor(cell.cx / PER_TILE), Math.floor(cell.cz / PER_TILE)));
  };

  /** Advance a cell's main-thread scatter by rows until `deadline`. Returns true when done. */
  function scatterStep(cell: Cell, deadline: number) {
    cell.work ??= scatter.cell(cell.cx, cell.cz);
    for (;;) {
      const t = performance.now();
      const r = cell.work.next();
      const dt = performance.now() - t;
      stats.rows += 1;
      stats.rowMs += dt;
      stats.worst.row = Math.max(stats.worst.row ?? 0, dt);
      if (r.done) {
        scattered(cell, r.value);
        return true;
      }
      if (performance.now() > deadline) return false;
    }
  }

  /** Hand a cell's scatter to a stream worker (most urgent first, re-ranked as the rider moves). */
  function requestScatter(cell: Cell) {
    const pool = streamWorkers();
    if (!pool || cell.task || cell.trees) return !!pool;
    const x0 = cell.cx * CELL;
    const z0 = cell.cz * CELL;
    const task = pool.run<PackedBins>({ kind: "flora-cell", cx: cell.cx, cz: cell.cz, shape: TREE_SHAPE }, () =>
      !cells.has(cell.key) ? Infinity : focus ? focus.boxCost(x0, z0, x0 + CELL, z0 + CELL) : distTo(x0, z0, CELL, lastCam.x, lastCam.z)
    );
    cell.task = task;
    task.promise.then(
      (p) => {
        if (!cells.has(cell.key) || cell.trees) return;
        stats.inWorker += 1;
        scattered(cell, unpackBins(p));
      },
      (err) => {
        cell.task = null;
        if (!(err instanceof WorkerUnavailable)) console.error(`flora cell ${cell.key} failed`, err);
      }
    );
    return true;
  }

  /** Ground cover for one 50 m cell around the camera. */
  function buildCover(cx: number, cz: number): CoverCell {
    const bins: Bins = new Map();
    const rng = createRng((cx * 83492791) ^ (cz * 2654435761) ^ 0xc0ffee);
    const add = (id: SpeciesId, x: number, z: number, s: number) => {
      if (hardscapeTop(x, z) !== null) return; // (not through a town's paving)
      const y = surface(x, z) - 0.04 * s;
      let list = bins.get(id);
      if (!list) bins.set(id, (list = []));
      list.push({ x, y, z, s, sy: 0.8 + rng() * 0.45, r: rng() * Math.PI * 2, tint: 0.88 + rng() * 0.24, hue: rng() * 2 - 1, lx: (rng() - 0.5) * 0.2, lz: (rng() - 0.5) * 0.2 });
    };
    const g = 5;
    const x0 = cx * COVER_CELL;
    const z0 = cz * COVER_CELL;
    for (let gz = 0; gz < COVER_CELL; gz += g)
      for (let gx = 0; gx < COVER_CELL; gx += g) {
        const x = x0 + gx + rng() * g;
        const z = z0 + gz + rng() * g;
        const roll = rng();
        const s = 0.8 + rng() * 0.8;
        if (Math.abs(x) < half && Math.abs(z) < half) continue;
        mainlandZones(x, z, Z);
        if (Z.sd < 0 || Z.pad > 0.15 || Z.lava > 0.4) continue;
        const reedy = Z.channel > 0.9 && Z.channel < 1.7;
        if (!reedy && Z.channel < 1.7) continue;
        const h = surface(x, z);
        if (h < SEA_LEVEL + 0.6 || h > 700) continue;
        // Off the paved road *and* its shoulder (corridor test is to the nearest 2 m sample: +1 m slack).
        if (isOnTrafficCorridor(x, z, 3 + 0.5 * s)) continue;
        if (reedy) {
          if (roll < 0.7) add("reeds", x, z, 0.8 + rng() * 0.6);
          continue;
        }
        mainlandCover(x, z, h, 0, Z, cover);
        if (cover.farm > 0.5) {
          const f = fieldAt(x, z, cover.kind);
          if (f.use !== "pasture" && f.edge > FIELD_LOOKS[f.use].headland) continue;
        }
        if (roll < (Z.dune > 0.3 ? 0.75 : 0.5)) add("grass", x, z, s);
        else if (roll < 0.58 && Z.dune < 0.3) {
          const n = flowers(x / 70, z / 70);
          add(n > 0.2 ? "poppy" : n < -0.2 ? "cornflower" : "daisy", x, z, 0.8 + rng() * 0.5);
        }
      }
    const group = new THREE.Group();
    const chunks: LodChunk[] = [];
    for (const [id, list] of bins) {
      const sp = spec(id);
      const lv = floraLevels(sp)[0];
      const mesh = levelMesh(lv, list);
      mesh.visible = false;
      group.add(mesh);
      chunks.push({ minX: x0, maxX: x0 + COVER_CELL, minZ: z0, maxZ: z0 + COVER_CELL, object: mesh, near: lv.near, far: lv.far });
    }
    floraRoot.add(group);
    stats.cover += 1;
    return { key: `${cx},${cz}`, group, chunks };
  }

  /** Hi + mid meshes of a cell, in small sub-chunks (bounds = their instances); a mesh per step. */
  function* nearSteps(cell: Cell): Generator<void, { group: THREE.Group; chunks: LodChunk[] }, void> {
    const g = new THREE.Group();
    const chunks: LodChunk[] = [];
    for (const [id, list] of cell.trees!) {
      const sp = spec(id);
      for (const lv of floraLevels(sp)) {
        if (lv.key === "lo") continue;
        const size = levelChunk(sp, lv);
        const buckets = new Map<string, Placement[]>();
        for (const p of list) {
          const k = `${Math.floor(p.x / size)},${Math.floor(p.z / size)}`;
          const b = buckets.get(k);
          if (b) b.push(p);
          else buckets.set(k, [p]);
        }
        for (const b of buckets.values()) {
          let minX = Infinity;
          let maxX = -Infinity;
          let minZ = Infinity;
          let maxZ = -Infinity;
          for (const p of b) {
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minZ = Math.min(minZ, p.z);
            maxZ = Math.max(maxZ, p.z);
          }
          yield;
          const mesh = levelMesh(lv, b);
          mesh.visible = false;
          g.add(mesh);
          chunks.push({ minX, maxX, minZ, maxZ, object: mesh, near: lv.near, far: lv.far });
        }
      }
    }
    group.add(g);
    stats.near += 1;
    return { group: g, chunks };
  }

  /**
   * Rebuild a 1,600 m impostor tile from its scattered cells, one instanced
   * mesh per step (big species split into spatially coherent pieces of
   * ≤ LO_PIECE trees), swapped in whole at the end.
   */
  function* loSteps(tile: Tile, count: number): Generator<void, void, void> {
    const all = new Map<SpeciesId, Placement[]>();
    for (let j = 0; j < PER_TILE; j += 1)
      for (let i = 0; i < PER_TILE; i += 1) {
        const c = cells.get(`${tile.tx * PER_TILE + i},${tile.tz * PER_TILE + j}`);
        if (!c?.trees) continue;
        for (const [id, list] of c.trees) {
          const a = all.get(id);
          if (a) a.push(...list);
          else all.set(id, [...list]);
        }
      }
    const g = new THREE.Group();
    const chunks: LodChunk[] = [];
    const x0 = tile.tx * TILE;
    const z0 = tile.tz * TILE;
    for (const [id, list] of all) {
      const lv = floraLevels(spec(id)).find((l) => l.key === "lo");
      if (!lv || !list.length) continue;
      // Cells were appended in row order: consecutive runs are compact areas.
      for (let k = 0; k < list.length; k += LO_PIECE) {
        yield;
        const mesh = levelMesh(lv, list.slice(k, k + LO_PIECE));
        mesh.visible = false;
        g.add(mesh);
        chunks.push({ minX: x0, maxX: x0 + TILE, minZ: z0, maxZ: z0 + TILE, object: mesh, near: lv.near, far: Math.min(lv.far, FAR + CELL) });
      }
    }
    if (tiles.get(tile.key) !== tile) {
      for (const m of g.children) (m as THREE.InstancedMesh).dispose();
      return;
    }
    disposeGroup(tile.lo);
    group.add(g);
    tile.lo = g;
    tile.chunks = chunks;
    tile.built = count;
    liveDirty = true;
  }
  let loJob: { tile: Tile; steps: Generator<void, void, void> } | null = null;
  let nearJob: { cell: Cell; steps: Generator<void, { group: THREE.Group; chunks: LodChunk[] }, void> } | null = null;

  const cellOf = (cx: number, cz: number) => {
    const key = `${cx},${cz}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = { key, cx, cz, trees: null, work: null, task: null, near: null }));
    return c;
  };
  const tileOf = (tx: number, tz: number) => {
    const key = `${tx},${tz}`;
    let t = tiles.get(key);
    if (!t) tiles.set(key, (t = { key, tx, tz, lo: null, chunks: [], built: -1 }));
    return t;
  };
  const distTo = (x0: number, z0: number, size: number, x: number, z: number) =>
    Math.hypot(Math.max(x0 - x, 0, x - (x0 + size)), Math.max(z0 - z, 0, z - (z0 + size)));

  function disposeGroup(g: THREE.Group | null) {
    if (!g) return;
    group.remove(g);
    for (const m of g.children) (m as THREE.InstancedMesh).dispose();
  }

  const pendingTiles = new Set<Tile>();
  let last = new THREE.Vector3(1e9, 0, 0);
  const lastCam = new THREE.Vector3(1e9, 0, 0);
  let order: Cell[] = [];
  /** Every live LOD chunk (near sub-chunks, cover, impostor tiles) — visibility toggled each frame. */
  let live: LodChunk[] = [];
  let liveDirty = true;
  const collectLive = () => {
    live = [];
    for (const c of cells.values()) if (c.near) live.push(...c.near.chunks);
    for (const c of coverCells.values()) live.push(...c.chunks);
    for (const t of tiles.values()) live.push(...t.chunks);
    liveDirty = false;
  };

  return {
    group,
    stats,
    warmup,
    /**
     * Per frame: housekeeping, ground cover around the camera (small, must be
     * on time) and chunk visibility. Tree streaming runs from `work` (the
     * shared work queue, or in here when there is none).
     */
    update(cam: THREE.Vector3, budgetMs = 2.5, selfWork = true) {
      if (!inBounds(mainland, cam.x, cam.z, FAR + 400)) {
        group.visible = false;
        return;
      }
      group.visible = true;
      const t0 = performance.now();
      const deadline = t0 + budgetMs;
      const over = () => performance.now() > deadline;
      if (cam.distanceToSquared(last) > 30 * 30) {
        last = cam.clone();
        // Cells within FAR, nearest first; drop what's far behind.
        order = [];
        const r = Math.ceil(FAR / CELL);
        const ccx = Math.floor(cam.x / CELL);
        const ccz = Math.floor(cam.z / CELL);
        for (let j = -r; j <= r; j += 1)
          for (let i = -r; i <= r; i += 1) {
            const cx = ccx + i;
            const cz = ccz + j;
            const x0 = cx * CELL;
            const z0 = cz * CELL;
            if (!inBounds(mainland, x0 + CELL / 2, z0 + CELL / 2, CELL)) continue;
            if (Math.abs(x0 + CELL / 2) < half && Math.abs(z0 + CELL / 2) < half) continue;
            if (distTo(x0, z0, CELL, cam.x, cam.z) > FAR) continue;
            order.push(cellOf(cx, cz));
          }
        order.sort((a, b) => distTo(a.cx * CELL, a.cz * CELL, CELL, cam.x, cam.z) - distTo(b.cx * CELL, b.cz * CELL, CELL, cam.x, cam.z));
        for (const c of cells.values()) {
          const d = distTo(c.cx * CELL, c.cz * CELL, CELL, cam.x, cam.z);
          if (c.near && d > NEAR_DROP) {
            disposeGroup(c.near.group);
            c.near = null;
            liveDirty = true;
          }
          if (d > KEEP) {
            c.trees = null;
            c.task?.cancel();
            cells.delete(c.key);
          }
        }
        for (const c of coverCells.values()) {
          if (distTo(Number(c.key.split(",")[0]) * COVER_CELL, Number(c.key.split(",")[1]) * COVER_CELL, COVER_CELL, cam.x, cam.z) > COVER_DROP) {
            disposeGroup(c.group);
            coverCells.delete(c.key);
            liveDirty = true;
          }
        }
        for (const t of tiles.values()) {
          if (distTo(t.tx * TILE, t.tz * TILE, TILE, cam.x, cam.z) > KEEP) {
            disposeGroup(t.lo);
            tiles.delete(t.key);
            liveDirty = true;
          }
        }
      }

      // 2. Ground cover around the camera (small cells; nearest first, a few per frame at most).
      if (inBounds(mainland, cam.x, cam.z, COVER_BUILD)) {
        const r = Math.ceil(COVER_BUILD / COVER_CELL);
        const ccx = Math.floor(cam.x / COVER_CELL);
        const ccz = Math.floor(cam.z / COVER_CELL);
        const want: [number, number, number][] = [];
        for (let j = -r; j <= r; j += 1)
          for (let i = -r; i <= r; i += 1) {
            const cx = ccx + i;
            const cz = ccz + j;
            if (coverCells.has(`${cx},${cz}`)) continue;
            const d = distTo(cx * COVER_CELL, cz * COVER_CELL, COVER_CELL, cam.x, cam.z);
            if (d < COVER_BUILD) want.push([d, cx, cz]);
          }
        want.sort((a, b) => a[0] - b[0]);
        for (const [d, cx, cz] of want) {
          // Always build what's about to become visible; the rest waits for spare budget.
          if (over() && d > 60) break;
          if (d > 60 && performance.now() > t0 + 1) break;
          coverCells.set(`${cx},${cz}`, timed("cover", () => buildCover(cx, cz)));
          liveDirty = true;
        }
      }
      lastCam.copy(cam);
      if (selfWork) this.work(Math.max(0.5, deadline - performance.now()));
      if (liveDirty) collectLive();
      updateLods(live, cam.x, cam.z);
      const dt = performance.now() - t0;
      stats.ms += dt;
      stats.worstMs = Math.max(stats.worstMs, dt);
    },
    /** Route-aware ranking for the tree streaming (the work queue's focus). */
    setFocus(f: StreamFocus | null) {
      focus = f;
    },
    /** Effective distance (m) to the most urgent main-thread tree work left, Infinity when idle. */
    pending() {
      if (!group.visible) return Infinity;
      const pool = streamWorkers();
      const cost = (c: Cell) => (focus ? focus.boxCost(c.cx * CELL, c.cz * CELL, (c.cx + 1) * CELL, (c.cz + 1) * CELL) : distTo(c.cx * CELL, c.cz * CELL, CELL, lastCam.x, lastCam.z));
      let best = pendingTiles.size || loJob ? FAR : Infinity;
      for (const c of order) {
        const d = distTo(c.cx * CELL, c.cz * CELL, CELL, lastCam.x, lastCam.z);
        // Scatter still to hand out / do here, or near meshes to build.
        if ((!c.trees && (!pool || !c.task)) || (c.trees && !c.near && d < NEAR_BUILD)) best = Math.min(best, cost(c));
      }
      return best;
    },
    /** One bounded slice of tree streaming. Returns true while work remains. */
    work(budgetMs = 2) {
      if (!group.visible) return false;
      const cam = lastCam;
      // Abandon a near build whose cell was dropped / left behind.
      if (nearJob && (cells.get(nearJob.cell.key) !== nearJob.cell || distTo(nearJob.cell.cx * CELL, nearJob.cell.cz * CELL, CELL, cam.x, cam.z) > NEAR_DROP)) {
        nearJob.steps.return(undefined as never);
        nearJob = null;
      }
      const t0 = performance.now();
      const deadline = t0 + budgetMs;
      const over = () => performance.now() > deadline;
      // 1. Trees: scatter (in the workers, or time-sliced here) most urgent first; hi/mid meshes well before they're needed.
      const ranked = focus
        ? order.map((c) => [focus!.boxCost(c.cx * CELL, c.cz * CELL, (c.cx + 1) * CELL, (c.cz + 1) * CELL), c] as const).sort((a, b) => a[0] - b[0]).map((e) => e[1])
        : order;
      let local = false;
      for (const c of ranked) {
        if (!c.trees) {
          if (requestScatter(c)) continue;
          if (local || over()) continue;
          if (!timed("scatter", () => scatterStep(c, deadline))) {
            // One cell in progress at a time on the main thread.
            local = true;
            continue;
          }
        }
        if (c.trees && !c.near && distTo(c.cx * CELL, c.cz * CELL, CELL, cam.x, cam.z) < NEAR_BUILD) {
          if (over()) continue;
          // One cell's near meshes at a time, a mesh per step.
          if (nearJob && nearJob.cell !== c) continue;
          nearJob ??= { cell: c, steps: nearSteps(c) };
          const job = nearJob;
          let r = timed("near", () => job.steps.next());
          while (!r.done && !over()) r = timed("near", () => job.steps.next());
          if (r.done) {
            c.near = r.value;
            nearJob = null;
            liveDirty = true;
          }
        }
      }
      // 3. Rebuild impostor tiles whose cells changed (one at a time, a mesh per step).
      while (!over()) {
        if (!loJob) {
          const t = pendingTiles.values().next().value as Tile | undefined;
          if (!t) break;
          pendingTiles.delete(t);
          let n = 0;
          for (let j = 0; j < PER_TILE; j += 1)
            for (let i = 0; i < PER_TILE; i += 1) if (cells.get(`${t.tx * PER_TILE + i},${t.tz * PER_TILE + j}`)?.trees) n += 1;
          if (n === t.built) continue;
          loJob = { tile: t, steps: loSteps(t, n) };
        }
        const job = loJob;
        if (timed("lo", () => job.steps.next()).done) loJob = null;
      }
      const dt = performance.now() - t0;
      stats.ms += dt;
      stats.worstMs = Math.max(stats.worstMs, dt);
      return this.pending() < Infinity;
    },
    dispose() {
      unlisten();
      for (const c of cells.values()) disposeGroup(c.near?.group ?? null);
      for (const c of coverCells.values()) disposeGroup(c.group);
      for (const t of tiles.values()) disposeGroup(t.lo);
    },
  };
}
/** Flora system for the streamed mainland (see `createMainlandFlora`). */
export const mainlandFloraSystem: SystemFactory = ({ world, scene }) => {
  const flora = createMainlandFlora(world);
  // Compile every flora LOD material up front so streamed meshes never stall on first sight.
  void warmShaders(scene, flora.warmup);
  const job = { id: "flora-mainland-trees", priority: () => flora.pending(), run: () => flora.work(1.5) };
  const system: WorldSystem & { stats: typeof flora.stats } = {
    name: "flora-mainland",
    object: flora.group,
    stats: flora.stats,
    update(ctx: FrameContext) {
      const queue = workQueueOf(scene);
      flora.setFocus(queue?.focus ?? null);
      flora.update(ctx.cameraPosition, 2.5, !queue);
      if (queue && !queue.has(job.id) && flora.pending() < Infinity) queue.add(job);
    },
    dispose: () => flora.dispose(),
  };
  return system;
};
