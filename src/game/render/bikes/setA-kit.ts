import * as THREE from "three";
import { curve, mat, tube, v } from "./parts";

/**
 * Helpers for the set-A bikes: frame geometry solver + small bespoke parts.
 */

const DEG = Math.PI / 180;

export type GeoParams = {
  /** Wheel radius */
  R: number;
  rearZ: number;
  frontZ: number;
  bbZ: number;
  /** Bottom-bracket drop below the axles */
  bbDrop: number;
  /** Head angle (deg) */
  headAngle: number;
  /** Fork axle-to-crown, measured along the steering axis */
  forkLength: number;
  /** Fork offset / rake */
  rake: number;
  headTube: number;
  /** Seat angle (deg) */
  seatAngle: number;
  /** BB centre to saddle top along the seat axis */
  saddleHeight: number;
};

export type FrameGeo = {
  rearAxle: THREE.Vector3;
  frontAxle: THREE.Vector3;
  bb: THREE.Vector3;
  headBottom: THREE.Vector3;
  headTop: THREE.Vector3;
  /** Unit vector up the steering axis */
  steer: THREE.Vector3;
  /** Unit vector up the seat tube */
  seatDir: THREE.Vector3;
  saddle: THREE.Vector3;
  /** Point on the seat axis at distance `d` from the BB */
  seatAt(d: number): THREE.Vector3;
};

/** Solve the frame's key points from classic geometry numbers. */
export function frameGeo(p: GeoParams): FrameGeo {
  const rearAxle = v(0, p.R, p.rearZ);
  const frontAxle = v(0, p.R, p.frontZ);
  const bb = v(0, p.R - p.bbDrop, p.bbZ);
  const ha = p.headAngle * DEG;
  const steer = v(0, Math.sin(ha), -Math.cos(ha));
  const normal = v(0, Math.cos(ha), Math.sin(ha)); // forward-perpendicular to steer
  const headBottom = frontAxle.clone().addScaledVector(steer, p.forkLength).addScaledVector(normal, -p.rake);
  const headTop = headBottom.clone().addScaledVector(steer, p.headTube);
  const sa = p.seatAngle * DEG;
  const seatDir = v(0, Math.sin(sa), -Math.cos(sa));
  const seatAt = (d: number) => bb.clone().addScaledVector(seatDir, d);
  return { rearAxle, frontAxle, bb, headBottom, headTop, steer, seatDir, saddle: seatAt(p.saddleHeight), seatAt };
}

export const lerp = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);
export const withX = (p: THREE.Vector3, x: number) => p.clone().setX(x);

/** Left/right pair of round tubes (stays, fork legs). */
export function pairTube(a: THREE.Vector3, b: THREE.Vector3, xa: number, xb: number, r: number, m: THREE.Material, rB = r, seg = 6) {
  return [-1, 1].map((s) => tube(withX(a, s * xa), withX(b, s * xb), r, m, rB, seg));
}

/** Flattened (aero) pair of tubes. */
export function aeroPair(a: THREE.Vector3, b: THREE.Vector3, xa: number, xb: number, width: number, depth: number, m: THREE.Material) {
  return [-1, 1].map((s) => {
    const t = tube(withX(a, s * xa), withX(b, s * xb), 0.5, m, 0.5, 10);
    t.scale.set(width, 1, depth);
    return t;
  });
}

export function box(w: number, h: number, d: number, m: THREE.Material, p: THREE.Vector3, rotX = 0) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.copy(p);
  b.rotation.x = rotX;
  b.castShadow = true;
  return b;
}

/** Lateral cylinder (axis along X) — BB shells, hubs, cogs. */
export function lateralDisc(r: number, len: number, m: THREE.Material, p: THREE.Vector3, seg = 16, rOut = r) {
  const c = new THREE.Mesh(new THREE.CylinderGeometry(r, rOut, len, seg), m);
  c.rotation.z = Math.PI / 2; // local +Y -> world -X (radius `r` inboard)
  c.position.copy(p);
  return c;
}

/** Rear dropouts at the axle. */
export function dropouts(axle: THREE.Vector3, m: THREE.Material, x = 0.062) {
  return [-1, 1].map((s) => box(0.008, 0.04, 0.035, m, withX(axle, s * x)));
}

