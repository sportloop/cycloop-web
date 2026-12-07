import * as THREE from "three";
import { smoothstep } from "../../core/math";
import { SEA_LEVEL } from "../../world/island";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { toonColor } from "../toon";
import { hash1, isDeepSea, offshoreSpots } from "./places";
import { HIDDEN, rigClock } from "./rig";
import { createSpeciesMesh } from "./species";

/**
 * Sea life: fish hopping out of the harbour / coastal water with splash rings,
 * and humpback whales offshore that blow, breach and fluke-dive on a fixed
 * world-time schedule (same for every rider).
 */

const RINGS = 24;
const DROPS = 220;
const FISH = 4;
const WHALE_PERIOD = 170;
const WHALE_CULL = 1600;

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, "YXZ");
const _s = new THREE.Vector3();

export function createSeaLife(init: SystemInit): WorldSystem {
  const world = init.world;
  const group = new THREE.Group();
  group.name = "fauna-sea";

  /* ------------------------------------------------------------- splashes */
  const ringGeo = new THREE.TorusGeometry(1, 0.1, 4, 22);
  ringGeo.rotateX(Math.PI / 2);
  const rings = new THREE.InstancedMesh(ringGeo, toonColor("#ffffff", { thickness: 0.002 }), RINGS);
  const dropGeo = new THREE.IcosahedronGeometry(1, 0);
  const drops = new THREE.InstancedMesh(dropGeo, toonColor("#f4fdff", { thickness: 0 }), DROPS);
  for (const mesh of [rings, drops]) {
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < mesh.count; i += 1) mesh.setMatrixAt(i, HIDDEN);
    group.add(mesh);
  }
  const ring = { x: new Float32Array(RINGS), z: new Float32Array(RINGS), size: new Float32Array(RINGS), age: new Float32Array(RINGS).fill(99) };
  const drop = {
    p: new Float32Array(DROPS * 3),
    v: new Float32Array(DROPS * 3),
    size: new Float32Array(DROPS),
    life: new Float32Array(DROPS),
    age: new Float32Array(DROPS).fill(99),
  };
  let nextRing = 0;
  let nextDrop = 0;

  function spawnDrop(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number) {
    const i = nextDrop;
    nextDrop = (nextDrop + 1) % DROPS;
    drop.p[i * 3] = x;
    drop.p[i * 3 + 1] = y;
    drop.p[i * 3 + 2] = z;
    drop.v[i * 3] = vx;
    drop.v[i * 3 + 1] = vy;
    drop.v[i * 3 + 2] = vz;
    drop.size[i] = size;
    drop.life[i] = life;
    drop.age[i] = 0;
  }

  function splash(x: number, z: number, size: number) {
    for (let k = 0; k < 2; k += 1) {
      const i = nextRing;
      nextRing = (nextRing + 1) % RINGS;
      ring.x[i] = x;
      ring.z[i] = z;
      ring.size[i] = size * (k ? 0.6 : 1);
      ring.age[i] = k ? -0.25 : 0;
    }
    const n = Math.min(40, Math.round(8 + size * 6));
    for (let k = 0; k < n; k += 1) {
      const a = Math.random() * Math.PI * 2;
      const h = Math.random() * size * 1.2;
      spawnDrop(
        x + Math.cos(a) * size * 0.3,
        SEA_LEVEL,
        z + Math.sin(a) * size * 0.3,
        Math.cos(a) * h,
        (3 + Math.random() * 4) * Math.sqrt(size),
        Math.sin(a) * h,
        (0.1 + Math.random() * 0.12) * Math.sqrt(size) * 2,
        1.6
      );
    }
  }

  function spout(x: number, y: number, z: number) {
    for (let k = 0; k < 45; k += 1) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.9;
      spawnDrop(x, y, z, Math.cos(a) * r, 8 + Math.random() * 5, Math.sin(a) * r, 0.45 + Math.random() * 0.45, 1.8);
    }
  }

  function updateSplashes(dt: number) {
    for (let i = 0; i < RINGS; i += 1) {
      if (ring.age[i] > 2) continue;
      ring.age[i] += dt;
      const t = ring.age[i] / 1.6;
      if (t < 0 || t > 1) {
        rings.setMatrixAt(i, HIDDEN);
        continue;
      }
      const r = ring.size[i] * (0.4 + 2.2 * Math.sqrt(t));
      _m.makeScale(r, Math.max(0.01, (1 - t) * 0.8), r);
      _m.setPosition(ring.x[i], SEA_LEVEL + 0.05, ring.z[i]);
      rings.setMatrixAt(i, _m);
    }
    rings.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < DROPS; i += 1) {
      if (drop.age[i] > drop.life[i]) continue;
      drop.age[i] += dt;
      const o = i * 3;
      drop.v[o + 1] -= 9.8 * dt;
      drop.p[o] += drop.v[o] * dt;
      drop.p[o + 1] += drop.v[o + 1] * dt;
      drop.p[o + 2] += drop.v[o + 2] * dt;
      const t = drop.age[i] / drop.life[i];
      if (t >= 1 || drop.p[o + 1] < SEA_LEVEL - 0.3) {
        drop.age[i] = 99;
        drops.setMatrixAt(i, HIDDEN);
        continue;
      }
      const s = drop.size[i] * (1 - t * t);
      _m.makeScale(s, s * 1.3, s);
      _m.setPosition(drop.p[o], drop.p[o + 1], drop.p[o + 2]);
      drops.setMatrixAt(i, _m);
    }
    drops.instanceMatrix.needsUpdate = true;
  }

  /* ----------------------------------------------------------------- fish */
  const fish = createSpeciesMesh("fish", FISH);
  group.add(fish.mesh);
  const fishState = Array.from({ length: FISH }, (_, i) => ({ active: false, u: 0, x: 0, z: 0, dx: 0, dz: 0, dur: 1, i }));
  for (let i = 0; i < FISH; i += 1) fish.mesh.setMatrixAt(i, HIDDEN);
  let fishTimer = 1;

  function updateFish(ctx: FrameContext, dt: number) {
    const cam = ctx.cameraPosition;
    fishTimer -= dt;
    if (fishTimer <= 0) {
      fishTimer = 0.8 + Math.random() * 2.5;
      const f = fishState.find((s) => !s.active);
      if (f) {
        for (let t = 0; t < 8; t += 1) {
          const a = Math.random() * Math.PI * 2;
          const r = 20 + Math.random() * 90;
          const x = cam.x + Math.cos(a) * r;
          const z = cam.z + Math.sin(a) * r;
          if (isDeepSea(x, z, 2.5)) {
            const h = Math.random() * Math.PI * 2;
            Object.assign(f, { active: true, u: 0, x, z, dx: Math.sin(h), dz: Math.cos(h), dur: 0.8 + Math.random() * 0.4 });
            splash(x, z, 0.45);
            break;
          }
        }
      }
    }
    for (const f of fishState) {
      if (!f.active) continue;
      f.u += dt / f.dur;
      if (f.u >= 1) {
        f.active = false;
        fish.mesh.setMatrixAt(f.i, HIDDEN);
        splash(f.x + f.dx * 2.8, f.z + f.dz * 2.8, 0.4);
        continue;
      }
      const u = f.u;
      const y = SEA_LEVEL - 0.3 + 4 * 1.5 * u * (1 - u);
      const dy = 4 * 1.5 * (1 - 2 * u);
      _e.set(-Math.atan2(dy, 2.8), Math.atan2(f.dx, f.dz), 0);
      _q.setFromEuler(_e);
      _m.compose(_p.set(f.x + f.dx * 2.8 * u, y, f.z + f.dz * 2.8 * u), _q, _s.setScalar(1.5));
      fish.mesh.setMatrixAt(f.i, _m);
      fish.setAnim(f.i, f.i, 0.5, 0, 0);
    }
    fish.mesh.instanceMatrix.needsUpdate = true;
    fish.anim.needsUpdate = true;
  }

  /* ---------------------------------------------------------------- whales */
  const spots = offshoreSpots(world, [450, 1000, 1450, 5150, 5700, 6150], 30);
  group.userData.debug = { spots, period: WHALE_PERIOD };
  const whales = createSpeciesMesh("whale", Math.max(1, spots.length));
  group.add(whales.mesh);
  const prevTau = spots.map(() => -1);
  for (let i = 0; i < whales.mesh.count; i += 1) whales.mesh.setMatrixAt(i, HIDDEN);

  function updateWhales(ctx: FrameContext) {
    const cam = ctx.cameraPosition;
    spots.forEach((s, i) => {
      if ((cam.x - s.x) ** 2 + (cam.z - s.z) ** 2 > WHALE_CULL * WHALE_CULL) {
        whales.mesh.setMatrixAt(i, HIDDEN);
        prevTau[i] = -1;
        return;
      }
      const cycle = Math.floor((ctx.time + (i * WHALE_PERIOD) / spots.length) / WHALE_PERIOD);
      const tau = ctx.time + (i * WHALE_PERIOD) / spots.length - cycle * WHALE_PERIOD;
      const prev = prevTau[i];
      prevTau[i] = tau;
      const crossed = (t: number) => prev >= 0 && prev < t && tau >= t;
      // Heading varies per cycle (deterministic), mostly parallel to the coast.
      const yaw = s.heading + (hash1(cycle * 7 + i) - 0.5) * 1.2 + (hash1(cycle + i * 3) < 0.5 ? Math.PI : 0);
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      let y = 0;
      let pitch = 0;
      let roll = 0;
      let travel = 0;
      let bend = 0;
      let visible = true;
      if (tau < 8) {
        const u = tau / 8;
        y = -4.2 + 3.1 * Math.sin(Math.PI * u);
        pitch = Math.cos(Math.PI * u) * 0.12;
        travel = u * 14;
        bend = Math.sin(u * Math.PI * 2) * 0.1;
        if (crossed(1.8)) spout(s.x + fx * (travel + 4.6), SEA_LEVEL + 0.3, s.z + fz * (travel + 4.6));
        if (crossed(5.2)) spout(s.x + fx * (travel + 4.6), SEA_LEVEL + 0.3, s.z + fz * (travel + 4.6));
      } else if (tau >= 14 && tau < 20.5) {
        const u = (tau - 14) / 6.5;
        y = -16 + 88 * u - 88 * u * u;
        pitch = (0.5 - u) * 2.6 + 0.35;
        roll = smoothstep(0.2, 0.9, u) * 1.7;
        travel = 20 + u * 16;
        bend = Math.sin(u * 9) * 0.08;
        if (crossed(14 + 6.5 * 0.2)) splash(s.x + fx * (travel + 6), s.z + fz * (travel + 6), 2.6);
        if (crossed(14 + 6.5 * 0.86)) {
          splash(s.x + fx * travel, s.z + fz * travel, 5.5);
          splash(s.x + fx * (travel + 6), s.z + fz * (travel + 6), 3.5);
        }
      } else if (tau >= 25 && tau < 31) {
        const u = (tau - 25) / 6;
        y = -1.6 - 9 * u * u;
        pitch = -1.25 * smoothstep(0, 0.6, u);
        travel = 40 + u * 8;
        bend = 0.35 * smoothstep(0.1, 0.6, u);
        if (crossed(25 + 6 * 0.82)) splash(s.x + fx * (travel - 5), s.z + fz * (travel - 5), 2);
      } else visible = false;
      if (!visible) {
        whales.mesh.setMatrixAt(i, HIDDEN);
        return;
      }
      _e.set(-pitch, yaw, roll);
      _q.setFromEuler(_e);
      _m.compose(_p.set(s.x + fx * travel, SEA_LEVEL + y, s.z + fz * travel), _q, _s.setScalar(1));
      whales.mesh.setMatrixAt(i, _m);
      whales.setAnim(i, i, 0.12, bend, 0);
    });
    whales.mesh.instanceMatrix.needsUpdate = true;
    whales.anim.needsUpdate = true;
  }

  return {
    name: "fauna-sea",
    object: group,
    update(ctx) {
      rigClock.value = ctx.time;
      const dt = Math.min(ctx.dt, 0.1);
      updateFish(ctx, dt);
      updateWhales(ctx);
      updateSplashes(dt);
    },
    dispose() {
      ringGeo.dispose();
      dropGeo.dispose();
      for (const r of [fish, whales]) {
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
      }
    },
  };
}
