import * as THREE from "three";
import type { BikeAnchors, BikeColors, BikeDesign } from "./types";
import { at, chain, mat, saddle, v, wheel } from "./parts";
import { addRimDecal, discCaliper, drivetrainRear, frameGeo, frontDerailleur, lateralDisc, lerp, withX, type FrameGeo } from "./setA-kit";
import { KAMM, ROUND, cranksAt, crankset, kammProfile, roadBar, rotor, squovalProfile, sweep, sweepPair } from "./setE-kit";
import { lightenTyre } from "./setC-kit";
import { wordmarkDecal } from "./wordmark";

/**
 * Licensed-lookalike race bikes, wave 1 (see src/game/catalog/bikes.json):
 * Spatialized Tamarac, Torq Madrone, Torq Emonte, Glint TGR.
 */

type V3 = THREE.Vector3;
const Y = v(0, 1, 0);
const SOFT = squovalProfile(12, 2.5);
const DSHAPE = kammProfile(5, 0.42);

/** Forward-perpendicular to the steerer, rotated by `deg` (negative = down). */
function stemDir(steer: V3, deg: number) {
  const perp = v(0, -steer.z, steer.y);
  const a = (deg * Math.PI) / 180;
  return perp.multiplyScalar(Math.cos(a)).addScaledVector(steer, Math.sin(a)).normalize();
}

/** Brand wordmark on both faces of a tube running a→b, centred at `t` along it. */
function wordmarks(brand: string, color: string, a: V3, b: V3, length: number, halfWidth: number, t = 0.5, lift = 0) {
  const mid = lerp(a, b, t);
  const d = b.clone().sub(a).normalize();
  const n = new THREE.Vector3().crossVectors(d, v(1, 0, 0)).normalize(); // in-plane normal
  if (n.y < 0) n.negate();
  mid.addScaledVector(n, lift);
  return [1, -1].map((s) => {
    const m = wordmarkDecal(brand, color, length);
    const dir = s > 0 ? (d.z < 0 ? d : d.clone().negate()) : d.z > 0 ? d : d.clone().negate();
    m.position.copy(mid).setX(mid.x + s * (halfWidth + 0.0012));
    m.rotation.set(0, (s * Math.PI) / 2, 0);
    m.rotateZ(s > 0 ? Math.atan2(dir.y, -dir.z) : Math.atan2(dir.y, dir.z));
    return m;
  });
}

/** Deep carbon wheel with an accent rim decal and a disc rotor. */
function carbonWheel(R: number, depth: number, rimMat: THREE.Material, accent: string, spokes = 20) {
  // dark accents vanish on black carbon: fall back to a light-grey rim graphic
  const decal = mat.paint(new THREE.Color(accent).getHSL({ h: 0, s: 0, l: 0 }).l < 0.3 ? "#c9ced6" : accent);
  const w = lightenTyre(wheel({ radius: R, tyre: 0.0135, rimDepth: depth, spokes, rimMaterial: rimMat }));
  addRimDecal(w, R - 0.03 - depth * 0.38, R - 0.03 - depth * 0.52, decal, 0.0118);
  return rotor(w, 0.08);
}

/** Drivetrain + disc calipers common to all four bikes. */
function drive(g: FrameGeo, ringMat: THREE.Material) {
  const { bb, rearAxle, frontAxle } = g;
  return [
    ...crankset(bb, 0.105, 0.088, ringMat),
    ...chain(bb, rearAxle, 0.105, 0.04),
    drivetrainRear(rearAxle),
    frontDerailleur(g.seatAt(0.17)),
    discCaliper(rearAxle.clone().add(v(0, 0.06, -0.05))),
    discCaliper(frontAxle.clone().add(v(0, 0.065, -0.03))),
  ];
}

/** Fork: crown under the head tube and two (optionally aero) blades with a forward sweep. */
function fork(g: FrameGeo, m: THREE.Material, o: { width: number; depth: [number, number]; crownX: number; profile?: typeof KAMM; sweepFwd?: number }) {
  const { headBottom, steer, frontAxle } = g;
  const crown = headBottom.clone().addScaledVector(steer, -0.03);
  const mid = lerp(crown, frontAxle, 0.55).add(v(0, 0, o.sweepFwd ?? 0.01));
  return [
    ...sweepPair([crown, mid, frontAxle], [o.crownX, o.crownX + 0.012, 0.052], m, {
      width: o.width,
      depth: [o.depth[0], o.depth[1], o.depth[1] * 0.8],
      profile: o.profile ?? KAMM,
      segments: 8,
    }),
    // integrated crown: a wide block continuing the head tube down
    sweep([headBottom.clone().addScaledVector(steer, -0.045), headBottom.clone().addScaledVector(steer, -0.005)], m, {
      width: [o.crownX * 2 + 0.03, o.crownX * 2 + 0.012],
      depth: [o.depth[0] * 1.1, o.depth[0] * 1.2],
      profile: SOFT,
    }),
  ];
}

