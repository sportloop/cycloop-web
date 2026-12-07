import * as THREE from "three";
import type { BikeAnchors, BikeColors, BikeDesign } from "./types";
import { aeroTube, at, chain, chainring, crank, curve, flatBar, ink, mat, saddle, tube, v } from "./parts";
import {
  airShock,
  bottle,
  caliper,
  cantilever,
  centre,
  dropperPost,
  flaredDropBar,
  lerp3,
  mtbControls,
  pair,
  pivot,
  rearAxleFrom,
  rigidFork,
  seatLine,
  seatpost,
  softBag,
  steering,
  stem,
  suspensionFork,
  wheelB,
} from "./setB-parts";
import { toonColor } from "../toon";

/**
 * Set B: dirt bikes. Gravel, cyclocross, XC hardtail and full-suspension
 * trail. Each is built with its BB at z = 0 and then centred on the wheelbase.
 */

const cranks = (bb: THREE.Vector3, len: number, flat = false): [THREE.Object3D, THREE.Object3D] => [
  at(crank(len, -1, mat.darkAlloy(), flat), bb.clone().setX(-0.075)),
  at(crank(len, 1, mat.darkAlloy(), flat), bb.clone().setX(0.075)),
];

/** Unit normal of a side-view line a→b, pointing up/back (for bottles). */
const upNormal = (a: THREE.Vector3, b: THREE.Vector3) => {
  const d = new THREE.Vector3().subVectors(b, a).normalize();
  return v(0, d.z, -d.y).multiplyScalar(d.z >= 0 ? 1 : -1);
};

/* ------------------------------------------------------------------ */
/* 1. Gravel                                                            */
/* ------------------------------------------------------------------ */

