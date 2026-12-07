import * as THREE from "three";
import type { BikeAnchors, BikeBuild, BikeColors, BikeDesign } from "./types";
import { at, chain, crank, ink, mat, saddle, v } from "./parts";
import { toonColor } from "../toon";
import { discCaliper, drivetrainRear, dropouts, frameGeo, frontDerailleur, lateralDisc, lerp, withX, type FrameGeo, type GeoParams } from "./setA-kit";
import {
  aeroDrops,
  arcZY,
  hugFairing,
  deepWheel,
  flatTopProfile,
  kammProfile,
  mergeByMaterial,
  roundProfile,
  sidePlate,
  squircleProfile,
  sweep,
  sweepPair,
  tubeWordmark,
} from "./setF-kit";

/**
 * Licensed-lookalike race bikes (see src/game/catalog/bikes.json):
 * Carronade UltraSix EVA, Swatt Foyle, Cortex Z5, Pinoli Doxa.
 */

type V3 = THREE.Vector3;
const UP = v(0, 1, 0);

const ROUND = roundProfile(10);
const KAMM = kammProfile(0.55);
const DSHAPE = kammProfile(0.8);
const SQUARE = squircleProfile(12, 3.4);
/** Carbon rims read a touch lighter than the black tyres. */
const carbon = () => toonColor("#33353e", ink);
const FLAT = flatTopProfile(8);

/** Shared race geometry (rider-fit tuned like the house aero bike). */
function raceGeo(over: Partial<GeoParams>): FrameGeo {
  return frameGeo({
    R: 0.34,
    rearZ: -0.495,
    frontZ: 0.505,
    bbZ: -0.085,
    bbDrop: 0.07,
    headAngle: 73.2,
    forkLength: 0.37,
    rake: 0.045,
    headTube: 0.14,
    seatAngle: 73.5,
    saddleHeight: 0.735,
    ...over,
  });
}

/** Forward-perpendicular to the steerer, tilted by `deg` (negative = down). */
function stemDir(steer: V3, deg: number) {
  const perp = v(0, -steer.z, steer.y);
  const a = (deg * Math.PI) / 180;
  return perp.multiplyScalar(Math.cos(a)).addScaledVector(steer, Math.sin(a)).normalize();
}

/** Stem geometry: steerer top after `spacer`, bar-clamp centre and the right-hood hand anchor. */
function cockpit(g: FrameGeo, spacer: number, stemLen: number, stemDeg: number, halfBar = 0.2) {
  const steererTop = g.headTop.clone().addScaledVector(g.steer, spacer);
  const barC = steererTop.clone().addScaledVector(stemDir(g.steer, stemDeg), stemLen);
  const hands = v(halfBar, barC.y, barC.z + 0.06);
  return { steererTop, barC, hands };
}

/** Drivetrain, brakes, saddle and cranks common to all four. */
function commonParts(g: FrameGeo, K: THREE.Material) {
  const { bb, rearAxle, frontAxle } = g;
  return [
    lateralDisc(0.106, 0.006, mat.darkAlloy(), withX(bb, 0.056), 24),
    lateralDisc(0.088, 0.005, mat.darkAlloy(), withX(bb, 0.047), 20),
    lateralDisc(0.045, 0.014, K, withX(bb, 0.06), 10),
    ...chain(bb, rearAxle, 0.106, 0.04),
    drivetrainRear(rearAxle),
    frontDerailleur(g.seatAt(0.17)),
    discCaliper(rearAxle.clone().add(v(0, 0.055, -0.06))),
    discCaliper(frontAxle.clone().add(v(0, 0.065, -0.03))),
    saddle(g.saddle, K),
  ];
}

function finish(g: FrameGeo, frame: THREE.Group, crankLength: number, hands: V3, posture: number, wheel: () => [THREE.Object3D, THREE.Object3D]): BikeBuild {
  const anchors: BikeAnchors = {
    wheelRadius: 0.34,
    rearAxle: g.rearAxle,
    frontAxle: g.frontAxle,
    bottomBracket: g.bb,
    crankLength,
    saddle: g.saddle,
    hands,
    posture,
  };
  const K = mat.black();
  const [rear, front] = wheel();
  return {
    frame: mergeByMaterial(frame),
    rearWheel: at(rear, g.rearAxle),
    frontWheel: at(front, g.frontAxle),
    cranks: [at(crank(crankLength, -1, K), withX(g.bb, -0.075)), at(crank(crankLength, 1, K), withX(g.bb, 0.075))],
    anchors,
  };
}

