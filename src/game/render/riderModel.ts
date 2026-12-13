import * as THREE from "three";
import type { RiderProfile, RiderState } from "../core/types";
import { BIKES, bikeForRider, colorsForRider, disposeBikeBuild } from "./bikes";
import { compactBike, type BikeSkin } from "./bikes/compact";
import type { BikeAnchors, BikeBuild, BikeCategory } from "./bikes/types";
import { BONE, DIM, createBody, crowdSlots } from "./rider/body";
import { hashString, resolveLook, type RiderLook } from "./rider/look";
import type { BikeLightMounts } from "./systems";
import { createLabelTexture } from "./textures";
import { setOutline } from "./toon";

export type RiderAction = "celebrate" | "wave" | "drink" | "look-back";

const GESTURE_DURATION: Record<RiderAction, number> = { celebrate: 2.4, wave: 1.7, drink: 3.3, "look-back": 2.1 };
const ARM_REACH = DIM.upperArm + DIM.foreArm + DIM.grip;
const LEG_REACH = DIM.thigh + DIM.shin - 0.012;
const BALL_ANGLE = Math.atan2(-DIM.ball.y, DIM.ball.z);

// Scratch (no per-frame allocations).
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, 1);
const AX_X = new THREE.Vector3();
const AX_Y = new THREE.Vector3();
const AX_Z = new THREE.Vector3();
const basisM = new THREE.Matrix4();
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const eul = new THREE.Euler();
const t0 = new THREE.Vector3();
const t1 = new THREE.Vector3();
const t2 = new THREE.Vector3();
const t3 = new THREE.Vector3();
const hipC = new THREE.Vector3();
const hipJ = new THREE.Vector3();
const pedal = new THREE.Vector3();
const ankle = new THREE.Vector3();
const knee = new THREE.Vector3();
const shoulderJ = new THREE.Vector3();
const grip = new THREE.Vector3();
const handY = new THREE.Vector3();
const handZ = new THREE.Vector3();
const pole = new THREE.Vector3();
const wrist = new THREE.Vector3();
const elbow = new THREE.Vector3();
const neck = new THREE.Vector3();
const gTmp = new THREE.Vector3();
const gY = new THREE.Vector3();
const gZ = new THREE.Vector3();
const bottleY = new THREE.Vector3();
const bottleC = new THREE.Vector3();
const mouth = new THREE.Vector3();
const cage = new THREE.Vector3();