export const gravelWanderer: BikeDesign = {
  id: "gravel-wanderer",
  name: "Wanderlust",
  category: "gravel",
  description: "Bag-laden gravel rig with flared drops and tan-wall 42s, happiest where the tarmac ends.",
  defaultColors: { frame: "#6f8f5e", accent: "#e8a33d" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.355;
    const T = 0.021;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const bb = v(0, 0.28, 0);
    const rearAxle = rearAxleFrom(bb, 0.44, R);
    const st = steering(v(0, 0.855, 0.39), 70.5, 0.15, 0.05, R);
    const seatAngle = 73.5;
    const saddleTop = seatLine(bb, seatAngle, 0.725);
    const seatTop = seatLine(bb, seatAngle, 0.5);
    const ttRear = seatLine(bb, seatAngle, 0.475);
    const ttFront = st.headTop.clone().addScaledVector(st.up, -0.025);
    const dtFront = st.headBottom.clone().addScaledVector(st.up, 0.025);
    const { parts: stemParts, clamp } = stem(st, 0.025, 0.07, -6, mat.black());
    const hands = v(0.205, clamp.y, clamp.z + 0.065);

    const anchors: BikeAnchors = {
      wheelRadius: R,
      rearAxle,
      frontAxle: st.frontAxle,
      bottomBracket: bb,
      crankLength: 0.17,
      saddle: saddleTop,
      hands,
      posture: 0.4,
    };

    const frame = new THREE.Group();
    const ssTop = seatLine(bb, seatAngle, 0.455);
    frame.add(
      tube(bb, seatTop, 0.019, P, 0.017),
      tube(ttRear, ttFront, 0.018, P, 0.018),
      tube(bb, dtFront, 0.025, P, 0.021),
      tube(st.headBottom.clone().addScaledVector(st.up, -0.012), st.headTop, 0.025, P, 0.021, 10),
      ...pair(v(0.03, bb.y, bb.z - 0.02), v(0.066, R, rearAxle.z), 0.012, P, 0.009),
      ...pair(v(0.018, ssTop.y, ssTop.z), v(0.066, R + 0.012, rearAxle.z + 0.008), 0.0105, P, 0.008),
      tube(v(-0.075, R, rearAxle.z), v(0.075, R, rearAxle.z), 0.008, mat.darkAlloy(), 0.008, 6),
      tube(v(-0.07, R, st.frontAxle.z), v(0.07, R, st.frontAxle.z), 0.008, mat.darkAlloy(), 0.008, 6),
      ...seatpost(seatTop, saddleTop),
      saddle(saddleTop, mat.black()),
      ...stemParts,
      flaredDropBar(hands, mat.black(), A),
      chainring(bb, 0.085),
      ...chain(bb, rearAxle, 0.085, 0.045),
      caliper(rearAxle, new THREE.Vector3().subVectors(bb, rearAxle).normalize().add(v(0, 0.5, 0)), 0.08),
      caliper(st.frontAxle, st.up.clone().addScaledVector(st.fwd, -0.4), 0.08)
    );
    const fork = rigidFork(st, P);
    frame.add(fork.group);

    // Half-frame bag under the top tube
    const bag = (f: number, drop: number) => lerp3(ttRear, ttFront, f).add(v(0, -drop, 0));
    const b0 = bag(0.08, 0.03);
    const b1 = bag(0.8, 0.03);
    const b2 = bag(0.76, 0.11);
    const b3 = bag(0.12, 0.13);
    const bagMat = toonColor("#2f3438", ink);
    frame.add(
      softBag(
        [
          [b0.z, b0.y],
          [b1.z, b1.y],
          [b2.z, b2.y],
          [b3.z, b3.y],
        ],
        0.055,
        bagMat
      ),
      // zip line in accent
      tube(lerp3(b0, b1, 0.03).add(v(0.03, -0.012, 0)), lerp3(b0, b1, 0.97).add(v(0.03, -0.012, 0)), 0.003, A, 0.003, 4)
    );
    // Bento box on the top tube behind the stem
    const bt0 = lerp3(ttRear, ttFront, 0.7);
    const bt1 = lerp3(ttRear, ttFront, 0.94);
    frame.add(
      softBag(
        [
          [bt0.z, bt0.y + 0.015],
          [bt1.z, bt1.y + 0.015],
          [bt1.z - 0.005, bt1.y + 0.07],
          [bt0.z + 0.02, bt0.y + 0.06],
        ],
        0.05,
        bagMat
      )
    );
    // Bottle on the down tube and one under it
    frame.add(
      bottle(lerp3(bb, dtFront, 0.18), lerp3(bb, dtFront, 0.5), upNormal(bb, dtFront), "#f1f5f9"),
      bottle(lerp3(bb, dtFront, 0.3), lerp3(bb, dtFront, 0.62), upNormal(bb, dtFront).negate(), accent)
    );
    // Cargo cages with dry bags on both fork legs
    for (const s of [-1, 1]) {
      const p0 = fork.legPoint(s, 0.3).add(v(s * 0.045, 0, 0));
      const p1 = fork.legPoint(s, 0.72).add(v(s * 0.045, 0, 0));
      frame.add(tube(p0, p1, 0.034, A, 0.034, 10), tube(lerp3(p0, p1, 0.45), lerp3(p0, p1, 0.55), 0.036, mat.black(), 0.036, 10));
    }

    const rw = { radius: R, tyre: T, tread: "file" as const, sidewall: "#c99a5b", spokes: 24, rotor: 0.08 };
    return centre({
      frame,
      rearWheel: at(wheelB({ ...rw, cassette: 0.05 }), rearAxle),
      frontWheel: at(wheelB(rw), st.frontAxle),
      cranks: cranks(bb, 0.17),
      anchors,
    });
  },
};

/* ------------------------------------------------------------------ */
/* 2. Cyclocross                                                        */
/* ------------------------------------------------------------------ */