/**
 * Fork crown as a side-view plate aligned to the steerer: as deep as the head
 * tube at the top, tapering into the blades below, `width` across.
 */
function crownPlate(crown: V3, steer: V3, depthTop: number, depthBottom: number, width: number, m: THREE.Material, back = 0) {
  const n = v(0, -steer.z, steer.y); // forward perpendicular
  const p = (s: number, f: number): [number, number] => {
    const q = crown.clone().addScaledVector(steer, s).addScaledVector(n, f);
    return [q.z, q.y];
  };
  return sidePlate([p(0.018, depthTop / 2), p(-0.012, depthTop / 2 - 0.002), p(-0.045, depthBottom / 2 + back), p(-0.045, -depthBottom / 2 + back), p(-0.01, -depthTop / 2), p(0.018, -depthTop / 2)], width, m, 0.006);
}

/* ------------------------------------------------------------------------ */
/* 1. Carronade UltraSix EVA                                                 */
/* ------------------------------------------------------------------------ */

export const carronadeUltraSixEva: BikeDesign = {
  id: "carronade-ultrasix-eva",
  name: "UltraSix EVA",
  category: "road",
  description: "Do-it-all race bike: slim tapered tubes, a D-shaped seat tube and razor-thin seatstays dropped low.",
  defaultColors: { frame: "#16181d", accent: "#b7e219" },
  build({ frame: paint, accent }: BikeColors) {
    const g = raceGeo({ headTube: 0.14 });
    const { rearAxle, frontAxle, bb, headBottom: hb, headTop: ht, steer, seatDir } = g;
    const { steererTop, barC, hands } = cockpit(g, 0.03, 0.11, -8);
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();
    const seatTop = g.seatAt(0.535);
    const stayJoin = g.seatAt(0.405);
    const ttFront = lerp(ht, hb, 0.14);
    const dtTop = lerp(hb, ht, 0.32);
    const dtBottom = bb.clone().add(v(0, 0.012, 0.012));
    const crown = hb.clone().addScaledVector(steer, -0.022);

    const frame = new THREE.Group();
    frame.add(
      // Slim, gently tapered head tube with a sharp nose
      sweep([hb.clone().addScaledVector(steer, -0.012), ht.clone().addScaledVector(steer, 0.006)], KAMM, (t) => 0.047 - 0.01 * t, (t) => 0.06 - 0.008 * t, P, { caps: true }),
      // Mildly truncated down tube, round-ish top tube
      sweep([dtBottom, dtTop], DSHAPE, (t) => 0.048 - 0.006 * t, (t) => 0.05 + 0.008 * t, P, { caps: true }),
      sweep([seatTop.clone().addScaledVector(seatDir, -0.01), ttFront], ROUND, (t) => 0.028 + 0.008 * t, (t) => 0.026 + 0.008 * t, P, { hint: UP }),
      // D-shaped seat tube + matching seatpost
      sweep([bb, seatTop.clone().addScaledVector(seatDir, 0.018)], DSHAPE, 0.034, (t) => 0.052 - 0.012 * t, P, { caps: true }),
      sweep([seatTop.clone().addScaledVector(seatDir, 0.015), g.saddle.clone().addScaledVector(seatDir, -0.04)], DSHAPE, 0.025, 0.04, K, { caps: true }),
      lateralDisc(0.028, 0.088, P, bb, 14),
      // Very thin dropped seatstays + slim, tapered chainstays
      ...sweepPair([withX(stayJoin, 0.015), withX(rearAxle, 0.06).add(v(0, 0.012, 0.012))], ROUND, (t) => 0.011 - 0.003 * t, (t) => 0.014 - 0.005 * t, P, { segments: 1 }),
      ...sweepPair([withX(bb, 0.036).add(v(0, 0, -0.02)), withX(lerp(bb, rearAxle, 0.5), 0.052).add(v(0, -0.004, 0)), withX(rearAxle, 0.06)], ROUND, (t) => 0.022 - 0.008 * t, (t) => 0.03 - 0.012 * t, P, { hint: UP, segments: 6 }),
      ...dropouts(rearAxle, K),
      // Fork: slim D-section blades, almost straight, small crown
      crownPlate(crown, steer, 0.05, 0.036, 0.1, P),
      ...sweepPair(
        [withX(crown, 0.04), withX(lerp(crown, frontAxle, 0.55), 0.048).add(v(0, 0, 0.004)), withX(frontAxle, 0.052).add(v(0, 0.008, 0.002))],
        DSHAPE,
        (t) => 0.022 - 0.006 * t,
        (t) => 0.04 - 0.015 * t,
        P,
        { segments: 6 }
      ),
      // Two-piece cockpit: spacers, -8° stem, flat-topped bar
      sweep([ht, steererTop], KAMM, 0.034, 0.05, K),
      sweep([steererTop.clone().addScaledVector(steer, -0.016), barC], ROUND, 0.032, 0.034, K, { hint: UP, caps: true }),
      aeroDrops(hands, K, 0.036),
      ...commonParts(g, K),
      // Wordmark along the down tube, small badge on the top tube
      ...tubeWordmark("carronade", accent, dtBottom, dtTop, 0.0255, 0.3, 0.5)
    );

    const wheels = (): [THREE.Object3D, THREE.Object3D] => [
      deepWheel({ radius: 0.34, tyre: 0.0135, depth: 0.045, spokes: 24, rim: carbon(), decal: A, rotor: 0.08 }),
      deepWheel({ radius: 0.34, tyre: 0.0135, depth: 0.045, spokes: 20, rim: carbon(), decal: A, rotor: 0.08, front: true }),
    ];
    return finish(g, frame, 0.1725, hands, 0.6, wheels);
  },
};

