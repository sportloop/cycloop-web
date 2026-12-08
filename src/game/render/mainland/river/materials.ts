import * as THREE from "three";
import { ATMO_UNIFORMS } from "../../atmosphere/uniforms";
import { floraWindUniform } from "../../flora/wind";
import { PALETTE } from "../../palette";
import { WATER_STABLE_GLSL } from "../../water";
import { addShaderPatch, setOutline, toonGradient, toonVertexColors } from "../../toon";

/**
 * Materials for the river-valley kit.
 *
 *  - `riverWaterMaterial()`: the toon river (same colour bands, foam lines,
 *    sky sheen and twinkling glints as the sea in render/water.ts) with flow:
 *    foam streaks scrolling downstream and white water where `rough` > 0
 *    (weirs, rapids, mill races). Self-driven from ATMO_UNIFORMS (sky colour,
 *    key light, night glow) so it follows the day cycle without wiring.
 *  - `towpathMaterial()`: gravel path, UVs in metres (u across, v along).
 *  - `bankMaterial()`: pebbly mud strip along the waterline (UVs in metres).
 *  - `dressingMaterial(ink)`: vertex-coloured toon for BatchedMesh scenery
 *    with the flora wind sway (`aSway` attribute) applied per batch instance.
 */

/** River clock (seconds). Every kit `update(time)` writes it. */
export const RIVER_UNIFORMS = {
  uRiverTime: { value: 0 },
};

export function tickRiverTime(t: number) {
  RIVER_UNIFORMS.uRiverTime.value = t;
}

// ---------------------------------------------------------------------------
// Water

