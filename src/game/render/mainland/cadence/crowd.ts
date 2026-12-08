import * as THREE from "three";
import { SHIRTS_COMMON, dressSpectator } from "../../event/crowd";
import { CROWD_UNIFORMS, CrowdAnim, folkMaterials } from "../../event/people";
import { Item, personGeometry } from "../../event/person";

/**
 * Roadside fans for the Port Cadence kits — the event system's instanced
 * crowd shader (clapping / waving / flags, turns to watch riders) fed with
 * static spots. One InstancedMesh per chunk; each swaps to the close LOD
 * within ~20 m of the chunk and hides beyond `far`.
 */

export type Fan = { x: number; y: number; z: number; yaw: number; chunk: number; energy?: number };

export type CrowdBuild = { meshes: THREE.InstancedMesh[]; update: (time: number, camera: THREE.Vector3) => void };

export function buildCrowd(fans: Fan[], rng: () => number, opts: { far?: number; shirts?: string[]; flags?: number } = {}): CrowdBuild {
  const mats = folkMaterials();
  const shirts = opts.shirts ?? [...SHIRTS_COMMON, "#e2483d", "#f6c945", "#2f6fd0"];
  const far = opts.far ?? 460;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0);
  const chunks = [...new Set(fans.map((f) => f.chunk))];
  const meshes: THREE.InstancedMesh[] = [];
  const spheres: { c: THREE.Vector3; r: number }[] = [];
  for (const c of chunks) {
    const list = fans.filter((f) => f.chunk === c);
    const N = list.length;
    if (!N) continue;
    const attrs = {
      aShirt: new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3),
      aHair: new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3),
      aAccent: new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3),
      aAnim: new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4),
      aLook: new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4),
      aLod: new THREE.InstancedBufferAttribute(new Float32Array(N), 1),
    };
    const geos = ([1, 2] as const).map((lod) => {
      const base = personGeometry(lod, Item.Flag);
      const g = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
      for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
      g.boundingSphere = base.boundingSphere;
      return g;
    });
    const mesh = new THREE.InstancedMesh(geos[1], mats.far, N);
    list.forEach((f, i) => {
      const r = rng();
      const anim = r < (opts.flags ?? 0.12) ? CrowdAnim.Flag : r < 0.45 ? CrowdAnim.Clap : r < 0.62 ? CrowdAnim.Wave : CrowdAnim.Idle;
      const d = dressSpectator(rng, shirts, anim === CrowdAnim.Flag ? Item.Flag : Item.None, anim, {});
      mesh.setMatrixAt(i, m4.compose(new THREE.Vector3(f.x, f.y, f.z), q.setFromAxisAngle(UP, f.yaw), new THREE.Vector3().setScalar(d.scale)));
      attrs.aShirt.array.set([d.shirt.r, d.shirt.g, d.shirt.b], i * 3);
      attrs.aHair.array.set([d.hair.r, d.hair.g, d.hair.b], i * 3);
      attrs.aAccent.array.set([d.accent.r, d.accent.g, d.accent.b], i * 3);
      attrs.aAnim.array.set([d.anim, d.phase, (f.energy ?? 1) * d.energy, d.packed], i * 4);
      attrs.aLook.array.set(d.look, i * 4);
    });
    mesh.computeBoundingSphere();
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = "cadence-fans";
    const centre = mesh.boundingSphere!.center.clone();
    const radius = mesh.boundingSphere!.radius;
    mesh.onBeforeRender = (_r, _s, camera) => {
      if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
      const dist = camera.position.distanceTo(centre) - radius * 0.5;
      mesh.geometry = dist < 20 ? geos[0] : geos[1];
    };
    meshes.push(mesh);
    spheres.push({ c: centre, r: radius });
  }
  const update = (time: number, camera: THREE.Vector3) => {
    CROWD_UNIFORMS.uCrowdTime.value = time;
    CROWD_UNIFORMS.uCrowdCam.value.copy(camera);
    meshes.forEach((m, i) => (m.visible = spheres[i].c.distanceTo(camera) - spheres[i].r < far));
  };
  return { meshes, update };
}
