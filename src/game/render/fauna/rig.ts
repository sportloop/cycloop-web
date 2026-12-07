import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { addShaderPatch, toonVertexColors } from "../toon";

/**
 * Tiny vertex-shader "skeleton" for instanced critters.
 *
 * Every vertex carries a part id + a pivot; the vertex shader rotates each
 * part around its pivot from per-instance animation parameters, so a whole
 * herd / flock animates in one draw call with zero per-vertex JS work.
 *
 * Ink outlines: three's OutlineEffect redraws meshes with its own shader and
 * would outline the *rest* pose, so these materials opt out of it and the
 * geometry carries its own inverted hull (expanded in screen-ish space by
 * the same rig), giving animated outlines in the same draw call.
 */

export const PART = {
  body: 0,
  head: 1,
  legFL: 2,
  legFR: 3,
  legBL: 4,
  legBR: 5,
  tail: 6,
  wingL: 7,
  wingR: 8,
  tipL: 9,
  tipR: 10,
} as const;

/** true: geometry carries its own animated ink hull; false: rely on the screen-space ink pass. */
export const FAUNA_HULL = false;

export type RigKind = "quad" | "wing" | "swim";

const INK = new THREE.Color("#140f1a");
const tmpColor = new THREE.Color();

export class RigBuilder {
  private parts: THREE.BufferGeometry[] = [];

  /**
   * Add a primitive. `geo` is consumed (transformed in place).
   * `pivot` is the joint the part rotates around (model space, metres).
   */
  add(
    geo: THREE.BufferGeometry,
    color: string,
    part: number = PART.body,
    pivot: [number, number, number] = [0, 0, 0],
    at?: { p?: [number, number, number]; r?: [number, number, number]; s?: [number, number, number] }
  ) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    if (at) {
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(...(at.p ?? [0, 0, 0])),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...(at.r ?? [0, 0, 0]), "YXZ")),
        new THREE.Vector3(...(at.s ?? [1, 1, 1]))
      );
      g.applyMatrix4(m);
    }
    const n = g.attributes.position.count;
    tmpColor.set(color);
    const col = new Float32Array(n * 3);
    const partArr = new Float32Array(n);
    const piv = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1) {
      col[i * 3] = tmpColor.r;
      col[i * 3 + 1] = tmpColor.g;
      col[i * 3 + 2] = tmpColor.b;
      partArr[i] = part;
      piv[i * 3] = pivot[0];
      piv[i * 3 + 1] = pivot[1];
      piv[i * 3 + 2] = pivot[2];
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("aPart", new THREE.BufferAttribute(partArr, 1));
    g.setAttribute("aPivot", new THREE.BufferAttribute(piv, 3));
    this.parts.push(g);
    return this;
  }

  /** Merge all parts and append the inverted ink hull. */
  build(ink = FAUNA_HULL): THREE.BufferGeometry {
    const base = mergeGeometries(this.parts, false)!;
    this.parts.forEach((p) => p.dispose());
    this.parts = [];
    const pos = base.attributes.position.array as Float32Array;
    const nor = base.attributes.normal.array as Float32Array;
    const part = base.attributes.aPart.array as Float32Array;
    const n = pos.length / 3;

    // Smoothed normals (welded by position within a part) so the hull never cracks at hard edges.
    const sums = new Map<string, [number, number, number]>();
    const key = (i: number) =>
      `${part[i]}|${Math.round(pos[i * 3] * 1000)}|${Math.round(pos[i * 3 + 1] * 1000)}|${Math.round(pos[i * 3 + 2] * 1000)}`;
    for (let i = 0; i < n; i += 1) {
      const k = key(i);
      const s = sums.get(k);
      if (s) {
        s[0] += nor[i * 3];
        s[1] += nor[i * 3 + 1];
        s[2] += nor[i * 3 + 2];
      } else sums.set(k, [nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]]);
    }
    const inkN = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1) {
      const s = sums.get(key(i))!;
      const l = Math.hypot(s[0], s[1], s[2]) || 1;
      inkN[i * 3] = s[0] / l;
      inkN[i * 3 + 1] = s[1] / l;
      inkN[i * 3 + 2] = s[2] / l;
    }
    base.setAttribute("aInkN", new THREE.BufferAttribute(inkN, 3));
    base.setAttribute("aInk", new THREE.BufferAttribute(new Float32Array(n), 1));
    if (!ink) return base;

    // Hull: same vertices, flipped winding, ink colour.
    const hull = base.clone();
    const flip = (attr: THREE.BufferAttribute) => {
      const a = attr.array as Float32Array;
      const s = attr.itemSize;
      for (let t = 0; t < n; t += 3) {
        for (let k = 0; k < s; k += 1) {
          const tmp = a[(t + 1) * s + k];
          a[(t + 1) * s + k] = a[(t + 2) * s + k];
          a[(t + 2) * s + k] = tmp;
        }
      }
    };
    for (const name of Object.keys(hull.attributes)) flip(hull.attributes[name] as THREE.BufferAttribute);
    const hc = hull.attributes.color.array as Float32Array;
    for (let i = 0; i < n; i += 1) {
      hc[i * 3] = INK.r;
      hc[i * 3 + 1] = INK.g;
      hc[i * 3 + 2] = INK.b;
    }
    (hull.attributes.aInk.array as Float32Array).fill(1);
    const merged = mergeGeometries([base, hull], false)!;
    base.dispose();
    hull.dispose();
    merged.computeBoundingSphere();
    return merged;
  }
}