/* ------------------------------------------------------------------------ */
/* 1. Spatialized Tamarac — all-round race bike                              */
/* ------------------------------------------------------------------------ */

export const spatializedTamarac: BikeDesign = {
  id: "spatialized-tamarac",
  name: "Tamarac",
  category: "road",
  description: "One bike to rule the race: slim tubes, dropped stays, a pointed nose cone and a one-piece cockpit.",
  defaultColors: { frame: "#e9edf1", accent: "#1d2330" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.34;
    const g = frameGeo({ R, rearZ: -0.495, frontZ: 0.5, bbZ: -0.085, bbDrop: 0.072, headAngle: 73.5, forkLength: 0.37, rake: 0.045, headTube: 0.125, seatAngle: 74, saddleHeight: 0.73 });
    const { rearAxle, frontAxle, bb, headBottom: hb, headTop: ht, steer, seatDir } = g;
    const crankLength = 0.1725;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();

    const steererTop = ht.clone().addScaledVector(steer, 0.035);
    const barC = steererTop.clone().addScaledVector(stemDir(steer, -10), 0.1).add(v(0, 0.012, 0));
    const hands = v(0.2, barC.y + 0.004, barC.z + 0.06);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength, saddle: g.saddle, hands, posture: 0.62 };

    const seatTop = g.seatAt(0.465);
    const stayJoin = g.seatAt(0.33);
    const ttFront = lerp(ht, hb, 0.14);
    const dtTop = lerp(hb, ht, 0.32);
    const htMid = lerp(hb, ht, 0.5);

    const frame = new THREE.Group();
    frame.add(
      // head tube: slim, tall-section with the signature pointed nose under it
      sweep([hb.clone().addScaledVector(steer, -0.03), ht.clone().addScaledVector(steer, 0.012)], P, { width: 0.044, depth: [0.064, 0.05], profile: KAMM }),
      sweep([htMid.clone().add(v(0, 0.012, 0.004)), hb.clone().add(v(0, -0.018, 0.058))], P, { width: [0.042, 0.01], depth: [0.056, 0.008], profile: SOFT, lead: Y, segments: 1 }),
      // top tube: slim, gently sloping, round-ish
      sweep([seatTop.clone().addScaledVector(seatDir, 0.01), lerp(seatTop, ttFront, 0.55).add(v(0, 0.006, 0)), ttFront], P, { width: [0.028, 0.03, 0.036], depth: [0.03, 0.034, 0.04], profile: SOFT, lead: Y, segments: 6 }),
      // down tube: moderately aero, narrow
      sweep([bb.clone().add(v(0, 0.012, 0.012)), lerp(bb, dtTop, 0.5), dtTop], P, { width: [0.05, 0.042, 0.042], depth: [0.058, 0.052, 0.06], profile: KAMM, segments: 6 }),
      // seat tube: kammtail, curved around the tyre
      sweep([bb, g.seatAt(0.2).add(v(0, 0, 0.008)), seatTop.clone().addScaledVector(seatDir, 0.02)], P, { width: [0.042, 0.032, 0.032], depth: [0.05, 0.044, 0.04], profile: KAMM, segments: 6 }),
      lateralDisc(0.028, 0.086, P, bb, 14),
      // dropped seatstays + chainstays
      ...sweepPair([stayJoin, lerp(stayJoin, rearAxle, 0.5).add(v(0, 0.006, 0)), rearAxle.clone().add(v(0, 0.01, 0.01))], [0.015, 0.045, 0.062], P, {
        width: 0.011,
        depth: [0.022, 0.017, 0.014],
        profile: SOFT,
        segments: 6,
      }),
      ...sweepPair([bb.clone().add(v(0, 0, -0.02)), lerp(bb, rearAxle, 0.5).add(v(0, 0.004, 0)), rearAxle], [0.04, 0.058, 0.062], P, {
        width: [0.02, 0.014, 0.011],
        depth: [0.034, 0.022, 0.015],
        profile: SOFT,
        lead: Y,
        segments: 5,
      }),
      // aero D-post
      sweep([seatTop.clone().addScaledVector(seatDir, -0.01), g.saddle.clone().addScaledVector(seatDir, -0.045)], K, { width: 0.022, depth: 0.036, profile: DSHAPE }),
      ...fork(g, P, { width: 0.017, depth: [0.044, 0.026], crownX: 0.034 }),
      // one-piece bar/stem
      sweep([ht, steererTop], K, { width: 0.036, depth: 0.05, profile: KAMM }),
      sweep([steererTop.clone().addScaledVector(steer, -0.012), barC], K, { width: 0.03, depth: [0.034, 0.026], profile: SOFT, lead: Y, caps: true }),
      roadBar(hands, K, { flatTops: true }),
      saddle(g.saddle, K),
      ...drive(g, K)
    );
    frame.add(...wordmarks("spatialized", accent, bb.clone().add(v(0, 0.012, 0.012)), dtTop, 0.3, 0.021, 0.5));

    return {
      frame,
      rearWheel: at(carbonWheel(R, 0.06, K, accent), rearAxle),
      frontWheel: at(carbonWheel(R, 0.051, K, accent), frontAxle),
      cranks: cranksAt(bb, crankLength, K),
      anchors,
    };
  },
};

