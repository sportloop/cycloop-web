import * as THREE from "three";
import { damp, smoothstep } from "../core/math";
import type { World } from "../world/island";
import { snowCover, snowLineAt } from "../world/snow";
import type { FrameContext, SystemInit, WorldSystem } from "./systems";

/**
 * Snowfall on Mount Ashcrown: altitude-local, not weather. A fixed cloud of
 * soft round flakes in a ~60 m box that wraps around the camera (all motion
 * in the vertex shader: one draw call, no per-frame allocation). It fades in
 * with the snow cover under the rider (world/snow.ts) — none below the snow
 * line, thickening to full on the Wall — and stops inside the Ridge Tunnel.
 */

const BOX = new THREE.Vector3(60, 34, 60);
/** Snowfall reaches full strength this far above the snow line (m). */
const FULL_ABOVE = 380;

/** Tunnel spans of the Ashcrown road as flat sample arrays, plus their bounds. */
function tunnelProbe(world: World) {
  const spans: { xs: ArrayLike<number>; ys: ArrayLike<number>; zs: ArrayLike<number>; i0: number; i1: number; minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
  for (const id of world.roads.chains.get("ashcrown-road") ?? []) {
    const e = world.roads.edge(id);
    if (!e?.tunnels) continue;
    const l = e.line;
    for (const [a, b] of e.tunnels) {
      const i0 = Math.max(0, Math.floor(a / l.step));
      const i1 = Math.min(l.count - 1, Math.ceil(b / l.step));
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = i0; i <= i1; i += 1) {
        minX = Math.min(minX, l.xs[i]);
        maxX = Math.max(maxX, l.xs[i]);
        minZ = Math.min(minZ, l.zs[i]);
        maxZ = Math.max(maxZ, l.zs[i]);
      }
      spans.push({ xs: l.xs, ys: l.ys, zs: l.zs, i0, i1, minX: minX - 8, maxX: maxX + 8, minZ: minZ - 8, maxZ: maxZ + 8 });
    }
  }
  /** Is (x, y, z) inside a tunnel: within 8 m of its centreline and 6 m of its level. */
  return (x: number, y: number, z: number) => {
    for (const s of spans) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      for (let i = s.i0; i <= s.i1; i += 1) {
        const dx = s.xs[i] - x;
        const dz = s.zs[i] - z;
        if (dx * dx + dz * dz < 64 && Math.abs(s.ys[i] - y) < 6) return true;
      }
    }
    return false;
  };
}

export function createSnowfallSystem(init: SystemInit): WorldSystem {
  const count = init.quality === "high" ? 5000 : 1800;
  // Deterministic seeds (cosmetic, but keeps captures stable).
  let a = 0x5eed1234;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < seeds.length; i += 1) seeds[i] = rnd();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(seeds, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      time: { value: 0 },
      camPos: { value: new THREE.Vector3() },
      box: { value: BOX.clone() },
      wind: { value: new THREE.Vector2() },
      intensity: { value: 0 },
      pxScale: { value: 500 },
      color: { value: new THREE.Color(1, 1, 1) },
    },
    vertexShader: /* glsl */ `
      uniform float time;
      uniform vec3 camPos;
      uniform vec3 box;
      uniform vec2 wind;
      uniform float intensity;
      uniform float pxScale;
      varying float vAlpha;
      void main() {
        vec3 seed = position;
        float w = position.x * 0.37 + position.z * 0.61 + position.y * 0.13;
        w = fract(w * 7.13);
        float fall = 0.9 + w * 0.9;
        float t = time;
        // Drift: wind plus a lazy per-flake flutter.
        vec3 p = seed.xyz * box + vec3(wind.x * t, -fall * t, wind.y * t);
        p.x += sin(t * (0.6 + w) + w * 40.0) * 0.9;
        p.z += cos(t * (0.5 + seed.x) + seed.y * 30.0) * 0.9;
        vec3 origin = camPos - box * 0.5;
        p = mod(p - origin, box) + origin;
        float on = step(w, intensity);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        float r = 0.055 + seed.y * 0.07;
        gl_PointSize = clamp(r * pxScale / max(d, 0.1), 1.5, 22.0);
        float dist = length(p - camPos);
        vAlpha = on * (1.0 - smoothstep(20.0, 29.0, dist)) * smoothstep(0.7, 2.2, d);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c) * 2.0;
        // Soft round flake with a firm, toon-ish core.
        float a = vAlpha * (1.0 - smoothstep(0.55, 1.0, r));
        if (a < 0.02) discard;
        gl_FragColor = vec4(color, a * 0.9);
      }
    `,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 5;
  points.name = "snowfall";
  points.visible = false;

  const inTunnel = tunnelProbe(init.world);
  const buf = new THREE.Vector2();
  let level = 0;
  let lastCheck = -1;
  let target = 0;

  return {
    name: "snowfall",
    object: points,
    update(ctx: FrameContext) {
      const p = ctx.focus?.position ?? ctx.cameraPosition;
      // The cover / tunnel probes: ~6× a second is plenty.
      if (ctx.time - lastCheck > 0.15 || ctx.time < lastCheck) {
        lastCheck = ctx.time;
        const cover = snowCover(p.x, p.z, p.y);
        target = cover > 0 ? cover * (0.5 + 0.5 * smoothstep(0, FULL_ABOVE, p.y - snowLineAt(p.x, p.z))) : 0;
        if (target > 0 && inTunnel(p.x, p.y, p.z)) target = 0;
      }
      // Fast out (tunnel portals), gentler in.
      level += (target - level) * damp(target < level ? 3 : 1.2, Math.min(ctx.dt, 0.1));
      if (level < 0.01 && target === 0) level = 0;
      points.visible = level > 0.005;
      if (!points.visible) return;
      const u = material.uniforms;
      u.time.value = ctx.time;
      u.camPos.value.copy(ctx.cameraPosition);
      const env = ctx.env;
      const ws = 1 + env.wind.strength * 4;
      u.wind.value.set(env.wind.x * ws, env.wind.z * ws);
      u.intensity.value = level;
      init.renderer.getDrawingBufferSize(buf);
      const fov = (ctx.camera.fov * Math.PI) / 180;
      u.pxScale.value = buf.y / (2 * Math.tan(fov / 2));
      u.color.value.setRGB(0.93, 0.96, 1).multiplyScalar(0.55 + 0.5 * env.daylight);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