export const cxMudslinger: BikeDesign = {
  id: "cx-mudslinger",
  name: "Mudslinger",
  category: "cyclocross",
  description: "Steep, twitchy 'cross racer: high BB, cantilever brakes, shoulder-flat top tube and fresh mud.",
  defaultColors: { frame: "#f97316", accent: "#1e3a8a" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.343;
    const T = 0.0165;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const bb = v(0, 0.3, 0);
    const rearAxle = rearAxleFrom(bb, 0.42, R);
    const st = steering(v(0, 0.87, 0.38), 71.5, 0.14, 0.047, R);
    const seatAngle = 73.5;
    const saddleTop = seatLine(bb, seatAngle, 0.72);
    const seatTop = seatLine(bb, seatAngle, 0.55);
    const ttRear = seatLine(bb, seatAngle, 0.52);
    const ttFront = st.headTop.clone().addScaledVector(st.up, -0.03);
    const dtFront = st.headBottom.clone().addScaledVector(st.up, 0.025);
    const { parts: stemParts, clamp } = stem(st, 0.02, 0.09, -6, mat.black());
    const hands = v(0.205, clamp.y, clamp.z + 0.06);

    const anchors: BikeAnchors = {
      wheelRadius: R,
      rearAxle,
      frontAxle: st.frontAxle,
      bottomBracket: bb,
      crankLength: 0.1725,
      saddle: saddleTop,
      hands,
      posture: 0.5,
    };

    const frame = new THREE.Group();
    const ssTop = seatLine(bb, seatAngle, 0.5);
    const csEnd = v(0.064, R, rearAxle.z);
    const ssEnd = v(0.064, R + 0.012, rearAxle.z + 0.008);
    frame.add(
      tube(bb, seatTop, 0.0185, P, 0.0165),
      // flattened, near-level top tube for shouldering
      aeroTube(ttRear, ttFront, 0.036, 0.022, P),
      tube(bb, dtFront, 0.024, P, 0.02),
      tube(st.headBottom.clone().addScaledVector(st.up, -0.012), st.headTop, 0.022, P, 0.02, 10),
      ...pair(v(0.03, bb.y, bb.z - 0.02), csEnd, 0.012, P, 0.009),
      ...pair(v(0.018, ssTop.y, ssTop.z), ssEnd, 0.0095, P, 0.0075),
      tube(v(-0.07, R, rearAxle.z), v(0.07, R, rearAxle.z), 0.007, mat.darkAlloy(), 0.007, 6),
      ...seatpost(seatTop, saddleTop, mat.alloy()),
      saddle(saddleTop, A),
      ...stemParts,
      flaredDropBar(hands, mat.black(), mat.black(), 0.15),
      chainring(bb, 0.08),
      ...chain(bb, rearAxle, 0.08, 0.04)
    );
    // Chainring guard
    const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.003, 20), mat.alloy());
    guard.rotation.z = Math.PI / 2;
    guard.position.copy(bb).setX(0.064);
    frame.add(guard);
    const fork = rigidFork(st, mat.black(), 0.054, 0.11);
    frame.add(fork.group);

    // Front cantilevers: bosses on the fork legs at brake-track radius
    const brakeR = R - T * 2.1;
    const legT = (() => {
      let best = 0;
      let err = Infinity;
      for (let t = 0.3; t <= 1; t += 0.01) {
        const d = Math.abs(fork.legPoint(1, t).setX(0).distanceTo(st.frontAxle) - brakeR);
        if (d < err) {
          err = d;
          best = t;
        }
      }
      return best;
    })();
    const zero = v(0, 0, 0);
    const fBoss = fork.legPoint(1, legT);
    const fYoke = st.frontAxle.clone().add(fBoss.clone().setX(0).sub(st.frontAxle).normalize().multiplyScalar(R + 0.03));
    const hanger = st.headTop.clone().addScaledVector(st.fwd, 0.035).addScaledVector(st.up, 0.01);
    for (const s of [-1, 1] as const) {
      const c = cantilever(fBoss, s, zero);
      frame.add(c.group, tube(c.tip, fYoke, 0.0018, mat.black(), 0.0018, 3));
    }
    frame.add(curve([fYoke, lerp3(fYoke, hanger, 0.5).addScaledVector(st.fwd, 0.03), hanger], 0.0028, mat.black(), 6));
    // Rear cantilevers on the seat stays
    const ssPoint = (s: number, f: number) => lerp3(ssEnd.clone().setX(s * ssEnd.x), v(s * 0.018, ssTop.y, ssTop.z), f);
    let rf = 0;
    for (let f = 0; f <= 1; f += 0.01) {
      if (ssPoint(1, f).setX(0).distanceTo(rearAxle) >= brakeR) {
        rf = f;
        break;
      }
    }
    const rBoss = ssPoint(1, rf);
    const rYoke = rearAxle.clone().add(rBoss.clone().setX(0).sub(rearAxle).normalize().multiplyScalar(R + 0.035));
    const rHanger = seatLine(bb, seatAngle, 0.49).add(v(0, 0, -0.035));
    for (const s of [-1, 1] as const) {
      const c = cantilever(rBoss, s, zero);
      frame.add(c.group, tube(c.tip, rYoke, 0.0018, mat.black(), 0.0018, 3));
    }
    frame.add(tube(rYoke, rHanger, 0.0028, mat.black(), 0.0028, 4));
    // Top-routed cables along the top tube
    frame.add(
      tube(ttRear.clone().add(v(0.008, 0.014, 0.01)), ttFront.clone().add(v(0.008, 0.014, -0.02)), 0.0028, mat.black(), 0.0028, 4),
      curve([ttFront.clone().add(v(0.008, 0.014, -0.02)), ttFront.clone().add(v(0.03, 0.06, 0.04)), hands.clone().add(v(-0.02, 0, -0.06))], 0.0028, mat.black(), 6)
    );
    // Accent decal band on the seat tube
    frame.add(tube(seatLine(bb, seatAngle, 0.36), seatLine(bb, seatAngle, 0.42), 0.0195, A, 0.0195, 8));
    // Mud splats
    const mud = toonColor("#6b4a2b", ink);
    const splat = new THREE.IcosahedronGeometry(0.014, 0);
    const splats: [THREE.Vector3, number][] = [
      [lerp3(bb, rearAxle, 0.45).setX(0.045), 1.1],
      [lerp3(bb, rearAxle, 0.7).setX(-0.05), 0.9],
      [lerp3(bb, dtFront, 0.15).add(v(0, -0.02, 0.01)), 1.4],
      [lerp3(bb, dtFront, 0.35).add(v(0.012, -0.018, 0.012)), 1],
      [fork.legPoint(1, 0.75).add(v(0.008, 0, 0)), 0.9],
      [fork.legPoint(-1, 0.55).add(v(-0.008, 0, 0)), 1.1],
      [bb.clone().add(v(0, -0.03, 0)), 1.6],
      [ssPoint(1, 0.25).add(v(0.006, 0, 0)), 0.8],
    ];
    for (const [p, s] of splats) {
      const m = new THREE.Mesh(splat, mud);
      m.position.copy(p);
      m.scale.set(s, s * 0.7, s * 1.3);
      frame.add(m);
    }

    const rw = { radius: R, tyre: T, tread: "cx" as const, rimMaterial: mat.alloy(), rimDepth: 0.02, spokes: 24, hubHalf: 0.045 };
    return centre({
      frame,
      rearWheel: at(wheelB({ ...rw, cassette: 0.045 }), rearAxle),
      frontWheel: at(wheelB(rw), st.frontAxle),
      cranks: cranks(bb, 0.1725),
      anchors,
    });
  },
};

