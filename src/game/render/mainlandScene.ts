import * as THREE from "three";
import { riverAt } from "../world/mainland";
import { REGIONS, inBounds, regionAt } from "../world/regions";
import type { KitLamp } from "./mainland/castle";
import { isSteps, type KitSteps } from "./mainland/steps";
import type { KitBuild, SiteContext } from "./mainland/types";
import { kitLamps, mainlandKitFactories, mainlandRouteFurniture, type MainlandKitFactory } from "./mainlandKits";
import { applyNightLight } from "./night/lightField";
import type { SystemFactory, WorldSystem } from "./systems";
import { TREE_SHAPE } from "./flora";
import { mainlandScatterOf } from "./workers/tasks";
import { roadDistanceOf } from "./roadClearance";
import { prepareForDisplay, workQueueOf } from "./workQueue";

/**
 * Mainland scenery host: builds feature-kit content (render/mainland/**,
 * placed by `mainlandKits.ts` from world/mainlandSites.ts) lazily — only once
 * the camera comes within `ATTACH_RANGE` of the mainland, and each kit only
 * when the rider / camera nears its site — and ticks it every frame.
 *
 * Kits are jobs in the renderer's work queue, ranked by the route-aware
 * stream focus (a kit up the road ahead is built before one off to the
 * side). Sliced kits (generator builds, mainland/steps.ts) run a few ms per
 * frame; plain ones in one go. A built kit stays hidden while its shaders
 * compile in the background and its buffers go up to the GPU within the
 * per-frame upload budget, then appears. Kits get a
 * `SiteContext` (final terrain height + a deterministic seed) and return a
 * `KitBuild` whose `object` is added under this system's group;
 * `update(time, camera)` runs while it is drawn. Kits with a site are hidden
 * beyond their draw distance (most also LOD internally).
 *
 * Kit lamps (town / castle lanterns, stadium floodlights) are published on
 * `scene.userData.kitLamps` for the night light field (night/streetLights.ts).
 */

const ATTACH_RANGE = 2500;
/** Kits with a site are built this much before they come into view (m). */
const PREBUILD = 700;

export type { MainlandKitFactory };

/** Scene userData key: lamps contributed by lazily built kits (+ a version counter). */
export const KIT_LAMPS = "kitLamps";
export type KitLampRegistry = { version: number; lamps: KitLamp[] };