/* ------------------------------------------------------------------------ */
/* 2. Swatt Foyle                                                            */
/* ------------------------------------------------------------------------ */

export const swattFoyle: BikeDesign = {
  id: "swatt-foyle",
  name: "Foyle",
  category: "aero",
  description: "Aero race weapon: a huge kammtail down tube, flush fork crown, one-piece cockpit and low-slung stays.",
  defaultColors: { frame: "#1a1b20", accent: "#e11d2a" },
  build({ frame: paint, accent }: BikeColors) {
    const g = raceGeo({ headTube: 0.15, headAngle: 73 });
    const { rearAxle, frontAxle, bb, headBottom: hb, headTop: ht, steer, seatDir } = g;
    const { steererTop, barC, hands } = cockpit(g, 0.014, 0.115, -6);
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();
    const seatTop = g.seatAt(0.5);
    const stayJoin = g.seatAt(0.395);
    const ttFront = lerp(ht, hb, 0.1);
    const dtTop = lerp(hb, ht, 0.3);
    const dtBottom = bb.clone().add(v(0, 0.01, 0.018));
    const crown = hb.clone().addScaledVector(steer, -0.03);

    // Wheel-hugging fill behind the lower seat tube
    const fairing = hugFairing(bb, seatDir, rearAxle, 0.34 + 0.014, 0.028, 0.6, 0.036, P);

    const frame = new THREE.Group();
    frame.add(
      // Tall, very deep head tube that runs down over the fork crown
      sweep([crown.clone().addScaledVector(steer, -0.012), ht.clone().addScaledVector(steer, 0.004)], KAMM, (t) => 0.05 - 0.006 * t, 0.088, P, { caps: true }),
      // Very deep kammtail down tube (deepest at the head)
      sweep([dtBottom, dtTop], KAMM, (t) => 0.05 - 0.004 * t, (t) => 0.058 + 0.04 * t, P, { caps: true }),
      sweep([seatTop.clone().addScaledVector(seatDir, -0.012), ttFront], KAMM, (t) => 0.03 + 0.006 * t, (t) => 0.03 + 0.012 * t, P, { hint: UP }),
      sweep([bb, seatTop.clone().addScaledVector(seatDir, 0.02)], KAMM, 0.036, (t) => 0.056 - 0.006 * t, P, { caps: true }),
      fairing,
      sweep([seatTop.clone().addScaledVector(seatDir, 0.018), g.saddle.clone().addScaledVector(seatDir, -0.04)], KAMM, 0.026, 0.05, K, { caps: true }),
      lateralDisc(0.03, 0.09, P, bb, 14),
      // Dropped, wide-set aero seatstays; deep chainstays
      ...sweepPair([withX(stayJoin, 0.022), withX(rearAxle, 0.06).add(v(0, 0.012, 0.012))], KAMM, 0.014, (t) => 0.028 - 0.008 * t, P, { segments: 1 }),
      ...sweepPair([withX(bb, 0.038).add(v(0, 0, -0.022)), withX(rearAxle, 0.06)], ROUND, (t) => 0.024 - 0.008 * t, (t) => 0.036 - 0.016 * t, P, { hint: UP, segments: 1 }),
      ...dropouts(rearAxle, K),
      // Fork: flush crown, deep kammtail blades
      crownPlate(crown, steer, 0.078, 0.05, 0.112, P),
      ...sweepPair([withX(crown, 0.046), withX(frontAxle, 0.052).add(v(0, 0.01, 0.004))], KAMM, (t) => 0.024 - 0.006 * t, (t) => 0.056 - 0.02 * t, P, { segments: 1, caps: true }),
      // One-piece integrated cockpit: flush top cap, aero stem flowing into a wing bar
      sweep([ht, steererTop], KAMM, 0.044, 0.08, K),
      sweep([steererTop.clone().addScaledVector(steer, -0.02).add(v(0, 0, -0.01)), barC.clone().add(v(0, 0.002, 0.01))], KAMM, (t) => 0.04 - 0.004 * t, (t) => 0.05 - 0.012 * t, K, { hint: UP, caps: true }),
      aeroDrops(hands, K, 0.055, 0.012),
      ...commonParts(g, K),
      ...tubeWordmark("swatt", accent, dtBottom, dtTop, 0.0252, 0.34, 0.47, -0.004)
    );

    const wheels = (): [THREE.Object3D, THREE.Object3D] => [
      deepWheel({ radius: 0.34, tyre: 0.0135, depth: 0.062, spokes: 24, rim: carbon(), decal: A, rotor: 0.08 }),
      deepWheel({ radius: 0.34, tyre: 0.0135, depth: 0.058, spokes: 20, rim: carbon(), decal: A, rotor: 0.08, front: true }),
    ];
    return finish(g, frame, 0.1725, hands, 0.68, wheels);
  },
};