/* ------------------------------------------------------------------------ */
/* 2. Torq Madrone — aero race bike with the open seat-cluster window        */
/* ------------------------------------------------------------------------ */

export const torqMadrone: BikeDesign = {
  id: "torq-madrone",
  name: "Madrone",
  category: "aero",
  description: "Kammtail aero weapon with an open-window seat cluster, a deep nose and a long one-piece cockpit.",
  defaultColors: { frame: "#8e1420", accent: "#f1d2d6" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.34;
    const g = frameGeo({ R, rearZ: -0.495, frontZ: 0.505, bbZ: -0.085, bbDrop: 0.07, headAngle: 73.5, forkLength: 0.372, rake: 0.045, headTube: 0.13, seatAngle: 73.7, saddleHeight: 0.73 });
    const { rearAxle, frontAxle, bb, headBottom: hb, headTop: ht, steer, seatDir } = g;
    const crankLength = 0.1725;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();

    const steererTop = ht.clone().addScaledVector(steer, 0.03);
    const barC = steererTop.clone().addScaledVector(stemDir(steer, -12), 0.12).add(v(0, 0.01, 0));
    const hands = v(0.2, barC.y + 0.004, barC.z + 0.06);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength, saddle: g.saddle, hands, posture: 0.68 };

    // IsoFlow-style window: seat tube (front), top-tube extension (top), stay bridge (bottom).
    const J = g.seatAt(0.51); // top-tube / seat-tube junction (front-top of the window)
    const K0 = g.seatAt(0.38); // stays meet the seat tube (front-bottom)
    const Q = J.clone().add(v(0, -0.05, -0.13)); // window tail: the top-tube line flows on into the stays
    const ttFront = lerp(ht, hb, 0.12);
    const dtTop = lerp(hb, ht, 0.4);
    const ring = sweep(
      [J, lerp(J, Q, 0.5).add(v(0, 0.006, 0)), Q, lerp(Q, K0, 0.5).add(v(0, -0.014, -0.004)), K0, lerp(K0, J, 0.5).add(v(0, 0, 0.004))],
      P,
      { width: 0.04, depth: 0.046, profile: SOFT, closed: true, segments: 21, inPlane: true }
    );
    const frame = new THREE.Group();
    frame.add(
      ring,
      // deep kammtail head tube with a pointed nose cone
      sweep([hb.clone().addScaledVector(steer, -0.035), ht.clone().addScaledVector(steer, 0.012)], P, { width: 0.044, depth: [0.088, 0.07], profile: KAMM }),
      // top tube: deep at the front, slimming as it runs into the window
      sweep([ttFront.clone().add(v(-0.004, 0, -0.01)), lerp(ttFront, J, 0.5), J.clone().add(v(0.006, 0, -0.012))], P, { width: [0.036, 0.03, 0.03], depth: [0.05, 0.034, 0.03], profile: KAMM, lead: Y, segments: 6 }),
      // down tube: deep kammtail
      sweep([bb.clone().add(v(0, 0.01, 0.015)), lerp(bb, dtTop, 0.5), dtTop], P, { width: [0.05, 0.044, 0.044], depth: [0.07, 0.072, 0.08], profile: KAMM, segments: 6 }),
      // seat tube hugging the rear wheel
      sweep([bb, g.seatAt(0.2).add(v(0, 0, 0.014)), g.seatAt(0.33).add(v(0, 0, 0.004)), K0.clone().addScaledVector(seatDir, 0.01)], P, {
        width: [0.044, 0.036, 0.036, 0.036],
        depth: [0.06, 0.062, 0.058, 0.05],
        profile: KAMM,
        segments: 8,
      }),
      lateralDisc(0.03, 0.088, P, bb, 14),
      // seatmast + black topper cap
      sweep([J.clone().addScaledVector(seatDir, -0.02), J.clone().addScaledVector(seatDir, 0.06)], P, { width: 0.03, depth: 0.048, profile: KAMM }),
      sweep([J.clone().addScaledVector(seatDir, 0.045), g.saddle.clone().addScaledVector(seatDir, -0.045)], K, { width: 0.032, depth: 0.05, profile: KAMM }),
      // seatstays from the window tail, chainstays
      ...sweepPair([Q.clone().add(v(0, 0, 0.004)), lerp(Q, rearAxle, 0.5), rearAxle.clone().add(v(0, 0.012, 0.008))], [0.013, 0.048, 0.062], P, {
        width: 0.012,
        depth: [0.026, 0.02, 0.015],
        profile: KAMM,
        segments: 6,
      }),
      ...sweepPair([bb.clone().add(v(0, 0, -0.02)), lerp(bb, rearAxle, 0.5).add(v(0, 0.004, 0)), rearAxle], [0.04, 0.058, 0.062], P, {
        width: [0.022, 0.015, 0.011],
        depth: [0.036, 0.024, 0.016],
        profile: SOFT,
        lead: Y,
        segments: 5,
      }),
      ...fork(g, P, { width: 0.018, depth: [0.06, 0.038], crownX: 0.036, sweepFwd: 0.004 }),
      // long one-piece aero bar/stem
      sweep([ht, steererTop], K, { width: 0.038, depth: 0.066, profile: KAMM }),
      sweep([steererTop.clone().addScaledVector(steer, -0.012).add(v(0, 0, -0.012)), barC], K, { width: 0.028, depth: [0.042, 0.03], profile: KAMM, lead: Y, caps: true }),
      roadBar(hands, K, { flatTops: true, flare: 0.016 }),
      saddle(g.saddle, K),
      ...drive(g, K)
    );
    frame.add(...wordmarks("torq", accent, bb.clone().add(v(0, 0.01, 0.015)), dtTop, 0.3, 0.022, 0.52));
    // accent window badge on the seatmast
    frame.add(sweep([J.clone().addScaledVector(seatDir, 0.01), J.clone().addScaledVector(seatDir, 0.035)], A, { width: 0.0315, depth: 0.0495, profile: KAMM }));

    return {
      frame,
      rearWheel: at(carbonWheel(R, 0.062, K, accent, 20), rearAxle),
      frontWheel: at(carbonWheel(R, 0.051, K, accent, 18), frontAxle),
      cranks: cranksAt(bb, crankLength, K),
      anchors,
    };
  },
};

