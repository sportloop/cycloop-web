import * as THREE from "three";
import { riverAt } from "../world/mainland";
import { REGIONS, inBounds, regionAt } from "../world/regions";
import type { KitLamp } from "./mainland/castle";
import type { KitBuild, SiteContext } from "./mainland/types";
import { kitLamps, mainlandKitFactories, mainlandRouteFurniture, type MainlandKitFactory } from "./mainlandKits";
import { applyNightLight } from "./night/lightField";
import type { SystemFactory, WorldSystem } from "./systems";
import { warmShaders, workQueueOf } from "./workQueue";

/**
 * Mainland scenery host: builds feature-kit content (render/mainland/**,
 * placed by `mainlandKits.ts` from world/mainlandSites.ts) lazily — only once
 * the camera comes within `ATTACH_RANGE` of the mainland, and each kit only
 * when the camera nears its site — and ticks it every frame. Kits get a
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
  let seed = 1;
  const ctx = (): SiteContext => ({ heightAt: world.heightAt, seed: 9000 + seed++ });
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

  const system: WorldSystem & { attachKit(id: string, kit: KitBuild, f?: MainlandKitFactory): void; builds: Entry[] } = {
    name: "mainland-scene",
    object: group,
    builds,
    attachKit(id, kit, f = { id, build: () => kit }) {
      prepare(kit);
      const replaced = (f.hides ?? []).map((name) => scene.getObjectByName(name)).filter((o): o is THREE.Object3D => !!o);
      builds.push({ id, kit, f, replaced });
      group.add(kit.object);
      // Compile its shaders in the background; it shows once they're ready.
      warming.add(kit);
      kit.object.visible = false;
      warmShaders(scene, kit.object).then(() => warming.delete(kit));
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
        pending = mainlandKitFactories(world);
        setRoute(frame.focus?.state.routeId ?? routeId);
        // Each kit is a job in the renderer's work queue: built nearest-first
        // (one per frame at most) once the camera is within its draw distance + PREBUILD.
        for (const f of pending) {
          const due = () => {
            if (camOnIsland && !f.onIsland) return Infinity;
            const d = distTo(f, cam);
            return sited(f) && d > (f.view ?? 2000) + PREBUILD ? Infinity : d;
          };
          const build = () => {
            pending?.splice(pending.indexOf(f), 1);
            try {
              system.attachKit(f.id, f.build(ctx()), f);
            } catch (err) {
              console.error(`mainland kit ${f.id} failed`, err);
            }
          };
          if (queue) queue.add({ id: `mainland-kit:${f.id}`, priority: due, run: build });
        }
      } else setRoute(frame.focus?.state.routeId);
      if (!queue && pending.length) {
        // No work queue (dev pages): one kit per frame, the nearest one that's due.
        let best = -1;
        let bestD = Infinity;
        for (let i = 0; i < pending.length; i += 1) {
          const f = pending[i];
          if (onIsland && !f.onIsland) continue;
          const d = distTo(f, p);
          if (sited(f) && d > (f.view ?? 2000) + PREBUILD) continue;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
        if (best >= 0) {
          const next = pending[best];
          pending.splice(best, 1);
          try {
            system.attachKit(next.id, next.build(ctx()), next);
          } catch (err) {
            console.error(`mainland kit ${next.id} failed`, err);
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
