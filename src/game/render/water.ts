import * as THREE from "three";
import { WORLD_SIZE } from "../world/island";
import { PALETTE } from "./palette";

/**
 * Temporally stable water detail shared by the sea and the river kit
 * (render/mainland/river/materials.ts). Everything is anchored to world
 * space, anti-aliased with screen-space derivatives and animated with smooth
 * envelopes, so nothing toggles between frames:
 *  - `aaStep(edge, x)`: a hard toon edge, one pixel soft.
 *  - `waterStrokes(p, t, scale)`: short anime wave strokes on a jittered grid,
 *    drifting slowly, each fading in and out over its own life cycle.
 *  - `waterGlints(p, v, l, t, dist)`: sun glitter — small diamonds in the
 *    reflection path of light direction `l` that twinkle smoothly.
 */
export const WATER_STABLE_GLSL = /* glsl */ `
  float aaStep(float edge, float x) {
    float w = max(fwidth(x), 1e-4) * 0.7;
    return smoothstep(edge - w, edge + w, x);
  }
  float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float strokeLayer(vec2 p, float t, float cellSize, float seed) {
    vec2 q = p / vec2(cellSize * 2.6, cellSize);
    vec2 cell = floor(q);
    vec2 f = fract(q) - 0.5;
    float h = wHash(cell + seed);
    // Slow life cycle: fade in, hold, fade out (period 5–8 s, random phase).
    float life = fract(t / (5.0 + 3.0 * h) + h * 7.3);
    float env = smoothstep(0.0, 0.3, life) * (1.0 - smoothstep(0.6, 1.0, life));
    vec2 o = vec2(wHash(cell + 3.1 + seed), wHash(cell + 5.7 + seed)) - 0.5;
    vec2 d = f - o * 0.5;
    // Tapered horizontal stroke (length ~0.35 cell, thin).
    float u = d.x / 0.18;
    float taper = max(0.0, 1.0 - u * u);
    float dist = abs(d.y + 0.08 * u * u) - 0.045 * taper;
    float aa = fwidth(dist) * 0.8 + 1e-4;
    float shape = 1.0 - smoothstep(-aa, aa, dist);
    return shape * env * step(0.45, h);
  }
  float waterStrokes(vec2 p, float t, float cellSize) {
    // Two staggered layers drifting with a light breeze.
    vec2 drift = vec2(0.13, 0.31) * t;
    float a = strokeLayer(p + drift, t, cellSize, 0.0);
    float b = strokeLayer(p * 1.31 + vec2(17.3, 9.1) + drift * 1.2, t + 2.7, cellSize, 4.0);
    // Fade where a cell spans too few pixels to resolve (would shimmer).
    float px = max(fwidth(p.x), fwidth(p.y)) / cellSize;
    return max(a, b) * (1.0 - smoothstep(0.08, 0.25, px));
  }
  float waterGlints(vec2 p, vec3 v, vec3 l, float t, float camDist) {
    // Glitter path: specular lobe of the flat surface (stable, wide).
    vec3 r = reflect(-normalize(l), vec3(0.0, 1.0, 0.0));
    float path = smoothstep(0.80, 0.97, dot(r, v));
    const float cellSize = 1.6;
    vec2 q = p / cellSize;
    vec2 cell = floor(q);
    vec2 f = fract(q) - 0.5;
    float h = wHash(cell + 11.0);
    vec2 o = vec2(wHash(cell + 2.3), wHash(cell + 8.9)) - 0.5;
    vec2 d = abs(f - o * 0.6);
    float tw = 0.5 + 0.5 * sin(t * (1.5 + 1.5 * h) + h * 40.0);
    tw = smoothstep(0.55, 1.0, tw);
    float size = 0.14 * tw;
    float dist = (d.x + d.y * 1.8) - size;
    float aa = fwidth(dist) * 0.8 + 1e-4;
    float px = max(fwidth(p.x), fwidth(p.y)) / cellSize;
    return (1.0 - smoothstep(-aa, aa, dist)) * path * step(0.35, h) * (1.0 - smoothstep(0.1, 0.3, px)) * (1.0 - smoothstep(150.0, 400.0, camDist));
  }
`;

