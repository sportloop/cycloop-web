import * as THREE from "three";
import type { BikeAnchors, BikeColors, BikeDesign } from "./types";
import { aeroTube, at, chain, crank, curve, mat, saddle, tube, v, wheel } from "./parts";
import {
  addRimDecal,
  addRotor,
  aeroPair,
  bottle,
  box,
  discCaliper,
  drivetrainRear,
  dropBarLite,
  dropouts,
  frameGeo,
  frontDerailleur,
  lateralDisc,
  lerp,
  pairTube,
  rimCaliperAt,
  withX,
} from "./setA-kit";

const cranksAt = (bb: THREE.Vector3, len: number, m?: THREE.Material): [THREE.Object3D, THREE.Object3D] => [
  at(crank(len, -1, m), withX(bb, -0.075)),
  at(crank(len, 1, m), withX(bb, 0.075)),
];

/* ------------------------------------------------------------------------ */
/* 1. Aero road race bike                                                    */
/* ------------------------------------------------------------------------ */

export const aeroSlipstream: BikeDesign = {
  id: "aero-slipstream",
  name: "Slipstream",
  category: "aero",
  description: "Truncated-aero race machine with dropped stays, a one-piece cockpit and 60 mm carbon hoops.",
  defaultColors: { frame: "#dc2626", accent: "#f8fafc" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.34;
    const g = frameGeo({
      R,
      rearZ: -0.5,
      frontZ: 0.505,
      bbZ: -0.085,
      bbDrop: 0.07,
      headAngle: 73.2,
      forkLength: 0.37,
      rake: 0.045,
      headTube: 0.13,
      seatAngle: 73.5,
      saddleHeight: 0.735,
    });
    const { rearAxle, frontAxle, bb, headBottom, headTop, steer } = g;
    const crankLength = 0.1725;
    const hands = v(0.2, 0.875, headTop.z + 0.155);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength, saddle: g.saddle, hands, posture: 0.65 };

    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();
    const seatTop = g.seatAt(0.5);
    const stayJoin = g.seatAt(0.35); // dropped seat stays
    const steererTop = headTop.clone().addScaledVector(steer, 0.025);
    const barC = v(0, hands.y, hands.z - 0.06);

    const frame = new THREE.Group();
    frame.add(
      // Main triangle: truncated aero sections
      aeroTube(headBottom.clone().addScaledVector(steer, -0.025), headTop.clone().addScaledVector(steer, 0.012), 0.042, 0.075, P),
      aeroTube(bb, lerp(headBottom, headTop, 0.45), 0.046, 0.07, P),
      aeroTube(seatTop, lerp(headTop, headBottom, 0.12), 0.03, 0.05, P),
      aeroTube(bb, seatTop, 0.032, 0.055, P),
      lateralDisc(0.026, 0.085, P, bb, 14),
      // Seat-tube decal band + down-tube logo stripe
      aeroTube(g.seatAt(0.4), g.seatAt(0.46), 0.034, 0.064, A),
      aeroTube(lerp(bb, headTop, 0.3), lerp(bb, headTop, 0.55), 0.048, 0.072, A),
      // Aero seatpost
      aeroTube(seatTop, g.saddle.clone().addScaledVector(g.seatDir, -0.045), 0.022, 0.05, K),
      // Rear triangle
      ...aeroPair(withX(bb, 0), rearAxle, 0.035, 0.062, 0.016, 0.03, P),
      ...aeroPair(stayJoin, rearAxle.clone().add(v(0, 0.012, 0.008)), 0.018, 0.062, 0.012, 0.026, P),
      ...dropouts(rearAxle, K),
      // Fork: deep aero blades and a fared crown
      box(0.1, 0.03, 0.08, P, headBottom.clone().addScaledVector(steer, -0.01), -(Math.PI / 2 - Math.atan2(steer.y, -steer.z))),
      ...aeroPair(headBottom.clone().addScaledVector(steer, -0.02), frontAxle, 0.036, 0.052, 0.016, 0.042, P),
      // Integrated cockpit: aero top cap + one-piece stem / wing bar
      aeroTube(headTop, steererTop, 0.034, 0.06, K),
      aeroTube(steererTop, barC, 0.03, 0.045, K),
      dropBarLite(hands, K),
      aeroTube(v(-hands.x, barC.y, barC.z), v(hands.x, barC.y, barC.z), 0.014, 0.05, K),
      saddle(g.saddle, K),
      // Drivetrain + disc brakes
      lateralDisc(0.105, 0.006, mat.darkAlloy(), withX(bb, 0.055), 20),
      lateralDisc(0.088, 0.005, mat.darkAlloy(), withX(bb, 0.045), 16),
      ...chain(bb, rearAxle, 0.105, 0.038),
      drivetrainRear(rearAxle),
      frontDerailleur(g.seatAt(0.16)),
      discCaliper(rearAxle.clone().add(v(0, 0.06, -0.045))),
      discCaliper(frontAxle.clone().add(v(0, 0.06, -0.035)))
    );

    const mkWheel = () => {
      const w = wheel({ radius: R, tyre: 0.0135, rimDepth: 0.06, spokes: 16, rimMaterial: K });
      return addRotor(w, 0.08);
    };
    return {
      frame,
      rearWheel: at(mkWheel(), rearAxle),
      frontWheel: at(mkWheel(), frontAxle),
      cranks: cranksAt(bb, crankLength, K),
      anchors,
    };
  },
};