export const createMainlandSystem: SystemFactory = ({ world, scene, routeId }) => {
  const group = new THREE.Group();
  group.name = "mainland-scene";
  const mainland = REGIONS.find((r) => r.id === "mainland")!;
  type Entry = { id: string; kit: KitBuild; f: MainlandKitFactory; replaced: THREE.Object3D[] };
  const builds: Entry[] = [];
  let pending: MainlandKitFactory[] | null = null;
  /** Without a work queue: kits waiting to be built whole. */
  const fallback: { f: MainlandKitFactory; run: () => void }[] = [];
  let seed = 1;
  // Kits stand on the ground as *drawn* (the leaf terrain lattice, as the flora does): the analytic
  // height can be metres off it on steep slopes, which left rocks and trees hanging in the air.
  const ground = mainlandScatterOf(world, TREE_SHAPE).surface;
  const roadDistance = roadDistanceOf(world);
  const ctx = (): SiteContext => ({ heightAt: ground, roadDistance, seed: 9000 + seed++ });
  const registry: KitLampRegistry = { version: 0, lamps: [] };
  scene.userData[KIT_LAMPS] = registry;

  // Race furniture (countdown boards, banners) for the followed rider's route's mainland segments.
  let furnitureRoute: string | null = null;
  let furniture: KitBuild | null = null;
  const setRoute = (id: string | undefined) => {
    if (!id || id === furnitureRoute) return;
    furnitureRoute = id;
    if (furniture) {
      group.remove(furniture.object);
      furniture.dispose();
      furniture = null;
    }
    try {
      furniture = mainlandRouteFurniture(world, id, ctx());
      if (furniture) {
        prepare(furniture);
        group.add(furniture.object);
      }
    } catch (err) {
      console.error(`mainland route furniture ${id} failed`, err);
    }
  };

  /** Distance from the camera to a kit's extent (0 for whole-mainland kits). */
  const distTo = (f: MainlandKitFactory, p: THREE.Vector3) =>
    f.dist ? f.dist(p.x, p.z) : f.at ? Math.max(0, Math.hypot(f.at.x - p.x, f.at.z - p.z) - (f.reach ?? 0)) : 0;
  const sited = (f: MainlandKitFactory) => !!(f.at || f.dist);
  const queue = workQueueOf(scene);
  /** Route-aware effective distance to a kit (camera distance without a queue). */
  const costOf = (f: MainlandKitFactory) => {
    const fo = queue?.focus;
    if (!fo) return distTo(f, cam);
    if (f.dist) return fo.costBy(f.dist);
    if (f.at) return fo.pointCost(f.at.x, f.at.z, f.reach ?? 0);
    return 0;
  };
  /** Slowest kit build slices (ms) — dev stats. */
  const stats = { factoriesMs: 0, slices: 0, worst: {} as Record<string, number>, total: {} as Record<string, number> };
  const cam = new THREE.Vector3(1e9, 0, 1e9);
  let camOnIsland = false;
  /** Kits whose shaders are still compiling (kept hidden until ready). */
  const warming = new Set<KitBuild>();

  const prepare = (kit: KitBuild) => {
    kit.object.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (m && ((m as THREE.MeshToonMaterial).isMeshToonMaterial || m.userData.nightLit)) applyNightLight(m);
      }
    });
    const lamps = kitLamps(kit);
    if (lamps.length) {
      registry.lamps.push(...lamps);
      registry.version += 1;
    }
  };

  const system: WorldSystem & { attachKit(id: string, kit: KitBuild, f?: MainlandKitFactory): void; builds: Entry[]; stats: typeof stats } = {
    name: "mainland-scene",
    object: group,
    builds,
    stats,
    attachKit(id, kit, f = { id, build: () => kit }) {
      prepare(kit);
      const replaced = (f.hides ?? []).map((name) => scene.getObjectByName(name)).filter((o): o is THREE.Object3D => !!o);
      builds.push({ id, kit, f, replaced });
      group.add(kit.object);
      // Compile its shaders in the background and pre-upload its buffers; it shows once both are done.
      warming.add(kit);
      kit.object.visible = false;
      prepareForDisplay(scene, kit.object).then(() => warming.delete(kit));
    },
    update(frame) {
      const p = frame.cameraPosition;
      if (!inBounds(mainland.bounds, p.x, p.z, ATTACH_RANGE)) {
        group.visible = false;
        return;
      }
      group.visible = true;
      // On Cycloop Island itself only the kits that were always there (the
      // river) are built / drawn: the island's frame stays as it was.
      const onIsland = regionAt(p.x, p.z)?.id === "cycloop";
      cam.copy(p);
      camOnIsland = onIsland;
      if (!pending) {
        const t0 = performance.now();
        pending = mainlandKitFactories(world);
        stats.factoriesMs = performance.now() - t0;
        setRoute(frame.focus?.state.routeId ?? routeId);
        // Each kit is a job in the renderer's work queue: most urgent first
        // (route-aware) once the rider / camera is within its draw distance + PREBUILD.
        for (const f of pending) {
          const due = () => {
            if (camOnIsland && !f.onIsland) return Infinity;
            const c = costOf(f);
            return sited(f) && Math.min(c, distTo(f, cam)) > (f.view ?? 2000) + PREBUILD ? Infinity : c;
          };
          let steps: KitSteps<KitBuild> | null = null;
          const fail = (err: unknown) => {
            pending?.splice(pending.indexOf(f), 1);
            console.error(`mainland kit ${f.id} failed`, err);
          };
          const build = () => {
            const t0 = performance.now();
            try {
              if (!steps) {
                const r = f.build(ctx());
                if (!isSteps(r)) {
                  pending?.splice(pending.indexOf(f), 1);
                  system.attachKit(f.id, r, f);
                  return false;
                }
                steps = r;
              }
              // A few ms of the kit per frame (at least one step).
              const until = t0 + Math.max(1, Math.min(3, queue ? queue.timeLeft() : 3));
              for (;;) {
                const r = steps.next();
                if (r.done) {
                  pending?.splice(pending.indexOf(f), 1);
                  system.attachKit(f.id, r.value, f);
                  return false;
                }
                if (performance.now() > until) return true;
              }
            } catch (err) {
              fail(err);
              return false;
            } finally {
              const dt = performance.now() - t0;
              stats.slices += 1;
              stats.worst[f.id] = Math.max(stats.worst[f.id] ?? 0, Math.round(dt * 10) / 10);
              stats.total[f.id] = Math.round((stats.total[f.id] ?? 0) + dt);
            }
          };
          if (queue) queue.add({ id: `mainland-kit:${f.id}`, priority: due, run: build });
          else
            fallback.push({
              f,
              run: () => {
                // No work queue (dev pages): the whole kit at once.
                let r = f.build(ctx());
                if (isSteps(r)) {
                  let n = r.next();
                  while (!n.done) n = r.next();
                  r = n.value;
                }
                system.attachKit(f.id, r, f);
              },
            });
        }
      } else setRoute(frame.focus?.state.routeId);
      if (!queue && fallback.length) {
        // No work queue (dev pages): one kit per frame, the nearest one that's due.
        let best = -1;
        let bestD = Infinity;
        for (let i = 0; i < fallback.length; i += 1) {
          const f = fallback[i].f;
          if (onIsland && !f.onIsland) continue;
          const d = distTo(f, p);
          if (sited(f) && d > (f.view ?? 2000) + PREBUILD) continue;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
        if (best >= 0) {
          const next = fallback[best];
          fallback.splice(best, 1);
          pending.splice(pending.indexOf(next.f), 1);
          try {
            next.run();
          } catch (err) {
            console.error(`mainland kit ${next.f.id} failed`, err);
          }
        }
      }
      for (const b of builds) {
        const on = !warming.has(b.kit) && (!onIsland || !!b.f.onIsland) && (!sited(b.f) || distTo(b.f, p) < (b.f.view ?? 2000));
        b.kit.object.visible = on;
        b.kit.object.matrixWorldAutoUpdate = on;
        for (const o of b.replaced) o.visible = !on;
        if (on) b.kit.update?.(frame.time, p);
      }
      if (furniture) {
        furniture.object.visible = !onIsland;
        if (!onIsland) furniture.update?.(frame.time, p);
      }
    },
    dispose() {
      for (const b of builds) b.kit.dispose();
      furniture?.dispose();
    },
  };
  return system;
};

/** River water level at a world point, or null off the river (for kits / props). */
export function riverLevelAt(x: number, z: number) {
  const r = riverAt(x, z, 60);
  return r && r.d < r.half ? r.water : null;
}