/**
 * Anime-style sea: flat colour bands by depth (turquoise shallows → deep
 * blue), animated white foam lines hugging the shore, and hard-edged sun
 * sparkles. Depth comes from the terrain heightmap.
 */
export function createWater(
  sunDirection: THREE.Vector3,
  heightMap: THREE.Texture,
  /** Streamed regions' sea-floor heights (see render/terrainStream.ts) and their area (x0, z0, width, depth in m). */
  farMap?: { texture: THREE.Texture; rect: THREE.Vector4 }
) {
  // Big enough to reach the far plane over the whole archipelago; follows the camera (see `follow`).
  const geometry = new THREE.PlaneGeometry(100000, 100000, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        time: { value: 0 },
        deep: { value: new THREE.Color(PALETTE.waterDeep) },
        mid: { value: new THREE.Color(PALETTE.waterMid) },
        shallow: { value: new THREE.Color(PALETTE.waterShallow) },
        foam: { value: new THREE.Color(PALETTE.foam) },
        sky: { value: new THREE.Color(PALETTE.skyHorizon) },
        sunDir: { value: sunDirection.clone().normalize() },
        worldSize: { value: WORLD_SIZE },
        heightMap: { value: null as THREE.Texture | null },
        farMap: { value: null as THREE.Texture | null },
        farRect: { value: new THREE.Vector4(0, 0, 0, 0) },
        /** Multiplies the base water colours (time of day). */
        tint: { value: new THREE.Color(1, 1, 1) },
        /** Key light colour × intensity for sparkles (HDR → bloom). */
        sparkle: { value: new THREE.Color(2.2, 2.1, 1.9) },
        rain: { value: 0 },
      },
    ]),
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float time;
      uniform vec3 deep;
      uniform vec3 mid;
      uniform vec3 shallow;
      uniform vec3 foam;
      uniform vec3 sky;
      uniform vec3 sunDir;
      uniform float worldSize;
      uniform sampler2D heightMap;
      uniform sampler2D farMap;
      uniform vec4 farRect;
      uniform vec3 tint;
      uniform vec3 sparkle;
      uniform float rain;
      varying vec3 vWorld;

      float rhash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
      // Expanding rain rings, one per 1.6 m cell with a random phase.
      float ripples(vec2 p) {
        vec2 cell = floor(p / 1.6);
        float best = 0.0;
        for (int i = 0; i < 2; i++) {
          for (int j = 0; j < 2; j++) {
            vec2 c = cell + vec2(float(i), float(j)) - 0.5;
            float r = rhash(c);
            vec2 centre = (c + vec2(r, rhash(c + 3.1))) * 1.6;
            float t = fract(time * 0.9 + r * 7.0);
            float d = length(p - centre);
            float ring = 1.0 - smoothstep(0.0, 0.05, abs(d - t * 0.9));
            best = max(best, ring * (1.0 - t));
          }
        }
        return best;
      }

      float terrainHeight(vec2 p) {
        vec2 uv = (p + worldSize * 0.5) / worldSize;
        if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) {
          if (farRect.z <= 0.0) return -40.0;
          vec2 fuv = (p - farRect.xy) / farRect.zw;
          if (fuv.x < 0.0 || fuv.y < 0.0 || fuv.x > 1.0 || fuv.y > 1.0) return -40.0;
          return texture2D(farMap, fuv).r;
        }
        return texture2D(heightMap, uv).r;
      }

      ${WATER_STABLE_GLSL}

      void main() {
        float depth = max(0.0, -terrainHeight(vWorld.xz));

        // Hard-edged colour bands by depth (edges anti-aliased in screen space).
        vec3 col = deep;
        col = mix(col, mid, 1.0 - aaStep(9.5, depth));
        col = mix(col, shallow, 1.0 - aaStep(3.5, depth));
        col *= tint;
        // Rain: darker, glassier sea.
        col *= 1.0 - rain * 0.18;

        // Foam: a solid line on the shore plus a slowly breathing second line.
        float pulse = 0.5 + 0.5 * sin(time * 0.8 + vWorld.x * 0.02 + vWorld.z * 0.015);
        float line1 = 1.0 - aaStep(0.5, depth);
        float ring = abs(depth - (1.1 + pulse * 0.9));
        // Sea-floor slope (m/m). Over flat sandbars the pulsing ring would sweep
        // tens of metres per second and smear wide, so it only runs on real shelving shores.
        // World-space finite differences (screen derivatives are per 2×2 quad → stippled).
        float slope = length(vec2(terrainHeight(vWorld.xz + vec2(3.0, 0.0)) - terrainHeight(vWorld.xz - vec2(3.0, 0.0)),
                                  terrainHeight(vWorld.xz + vec2(0.0, 3.0)) - terrainHeight(vWorld.xz - vec2(0.0, 3.0)))) / 6.0;
        float line2 = (1.0 - aaStep(0.12, ring)) * (1.0 - smoothstep(1.5, 2.4, depth)) * smoothstep(0.015, 0.045, slope);
        float foamAmt = max(line1, line2 * 0.85);
        col = mix(col, foam * mix(vec3(1.0), tint, 0.6), foamAmt);

        vec3 toCam = cameraPosition - vWorld;
        float camDist = length(toCam);
        vec3 v = toCam / camDist;

        // Sky reflection towards the horizon: a smooth view-angle gradient from
        // the flat surface normal (a banded fresnel on animated wave normals
        // swept big patches on and off every frame — the "flicker").
        float fres = pow(1.0 - clamp(v.y, 0.0, 1.0), 4.0);
        col = mix(col, sky, smoothstep(0.18, 0.6, fres) * (0.35 + rain * 0.25) * (1.0 - foamAmt));

        // Drifting wave strokes (world-anchored, fade in/out — no popping).
        float strokes = waterStrokes(vWorld.xz, time, 2.2) * (1.0 - smoothstep(60.0, 220.0, camDist)) * (1.0 - foamAmt) * smoothstep(1.2, 2.5, depth);
        col = mix(col, mix(col, sky, 0.55) + 0.06, strokes * 0.55 * (1.0 - rain * 0.6));

        // Rain ripples near the camera.
        if (rain > 0.01) {
          float rp = ripples(vWorld.xz) * rain * (1.0 - smoothstep(25.0, 70.0, camDist));
          col = mix(col, mix(sky, vec3(1.0), 0.4), rp * 0.7);
        }

        // Cel sparkles from the sun / moon (HDR so they bloom): twinkling glints
        // in the glitter path, each fading smoothly in and out.
        float glint = waterGlints(vWorld.xz, v, sunDir, time, camDist);
        col = mix(col, sparkle, glint * (1.0 - foamAmt) * (1.0 - rain * 0.7));

        float alpha = mix(0.8, 0.97, smoothstep(0.5, 6.0, depth));
        alpha = max(alpha, foamAmt);
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  material.uniforms.heightMap.value = heightMap;
  if (farMap) {
    material.uniforms.farMap.value = farMap.texture;
    material.uniforms.farRect.value.copy(farMap.rect);
  }
  // Never inked: keep colour blending normal but write 0 into the target's
  // alpha (the ink mask read by the post pipeline).
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.ZeroFactor;
  material.userData.outlineParameters = { thickness: 0, visible: false };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  /** Keep the plane centred under the camera (snapped, so nothing swims). */
  const follow = (x: number, z: number) => {
    mesh.position.set(Math.round(x / 1000) * 1000, 0, Math.round(z / 1000) * 1000);
  };
  return { mesh, material, follow };
}