/* ------------------------------------------------------------------------ */
/* 2. Lightweight climbing bike                                              */
/* ------------------------------------------------------------------------ */

export const roadClimber: BikeDesign = {
  id: "road-mountain-goat",
  name: "Mountain Goat",
  category: "road",
  description: "Featherweight climber: skinny round tubes, a compact sloping frame and shallow alloy box rims.",
  defaultColors: { frame: "#ebe5d6", accent: "#e4572e" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.338;
    const g = frameGeo({
      R,
      rearZ: -0.485,
      frontZ: 0.495,
      bbZ: -0.08,
      bbDrop: 0.072,
      headAngle: 73,
      forkLength: 0.368,
      rake: 0.045,
      headTube: 0.15,
      seatAngle: 73,
      saddleHeight: 0.72,
    });
    const { rearAxle, frontAxle, bb, headBottom, headTop, steer } = g;
    const crankLength = 0.17;
    const steererTop = headTop.clone().addScaledVector(steer, 0.055);
    const hands = v(0.2, steererTop.y + 0.025, headTop.z + 0.165);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength, saddle: g.saddle, hands, posture: 0.5 };

    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();
    const Al = mat.alloy();
    const seatTop = g.seatAt(0.47); // compact: low seat cluster
    const ttFront = lerp(headTop, headBottom, 0.1);
    const barC = v(0, hands.y, hands.z - 0.06);
    const bridge = rearAxle.clone().addScaledVector(seatTop.clone().sub(rearAxle).normalize(), R + 0.045);

    const frame = new THREE.Group();
    frame.add(
      tube(headBottom.clone().addScaledVector(steer, -0.015), headTop.clone().addScaledVector(steer, 0.01), 0.019, P),
      tube(bb, lerp(headBottom, headTop, 0.12), 0.02, P, 0.017),
      tube(seatTop, ttFront, 0.0145, P, 0.016),
      tube(bb, seatTop.clone().addScaledVector(g.seatDir, 0.02), 0.016, P),
      lateralDisc(0.021, 0.075, P, bb, 12),
      // accent: head-tube badge + top-tube stripe
      tube(lerp(headBottom, headTop, 0.35), lerp(headBottom, headTop, 0.75), 0.0195, A),
      tube(lerp(seatTop, ttFront, 0.35), lerp(seatTop, ttFront, 0.6), 0.0155, A),
      // long exposed seatpost (compact frame)
      tube(seatTop, g.saddle.clone().addScaledVector(g.seatDir, -0.04), 0.0135, Al),
      tube(seatTop.clone().addScaledVector(g.seatDir, -0.01), seatTop.clone().addScaledVector(g.seatDir, 0.025), 0.019, K),
      // skinny stays
      ...pairTube(bb, rearAxle, 0.03, 0.062, 0.0105, P, 0.0075),
      ...pairTube(seatTop.clone().addScaledVector(g.seatDir, -0.01), rearAxle.clone().add(v(0, 0.012, 0.006)), 0.016, 0.062, 0.0085, P, 0.0065),
      ...dropouts(rearAxle, Al),
      // round, gently-raked fork
      lateralDisc(0.014, 0.085, P, headBottom.clone().addScaledVector(steer, -0.006), 10),
      ...[-1, 1].map((s) => {
        const crown = withX(headBottom.clone().addScaledVector(steer, -0.025), s * 0.038);
        const mid = withX(lerp(crown, frontAxle, 0.6), s * 0.047).add(v(0, 0, 0.012));
        return curve([crown, mid, withX(frontAxle, s * 0.052)], 0.011, P, 8);
      }),
      // classic stem + spacers + round drop bar
      tube(headTop, steererTop, 0.017, K),
      tube(steererTop.clone().add(v(0, -0.012, -0.005)), barC, 0.016, Al),
      dropBarLite(hands, A),
      saddle(g.saddle, K),
      // drivetrain: compact double
      lateralDisc(0.1, 0.006, Al, withX(bb, 0.055), 20),
      lateralDisc(0.085, 0.005, Al, withX(bb, 0.045), 16),
      ...chain(bb, rearAxle, 0.1, 0.04),
      drivetrainRear(rearAxle),
      frontDerailleur(g.seatAt(0.15)),
      // rim brakes
      rimCaliperAt(frontAxle, v(0, 0.985, -0.17), R),
      rimCaliperAt(rearAxle, seatTop.clone().sub(rearAxle), R),
      tube(withX(bridge, -0.03), withX(bridge, 0.03), 0.006, P)
    );

    const mkWheel = () => wheel({ radius: R, tyre: 0.0125, rimDepth: 0.022, spokes: 20, rimMaterial: Al, tyreColor: "#2a211b" });
    return {
      frame,
      rearWheel: at(mkWheel(), rearAxle),
      frontWheel: at(mkWheel(), frontAxle),
      cranks: cranksAt(bb, crankLength, Al),
      anchors,
    };
  },
};

