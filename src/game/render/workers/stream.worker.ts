/// <reference lib="webworker" />
import { getWorld } from "../../world/island";
import { runStreamTask, type StreamTask } from "./tasks";

/**
 * Stream worker (see pool.ts): builds the deterministic world once, then runs
 * generation tasks (tasks.ts) and transfers their buffers back.
 */
declare const self: DedicatedWorkerGlobalScope;

let world: ReturnType<typeof getWorld> | null = null;
const ensureWorld = () => {
  if (!world) {
    const t0 = performance.now();
    world = getWorld();
    self.postMessage({ type: "ready", worldMs: performance.now() - t0 });
  }
  return world;
};

self.onmessage = (e: MessageEvent<{ type: "init" } | { type: "task"; id: number; task: StreamTask }>) => {
  const msg = e.data;
  if (msg.type === "init") {
    ensureWorld();
    return;
  }
  try {
    const w = ensureWorld();
    const t0 = performance.now();
    const { result, transfer } = runStreamTask(w, msg.task);
    self.postMessage({ type: "done", id: msg.id, result, ms: performance.now() - t0 }, transfer);
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, error: err instanceof Error ? `${err.message}\n${err.stack}` : String(err) });
  }
};
