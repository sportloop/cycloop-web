import * as THREE from "three";
import { addShaderPatch, type ShaderPatch } from "../toon";

/**
 * Night light field: a small fixed set of point / spot "lights" (street lamp
 * pools, door lamps, bike headlights) summed in the fragment shader of the
 * ground-ish toon materials (road, terrain, baked props/houses). No THREE
 * lights, no extra draws: the night systems refill the uniform arrays every
 * frame with the entries nearest the camera; `uNlCount = 0` (daytime) skips
 * the loop entirely.
 */

/** Slots: street / door lamps first, then bike headlights. */
export const NL_LAMPS = 20;
export const NL_BIKES = 4;
export const NL_MAX = NL_LAMPS + NL_BIKES;

export const NIGHT_LIGHT_UNIFORMS = {
  /** xyz world position, w range (m); range 0 = unused slot. */
  uNlPos: { value: Array.from({ length: NL_MAX }, () => new THREE.Vector4()) },
  /** rgb colour × intensity (linear), w distance falloff k. */
  uNlCol: { value: Array.from({ length: NL_MAX }, () => new THREE.Vector4()) },
  /** xyz spot direction, w cos(outer cone); w < -1.5 = omni. */
  uNlDir: { value: Array.from({ length: NL_MAX }, () => new THREE.Vector4(0, -1, 0, -2)) },
  uNlCount: { value: 0 },
};

/**
 * A fixed range of light-field slots owned by one system. Systems write their
 * own group every frame (`begin`, `push…`, `end`) in any order.
 */
export class NightLightGroup {
  private n = 0;
  used = 0;
  constructor(
    readonly offset: number,
    readonly size: number
  ) {}

  begin() {
    this.n = 0;
  }

  /** `falloff` = k in 1 / (1 + k·d²) (windowed to zero at `range`). */
  pushPoint(x: number, y: number, z: number, range: number, r: number, g: number, b: number, falloff = 0.05) {
    return this.pushSpot(x, y, z, range, r, g, b, 0, -1, 0, -2, falloff);
  }

  pushSpot(x: number, y: number, z: number, range: number, r: number, g: number, b: number, dx: number, dy: number, dz: number, cosOuter: number, falloff = 0.012) {
    if (this.n >= this.size) return false;
    const i = this.offset + this.n++;
    const U = NIGHT_LIGHT_UNIFORMS;
    U.uNlPos.value[i].set(x, y, z, range);
    U.uNlCol.value[i].set(r, g, b, falloff);
    U.uNlDir.value[i].set(dx, dy, dz, cosOuter);
    return true;
  }

  end() {
    const U = NIGHT_LIGHT_UNIFORMS;
    for (let i = this.n; i < this.used; i += 1) U.uNlPos.value[this.offset + i].w = 0;
    this.used = this.n;
    commit();
  }
}

export const lampLights = new NightLightGroup(0, NL_LAMPS);
export const bikeLights = new NightLightGroup(NL_LAMPS, NL_BIKES);

function commit() {
  NIGHT_LIGHT_UNIFORMS.uNlCount.value = bikeLights.used > 0 ? NL_LAMPS + bikeLights.used : lampLights.used;
}

const NL_GLSL = /* glsl */ `
  uniform vec4 uNlPos[${NL_MAX}];
  uniform vec4 uNlCol[${NL_MAX}];
  uniform vec4 uNlDir[${NL_MAX}];
  uniform int uNlCount;
  varying vec3 vNlWorld;
  vec3 nlSum(vec3 wp, vec3 wn) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < ${NL_MAX}; i++) {
      if (i >= uNlCount) break;
      vec4 P = uNlPos[i];
      vec3 d = P.xyz - wp;
      float d2 = dot(d, d);
      if (d2 >= P.w * P.w) continue;
      float dist = sqrt(d2);
      vec3 L = d / max(dist, 1e-3);
      float x = dist / P.w;
      float win = 1.0 - x * x;
      vec4 C = uNlCol[i];
      float att = win * win / (1.0 + d2 * C.w);
      vec4 D = uNlDir[i];
      float ndl = max(dot(wn, L), 0.0);
      float lambert = 0.3 + 0.7 * ndl;
      if (D.w > -1.5) {
        // Spots (headlights) graze the road: soft cone, little cosine loss.
        att *= smoothstep(D.w, mix(D.w, 1.0, 0.6), dot(-L, D.xyz));
        lambert = 0.7 + 0.3 * ndl;
      }
      // Toon-ish pools: a soft core plus a crisp rim band.
      att = att * 0.8 + smoothstep(0.03, 0.045, att) * 0.05;
      sum += C.rgb * att * lambert;
    }
    return sum;
  }
`;

const NIGHT_LIGHT_PATCH: ShaderPatch = {
  key: "night-light",
  apply(shader) {
    Object.assign(shader.uniforms, NIGHT_LIGHT_UNIFORMS);
    let vs = shader.vertexShader;
    vs = `varying vec3 vNlWorld;\n${vs}`;
    vs = vs.replace(
      "#include <project_vertex>",
      /* glsl */ `#include <project_vertex>
      {
        vec4 nlP = vec4(transformed, 1.0);
        #ifdef USE_BATCHING
          nlP = batchingMatrix * nlP;
        #endif
        #ifdef USE_INSTANCING
          nlP = instanceMatrix * nlP;
        #endif
        vNlWorld = (modelMatrix * nlP).xyz;
      }`
    );
    shader.vertexShader = vs;
    let fs = shader.fragmentShader;
    fs = `${NL_GLSL}\n${fs}`;
    fs = fs.replace(
      "#include <lights_fragment_end>",
      /* glsl */ `#include <lights_fragment_end>
      if (uNlCount > 0) {
        vec3 nlN = inverseTransformDirection(normal, viewMatrix);
        reflectedLight.directDiffuse += diffuseColor.rgb * nlSum(vNlWorld, nlN);
      }`
    );
    shader.fragmentShader = fs;
  },
};

/** Let a lit (toon / lambert / standard) material receive the night light field. */
export function applyNightLight(material: THREE.Material) {
  return addShaderPatch(material, NIGHT_LIGHT_PATCH);
}