/* ------------------------------------------------------------------------ */
/* 3. Time-trial / triathlon bike                                            */
/* ------------------------------------------------------------------------ */

export const ttGuillotine: BikeDesign = {
  id: "tt-guillotine",
  name: "Guillotine",
  category: "tt",
  description: "Race-against-the-clock missile: steep seat, aerobars with elbow pads, disc rear and tri-spoke front.",
  defaultColors: { frame: "#facc15", accent: "#111827" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.34;
    const g = frameGeo({
      R,
      rearZ: -0.47,
      frontZ: 0.52,
      bbZ: -0.065,
      bbDrop: 0.068,
      headAngle: 72.5,
      forkLength: 0.37,
      rake: 0.05,
      headTube: 0.1,
      seatAngle: 78,
      saddleHeight: 0.72,
    });
    const { rearAxle, frontAxle, bb, headBottom, headTop, steer } = g;
    const crankLength = 0.17;
    const hands = v(0.06, 0.93, 0.55);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength, saddle: g.saddle, hands, posture: 1 };

    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();
    const seatTop = g.seatAt((headTop.y - 0.005 - bb.y) / g.seatDir.y); // horizontal top tube
    const stayJoin = g.seatAt(0.3);
    const steererTop = headTop.clone().addScaledVector(steer, 0.02);
    const baseY = steererTop.y + 0.005;
    const baseZ = steererTop.z + 0.07;

    const frame = new THREE.Group();
    frame.add(
      // Very deep, flat-sided frame
      aeroTube(headBottom.clone().addScaledVector(steer, -0.008), headTop.clone().addScaledVector(steer, 0.01), 0.04, 0.1, P),
      aeroTube(bb, lerp(headBottom, headTop, 0.55), 0.045, 0.085, P),
      aeroTube(seatTop, headTop.clone().add(v(0, -0.01, -0.02)), 0.032, 0.075, P),
      aeroTube(bb.clone().addScaledVector(g.seatDir, -0.01), seatTop, 0.034, 0.085, P),
      lateralDisc(0.027, 0.085, P, bb, 14),
      aeroTube(lerp(seatTop, headTop, 0.2), lerp(seatTop, headTop, 0.75), 0.034, 0.05, A),
      // Steep aero seatpost
      aeroTube(seatTop, g.saddle.clone().addScaledVector(g.seatDir, -0.045), 0.024, 0.06, K),
      ...aeroPair(bb, rearAxle, 0.036, 0.062, 0.016, 0.034, P),
      ...aeroPair(stayJoin, rearAxle.clone().add(v(0, 0.012, 0.008)), 0.02, 0.062, 0.012, 0.03, P),
      ...dropouts(rearAxle, K),
      // Wide aero fork with integrated crown
      box(0.11, 0.032, 0.09, P, headBottom.clone().addScaledVector(steer, -0.012), -(Math.PI / 2 - Math.atan2(steer.y, -steer.z))),
      ...aeroPair(headBottom.clone().addScaledVector(steer, -0.025), frontAxle, 0.042, 0.052, 0.016, 0.05, P),
      // Cockpit: stem, pursuit base bar, pads, extensions
      aeroTube(headTop, steererTop, 0.034, 0.07, K),
      aeroTube(steererTop, v(0, baseY, baseZ), 0.03, 0.04, K),
      aeroTube(v(-0.13, baseY, baseZ), v(0.13, baseY, baseZ), 0.012, 0.04, K),
      ...[-1, 1].map((s) =>
        curve([v(s * 0.12, baseY, baseZ), v(s * 0.19, baseY - 0.003, baseZ + 0.02), v(s * 0.205, baseY - 0.012, baseZ + 0.07), v(s * 0.205, baseY - 0.03, baseZ + 0.12)], 0.012, K, 10)
      ),
      ...[-1, 1].map((s) => tube(v(s * 0.205, baseY - 0.03, baseZ + 0.12), v(s * 0.205, baseY - 0.04, baseZ + 0.16), 0.01, A)),
      ...[-1, 1].flatMap((s) => [
        // pad riser + elbow cup
        tube(v(s * 0.085, baseY, baseZ - 0.005), v(s * 0.085, 0.875, 0.395), 0.011, mat.darkAlloy()),
        box(0.075, 0.018, 0.11, A, v(s * 0.085, 0.885, 0.395)),
        box(0.012, 0.03, 0.1, A, v(s * 0.122, 0.9, 0.395)),
        // extension with ski-tip
        curve([v(s * 0.08, 0.884, 0.36), v(s * 0.072, 0.888, 0.45), v(s * 0.062, 0.905, 0.525), v(s * 0.06, 0.935, 0.556), v(s * 0.06, 0.965, 0.57)], 0.011, K, 10),
        tube(v(s * 0.06, 0.965, 0.57), v(s * 0.06, 0.985, 0.574), 0.008, mat.alloy()),
      ]),
      box(0.04, 0.035, 0.11, K, lerp(seatTop, headTop, 0.82).add(v(0, 0.035, 0))), // top-tube bento box
      saddle(g.saddle, K),
      // Rear hydration: twin bottles behind the saddle
      tube(g.saddle.clone().add(v(0, -0.05, -0.08)), g.saddle.clone().add(v(0, -0.08, -0.17)), 0.008, K),
      ...[-1, 1].flatMap((s) => bottle(g.saddle.clone().add(v(s * 0.038, -0.03, -0.19)), v(0, 0.2, -0.98).normalize(), A)),
      // Drivetrain: big single-ish ring, no visible brakes (integrated)
      lateralDisc(0.115, 0.006, K, withX(bb, 0.055), 20),
      ...chain(bb, rearAxle, 0.115, 0.035),
      drivetrainRear(rearAxle)
    );

    const rear = wheel({ radius: R, tyre: 0.0125, style: "disc", rimMaterial: K });
    addRimDecal(rear, R - 0.06, R - 0.09, P, 0.0155);
    const front = wheel({ radius: R, tyre: 0.0125, style: "tri", rimDepth: 0.055, rimMaterial: A });
    return {
      frame,
      rearWheel: at(rear, rearAxle),
      frontWheel: at(front, frontAxle),
      cranks: cranksAt(bb, crankLength, K),
      anchors,
    };
  },
};