/* ------------------------------------------------------------------ */
/* 3. XC hardtail                                                       */
/* ------------------------------------------------------------------ */

export const xcHardtail: BikeDesign = {
  id: "mtb-xc-hardtail",
  name: "Ridgeline",
  category: "mtb",
  description: "Lean 29er cross-country hardtail with a 110 mm fork, dropper post and a race plate.",
  defaultColors: { frame: "#0ea5e9", accent: "#f8fafc" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.37;
    const T = 0.03;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const bb = v(0, 0.315, 0);
    const rearAxle = rearAxleFrom(bb, 0.43, R);
    const st = steering(v(0, 0.925, 0.435), 68.5, 0.1, 0.044, R);
    const seatAngle = 74;
    const saddleTop = seatLine(bb, seatAngle, 0.73);
    const seatTop = seatLine(bb, seatAngle, 0.43);
    const ttRear = seatLine(bb, seatAngle, 0.405);
    const ttFront = st.headTop.clone().addScaledVector(st.up, -0.02);
    const dtFront = st.headBottom.clone().addScaledVector(st.up, 0.03);
    const { parts: stemParts, clamp } = stem(st, 0.02, 0.075, -6, mat.black());
    const halfW = 0.37;
    const hands = v(halfW - 0.05, clamp.y, clamp.z);

    const anchors: BikeAnchors = {
      wheelRadius: R,
      rearAxle,
      frontAxle: st.frontAxle,
      bottomBracket: bb,
      crankLength: 0.175,
      saddle: saddleTop,
      hands,
      posture: 0.3,
    };

    const frame = new THREE.Group();
    const ssTop = seatLine(bb, seatAngle, 0.38);
    frame.add(
      tube(bb, seatTop, 0.019, P, 0.018),
      tube(ttRear, ttFront, 0.02, P, 0.021),
      aeroTube(bb.clone().add(v(0, 0.01, 0.015)), dtFront, 0.046, 0.058, P),
      tube(st.headBottom.clone().addScaledVector(st.up, -0.015), st.headTop, 0.027, P, 0.023, 10),
      // dropped drive-side-style chainstays
      ...pair(v(0.035, bb.y - 0.01, bb.z - 0.02), v(0.072, R - 0.004, rearAxle.z + 0.01), 0.0135, P, 0.01),
      ...pair(v(0.02, ssTop.y, ssTop.z), v(0.072, R + 0.014, rearAxle.z + 0.012), 0.0105, P, 0.009),
      tube(v(-0.08, R, rearAxle.z), v(0.08, R, rearAxle.z), 0.008, mat.darkAlloy(), 0.008, 6),
      tube(lerp3(bb, seatTop, 0.55), lerp3(bb, seatTop, 0.7), 0.0195, A, 0.0195, 8),
      dropperPost(seatTop, saddleTop),
      saddle(saddleTop, mat.black()),
      ...stemParts,
      flatBar(clamp, halfW, mat.black()),
      mtbControls(clamp, halfW, 0),
      chainring(bb, 0.075),
      ...chain(bb, rearAxle, 0.075, 0.055),
      caliper(rearAxle, new THREE.Vector3().subVectors(seatTop, rearAxle).normalize().add(v(0, -0.6, 0.2)), 0.08, 0.055),
      caliper(st.frontAxle, st.up.clone().addScaledVector(st.fwd, -0.4), 0.09, 0.058)
    );
    const fork = suspensionFork(st, { stanchionR: 0.016, lowerR: 0.021, lowerLen: R + 0.035, crown: mat.black(), lowers: A });
    frame.add(fork.group);
    // Race number plate on the bar
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.004), toonColor("#fdfdf8", ink));
    plate.position.copy(clamp).add(v(0, -0.065, 0.03));
    plate.rotation.x = -0.15;
    const plateBand = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.022, 0.006), P);
    plateBand.position.copy(plate.position).add(v(0, 0.045, 0.002));
    plateBand.rotation.x = -0.15;
    frame.add(plate, plateBand);
    // Bottle in the main triangle
    frame.add(bottle(lerp3(bb, dtFront, 0.22), lerp3(bb, dtFront, 0.55), upNormal(bb, dtFront), "#fde047"));

    const rw = { radius: R, tyre: T, tread: "xc" as const, spokes: 28, hubHalf: 0.055 };
    return centre({
      frame,
      rearWheel: at(wheelB({ ...rw, rotor: 0.08, cassette: 0.058 }), rearAxle),
      frontWheel: at(wheelB({ ...rw, rotor: 0.09 }), st.frontAxle),
      cranks: cranks(bb, 0.175),
      anchors,
    });
  },
};

