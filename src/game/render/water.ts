import * as THREE from "three";
import { WORLD_SIZE } from "../world/island";
import { PALETTE } from "./palette";

/**
 * Anime-style sea: flat colour bands by depth (turquoise shallows → deep
 * blue), animated white foam lines hugging the shore, and hard-edged sun
 * sparkles. Depth comes from the terrain heightmap.
 */
export function createWater(sunDirection: THREE.Vector3, heightMap: THREE.Texture) {
  const geometry = new THREE.PlaneGeometry(20000, 20000, 1, 1);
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
        if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -40.0;
        return texture2D(heightMap, uv).r;
      }

      vec2 waves(vec2 p) {
        vec2 g = vec2(0.0);
        g += vec2(cos(p.x * 0.050 + time * 0.9), 0.0) * 0.35;
        g += vec2(0.0, cos(p.y * 0.063 - time * 1.1)) * 0.30;
        g += vec2(cos((p.x + p.y) * 0.11 + time * 1.7)) * 0.18;
        g += vec2(cos((p.x * 0.7 - p.y) * 0.31 - time * 2.3)) * 0.12;
        return g;
      }

      void main() {
        float depth = max(0.0, -terrainHeight(vWorld.xz));

        // Hard-edged colour bands by depth.
        vec3 col = deep;
        col = mix(col, mid, 1.0 - smoothstep(9.0, 10.0, depth));
        col = mix(col, shallow, 1.0 - smoothstep(3.2, 3.8, depth));
        col *= tint;
        // Rain: darker, glassier sea.
        col *= 1.0 - rain * 0.18;

        // Foam: a solid line on the shore plus a pulsing second line.
        float pulse = 0.5 + 0.5 * sin(time * 1.3 + vWorld.x * 0.02 + vWorld.z * 0.015);
        float line1 = 1.0 - smoothstep(0.45, 0.6, depth);
        float ring = abs(depth - (1.1 + pulse * 0.9));
        float line2 = (1.0 - smoothstep(0.08, 0.16, ring)) * (1.0 - smoothstep(1.5, 2.4, depth));
        col = mix(col, foam * mix(vec3(1.0), tint, 0.6), max(line1, line2 * 0.85));

        // Sky reflection at grazing angles (banded).
        vec2 g = waves(vWorld.xz);
        vec3 n = normalize(vec3(-g.x * 0.18, 1.0, -g.y * 0.18));
        vec3 v = normalize(cameraPosition - vWorld);
        float fresnel = pow(1.0 - max(dot(n, v), 0.0), 4.0);
        col = mix(col, sky, step(0.35, fresnel) * (0.35 + rain * 0.25));

        // Rain ripples near the camera.
        if (rain > 0.01) {
          float camDist = length(cameraPosition.xz - vWorld.xz);
          float rp = ripples(vWorld.xz) * rain * (1.0 - smoothstep(25.0, 70.0, camDist));
          col = mix(col, mix(sky, vec3(1.0), 0.4), rp * 0.7);
        }

        // Cel sparkles from the sun / moon (HDR so they bloom).
        vec3 r = reflect(-sunDir, n);
        float spec = pow(max(dot(r, v), 0.0), 160.0);
        col = mix(col, sparkle, step(0.55, spec) * (1.0 - rain * 0.7));

        float alpha = mix(0.8, 0.97, smoothstep(0.5, 6.0, depth));
        alpha = max(alpha, max(line1, line2));
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  material.uniforms.heightMap.value = heightMap;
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
  return { mesh, material };
}