/** Cassette + rear derailleur on the drive side. */
export function drivetrainRear(axle: THREE.Vector3) {
  const g = new THREE.Group();
  g.add(lateralDisc(0.05, 0.035, mat.alloy(), withX(axle, 0.052), 16, 0.028));
  const rd = mat.darkAlloy();
  g.add(box(0.014, 0.075, 0.03, rd, v(0.072, axle.y - 0.06, axle.z + 0.015), 0.25));
  g.add(lateralDisc(0.013, 0.01, mat.black(), v(0.072, axle.y - 0.095, axle.z + 0.03), 8));
  return g;
}

/** Front derailleur clamped to the seat tube just above the chainring. */
export function frontDerailleur(p: THREE.Vector3) {
  return box(0.012, 0.03, 0.06, mat.darkAlloy(), withX(p, 0.045));
}

/** Disc-brake rotor added to a wheel group (non-drive side, spins with it). */
export function addRotor(wheelGroup: THREE.Object3D, r = 0.08) {
  wheelGroup.add(lateralDisc(r, 0.003, mat.alloy(), v(-0.058, 0, 0), 16));
  return wheelGroup;
}

/** Flat-mount disc caliper on the frame. */
export function discCaliper(p: THREE.Vector3) {
  return box(0.022, 0.035, 0.06, mat.darkAlloy(), withX(p, -0.06));
}

/** Rim-brake caliper (dual pivot) seen from the side. */
export function rimCaliper(p: THREE.Vector3, rotX: number) {
  const g = new THREE.Group();
  g.add(box(0.012, 0.03, 0.022, mat.alloy(), v(0, -0.01, 0)));
  for (const s of [-1, 1]) g.add(box(0.008, 0.05, 0.016, mat.alloy(), v(s * 0.03, -0.03, 0)));
  g.add(box(0.07, 0.01, 0.016, mat.alloy(), v(0, -0.005, 0)));
  g.position.copy(p);
  g.rotation.x = rotX;
  return g;
}

/** Thin coloured ring decal on both faces of a deep rim (spins with the wheel). */
export function addRimDecal(wheelGroup: THREE.Object3D, rOuter: number, rInner: number, m: THREE.Material, x = 0.0125) {
  for (const s of [-1, 1]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(rInner, rOuter, 24), m);
    ring.rotation.y = (s * Math.PI) / 2;
    ring.position.x = s * x;
    wheelGroup.add(ring);
  }
  return wheelGroup;
}

/** Water bottle along a tube direction, centred at `p`. */
export function bottle(p: THREE.Vector3, dir: THREE.Vector3, m: THREE.Material) {
  const a = p.clone().addScaledVector(dir, -0.1);
  const b = p.clone().addScaledVector(dir, 0.1);
  return [tube(a, b, 0.034, m, 0.034, 8), tube(b, b.clone().addScaledVector(dir, 0.025), 0.014, mat.black(), 0.01, 6)];
}

/** Same shape as parts.dropBar but with a lighter triangle budget. `hands` = right hood. */
export function dropBarLite(hands: THREE.Vector3, material: THREE.Material, segments = 12) {
  const x = hands.x;
  const c = hands;
  const g = new THREE.Group();
  g.add(tube(v(-x, c.y, c.z - 0.06), v(x, c.y, c.z - 0.06), 0.013, material));
  for (const s of [-1, 1]) {
    g.add(
      curve(
        [v(s * x, c.y, c.z - 0.06), v(s * x, c.y + 0.01, c.z + 0.03), v(s * x, c.y - 0.06, c.z + 0.08), v(s * x, c.y - 0.14, c.z + 0.04), v(s * x, c.y - 0.15, c.z - 0.04)],
        0.012,
        material,
        segments
      )
    );
    g.add(tube(v(s * x, c.y - 0.005, c.z - 0.005), v(s * x, c.y + 0.03, c.z + 0.05), 0.016, mat.black(), 0.016, 6));
  }
  return g;
}

/** Rim-brake caliper placed just outside the tyre, pointing at the axle along `dir`. */
export function rimCaliperAt(axle: THREE.Vector3, dir: THREE.Vector3, R: number) {
  const d = dir.clone().normalize();
  return rimCaliper(axle.clone().addScaledVector(d, R + 0.04), Math.atan2(d.z, d.y));
}
