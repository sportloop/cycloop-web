import * as THREE from "three";
import { clamp, damp, loopDelta, smoothstep, wrap } from "../../core/math";
import type { RouteSample } from "../../core/route";
import { routePos } from "../../core/types";
import type { World } from "../../world/island";
import type { FrameContext, WorldSystem } from "../systems";
import { createFanFlagTexture } from "../textures";
import { toonMaterial, toonVertexColors } from "../toon";
import { bridgeDeckAt } from "../../world/bridgeDeck";
import { hype } from "./shared";
import { walkableOf } from "../walkable";
import type { EventLayout } from "./layout";
import { BODY, Bottom, Hair, Hat, Item, PART, PART_COUNT, PersonBuilder, SLOT, Top, buildPerson, posePerson, restPose, styleHas, type ArmPose, type PersonPose } from "./person";
import { mat } from "../rider/body";

/**
 * Tour-de-France style superfans on the KOM: a devil with a trident and a fan
 * with a giant polka-dot flag. They wait at the roadside, sprint alongside
 * the focus rider for a few seconds, then jog back to their spot. Same body
 * as the crowd (`person.ts`), as one rigidly skinned mesh per fan (like the
 * riders) posed in JS: two rigs, so per-frame JS is fine. All motion is
 * damped (speed, facing, gait blend, cheer), so nothing snaps.
 */

type Kind = "devil" | "flag";

const PALETTES: Record<Kind, Partial<Record<number, string>>> = {
  devil: {
    [SLOT.Skin]: "#f3c39c",
    [SLOT.Shirt]: "#d90429",
    [SLOT.SleeveTop]: "#d90429",
    [SLOT.SleeveLong]: "#d90429",
    [SLOT.Front]: "#d90429",
    [SLOT.Pants]: "#b10322",
    [SLOT.ThighLow]: "#b10322",
    [SLOT.Shin]: "#b10322",
    [SLOT.Hair]: "#1d1a22",
    [SLOT.Accent]: "#8d0801",
    [SLOT.Shoe]: "#16161c",
    [SLOT.Sole]: "#e5e7eb",
  },
  flag: {
    [SLOT.Skin]: "#c68e67",
    [SLOT.Shirt]: "#ffffff",
    [SLOT.SleeveTop]: "#ffffff",
    [SLOT.SleeveLong]: "#c68e67",
    [SLOT.Front]: "#ffffff",
    [SLOT.Pants]: "#e63946",
    [SLOT.ThighLow]: "#c68e67",
    [SLOT.Shin]: "#c68e67",
    [SLOT.Hair]: "#ffd60a",
    [SLOT.Accent]: "#e63946",
    [SLOT.Shoe]: "#f8fafc",
    [SLOT.Sole]: "#1f2430",
  },
};

const STYLES = {
  devil: { hair: Hair.Short, hat: Hat.None, item: Item.None, top: Top.Hoodie, bottom: Bottom.Trousers },
  flag: { hair: Hair.Spiky, hat: Hat.None, item: Item.None, top: Top.Tee, bottom: Bottom.Shorts },
};

