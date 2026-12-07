import * as THREE from "three";
import { createRng } from "../../core/math";
import { SEA_LEVEL, naturalHeight } from "../../world/island";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { inVillage, isMeadow, isVerge, lateral, seaSide, spotsNearRoad, summitAnchor, type Spot } from "./places";
import { rigClock, type RigMesh } from "./rig";
import { createSpeciesMesh } from "./species";

/**
 * Birds: seagull flocks circling over the harbour and coast, swallows darting
 * over meadows, a pair of eagles soaring around the summit, and flocks sitting
 * by the road that scatter when a rider comes within 12 m, then land elsewhere.
 * Purely cosmetic (local RNG is fine).
 */

type Flyer = {
  i: number;
  cx: number;
  cz: number;
  baseY: number;
  r: number;
  w: number;
  phi: number;
  alt: number;
  kind: "circle" | "dart";
  flap: number;
  px: number;
  py: number;
  pz: number;
};

type Percher = {
  i: number;
  spot: number;
  ox: number;
  oz: number;
  yaw: number;
  // flight
  flying: boolean;
  u: number;
  dur: number;
  p0: THREE.Vector3;
  c1: THREE.Vector3;
  c2: THREE.Vector3;
  p1: THREE.Vector3;
  cooldown: number;
  seed: number;
  m: THREE.Matrix4;
};

type Species = {
  rig: RigMesh;
  scale: number;
  lift: number;
  speed: number;
  flyers: Flyer[];
  perchers: Percher[];
  spots: Spot[];
  spotY: number[];
  occupied: number[];
};

const SCATTER = 12;
const FLY_CULL = 700;
const PERCH_CULL = 420;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, "YXZ");
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();

function bezier(out: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, u: number) {
  const v = 1 - u;
  const k0 = v * v * v;
  const k1 = 3 * v * v * u;
  const k2 = 3 * v * u * u;
  const k3 = u * u * u;
  return out.set(
    a.x * k0 + b.x * k1 + c.x * k2 + d.x * k3,
    a.y * k0 + b.y * k1 + c.y * k2 + d.y * k3,
    a.z * k0 + b.z * k1 + c.z * k2 + d.z * k3
  );
}

