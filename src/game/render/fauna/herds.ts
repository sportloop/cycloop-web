import * as THREE from "three";
import { createRng } from "../../core/math";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { angleDelta, isHillside, isMeadow, spotsNearRoad, standOnGround } from "./places";
import { rigClock, type RigMesh } from "./rig";
import { SPECIES, createSpeciesMesh, type SpeciesId } from "./species";
import { landAt, pastureParcels } from "../../world/landscape";

/**
 * Grazing livestock: cows & sheep in the low meadows, goats on the steep
 * rocky slopes. Each cluster only thinks while within ~250 m of the camera.
 */

type Kind = "cow" | "sheep" | "goat";
type Animal = {
  i: number;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  state: 0 | 1 | 2; // graze, walk, idle-look
  timer: number;
  tx: number;
  tz: number;
  phase: number;
  gait: number;
  headDown: number;
  headYaw: number;
  idleYaw: number;
  seed: number;
  dirty: boolean;
  m: THREE.Matrix4;
  color: THREE.Color;
};
type Herd = { kind: Kind; cx: number; cz: number; radius: number; animals: Animal[]; ok: (x: number, z: number) => boolean };

const CULL = 250;
const DRAW = 480;
const WATCH = 45;
const HEAD_DOWN: Record<Kind, number> = { cow: 1.25, sheep: 1.1, goat: 1.15 };

const TINTS: Record<Kind, string[]> = {
  cow: ["#ffffff", "#ffffff", "#e2a066", "#ffffff", "#c98552"],
  sheep: ["#ffffff", "#fbf3e4", "#ffffff"],
  goat: ["#ffffff", "#c99a6a", "#8a6a54", "#ffffff"],
};