const COMMON_GLSL = /* glsl */ `
attribute float aPart;
attribute vec3 aPivot;
attribute float aInk;
attribute vec3 aInkN;
attribute vec4 iAnim;
attribute vec4 iAnim2;
uniform float uTime;
uniform vec2 uInk;
mat3 rX(float a){float c=cos(a),s=sin(a);return mat3(1.,0.,0., 0.,c,s, 0.,-s,c);}
mat3 rY(float a){float c=cos(a),s=sin(a);return mat3(c,0.,-s, 0.,1.,0., s,0.,c);}
mat3 rZ(float a){float c=cos(a),s=sin(a);return mat3(c,s,0., -s,c,0., 0.,0.,1.);}
`;

/** iAnim = (gaitPhase, gait 0..1, headDown 0..1, headYaw rad); iAnim2 = (seed, excite, crouch, _). */
const QUAD_GLSL = /* glsl */ `
uniform vec4 uQuad; // legSwing, bob, tailAmp, headBob
void rigXf(out mat3 R, out vec3 T){
  int part = int(aPart + 0.5);
  float ph = iAnim.x, gait = iAnim.y, hd = iAnim.z, hy = iAnim.w;
  float seed = iAnim2.x, excite = iAnim2.y;
  R = mat3(1.0);
  if (part == 1) {
    float nib = sin(uTime * 7.0 + seed * 13.0) * 0.07 * step(0.6, hd);
    float bob = sin(ph * 2.0) * gait * uQuad.w;
    float bark = excite * pow(max(0.0, sin(uTime * 11.0 + seed)), 4.0) * 0.45;
    R = rY(hy) * rX(hd * 1.05 + nib + bob - bark);
  } else if (part >= 2 && part <= 5) {
    float off = (part == 2 || part == 5) ? 0.0 : 3.14159;
    R = rX(sin(ph + off) * uQuad.x * gait - iAnim2.z * (part >= 4 ? -1.2 : 0.0));
  } else if (part == 6) {
    float w = sin(uTime * (2.2 + excite * 16.0) + seed * 7.0) * (uQuad.z + excite * 0.35);
    R = rY(w) * rZ(w * 0.8);
  }
  T = aPivot - R * aPivot;
  T.y += abs(sin(ph)) * gait * uQuad.y + sin(uTime * 1.7 + seed * 5.0) * 0.006;
}
`;

