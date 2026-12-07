import * as THREE from "three";
import { createRng } from "../../core/math";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { toonMaterial } from "../toon";

const CONFETTI = 220;
const STREAMERS = 40;
const COUNT = CONFETTI + STREAMERS;
const LIFE = 2.4;
const COLORS = ["#facc15", "#f472b6", "#38bdf8", "#a3e635", "#f97316", "#ffffff", "#c084fc", "#fb7185"];

/**
 * Confetti cannons + streamers that fire over the road when *you* finish a
 * segment. One instanced draw; simulated on the CPU only while airborne.
 */
export function createConfettiSystem(init: SystemInit): WorldSystem {
  void init;
  const geometry = new THREE.PlaneGeometry(1, 1);
  const material = toonMaterial({ color: "#ffffff", side: THREE.DoubleSide }, { thickness: 0 });
  const mesh = new THREE.InstancedMesh(geometry, material, COUNT);
  mesh.name = "race-confetti";
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.castShadow = false;
  const rng = createRng(9001);
  const color = new THREE.Color();
  for (let i = 0; i < COUNT; i += 1) mesh.setColorAt(i, color.set(COLORS[i % COLORS.length]));

  const pos = new Float32Array(COUNT * 3);
  const vel = new Float32Array(COUNT * 3);
  const rot = new Float32Array(COUNT * 3);
  const spin = new Float32Array(COUNT * 3);
  const dummy = new THREE.Object3D();
  let age = Infinity;

  function burst(ctx: FrameContext) {
    const f = ctx.focus!;
    const fx = Math.sin(f.heading);
    const fz = Math.cos(f.heading);
    const rx = -fz;
    const rz = fx;
    // Ahead of the rider, so they ride straight through the shower.
    const ox = f.position.x + fx * (2 + f.state.speed * 0.35);
    const oz = f.position.z + fz * (2 + f.state.speed * 0.35);
    for (let i = 0; i < COUNT; i += 1) {
      const side = i % 2 === 0 ? 1 : -1;
      const o = i * 3;
      pos[o] = ox + rx * side * 2.8 + (rng() - 0.5) * 0.6;
      pos[o + 1] = f.position.y + 0.8 + rng() * 0.4;
      pos[o + 2] = oz + rz * side * 2.8 + (rng() - 0.5) * 0.6;
      const up = 7 + rng() * 5;
      const inward = 1.5 + rng() * 2.5;
      const along = (rng() - 0.3) * 4;
      vel[o] = -rx * side * inward + fx * along + (rng() - 0.5) * 1.5;
      vel[o + 1] = up;
      vel[o + 2] = -rz * side * inward + fz * along + (rng() - 0.5) * 1.5;
      rot[o] = rng() * 6.28;
      rot[o + 1] = rng() * 6.28;
      rot[o + 2] = rng() * 6.28;
      spin[o] = (rng() - 0.5) * 18;
      spin[o + 1] = (rng() - 0.5) * 12;
      spin[o + 2] = (rng() - 0.5) * 18;
    }
    age = 0;
    mesh.visible = true;
  }

  return {
    name: "race-confetti",
    object: mesh,
    update(ctx) {
      const f = ctx.focus;
      if (f && f.isLocal) {
        for (const e of ctx.events) if (e.type === "segment-complete" && e.riderId === f.id) burst(ctx);
      }
      if (age >= LIFE) return;
      const dt = Math.min(ctx.dt, 0.05);
      age += dt;
      if (age >= LIFE) {
        mesh.visible = false;
        return;
      }
      const fade = age > LIFE - 0.5 ? (LIFE - age) / 0.5 : Math.min(1, age * 12);
      for (let i = 0; i < COUNT; i += 1) {
        const o = i * 3;
        const streamer = i >= CONFETTI;
        const drag = Math.exp(-(streamer ? 3.2 : 2.4) * dt);
        vel[o] *= drag;
        vel[o + 2] *= drag;
        vel[o + 1] = (vel[o + 1] - 9.8 * dt) * drag;
        // Flutter: confetti sways as it falls.
        vel[o] += Math.sin(age * 7 + i) * 2.2 * dt;
        pos[o] += vel[o] * dt;
        pos[o + 1] += vel[o + 1] * dt;
        pos[o + 2] += vel[o + 2] * dt;
        rot[o] += spin[o] * dt;
        rot[o + 1] += spin[o + 1] * dt;
        rot[o + 2] += spin[o + 2] * dt;
        dummy.position.set(pos[o], pos[o + 1], pos[o + 2]);
        dummy.rotation.set(rot[o], rot[o + 1], rot[o + 2]);
        if (streamer) dummy.scale.set(0.045 * fade, 0.5 * fade, 1);
        else dummy.scale.set(0.12 * fade, 0.075 * fade, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