/* ------------------------------------------------------------------------ */
/* 3. Cortex Z5                                                              */
/* ------------------------------------------------------------------------ */

export const cortexZ5: BikeDesign = {
  id: "cortex-z5",
  name: "Z5",
  category: "aero",
  description: "Wind-tunnel thoroughbred: squared-oval tubes, a seat tube that wraps the rear wheel and a split V-stem.",
  defaultColors: { frame: "#c0301f", accent: "#f5f5f4" },
  build({ frame: paint, accent }: BikeColors) {
    const g = raceGeo({ headTube: 0.15 });
    const { rearAxle, frontAxle, bb, headBottom: hb, headTop: ht, steer, seatDir } = g;
    const { steererTop, barC, hands } = cockpit(g, 0.012, 0.11, -10);
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();
    const seatTop = g.seatAt(0.52);
    const ttFront = lerp(ht, hb, 0.1);
    const dtTop = lerp(hb, ht, 0.3);
    const dtBottom = bb.clone().add(v(0, 0.012, 0.016));
    const crown = hb.clone().addScaledVector(steer, -0.03);

    // Seat tube curves around the rear wheel: concentric arcs below, straight seat line above.
    const deg = (rad: number) => (rad * 180) / Math.PI;
    const aBB = deg(Math.atan2(bb.y - rearAxle.y, bb.z - rearAxle.z));
    const rBack = 0.34 + 0.024; // + plate bevel ≈ 14 mm tyre clearance
    const rFront = rBack + 0.04;
    const perp = v(0, -seatDir.z, seatDir.y);
    const stTop = g.seatAt(0.545);
    const stF = stTop.clone().addScaledVector(perp, 0.012);
    const stB = stTop.clone().addScaledVector(perp, -0.012);
    const seatTube = sidePlate(
      [...arcZY(rearAxle, rFront, aBB, 17, 6), [stF.z, stF.y], [stB.z, stB.y], ...arcZY(rearAxle, rBack, 17, -8, 6), [bb.z - 0.012, bb.y - 0.02]],
      0.038,
      P,
      0.01
    );
    const arcMid = arcZY(rearAxle, (rBack + rFront) / 2, 17, 17, 1)[0];
    const stMid = v(0, arcMid[1], arcMid[0]);
    const stayJoin = lerp(stMid, seatTop, 0.42);

    const frame = new THREE.Group();
    frame.add(
      // Deep squared-oval head tube + flat-sided down tube
      sweep([crown.clone().addScaledVector(steer, -0.01), ht.clone().addScaledVector(steer, 0.004)], SQUARE, (t) => 0.046 - 0.004 * t, 0.078, P, { caps: true }),
      sweep([dtBottom, dtTop], SQUARE, 0.05, (t) => 0.066 + 0.014 * t, P, { caps: true }),
      sweep([seatTop.clone().addScaledVector(seatDir, -0.01), ttFront], SQUARE, (t) => 0.032 + 0.006 * t, (t) => 0.03 + 0.008 * t, P, { hint: UP }),
      seatTube,
      sweep([seatTop.clone().addScaledVector(seatDir, 0.016), g.saddle.clone().addScaledVector(seatDir, -0.04)], SQUARE, 0.026, 0.046, K, { caps: true }),
      lateralDisc(0.03, 0.09, P, bb, 14),
      // Dropped squared stays
      ...sweepPair([withX(stayJoin, 0.02), withX(rearAxle, 0.06).add(v(0, 0.012, 0.012))], SQUARE, 0.014, (t) => 0.024 - 0.006 * t, P, { segments: 1 }),
      ...sweepPair([withX(bb, 0.038).add(v(0, 0, -0.022)), withX(rearAxle, 0.06)], SQUARE, (t) => 0.024 - 0.008 * t, (t) => 0.034 - 0.014 * t, P, { hint: UP, segments: 1 }),
      ...dropouts(rearAxle, K),
      // Fork: wide-stance squared blades
      crownPlate(crown, steer, 0.07, 0.044, 0.11, P),
      ...sweepPair([withX(crown, 0.047), withX(frontAxle, 0.052).add(v(0, 0.01, 0.004))], SQUARE, (t) => 0.022 - 0.005 * t, (t) => 0.048 - 0.016 * t, P, { segments: 1, caps: true }),
      // Split V-stem: upper arm from the steerer, lower arm from the head-tube nose, meeting at the bar
      sweep([ht, steererTop], SQUARE, 0.04, 0.07, K),
      sweep([steererTop.clone().addScaledVector(steer, -0.014), barC], SQUARE, 0.032, 0.016, K, { hint: UP, caps: true }),
      sweep(
        [lerp(hb, ht, 0.3).addScaledVector(v(0, -steer.z, steer.y), 0.018), barC.clone().add(v(0, -0.012, -0.006))],
        SQUARE,
        0.03,
        0.016,
        K,
        { hint: UP, caps: true }
      ),
      aeroDrops(hands, K, 0.05),
      ...commonParts(g, K),
      ...tubeWordmark("cortex", accent, dtBottom, dtTop, 0.0252, 0.3, 0.5)
    );

    const wheels = (): [THREE.Object3D, THREE.Object3D] => [
      deepWheel({ radius: 0.34, tyre: 0.0135, depth: 0.056, spokes: 24, rim: carbon(), decal: A, rotor: 0.08 }),
      deepWheel({ radius: 0.34, tyre: 0.0135, depth: 0.052, spokes: 20, rim: carbon(), decal: A, rotor: 0.08, front: true }),
    ];
    return finish(g, frame, 0.1725, hands, 0.66, wheels);
  },
};