function fanGeometry(kind: Kind) {
  const b = new PersonBuilder((f) => styleHas(STYLES[kind], f));
  buildPerson(b, 0);
  const C = BODY.skull;
  if (kind === "devil") {
    for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.035, 0.13, 6), PART.head, SLOT.Baked, mat(s * 0.07, C.y + 0.12, C.z + 0.02, 0, 0, -0.45 * s), { color: "#f8fafc" });
    b.add(new THREE.ConeGeometry(0.03, 0.08, 5), PART.head, SLOT.Hair, mat(0, C.y - 0.11, C.z + 0.07, Math.PI + 0.45, 0, 0));
    // Trident: shaft through the right fist, prongs hang below in the rest pose (up when raised).
    const G = BODY.grip;
    b.add(new THREE.CylinderGeometry(0.018, 0.018, 1.9, 5), PART.foreR, SLOT.Baked, mat(G.x, G.y - 0.62, G.z + 0.01), { color: "#f8fafc" });
    b.add(new THREE.BoxGeometry(0.34, 0.04, 0.04), PART.foreR, SLOT.Baked, mat(G.x, G.y - 1.57, G.z + 0.01), { color: "#d90429" });
    for (const x of [-0.15, 0, 0.15]) {
      b.add(new THREE.ConeGeometry(0.03, 0.24, 4), PART.foreR, SLOT.Baked, mat(G.x + x, G.y - 1.7, G.z + 0.01, 0, 0, Math.PI), { color: "#d90429" });
    }
    // Cape: double-faced, hangs from the shoulders (its own bone flaps it).
    for (const back of [false, true]) {
      const g = new THREE.PlaneGeometry(0.56, 0.95, 1, 3);
      g.translate(0, -0.475, 0);
      if (back) g.rotateY(Math.PI);
      b.add(g, PART.cape, SLOT.Accent, mat(0, CAPE_PIVOT.y, CAPE_PIVOT.z + (back ? -0.004 : 0), 0, Math.PI, 0));
    }
  } else {
    b.add(new THREE.TorusGeometry(0.118, 0.016, 4, 14), PART.head, SLOT.Accent, mat(0, C.y + 0.045, C.z - 0.01, Math.PI / 2 + 0.2, 0, 0, 0.96, 1.04, 1));
  }
  const g = b.geometry();
  const rig = g.getAttribute("aRig");
  const col = g.getAttribute("color");
  const pal = PALETTES[kind];
  const skin = new THREE.Color(pal[SLOT.Skin]);
  const c = new THREE.Color();
  const skinIndex = new Uint16Array(rig.count * 4);
  const skinWeight = new Float32Array(rig.count * 4);
  for (let i = 0; i < rig.count; i += 1) {
    const slot = rig.getX(i);
    skinIndex[i * 4] = rig.getY(i);
    skinWeight[i * 4] = 1;
    if (slot === SLOT.Baked) continue;
    if (slot === SLOT.Blush) c.copy(skin).lerp(new THREE.Color("#ff7a8a"), 0.28);
    else if (slot === SLOT.SkinShade) c.copy(skin).multiplyScalar(0.86);
    else c.set(pal[slot] ?? "#ff00ff");
    col.setXYZ(i, c.r, c.g, c.b);
  }
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndex, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeight, 4));
  g.deleteAttribute("aRig");
  return g;
}

const CAPE_PIVOT = new THREE.Vector3(0, BODY.shoulder.y + 0.02, -0.13);

let fanMaterial: THREE.MeshToonMaterial | null = null;

export type Superfan = {
  root: THREE.Group;
  /** Advance the pose. `excite` 0..1+, `speed` signed ground speed (m/s). */
  animate(t: number, dt: number, excite: number, speed?: number): void;
};

const lerp = THREE.MathUtils.lerp;
const lerpArm = (a: ArmPose, b: ArmPose, k: number): ArmPose => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k), lerp(a[3], b[3], k)];
const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Run cycle. One cycle = a left and a right step. The phase is integrated
// (never `time * rate`), so cadence changes never make limbs jump. Feet are
// placed in the ground plane and the legs solved with two-bone IK: during
// stance a foot moves back under the body at exactly the ground speed (no
// skating), so stride length = speed / cadence.
// ---------------------------------------------------------------------------

/** Cycles per second for a ground speed (jog ~1.25 Hz .. sprint ~1.75 Hz). */
const cadence = (v: number) => Math.min(1.75, 1.1 + 0.08 * v);
/** Share of the cycle each foot is on the ground (walk-like when slow, flight phase when fast). */
const dutyFor = (v: number) => clamp(0.6 - 0.075 * v, 0.22, 0.6);
/** Longest ground contact the leg can sweep (m). */
const MAX_CONTACT = 0.62;
const T_LEN = BODY.thigh;
const S_LEN = BODY.shin;
const REACH = T_LEN + S_LEN - 0.004;

/**
 * Two-bone leg IK in the sagittal plane: ankle at (z, y) relative to the hip
 * joint (y up, z forward, root frame). Returns [forward swing, knee bend]
 * relative to a torso leaning forward by `lean`.
 */