/* ------------------------------------------------------------------------ */
/* 3. Torq Emonte — lightweight climber                                     */
/* ------------------------------------------------------------------------ */

export const torqEmonte: BikeDesign = {
  id: "torq-emonte",
  name: "Emonte",
  category: "road",
  description: "Featherweight climber with classic straight lines, a seatmast cap and a long, low stem.",
  defaultColors: { frame: "#24489c", accent: "#f2f4f7" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.338;
    const g = frameGeo({ R, rearZ: -0.49, frontZ: 0.495, bbZ: -0.08, bbDrop: 0.072, headAngle: 73.3, forkLength: 0.368, rake: 0.045, headTube: 0.145, seatAngle: 73.5, saddleHeight: 0.725 });
    const { rearAxle, frontAxle, bb, headBottom: hb, headTop: ht, steer, seatDir } = g;
    const crankLength = 0.1725;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();

    const clamp = ht.clone().addScaledVector(steer, 0.035); // 1.5 cm spacer + stem clamp centre
    const steererTop = ht.clone().addScaledVector(steer, 0.058);
    const barC = clamp.clone().addScaledVector(stemDir(steer, -12), 0.12);
    const hands = v(0.2, barC.y + 0.006, barC.z + 0.06);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength, saddle: g.saddle, hands, posture: 0.6 };

    const ttFront = lerp(ht, hb, 0.1);
    // near-level top tube: a few degrees of slope only
    const J = g.seatAt((ttFront.y - 0.045 - bb.y) / seatDir.y);
    const dtTop = lerp(hb, ht, 0.12);

    const frame = new THREE.Group();
    frame.add(
      sweep([hb.clone().addScaledVector(steer, -0.022), ht.clone().addScaledVector(steer, 0.01)], P, { width: [0.046, 0.038], depth: [0.05, 0.042], profile: SOFT }),
      // straight, slim tubes
      sweep([J.clone().addScaledVector(seatDir, 0.005), ttFront], P, { width: [0.027, 0.032], depth: [0.03, 0.036], profile: SOFT, lead: Y }),
      sweep([bb.clone().add(v(0, 0.008, 0.008)), dtTop], P, { width: [0.05, 0.044], depth: [0.048, 0.046], profile: SOFT }),
      sweep([bb, J], P, { width: [0.04, 0.032], depth: [0.044, 0.038], profile: kammProfile(5, 0.38) }),
      lateralDisc(0.026, 0.084, P, bb, 14),
      // seatmast (frame paint) + topper cap
      sweep([J, J.clone().addScaledVector(seatDir, 0.075)], P, { width: 0.03, depth: 0.036, profile: kammProfile(5, 0.38) }),
      sweep([J.clone().addScaledVector(seatDir, 0.055), g.saddle.clone().addScaledVector(seatDir, -0.042)], K, { width: 0.034, depth: 0.041, profile: kammProfile(5, 0.38) }),
      // high, straight seatstays + chainstays
      ...sweepPair([J.clone().addScaledVector(seatDir, -0.018), rearAxle.clone().add(v(0, 0.01, 0.01))], [0.015, 0.062], P, { width: 0.011, depth: [0.018, 0.013], profile: SOFT }),
      ...sweepPair([bb.clone().add(v(0, 0, -0.02)), lerp(bb, rearAxle, 0.5).add(v(0, 0.004, 0)), rearAxle], [0.038, 0.057, 0.062], P, {
        width: [0.021, 0.014, 0.011],
        depth: [0.03, 0.02, 0.014],
        profile: SOFT,
        lead: Y,
        segments: 5,
      }),
      ...fork(g, P, { width: 0.017, depth: [0.036, 0.022], crownX: 0.034, profile: SOFT, sweepFwd: 0.016 }),
      // separate long stem, spacer stack, round bar
      sweep([ht, steererTop], K, { width: 0.034, depth: 0.036, profile: ROUND }),
      sweep([ht.clone().addScaledVector(steer, 0.012), ht.clone().addScaledVector(steer, 0.018)], A, { width: 0.0345, depth: 0.0365, profile: ROUND }),
      sweep([clamp, barC], K, { width: 0.03, depth: 0.03, profile: SOFT, lead: Y, caps: true }),
      roadBar(hands, K),
      saddle(g.saddle, K),
      ...drive(g, K)
    );
    frame.add(...wordmarks("torq", accent, bb.clone().add(v(0, 0.008, 0.008)), dtTop, 0.26, 0.024, 0.5));
    frame.add(...wordmarks("torq", accent, J, ttFront, 0.13, 0.015, 0.45));

    return {
      frame,
      rearWheel: at(carbonWheel(R, 0.037, K, accent, 20), rearAxle),
      frontWheel: at(carbonWheel(R, 0.037, K, accent, 18), frontAxle),
      cranks: cranksAt(bb, crankLength, K),
      anchors,
    };
  },
};

