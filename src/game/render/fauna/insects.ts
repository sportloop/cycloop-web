import * as THREE from "three";
import { createRng } from "../../core/math";
import { SEA_LEVEL, naturalHeight } from "../../world/island";
import { isOnTrafficCorridor } from "../../world/traffic";
import type { SystemInit, WorldSystem } from "../systems";
import { hash1, inVillage, isVerge, lateral, seaSide, spotsNearRoad } from "./places";
import { rigClock } from "./rig";
import { createSpeciesMesh } from "./species";

/**
 * Butterflies fluttering over the verges and flower meadows; dragonflies
 * darting and hovering along the water's edge. Only clusters near the camera
 * are animated; the rest are hidden.
 */

const CULL = 130;
const PER_BUTTERFLY_SPOT = 3;
const PER_DRAGON_SPOT = 2;
const BUTTERFLY_COLORS = ["#ffd23f", "#ff8a3d", "#5aa9ff", "#ffffff", "#ff6fb5", "#b98cff"];

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, "YXZ");
const _s = new THREE.Vector3();

type Anchor = { x: number; y: number; z: number; first: number; n: number };

export function createInsects(init: SystemInit): WorldSystem {
  const world = init.world;
  const rng = createRng(777);
  const group = new THREE.Group();
  group.name = "fauna-insects";

  // Butterflies: verge spots outside the village, below the treeline.
  const bSpots = spotsNearRoad(
    world,
    rng,
    40,
    5.5,
    13,
    (x, z, d) => !inVillage(world, d) && naturalHeight(x, z) < 80 && isVerge(world, x, z),
    60
  );
  // Dragonflies: where the land meets the water near the road.
  const dSpots: { x: number; z: number }[] = [];
  for (let d = 0; d < world.route.length && dSpots.length < 14; d += 37) {
    const side = seaSide(world, d);
    let prev = naturalHeight(lateral(world, d, 6 * side).x, lateral(world, d, 6 * side).z);
    for (let o = 8; o < 70; o += 2) {
      const p = lateral(world, d, o * side);
      const h = naturalHeight(p.x, p.z);
      if (prev > SEA_LEVEL + 0.4 && h <= SEA_LEVEL + 0.4) {
        if (!isOnTrafficCorridor(p.x, p.z, 4) && dSpots.every((s) => (s.x - p.x) ** 2 + (s.z - p.z) ** 2 > 140 * 140)) dSpots.push(p);
        break;
      }
      prev = h;
    }
  }

  const butterflies = createSpeciesMesh("butterfly", Math.max(1, bSpots.length * PER_BUTTERFLY_SPOT));
  const dragonflies = createSpeciesMesh("dragonfly", Math.max(1, dSpots.length * PER_DRAGON_SPOT));
  group.add(butterflies.mesh, dragonflies.mesh);

  const color = new THREE.Color();
  const bAnchors: Anchor[] = bSpots.map((s, k) => ({ x: s.x, z: s.z, y: world.heightAt(s.x, s.z), first: k * PER_BUTTERFLY_SPOT, n: PER_BUTTERFLY_SPOT }));
  const dAnchors: Anchor[] = dSpots.map((s, k) => ({ x: s.x, z: s.z, y: Math.max(SEA_LEVEL, naturalHeight(s.x, s.z)), first: k * PER_DRAGON_SPOT, n: PER_DRAGON_SPOT }));
  const bColors = Array.from({ length: butterflies.mesh.count }, () => new THREE.Color(BUTTERFLY_COLORS[Math.floor(rng() * BUTTERFLY_COLORS.length)]));
  const dColors = Array.from({ length: dragonflies.mesh.count }, () => new THREE.Color(rng() < 0.5 ? "#ffffff" : "#9fe0ff"));
  butterflies.mesh.setColorAt(0, color);
  dragonflies.mesh.setColorAt(0, color);

  function place(x: number, y: number, z: number, yaw: number, pitch: number, roll: number, scale: number) {
    _e.set(pitch, yaw, roll);
    _q.setFromEuler(_e);
    return _m.compose(_p.set(x, y, z), _q, _s.setScalar(scale));
  }

  const bPos = (a: Anchor, j: number, t: number, out: THREE.Vector3) => {
    const s = a.first + j;
    const ph = s * 2.39;
    return out.set(
      a.x + Math.sin(t * 0.53 + ph) * 2.6 + Math.sin(t * 1.7 + ph * 2) * 0.7,
      a.y + 0.75 + Math.sin(t * 2.1 + ph) * 0.35 + Math.abs(Math.sin(t * 3.3 + ph)) * 0.25,
      a.z + Math.cos(t * 0.47 + ph * 1.3) * 2.6 + Math.cos(t * 1.9 + ph) * 0.7
    );
  };

  const dWay = (a: Anchor, j: number, k: number, out: THREE.Vector3) => {
    const s = (a.first + j) * 101 + k;
    return out.set(a.x + (hash1(s) - 0.5) * 9, a.y + 0.7 + hash1(s + 0.5) * 1.1, a.z + (hash1(s + 0.25) - 0.5) * 9);
  };
  const wa = new THREE.Vector3();
  const wb = new THREE.Vector3();

  return {
    name: "fauna-insects",
    object: group,
    update(ctx) {
      rigClock.value = ctx.time;
      const cam = ctx.cameraPosition;
      const t = ctx.time;
      const roost = ctx.env.daylight < 0.25;
      butterflies.begin();
      dragonflies.begin();
      if (!roost) {
        for (const a of bAnchors) {
          if ((cam.x - a.x) ** 2 + (cam.z - a.z) ** 2 > CULL * CULL) continue;
          for (let j = 0; j < a.n; j += 1) {
            bPos(a, j, t + 0.08, wb);
            bPos(a, j, t, wa);
            const yaw = Math.atan2(wb.x - wa.x, wb.z - wa.z);
            const i = a.first + j;
            const glide = Math.sin(t * 0.9 + i) > 0.6 ? 0.25 : 1;
            butterflies.push(place(wa.x, wa.y, wa.z, yaw, -0.25, Math.sin(t * 2 + i) * 0.2, 2.2), i * 1.7, glide, 0, 0, i * 0.13, 0, bColors[i]);
          }
        }
        for (const a of dAnchors) {
          if ((cam.x - a.x) ** 2 + (cam.z - a.z) ** 2 > CULL * CULL) continue;
          for (let j = 0; j < a.n; j += 1) {
            const i = a.first + j;
            const tt = t / 1.4 + i * 0.37;
            const k = Math.floor(tt);
            const f = tt - k;
            dWay(a, j, k, wa);
            dWay(a, j, k + 1, wb);
            const m = f < 0.6 ? 0 : (f - 0.6) / 0.4;
            const e = m * m * (3 - 2 * m);
            const yaw = Math.atan2(wb.x - wa.x, wb.z - wa.z);
            const mat = place(
              wa.x + (wb.x - wa.x) * e + Math.sin(t * 9 + i) * 0.03,
              wa.y + (wb.y - wa.y) * e + Math.sin(t * 7 + i) * 0.04,
              wa.z + (wb.z - wa.z) * e,
              yaw,
              0.05,
              0,
              2.6
            );
            dragonflies.push(mat, i, 1, 0, 0, 0, 0, dColors[i]);
          }
        }
      }
      butterflies.end();
      dragonflies.end();
    },
    dispose() {
      for (const r of [butterflies, dragonflies]) {
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
      }
    },
  };
}