export function createBirds(init: SystemInit): WorldSystem {
  const world = init.world;
  const rng = createRng(5150);
  const group = new THREE.Group();
  group.name = "fauna-birds";

  // ---- gulls: flocks over harbour/coast + groups sitting by the harbour road.
  const gullFlocks: { d: number; out: number; n: number }[] = [
    { d: 120, out: 70, n: 7 },
    { d: 820, out: 45, n: 5 },
    { d: 1380, out: 60, n: 5 },
    { d: 5950, out: 110, n: 5 },
    { d: 6300, out: 120, n: 4 },
  ];
  const gullSpots = spotsNearRoad(
    world,
    rng,
    26,
    7,
    14,
    (x, z, d) => inVillage(world, d) && isVerge(world, x, z),
    10
  );
  // ---- small birds: meadow swallows + sparrow-ish groups on verges.
  const meadowCentres = spotsNearRoad(world, rng, 5, 20, 70, (x, z) => isMeadow(world, x, z), 400);
  const smallSpots = spotsNearRoad(
    world,
    rng,
    34,
    6,
    11,
    (x, z, d) => !inVillage(world, d) && naturalHeight(x, z) < 70 && isVerge(world, x, z),
    25
  );

  const GULL_PERCH_GROUPS = Math.min(5, gullSpots.length);
  const SMALL_PERCH_GROUPS = Math.min(8, smallSpots.length);
  const gullFlyCount = gullFlocks.reduce((s, f) => s + f.n, 0);
  const swallowFlyCount = meadowCentres.length * 6;

  const gull = makeSpecies("gull", gullFlyCount + GULL_PERCH_GROUPS * 3, 1.25, 0.31, 9, gullSpots);
  const small = makeSpecies("swallow", swallowFlyCount + SMALL_PERCH_GROUPS * 3, 1.6, 0.16, 11, smallSpots);
  const eagle = makeSpecies("eagle", 2, 1.7, 0, 12, []);

  function makeSpecies(id: "gull" | "swallow" | "eagle", count: number, scale: number, lift: number, speed: number, spots: Spot[]): Species {
    const rig = createSpeciesMesh(id, Math.max(1, count));
    group.add(rig.mesh);
    return {
      rig,
      scale,
      lift,
      speed,
      flyers: [],
      perchers: [],
      spots,
      spotY: spots.map((s) => world.heightAt(s.x, s.z)),
      occupied: spots.map(() => 0),
    };
  }

  let next = 0;
  for (const f of gullFlocks) {
    const side = seaSide(world, f.d);
    // Over the water: first wet point seaward, then `out` metres further out.
    let o = 10;
    while (o < 300 && naturalHeight(lateral(world, f.d, o * side).x, lateral(world, f.d, o * side).z) > SEA_LEVEL - 0.5) o += 5;
    const c = lateral(world, f.d, (o + f.out * 0.25) * side);
    const baseY = Math.max(SEA_LEVEL, naturalHeight(c.x, c.z));
    for (let k = 0; k < f.n; k += 1) gull.flyers.push(flyer(next++, c.x, c.z, baseY, 22 + rng() * 30, 0.16 + rng() * 0.12, 12 + rng() * 16, "circle"));
  }
  next = 0;
  for (const c of meadowCentres) {
    const baseY = naturalHeight(c.x, c.z);
    for (let k = 0; k < 6; k += 1) small.flyers.push(flyer(next++, c.x, c.z, baseY, 12 + rng() * 12, 0.5 + rng() * 0.4, 2.5 + rng() * 2.5, "dart"));
  }
  const summit = summitAnchor(world);
  group.userData.debug = { summit, gullSpots, smallSpots };
  eagle.flyers.push(flyer(0, summit.x, summit.z, summit.y, 70, 0.09, 38, "circle"));
  eagle.flyers.push(flyer(1, summit.x + 20, summit.z - 10, summit.y, 100, 0.075, 50, "circle"));

  function flyer(i: number, cx: number, cz: number, baseY: number, r: number, w: number, alt: number, kind: Flyer["kind"]): Flyer {
    return { i, cx, cz, baseY, r, w: w * (rng() < 0.3 ? -1 : 1), phi: rng() * Math.PI * 2, alt, kind, flap: 1, px: cx, py: baseY + alt, pz: cz };
  }

  function seedPerchers(sp: Species, groups: number) {
    let i = sp.flyers.length;
    const used = new Set<number>();
    for (let g = 0; g < groups; g += 1) {
      let spot = Math.floor(rng() * sp.spots.length);
      while (used.has(spot)) spot = (spot + 1) % sp.spots.length;
      used.add(spot);
      for (let k = 0; k < 3; k += 1) {
        sp.occupied[spot] += 1;
        sp.perchers.push({
          i: i++,
          spot,
          ox: (rng() - 0.5) * 2.4,
          oz: (rng() - 0.5) * 2.4,
          yaw: rng() * Math.PI * 2,
          flying: false,
          u: 0,
          dur: 1,
          p0: new THREE.Vector3(),
          c1: new THREE.Vector3(),
          c2: new THREE.Vector3(),
          p1: new THREE.Vector3(),
          cooldown: 0,
          seed: rng(),
          m: new THREE.Matrix4(),
        });
      }
    }
  }
  seedPerchers(gull, GULL_PERCH_GROUPS);
  seedPerchers(small, SMALL_PERCH_GROUPS);
  group.userData.debug.perched = () => [gull, small].map((sp) => sp.perchers.map((p) => ({ ...sp.spots[p.spot], flying: p.flying })));

  for (const sp of [gull, small, eagle]) for (const p of sp.perchers) placePerched(sp, p);

  function placePerched(sp: Species, p: Percher) {
    const s = sp.spots[p.spot];
    _p.set(s.x + p.ox, sp.spotY[p.spot] + sp.lift, s.z + p.oz);
    _q.setFromEuler(_e.set(0, p.yaw, 0));
    p.m.compose(_p, _q, _s.setScalar(sp.scale));
  }

  function pose(sp: Species, x: number, y: number, z: number, vx: number, vy: number, vz: number, yawRate: number) {
    const h = Math.hypot(vx, vz);
    _e.set(-Math.atan2(vy, Math.max(h, 0.1)) * 0.8, Math.atan2(vx, vz), Math.max(-0.7, Math.min(0.7, -yawRate * 0.6)));
    _q.setFromEuler(_e);
    return _m.compose(_p.set(x, y, z), _q, _s.setScalar(sp.scale));
  }

  const flyPos = (f: Flyer, t: number, out: THREE.Vector3) => {
    if (f.kind === "circle") {
      const th = f.w * t + f.phi;
      const r = f.r * (1 + 0.3 * Math.sin(t * 0.21 + f.phi));
      return out.set(
        f.cx + Math.cos(th) * r + Math.sin(t * 0.13 + f.phi * 2) * 12,
        f.baseY + f.alt + Math.sin(t * 0.5 + f.phi) * 4,
        f.cz + Math.sin(th) * r
      );
    }
    const a = t * f.w + f.phi;
    return out.set(
      f.cx + Math.sin(a) * f.r + Math.sin(a * 2.3 + f.phi) * f.r * 0.35,
      f.baseY + f.alt + Math.sin(a * 1.7 + f.phi * 3) * 1.6,
      f.cz + Math.cos(a * 1.31 + f.phi * 1.7) * f.r + Math.cos(a * 2.9) * f.r * 0.25
    );
  };

  function updateFlyers(sp: Species, ctx: FrameContext, roost: boolean) {
    const cam = ctx.cameraPosition;
    const t = ctx.time;
    const dt = Math.min(ctx.dt, 0.1);
    if (roost) return;
    for (const f of sp.flyers) {
      if ((cam.x - f.cx) ** 2 + (cam.z - f.cz) ** 2 > FLY_CULL * FLY_CULL) continue;
      flyPos(f, t, _v);
      const x = _v.x;
      const y = _v.y;
      const z = _v.z;
      flyPos(f, t + 0.1, _v);
      const vx = (_v.x - x) * 10;
      const vy = (_v.y - y) * 10;
      const vz = (_v.z - z) * 10;
      flyPos(f, t + 0.2, _v);
      const yaw1 = Math.atan2(vx, vz);
      const yaw2 = Math.atan2(_v.x - x - vx * 0.1, _v.z - z - vz * 0.1);
      let dy = yaw2 - yaw1;
      if (dy > Math.PI) dy -= Math.PI * 2;
      if (dy < -Math.PI) dy += Math.PI * 2;
      // Flap in bursts, always when climbing.
      const want = vy > 0.6 || Math.sin(t * (f.kind === "dart" ? 0.9 : 0.33) + f.phi * 3) > 0.15 ? 1 : 0;
      f.flap += (want - f.flap) * (1 - Math.exp(-3 * dt));
      let ground = f.kind === "dart" ? naturalHeight(x, z) + 1.2 : -Infinity;
      if (ground < SEA_LEVEL + 1) ground = SEA_LEVEL + 1;
      sp.rig.push(pose(sp, x, Math.max(y, ground), z, vx, vy, vz, dy / 0.1), f.phi * 4, f.flap, 0, 0, f.phi);
    }
  }

  function takeOff(sp: Species, p: Percher, awayX: number, awayZ: number) {
    const s = sp.spots[p.spot];
    sp.occupied[p.spot] -= 1;
    // pick a new free spot 40–300 m away
    let best = p.spot;
    for (let t = 0; t < 12; t += 1) {
      const c = Math.floor(Math.random() * sp.spots.length);
      const o = sp.spots[c];
      const d2 = (o.x - s.x) ** 2 + (o.z - s.z) ** 2;
      if (d2 > 40 * 40 && d2 < 300 * 300 && sp.occupied[c] < 3) {
        best = c;
        break;
      }
    }
    p.spot = best;
    sp.occupied[best] += 1;
    const n = sp.spots[best];
    const y0 = sp.spotY[best];
    p.p0.set(s.x + p.ox, 0, s.z + p.oz);
    p.p0.y = world.heightAt(p.p0.x, p.p0.z) + sp.lift;
    const al = Math.hypot(awayX, awayZ) || 1;
    const jitter = (Math.random() - 0.5) * 8;
    p.c1.set(p.p0.x + (awayX / al) * 12 + jitter, p.p0.y + 7 + Math.random() * 5, p.p0.z + (awayZ / al) * 12 - jitter);
    p.ox = (Math.random() - 0.5) * 2.4;
    p.oz = (Math.random() - 0.5) * 2.4;
    p.p1.set(n.x + p.ox, y0 + sp.lift, n.z + p.oz);
    p.c2.set(p.p1.x + (p.c1.x - p.p1.x) * 0.25, p.p1.y + 10, p.p1.z + (p.c1.z - p.p1.z) * 0.25);
    const len = p.p0.distanceTo(p.c1) + p.c1.distanceTo(p.c2) + p.c2.distanceTo(p.p1);
    p.dur = len / (sp.speed * (0.85 + Math.random() * 0.3)) + 0.5;
    p.u = 0;
    p.flying = true;
    p.yaw = Math.random() * Math.PI * 2;
  }

  function updatePerchers(sp: Species, ctx: FrameContext) {
    const cam = ctx.cameraPosition;
    const dt = Math.min(ctx.dt, 0.1);
    for (const p of sp.perchers) {
      if (p.flying) {
        p.u += dt / p.dur;
        if (p.u >= 1) {
          p.flying = false;
          p.cooldown = 3;
          placePerched(sp, p);
          sp.rig.push(p.m, p.seed * 6, 0, 1, 0, p.seed);
          continue;
        }
        const u = Math.max(0, p.u);
        bezier(_v, p.p0, p.c1, p.c2, p.p1, u);
        const x = _v.x;
        const y = _v.y;
        const z = _v.z;
        bezier(_v, p.p0, p.c1, p.c2, p.p1, Math.min(1, u + 0.02));
        const fold = 1 - Math.min(1, u / 0.04) + Math.max(0, (u - 0.95) / 0.05);
        const landing = u > 0.8 ? 1 : 0.6 + 0.4 * Math.sin(u * 20);
        const k = 1 / (0.02 * p.dur);
        pose(sp, x, y, z, (_v.x - x) * k, (_v.y - y) * k * (u > 0.9 ? 0.3 : 1), (_v.z - z) * k, 0);
        sp.rig.push(_m, p.seed * 6, landing, Math.min(1, fold), 0, p.seed);
        continue;
      }
      const s = sp.spots[p.spot];
      if ((cam.x - s.x) ** 2 + (cam.z - s.z) ** 2 > PERCH_CULL * PERCH_CULL) continue;
      if (p.cooldown > 0) p.cooldown -= dt;
      // Pecking / looking around.
      const peck = Math.max(0, Math.sin(ctx.time * 2.6 + p.seed * 40)) ** 10;
      sp.rig.push(p.m, p.seed * 6, 0, 1, peck, p.seed);
      if (p.cooldown > 0) continue;
      const bx = s.x + p.ox;
      const bz = s.z + p.oz;
      for (const r of ctx.riders) {
        const dx = bx - r.position.x;
        const dz = bz - r.position.z;
        if (dx * dx + dz * dz < SCATTER * SCATTER) {
          // Scatter the whole group with small reaction delays.
          takeOff(sp, p, dx, dz);
          p.u = -Math.random() * 0.06;
          break;
        }
      }
    }
  }

  return {
    name: "fauna-birds",
    object: group,
    update(ctx) {
      rigClock.value = ctx.time;
      const roost = ctx.env.daylight < 0.2;
      for (const sp of [gull, small, eagle]) {
        sp.rig.begin();
        updateFlyers(sp, ctx, roost);
        updatePerchers(sp, ctx);
        sp.rig.end();
      }
    },
    dispose() {
      for (const sp of [gull, small, eagle]) {
        sp.rig.mesh.geometry.dispose();
        (sp.rig.mesh.material as THREE.Material).dispose();
      }
    },
  };
}