const damp = (cur: number, target: number, k: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-k * dt));
const smooth = (a: number, b: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrapPi = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;

/** Rotate a point around the bike's tyre contact line (model Z axis through the origin). */
function rollZ(v: THREE.Vector3, roll: number) {
  if (roll === 0) return v;
  const c = Math.cos(roll);
  const s = Math.sin(roll);
  const x = v.x * c - v.y * s;
  v.y = v.x * s + v.y * c;
  v.x = x;
  return v;
}

/** Orthonormal frame with +Y along `y` and +Z as close to `zHint` as possible. */
function setFrame(bone: THREE.Object3D, origin: THREE.Vector3, y: THREE.Vector3, zHint: THREE.Vector3) {
  AX_Y.copy(y).normalize();
  AX_Z.copy(zHint).addScaledVector(AX_Y, -AX_Y.dot(zHint));
  if (AX_Z.lengthSq() < 1e-6) AX_Z.set(0, 0, 1).addScaledVector(AX_Y, -AX_Y.z);
  if (AX_Z.lengthSq() < 1e-6) AX_Z.set(0, 1, 0).addScaledVector(AX_Y, -AX_Y.y);
  AX_Z.normalize();
  AX_X.crossVectors(AX_Y, AX_Z);
  basisM.makeBasis(AX_X, AX_Y, AX_Z);
  bone.quaternion.setFromRotationMatrix(basisM);
  bone.position.copy(origin);
  bone.scale.set(1, 1, 1);
}

/** Two-bone IK: writes the joint into `mid` and the reached end point into `end`. */
function twoBone(a: THREE.Vector3, target: THREE.Vector3, l1: number, l2: number, bend: THREE.Vector3, mid: THREE.Vector3, end: THREE.Vector3) {
  t0.subVectors(target, a);
  const dist = t0.length() || 1e-4;
  t0.divideScalar(dist);
  const d = THREE.MathUtils.clamp(dist, Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  end.copy(a).addScaledVector(t0, d);
  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  t1.copy(bend).addScaledVector(t0, -t0.dot(bend));
  if (t1.lengthSq() < 1e-8) t1.set(0, 1, 0).addScaledVector(t0, -t0.y);
  t1.normalize();
  mid.copy(a).addScaledVector(t0, l1 * cosA).addScaledVector(t1, l1 * Math.sqrt(1 - cosA * cosA));
}

type Gesture = { action: RiderAction; t: number; dur: number; side: number };

/** Beam aim below the bike's horizon (radians). */
const BEAM_DIP = 0.11;
const FLAT_BARS: BikeCategory[] = ["mtb", "city", "fat", "e-bike"];

/**
 * Lamp mounts in bike space, derived from the anchors so every design gets
 * them without per-bike work: front lamp under the bar ahead of the stem (on
 * the bar beside the stem for flat bars, under the extensions on TT bikes),
 * rear lamp on the seatpost just below the saddle.
 */
function lampMounts(category: BikeCategory, an: BikeAnchors) {
  const h = an.hands;
  const front = new THREE.Vector3();
  let size = 1;
  if (FLAT_BARS.includes(category)) {
    front.set(0.075, h.y + 0.03, h.z + 0.015);
    size = category === "fat" || category === "mtb" ? 1.25 : 1.15;
  } else if (category === "tt") {
    front.set(0, h.y - 0.085, h.z - 0.1);
    size = 0.85;
  } else if (category === "track") {
    front.set(0, h.y - 0.04, h.z - 0.045);
    size = 0.75;
  } else {
    front.set(0, h.y - 0.05, h.z - 0.03);
  }
  const rear = new THREE.Vector3(0, an.saddle.y - 0.16, an.saddle.z - 0.005);
  const frontM = new THREE.Matrix4().makeRotationX(BEAM_DIP).setPosition(front);
  const rearM = new THREE.Matrix4().makeRotationY(Math.PI).setPosition(rear);
  return { frontM, rearM, size };
}
const lampFrame = new THREE.Matrix4();

/**
 * Distance LOD (metres from the camera). A rider is two skinned draw calls
 * (body + compacted bike, one shadow call each) plus wordmark decals near the
 * camera. Every LOD is an index range of the same buffers (`setDrawRange`):
 *  - < LOD_DETAIL: full detail.
 *  - LOD_DETAIL…LOD_FAR: bike without its small parts (spokes, chain, cables…).
 *  - > LOD_FAR: vertex-clustered body + bike (~half the triangles).
 * Decals go beyond LOD_EXTRAS. Shadows never draw the bike's small parts and
 * use the far LOD for far riders.
 */
const LOD_EXTRAS = 45;
/** Name label width : height (the texture's aspect). */
const LABEL_ASPECT = 2.4 / 0.45;
/** Label anchor above the road (m, for a 178 cm rider): just over a seated rider's helmet. */
const LABEL_HEIGHT = 1.65;
const LOD_DETAIL = 55;
const LOD_FAR = 80;
const camPos = new THREE.Vector3();
const meshPos = new THREE.Vector3();
type Range = { start: number; count: number };
const setRange = (g: THREE.BufferGeometry, r: Range) => g.setDrawRange(r.start, r.count);

/** Sentinel paint for the crowd template's bike: vertices this colour take the rider's frame / accent. */
const CROWD_FRAME = "#ff00ff";
const CROWD_ACCENT = "#00ff00";

/** Static, posed crowd-proxy geometry (see `render/crowd.ts`). */
export type CrowdBake = {
  /** One merged far-LOD body + bike per crank phase (evenly spaced over a turn, phase 0 first). */
  poses: THREE.BufferGeometry[];
  /** Lamp mounts relative to the rider root for a 178 cm rider. */
  lights: { front: THREE.Matrix4; rear: THREE.Matrix4; size: number };
};

/**
 * Per-instance crowd colours, packed as sRGB 0xRRGGBB in floats (exact up to
 * 2^24): [skin, jersey, shorts, helmet, hair, bike frame, bike accent, 0].
 */
export function crowdColors(profile: RiderProfile, out = new Float32Array(8)) {
  const a = profile.appearance;
  const look = resolveLook(profile);
  const design = bikeForRider(profile.id, a.bikeModel);
  const bike = a.bikeModel ? { frame: a.bike, accent: a.bikeAccent ?? a.accent } : colorsForRider(profile.id, design);
  const hex = (h: string) => crowdTmp.set(h).getHex();
  out[0] = hex(look.skin);
  out[1] = hex(look.jersey);
  out[2] = hex(look.shorts);
  out[3] = hex(look.helmet);
  out[4] = hex(look.hair);
  out[5] = hex(bike.frame);
  out[6] = hex(bike.accent);
  out[7] = 0;
  return out;
}
const crowdTmp = new THREE.Color();

export class RiderView {
  readonly root = new THREE.Group();
  readonly look: RiderLook;
  private model = new THREE.Group();
  private bikeRig = new THREE.Group();
  private bike: BikeBuild;
  private anchors: BikeAnchors;
  private bones: THREE.Bone[];
  private body: THREE.SkinnedMesh;
  private bikeSkin: BikeSkin;
  private bikeMesh: THREE.SkinnedMesh | null;
  private extrasOn = true;
  private far = false;
  /** Multiplies camera distance for LOD selection (debug: >1 forces coarser LODs). */
  static lodScale = 1;
  private label: THREE.Sprite | null = null;
  private seed: number;
  /** World-space lamp mounts, refreshed by `update` (read by the night lighting). */
  readonly lights: BikeLightMounts;
  private lampLocal: { frontM: THREE.Matrix4; rearM: THREE.Matrix4 };
  private time = 0;
  private wheelAngle = 0;
  private crankOffset = 0;
  private effort = 0.8;
  private stand = 0;
  private standing = false;
  private tuck = 0;
  private soft = 0;
  private coast = 0;
  private breath = 0;
  private gesture: Gesture | null = null;
  private lookSide = 1;
  private nextDrink: number;
  private nextLook: number;
  private ponyDir = new THREE.Vector3(0, -0.6, -0.8);
  private ponyVel = new THREE.Vector3();
  private torsoQ = new THREE.Quaternion();
  private headQ = new THREE.Quaternion();

  get showsLabel() {
    return this.label !== null;
  }

  constructor(readonly profile: RiderProfile, showLabel: boolean) {
    const a = profile.appearance;
    this.look = resolveLook(profile);
    this.seed = hashString(profile.id);
    this.nextDrink = 50 + (this.seed % 120);
    this.nextLook = 15 + ((this.seed >>> 8) % 50);
    const design = bikeForRider(profile.id, a.bikeModel);
    // Riders who picked a bike use their paint; AI riders get a catalog colourway.
    this.bike = design.build(
      a.bikeModel ? { frame: a.bike, accent: a.bikeAccent ?? a.accent } : colorsForRider(profile.id, design)
    );
    this.anchors = this.bike.anchors;
    const mounts = lampMounts(design.category, this.anchors);
    this.lampLocal = mounts;
    this.lights = {
      front: new THREE.Matrix4(),
      rear: new THREE.Matrix4(),
      size: mounts.size,
      // Some bots run their rear lamp in a slow pulse mode.
      pulse: !!showLabel && this.seed % 4 === 1,
      seed: (this.seed % 997) / 997,
    };
    // One lit mesh for the whole bike (skinned to the part roots), + a few extras.
    this.bikeSkin = compactBike(this.bike);
    this.bikeRig.add(this.bike.frame, this.bike.rearWheel, this.bike.frontWheel, ...this.bike.cranks);
    this.model.add(this.bikeRig);

    const { mesh, bones, bikeMesh } = createBody(this.look, this.model, this.bikeSkin);
    this.body = mesh;
    this.bones = bones;
    this.bikeMesh = bikeMesh;
    // Distance LOD: chosen by the main camera, applied per pass.
    const bodyLod = mesh.geometry.userData.lod as { full: Range; low: Range };
    mesh.onBeforeRender = (_r, _s, camera) => {
      const d = this.cameraDistance(camera) * RiderView.lodScale;
      this.far = d > LOD_FAR;
      setRange(mesh.geometry, this.far ? bodyLod.low : bodyLod.full);
      // Takes effect next frame (the render list is already built).
      this.setExtras(d < LOD_EXTRAS);
    };
    mesh.onBeforeShadow = () => setRange(mesh.geometry, this.far ? bodyLod.low : bodyLod.full);
    if (bikeMesh) {
      const { ranges } = this.bikeSkin;
      bikeMesh.onBeforeRender = (_r, _s, camera) => {
        const d = this.cameraDistance(camera) * RiderView.lodScale;
        setRange(bikeMesh.geometry, d > LOD_FAR ? ranges.low : d > LOD_DETAIL ? ranges.major : ranges.full);
      };
      bikeMesh.onBeforeShadow = () => setRange(bikeMesh.geometry, this.far ? ranges.low : ranges.major);
    }

    this.model.scale.setScalar(profile.height / 178);
    this.root.add(this.model);

    if (showLabel) {
      const material = new THREE.SpriteMaterial({
        map: createLabelTexture(profile.name, a.jersey),
        depthWrite: false,
        transparent: true,
      });
      setOutline(material, { thickness: 0 });
      this.label = new THREE.Sprite(material);
      this.label.scale.set(0.45 * LABEL_ASPECT, 0.45, 1);
      this.label.position.y = 2.3;
      this.label.renderOrder = 10;
      this.root.add(this.label);
    }
    this.update({ id: profile.id, routeId: "", distance: 0, routeOffset: 0, lateral: 0, speed: 0, power: 0, cadence: 0, heartRate: 0, draft: 0, crank: 0, time: 0 }, 0, 0.8, 0);
  }

  /**
   * Bake the crowd proxy: a seated rider pedalling steadily, posed at `frames`
   * crank phases. Skinning is applied on the CPU to the far LOD of body and
   * bike, so a crowd rider is a static mesh (instanced, no skeleton).
   */
  static bakeCrowd(frames: number): CrowdBake {
    const profile: RiderProfile = {
      id: "crowd-template",
      name: "",
      kind: "bot",
      weight: 70,
      height: 178,
      appearance: {
        jersey: "#808080",
        accent: "#808080",
        skin: "#c68863",
        bike: CROWD_FRAME,
        bikeAccent: CROWD_ACCENT,
        bikeModel: BIKES[0].id,
        hairStyle: "short",
        socks: "#f1f5f9",
        shoes: "#1f2430",
        gloves: "#1f2430",
      },
    };
    const view = new RiderView(profile, false);
    const bodySlots = crowdSlots(view.look.hairStyle);
    const frame = new THREE.Color(CROWD_FRAME);
    const accent = new THREE.Color(CROWD_ACCENT);
    const near = (c: THREE.Color, r: number, g: number, b: number) => Math.abs(c.r - r) + Math.abs(c.g - g) + Math.abs(c.b - b) < 1e-3;
    const state: RiderState = {
      id: profile.id, routeId: "", distance: 0, routeOffset: 0, lateral: 0, speed: 10, power: 200, cadence: 90, heartRate: 0, draft: 0, crank: 0, time: 0,
    };
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();
    const n = new THREE.Vector3();
    const poses: THREE.BufferGeometry[] = [];
    for (let k = 0; k < frames; k += 1) {
      view.crankOffset = 0;
      view.update({ ...state, crank: (k / frames) * Math.PI * 2 }, 0, 0.8, 0);
      view.root.updateMatrixWorld(true);
      const pos: number[] = [];
      const nrm: number[] = [];
      const col: number[] = [];
      const slot: number[] = [];
      const index: number[] = [];
      const take = (mesh: THREE.SkinnedMesh, range: Range, slotOf: (i: number, c: THREE.Color) => [number, number]) => {
        const g = mesh.geometry;
        const src = g.index!;
        const P = g.getAttribute("position");
        const N = g.getAttribute("normal");
        const C = g.getAttribute("color");
        const remap = new Map<number, number>();
        for (let j = range.start; j < range.start + range.count; j += 1) {
          const i = src.getX(j);
          let v = remap.get(i);
          if (v === undefined) {
            v = pos.length / 3;
            remap.set(i, v);
            p.fromBufferAttribute(P, i);
            n.fromBufferAttribute(N, i);
            q.copy(p).addScaledVector(n, 0.01);
            mesh.applyBoneTransform(i, p);
            mesh.applyBoneTransform(i, q);
            n.subVectors(q, p).transformDirection(mesh.matrixWorld);
            p.applyMatrix4(mesh.matrixWorld);
            pos.push(p.x, p.y, p.z);
            nrm.push(n.x, n.y, n.z);
            crowdTmp.fromBufferAttribute(C as THREE.BufferAttribute, i);
            col.push(crowdTmp.r, crowdTmp.g, crowdTmp.b);
            slot.push(...slotOf(i, crowdTmp));
          }
          index.push(v);
        }
      };
      const bodyLod = view.body.geometry.userData.lod as { full: Range; low: Range };
      take(view.body, bodyLod.low, (i) => [bodySlots[i * 2], bodySlots[i * 2 + 1]]);
      if (view.bikeMesh)
        take(view.bikeMesh, view.bikeSkin.ranges.low, (_i, c) =>
          near(c, frame.r, frame.g, frame.b) ? [6, 1] : near(c, accent.r, accent.g, accent.b) ? [7, 1] : [0, 1]
        );
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute("crowd", new THREE.Float32BufferAttribute(slot, 2));
      g.setIndex(index);
      g.computeBoundingSphere();
      poses.push(g);
    }
    const lights = { front: view.lights.front.clone(), rear: view.lights.rear.clone(), size: view.lights.size };
    view.dispose();
    return { poses, lights };
  }

  /** One-shot gestures, triggered by game events (fist pump after a PB, wave when passing…). */
  trigger(action: RiderAction) {
    const g = this.gesture;
    if (g && g.t < g.dur - 0.3 && !(action === "celebrate" && g.action !== "celebrate")) return;
    if (action === "look-back") this.lookSide = -this.lookSide;
    this.gesture = { action, t: 0, dur: GESTURE_DURATION[action], side: action === "look-back" ? this.lookSide : 1 };
  }

  /** 0..1 envelope of the active gesture (or 0). */
  private gestureWeight(action: RiderAction) {
    const g = this.gesture;
    if (!g || g.action !== action) return 0;
    return smooth(0, 0.3, g.t) * (1 - smooth(g.dur - 0.45, g.dur, g.t));
  }

  /**
   * Update pose. `dt` seconds; `effort` = power / FTP (0..2+); `grade` is the
   * road gradient as a fraction (0.08 = 8%).
   */
  update(state: RiderState, dt: number, effort: number, grade = 0) {
    const { anchors: an, bike, bones } = this;
    this.time += dt;
    const time = this.time;
    this.wheelAngle += (state.speed / an.wheelRadius) * dt;
    bike.rearWheel.rotation.x = this.wheelAngle;
    bike.frontWheel.rotation.x = this.wheelAngle;

    // --- Gestures (one at a time) + idle habits ---------------------------
    if (this.gesture) {
      this.gesture.t += dt;
      if (this.gesture.t >= this.gesture.dur) this.gesture = null;
    } else if (state.speed > 3) {
      if (time > this.nextDrink && effort < 1 && Math.abs(grade) < 0.04) {
        this.trigger("drink");
        this.nextDrink = time + 90 + ((this.seed + time * 7) % 150);
      } else if (time > this.nextLook && effort < 1.3) {
        this.trigger("look-back");
        this.nextLook = time + 30 + ((this.seed + time * 13) % 70);
      }
    }
    const wCele = this.gestureWeight("celebrate");
    const wWave = this.gestureWeight("wave");
    const wDrink = this.gestureWeight("drink");
    const wLook = this.gestureWeight("look-back");

    // --- Riding state ------------------------------------------------------
    this.effort = damp(this.effort, Number.isFinite(effort) ? effort : 0, 1.5, dt);
    const eff = this.effort;
    const coasting = state.cadence < 1 || state.power < 5;
    const steep = grade > (this.standing ? 0.065 : 0.08);
    // On long steep pitches riders alternate standing and sitting.
    const rhythm = Math.sin(time * 0.23 + (this.seed % 628) / 100) > -0.3;
    const hard = eff > (this.standing ? 1.3 : 1.5);
    this.standing = !coasting && state.speed > 0.8 && wCele + wDrink < 0.05 && (hard || (steep && rhythm && eff > 0.45));
    const tuckT = state.speed > 15 && eff < 0.5 && grade < 0.01 && !this.standing ? 1 : 0;
    const softT = !tuckT && !this.standing && eff < 0.45 ? 1 : 0;
    const snap = dt === 0 ? 1 : 0;
    this.stand = snap ? +this.standing : damp(this.stand, +this.standing, 3, dt);
    this.tuck = snap ? tuckT : damp(this.tuck, tuckT, 2.2, dt);
    this.soft = snap ? softT : damp(this.soft, softT, 2, dt);
    this.coast = snap ? +coasting : damp(this.coast, +coasting, 4, dt);
    const sw = this.stand;
    const tw = this.tuck * (1 - sw);
    const so = this.soft * (1 - sw) * (1 - tw);

    // --- Cranks: follow the sim, or freewheel with the pedals level -------
    let crank = state.crank + this.crankOffset;
    if (coasting) {
      const level = Math.round((crank - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2;
      crank = damp(crank, level, 5, dt) + (snap ? level - crank : 0);
      this.crankOffset = wrapPi(crank - state.crank);
    } else {
      this.crankOffset = wrapPi(this.crankOffset) * Math.exp(-3 * dt);
      crank = state.crank + this.crankOffset;
    }
    const sinC = Math.sin(crank);
    const pedalling = 1 - this.coast;

    // Bike rocks under a standing rider around the tyre contact line.
    const roll = sw * 0.12 * sinC * pedalling;
    this.bikeRig.rotation.z = roll;
    const bodyRoll = -roll * 0.35 + 0.026 * sinC * pedalling * (1 - sw) * (0.4 + Math.min(eff, 1.5) * 0.5);
    for (let i = 0; i < 2; i += 1) bike.cranks[i].rotation.x = crank + (i === 0 ? 0 : Math.PI);

    // --- Feet --------------------------------------------------------------
    const bb = an.bottomBracket;
    const ankles: [THREE.Vector3, THREE.Vector3] = [this.ankleTmp[0], this.ankleTmp[1]];
    const pedals: [THREE.Vector3, THREE.Vector3] = [this.pedalTmp[0], this.pedalTmp[1]];
    for (let i = 0; i < 2; i += 1) {
      const side = i === 0 ? -1 : 1;
      const angle = crank + (i === 0 ? 0 : Math.PI);
      // Pedal position — matches a crank arm pointing down at angle 0 and
      // rotating so the foot travels forward over the top (forward pedalling).
      pedals[i].set(side * 0.12, bb.y - Math.cos(angle) * an.crankLength, bb.z - Math.sin(angle) * an.crankLength);
      rollZ(pedals[i], roll);
      const e = THREE.MathUtils.lerp(-0.12 - 0.26 * Math.sin(angle) - sw * 0.12, -0.08, this.coast);
      AX_Z.set(0, Math.sin(e), Math.cos(e));
      AX_Y.set(0, Math.cos(e), -Math.sin(e));
      rollZ(AX_Z, roll);
      rollZ(AX_Y, roll);
      ankles[i].copy(pedals[i]).addScaledVector(AX_Y, -DIM.ball.y).addScaledVector(AX_Z, -DIM.ball.z);
    }

    // --- Hips --------------------------------------------------------------
    const seatY = an.saddle.y + 0.035;
    hipC.set(0, seatY, an.saddle.z + 0.02);
    if (sw > 0.001) {
      let maxY = an.saddle.y + 0.16;
      for (let i = 0; i < 2; i += 1) {
        const dz = ankles[i].z - (an.saddle.z + 0.24);
        const dx = ankles[i].x - (i === 0 ? -1 : 1) * DIM.hip.x;
        maxY = Math.min(maxY, ankles[i].y + Math.sqrt(Math.max(0, LEG_REACH * LEG_REACH - dz * dz - dx * dx)));
      }
      hipC.y = THREE.MathUtils.lerp(seatY, Math.max(maxY, seatY - 0.02), sw);
      hipC.z += 0.24 * sw;
    }
    hipC.z -= 0.02 * so;
    // Whole-body pedalling motion: the pelvis rides up and down twice per
    // revolution and sways a touch, carrying torso and head with it (the head
    // itself stays fairly steady, like a real rider's).
    const bodyBob = (0.004 + sw * 0.012) * pedalling * (0.6 + Math.min(eff, 1.5) * 0.4);
    hipC.y += Math.cos(crank * 2) * bodyBob;
    hipC.x += sinC * (0.004 + sw * 0.01) * pedalling;

    // --- Hands on the bar ----------------------------------------------------
    const hx = an.hands.x;
    const barGrip = (side: number, out: THREE.Vector3) => {
      out.set(side * hx, an.hands.y + 0.02, an.hands.z);
      out.x += (side * Math.max(0.09, hx * 0.55) - out.x) * so;
      out.y += 0.015 * so - 0.02 * tw;
      out.z += -0.12 * so - 0.01 * tw;
      return rollZ(out, roll);
    };

    // --- Torso: pick the spine angle that gives a natural arm reach -------
    barGrip(1, grip);
    const reach = ARM_REACH * (0.86 + 0.07 * so - 0.07 * sw - 0.2 * tw);
    let lo = 0.12;
    let hi = 1.5;
    const reachAt = (th: number) => {
      const c = Math.cos(th);
      const s = Math.sin(th);
      // shoulder joint = hip + Y*sy + Z*sz + X*sx with Y=(0,s,c), Z=(0,-c,s)
      const y = hipC.y + s * DIM.shoulder.y - c * DIM.shoulder.z;
      const z = hipC.z + c * DIM.shoulder.y + s * DIM.shoulder.z;
      return Math.hypot(grip.x - DIM.shoulder.x, grip.y - y, grip.z - z);
    };
    if (reachAt(lo) > reach) hi = lo;
    else if (reachAt(hi) < reach) lo = hi;
    for (let k = 0; k < 14 && hi - lo > 1e-3; k += 1) {
      const mid = (lo + hi) / 2;
      if (reachAt(mid) < reach) lo = mid;
      else hi = mid;
    }
    let theta = (lo + hi) / 2;
    theta = THREE.MathUtils.lerp(theta, 1.32, Math.max(wCele, wWave * 0.3));
    theta += wDrink * 0.2;

    // Breathing: the chest swells harder above threshold.
    this.breath += dt * (1.4 + Math.min(eff, 2) * 1.4);
    const breathe = 0.035 * THREE.MathUtils.clamp(eff - 0.75, 0, 1) * Math.sin(this.breath * Math.PI * 2);
    theta += breathe * 0.4;

    const torso = bones[BONE.torso];
    AX_Y.set(0, Math.sin(theta), Math.cos(theta));
    AX_Z.set(0, -Math.cos(theta), Math.sin(theta));
    AX_X.set(1, 0, 0);
    basisM.makeBasis(AX_X, AX_Y, AX_Z);
    this.torsoQ.setFromRotationMatrix(basisM);
    const twist = wLook * this.lookSide * 0.3;
    if (twist !== 0) this.torsoQ.multiply(qA.setFromAxisAngle(UP, twist));
    this.torsoQ.premultiply(qA.setFromAxisAngle(FWD, bodyRoll));
    torso.position.copy(hipC);
    torso.quaternion.copy(this.torsoQ);
    torso.scale.set(1 + breathe, 1, 1 + breathe * 1.4);
    const toTorso = (local: THREE.Vector3, out: THREE.Vector3) => out.copy(local).applyQuaternion(this.torsoQ).add(hipC);

    // --- Head --------------------------------------------------------------
    toTorso(DIM.neckTop, neck);
    // Residual head bob on top of the body's (most is absorbed by the neck).
    const bobAmp = (0.0015 + sw * 0.004) * pedalling;
    neck.y += Math.cos(crank * 2) * bobAmp;
    const head = bones[BONE.head];
    const pitch = 0.1 - tw * 0.05 - wCele * 0.25 - wDrink * 0.45 * smooth(0.9, 1.3, this.gesture?.t ?? 0) - wLook * 0.1;
    const yaw = wLook * this.lookSide * 1.75 + wWave * 0.5;
    eul.set(pitch, yaw, bodyRoll * 0.25 + Math.sin(crank) * 0.012 * sw * pedalling, "YXZ");
    this.headQ.setFromEuler(eul);
    head.position.copy(neck);
    head.quaternion.copy(this.headQ);
    head.scale.set(1, 1, 1);

    // --- Arms ----------------------------------------------------------------
    const g = this.gesture;
    for (let i = 0; i < 2; i += 1) {
      const side = i === 0 ? -1 : 1;
      toTorso(t3.set(side * DIM.shoulder.x, DIM.shoulder.y, DIM.shoulder.z), shoulderJ);
      barGrip(side, grip);
      // Hoods: fingers forward and down over the hood, back of the hand up.
      handY.set(0, -0.35 + 0.25 * so, 1);
      handZ.set(side * 0.35, 1, 0.15);
      rollZ(handY, roll);
      rollZ(handZ, roll);
      pole.set(side * 0.75, -0.35 - 0.3 * tw, -0.45);

      let w = 0;
      if (wCele > 0) {
        // Both fists up, pumping.
        w = wCele;
        const pump = Math.sin((g?.t ?? 0) * 9) * 0.05;
        gTmp.copy(shoulderJ).add(t3.set(side * 0.2, 0.47 + pump, 0.08));
        gY.set(side * 0.15, 1, 0.1);
        gZ.set(side * 0.3, 0, -1);
        this.blendArm(w, side * 1, 0.2, -0.4);
      } else if (wWave > 0 && side === 1) {
        w = wWave;
        const flap = Math.sin((g?.t ?? 0) * 13) * 0.55;
        gTmp.copy(shoulderJ).add(t3.set(side * 0.3, 0.18, 0.18));
        gY.set(side * (0.25 + flap), 1, 0.15);
        gZ.set(0, 0.1, -1);
        this.blendArm(w, side, -0.6, -0.2);
      } else if (wDrink > 0 && side === 1 && g) {
        w = wDrink;
        this.drinkTarget(g.t, side, roll);
        this.blendArm(w, side * 0.8, -0.6, -0.3);
      } else {
        this.hideBottleIf(side);
      }
      if (w > 0) {
        grip.lerp(gTmp, w);
        handY.lerp(gY, w);
        handZ.lerp(gZ, w);
        pole.lerp(this.gesturePole, w);
      }
      handY.normalize();
      wrist.copy(grip).addScaledVector(handY, -DIM.grip);
      twoBone(shoulderJ, wrist, DIM.upperArm, DIM.foreArm, pole.normalize(), elbow, wrist);
      t2.copy(pole).negate();
      setFrame(bones[i === 0 ? BONE.upperL : BONE.upperR], shoulderJ, t3.subVectors(elbow, shoulderJ), t2);
      setFrame(bones[i === 0 ? BONE.foreL : BONE.foreR], elbow, t3.subVectors(wrist, elbow), t2);
      const hand = bones[i === 0 ? BONE.handL : BONE.handR];
      setFrame(hand, wrist, handY, handZ);
      if (side === 1) this.placeBottle(hand, wDrink > 0 && g ? g.t : -1);
    }

    // --- Legs ----------------------------------------------------------------
    for (let i = 0; i < 2; i += 1) {
      const side = i === 0 ? -1 : 1;
      toTorso(t3.set(side * DIM.hip.x, DIM.hip.y, DIM.hip.z), hipJ);
      hipJ.y = Math.max(hipJ.y, hipC.y - 0.02);
      pole.set(side * (0.08 - 0.06 * tw), 0.35, 1);
      twoBone(hipJ, ankles[i], DIM.thigh, DIM.shin, pole, knee, ankle);
      setFrame(bones[i === 0 ? BONE.thighL : BONE.thighR], hipJ, t3.subVectors(knee, hipJ), t2.set(0, 1, 0.4));
      setFrame(bones[i === 0 ? BONE.shinL : BONE.shinR], knee, t3.subVectors(ankle, knee), FWD);
      // Re-aim the shoe so the ball of the foot stays on the pedal.
      pedal.subVectors(pedals[i], ankle);
      rollZ(pedal, -roll);
      const e = Math.atan2(pedal.y, pedal.z) + BALL_ANGLE;
      AX_Z.set(0, Math.sin(e), Math.cos(e));
      AX_Y.set(0, Math.cos(e), -Math.sin(e));
      rollZ(AX_Z, roll);
      rollZ(AX_Y, roll);
      setFrame(bones[i === 0 ? BONE.footL : BONE.footR], ankle, AX_Y, AX_Z);
    }

    // --- Ponytail: damped spring trailing in the wind -----------------------
    const pony = bones[BONE.pony];
    t3.copy(DIM.ponyRoot).applyQuaternion(this.headQ).add(neck);
    t1.set(0, -0.85, -0.5).applyQuaternion(this.headQ);
    t1.lerp(t2.set(0, -0.35, -1), Math.min(1, state.speed / 14) * 0.6).normalize();
    if (dt > 0) {
      const k = 70;
      const c = 7;
      this.ponyVel.addScaledVector(t2.subVectors(t1, this.ponyDir), k * dt).multiplyScalar(Math.exp(-c * dt));
      this.ponyVel.x += Math.cos(crank) * 0.9 * dt * pedalling * (0.4 + sw);
      this.ponyVel.y += Math.cos(crank * 2) * 1.4 * dt * pedalling * (0.3 + sw);
      this.ponyDir.addScaledVector(this.ponyVel, dt).normalize();
    } else {
      this.ponyDir.copy(t1);
    }
    setFrame(pony, t3, t2.copy(this.ponyDir).negate(), t1.set(0, 0, 1).applyQuaternion(this.headQ));

    // --- Lamp mounts (world space; root is a direct child of the scene) ----
    this.root.updateMatrix();
    this.model.updateMatrix();
    this.bikeRig.updateMatrix();
    lampFrame.multiplyMatrices(this.root.matrix, this.model.matrix).multiply(this.bikeRig.matrix);
    this.lights.front.multiplyMatrices(lampFrame, this.lampLocal.frontM);
    this.lights.rear.multiplyMatrices(lampFrame, this.lampLocal.rearM);
  }

  private ankleTmp = [new THREE.Vector3(), new THREE.Vector3()];
  private pedalTmp = [new THREE.Vector3(), new THREE.Vector3()];
  private gesturePole = new THREE.Vector3();
  private bottleVisible = false;

  private blendArm(w: number, px: number, py: number, pz: number) {
    void w;
    this.gesturePole.set(px, py, pz);
  }

  /** Drinking: reach to the cage, lift the bottle to the mouth, tilt, put it back. */
  private drinkTarget(t: number, side: number, roll: number) {
    const an = this.anchors;
    const bb = an.bottomBracket;
    cage.set(side * 0.05, THREE.MathUtils.lerp(bb.y, an.hands.y, 0.45), THREE.MathUtils.lerp(bb.z, an.hands.z, 0.32));
    rollZ(cage, roll);
    // Mouth in model space; bottle bottom tipped up in front of the face.
    mouth.copy(DIM.mouth).applyQuaternion(this.headQ).add(neck);
    t1.set(0, 0.13, 0.17).applyQuaternion(this.headQ).add(mouth);
    t1.y += 0.05;
    bottleY.subVectors(mouth, t1).normalize();
    const lift = smooth(0.45, 1.05, t) * (1 - smooth(2.15, 2.7, t));
    // Bottle axis (towards the cap): upright in the cage → pointing at the mouth.
    bottleY.lerp(UP, 1 - lift).normalize();
    bottleC.copy(cage).lerp(t2.copy(mouth).addScaledVector(bottleY, -0.13), lift);
    // The fist wraps the bottle: hand +X runs along the bottle axis, back of the hand faces out/forward.
    gZ.set(side * 0.7, 0, 1).addScaledVector(bottleY, -bottleY.dot(gZ.set(side * 0.7, 0, 1))).normalize();
    gY.crossVectors(gZ, bottleY).normalize();
    gTmp.copy(bottleC);
    this.bottleVisible = t > 0.42 && t < 2.75;
  }

  private hideBottleIf(side: number) {
    if (side === 1) this.bottleVisible = false;
  }

  private placeBottle(hand: THREE.Bone, t: number) {
    const b = this.bones[BONE.bottle];
    if (t < 0 || !this.bottleVisible) {
      b.position.copy(hand.position);
      b.scale.setScalar(1e-4);
      return;
    }
    // Bottle axis = hand's local +X; centre in the fist.
    b.quaternion.copy(hand.quaternion).multiply(qB.setFromAxisAngle(FWD, -Math.PI / 2));
    b.position.copy(t0.set(0, DIM.grip * 0.8, -0.005).applyQuaternion(hand.quaternion).add(hand.position));
    b.scale.setScalar(1);
  }

  private cameraDistance(camera: THREE.Camera) {
    camPos.setFromMatrixPosition(camera.matrixWorld);
    meshPos.setFromMatrixPosition(this.model.matrixWorld);
    return camPos.distanceTo(meshPos);
  }

  private setExtras(on: boolean) {
    if (on === this.extrasOn) return;
    this.extrasOn = on;
    for (const m of this.bikeSkin.extras) {
      // Glow lenses stay (they read at night from far away); decals go.
      if (m.userData.lodKeep) continue;
      m.visible = on;
    }
  }

  setLabelVisible(visible: boolean) {
    if (this.label) this.label.visible = visible;
  }

  /** Label height in world metres (width follows the texture's aspect); see `GameRenderer.placeLabels`. */
  setLabelSize(height: number) {
    if (!this.label) return;
    const s = height;
    this.label.scale.set(s * LABEL_ASPECT, s, 1);
    // A fixed height just above a seated rider's helmet (not following the head: steady), whatever the label's size.
    this.label.position.y = LABEL_HEIGHT * this.model.scale.y + s * 0.6;
  }

  /** Where the label is anchored (world space), into `out`. */
  labelAnchor(out: THREE.Vector3) {
    return this.label ? this.label.getWorldPosition(out) : out.copy(this.root.position);
  }

  dispose() {
    disposeBikeBuild(this.bike);
    this.bikeSkin.geometry.dispose();
    this.body.geometry.dispose();
    this.body.skeleton.dispose();
    if (this.label) {
      this.label.material.map?.dispose();
      this.label.material.dispose();
    }
  }
}
