import * as THREE from "three";
import { ATMO_UNIFORMS } from "./atmosphere/uniforms";

/**
 * Cel-shading toolkit for the anime / cartoon art style.
 *
 * Every visible material in the world should come from here so the look
 * stays coherent: hard-banded lighting (3 tones) and ink outlines.
 *
 * Ink lines are drawn in screen space by `ToonPostPipeline`
 * (`atmosphere/post.ts`) from the depth buffer: silhouettes + creases, constant
 * pixel width, no extra scene pass. Materials opt out with
 * `setOutline(m, { thickness: 0 })` (or `userData.outlineParameters.visible =
 * false`), which makes them write a 0 "ink mask" into the scene target's alpha.
 * `thickness` / `color` are kept for API compatibility (three's OutlineEffect
 * still reads them if something renders with it).
 */

let gradient: THREE.DataTexture | null = null;

/** 3-band lighting ramp: shadow, mid, lit. */
export function toonGradient(): THREE.DataTexture {
  if (gradient) return gradient;
  const data = new Uint8Array([90, 175, 255]);
  gradient = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
  gradient.minFilter = THREE.NearestFilter;
  gradient.magFilter = THREE.NearestFilter;
  gradient.generateMipmaps = false;
  gradient.needsUpdate = true;
  return gradient;
}

export type OutlineOptions = {
  /** Ink line thickness; 0 disables. Default 0.004 (props), use ~0.0025 for fine parts. */
  thickness?: number;
  color?: [number, number, number];
};

export function setOutline(material: THREE.Material, { thickness = 0.004, color = [0.08, 0.06, 0.1] }: OutlineOptions = {}) {
  material.userData.outlineParameters = {
    thickness,
    color,
    alpha: 1,
    visible: thickness > 0,
    keepAlive: true,
  };
  if (thickness <= 0) applyInkMask(material);
  return material;
}

/** Cel-shaded material with ink outline (and cloud shadows / wetness). */
export function toonMaterial(
  params: THREE.MeshToonMaterialParameters = {},
  outline: OutlineOptions = {}
): THREE.MeshToonMaterial {
  const m = new THREE.MeshToonMaterial({ gradientMap: toonGradient(), ...params });
  setOutline(m, outline);
  applyAtmosphere(m);
  return m;
}

const cache = new Map<string, THREE.MeshToonMaterial>();

/** Shared, cached toon material for a flat colour — prefer this for props. */
export function toonColor(hex: string, outline: OutlineOptions = {}): THREE.MeshToonMaterial {
  const key = `${hex}|${outline.thickness ?? "d"}`;
  let m = cache.get(key);
  if (!m) {
    m = toonMaterial({ color: hex }, outline);
    cache.set(key, m);
  }
  return m;
}

/** Vertex-coloured toon material (for merged / instanced geometry). */
export function toonVertexColors(outline: OutlineOptions = {}): THREE.MeshToonMaterial {
  return toonMaterial({ vertexColors: true }, outline);
}

/**
 * Unlit material for emissive things (lamps, glowing windows, signs). No outline.
 * Brightens at dusk/night (`atmoGlow`) so the post pipeline blooms it.
 */
export function glowMaterial(hex: string): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: hex });
  setOutline(m, { thickness: 0 });
  addShaderPatch(m, GLOW_PATCH);
  return m;
}

/**
 * Composable shader patches. Several areas want to inject GLSL into the same
 * material (rim light, wind sway, wetness…); `onBeforeCompile` can only hold
 * one function, so always go through this helper instead of assigning it.
 * Each patch needs a stable `key` (it becomes part of the program cache key).
 */
export type ShaderPatch = {
  key: string;
  apply(shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer): void;
};

export function addShaderPatch(material: THREE.Material, patch: ShaderPatch) {
  const patches: ShaderPatch[] = (material.userData.shaderPatches ??= []);
  if (patches.some((p) => p.key === patch.key)) return material;
  patches.push(patch);
  material.onBeforeCompile = (shader, renderer) => {
    for (const p of patches) p.apply(shader, renderer);
  };
  material.customProgramCacheKey = () => patches.map((p) => p.key).join("|");
  material.needsUpdate = true;
  return material;
}

// ---------------------------------------------------------------------------
// Atmosphere patches (owned by the atmosphere area)
// ---------------------------------------------------------------------------

/** Insert `code` after `token` if present (keeps the token so patches compose). */
function after(src: string, token: string, code: string) {
  return src.includes(token) ? src.replace(token, `${token}\n${code}`) : src;
}
function before(src: string, token: string, code: string) {
  return src.includes(token) ? src.replace(token, `${code}\n${token}`) : src;
}

/**
 * Ink mask: while the post pipeline renders, opaque materials that opt out of
 * outlines write alpha 0 (the outline pass only inks pixels with alpha > ½).
 */
const INK_MASK_PATCH: ShaderPatch = {
  key: "ink-mask",
  apply(shader) {
    shader.uniforms.atmoMask = ATMO_UNIFORMS.atmoMask;
    const code = /* glsl */ `
      #ifdef OPAQUE
        gl_FragColor.a = mix(gl_FragColor.a, 0.0, atmoMask);
      #endif`;
    let fs = shader.fragmentShader;
    fs = `uniform float atmoMask;\n${fs}`;
    if (fs.includes("#include <dithering_fragment>")) fs = before(fs, "#include <dithering_fragment>", code);
    else fs = fs.replace(/}\s*$/, `${code}\n}`);
    shader.fragmentShader = fs;
  },
};

