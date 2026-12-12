import * as THREE from "three";
import { damp, smoothstep } from "../core/math";
import type { Route } from "../core/route";
import { routePos, type RiderState } from "../core/types";

export type CameraMode = "chase" | "close" | "side" | "aerial" | "front";

export const CAMERA_MODES: { id: CameraMode; label: string }[] = [
  { id: "chase", label: "Chase" },
  { id: "close", label: "Close" },
  { id: "side", label: "Side" },
  { id: "front", label: "Front" },
  { id: "aerial", label: "Aerial" },
];

/** Rumble intensity per surface code (asphalt, gravel, cobble, strade, towpath, wood). */
const RUMBLE = [0, 0.3, 1, 0.75, 0.5, 0.4];

const hash1 = (i: number, s: number) => {
  const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};
/** Smooth 1D value noise in [-1, 1] (quintic-faded between hashed integer lattice values). */
function valueNoise(t: number, seed: number) {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  return hash1(i, seed) * (1 - u) + hash1(i + 1, seed) * u;
}

type Rig = { back: number; height: number; side: number; lookAhead: number; lookHeight: number };

const RIGS: Record<CameraMode, Rig> = {
  chase: { back: 6.5, height: 2.6, side: 0, lookAhead: 6, lookHeight: 1.2 },
  close: { back: 3.2, height: 1.55, side: 0.4, lookAhead: 4, lookHeight: 1.1 },
  side: { back: 1.5, height: 1.4, side: 4.2, lookAhead: 0.4, lookHeight: 0.9 },
  front: { back: -5, height: 1.5, side: 0.6, lookAhead: 0, lookHeight: 1.1 },
  aerial: { back: 34, height: 26, side: 0, lookAhead: 20, lookHeight: 0 },
};

/**
 * Camera that follows a rider *along the road*: the eye is positioned by
 * sampling the rider's route behind them, so it swings naturally round
 * corners instead of cutting across them. During a U-turn the whole rig
 * orbits the rider with the bike's yaw, so the view swings round smoothly
 * (no cut) to look down the road the other way.
 */
/** Ground this far (m) over the road at the eye is a roof (a tunnel's mountain), not ground to climb over. */
const ROOF = 6;

