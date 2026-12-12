import * as THREE from "three";
import { setOutline } from "../toon";
import { PlaceholderAdProvider } from "./placeholder";
import { AD_FORMATS, type AdFormat, type AdProvider, type AdSlotSpec } from "./types";

/**
 * Advertising surfaces. Every banner / billboard / barrier wrap in the world
 * is an *ad slot* with a stable id and a standard size, so the creative can be
 * swapped at runtime (placeholder art today, a real campaign feed later)
 * without touching world code. Impressions can be measured per slot.
 *
 * World code only calls `createAdSurface(spec)`; it must not draw creatives.
 */
export { AD_FORMATS, type AdCreative, type AdFormat, type AdProvider, type AdSlotSpec } from "./types";

export type AdSurfaceOptions = {
  /**
   * Custom geometry instead of the default plane (e.g. a ribbon wrapped along
   * a run of barriers). UVs in 0..1 show the creative once; set `repeat` when
   * the geometry's U runs 0..n so the creative tiles n times.
   */
  geometry?: THREE.BufferGeometry;
  repeat?: boolean;
  side?: THREE.Side;
};

type Registered = {
  spec: AdSlotSpec;
  material: THREE.MeshBasicMaterial;
  mesh: THREE.Mesh;
  repeat: boolean;
  creativeId: string;
};
const slots = new Map<string, Registered>();
let provider: AdProvider | null = null;

function activeProvider(): AdProvider | null {
  // Placeholder creatives by default (browser only — SSR has no canvas).
  if (!provider && typeof document !== "undefined") provider = new PlaceholderAdProvider();
  return provider;
}

function applyCreative(s: Registered, p: AdProvider) {
  const creative = p.creativeFor(s.spec);
  if (s.repeat) {
    creative.texture.wrapS = THREE.RepeatWrapping;
    creative.texture.needsUpdate = true;
  }
  s.material.map = creative.texture;
  s.material.needsUpdate = true;
  s.creativeId = creative.id;
}

/** Swap the provider (e.g. a real campaign feed) — re-skins all live slots. */
export function setAdProvider(next: AdProvider) {
  provider = next;
  slots.forEach((s) => applyCreative(s, next));
}

export function getAdProvider(): AdProvider | null {
  return activeProvider();
}

function fallbackTexture(spec: AdSlotSpec) {
  const [w, h] = AD_FORMATS[spec.format].px;
  const data = new Uint8Array(w * h * 4).fill(235);
  const t = new THREE.DataTexture(data, w, h);
  t.needsUpdate = true;
  return t;
}

/**
 * Build a flat, double-sided-safe ad panel (a plane facing +Z, centred,
 * bottom edge at y=0). Unlit so creatives keep brand colours.
 */
export function createAdSurface(spec: AdSlotSpec, options: AdSurfaceOptions = {}): THREE.Mesh {
  let geometry = options.geometry;
  if (!geometry) {
    const height = spec.width / AD_FORMATS[spec.format].aspect;
    geometry = new THREE.PlaneGeometry(spec.width, height);
    geometry.translate(0, height / 2, 0);
  }
  geometry.computeBoundingSphere();
  const material = new THREE.MeshBasicMaterial({ map: fallbackTexture(spec), toneMapped: false, side: options.side ?? THREE.FrontSide });
  setOutline(material, { thickness: 0 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `ad:${spec.id}`;
  mesh.userData.adSlot = spec;
  const reg: Registered = { spec, material, mesh, repeat: !!options.repeat, creativeId: "" };
  const p = activeProvider();
  if (p) applyCreative(reg, p);
  slots.set(spec.id, reg);
  return mesh;
}

export function listAdSlots(): readonly AdSlotSpec[] {
  return [...slots.values()].map((s) => s.spec);
}

/** Clear registrations (called when a scene is torn down). */
export function resetAdSlots() {
  slots.clear();
}

/** Drop slots whose mesh lives under `root` (or is detached). Used on renderer dispose. */
export function releaseAdSlots(root: THREE.Object3D) {
  slots.forEach((s, id) => {
    let o: THREE.Object3D = s.mesh;
    while (o.parent) o = o.parent;
    if (o === root || o === s.mesh) slots.delete(id);
  });
}

// ---------------------------------------------------------------------------
// Impression tracking — the future reporting hook.
// ---------------------------------------------------------------------------

export type AdSlotStats = {
  id: string;
  area?: string;
  format: AdFormat;
  /** Creative last shown in this slot. */
  creativeId: string;
  /** Seconds the slot has been on screen within `AD_VIEW_DISTANCE`. */
  visibleSeconds: number;
  /** Number of distinct times the slot came into view. */
  impressions: number;
};

export const AD_VIEW_DISTANCE = 80;

type Tracker = { stats: AdSlotStats; inView: boolean };
const trackers = new Map<string, Tracker>();
const frustum = new THREE.Frustum();
const projScreen = new THREE.Matrix4();
const sphere = new THREE.Sphere();
const normal = new THREE.Vector3();
const toCam = new THREE.Vector3();
const normalMatrix = new THREE.Matrix3();

function isShown(o: THREE.Object3D) {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/**
 * Accumulate per-slot on-screen time. A slot counts as viewed when it is
 * within `AD_VIEW_DISTANCE` of the camera, inside the frustum, visible in the
 * scene graph, and (for one-sided panels) facing the camera.
 */
export function recordAdImpressions(camera: THREE.Camera, dt: number) {
  projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projScreen, THREE.WebGLCoordinateSystem, camera.reversedDepth);
  const cam = camera.position;
  const maxD2 = AD_VIEW_DISTANCE * AD_VIEW_DISTANCE;
  slots.forEach((s, id) => {
    let t = trackers.get(id);
    if (!t) {
      t = { stats: { id, area: s.spec.area, format: s.spec.format, creativeId: s.creativeId, visibleSeconds: 0, impressions: 0 }, inView: false };
      trackers.set(id, t);
    }
    const mesh = s.mesh;
    const bs = mesh.geometry.boundingSphere;
    let inView = false;
    if (bs && mesh.parent) {
      sphere.copy(bs).applyMatrix4(mesh.matrixWorld);
      if (sphere.center.distanceToSquared(cam) < maxD2 && frustum.intersectsSphere(sphere) && isShown(mesh)) {
        inView = true;
        if (s.material.side === THREE.FrontSide && !(mesh.geometry as THREE.BufferGeometry & { userData: { ribbon?: boolean } }).userData.ribbon) {
          normalMatrix.getNormalMatrix(mesh.matrixWorld);
          normal.set(0, 0, 1).applyMatrix3(normalMatrix);
          toCam.subVectors(cam, sphere.center);
          inView = normal.dot(toCam) > 0;
        }
      }
    }
    if (inView) {
      if (!t.inView) t.stats.impressions += 1;
      t.stats.visibleSeconds += dt;
      t.stats.creativeId = s.creativeId;
    }
    t.inView = inView;
  });
}

/** Snapshot of per-slot impression stats (sorted by on-screen time). */
export function getAdStats(): AdSlotStats[] {
  return [...trackers.values()].map((t) => ({ ...t.stats })).sort((a, b) => b.visibleSeconds - a.visibleSeconds);
}

export function resetAdStats() {
  trackers.clear();
}

export { PlaceholderAdProvider, AD_BRANDS } from "./placeholder";
