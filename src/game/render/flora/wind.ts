import * as THREE from "three";
import { addShaderPatch } from "../toon";

/**
 * Shared wind sway for every vegetation material.
 *
 * Geometry carries a per-vertex `aSway` attribute: the displacement (metres,
 * for a unit-scale instance at full wind) of that vertex. Trunks are 0,
 * canopies / blades grow with height. Displacement is applied in world space
 * after the instance transform, so it follows the real wind direction.
 * Phase comes from the instance origin (trees don't move in unison) and big
 * gust fronts travel across the map downwind as visible waves.
 */

/** x, z = wind direction (unit), y = strength 0..1, w = time (s). Shared by all patched programs. */
export const floraWindUniform = { value: new THREE.Vector4(0.8, 0.35, 0.6, 0) };

const PARS = /* glsl */ `
attribute float aSway;
uniform vec4 uFloraWind;
vec3 floraSway(vec3 origin, float sway, float localY) {
  if (sway <= 0.0) return vec3(0.0);
  vec2 dir = uFloraWind.xz;
  vec2 side = vec2(-dir.y, dir.x);
  float strength = uFloraWind.y;
  float t = uFloraWind.w;
  float along = dot(origin.xz, dir);
  float across = dot(origin.xz, side);
  // Gust fronts: broad waves rolling downwind (~9 m/s), broken up across the wind.
  float g1 = sin(along * 0.055 - t * 0.5 + sin(across * 0.021) * 1.7);
  float g2 = sin(along * 0.021 - t * 0.19 + across * 0.013 + 1.3);
  float gust = smoothstep(0.15, 1.0, g1) * (0.55 + 0.45 * g2);
  float phase = fract(sin(dot(origin.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831;
  float osc = sin(t * 1.7 + phase + localY * 0.35) * 0.6 + sin(t * 3.9 + phase * 1.7) * 0.25;
  float push = strength * (0.35 + 1.4 * gust);
  float amount = sway * (push + osc * strength * (0.45 + gust));
  vec3 d = vec3(dir.x, 0.0, dir.y) * amount;
  d += vec3(side.x, 0.0, side.y) * sway * strength * 0.3 * sin(t * 2.3 + phase * 2.1);
  // Keep length roughly constant: tips dip as they bend.
  d.y = -0.45 * amount * amount / max(localY + 0.4, 0.4);
  return d;
}
`;

/** Camera XZ for per-instance LOD switching (set once per frame by `updateLods`). */
export const floraCamUniform = { value: new THREE.Vector2(0, 0) };

export type FloraLod = {
  /** Switch distance (m). */
  range: number;
  /** "hi" draws instances closer than `range`, "lo" those at or beyond it. */
  mode: "hi" | "lo";
};

/**
 * Replacement for project_vertex: instance transform, optional wind sway
 * (world space, after instancing) and optional exact per-instance LOD cut —
 * hidden instances are pushed outside the clip volume, so hi and lo meshes
 * hand over at exactly the same distance with no double drawing.
 */