export class CameraRig {
  mode: CameraMode = "chase";
  private position = new THREE.Vector3();
  private target = new THREE.Vector3();
  private initialised = false;
  private sample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  private desired = new THREE.Vector3();
  private desiredTarget = new THREE.Vector3();
  private orbit = new THREE.Vector3();
  private orbitTarget = new THREE.Vector3();
  private pivot = new THREE.Vector3();
  private baseFov: number;
  private fov: number;
  /**
   * Progress 0..1 of the segment-finish cinematic (driven by the engine),
   * or null. While set, the camera swings round the rider and blends back.
   */
  cinematic: number | null = null;
  /** Side the next cinematic swings to (alternates for variety). */
  private orbitSide = 1;
  private wasCinematic = false;

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    private routeOf: (routeId: string) => Route,
    private groundAt: (x: number, z: number) => number
  ) {
    this.baseFov = camera.fov;
    this.fov = camera.fov;
  }

  snap() {
    this.initialised = false;
  }

  /**
   * Dev / screenshot override: a fixed camera at `eye` looking at `at`
   * (world metres). `null` hands the camera back to the rig.
   */
  devView: { eye: [number, number, number]; at: [number, number, number] } | null = null;
  private rumbleT = 0;
  /** Eased distance (m) the eye sits behind the rider along the road. */
  private back = 0;
  /** Smoothed rumble intensity 0..1 (eased across surface transitions). */
  private rumble = 0;

  /** Swing `v` round the rider (pivot) by `yaw` radians (+ = heading increases). */
  private swing(v: THREE.Vector3, yaw: number) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const x = v.x - this.pivot.x;
    const z = v.z - this.pivot.z;
    v.x = this.pivot.x + x * c + z * s;
    v.z = this.pivot.z - x * s + z * c;
  }

  /** `yaw`: the rider's extra heading on top of the road's (U-turn), radians. */
  update(rider: RiderState, dt: number, yaw = 0) {
    const rig = RIGS[this.mode];
    const r = this.routeOf(rider.routeId);
    const d = routePos(rider);
    // Tight turns (tunnel mouths, junctions): the road behind bends out of
    // sight, and an eye on it looks across the corner (through walls). Pull
    // in closer as the road behind turns away from the rider's heading.
    let back = rig.back;
    if (back > 0 && back < 20) {
      const here = r.sample(d, this.sample);
      const hx = here.tx;
      const hz = here.tz;
      const behind = r.sample(d - back, this.sample);
      const turn = Math.acos(Math.max(-1, Math.min(1, hx * behind.tx + hz * behind.tz)));
      back *= 1 - 0.55 * smoothstep(0.25, 0.9, turn);
    }
    this.back += (back - this.back) * damp(4, dt);
    if (!this.initialised) this.back = back;
    const s = r.sample(d - this.back, this.sample);
    const rx = -s.tz;
    const rz = s.tx;
    // Stay inside the race barriers (≈4.75 m from centre) so props/crowds never sit between lens and rider.
    const lat = Math.max(-4.2, Math.min(4.2, rider.lateral + rig.side));
    this.desired.set(s.x + rx * lat, s.y + rig.height, s.z + rz * lat);
    // Over the ground — unless the ground is a roof over the road (a tunnel's mountain).
    const ground = this.groundAt(this.desired.x, this.desired.z);
    if (this.desired.y < ground + 1 && ground < s.y + ROOF) this.desired.y = ground + 1;

    const a = r.sample(d + rig.lookAhead, this.sample);
    this.desiredTarget.set(a.x - a.tz * rider.lateral, a.y + rig.lookHeight, a.z + a.tx * rider.lateral);

    if (yaw !== 0) {
      const c = r.sample(d, this.sample);
      this.pivot.set(c.x - c.tz * rider.lateral, c.y, c.z + c.tx * rider.lateral);
      this.swing(this.desired, yaw);
      this.swing(this.desiredTarget, yaw);
      const g = this.groundAt(this.desired.x, this.desired.z);
      if (this.desired.y < g + 1 && g < c.y + ROOF) this.desired.y = g + 1;
    }

    if (!this.initialised) {
      this.position.copy(this.desired);
      this.target.copy(this.desiredTarget);
      this.initialised = true;
    } else {
      this.position.lerp(this.desired, damp(this.mode === "aerial" ? 2 : 6, dt));
      this.target.lerp(this.desiredTarget, damp(8, dt));
    }
    // Speed feel: the lens widens a touch as you go fast in chase view.
    const kmh = rider.speed * 3.6;
    let fovTarget = this.baseFov + (this.mode === "chase" ? smoothstep(35, 65, kmh) * 8 : 0);

    const p = this.cinematic;
    if (p !== null) {
      if (!this.wasCinematic) this.orbitSide = -this.orbitSide;
      this.wasCinematic = true;
      // Ease in fast, hold, ease back out to the user's camera.
      const w = smoothstep(0, 0.18, p) * (1 - smoothstep(0.72, 1, p));
      const c = r.sample(d, this.sample);
      const heading = Math.atan2(c.tx, c.tz);
      const cx = c.x - c.tz * rider.lateral;
      const cz = c.z + c.tx * rider.lateral;
      // Sweep from behind the rider round to a three-quarter front view.
      const sweep = smoothstep(0, 1, p);
      const angle = heading + this.orbitSide * (Math.PI * 0.92 - sweep * Math.PI * 0.62);
      const radius = 8 - sweep * 2.2;
      this.orbit.set(cx + Math.sin(angle) * radius, c.y + 2.4 - sweep * 0.9, cz + Math.cos(angle) * radius);
      const ground = this.groundAt(this.orbit.x, this.orbit.z);
      if (this.orbit.y < ground + 0.8 && ground < c.y + ROOF) this.orbit.y = ground + 0.8;
      this.orbitTarget.set(cx, c.y + 1.15, cz);
      this.camera.position.lerpVectors(this.position, this.orbit, w);
      this.camera.lookAt(this.desiredTarget.lerpVectors(this.target, this.orbitTarget, w));
      fovTarget += (this.baseFov - 4 - fovTarget) * w;
    } else {
      this.wasCinematic = false;
      this.camera.position.copy(this.position);
      this.camera.lookAt(this.target);
    }
    // Cobbles / strade / towpath / planks: a subtle handlebar-cam micro-vibration
    // (chase & close views). Smooth value noise, mostly tiny pitch / roll, a hair
    // of vertical; intensity scales with speed and eases in / out at surface
    // changes so nothing ever makes the whole view jump.
    const surface = r.surfaceAt(d);
    const wantRumble = this.mode === "chase" || this.mode === "close" ? (RUMBLE[surface] ?? 0) * smoothstep(1.5, 9, rider.speed) : 0;
    this.rumble += (wantRumble - this.rumble) * damp(2.2, dt);
    if (this.rumble > 1e-3 && p === null) {
      // Noise frequency grows gently with speed (≈ 5 → 11 Hz).
      const t = (this.rumbleT += dt * (5 + Math.min(14, rider.speed) * 0.45));
      const k = this.rumble;
      this.camera.position.y += valueNoise(t, 0) * 0.006 * k;
      this.camera.rotateX(valueNoise(t * 1.13, 17) * 0.0022 * k);
      this.camera.rotateZ(valueNoise(t * 0.87, 41) * 0.0028 * k);
    }
    if (this.devView) {
      this.camera.position.set(...this.devView.eye);
      this.camera.lookAt(...this.devView.at);
    }

    this.fov += (fovTarget - this.fov) * damp(3, dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