/** iAnim = (flapPhase, flap 0..1, fold 0..1, peck 0..1); iAnim2 = (seed, _, _, _). */
const WING_GLSL = /* glsl */ `
uniform vec4 uWing; // freq, amp, dihedral, tipRatio
uniform vec3 uShoulder;
void rigXf(out mat3 R, out vec3 T){
  int part = int(aPart + 0.5);
  float fl = iAnim.y, fold = iAnim.z;
  float s1 = sin(uTime * uWing.x + iAnim.x);
  float a = s1 * uWing.y * fl + uWing.z * (1.0 - fold);
  float a2 = sin(uTime * uWing.x + iAnim.x - 1.1) * uWing.y * uWing.w * fl - uWing.z * 0.6 * (1.0 - fold);
  R = mat3(1.0);
  T = vec3(0.0);
  if (part >= 7 && part <= 10) {
    float sg = (part == 7 || part == 9) ? 1.0 : -1.0;
    vec3 sp = vec3(uShoulder.x * sg, uShoulder.y, uShoulder.z);
    float sq = 1.0 - 0.35 * fold;
    mat3 Rs = rY(sg * fold * 1.35) * rZ(sg * (a - fold * 0.25)) * mat3(sq, 0., 0., 0., 1., 0., 0., 0., 1.);
    if (part >= 9) {
      mat3 Rt = rY(sg * fold * 0.4) * rZ(sg * a2) * mat3(sq, 0., 0., 0., 1., 0., 0., 0., 1.);
      R = Rs * Rt;
      T = Rs * (aPivot - Rt * aPivot - sp) + sp;
    } else {
      R = Rs;
      T = sp - Rs * sp;
    }
  } else if (part == 1) {
    R = rX(iAnim.w * 1.0) * rY(sin(uTime * 2.3 + iAnim2.x * 9.0) * 0.5 * fold * (1.0 - iAnim.w));
    T = aPivot - R * aPivot;
  } else if (part == 6) {
    R = rX(-s1 * 0.12 * fl - 0.25 * fold);
    T = aPivot - R * aPivot;
  }
  T.y -= s1 * 0.04 * fl * uWing.y;
}
`;

/** Fish / whale: body bends sideways (fish) or up-down (whale) along z. iAnim = (phase, amp, pitchBend, _). */
const SWIM_GLSL = /* glsl */ `
uniform vec4 uSwim; // freq, lateral(1)/vertical(0), length, _
void rigXf(out mat3 R, out vec3 T){
  float z = clamp(-position.z / uSwim.z, 0.0, 1.0); // 0 at the hinge (origin), 1 at the tail tip
  float bend = sin(uTime * uSwim.x + iAnim.x - z * 2.5) * iAnim.y * z * z + iAnim.z * z * z;
  R = uSwim.y > 0.5 ? rY(bend) : rX(bend);
  T = vec3(0.0);
}
`;

const GLSL: Record<RigKind, string> = { quad: QUAD_GLSL, wing: WING_GLSL, swim: SWIM_GLSL };