/* ------------------------------------------------------------------------ */
/* 4. Pinoli Doxa                                                            */
/* ------------------------------------------------------------------------ */

export const pinoliDoxa: BikeDesign = {
  id: "pinoli-doxa",
  name: "Doxa",
  category: "road",
  description: "Grand-tour thoroughbred: flat-topped tubes, wavy fork blades and stays, and asymmetric chainstays.",
  defaultColors: { frame: "#101826", accent: "#3b82f6" },
  build({ frame: paint, accent }: BikeColors) {
    const g = raceGeo({ headTube: 0.145, headAngle: 73 });
    const { rearAxle, frontAxle, bb, headBottom: hb, headTop: ht, steer, seatDir } = g;
    const { steererTop, barC, hands } = cockpit(g, 0.016, 0.11, -6);
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();
    const seatTop = g.seatAt(0.54);
    const stayJoin = g.seatAt(0.5);
    const ttFront = lerp(ht, hb, 0.12);
    const dtTop = lerp(hb, ht, 0.3);
    const dtBottom = bb.clone().add(v(0, 0.012, 0.014));
    const crown = hb.clone().addScaledVector(steer, -0.026);
    const fwdN = v(0, -steer.z, steer.y); // forward perpendicular to the steerer

    // Wavy ("onda") fork blade: bows forward under the crown, tucks back, flicks forward at the tip.
    const forkPath = (x: number) => [
      withX(crown, x - 0.006),
      withX(lerp(crown, frontAxle, 0.28), x).addScaledVector(fwdN, 0.02),
      withX(lerp(crown, frontAxle, 0.66), x + 0.004).addScaledVector(fwdN, -0.004),
      withX(frontAxle, x + 0.006).add(v(0, 0.008, 0.002)),
    ];
    // Wavy seatstay in the side view
    const sDir = rearAxle.clone().sub(stayJoin).normalize();
    const sN = v(0, sDir.z, -sDir.y); // perpendicular (up/back)
    if (sN.y < 0) sN.negate();
    const stayPath = [
      withX(stayJoin, 0.017),
      withX(lerp(stayJoin, rearAxle, 0.3), 0.034).addScaledVector(sN, 0.014),
      withX(lerp(stayJoin, rearAxle, 0.68), 0.052).addScaledVector(sN, -0.01),
      withX(rearAxle, 0.06).add(v(0, 0.012, 0.012)),
    ];

    const frame = new THREE.Group();
    frame.add(
      // Head tube flares wide at the bottom over the flush crown
      sweep([crown.clone().addScaledVector(steer, -0.012), ht.clone().addScaledVector(steer, 0.006)], DSHAPE, (t) => 0.06 - 0.018 * t, (t) => 0.068 - 0.012 * t, P, { caps: true, segments: 3 }),
      // Big rounded-square down tube, flat-topped top tube
      sweep([dtBottom, dtTop], squircleProfile(12, 2.6), (t) => 0.054 - 0.004 * t, (t) => 0.054 + 0.006 * t, P, { caps: true }),
      sweep(
        [seatTop.clone().addScaledVector(seatDir, -0.012), ttFront],
        FLAT,
        (t) => 0.036 + 0.006 * t,
        (t) => 0.032 + 0.004 * t,
        P,
        { hint: UP, segments: 1 }
      ),
      sweep([bb, seatTop.clone().addScaledVector(seatDir, 0.02)], DSHAPE, 0.036, (t) => 0.05 - 0.008 * t, P, { caps: true }),
      sweep([seatTop.clone().addScaledVector(seatDir, 0.018), g.saddle.clone().addScaledVector(seatDir, -0.04)], DSHAPE, 0.025, 0.042, K, { caps: true }),
      lateralDisc(0.03, 0.09, P, bb, 14),
      // Wavy seatstays
      ...sweepPair(stayPath, ROUND, 0.013, (t) => 0.02 - 0.006 * t, P, { segments: 10 }),
      // Asymmetric chainstays: deep, drooping drive side; slimmer straight non-drive side
      sweep(
        [withX(bb, 0.04).add(v(0, -0.004, -0.02)), withX(lerp(bb, rearAxle, 0.45), 0.054).add(v(0, -0.014, 0)), withX(rearAxle, 0.06)],
        FLAT,
        (t) => 0.024 - 0.008 * t,
        (t) => 0.046 - 0.024 * t,
        P,
        { hint: UP, segments: 8 }
      ),
      sweep([withX(bb, -0.036).add(v(0, 0.004, -0.02)), withX(rearAxle, -0.06)], FLAT, (t) => 0.02 - 0.006 * t, (t) => 0.028 - 0.01 * t, P, { hint: UP, segments: 1 }),
      ...dropouts(rearAxle, K),
      // Onda-style fork
      crownPlate(crown, steer, 0.058, 0.04, 0.104, P, 0.012),
      ...sweepPair(forkPath(0.044), DSHAPE, (t) => 0.024 - 0.007 * t, (t) => 0.04 - 0.014 * t, P, { segments: 12 }),
      // One-piece integrated cockpit
      sweep([ht, steererTop], DSHAPE, 0.042, 0.058, K),
      sweep([steererTop.clone().addScaledVector(steer, -0.018), barC.clone().add(v(0, 0.002, 0.008))], FLAT, (t) => 0.042 - 0.008 * t, 0.04, K, { hint: UP, caps: true }),
      aeroDrops(hands, K, 0.045, 0.008),
      ...commonParts(g, K),
      ...tubeWordmark("pinoli", accent, dtBottom, dtTop, 0.0272, 0.28, 0.5)
    );

    const wheels = (): [THREE.Object3D, THREE.Object3D] => [
      deepWheel({ radius: 0.34, tyre: 0.0135, depth: 0.05, spokes: 24, rim: carbon(), decal: A, rotor: 0.08 }),
      deepWheel({ radius: 0.34, tyre: 0.0135, depth: 0.05, spokes: 20, rim: carbon(), decal: A, rotor: 0.08, front: true }),
    ];
    return finish(g, frame, 0.1725, hands, 0.62, wheels);
  },
};

export const BIKES_F: BikeDesign[] = [carronadeUltraSixEva, swattFoyle, cortexZ5, pinoliDoxa];