function legIK(z: number, y: number, lean: number, out: [number, number]) {
  const D = clamp(Math.hypot(z, y), 0.3, REACH);
  const a = Math.atan2(z, -y);
  const b = Math.acos(clamp((T_LEN * T_LEN + D * D - S_LEN * S_LEN) / (2 * T_LEN * D), -1, 1));
  const knee = Math.acos(clamp((T_LEN * T_LEN + S_LEN * S_LEN - D * D) / (2 * T_LEN * S_LEN), -1, 1));
  out[0] = a + b + lean;
  out[1] = Math.PI - knee;
  return out;
}

type Gait = {
  /** Cycle phase 0..1 (left foot touches down at 0). */
  phase: number;
  /** 0 = standing .. 1 = full running gait. */
  gait: number;
  /** Smoothed ground speed / acceleration. */
  v: number;
  acc: number;
};

/** Ankle target for a leg at cycle phase `u` (root frame, relative to the hip joint at height `hip`). */
function foot(u: number, g: Gait, contact: number, duty: number, hip: number, out: { z: number; y: number }) {
  const ground = BODY.ankleY - hip;
  if (u < duty) {
    // Stance: planted, sliding back under the body at ground speed.
    const s = u / duty;
    out.z = contact * (0.5 - s) + 0.04 * g.gait;
    // Heel peels off towards toe-off (the toes stay put).
    out.y = ground + 0.07 * g.gait * smoothstep(0.55, 1, s);
  } else {
    // Swing: heel kicks up behind, knee drives through, foot reaches forward.
    const s = (u - duty) / (1 - duty);
    const lift = g.gait * Math.min(0.42, 0.1 + 0.05 * g.v);
    const kick = g.gait * Math.min(0.14, 0.03 * g.v);
    const e = s * s * (3 - 2 * s);
    out.z = -contact * 0.5 + contact * e + 0.04 * g.gait - kick * Math.sin(Math.PI * s) * (1 - s) * 2;
    out.y = ground + lift * Math.sin(Math.PI * Math.pow(s, 0.8));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Arm IK (flag fan's hands stay on the pole): damped least squares on the
// four arm angles, warm-started from last frame's solution so it is smooth.
// ---------------------------------------------------------------------------

const ik = { m: new THREE.Matrix4(), r: new THREE.Matrix4(), v: new THREE.Vector3(), e: new THREE.Vector3(), h: new THREE.Vector3() };
const GRIP_DROP = BODY.upper + BODY.fore + 0.05;

/** Hand (grip) position for an arm pose, rest model space (torso unposed). */
function handAt(side: number, a: ArmPose, out: THREE.Vector3) {
  const S = BODY.shoulder;
  const { m, r } = ik;
  m.makeRotationX(-a[0]).multiply(r.makeRotationZ(side * a[1])).multiply(r.makeRotationY(-side * a[2]));
  // Forearm (elbow -> grip), bent at the elbow, then the upper arm.
  out.set(0, -(GRIP_DROP - BODY.upper), 0).applyMatrix4(r.makeRotationX(-a[3]));
  out.y -= BODY.upper;
  out.applyMatrix4(m);
  return out.add(ik.v.set(side * S.x, S.y, S.z));
}

const J = [0, 0, 0, 0].map(() => new THREE.Vector3());
const W = new THREE.Vector3();
const A = new THREE.Matrix3();
const LIMITS: [number, number][] = [
  [-1, 3.2],
  [-0.6, 3],
  [-1, 1.6],
  [0.05, 2.5],
];

function solveArm(side: number, target: THREE.Vector3, a: ArmPose) {
  const h = ik.h;
  const e = ik.e;
  for (let it = 0; it < 6; it += 1) {
    handAt(side, a, h);
    e.subVectors(target, h);
    if (e.lengthSq() < 1e-6) break;
    for (let k = 0; k < 4; k += 1) {
      const keep = a[k];
      a[k] += 1e-3;
      handAt(side, a, J[k]).sub(h).multiplyScalar(1e3);
      a[k] = keep;
    }
    // (J Jᵀ + λ²I)⁻¹ e, then Δ = Jᵀ · that.
    const l2 = 0.01;
    const el = (i: number, j: number) => J.reduce((acc, c) => acc + c.getComponent(i) * c.getComponent(j), 0) + (i === j ? l2 : 0);
    A.set(el(0, 0), el(0, 1), el(0, 2), el(1, 0), el(1, 1), el(1, 2), el(2, 0), el(2, 1), el(2, 2)).invert();
    W.copy(e).applyMatrix3(A);
    for (let k = 0; k < 4; k += 1) a[k] = clamp(a[k] + J[k].dot(W), LIMITS[k][0], LIMITS[k][1]);
  }
  return a;
}

/** Flag pole pivot (between the hands) on the torso, and where each hand grips it. */
const POLE_PIVOT = new THREE.Vector3(0, 1.55, 0.3);
const GRIP_L = 0.22;
const GRIP_R = -0.2;

export function buildSuperfan(kind: Kind): Superfan {
  const root = new THREE.Group();
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < PART_COUNT; i += 1) {
    const bone = new THREE.Bone();
    bone.matrixAutoUpdate = false;
    bones.push(bone);
    root.add(bone);
  }
  fanMaterial ??= toonVertexColors({ thickness: 0.003 });
  const mesh = new THREE.SkinnedMesh(fanGeometry(kind), fanMaterial);
  mesh.castShadow = true;
  mesh.bind(
    new THREE.Skeleton(
      bones,
      bones.map(() => new THREE.Matrix4())
    ),
    new THREE.Matrix4()
  );
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.2, 0), 2.6);
  root.add(mesh);

  // Flag fan: pole + textured flag carried on the torso bone, swung in JS.
  let pole: THREE.Group | null = null;
  let flag: THREE.Mesh | null = null;
  if (kind === "flag") {
    pole = new THREE.Group();
    pole.position.copy(POLE_PIVOT);
    pole.add(Object.assign(new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 2.6, 6), toonMaterial({ color: "#7a5230" }, { thickness: 0.003 })), { castShadow: true }).translateY(0.38));
    const tex = typeof document !== "undefined" ? createFanFlagTexture("polka") : null;
    const flagMat = toonMaterial(tex ? { map: tex, side: THREE.DoubleSide } : { color: "#ffeeee", side: THREE.DoubleSide }, { thickness: 0.003 });
    flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.0, 10, 4), flagMat);
    flag.geometry.translate(0.8, 0, 0);
    flag.position.set(0.02, 1.18, 0);
    flag.castShadow = true;
    flag.userData.rest = (flag.geometry.attributes.position.array as Float32Array).slice();
    pole.add(flag);
    bones[PART.torso].add(pole);
  }

  const pose: PersonPose = restPose();
  const mats = bones.map(() => new THREE.Matrix4());
  const cape = new THREE.Matrix4();
  const g: Gait = { phase: 0, gait: 0, v: 0, acc: 0 };
  /** Integrated clocks: cheer jabs, idle hops, flag swing. */
  const clock = { jab: 0, hop: 0, wave: 0, cheer: 0 };
  const fL = { z: 0, y: 0 };
  const fR = { z: 0, y: 0 };
  const legL: [number, number] = [0, 0];
  const legR: [number, number] = [0, 0];
  const handL: ArmPose = [2.1, -0.2, 0, 0.5];
  const handR: ArmPose = [1.4, -0.2, 0, 0.6];
  const grip = new THREE.Vector3();

  return {
    root,
    animate(t, dt, excite, speed = 0) {
      dt = Math.min(dt, 0.1);
      // --- gait state ------------------------------------------------------
      const v0 = g.v;
      g.v += (Math.abs(speed) - g.v) * damp(12, dt);
      if (dt > 0) g.acc += ((g.v - v0) / dt - g.acc) * damp(4, dt);
      g.gait += (smoothstep(0.12, 1.1, g.v) - g.gait) * damp(6, dt);
      const f = cadence(g.v);
      g.phase = (g.phase + dt * f) % 1;
      const contact = Math.min((g.v * dutyFor(g.v)) / f, MAX_CONTACT);
      const duty = g.v > 0.05 ? clamp((contact * f) / g.v, 0.15, 0.65) : 0.6;
      const run = g.gait;
      clock.cheer += (Math.min(1, excite) - clock.cheer) * damp(2, dt);
      const still = (1 - run) * clock.cheer;
      clock.jab += dt * TAU * 1.25;
      clock.hop += dt * 5.2;
      clock.wave += dt * (2.2 - 0.9 * run);

      // --- pelvis: running bob (low at mid-stance) or hopping on the spot ---
      const uL = g.phase;
      const uR = (g.phase + 0.5) % 1;
      const stanceDip = (u: number) => (u < duty ? Math.sin((Math.PI * u) / duty) : 0);
      const reachDrop = BODY.hipY - BODY.ankleY - Math.sqrt(Math.max(0, (REACH - 0.02) ** 2 - (contact * 0.5) ** 2));
      const bob = run * (0.025 + 0.003 * Math.min(g.v, 8));
      const dip = Math.max(0, -Math.sin(clock.hop)) * still;
      const air = Math.max(0, Math.sin(clock.hop)) * 0.17 * still;
      const hipY = BODY.hipY - Math.max(0.01, reachDrop) * run - bob * Math.max(stanceDip(uL), stanceDip(uR)) - dip * 0.1 + air;

      // --- torso: forward lean with speed + acceleration, small counter-rotation
      const lean = run * (0.13 + 0.025 * Math.min(g.v, 8) + clamp(g.acc * 0.035, -0.1, 0.12)) + 0.06 * still;
      const swingL = Math.cos(TAU * (uL - 0.47)); // +1: left arm forward (right leg forward)
      pose.torso = [-0.06 * run * swingL, lean, 0.02 * run * Math.sin(TAU * uL)];
      pose.pelvis.set(0, hipY - BODY.hipY, 0);
      pose.head = [0.25 * Math.sin(t * 0.4) * (1 - run), -0.8 * lean + 0.03 * run * Math.sin(TAU * 2 * uL)];

      // --- legs: feet in the ground plane, two-bone IK ------------------------
      foot(uL, g, contact, duty, hipY, fL);
      foot(uR, g, contact, duty, hipY, fR);
      // Airborne hop: feet leave the ground with the body.
      fL.y += air;
      fR.y += air;
      pose.legL = legIK(fL.z, fL.y, lean, legL);
      pose.legR = legIK(fR.z, fR.y, lean, legR);

      // --- arms ------------------------------------------------------------
      const armAmp = Math.min(0.75, 0.38 + 0.05 * g.v);
      const pump = (k: number): ArmPose => [0.05 + armAmp * k, 0.13, 0.35, 1.45 + 0.3 * k];
      if (kind === "devil") {
        // Trident held aloft: steady when running (a gentle, stride-locked sway), jabbed when cheering.
        const jab = Math.sin(clock.jab) * clock.cheer;
        const idle: ArmPose = [0.3, 2.5 + 0.14 * jab, 0.1, 0.3 + 0.18 * jab];
        const carry: ArmPose = [0.45 + 0.05 * swingL, 2.3, 0.1, 0.35];
        pose.armR = lerpArm(idle, carry, run);
        const cheerL: ArmPose = [0.3, 2.4 + 0.15 * Math.sin(clock.jab * 0.8 + 1), 0.2, 0.4];
        pose.armL = lerpArm(lerpArm([0.1, 0.15, 0.3, 0.4], cheerL, clock.cheer), pump(swingL), run);
      } else {
        // Both hands on the pole; the swing calms down while running.
        const swing = Math.sin(clock.wave) * (0.55 - 0.3 * run) * (0.6 + 0.4 * clock.cheer) + 0.05 * run * swingL;
        if (pole) pole.rotation.z = swing;
        const c = Math.cos(swing);
        const sn = Math.sin(swing);
        grip.set(-GRIP_L * sn, GRIP_L * c, 0).add(POLE_PIVOT);
        pose.armL = solveArm(1, grip, handL);
        grip.set(-GRIP_R * sn, GRIP_R * c, 0).add(POLE_PIVOT);
        pose.armR = solveArm(-1, grip, handR);
        if (flag) waveFlag(flag, t, 1 + 0.4 * run);
      }
      posePerson(pose, mats);
      if (kind === "devil") {
        const flap = 0.15 + run * (0.45 + 0.04 * Math.min(g.v, 8) + Math.sin(TAU * 2 * uL) * 0.08) + Math.sin(t * 2) * 0.06 * (1 - run);
        cape.makeRotationX(flap); // positive: the free edge lifts backwards
        const P = CAPE_PIVOT;
        const tP = P.clone().applyMatrix4(cape);
        cape.setPosition(P.x - tP.x, P.y - tP.y, P.z - tP.z);
        mats[PART.cape].multiply(cape);
      }
      for (let i = 0; i < PART_COUNT; i += 1) {
        bones[i].matrix.copy(mats[i]);
        bones[i].matrixWorldNeedsUpdate = true;
      }
    },
  };
}