/* ------------------------------------------------------------------------ */
/* 4. Glint TGR — compact race bike                                          */
/* ------------------------------------------------------------------------ */

export const glintTgr: BikeDesign = {
  id: "glint-tgr",
  name: "TGR",
  category: "road",
  description: "Compact race frame: steeply sloping top tube, long exposed seatpost and a chunky, asymmetric down tube.",
  defaultColors: { frame: "#0e2a47", accent: "#41c7d8" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.338;
    const g = frameGeo({ R, rearZ: -0.485, frontZ: 0.495, bbZ: -0.08, bbDrop: 0.07, headAngle: 73, forkLength: 0.37, rake: 0.045, headTube: 0.135, seatAngle: 73.5, saddleHeight: 0.725 });
    const { rearAxle, frontAxle, bb, headBottom: hb, headTop: ht, steer, seatDir } = g;
    const crankLength = 0.1725;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();

    const clamp = ht.clone().addScaledVector(steer, 0.035);
    const steererTop = ht.clone().addScaledVector(steer, 0.056);
    const barC = clamp.clone().addScaledVector(stemDir(steer, -8), 0.11);
    const hands = v(0.2, barC.y + 0.006, barC.z + 0.06);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength, saddle: g.saddle, hands, posture: 0.6 };

    const J = g.seatAt(0.4); // compact: low seat cluster
    const ttFront = lerp(ht, hb, 0.08);
    const dtTop = lerp(hb, ht, 0.3);
    const stayJoin = g.seatAt(0.37);
    const asym = 0.004; // down tube bulges to the drive side

    const frame = new THREE.Group();
    frame.add(
      // tapered, oversized head tube
      sweep([hb.clone().addScaledVector(steer, -0.03), lerp(hb, ht, 0.45), ht.clone().addScaledVector(steer, 0.01)], P, { width: [0.064, 0.05, 0.046], depth: [0.064, 0.05, 0.046], profile: ROUND, segments: 4 }),
      // steeply sloping top tube, flaring into the head tube
      sweep([J.clone().addScaledVector(seatDir, 0.012), lerp(J, ttFront, 0.6), ttFront.clone().add(v(0, 0, -0.008))], P, { width: [0.03, 0.032, 0.046], depth: [0.03, 0.036, 0.05], profile: SOFT, lead: Y, segments: 6 }),
      // chunky squared, asymmetric down tube
      sweep([withX(bb, asym).add(v(0, 0.012, 0.01)), withX(lerp(bb, dtTop, 0.55), asym), withX(dtTop, 0.002)], P, {
        width: [0.074, 0.062, 0.062],
        depth: [0.056, 0.054, 0.062],
        profile: squovalProfile(12, 3.6),
        segments: 6,
      }),
      sweep([bb, J.clone().addScaledVector(seatDir, 0.02)], P, { width: [0.05, 0.034], depth: [0.05, 0.038], profile: SOFT }),
      lateralDisc(0.031, 0.094, P, bb, 14),
      // long exposed D-shaped seatpost + clamp collar
      sweep([J.clone().addScaledVector(seatDir, -0.02), g.saddle.clone().addScaledVector(seatDir, -0.043)], K, { width: 0.025, depth: 0.032, profile: DSHAPE }),
      sweep([J.clone().addScaledVector(seatDir, 0.006), J.clone().addScaledVector(seatDir, 0.03)], P, { width: 0.036, depth: 0.042, profile: SOFT }),
      // slim stays joining just under the top tube, chunky chainstays
      ...sweepPair([stayJoin, rearAxle.clone().add(v(0, 0.01, 0.01))], [0.016, 0.062], P, { width: 0.011, depth: [0.02, 0.014], profile: SOFT }),
      ...sweepPair([bb.clone().add(v(0, 0, -0.02)), lerp(bb, rearAxle, 0.45).add(v(0, 0.004, 0)), rearAxle], [0.044, 0.058, 0.062], P, {
        width: [0.026, 0.016, 0.011],
        depth: [0.04, 0.026, 0.015],
        profile: squovalProfile(10, 3),
        lead: Y,
        segments: 5,
      }),
      ...fork(g, P, { width: 0.02, depth: [0.044, 0.024], crownX: 0.036, profile: SOFT, sweepFwd: 0.012 }),
      // stem + spacers + aero-top bar
      sweep([ht, steererTop], K, { width: 0.034, depth: 0.036, profile: ROUND }),
      sweep([clamp, barC], K, { width: 0.032, depth: 0.034, profile: squovalProfile(10, 3), lead: Y, caps: true }),
      roadBar(hands, K, { flatTops: true }),
      saddle(g.saddle, K),
      ...drive(g, K)
    );
    frame.add(...wordmarks("glint", accent, withX(bb, asym).add(v(0, 0.012, 0.01)), withX(dtTop, asym), 0.3, 0.031, 0.52));

    return {
      frame,
      rearWheel: at(carbonWheel(R, 0.045, K, accent, 20), rearAxle),
      frontWheel: at(carbonWheel(R, 0.045, K, accent, 18), frontAxle),
      cranks: cranksAt(bb, crankLength, K),
      anchors,
    };
  },
};

/** Licensed-lookalike bikes, wave 1 (see src/game/catalog/bikes.json). */
export const BIKES_E: BikeDesign[] = [spatializedTamarac, torqMadrone, torqEmonte, glintTgr];
