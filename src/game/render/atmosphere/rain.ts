import * as THREE from "three";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";

/**
 * Rain streaks: a fixed set of camera-facing quads living in a box that wraps
 * around the camera. All motion is in the vertex shader — one draw call, no
 * per-frame CPU work besides a few uniforms.
 */
export function createRainSystem(init: SystemInit): WorldSystem {
  const count = init.quality === "high" ? 6000 : 2500;
  const seeds = new Float32Array(count * 4 * 4);
  const corners = new Float32Array(count * 4 * 2);
  const index = new Uint32Array(count * 6);
  for (let i = 0; i < count; i += 1) {
    const s = [Math.random(), Math.random(), Math.random(), Math.random()];
    for (let v = 0; v < 4; v += 1) {
      seeds.set(s, (i * 4 + v) * 4);
      corners.set([v & 1 ? 1 : -1, v & 2 ? 1 : 0], (i * 4 + v) * 2);
    }
    const b = i * 4;
    index.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 4 * 3), 3));
  geometry.setAttribute("seed", new THREE.BufferAttribute(seeds, 4));
  geometry.setAttribute("corner", new THREE.BufferAttribute(corners, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      time: { value: 0 },
      camPos: { value: new THREE.Vector3() },
      box: { value: new THREE.Vector3(44, 24, 44) },
      wind: { value: new THREE.Vector2() },
      intensity: { value: 0 },
      color: { value: new THREE.Color(0.85, 0.9, 1) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 seed;
      attribute vec2 corner;
      uniform float time;
      uniform vec3 camPos;
      uniform vec3 box;
      uniform vec2 wind;
      uniform float intensity;
      varying float vAlong;
      varying float vFade;
      void main() {
        float speed = 13.0 + seed.w * 5.0;
        vec3 vel = vec3(wind.x, -speed, wind.y);
        vec3 p = seed.xyz * box + vel * time;
        vec3 origin = camPos - box * 0.5;
        p = mod(p - origin, box) + origin;
        vec3 dir = normalize(vel);
        vec3 toCam = normalize(camPos - p);
        vec3 side = normalize(cross(dir, toCam));
        float len = 0.55 + seed.w * 0.4;
        float on = step(seed.w, intensity);
        vec3 pos = p + dir * corner.y * len + side * corner.x * 0.012 * on;
        vAlong = corner.y;
        float d = length(p - camPos);
        vFade = on * (1.0 - smoothstep(14.0, 22.0, d)) * smoothstep(0.6, 2.0, d);
        gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      varying float vAlong;
      varying float vFade;
      void main() {
        float a = vFade * 0.5 * smoothstep(0.0, 0.4, vAlong) * (1.0 - vAlong * 0.3);
        if (a < 0.01) discard;
        gl_FragColor = vec4(color, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.name = "rain";
  mesh.visible = false;

  return {
    name: "atmosphere-rain",
    object: mesh,
    update(ctx: FrameContext) {
      const env = ctx.env;
      mesh.visible = env.rain > 0.02;
      if (!mesh.visible) return;
      const u = material.uniforms;
      u.time.value = ctx.time;
      u.camPos.value.copy(ctx.cameraPosition);
      const ws = 2 + env.wind.strength * 7;
      u.wind.value.set(env.wind.x * ws, env.wind.z * ws);
      u.intensity.value = env.rain;
      u.color.value.setRGB(0.8, 0.86, 1).multiplyScalar(0.45 + 0.6 * env.daylight);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