type Fan = {
  kind: Kind;
  fan: Superfan;
  home: number;
  side: 1 | -1;
  homeLat: number;
  d: number;
  lat: number;
  speed: number;
  yaw: number;
  mode: "idle" | "run" | "slow" | "cheer" | "return";
  timer: number;
  cooldown: number;
  lead: number;
};

const s: RouteSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
const probe: RouteSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
/** Max ground acceleration (m/s²): starts and stops ramp instead of snapping. */
const ACCEL = 5;

export function createSuperfanSystem(world: World, layout: EventLayout): WorldSystem | null {
  if (!layout.kom) return null;
  const route = layout.route;
  const L = route.length;
  const root = new THREE.Group();
  root.name = "event-superfans";
  const E = layout.kom.end;
  const S = layout.kom.start;
  // On the steep part below the summit (still on the climb when it's a short one).
  const fans: Fan[] = [
    { kind: "devil" as const, home: Math.max(E - 560, S + (E - S) * 0.35), side: 1 as const, lead: 1.4 },
    { kind: "flag" as const, home: Math.max(E - 470, S + (E - S) * 0.5), side: -1 as const, lead: 2.6 },
  ].map((f) => ({
    ...f,
    fan: buildSuperfan(f.kind),
    home: wrap(f.home, L),
    homeLat: route.halfWidthAt(f.home) + 1.4,
    d: wrap(f.home, L),
    lat: route.halfWidthAt(f.home) + 1.4,
    speed: 0,
    yaw: 0,
    mode: "idle" as Fan["mode"],
    timer: 0,
    cooldown: 0,
  }));
  root.userData.fans = fans; // debug handle (dev page)
  for (const f of fans) root.add(f.fan.root);

  const walk = walkableOf(world);
  const place = (f: Fan, dt: number) => {
    route.sample(f.d, s);
    const lat = f.lat * f.side;
    const x = s.x - s.tz * lat;
    const z = s.z + s.tx * lat;
    const onRoad = Math.abs(lat) < route.halfWidthAt(f.d) + 0.3;
    // Beside a bridge deck: on its footway (not the water below).
    const deck = onRoad ? null : bridgeDeckAt(world, route.id, f.d);
    const y = onRoad ? s.y + 0.06 : deck ? s.y + (deck.footway?.top ?? 0.06) : walk.floorAt(x, z, 0.2);
    const r = f.fan.root;
    // Ease the height too (kerb / verge steps).
    r.position.set(x, dt > 0 ? r.position.y + (y - r.position.y) * damp(12, dt) : y, z);
    const heading = Math.atan2(s.tx, s.tz);
    let yaw: number;
    if (f.speed > 0.25) yaw = heading;
    else if (f.speed < -0.25) yaw = heading + Math.PI;
    else yaw = Math.atan2(s.tz * f.side - s.tx * 0.5, -s.tx * f.side - s.tz * 0.5); // face road / oncoming riders
    let dy = yaw - f.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    f.yaw += dt > 0 ? dy * damp(5, dt) : dy;
    r.rotation.y = f.yaw;
  };
  fans.forEach((f) => place(f, 0));

  const approach = (f: Fan, want: number, dt: number) => {
    const dv = (want - f.speed) * damp(3, dt);
    f.speed += clamp(dv, -ACCEL * dt, ACCEL * dt);
  };

  return {
    name: "event-superfans",
    object: root,
    update(ctx: FrameContext) {
      const dt = Math.min(ctx.dt, 0.1);
      const cam = ctx.cameraPosition;
      for (const f of fans) {
        const p = f.fan.root.position;
        const visible = (p.x - cam.x) ** 2 + (p.z - cam.z) ** 2 < 260 * 260;
        f.fan.root.visible = visible;
        if (!visible && f.mode === "idle") continue;
        // React to the followed rider riding past here this way, on whichever route (the
        // same road on another route maps onto this one; the other direction doesn't count).
        let focus: FrameContext["focus"] = null;
        let fd = -1e9;
        if (ctx.focus) {
          const st = ctx.focus.state;
          const at = st.routeId === route.id ? wrap(routePos(st), L) : world.project(st.routeId, routePos(st), route.id, f.home);
          if (at !== null) {
            route.sample(at, probe);
            if (Math.sin(ctx.focus.heading) * probe.tx + Math.cos(ctx.focus.heading) * probe.tz > 0.3) {
              focus = ctx.focus;
              fd = at;
            }
          }
        }
        const rel = focus ? loopDelta(f.home, fd, L) : -1e9;
        f.cooldown = Math.max(0, f.cooldown - dt);
        f.timer += dt;
        let targetLat = f.homeLat;
        switch (f.mode) {
          case "idle":
            approach(f, 0, dt);
            if (focus && f.cooldown <= 0 && rel > -6 && rel < 1 && focus.state.speed > 1) {
              f.mode = "run";
              f.timer = 0;
            }
            break;
          case "run": {
            const gap = focus ? loopDelta(f.d, fd + f.lead, L) : 0;
            approach(f, focus ? clamp(focus.state.speed + gap * 1.2, 0, 11) : 0, dt);
            if (focus) targetLat = clamp(Math.abs(focus.state.lateral * f.side - 1.6), 1.6, route.halfWidthAt(f.d) - 0.5);
            if (focus && focus.state.lateral * f.side > 1.2) targetLat = route.halfWidthAt(f.d) - 0.4;
            if (f.timer > (f.kind === "devil" ? 4.5 : 3.8) || Math.abs(gap) > 25) {
              f.mode = "slow";
              f.timer = 0;
            }
            break;
          }
          case "slow":
            approach(f, 0, dt);
            if (Math.abs(f.speed) < 0.2) {
              f.mode = "cheer";
              f.timer = 0;
            }
            break;
          case "cheer":
            approach(f, 0, dt);
            if (f.timer > 2.2) {
              f.mode = "return";
              f.timer = 0;
            }
            break;
          case "return": {
            const back = loopDelta(f.d, f.home, L);
            approach(f, Math.sign(back) * Math.min(1.8, Math.abs(back) * 0.8), dt);
            if (Math.abs(back) < 0.15 && Math.abs(f.speed) < 0.2) {
              f.mode = "idle";
              f.cooldown = 8;
            }
            break;
          }
        }
        f.d = wrap(f.d + f.speed * dt, L);
        f.lat += (targetLat - f.lat) * damp(f.mode === "run" ? 2.2 : 1.2, dt);
        place(f, dt);
        const near = focus ? 1 - clamp((Math.abs(rel) - 15) / 40, 0, 1) : 0;
        const excite = f.mode === "cheer" || f.mode === "slow" ? 1 : Math.max(0.35 * near + 0.25, hype.value);
        f.fan.animate(ctx.time, dt, excite, f.speed);
      }
    },
  };
}

function waveFlag(flag: THREE.Mesh, t: number, strength: number) {
  const pos = flag.geometry.attributes.position as THREE.BufferAttribute;
  const rest = flag.userData.rest as Float32Array;
  const arr = pos.array as Float32Array;
  for (let i = 0; i < pos.count; i += 1) {
    const x = rest[i * 3];
    const k = x / 1.6;
    arr[i * 3 + 2] = Math.sin(t * 7 - x * 3.2) * 0.22 * k * strength;
    arr[i * 3 + 1] = rest[i * 3 + 1] - k * k * 0.15;
  }
  pos.needsUpdate = true;
  flag.geometry.computeVertexNormals();
}
