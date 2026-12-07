import * as THREE from "three";
import { createNoise2D } from "../../core/noise";
import { WORLD_SEED } from "../../world/island";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";

/**
 * Ambient cosmetic particles in one instanced draw call:
 *  - leaves blown by the wind near wooded areas,
 *  - dust puffs from riders on the gravel shoulders,
 *  - wheel spray when the road is wet.
 * CPU-simulated pool (small), compacted into instance attributes each frame.
 */
const MAX = 420;
const LEAF = 0;
const DUST = 1;
const SPRAY = 2;

type P = {
  kind: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  grow: number;
  rot: number;
  spin: number;
  ground: number;
  tint: number;
};

export function createParticleSystem(init: SystemInit): WorldSystem {
  const { world } = init;
  const forest = createNoise2D(WORLD_SEED + 12);
  const pool: P[] = [];
  const free: P[] = [];
  for (let i = 0; i < MAX; i += 1) {
    free.push({ kind: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 1, grow: 0, rot: 0, spin: 0, ground: 0, tint: 0 });
  }

  const base = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = base.index;
  geometry.setAttribute("position", base.attributes.position);
  geometry.setAttribute("uv", base.attributes.uv);
  const iPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  const iParams = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); // size, rot, alpha, kind
  const iTint = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
  iPos.setUsage(THREE.DynamicDrawUsage);
  iParams.setUsage(THREE.DynamicDrawUsage);
  iTint.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("iPos", iPos);
  geometry.setAttribute("iParams", iParams);
  geometry.setAttribute("iTint", iTint);
  geometry.instanceCount = 0;

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { light: { value: new THREE.Color(1, 1, 1) } },
    vertexShader: /* glsl */ `
      attribute vec3 iPos;
      attribute vec4 iParams;
      attribute float iTint;
      varying vec2 vUv;
      varying float vAlpha;
      varying float vKind;
      varying float vTint;
      void main() {
        vUv = uv;
        vAlpha = iParams.z;
        vKind = iParams.w;
        vTint = iTint;
        vec4 mv = viewMatrix * vec4(iPos, 1.0);
        float c = cos(iParams.y);
        float s = sin(iParams.y);
        vec2 p = position.xy;
        // Leaves are elongated and flip as they tumble.
        if (iParams.w < 0.5) p.x *= 0.55 + 0.45 * abs(sin(iParams.y * 1.7));
        mv.xy += vec2(c * p.x - s * p.y, s * p.x + c * p.y) * iParams.x;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 light;
      varying vec2 vUv;
      varying float vAlpha;
      varying float vKind;
      varying float vTint;
      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        vec3 col;
        float a;
        if (vKind < 0.5) {
          // Leaf: pointed vesica with a darker midrib.
          float w = 1.0 - q.y * q.y;
          float leaf = step(abs(q.x), w * 0.55);
          if (leaf < 0.5) discard;
          vec3 g1 = mix(vec3(0.35, 0.72, 0.2), vec3(0.95, 0.62, 0.15), vTint);
          col = mix(g1, g1 * 0.6, step(abs(q.x), 0.06));
          a = vAlpha;
        } else if (vKind < 1.5) {
          // Dust puff: two-tone cartoon blob.
          float r = length(q);
          if (r > 1.0) discard;
          col = mix(vec3(0.95, 0.88, 0.72), vec3(0.8, 0.7, 0.55), step(0.55, length(q - vec2(-0.25, 0.3))));
          a = vAlpha * (1.0 - smoothstep(0.8, 1.0, r));
        } else {
          // Spray droplet.
          float r = length(q);
          if (r > 1.0) discard;
          col = mix(vec3(0.95, 0.98, 1.0), vec3(0.7, 0.8, 0.95), step(0.5, r));
          a = vAlpha * 0.85;
        }
        gl_FragColor = vec4(col * light, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.name = "ambient-particles";
  mesh.renderOrder = 4;

  const spawn = (): P | null => {
    const p = free.pop();
    if (!p) return null;
    pool.push(p);
    p.age = 0;
    return p;
  };

  let leafAcc = 0;
  const emitAcc = new Map<string, number>();

  return {
    name: "atmosphere-particles",
    object: mesh,
    update(ctx: FrameContext) {
      const dt = Math.min(ctx.dt, 0.1);
      const env = ctx.env;
      const cam = ctx.cameraPosition;
      const windSpeed = 1.5 + env.wind.strength * 6;

      // --- Leaves ---------------------------------------------------------
      const woods = THREE.MathUtils.clamp(forest(cam.x / 220, cam.z / 220) * 1.5 + 0.35, 0.15, 1);
      leafAcc += dt * (2 + env.wind.strength * 14) * woods * (env.rain > 0.5 ? 0.4 : 1);
      while (leafAcc > 1) {
        leafAcc -= 1;
        const p = spawn();
        if (!p) break;
        const a = Math.random() * Math.PI * 2;
        const d = 6 + Math.random() * 30;
        p.kind = LEAF;
        // Bias upwind so leaves blow into view.
        p.x = cam.x + Math.cos(a) * d - env.wind.x * 10;
        p.z = cam.z + Math.sin(a) * d - env.wind.z * 10;
        p.ground = world.heightAt(p.x, p.z);
        p.y = p.ground + 3 + Math.random() * 7;
        p.vx = env.wind.x * windSpeed;
        p.vz = env.wind.z * windSpeed;
        p.vy = -0.5 - Math.random() * 0.4;
        p.life = 14;
        p.size = 0.16 + Math.random() * 0.08;
        p.grow = 0;
        p.rot = Math.random() * 6.28;
        p.spin = (Math.random() - 0.5) * 6;
        p.tint = Math.random() < 0.35 ? 0.5 + Math.random() * 0.5 : Math.random() * 0.25;
      }

      // --- Rider dust / spray ------------------------------------------------
      for (const r of ctx.riders) {
        const dx = r.position.x - cam.x;
        const dz = r.position.z - cam.z;
        if (dx * dx + dz * dz > 60 * 60) continue;
        const speed = r.state.speed;
        if (speed < 2) continue;
        const fx = Math.sin(r.heading);
        const fz = Math.cos(r.heading);
        const onShoulder = Math.abs(r.state.lateral) > 3;
        const wet = env.wetness > 0.25;
        let acc = emitAcc.get(r.id) ?? 0;
        acc += dt * ((onShoulder ? 10 + speed : 0) + (wet ? 28 * env.wetness : 0));
        while (acc > 1) {
          acc -= 1;
          const p = spawn();
          if (!p) break;
          const dust = onShoulder && (!wet || Math.random() < 0.5);
          p.kind = dust ? DUST : SPRAY;
          const back = dust ? 0.55 : Math.random() < 0.5 ? 0.5 : -0.45;
          p.x = r.position.x - fx * back + (Math.random() - 0.5) * 0.2;
          p.z = r.position.z - fz * back + (Math.random() - 0.5) * 0.2;
          p.y = r.position.y + 0.08;
          p.ground = r.position.y - 0.2;
          const up = dust ? 0.6 + Math.random() * 0.6 : 1.2 + Math.random() * 1.5;
          const kick = dust ? 0.15 : 0.35;
          p.vx = -fx * speed * kick + (Math.random() - 0.5) * 0.8;
          p.vz = -fz * speed * kick + (Math.random() - 0.5) * 0.8;
          p.vy = up;
          p.life = dust ? 1.1 + Math.random() * 0.6 : 0.45 + Math.random() * 0.2;
          p.size = dust ? 0.25 : 0.05 + Math.random() * 0.03;
          p.grow = dust ? 0.9 : 0;
          p.rot = Math.random() * 6.28;
          p.spin = (Math.random() - 0.5) * 2;
          p.tint = 0;
        }
        emitAcc.set(r.id, acc);
      }

      // --- Simulate + compact -------------------------------------------------
      let n = 0;
      const pos = iPos.array as Float32Array;
      const par = iParams.array as Float32Array;
      const tin = iTint.array as Float32Array;
      const t = ctx.time;
      for (let i = pool.length - 1; i >= 0; i -= 1) {
        const p = pool[i];
        p.age += dt;
        if (p.kind === LEAF) {
          const flutter = Math.sin(t * 3 + p.rot * 5);
          p.vx += (env.wind.x * windSpeed - p.vx) * dt * 1.5 + flutter * dt * 1.2;
          p.vz += (env.wind.z * windSpeed - p.vz) * dt * 1.5 - flutter * dt * 0.8;
          p.vy = -0.55 + Math.sin(t * 2.1 + p.rot * 3) * 0.45;
        } else if (p.kind === DUST) {
          p.vx *= 1 - dt * 2.5;
          p.vz *= 1 - dt * 2.5;
          p.vy *= 1 - dt * 2.5;
          p.vx += env.wind.x * env.wind.strength * dt * 2;
          p.vz += env.wind.z * env.wind.strength * dt * 2;
        } else {
          p.vy -= 9.8 * dt;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.rot += p.spin * dt;
        const dx = p.x - cam.x;
        const dz = p.z - cam.z;
        const dead = p.age > p.life || p.y < p.ground || dx * dx + dz * dz > 70 * 70 || n >= MAX;
        if (dead) {
          pool[i] = pool[pool.length - 1];
          pool.pop();
          free.push(p);
          continue;
        }
        const k = p.age / p.life;
        let alpha = 1;
        if (p.kind === LEAF) alpha = Math.min(1, p.age * 2, (p.life - p.age) * 2);
        else if (p.kind === DUST) alpha = 0.75 * (1 - k * k);
        else alpha = 1 - k;
        pos[n * 3] = p.x;
        pos[n * 3 + 1] = p.y;
        pos[n * 3 + 2] = p.z;
        par[n * 4] = p.size * (1 + p.grow * k * 2.5);
        par[n * 4 + 1] = p.rot;
        par[n * 4 + 2] = alpha;
        par[n * 4 + 3] = p.kind;
        tin[n] = p.tint;
        n += 1;
      }
      geometry.instanceCount = n;
      mesh.visible = n > 0;
      if (n > 0) {
        iPos.clearUpdateRanges();
        iPos.addUpdateRange(0, n * 3);
        iPos.needsUpdate = true;
        iParams.clearUpdateRanges();
        iParams.addUpdateRange(0, n * 4);
        iParams.needsUpdate = true;
        iTint.clearUpdateRanges();
        iTint.addUpdateRange(0, n);
        iTint.needsUpdate = true;
      }
      const l = 0.45 + 0.55 * env.daylight;
      material.uniforms.light.value.setRGB(l * 0.95, l * 0.97, l + (1 - env.daylight) * 0.15);
    },
    dispose() {
      geometry.dispose();
      base.dispose();
      material.dispose();
    },
  };
}
