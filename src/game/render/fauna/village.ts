import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { toonVertexColors } from "../toon";
import { angleDelta, lateral, seaSide, standOnGround } from "./places";
import { rigClock } from "./rig";
import { SPECIES, createSpeciesMesh } from "./species";

/**
 * Village pets: a dog that chases the local rider along the roadside for
 * ~50 m barking, then trots home; and cats lounging on crates / steps that
 * follow riders with their heads.
 */

const DOG_D = 150;
const CATS: { d: number; sea: boolean; perch: 0 | 1 | 2 }[] = [
  { d: -280, sea: false, perch: 1 },
  { d: -95, sea: false, perch: 2 },
  { d: 60, sea: true, perch: 1 },
  { d: 255, sea: false, perch: 0 },
];
const PERCH_H = [0, 0.72, 0.42];

const _m = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

function vcolor(g: THREE.BufferGeometry, hex: string) {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    a[i * 3] = c.r;
    a[i * 3 + 1] = c.g;
    a[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  g.deleteAttribute("uv");
  return g;
}

/** Wooden crate (perch 1) or stone step (perch 2), placed in world space. */
function perchGeometry(kind: 1 | 2, x: number, y: number, z: number, yaw: number) {
  const parts: THREE.BufferGeometry[] = [];
  if (kind === 1) {
    parts.push(vcolor(new THREE.BoxGeometry(0.75, 0.7, 0.75), "#c98a4e").translate(0, 0.35, 0));
    parts.push(vcolor(new THREE.BoxGeometry(0.8, 0.08, 0.8), "#8f5a32").translate(0, 0.66, 0));
    parts.push(vcolor(new THREE.BoxGeometry(0.8, 0.08, 0.8), "#8f5a32").translate(0, 0.04, 0));
    parts.push(vcolor(new THREE.BoxGeometry(0.55, 0.45, 0.55), "#d99a5c").translate(0.75, 0.22, 0.1));
  } else {
    parts.push(vcolor(new THREE.BoxGeometry(1.6, 0.42, 0.7), "#b9b0a4").translate(0, 0.21, 0));
    parts.push(vcolor(new THREE.BoxGeometry(1.6, 0.2, 0.5), "#a99f93").translate(0, 0.1, 0.55));
    parts.push(vcolor(new THREE.CylinderGeometry(0.18, 0.14, 0.32, 8), "#d8644a").translate(0.55, 0.58, 0));
    parts.push(vcolor(new THREE.SphereGeometry(0.17, 8, 5), "#5cbf45").translate(0.55, 0.82, 0));
  }
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
  g.rotateY(yaw);
  g.translate(x, y, z);
  return g;
}

export function createVillagePets(init: SystemInit): WorldSystem {
  const world = init.world;
  const group = new THREE.Group();
  group.name = "fauna-village";

  // ----- cats
  const cats = createSpeciesMesh("cat", CATS.length);
  const catTints = ["#ff9a3c", "#ffffff", "#7f8494", "#3a3440"];
  const perchGeos: THREE.BufferGeometry[] = [];
  const catState = CATS.map((c, k) => {
    const side = (c.sea ? 1 : -1) * seaSide(world, c.d);
    const p = lateral(world, c.d, side * 8.2);
    const s = world.route.sample(c.d);
    const toRoad = Math.atan2(s.x - p.x, s.z - p.z);
    const ground = world.heightAt(p.x, p.z);
    if (c.perch) perchGeos.push(perchGeometry(c.perch, p.x, ground - 0.05, p.z, toRoad + Math.PI / 2));
    const y = ground + PERCH_H[c.perch] - 0.04;
    _m.compose(_pos.set(p.x, y, p.z), _q.setFromAxisAngle(_up, toRoad + 0.6 * (k % 2 ? 1 : -1)), _s.setScalar(1.25));
    cats.mesh.setMatrixAt(k, _m);
    cats.mesh.setColorAt(k, new THREE.Color(catTints[k % catTints.length]));
    cats.setAnim2(k, k * 0.31, 0, 0, 0);
    return { x: p.x, z: p.z, yaw: toRoad + 0.6 * (k % 2 ? 1 : -1), headYaw: 0, idle: 0 };
  });
  group.add(cats.mesh);
  if (perchGeos.length) {
    const perches = new THREE.Mesh(mergeGeometries(perchGeos), toonVertexColors());
    perches.castShadow = true;
    perches.receiveShadow = true;
    perches.name = "fauna-cat-perches";
    group.add(perches);
  }

  // ----- dog
  const dog = createSpeciesMesh("dog", 1);
  group.add(dog.mesh);
  const homeSide = -seaSide(world, DOG_D);
  const home = lateral(world, DOG_D, homeSide * 7.5);
  const hs = world.route.sample(DOG_D);
  const homeYaw = Math.atan2(hs.x - home.x, hs.z - home.z);
  group.userData.debug = { home, cats: CATS };
  const d = {
    x: home.x,
    z: home.z,
    yaw: homeYaw,
    speed: 0,
    phase: 0,
    gait: 0,
    excite: 0,
    headYaw: 0,
    mode: 0 as 0 | 1 | 2, // home, chase, return
    run: 0,
    timer: 0,
    cooldown: 0,
  };
  const DOG_SCALE = 1.25;
  const walk = SPECIES.dog.walk;

  function updateDog(ctx: FrameContext) {
    const dt = Math.min(ctx.dt, 0.1);
    const local = ctx.riders.find((r) => r.isLocal) ?? ctx.focus;
    d.cooldown -= dt;
    let tx = home.x;
    let tz = home.z;
    let maxV = 0;
    if (d.mode === 0) {
      if (local && d.cooldown <= 0) {
        const p = local.position;
        const dist2 = (p.x - home.x) ** 2 + (p.z - home.z) ** 2;
        if (dist2 < 28 * 28) {
          d.mode = 1;
          d.run = 0;
          d.timer = 0;
        }
      }
      // look at the nearest rider
      if (local) {
        const to = Math.atan2(local.position.x - d.x, local.position.z - d.z);
        d.headYaw += (Math.max(-1, Math.min(1, angleDelta(d.yaw, to))) - d.headYaw) * (1 - Math.exp(-4 * dt));
      }
    }
    if (d.mode === 1 && local) {
      d.timer += dt;
      const p = local.position;
      const tx0 = Math.sin(local.heading);
      const tz0 = Math.cos(local.heading);
      // right-hand normal is (−tz, tx); dog runs on its home side, slightly behind.
      const side = homeSide;
      tx = p.x - tz0 * 6 * side - tx0 * 2.5;
      tz = p.z + tx0 * 6 * side - tz0 * 2.5;
      maxV = 10.5;
      d.headYaw *= 1 - dt * 4;
      if (d.run > 50 || d.timer > 14) {
        d.mode = 2;
      }
    }
    if (d.mode === 2) {
      maxV = 2.8;
      if ((d.x - home.x) ** 2 + (d.z - home.z) ** 2 < 0.25) {
        d.mode = 0;
        d.cooldown = 25;
      }
    }
    const dx = tx - d.x;
    const dz = tz - d.z;
    const dist = Math.hypot(dx, dz);
    let want = 0;
    if (d.mode !== 0 && dist > 0.3) {
      const rel = angleDelta(d.yaw, Math.atan2(dx, dz));
      d.yaw += Math.sign(rel) * Math.min(Math.abs(rel), 6 * dt);
      want = Math.min(maxV, dist * 2.2) * Math.max(0.2, Math.cos(rel));
    } else if (d.mode === 0) {
      const rel = angleDelta(d.yaw, homeYaw);
      d.yaw += Math.sign(rel) * Math.min(Math.abs(rel), 2 * dt);
    }
    d.speed += (want - d.speed) * (1 - Math.exp(-5 * dt));
    const step = d.speed * dt;
    d.x += Math.sin(d.yaw) * step;
    d.z += Math.cos(d.yaw) * step;
    if (d.mode === 1) d.run += step;
    d.phase += step * walk.stride / DOG_SCALE;
    d.gait += (Math.min(1, d.speed / 1.2) - d.gait) * (1 - Math.exp(-8 * dt));
    d.excite += ((d.mode === 1 ? 1 : d.mode === 0 && d.headYaw !== 0 ? 0.25 : 0.1) - d.excite) * (1 - Math.exp(-3 * dt));
    standOnGround(_m, world, d.x, d.z, d.yaw, DOG_SCALE, 0.6);
    dog.mesh.setMatrixAt(0, _m);
    group.userData.dog = d;
    dog.mesh.instanceMatrix.needsUpdate = true;
    dog.setAnim(0, d.phase, d.gait, 0, d.headYaw);
    dog.setAnim2(0, 0.5, d.excite, 0, 0);
    dog.anim.needsUpdate = true;
    dog.anim2.needsUpdate = true;
  }

  function updateCats(ctx: FrameContext) {
    const dt = Math.min(ctx.dt, 0.1);
    catState.forEach((c, k) => {
      let want = c.idle;
      let best = 25 * 25;
      for (const r of ctx.riders) {
        const d2 = (r.position.x - c.x) ** 2 + (r.position.z - c.z) ** 2;
        if (d2 < best) {
          best = d2;
          want = Math.max(-1.3, Math.min(1.3, angleDelta(c.yaw, Math.atan2(r.position.x - c.x, r.position.z - c.z))));
        }
      }
      if (Math.random() < dt * 0.3) c.idle = (Math.random() - 0.5) * 1.6;
      c.headYaw += (want - c.headYaw) * (1 - Math.exp(-5 * dt));
      cats.setAnim(k, 0, 0, -0.15, c.headYaw);
    });
    cats.anim.needsUpdate = true;
  }

  return {
    name: "fauna-village",
    object: group,
    update(ctx) {
      rigClock.value = ctx.time;
      const cam = ctx.cameraPosition;
      const near = (cam.x - home.x) ** 2 + (cam.z - home.z) ** 2 < 600 * 600 || d.mode !== 0;
      group.visible = near;
      if (near) {
        updateDog(ctx);
        updateCats(ctx);
      }
    },
    dispose() {
      for (const r of [dog, cats]) {
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
      }
    },
  };
}