/* ------------------------------------------------------------------ */
/* 4. Full-suspension trail                                             */
/* ------------------------------------------------------------------ */

export const trailFullSus: BikeDesign = {
  id: "mtb-trail-fs",
  name: "Switchback",
  category: "mtb",
  description: "Slack 150 mm full-suspension trail bike on chunky 27.5 rubber — built to plough, then pedal back up.",
  defaultColors: { frame: "#7c3aed", accent: "#a3e635" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.357;
    const T = 0.033;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const bb = v(0, 0.34, 0);
    const rearAxle = rearAxleFrom(bb, 0.435, R);
    const st = steering(v(0, 0.965, 0.465), 65, 0.11, 0.044, R);
    const seatAngle = 76;
    const saddleTop = seatLine(bb, seatAngle, 0.735);
    const seatTop = seatLine(bb, seatAngle, 0.42);
    const ttRear = seatLine(bb, seatAngle, 0.44);
    const ttFront = st.headTop.clone().addScaledVector(st.up, -0.02);
    const dtStart = bb.clone().add(v(0, 0.02, 0.04));
    const dtFront = st.headBottom.clone().addScaledVector(st.up, 0.03);
    const { parts: stemParts, clamp } = stem(st, 0.02, 0.045, 0, mat.black());
    const halfW = 0.39;
    const rise = 0.03;
    const hands = v(halfW - 0.05, clamp.y + rise, clamp.z);

    const anchors: BikeAnchors = {
      wheelRadius: R,
      rearAxle,
      frontAxle: st.frontAxle,
      bottomBracket: bb,
      crankLength: 0.17,
      saddle: saddleTop,
      hands,
      posture: 0.25,
    };

    // Rear suspension layout (four-bar, Horst link)
    const pMain = v(0, bb.y + 0.085, bb.z + 0.005);
    const pHorst = v(0, R - 0.02, rearAxle.z + 0.065);
    const pRocker = seatLine(bb, seatAngle, 0.37);
    const pRockFront = pRocker.clone().add(v(0, 0.025, 0.085));
    const pRockRear = pRocker.clone().add(v(0, 0.025, -0.075));
    // Shock lower mount on the down tube, ~225 mm eye-to-eye
    const dtDir = new THREE.Vector3().subVectors(dtFront, dtStart);
    const dtN = upNormal(dtStart, dtFront);
    let shockLow = dtStart.clone();
    let bestErr = Infinity;
    for (let t = 0.1; t <= 0.7; t += 0.01) {
      const p = dtStart.clone().addScaledVector(dtDir, t).addScaledVector(dtN, 0.045);
      const err = Math.abs(p.distanceTo(pRockFront) - 0.225);
      if (err < bestErr) {
        bestErr = err;
        shockLow = p;
      }
    }

    const frame = new THREE.Group();
    frame.add(
      tube(bb, seatTop, 0.021, P, 0.019),
      tube(ttRear, ttFront, 0.021, P, 0.022),
      aeroTube(dtStart, dtFront, 0.052, 0.066, P),
      tube(st.headBottom.clone().addScaledVector(st.up, -0.015), st.headTop, 0.029, P, 0.025, 10),
      // gusset + shock mount tab
      tube(ttRear.clone().add(v(0, -0.06, 0.012)), lerp3(ttRear, ttFront, 0.2), 0.012, P, 0.012, 6),
      tube(shockLow, shockLow.clone().addScaledVector(dtN, -0.04), 0.012, P, 0.016, 6),
      // BB / pivot forging
      tube(bb.clone().add(v(0, -0.02, 0.02)), pMain, 0.028, P, 0.022, 8),
      // swingarm: chainstays to the Horst pivot, dropouts, seat stays to the rocker
      ...pair(v(0.042, pMain.y, pMain.z), v(0.07, pHorst.y, pHorst.z), 0.016, P, 0.012),
      ...pair(v(0.07, pHorst.y, pHorst.z), v(0.072, R, rearAxle.z), 0.012, A, 0.012),
      ...pair(v(0.072, R + 0.01, rearAxle.z + 0.005), v(0.034, pRockRear.y, pRockRear.z), 0.013, A, 0.011),
      tube(lerp3(v(-0.06, R, rearAxle.z), v(-0.03, pRockRear.y, pRockRear.z), 0.6), lerp3(v(0.06, R, rearAxle.z), v(0.03, pRockRear.y, pRockRear.z), 0.6), 0.008, A, 0.008, 6),
      tube(v(-0.082, R, rearAxle.z), v(0.082, R, rearAxle.z), 0.009, mat.darkAlloy(), 0.009, 6),
      // rocker link: plates on both sides
      ...pair(v(0.03, pRocker.y, pRocker.z), v(0.03, pRockFront.y, pRockFront.z), 0.012, A, 0.01),
      ...pair(v(0.03, pRocker.y, pRocker.z), v(0.034, pRockRear.y, pRockRear.z), 0.012, A, 0.01),
      ...pair(v(0.03, pRockFront.y, pRockFront.z), v(0.034, pRockRear.y, pRockRear.z), 0.008, A, 0.008),
      pivot(pMain, 0.11),
      pivot(pHorst, 0.16, 0.009),
      pivot(pRocker, 0.08),
      pivot(pRockRear, 0.085, 0.009),
      airShock(shockLow, pRockFront, A, mat.black()),
      dropperPost(seatTop, saddleTop),
      saddle(saddleTop, mat.black()),
      ...stemParts,
      flatBar(clamp, halfW, mat.black(), rise),
      mtbControls(clamp, halfW, rise),
      chainring(bb, 0.07),
      ...chain(bb, rearAxle, 0.07, 0.055),
      caliper(rearAxle, new THREE.Vector3().subVectors(pRockRear, rearAxle).normalize().add(v(0, -0.5, 0.3)), 0.09, 0.055),
      caliper(st.frontAxle, st.up.clone().addScaledVector(st.fwd, -0.4), 0.1, 0.06)
    );
    // Chain guide / bash guard
    const bash = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.004, 16), mat.black());
    bash.rotation.z = Math.PI / 2;
    bash.position.copy(bb).setX(0.068);
    frame.add(bash);
    const fork = suspensionFork(st, { stanchionR: 0.018, lowerR: 0.024, lowerLen: R + 0.04, crown: mat.black(), lowers: mat.black(), legHalf: 0.06 });
    frame.add(fork.group);
    // fork decals in accent
    for (const s of [-1, 1]) frame.add(tube(fork.at(s, 0.17), fork.at(s, 0.27), 0.0245, A, 0.0252, 6));

    const rw = { radius: R, tyre: T, tread: "trail" as const, spokes: 24, hubHalf: 0.055, rimDepth: 0.02 };
    return centre({
      frame,
      rearWheel: at(wheelB({ ...rw, rotor: 0.09, cassette: 0.058 }), rearAxle),
      frontWheel: at(wheelB({ ...rw, rotor: 0.1 }), st.frontAxle),
      cranks: cranks(bb, 0.17, true),
      anchors,
    });
  },
};

export const BIKES_B: BikeDesign[] = [gravelWanderer, cxMudslinger, xcHardtail, trailFullSus];