const WATER_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  attribute vec4 aRiver;
  varying vec4 vRiver;
  varying vec3 vWorld;
  void main() {
    vRiver = aRiver;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const WATER_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float uRiverTime;
  uniform float uSpeed;
  uniform vec3 uDeep;
  uniform vec3 uMid;
  uniform vec3 uShallow;
  uniform vec3 uFoam;
  uniform vec3 atmoSky;
  uniform vec3 atmoKeyDir;
  uniform vec3 atmoKeyColor;
  uniform float atmoGlow;
  uniform float atmoWet;
  varying vec4 vRiver;   // x = metres along (downstream), y = metres across (+ right), z = depth, w = white water 0..1
  varying vec3 vWorld;

  float rh(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
  float rn(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(rh(i), rh(i + vec2(1.0, 0.0)), u.x), mix(rh(i + vec2(0.0, 1.0)), rh(i + vec2(1.0)), u.x), u.y);
  }

  // Sparse, tapered foam strokes riding the current: one candidate per
  // (7 m × 2.4 m) cell at a random offset, two staggered grids.
  float strokeGrid(float s, float a, float t, float seed) {
    float speed = uSpeed * (0.85 + 0.3 * rh(vec2(seed, 1.0)));
    vec2 q = vec2(s - t * speed, a) / vec2(7.0, 2.4) + vec2(seed * 3.7, seed * 1.3);
    vec2 cell = floor(q);
    vec2 f = fract(q);
    float on = step(0.62, rh(cell + seed));
    float cx = 0.2 + 0.6 * rh(cell + 7.7);
    float len = 0.25 + 0.35 * rh(cell + 3.3);
    float u = (f.x - (0.5 - len * 0.5)) / len;
    float inside = step(0.0, u) * step(u, 1.0);
    float bend = sin(u * 3.14159) * (rh(cell + 5.1) - 0.5) * 0.25;
    float w = 0.035 * sin(clamp(u, 0.0, 1.0) * 3.14159);
    float d = abs(f.y - cx - bend) * 2.4;
    float aa = fwidth(d) * 0.8 + 0.004;
    return on * inside * (1.0 - smoothstep(w - aa, w + aa, d));
  }
  float streaks(float s, float a, float t) {
    return max(strokeGrid(s, a, t, 0.0), strokeGrid(s + 3.1, a + 1.2, t, 1.0));
  }

  ${WATER_STABLE_GLSL}

  void main() {
    float s = vRiver.x;
    float a = vRiver.y;
    float depth = vRiver.z;
    float rough = vRiver.w;
    // Clean shoreline wherever the bank rises above the surface.
    if (depth < -0.03) discard;
    float t = uRiverTime;
    float night = clamp((atmoGlow - 1.0) / 2.2, 0.0, 1.0);
    vec3 tint = mix(vec3(1.0), vec3(0.42, 0.47, 0.82), night);

    // Hard-edged colour bands by depth (rivers are shallower than the sea).
    vec3 col = uDeep;
    col = mix(col, uMid, 1.0 - aaStep(1.62, depth));
    col = mix(col, uShallow, 1.0 - aaStep(0.67, depth));
    col *= tint;
    col *= 1.0 - atmoWet * 0.12;

    vec3 foamCol = uFoam * mix(vec3(1.0), tint, 0.6);
    // Shore: solid line where it laps the bank + a pulsing second line.
    float pulse = 0.5 + 0.5 * sin(t * 1.0 + s * 0.05);
    float line1 = 1.0 - aaStep(0.13, depth);
    float ring = abs(depth - (0.28 + pulse * 0.16));
    float line2 = (1.0 - aaStep(0.045, ring)) * (1.0 - smoothstep(0.5, 0.7, depth));
    float foam = max(line1, line2 * 0.85);

    // Flow streaks (fewer in calm canals: uSpeed ~ 0).
    float camD = length(cameraPosition - vWorld);
    float st = streaks(s, a, t) * smoothstep(0.02, 0.25, uSpeed) * smoothstep(0.25, 0.5, depth) * (1.0 - smoothstep(70.0, 180.0, camD));
    foam = max(foam, st * 0.9);

    // White water: broken foam blobs racing downstream, solid at rough = 1.
    if (rough > 0.01) {
      vec2 p = vec2(a * 2.6, (s - t * (uSpeed * 2.2 + 1.6)) * 0.75);
      float n = rn(p) * 0.6 + rn(p * 2.3 + 4.1) * 0.4;
      float thr = 1.0 - rough * 0.95;
      float ww = smoothstep(thr, thr + 0.04, n);
      // Churned bands across the flow just below the drop.
      float band = step(0.6, fract((s - t * 2.4) * 0.45 + rn(vec2(a * 0.7, 1.0)) * 0.6)) * smoothstep(0.55, 0.85, rough);
      foam = max(foam, max(ww, band));
      col = mix(col, mix(uShallow * tint, foamCol, 0.35), smoothstep(0.2, 0.7, rough) * 0.6);
    }

    col = mix(col, foamCol, clamp(foam, 0.0, 1.0));

    // Sky sheen towards the horizon from the flat surface (stable; a banded
    // fresnel on animated ripple normals swept patches on/off every frame).
    vec3 v = normalize(cameraPosition - vWorld);
    float fresnel = pow(1.0 - clamp(v.y, 0.0, 1.0), 4.0);
    col = mix(col, atmoSky, smoothstep(0.18, 0.6, fresnel) * 0.35 * (1.0 - foam));

    // Twinkling glints from the key light (HDR so they bloom).
    vec2 gp = vWorld.xz;
    float glint = waterGlints(gp, v, atmoKeyDir, t, camD);
    col = mix(col, atmoKeyColor * 1.15, glint * (1.0 - foam));

    float alpha = mix(0.78, 0.96, smoothstep(0.3, 1.6, depth));
    alpha = max(alpha, foam);
    gl_FragColor = vec4(col, alpha);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

const waterCache = new Map<string, THREE.ShaderMaterial>();

export type WaterLook = {
  /** Downstream surface speed (m/s) for the foam streaks. 0 = still canal. */
  speed?: number;
  /** Override the band colours (defaults: the sea's palette, a touch greener). */
  deep?: string;
  mid?: string;
  shallow?: string;
};

/**
 * Toon river water. Geometry needs `position` + `aRiver` (vec4: metres along,
 * metres across (+ right of flow), depth below the surface, white water 0..1).
 */
export function riverWaterMaterial(look: WaterLook = {}): THREE.ShaderMaterial {
  const speed = look.speed ?? 0.9;
  const deep = look.deep ?? "#1d72b0";
  const mid = look.mid ?? "#20a4c8";
  const shallow = look.shallow ?? "#45d6c2";
  const key = `${speed}|${deep}|${mid}|${shallow}`;
  const cached = waterCache.get(key);
  if (cached) return cached;
  const m = new THREE.ShaderMaterial({
    transparent: true,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uRiverTime: RIVER_UNIFORMS.uRiverTime,
      uSpeed: { value: speed },
      uDeep: { value: new THREE.Color(deep) },
      uMid: { value: new THREE.Color(mid) },
      uShallow: { value: new THREE.Color(shallow) },
      uFoam: { value: new THREE.Color(PALETTE.foam) },
      atmoSky: ATMO_UNIFORMS.atmoSky,
      atmoKeyDir: ATMO_UNIFORMS.atmoKeyDir,
      atmoKeyColor: ATMO_UNIFORMS.atmoKeyColor,
      atmoGlow: ATMO_UNIFORMS.atmoGlow,
      atmoWet: ATMO_UNIFORMS.atmoWet,
    },
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
  });
  // Like the sea: normal colour blending, but write 0 into the target's alpha (ink mask).
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.SrcAlphaFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor;
  m.blendDstAlpha = THREE.ZeroFactor;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -1;
  m.userData.outlineParameters = { thickness: 0, visible: false };
  m.userData.shared = true;
  waterCache.set(key, m);
  return m;
}

// ---------------------------------------------------------------------------
// Procedural textures (DataTexture: no DOM, SSR/test safe)

function hashI(x: number, y: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Tileable "gravel": base colour with scattered pebbles of a few tones. */
function gravelTexture(size: number, base: string, tones: string[], seed: number, density: number) {
  const data = new Uint8Array(size * size * 4);
  const b = new THREE.Color(base);
  const set = (x: number, y: number, c: THREE.Color, a = 1) => {
    const i = (((y + size) % size) * size + ((x + size) % size)) * 4;
    data[i] = data[i] * (1 - a) + c.r * 255 * a;
    data[i + 1] = data[i + 1] * (1 - a) + c.g * 255 * a;
    data[i + 2] = data[i + 2] * (1 - a) + c.b * 255 * a;
  };
  // Colours authored in sRGB; texture is tagged sRGB below, so write sRGB bytes.
  const srgb = (c: THREE.Color) => c.clone().convertLinearToSRGB();
  const bs = srgb(b);
  for (let i = 0; i < size * size; i += 1) {
    const n = hashI(i % size, Math.floor(i / size), seed) * 0.06 - 0.03;
    data[i * 4] = clamp255((bs.r + n) * 255);
    data[i * 4 + 1] = clamp255((bs.g + n) * 255);
    data[i * 4 + 2] = clamp255((bs.b + n) * 255);
    data[i * 4 + 3] = 255;
  }
  const toneCols = tones.map((t) => srgb(new THREE.Color(t)));
  const count = Math.floor(size * size * density);
  for (let k = 0; k < count; k += 1) {
    const cx = Math.floor(hashI(k, 1, seed) * size);
    const cy = Math.floor(hashI(k, 2, seed) * size);
    const r = 0.8 + hashI(k, 3, seed) * 1.7;
    const c = toneCols[Math.floor(hashI(k, 4, seed) * toneCols.length) % toneCols.length];
    const shade = c.clone().multiplyScalar(0.72);
    for (let dy = -3; dy <= 3; dy += 1)
      for (let dx = -3; dx <= 3; dx += 1) {
        const d = Math.hypot(dx * 0.9, dy * 1.1);
        if (d > r) continue;
        // Lit top-left, shaded bottom-right rim: reads as little stones.
        set(cx + dx, cy + dy, dx + dy > r * 0.6 ? shade : c);
      }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
const clamp255 = (v: number) => Math.max(0, Math.min(255, v));

let towpathMat: THREE.MeshToonMaterial | null = null;
/**
 * Gravel towpath surface. UV convention: **u = metres across** (any origin),
 * **v = metres along**; the texture tiles every 4 m (set via `map.repeat`), so
 * the same material works for any path width. Vertex colours (optional)
 * multiply the texture (e.g. darker wheel ruts / grass edges).
 */
export function towpathMaterial(): THREE.MeshToonMaterial {
  if (towpathMat) return towpathMat;
  const map = gravelTexture(256, "#d8c49a", ["#efe2c2", "#bfa77a", "#a99a86", "#e6d6b2", "#c9b8a0"], 41, 0.055);
  map.repeat.set(1 / 4, 1 / 4);
  towpathMat = new THREE.MeshToonMaterial({
    gradientMap: toonGradient(),
    map,
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  setOutline(towpathMat, { thickness: 0 });
  towpathMat.userData.wetSurface = true;
  towpathMat.userData.nightLit = true;
  towpathMat.userData.shared = true;
  return towpathMat;
}

let bankMat: THREE.MeshToonMaterial | null = null;
/** Pebbly waterline strip (vertex colours tint: wet mud → dry pebbles). UVs in metres. */
export function bankMaterial(): THREE.MeshToonMaterial {
  if (bankMat) return bankMat;
  const map = gravelTexture(256, "#d9cfb8", ["#f4efe2", "#b8ad9c", "#9d9487", "#e3d5b8", "#c7bba6", "#8f8a83"], 77, 0.11);
  map.repeat.set(1 / 3, 1 / 3);
  bankMat = new THREE.MeshToonMaterial({
    gradientMap: toonGradient(),
    map,
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  setOutline(bankMat, { thickness: 0 });
  bankMat.userData.shared = true;
  return bankMat;
}

// ---------------------------------------------------------------------------
// Dressing (BatchedMesh) with wind sway

const SWAY_PARS = /* glsl */ `
attribute float aSway;
uniform vec4 uFloraWind;
`;

const SWAY_CODE = /* glsl */ `
{
  mat4 swM = modelMatrix;
  #ifdef USE_BATCHING
    swM = swM * batchingMatrix;
  #endif
  #ifdef USE_INSTANCING
    swM = swM * instanceMatrix;
  #endif
  vec3 swO = (swM * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float swS = length(swM[0].xyz);
  float swT = uFloraWind.w;
  vec2 swDir = uFloraWind.xz;
  float swStr = uFloraWind.y;
  float swPh = fract(sin(dot(swO.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831;
  float swG = smoothstep(0.1, 1.0, sin(dot(swO.xz, swDir) * 0.05 - swT * 0.5));
  float swA = aSway * swS * (swStr * (0.35 + 1.2 * swG) + sin(swT * 1.7 + swPh + transformed.y * 0.4) * swStr * 0.5);
  vec3 swD = vec3(swDir.x, 0.0, swDir.y) * swA + vec3(-swDir.y, 0.0, swDir.x) * aSway * swS * swStr * 0.3 * sin(swT * 2.3 + swPh * 2.0);
  swD.y = -0.4 * swA * swA / max(transformed.y * swS + 0.4, 0.4);
  transformed += inverse(mat3(swM)) * swD;
}
`;

const dressingCache = new Map<string, THREE.MeshToonMaterial>();

/**
 * Vertex-coloured toon for batched scenery. `ink` = screen-space outlines
 * (trees, rocks); off for small dense stuff (reeds, pebbles, lilies).
 */
export function dressingMaterial(ink: boolean): THREE.MeshToonMaterial {
  const key = ink ? "ink" : "plain";
  let m = dressingCache.get(key);
  if (m) return m;
  m = toonVertexColors({ thickness: ink ? 0.003 : 0 });
  addShaderPatch(m, {
    key: "river-sway",
    apply(shader) {
      shader.uniforms.uFloraWind = floraWindUniform;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${SWAY_PARS}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n${SWAY_CODE}`);
    },
  });
  m.userData.shared = true;
  dressingCache.set(key, m);
  return m;
}
