import * as THREE from "three";
import { SHIRTS_COMMON, dressSpectator, type DressOptions } from "./crowd";
import { CrowdAnim, folkMaterials } from "./people";
import { Item, personGeometry, type Lod } from "./person";

/**
 * People outside the event crowds (roadside fan groups, junction marshals):
 * the crowd body and vertex-shader animation (`person.ts` / `people.ts`) as
 * one small InstancedMesh per group, so a group costs one draw call (plus
 * its shadow). The mesh picks its LOD from the camera distance each frame.
 */

export type FolkSpec = {
  /** Position / facing in the parent's space (+Z = front). */
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: CrowdAnim;
  item?: Item;
  dress?: DressOptions;
  /** Overrides the random body scale. */
  scale?: number;
};

/** Detailed (inked) body closer than this, mid LOD up to `FAR`, then the far body. */
const NEAR = 32;
const FAR = 95;

const INSTANCE_ATTRS = [
  ["aShirt", 3],
  ["aHair", 3],
  ["aAccent", 3],
  ["aAnim", 4],
  ["aLook", 4],
  ["aLod", 1],
] as const;

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const v = new THREE.Vector3();
const sc = new THREE.Vector3();
const centre = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export function createFolk(specs: FolkSpec[], rng: () => number, shirts: string[] = SHIRTS_COMMON): THREE.InstancedMesh {
  const n = specs.length;
  const items = new Set(specs.map((s) => s.item ?? Item.None));
  const item = items.size === 1 ? [...items][0] : undefined;
  const attrs = INSTANCE_ATTRS.map(([name, size]) => [name, new THREE.InstancedBufferAttribute(new Float32Array(n * size), size)] as const);
  const geos = ([0, 1, 2] as Lod[]).map((lod) => {
    const base = personGeometry(lod, item);
    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(base.attributes)) g.setAttribute(name, attr);
    for (const [name, attr] of attrs) g.setAttribute(name, attr);
    g.boundingSphere = base.boundingSphere;
    return g;
  });
  const mats = folkMaterials();
  const mesh = new THREE.InstancedMesh(geos[1], mats.far, n);
  const at = (name: string) => attrs.find(([k]) => k === name)![1].array as Float32Array;
  specs.forEach((s, i) => {
    const d = dressSpectator(rng, shirts, s.item ?? Item.None, s.anim, s.dress);
    mesh.setMatrixAt(i, m4.compose(v.set(s.x, s.y, s.z), q.setFromAxisAngle(UP, s.yaw), sc.setScalar(s.scale ?? d.scale)));
    at("aShirt").set([d.shirt.r, d.shirt.g, d.shirt.b], i * 3);
    at("aHair").set([d.hair.r, d.hair.g, d.hair.b], i * 3);
    at("aAccent").set([d.accent.r, d.accent.g, d.accent.b], i * 3);
    at("aAnim").set([d.anim, d.phase, d.energy, d.packed], i * 4);
    at("aLook").set(d.look, i * 4);
  });
  mesh.computeBoundingSphere();
  mesh.boundingSphere!.radius += 1.5; // raised arms / flags
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.customDepthMaterial = mats.depth;
  // Named so prop compaction leaves it alone.
  mesh.name = "folk";
  // LOD for the next frame from this frame's camera (the main camera only).
  mesh.onBeforeRender = (_r, _s, camera) => {
    if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    centre.copy(mesh.boundingSphere!.center).applyMatrix4(mesh.matrixWorld);
    const dist = camera.position.distanceTo(centre) - mesh.boundingSphere!.radius * 0.5;
    const lod = dist < NEAR ? 0 : dist < FAR ? 1 : 2;
    mesh.geometry = geos[lod];
    mesh.material = lod ? mats.far : mats.near;
  };
  return mesh;
}