/** Opt a material out of screen-space ink lines (idempotent). */
export function applyInkMask(material: THREE.Material) {
  return addShaderPatch(material, INK_MASK_PATCH);
}

const GLOW_PATCH: ShaderPatch = {
  key: "atmo-glow",
  apply(shader) {
    shader.uniforms.atmoGlow = ATMO_UNIFORMS.atmoGlow;
    shader.fragmentShader = before(
      `uniform float atmoGlow;\n${shader.fragmentShader}`,
      "#include <opaque_fragment>",
      "outgoingLight *= atmoGlow;"
    );
  },
};

const ATMO_COMMON = /* glsl */ `
  uniform vec4 atmoCloud;
  uniform float atmoWet;
  uniform vec3 atmoSky;
  uniform vec3 atmoKeyDir;
  uniform vec3 atmoKeyColor;
  varying vec3 vAtmoWorld;
  float atmoHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float atmoNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(atmoHash(i), atmoHash(i + vec2(1.0, 0.0)), u.x), mix(atmoHash(i + vec2(0.0, 1.0)), atmoHash(i + vec2(1.0)), u.x), u.y);
  }
  float atmoCloudShadow(vec2 xz) {
    if (atmoCloud.z <= 0.001) return 1.0;
    vec2 p = (xz + atmoCloud.xy) / 240.0;
    float n = atmoNoise(p) * 0.62 + atmoNoise(p * 2.7 + 7.1) * 0.38;
    float thr = 1.0 - atmoCloud.z * 0.75;
    return 1.0 - smoothstep(thr, thr + 0.05, n) * atmoCloud.w;
  }
`;

function atmospherePatch(wetSurface: boolean): ShaderPatch {
  return {
    key: wetSurface ? "atmo-wet" : "atmo",
    apply(shader) {
      const u = ATMO_UNIFORMS;
      Object.assign(shader.uniforms, {
        atmoCloud: u.atmoCloud,
        atmoWet: u.atmoWet,
        atmoSky: u.atmoSky,
        atmoKeyDir: u.atmoKeyDir,
        atmoKeyColor: u.atmoKeyColor,
      });
      let vs = shader.vertexShader;
      vs = `varying vec3 vAtmoWorld;\n${vs}`;
      vs = after(
        vs,
        "#include <project_vertex>",
        /* glsl */ `{
          vec4 atmoP = vec4(transformed, 1.0);
          #ifdef USE_BATCHING
            atmoP = batchingMatrix * atmoP;
          #endif
          #ifdef USE_INSTANCING
            atmoP = instanceMatrix * atmoP;
          #endif
          vAtmoWorld = (modelMatrix * atmoP).xyz;
        }`
      );
      shader.vertexShader = vs;

      let fs = shader.fragmentShader;
      fs = `${wetSurface ? "#define ATMO_WET_SURFACE\n" : ""}${ATMO_COMMON}\n${fs}`;
      // Wet surfaces darken (more so when facing up).
      fs = before(
        fs,
        "#include <emissivemap_fragment>",
        /* glsl */ `{
          vec3 atmoUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float atmoUpness = smoothstep(0.2, 0.9, dot(normal, atmoUp));
          diffuseColor.rgb *= 1.0 - atmoWet * (0.12 + 0.2 * atmoUpness);
        }`
      );
      // Cloud shadows sweep over everything lit by the key light.
      fs = after(
        fs,
        "#include <lights_fragment_end>",
        /* glsl */ `{
          float atmoCs = atmoCloudShadow(vAtmoWorld.xz);
          reflectedLight.directDiffuse *= atmoCs;
          reflectedLight.directSpecular *= atmoCs;
        }`
      );
      // Wet road: sky reflection at grazing angles + streaky key-light glints.
      fs = before(
        fs,
        "#include <opaque_fragment>",
        /* glsl */ `
        #ifdef ATMO_WET_SURFACE
        if (atmoWet > 0.01) {
          vec3 atmoV = normalize(cameraPosition - vAtmoWorld);
          float atmoStreak = atmoNoise(vec2((vAtmoWorld.x + vAtmoWorld.z) * 0.9, (vAtmoWorld.z - vAtmoWorld.x) * 0.07));
          vec3 atmoN = normalize(vec3((atmoStreak - 0.5) * 0.12, 1.0, (atmoStreak - 0.5) * 0.12));
          float atmoFres = pow(1.0 - clamp(dot(atmoV, atmoN), 0.0, 1.0), 3.0);
          outgoingLight = mix(outgoingLight, atmoSky * 0.85, atmoFres * atmoWet * 0.6);
          vec3 atmoR = reflect(-atmoV, atmoN);
          float atmoSpec = pow(max(dot(atmoR, atmoKeyDir), 0.0), 24.0) * (0.5 + atmoStreak);
          outgoingLight += atmoKeyColor * smoothstep(0.35, 0.5, atmoSpec) * atmoWet * 0.7;
        }
        #endif`
      );
      shader.fragmentShader = fs;
    },
  };
}

const ATMO_PATCH = atmospherePatch(false);
const ATMO_WET_PATCH = atmospherePatch(true);

/**
 * Cloud shadows + rain wetness for a lit toon material. Applied automatically
 * by `toonMaterial()`; the atmosphere system also applies it to toon
 * materials built directly (terrain, road). `material.userData.wetSurface`
 * opts into the wet-road sheen.
 */
export function applyAtmosphere(material: THREE.Material) {
  if (!(material as THREE.MeshToonMaterial).isMeshToonMaterial) return material;
  if (material.userData.noAtmosphere) return material;
  return addShaderPatch(material, material.userData.wetSurface ? ATMO_WET_PATCH : ATMO_PATCH);
}