function project(wind: boolean, lod: boolean) {
  return /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  vec3 floraOrigin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  float floraScale = length( instanceMatrix[ 0 ].xyz );
#else
  vec3 floraOrigin = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  float floraScale = 1.0;
#endif
${wind ? "mvPosition.xyz += floraSway( floraOrigin, aSway * floraScale, transformed.y * floraScale );" : ""}
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
${lod ? "if ( ( distance( floraOrigin.xz, uFloraCam ) - uFloraLod.x ) * uFloraLod.y > 0.0 ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );" : ""}
`;
}

type Shader = { vertexShader: string; uniforms: Record<string, THREE.IUniform> };

function patchFn(wind: boolean, lod: THREE.IUniform<THREE.Vector2> | null) {
  return (shader: Shader) => {
    let pars = "";
    if (wind) {
      shader.uniforms.uFloraWind = floraWindUniform;
      pars += PARS;
    }
    if (lod) {
      shader.uniforms.uFloraCam = floraCamUniform;
      shader.uniforms.uFloraLod = lod;
      pars += "uniform vec2 uFloraCam;\nuniform vec2 uFloraLod;\n";
    }
    shader.vertexShader = shader.vertexShader.replace("void main() {", `${pars}\nvoid main() {`).replace("#include <project_vertex>", project(wind, !!lod));
  };
}

/**
 * Add the flora vertex patch (wind sway and/or exact LOD cut) to a material.
 * Each material gets its own LOD uniform; the GLSL is shared per flag combo.
 */
export function addFloraPatch<T extends THREE.Material>(material: T, opts: { wind: boolean; lod?: FloraLod }): T {
  const lod = opts.lod ? { value: new THREE.Vector2(opts.lod.range, opts.lod.mode === "hi" ? 1 : -1) } : null;
  const key = `flora-v${opts.wind ? "w" : ""}${lod ? "l" : ""}`;
  const apply = patchFn(opts.wind, lod);
  addShaderPatch(material, { key, apply });
  // Remembered so the outline pass can mirror the same deformation.
  material.userData.floraPatch = { key, apply };
  return material;
}

/** Add only the wind sway (no LOD) — for single meshes / dev views. */
export function addWind<T extends THREE.Material>(material: T): T {
  return addFloraPatch(material, { wind: true });
}

let depthMat: THREE.MeshDepthMaterial | null = null;

/** Shadow-depth material that sways with the foliage. */
export function windDepthMaterial() {
  if (!depthMat) {
    depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    addFloraPatch(depthMat, { wind: true });
  }
  return depthMat;
}

/**
 * Ink outlines are drawn by three's OutlineEffect with its own ShaderMaterial
 * that ignores our patches, so a swaying canopy would leave its outline
 * behind (and LOD-hidden instances would keep theirs). OutlineEffect swaps
 * `object.onBeforeRender` during its pass; we intercept that assignment and
 * give the outline material the same vertex patch the first time we see it
 * (before its program is compiled — onBeforeRender runs ahead of setProgram).
 */
export function floraOutlines(mesh: THREE.Mesh) {
  const original = mesh.material as THREE.Material;
  const patch = original.userData.floraPatch as { key: string; apply: (s: Shader) => void } | undefined;
  if (!patch || !original.userData.outlineParameters?.visible) return;
  let current = mesh.onBeforeRender;
  const wrapped: THREE.Mesh["onBeforeRender"] = function (this: THREE.Mesh, renderer, scene, camera, geometry, material, group) {
    if ((material as THREE.ShaderMaterial).type === "OutlineEffect" && !material.userData.floraPatched) {
      material.userData.floraPatched = true;
      const sm = material as THREE.ShaderMaterial;
      sm.onBeforeCompile = (shader) => patch.apply(shader);
      // No needsUpdate: OutlineEffect overwrites `version` every frame.
      sm.customProgramCacheKey = () => `${patch.key}-outline`;
    }
    current.call(this, renderer, scene, camera, geometry, material, group);
  };
  Object.defineProperty(mesh, "onBeforeRender", {
    configurable: true,
    get: () => wrapped,
    set: (fn) => {
      // OutlineEffect saves the getter's value and restores it later: don't wrap ourselves.
      if (fn !== wrapped) current = fn;
    },
  });
}

/** Bake `aSway` from a height profile: 0 below `y0`, rising to `amp` at `y1` (power curve). */
export function bakeSway(geo: THREE.BufferGeometry, y0: number, y1: number, amp: number, power = 1.6) {
  const pos = geo.attributes.position;
  const arr = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i += 1) {
    const t = Math.min(1, Math.max(0, (pos.getY(i) - y0) / (y1 - y0)));
    arr[i] = amp * Math.pow(t, power);
  }
  geo.setAttribute("aSway", new THREE.BufferAttribute(arr, 1));
  return geo;
}
