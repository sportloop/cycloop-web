import * as THREE from "three";
import { PALETTE } from "./palette";
import { addShaderPatch, toonMaterial } from "./toon";

/**
 * Anime sky: saturated vertical gradient with a crisp sun disc and halo,
 * moon + twinkling stars at night. All colours are uniforms driven by the
 * atmosphere system. The sun disc / moon are HDR (>1) so they bloom.
 */
export function createSky(sunDirection: THREE.Vector3) {
  const geometry = new THREE.SphereGeometry(9000, 32, 16);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(PALETTE.skyTop) },
      mid: { value: new THREE.Color(PALETTE.skyMid) },
      horizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      sunColor: { value: new THREE.Color(PALETTE.sun) },
      sunDir: { value: sunDirection.clone().normalize() },
      moonDir: { value: new THREE.Vector3(0.3, 0.6, -0.5).normalize() },
      night: { value: 0 },
      overcast: { value: 0 },
      time: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 top;
      uniform vec3 mid;
      uniform vec3 horizon;
      uniform vec3 sunColor;
      uniform vec3 sunDir;
      uniform vec3 moonDir;
      uniform float night;
      uniform float overcast;
      uniform float time;
      varying vec3 vDir;

      float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }

      void main() {
        vec3 dir = normalize(vDir);
        float h = max(dir.y, 0.0);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.25, h));
        col = mix(col, top, smoothstep(0.25, 0.85, h));
        col = mix(col, horizon, smoothstep(0.0, -0.05, dir.y));
        // Warm glow around the low sun (sunrise / sunset).
        float s = max(dot(dir, sunDir), 0.0);
        float low = 1.0 - smoothstep(0.05, 0.45, sunDir.y);
        col += sunColor * pow(s, 6.0) * 0.35 * low * (1.0 - overcast);

        // Stars (cells on a sphere-ish 3D grid), only above the horizon at night.
        if (night > 0.01 && dir.y > 0.0) {
          vec3 p = dir * 140.0;
          vec3 cell = floor(p);
          float r = hash3(cell);
          if (r > 0.93) {
            vec3 star = cell + vec3(hash3(cell + 1.3), hash3(cell + 2.7), hash3(cell + 4.1));
            float d = length(p - star);
            float tw = 0.65 + 0.35 * sin(time * (1.5 + r * 4.0) + r * 40.0);
            float b = (1.0 - smoothstep(0.04, 0.12 + (r - 0.93) * 2.0, d)) * tw;
            col += vec3(0.9, 0.92, 1.0) * b * night * smoothstep(0.02, 0.25, dir.y) * (1.0 - overcast) * 1.6;
          }
        }

        // Sun disc + halo (HDR so it blooms).
        float sunVis = smoothstep(-0.06, 0.02, sunDir.y) * (1.0 - overcast * 0.85);
        col = mix(col, sunColor * 3.5, smoothstep(0.9993, 0.9995, s) * sunVis);
        col += sunColor * smoothstep(0.985, 0.9993, s) * 0.45 * sunVis;
        col += sunColor * pow(s, 12.0) * 0.18 * sunVis;

        // Moon: crisp disc with a soft crescent shadow.
        float m = max(dot(dir, moonDir), 0.0);
        float disc = smoothstep(0.99955, 0.99965, m);
        if (disc > 0.0 && night > 0.01) {
          vec3 side = normalize(cross(moonDir, vec3(0.0, 1.0, 0.0)));
          float shade = smoothstep(-0.2, 0.6, dot(normalize(dir - moonDir * m), side) + 0.35);
          col = mix(col, vec3(1.0, 0.97, 0.88) * mix(0.55, 2.6, shade), disc * night * (1.0 - overcast * 0.7));
        }
        col += vec3(0.7, 0.75, 1.0) * pow(m, 400.0) * 0.25 * night;

        gl_FragColor = vec4(col, 0.0);
        #include <colorspace_fragment>
      }
    `,
  });
  material.userData.outlineParameters = { thickness: 0, visible: false };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.name = "sky";
  return { mesh, material };
}

/**
 * Big fluffy cumulus clouds, cel-shaded white with a cool shadow band.
 * All puffs are one InstancedMesh (1 draw call). They drift with the wind in
 * the vertex shader and wrap around the camera; per-cloud visibility follows
 * cloud cover (`uniforms.cover`).
 */
export function createClouds(rng: () => number, count = 40) {
  const material = toonMaterial(
    { color: "#ffffff", emissive: "#9fc4ec", emissiveIntensity: 0.55, fog: false },
    { thickness: 0.0012, color: [0.55, 0.7, 0.88] }
  );
  // Clouds don't need cloud shadows on themselves; drop the atmosphere patch.
  material.userData.shaderPatches = [];
  material.userData.noAtmosphere = true;
  const uniforms = {
    cloudDrift: { value: new THREE.Vector2() },
    cloudCam: { value: new THREE.Vector2() },
    cloudCover: { value: 0.4 },
    cloudRadius: { value: 4200 },
  };
  addShaderPatch(material, {
    key: "clouds",
    apply(shader) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform vec2 cloudDrift; uniform vec2 cloudCam; uniform float cloudCover; uniform float cloudRadius;
          attribute vec4 cloudInfo; // xz centre, seed, -`
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          float cloudOn = step(cloudInfo.z, cloudCover);
          transformed *= mix(0.0, 1.0, cloudOn);`
        )
        .replace(
          "#include <project_vertex>",
          `vec4 cloudWorld = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
          vec2 cc = cloudInfo.xy + cloudDrift;
          vec2 wrapped = mod(cc - cloudCam + cloudRadius, 2.0 * cloudRadius) - cloudRadius + cloudCam;
          cloudWorld.xz += wrapped - cloudInfo.xy;
          vec4 mvPosition = viewMatrix * cloudWorld;
          gl_Position = projectionMatrix * mvPosition;`
        );
    },
  });

  const puff = new THREE.IcosahedronGeometry(1, 2);
  const matrices: THREE.Matrix4[] = [];
  const info: number[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < count; i += 1) {
    const parts = 6 + Math.floor(rng() * 6);
    const a = rng() * Math.PI * 2;
    const d = 600 + rng() * 3400;
    const cx = Math.cos(a) * d;
    const cz = Math.sin(a) * d;
    const cy = 360 + rng() * 300;
    const rot = rng() * Math.PI;
    q.setFromAxisAngle(up, rot);
    // Seeds spread evenly so cover maps linearly onto the number of clouds.
    const seed = (i + 0.5) / count;
    for (let p = 0; p < parts; p += 1) {
      const r = 35 + rng() * 45;
      const t = p / (parts - 1) - 0.5;
      const local = new THREE.Vector3(t * parts * 42 + rng() * 18, Math.max(0, (0.5 - Math.abs(t)) * 60) + rng() * 10, rng() * 40);
      local.applyQuaternion(q);
      m.compose(
        new THREE.Vector3(cx + local.x, cy + local.y, cz + local.z),
        q,
        new THREE.Vector3(r * 1.2, r * (0.8 + (1 - Math.abs(t) * 2) * 0.5), r)
      );
      matrices.push(m.clone());
      info.push(cx, cz, seed, 0);
    }
  }
  const mesh = new THREE.InstancedMesh(puff, material, matrices.length);
  matrices.forEach((mat, i) => mesh.setMatrixAt(i, mat));
  puff.setAttribute("cloudInfo", new THREE.InstancedBufferAttribute(new Float32Array(info), 4));
  mesh.frustumCulled = false;
  mesh.name = "clouds";
  return { mesh, material, uniforms };
}