export function createHerds(init: SystemInit): WorldSystem {
  const world = init.world;
  const rng = createRng(9101);
  const group = new THREE.Group();
  group.name = "fauna-herds";

  // Wild meadows exclude farm parcels / tracks (livestock lives in its paddocks).
  const meadow = (x: number, z: number) => isMeadow(world, x, z) && !landAt(x, z).id && landAt(x, z).dirt > 6;
  const hill = (x: number, z: number) => isHillside(world, x, z);
  const hills = spotsNearRoad(world, rng, 5, 22, 110, (x, z) => hill(x, z), 160);

  const herds: Herd[] = [];
  const counts: Record<Kind, number> = { cow: 0, sheep: 0, goat: 0 };
  // Pasture parcels of the land-use plan nearest the route get the herds.
  const pastures = pastureParcels()
    .map((p) => ({ p, d: world.route.nearest(p.x, p.z, 300)?.distance ?? Infinity }))
    .filter((q) => q.d < 260)
    .sort((a, b) => a.d - b.d)
    .slice(0, 12);
  pastures.forEach(({ p }) => {
    const kind: Kind = p.parcel.animals ?? "sheep";
    const radius = Math.min(28, Math.sqrt(p.parcel.area) * 0.42);
    const ok = (x: number, z: number) => p.contains(x, z, 3);
    herds.push(makeHerd(kind, p.x, p.z, kind === "cow" ? 5 + Math.floor(rng() * 3) : 7 + Math.floor(rng() * 4), radius, ok));
  });
  if (herds.length < 6) {
    spotsNearRoad(world, rng, 6 - herds.length, 30, 105, (x, z) => meadow(x, z), 190).forEach((p, k) => {
      const kind: Kind = k % 2 === 0 ? "cow" : "sheep";
      herds.push(makeHerd(kind, p.x, p.z, kind === "cow" ? 5 + Math.floor(rng() * 3) : 7 + Math.floor(rng() * 4), 18, meadow));
    });
  }
  hills.forEach((p) => herds.push(makeHerd("goat", p.x, p.z, 3 + Math.floor(rng() * 2), 12, hill)));

  function makeHerd(kind: Kind, cx: number, cz: number, n: number, radius: number, ok: Herd["ok"]): Herd {
    const animals: Animal[] = [];
    for (let k = 0; k < n; k += 1) {
      let x = cx;
      let z = cz;
      for (let t = 0; t < 12; t += 1) {
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * radius;
        const px = cx + Math.cos(a) * r;
        const pz = cz + Math.sin(a) * r;
        if (ok(px, pz)) {
          x = px;
          z = pz;
          break;
        }
      }
      animals.push({
        i: counts[kind]++,
        x,
        z,
        yaw: rng() * Math.PI * 2,
        scale: (kind === "goat" ? 0.95 : 1) * (0.9 + rng() * 0.2),
        state: 0,
        timer: rng() * 8,
        tx: x,
        tz: z,
        phase: rng() * 6,
        gait: 0,
        headDown: HEAD_DOWN[kind],
        headYaw: 0,
        idleYaw: 0,
        seed: rng(),
        dirty: true,
        m: new THREE.Matrix4(),
        color: new THREE.Color(TINTS[kind][Math.floor(rng() * TINTS[kind].length)]),
      });
    }
    return { kind, cx, cz, radius, animals, ok };
  }

  const rigs = {} as Record<Kind, RigMesh>;
  for (const kind of ["cow", "sheep", "goat"] as Kind[]) {
    if (counts[kind] === 0) continue;
    const rig = createSpeciesMesh(kind as SpeciesId, counts[kind]);
    rig.mesh.receiveShadow = true;
    rig.mesh.setColorAt(0, new THREE.Color());
    rigs[kind] = rig;
    group.add(rig.mesh);
  }
  for (const h of herds) for (const a of h.animals) standOnGround(a.m, world, a.x, a.z, a.yaw, a.scale, h.kind === "goat" ? 0.7 : 0.5);
  group.userData.spots = herds.map((h) => ({ kind: h.kind, x: h.cx, z: h.cz }));

  function think(h: Herd, a: Animal, ctx: FrameContext) {
    const dt = Math.min(ctx.dt, 0.1);
    const walk = SPECIES[h.kind].walk!;
    // Nearest rider → watch.
    let watch = -1;
    let best = WATCH * WATCH;
    for (let r = 0; r < ctx.riders.length; r += 1) {
      const p = ctx.riders[r].position;
      const d2 = (p.x - a.x) ** 2 + (p.z - a.z) ** 2;
      if (d2 < best) {
        best = d2;
        watch = r;
      }
    }
    a.timer -= dt;
    let wantHeadDown = 0;
    let wantHeadYaw = 0;
    let wantGait = 0;
    if (watch >= 0) {
      const p = ctx.riders[watch].position;
      const to = Math.atan2(p.x - a.x, p.z - a.z);
      let rel = angleDelta(a.yaw, to);
      if (Math.abs(rel) > 1.1) {
        a.yaw += Math.sign(rel) * Math.min(Math.abs(rel) - 1.1, 0.9 * dt);
        rel = angleDelta(a.yaw, to);
        a.dirty = true;
      }
      wantHeadYaw = Math.max(-1.1, Math.min(1.1, rel));
      if (a.state === 1) a.state = 2;
    } else if (a.state === 0) {
      wantHeadDown = HEAD_DOWN[h.kind];
      if (a.timer <= 0) {
        // Pick a new spot to wander to.
        for (let t = 0; t < 4; t += 1) {
          const ang = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * h.radius;
          const x = h.cx + Math.cos(ang) * r;
          const z = h.cz + Math.sin(ang) * r;
          if (h.ok(x, z)) {
            a.tx = x;
            a.tz = z;
            a.state = 1;
            break;
          }
        }
        a.timer = 4 + Math.random() * 10;
      }
    } else if (a.state === 1) {
      const dx = a.tx - a.x;
      const dz = a.tz - a.z;
      const dist = Math.hypot(dx, dz);
      wantHeadDown = 0.25;
      if (dist < 0.4 || a.timer <= 0) {
        a.state = Math.random() < 0.25 ? 2 : 0;
        a.timer = 5 + Math.random() * 10;
      } else {
        const rel = angleDelta(a.yaw, Math.atan2(dx, dz));
        a.yaw += Math.sign(rel) * Math.min(Math.abs(rel), 1.2 * dt);
        const facing = Math.max(0, Math.cos(rel));
        const v = walk.speed * a.scale * facing * facing;
        a.x += Math.sin(a.yaw) * v * dt;
        a.z += Math.cos(a.yaw) * v * dt;
        a.phase += v * dt * walk.stride;
        wantGait = facing > 0.2 ? 1 : 0.4;
        if (wantGait < 1) a.phase += dt * 2;
        a.dirty = true;
      }
    } else {
      // Idle: look around.
      if (a.timer <= 0) {
        a.state = 0;
        a.timer = 6 + Math.random() * 10;
      }
      if (Math.random() < dt * 0.5) a.idleYaw = (Math.random() - 0.5) * 1.8;
      wantHeadYaw = a.idleYaw;
    }
    const k = 1 - Math.exp(-4 * dt);
    a.headDown += (wantHeadDown - a.headDown) * k;
    a.headYaw += (wantHeadYaw - a.headYaw) * k;
    a.gait += (wantGait - a.gait) * (1 - Math.exp(-6 * dt));
    if (a.dirty) {
      standOnGround(a.m, world, a.x, a.z, a.yaw, a.scale, h.kind === "goat" ? 0.7 : 0.5);
      a.dirty = false;
    }
  }

  return {
    name: "fauna-herds",
    object: group,
    update(ctx) {
      rigClock.value = ctx.time;
      const cam = ctx.cameraPosition;
      for (const r of Object.values(rigs)) r.begin();
      for (const h of herds) {
        const d2 = (cam.x - h.cx) ** 2 + (cam.z - h.cz) ** 2;
        if (d2 > DRAW * DRAW) continue;
        const rig = rigs[h.kind];
        for (const a of h.animals) {
          if (d2 < CULL * CULL) think(h, a, ctx);
          rig.push(a.m, a.phase, a.gait, a.headDown, a.headYaw, a.seed, 0, a.color);
        }
      }
      for (const r of Object.values(rigs)) r.end();
    },
    dispose() {
      for (const r of Object.values(rigs)) {
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
      }
    },
  };
}
