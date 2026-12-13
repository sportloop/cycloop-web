import * as THREE from "three";
import { RiderView, type CrowdBake } from "./riderModel";
import { addShaderPatch, toonVertexColors } from "./toon";

/**
 * The crowd tier: every rider beyond the nearest few is drawn as an instanced,
 * unskinned proxy — the far-LOD body + bike baked in a seated pedalling pose
 * at a handful of crank phases (one InstancedMesh per phase, so the legs still
 * turn), recoloured per instance (skin, jersey, shorts, helmet, hair, bike).
 * A whole crowd costs ~2 draw calls per phase instead of ~5 per rider, with no
 * skeletons or per-rider pose maths.
 */

/** Crank phases baked (pose switches every 1/FRAMES of a pedal stroke). */
export const CROWD_FRAMES = 8;

const CROWD_PATCH = {
  key: "crowd-colors",
  apply(shader: THREE.WebGLProgramParametersWithUniforms) {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute vec2 crowd;
attribute vec4 crowdA;
attribute vec4 crowdB;
vec3 crowdLinear(float v) {
  vec3 c = vec3(floor(v / 65536.0), mod(floor(v / 256.0), 256.0), mod(v, 256.0)) / 255.0;
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}`
      )
      .replace(
        "#include <color_vertex>",
        `#include <color_vertex>
{
  float s = crowd.x;
  if (s > 0.5) {
    float p = s < 1.5 ? crowdA.x : s < 2.5 ? crowdA.y : s < 3.5 ? crowdA.z : s < 4.5 ? crowdA.w : s < 5.5 ? crowdB.x : s < 6.5 ? crowdB.y : crowdB.z;
    vColor.rgb = crowdLinear(p) * crowd.y;
  }
}`
      );
  },
};

const tmpM = new THREE.Matrix4();
const tmpS = new THREE.Matrix4();

export class CrowdRiders {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private colA: THREE.InstancedBufferAttribute[] = [];
  private colB: THREE.InstancedBufferAttribute[] = [];
  private counts: number[];
  private bake: CrowdBake;
  private material: THREE.MeshToonMaterial;

  constructor(readonly capacity = 400) {
    this.group.name = "crowd";
    this.bake = RiderView.bakeCrowd(CROWD_FRAMES);
    this.material = toonVertexColors({ thickness: 0.0032 });
    addShaderPatch(this.material, CROWD_PATCH);
    this.counts = new Array(CROWD_FRAMES).fill(0);
    for (const geometry of this.bake.poses) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      const b = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      b.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute("crowdA", a);
      geometry.setAttribute("crowdB", b);
      const mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Instances move every frame; bounds would be stale — the vertex work is small.
      mesh.frustumCulled = false;
      this.meshes.push(mesh);
      this.colA.push(a);
      this.colB.push(b);
      this.group.add(mesh);
    }
  }

  begin() {
    this.counts.fill(0);
  }

  /**
   * Queue one rider. `root` is the placed rider frame (position + rotation on
   * the road), `scale` its height / 178 cm, `crank` the crank angle (rad), and
   * `colors` from `crowdColors`.
   */
  add(root: THREE.Matrix4, scale: number, crank: number, coasting: boolean, colors: Float32Array) {
    // Freewheeling riders hold their pedals level (phase π/2).
    const turn = coasting ? 0.25 : crank / (Math.PI * 2);
    const k = (((Math.round(turn * CROWD_FRAMES) % CROWD_FRAMES) + CROWD_FRAMES) % CROWD_FRAMES) | 0;
    const i = this.counts[k];
    if (i >= this.capacity) return false;
    this.counts[k] = i + 1;
    tmpM.copy(root).multiply(tmpS.makeScale(scale, scale, scale));
    this.meshes[k].setMatrixAt(i, tmpM);
    const a = this.colA[k].array as Float32Array;
    const b = this.colB[k].array as Float32Array;
    a[i * 4] = colors[0];
    a[i * 4 + 1] = colors[1];
    a[i * 4 + 2] = colors[2];
    a[i * 4 + 3] = colors[3];
    b[i * 4] = colors[4];
    b[i * 4 + 1] = colors[5];
    b[i * 4 + 2] = colors[6];
    b[i * 4 + 3] = colors[7];
    return true;
  }

  /** Lamp mounts for a crowd rider (world space), into `front` / `rear`. */
  lights(root: THREE.Matrix4, scale: number, front: THREE.Matrix4, rear: THREE.Matrix4) {
    tmpM.copy(root).multiply(tmpS.makeScale(scale, scale, scale));
    front.multiplyMatrices(tmpM, this.bake.lights.front);
    rear.multiplyMatrices(tmpM, this.bake.lights.rear);
    return this.bake.lights.size;
  }

  end() {
    for (let k = 0; k < this.meshes.length; k += 1) {
      const n = this.counts[k];
      const mesh = this.meshes[k];
      mesh.count = n;
      mesh.visible = n > 0;
      if (!n) continue;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, n * 16);
      mesh.instanceMatrix.needsUpdate = true;
      for (const attr of [this.colA[k], this.colB[k]]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, n * 4);
        attr.needsUpdate = true;
      }
    }
  }

  /** Riders drawn last frame. */
  get size() {
    return this.counts.reduce((s, n) => s + n, 0);
  }

  dispose() {
    for (const m of this.meshes) {
      m.geometry.dispose();
      m.dispose();
    }
    this.material.dispose();
  }
}