/* ------------------------------------------------------------------------ */
/* 4. Track / fixed-gear bike                                                */
/* ------------------------------------------------------------------------ */

export const trackPista: BikeDesign = {
  id: "track-pista",
  name: "Fixed Idea",
  category: "track",
  description: "Lugged steel velodrome sprinter: dead-level top tube, track drops, one gear and zero brakes.",
  defaultColors: { frame: "#1e6f6a", accent: "#f2c14e" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.339;
    const g = frameGeo({
      R,
      rearZ: -0.465,
      frontZ: 0.485,
      bbZ: -0.075,
      bbDrop: 0.055,
      headAngle: 74.5,
      forkLength: 0.365,
      rake: 0.035,
      headTube: 0.13,
      seatAngle: 74.5,
      saddleHeight: 0.72,
    });
    const { rearAxle, frontAxle, bb, headBottom, headTop, steer } = g;
    const crankLength = 0.165;
    const ttY = headTop.y - 0.025;
    const seatTop = g.seatAt((ttY - bb.y) / g.seatDir.y);
    const ttFront = v(0, ttY, headTop.z + (headTop.y - ttY) * (-steer.z / steer.y));
    const steererTop = headTop.clone().addScaledVector(steer, 0.04);
    const barY = steererTop.y + 0.012;
    const barZ = 0.42;
    const hx = 0.19;
    const hands = v(hx, 0.77, 0.49);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength, saddle: g.saddle, hands, posture: 0.7 };

    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const C = mat.chrome();
    const K = mat.black();
    const lug = (a: THREE.Vector3, b: THREE.Vector3, r: number) => tube(a, b, r, C, r, 8);
    const along = (a: THREE.Vector3, b: THREE.Vector3, d: number) => a.clone().addScaledVector(b.clone().sub(a).normalize(), d);

    const frame = new THREE.Group();
    frame.add(
      // Skinny round steel tubes
      tube(headBottom, headTop, 0.0165, P, 0.0165, 10),
      tube(bb, lerp(headBottom, headTop, 0.4), 0.0155, P),
      tube(seatTop, ttFront, 0.0135, P),
      tube(bb, seatTop.clone().addScaledVector(g.seatDir, 0.02), 0.0145, P),
      // Chrome lugs + shell
      lug(headTop.clone().addScaledVector(steer, -0.035), headTop.clone().addScaledVector(steer, 0.006), 0.0195),
      lug(headBottom.clone().addScaledVector(steer, -0.006), headBottom.clone().addScaledVector(steer, 0.035), 0.0195),
      lug(seatTop.clone().addScaledVector(g.seatDir, -0.03), seatTop.clone().addScaledVector(g.seatDir, 0.025), 0.0175),
      lug(along(seatTop, ttFront, 0), along(seatTop, ttFront, 0.04), 0.0165),
      lug(along(ttFront, seatTop, 0), along(ttFront, seatTop, 0.035), 0.0165),
      lateralDisc(0.021, 0.07, C, bb, 12),
      // accent head-tube badge
      box(0.012, 0.05, 0.022, A, lerp(headBottom, headTop, 0.5).add(v(0, 0, 0.012)), -Math.atan2(-steer.z, steer.y)),
      tube(g.seatAt(0.36), g.seatAt(0.43), 0.0155, A),
      // Quill-style post with binder
      tube(seatTop, g.saddle.clone().addScaledVector(g.seatDir, -0.04), 0.0125, mat.alloy()),
      // Stays with chrome caps, horizontal track ends
      ...pairTube(bb, rearAxle, 0.028, 0.062, 0.009, P, 0.0075),
      ...pairTube(seatTop, rearAxle.clone().add(v(0, 0.01, 0.01)), 0.018, 0.062, 0.0075, P, 0.007),
      ...[-1, 1].map((s) => box(0.006, 0.022, 0.075, C, withX(rearAxle, s * 0.062).add(v(0, 0, -0.02)))),
      tube(withX(lerp(seatTop, rearAxle, 0.3), -0.03), withX(lerp(seatTop, rearAxle, 0.3), 0.03), 0.005, P),
      // Chrome crown + raked round fork, no brake hole
      lateralDisc(0.015, 0.09, C, headBottom.clone().addScaledVector(steer, -0.006), 10),
      ...[-1, 1].map((s) => {
        const crown = withX(headBottom.clone().addScaledVector(steer, -0.025), s * 0.038);
        const mid = withX(lerp(crown, frontAxle, 0.65), s * 0.047).add(v(0, 0, 0.01));
        const low = withX(lerp(crown, frontAxle, 0.9), s * 0.051).add(v(0, 0, 0.012));
        return curve([crown, mid, low, withX(frontAxle, s * 0.052)], 0.0105, P, 10);
      }),
      // Steel stem + deep track drops
      tube(headTop, steererTop, 0.013, C),
      tube(steererTop, v(0, barY, barZ), 0.013, C),
      tube(v(-hx, barY, barZ), v(hx, barY, barZ), 0.0125, C),
      ...[-1, 1].map((s) =>
        curve(
          [
            v(s * hx, barY, barZ),
            v(s * hx, barY + 0.003, barZ + 0.05),
            v(s * hx, barY - 0.025, barZ + 0.1),
            v(s * hx, barY - 0.075, barZ + 0.105),
            v(s * hx, hands.y, hands.z),
            v(s * hx, hands.y - 0.004, hands.z - 0.08),
          ],
          0.0125,
          K,
          12
        )
      ),
      saddle(g.saddle, mat.leather()),
      // Fixed drivetrain: big ring, single cog, no derailleurs, no brakes
      lateralDisc(0.115, 0.006, C, withX(bb, 0.055), 20),
      lateralDisc(0.035, 0.012, C, withX(rearAxle, 0.05), 14),
      lateralDisc(0.022, 0.008, mat.darkAlloy(), withX(rearAxle, 0.058), 10),
      ...chain(bb, rearAxle, 0.115, 0.035)
    );

    const mkWheel = (spokes: number) => wheel({ radius: R, tyre: 0.0115, rimDepth: 0.05, spokes, rimMaterial: mat.darkAlloy() });
    const rear = mkWheel(20);
    const front = mkWheel(16);
    return {
      frame,
      rearWheel: at(rear, rearAxle),
      frontWheel: at(front, frontAxle),
      cranks: cranksAt(bb, crankLength, C),
      anchors,
    };
  },
};

export const BIKES_A: BikeDesign[] = [aeroSlipstream, roadClimber, ttGuillotine, trackPista];