function rigPatch(kind: RigKind, uniforms: Record<string, THREE.IUniform>, depth: boolean) {
  return {
    key: `fauna-rig-${kind}${depth ? "-depth" : ""}`,
    apply(shader: THREE.WebGLProgramParametersWithUniforms) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = COMMON_GLSL + GLSL[kind] + shader.vertexShader;
      if (!depth) {
        shader.vertexShader = shader.vertexShader.replace(
          "#include <beginnormal_vertex>",
          `#include <beginnormal_vertex>
          { mat3 rR; vec3 rT; rigXf(rR, rT); objectNormal = normalize(rR * objectNormal); }`
        );
      }
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          mat3 rR; vec3 rT; rigXf(rR, rT);
          transformed = rR * transformed + rT;
          ${
            depth
              ? "if (aInk > 0.5) transformed = vec3(0.0);"
              : `if (aInk > 0.5) {
            vec4 wp = vec4(transformed, 1.0);
            float sc = 1.0;
            #ifdef USE_INSTANCING
              wp = instanceMatrix * wp;
              sc = length(instanceMatrix[0].xyz);
            #endif
            vec4 vp = modelViewMatrix * wp;
            float w = min(uInk.x * max(-vp.z, 0.5), uInk.y) / max(sc, 1e-3);
            transformed += normalize(rR * aInkN) * w;
          }`
          }
        }`
      );
    },
  };
}

export type RigOptions = {
  kind: RigKind;
  /** Max hull width in model units (prevents far animals turning into ink blobs). */
  inkMax?: number;
  quad?: [number, number, number, number];
  wing?: [number, number, number, number];
  shoulder?: [number, number, number];
  swim?: [number, number, number, number];
  castShadow?: boolean;
};

/** Shared clock for every rig material (set once per frame by any fauna system). */
export const rigClock = { value: 0 };

export type RigMesh = {
  mesh: THREE.InstancedMesh;
  anim: THREE.InstancedBufferAttribute;
  anim2: THREE.InstancedBufferAttribute;
  setAnim(i: number, a: number, b: number, c: number, d: number): void;
  setAnim2(i: number, a: number, b: number, c: number, d: number): void;
  uniforms: Record<string, THREE.IUniform>;
  /**
   * Compact per-frame packing: only pushed instances are drawn, so far /
   * hidden critters cost nothing on the GPU. Call begin(), push()…, end().
   */
  begin(): void;
  push(m: THREE.Matrix4, a0: number, a1: number, a2: number, a3: number, seed?: number, excite?: number, color?: THREE.Color): number;
  end(): void;
};

export function createRigMesh(geometry: THREE.BufferGeometry, count: number, opts: RigOptions): RigMesh {
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: rigClock,
    uInk: { value: new THREE.Vector2(0.0026, opts.inkMax ?? 0.08) },
    uQuad: { value: new THREE.Vector4(...(opts.quad ?? [0.5, 0.05, 0.3, 0.05])) },
    uWing: { value: new THREE.Vector4(...(opts.wing ?? [10, 0.8, 0.1, 0.6])) },
    uShoulder: { value: new THREE.Vector3(...(opts.shoulder ?? [0.1, 0, 0])) },
    uSwim: { value: new THREE.Vector4(...(opts.swim ?? [8, 1, 1, 0])) },
  };
  const material = toonVertexColors(FAUNA_HULL ? { thickness: 0 } : {});
  addShaderPatch(material, rigPatch(opts.kind, uniforms, false));
  const anim = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  const anim2 = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  anim.setUsage(THREE.DynamicDrawUsage);
  anim2.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("iAnim", anim);
  geometry.setAttribute("iAnim2", anim2);
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  if (opts.castShadow) {
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    addShaderPatch(depth, rigPatch(opts.kind, uniforms, true));
    mesh.customDepthMaterial = depth;
    mesh.castShadow = true;
  }
  const a = anim.array as Float32Array;
  const b = anim2.array as Float32Array;
  let n = 0;
  return {
    mesh,
    anim,
    anim2,
    uniforms,
    setAnim(i, x, y, z, w) {
      a[i * 4] = x;
      a[i * 4 + 1] = y;
      a[i * 4 + 2] = z;
      a[i * 4 + 3] = w;
    },
    setAnim2(i, x, y, z, w) {
      b[i * 4] = x;
      b[i * 4 + 1] = y;
      b[i * 4 + 2] = z;
      b[i * 4 + 3] = w;
    },
    begin() {
      n = 0;
    },
    push(m, a0, a1, a2, a3, seed = 0, excite = 0, color) {
      if (n >= count) return -1;
      const i = n++;
      mesh.setMatrixAt(i, m);
      a[i * 4] = a0;
      a[i * 4 + 1] = a1;
      a[i * 4 + 2] = a2;
      a[i * 4 + 3] = a3;
      b[i * 4] = seed;
      b[i * 4 + 1] = excite;
      b[i * 4 + 2] = 0;
      b[i * 4 + 3] = 0;
      if (color) mesh.setColorAt(i, color);
      return i;
    },
    end() {
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
      anim.needsUpdate = true;
      anim2.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}

/** Hidden instance (zero scale). */
export const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
