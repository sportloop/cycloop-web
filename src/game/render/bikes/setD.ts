import * as THREE from "three";
import type { BikeAnchors, BikeBuild, BikeColors, BikeDesign } from "./types";
import { at, crank, mat, saddle, tube, v } from "./parts";
import { centre } from "./setB-parts";
import {
  aeroBar,
  aeroStem,
  box,
  caliper,
  deepWheel,
  drivetrain,
  hoverBar,
  lateralDisc,
  lerp,
  loftPair,
  loftPath,
  mergeByMaterial,
  solveFrame,
  splitPost,
  tubeDecals,
  withX,
} from "./setD-kit";

/**
 * Set D: brand bikes, wave 1 (see src/game/catalog/bikes.json).
 *  - Canopy Aerion: aero race bike, Canopy Ultra: lightweight climber,
 *    Canopy Grain: gravel with the double-decker hover bar,
 *  - Rove Xenon AW: deep, slim-tubed aero road bike.
 * Frames are lofted carbon sections (setD-kit) merged per material; built with
 * the BB at z = 0 and centred on the wheelbase.
 */

type V3 = THREE.Vector3;
type Frame = ReturnType<typeof solveFrame>;

const cranksAt = (bb: V3, len: number, m: THREE.Material = mat.black()): [THREE.Object3D, THREE.Object3D] => [
  at(crank(len, -1, m), withX(bb, -0.075)),
  at(crank(len, 1, m), withX(bb, 0.075)),
];

/** Thru-axles, dropouts and disc calipers shared by every set-D bike. */
function hardware(f: Frame, rearHub: number, frontHub: number, legX: number) {
  const K = mat.black();
  const { rearAxle, frontAxle, bb, up, fwd } = f;
  return [
    tube(v(-rearHub - 0.012, rearAxle.y, rearAxle.z), v(rearHub + 0.012, rearAxle.y, rearAxle.z), 0.007, mat.darkAlloy(), 0.007, 6),
    tube(v(-legX - 0.01, frontAxle.y, frontAxle.z), v(legX + 0.01, frontAxle.y, frontAxle.z), 0.007, mat.darkAlloy(), 0.007, 6),
    ...[-1, 1].map((s) => box(0.008, 0.036, 0.034, K, withX(rearAxle, s * (rearHub + 0.002)).add(v(0, 0.004, 0.006)))),
    caliper(rearAxle, bb.clone().sub(rearAxle).normalize().add(v(0, 0.55, 0)), 0.08, rearHub),
    caliper(frontAxle, up.clone().addScaledVector(fwd, -0.45), 0.08, frontHub),
  ];
}

const forward = (seatDir: V3) => v(0, -seatDir.z, seatDir.y);

/* ------------------------------------------------------------------------ */
/* Canopy Aerion — aero race bike                                            */
/* ------------------------------------------------------------------------ */

export const canopyAerion: BikeDesign = {
  id: "canopy-aerion",
  name: "Aerion",
  category: "aero",
  description: "Canopy's WorldTour aero racer: truncated tubes, dropped stays, a one-piece wing cockpit and 62 mm carbon hoops.",
  defaultColors: { frame: "#2c4a6b", accent: "#f1f5f9" },
  build({ frame: paint, accent }: BikeColors): BikeBuild {
    const R = 0.34;
    const f = solveFrame({ R, bbDrop: 0.07, chainstay: 0.41, stack: 0.56, reach: 0.39, headAngle: 73.25, headTube: 0.14, offset: 0.045, seatAngle: 73.5, saddleHeight: 0.73 });
    const { bb, rearAxle, frontAxle, headBottom, up, fwd, seatAt, seatDir, steerAt } = f;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();

    const steerTop = steerAt(0.02);
    const stemDir = v(0, Math.sin(4 * (Math.PI / 180)), Math.cos(4 * (Math.PI / 180)));
    const clamp = steerTop.clone().addScaledVector(stemDir, 0.11);
    const hands = v(0.2, clamp.y - 0.004, clamp.z + 0.07);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength: 0.1725, saddle: f.saddle, hands, posture: 0.66 };

    const sf = forward(seatDir);
    const cluster = seatAt(0.465);
    const crownBot = headBottom.clone().addScaledVector(up, -0.04);
    const dtHead = steerAt(-0.105);
    const parts = new THREE.Group();
    parts.add(
      // head tube: deep, Kamm-tailed, flaring into the fork crown
      loftPath([crownBot, headBottom, steerAt(0.004)], [0.05, 0.036], [0.08, 0.066], P, { tail: 4.5, n: 3 }),
      // down tube: big truncated section
      loftPath([bb.clone().add(v(0, 0.012, -0.012)), lerp(bb, dtHead, 0.5), dtHead], [0.054, 0.046], [0.056, 0.07], P, { tail: 4, n: 2 }),
      lateralDisc(0.032, 0.088, P, bb, 14),
      // sloping top tube, deeper at the head
      loftPath([cluster.clone().addScaledVector(seatDir, -0.01), steerAt(-0.026)], [0.03, 0.036], [0.028, 0.042], P, { exp: 2.8 }),
      // aero seat tube, curved to hug the rear wheel, short mast above the cluster
      loftPath(
        [bb, seatAt(0.12).addScaledVector(sf, 0.011), seatAt(0.26).addScaledVector(sf, 0.007), seatAt(0.4), seatAt(0.51)],
        [0.036, 0.03],
        [0.054, 0.05],
        P,
        { tail: 4.5, n: 8 }
      ),
      // aero seatpost + saddle
      loftPath([seatAt(0.49), f.saddle.clone().addScaledVector(seatDir, -0.045)], 0.024, 0.044, K, { tail: 4.5 }),
      loftPath([seatAt(0.49), seatAt(0.515)], 0.033, 0.054, A, { tail: 4.5 }),
      box(0.03, 0.016, 0.05, K, f.saddle.clone().add(v(0, -0.038, 0.004))),
      saddle(f.saddle, K),
      // dropped, slim seatstays + deep chainstays
      ...loftPair([withX(seatAt(0.335), 0.017), withX(rearAxle, 0.066).add(v(0, 0.014, 0.004))], [0.013, 0.011], [0.024, 0.016], P, { exp: 2.6 }),
      ...loftPair([withX(bb, 0.036).add(v(0, 0.004, -0.03)), withX(rearAxle, 0.066).add(v(0, -0.002, 0.012))], [0.02, 0.012], [0.032, 0.018], P, { exp: 2.8 }),
      // fork: crown flush with the head tube, deep blades
      ...loftPair([withX(frontAxle, 0.054), withX(lerp(frontAxle, crownBot, 0.5), 0.052).addScaledVector(fwd, 0.007), withX(crownBot, 0.046).addScaledVector(up, 0.01)], [0.014, 0.02], [0.028, 0.046], P, {
        tail: 4.5,
        n: 6,
      }),
      loftPath([crownBot.clone().addScaledVector(up, -0.006), crownBot.clone().addScaledVector(up, 0.03)], 0.11, [0.06, 0.07], P, { exp: 3.5 }),
      // integrated cockpit
      ...aeroStem(steerTop, steerAt(0), clamp, K, { capD: 0.066 }),
      aeroBar(hands, K, { chord: 0.046 }),
      ...drivetrain(bb, rearAxle, seatAt(0.17)),
      ...hardware(f, 0.066, 0.05, 0.054)
    );
    const frame = mergeByMaterial(parts);
    frame.add(...tubeDecals("canopy", accent, bb, dtHead, 0.3, 0.025, 0.52));
    const wheelOpts = { R, tyre: 0.0135, depth: 0.062, rim: K, rotor: 0.08, decal: { brand: "canopy", color: accent } };
    return centre({
      frame,
      rearWheel: at(deepWheel({ ...wheelOpts, spokes: 24, cassette: 0.05, hubHalf: 0.066 }), rearAxle),
      frontWheel: at(deepWheel({ ...wheelOpts, spokes: 20, hubHalf: 0.05 }), frontAxle),
      cranks: cranksAt(bb, 0.1725),
      anchors,
    });
  },
};

/* ------------------------------------------------------------------------ */
/* Canopy Ultra — lightweight climbing race bike                             */
/* ------------------------------------------------------------------------ */

export const canopyUltra: BikeDesign = {
  id: "canopy-ultra",
  name: "Ultra",
  category: "road",
  description: "Featherweight all-rounder: slim round tubes, a compact sloping frame, pencil-thin dropped stays and 45 mm carbon wheels.",
  defaultColors: { frame: "#3a5068", accent: "#e8edf2" },
  build({ frame: paint, accent }: BikeColors): BikeBuild {
    const R = 0.338;
    const f = solveFrame({ R, bbDrop: 0.072, chainstay: 0.41, stack: 0.555, reach: 0.385, headAngle: 73.25, headTube: 0.135, offset: 0.045, seatAngle: 73.5, saddleHeight: 0.725 });
    const { bb, rearAxle, frontAxle, headBottom, up, fwd, seatAt, seatDir, steerAt } = f;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();

    const steerTop = steerAt(0.035);
    const stemDir = v(0, Math.sin(6 * (Math.PI / 180)), Math.cos(6 * (Math.PI / 180)));
    const clamp = steerTop.clone().addScaledVector(stemDir, 0.1);
    const hands = v(0.2, clamp.y - 0.004, clamp.z + 0.07);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength: 0.17, saddle: f.saddle, hands, posture: 0.56 };

    const cluster = seatAt(0.465);
    const crownBot = headBottom.clone().addScaledVector(up, -0.03);
    const dtHead = steerAt(-0.1);
    const parts = new THREE.Group();
    parts.add(
      // tapered round head tube
      loftPath([crownBot, headBottom, steerAt(0.004)], [0.047, 0.036], [0.05, 0.04], P, { n: 3, seg: 12, exp: 2 }),
      // round-ish down tube, squarer at the BB
      loftPath([bb.clone().add(v(0, 0.01, -0.01)), dtHead], [0.052, 0.042], [0.046, 0.042], P, { exp: 2.3 }),
      lateralDisc(0.028, 0.086, P, bb, 14),
      // skinny, steeply sloping top tube
      loftPath([cluster.clone().addScaledVector(seatDir, -0.012), steerAt(-0.024)], [0.028, 0.032], [0.026, 0.033], P, { exp: 2 }),
      // straight round seat tube
      loftPath([bb, seatAt(0.495)], [0.036, 0.03], [0.04, 0.032], P, { exp: 2.1 }),
      // slim D-shaped post with a long exposure
      loftPath([seatAt(0.48), f.saddle.clone().addScaledVector(seatDir, -0.045)], 0.022, 0.026, K, { tail: 3.5, seg: 10 }),
      loftPath([seatAt(0.475), seatAt(0.5)], 0.033, 0.036, P, { seg: 10 }),
      box(0.03, 0.016, 0.05, K, f.saddle.clone().add(v(0, -0.038, 0.004))),
      saddle(f.saddle, K),
      // pencil-thin dropped stays + chainstays
      ...loftPair([withX(seatAt(0.4), 0.014), withX(rearAxle, 0.066).add(v(0, 0.013, 0.004))], [0.011, 0.009], [0.013, 0.01], P, { exp: 2, seg: 8 }),
      ...loftPair([withX(bb, 0.034).add(v(0, 0.004, -0.028)), withX(rearAxle, 0.066).add(v(0, -0.002, 0.012))], [0.018, 0.011], [0.026, 0.014], P, { exp: 2.2, seg: 10 }),
      // straight slim fork
      ...loftPair([withX(frontAxle, 0.053), withX(lerp(frontAxle, crownBot, 0.55), 0.05).addScaledVector(fwd, 0.006), withX(crownBot, 0.044).addScaledVector(up, 0.008)], [0.012, 0.018], [0.017, 0.03], P, {
        exp: 2.2,
        n: 6,
        seg: 10,
      }),
      loftPath([crownBot.clone().addScaledVector(up, -0.005), crownBot.clone().addScaledVector(up, 0.026)], 0.1, [0.04, 0.048], P, { exp: 3 }),
      // integrated cockpit (slimmer than the aero bike's) on a short spacer stack
      ...aeroStem(steerTop, steerAt(0), clamp, K, { w: 0.032, d: 0.03, capD: 0.042 }),
      aeroBar(hands, K, { chord: 0.036 }),
      // accent: head badge + seat collar
      loftPath([steerAt(-0.08), steerAt(-0.035)], 0.0395, 0.0425, A, { exp: 2 }),
      ...drivetrain(bb, rearAxle, seatAt(0.165), [0.1, 0.085]),
      ...hardware(f, 0.066, 0.05, 0.053)
    );
    const frame = mergeByMaterial(parts);
    frame.add(...tubeDecals("canopy", accent, bb, dtHead, 0.27, 0.024, 0.52));
    const wheelOpts = { R, tyre: 0.0135, depth: 0.045, rim: K, rotor: 0.08, decal: { brand: "canopy", color: accent } };
    return centre({
      frame,
      rearWheel: at(deepWheel({ ...wheelOpts, spokes: 24, cassette: 0.05, hubHalf: 0.066 }), rearAxle),
      frontWheel: at(deepWheel({ ...wheelOpts, spokes: 20, hubHalf: 0.05 }), frontAxle),
      cranks: cranksAt(bb, 0.17),
      anchors,
    });
  },
};

/* ------------------------------------------------------------------------ */
/* Canopy Grain — gravel bike with the double-decker hover bar               */
/* ------------------------------------------------------------------------ */

export const canopyGrain: BikeDesign = {
  id: "canopy-grain",
  name: "Grain",
  category: "gravel",
  description: "Fast gravel racer with Canopy's double-decker hover bar, a split leaf-spring seatpost and tan-wall 40s.",
  defaultColors: { frame: "#5b6b4e", accent: "#e9d8b4" },
  build({ frame: paint, accent }: BikeColors): BikeBuild {
    const R = 0.356;
    const T = 0.019;
    const f = solveFrame({ R, bbDrop: 0.075, chainstay: 0.425, stack: 0.59, reach: 0.385, headAngle: 71.25, headTube: 0.16, offset: 0.05, seatAngle: 73.5, saddleHeight: 0.72 });
    const { bb, rearAxle, frontAxle, headBottom, up, fwd, seatAt, seatDir, steerAt } = f;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();

    const steerTop = steerAt(0.035);
    const stemDir = v(0, Math.sin(10 * (Math.PI / 180)), Math.cos(10 * (Math.PI / 180)));
    const clamp = steerTop.clone().addScaledVector(stemDir, 0.085);
    const hands = v(0.215, clamp.y - 0.002, clamp.z + 0.075);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength: 0.17, saddle: f.saddle, hands, posture: 0.42 };

    const sf = forward(seatDir);
    const cluster = seatAt(0.43);
    const crownBot = headBottom.clone().addScaledVector(up, -0.035);
    const dtHead = steerAt(-0.13);
    const parts = new THREE.Group();
    parts.add(
      loftPath([crownBot, headBottom, steerAt(0.004)], [0.052, 0.04], [0.058, 0.05], P, { n: 3, exp: 2.4, tail: 3 }),
      // big, flat-topped down tube
      loftPath([bb.clone().add(v(0, 0.012, -0.012)), lerp(bb, dtHead, 0.5), dtHead], [0.062, 0.052], [0.054, 0.056], P, { exp: 3, n: 2 }),
      lateralDisc(0.033, 0.09, P, bb, 14),
      // steeply sloping top tube
      loftPath([cluster.clone().addScaledVector(seatDir, -0.01), steerAt(-0.028)], [0.034, 0.038], [0.03, 0.04], P, { exp: 2.8 }),
      loftPath([bb, seatAt(0.18).addScaledVector(sf, 0.008), seatAt(0.46)], [0.04, 0.032], [0.046, 0.036], P, { exp: 2.4, tail: 3.2, n: 5 }),
      // split leaf-spring post
      ...splitPost(seatAt(0.46), f.saddle, seatDir, K),
      loftPath([seatAt(0.44), seatAt(0.47)], 0.036, 0.04, A, { seg: 10 }),
      saddle(f.saddle, K),
      // low dropped stays, flared for tyre clearance
      ...loftPair(
        [withX(seatAt(0.33), 0.018), withX(lerp(seatAt(0.33), rearAxle, 0.45), 0.052), withX(rearAxle, 0.068).add(v(0, 0.014, 0.004))],
        [0.014, 0.011],
        [0.02, 0.014],
        P,
        { exp: 2.4, n: 5, seg: 10 }
      ),
      ...loftPair(
        [withX(bb, 0.036).add(v(0, 0.002, -0.03)), withX(lerp(bb, rearAxle, 0.45), 0.058), withX(rearAxle, 0.068).add(v(0, -0.002, 0.012))],
        [0.022, 0.012],
        [0.03, 0.016],
        P,
        { exp: 2.6, n: 5, seg: 10 }
      ),
      // straight, wide-stance gravel fork
      ...loftPair([withX(frontAxle, 0.06), withX(lerp(frontAxle, crownBot, 0.5), 0.058).addScaledVector(fwd, 0.004), withX(crownBot, 0.05).addScaledVector(up, 0.008)], [0.016, 0.022], [0.022, 0.036], P, {
        exp: 2.4,
        n: 6,
        seg: 10,
      }),
      loftPath([crownBot.clone().addScaledVector(up, -0.006), crownBot.clone().addScaledVector(up, 0.03)], 0.124, [0.05, 0.056], P, { exp: 3.2 }),
      // stem + hover bar
      ...aeroStem(steerTop, steerAt(0), clamp, K, { w: 0.034, d: 0.032, capD: 0.05 }),
      hoverBar(hands, K, K),
      ...drivetrain(bb, rearAxle, null, [0.095]),
      ...hardware(f, 0.068, 0.05, 0.06)
    );
    const frame = mergeByMaterial(parts);
    frame.add(...tubeDecals("canopy", accent, bb, dtHead, 0.3, 0.029, 0.5));
    const wheelOpts = { R, tyre: T, depth: 0.03, rim: K, rotor: 0.08, sidewall: "#a77b4f", rimWidth: 0.027 };
    return centre({
      frame,
      rearWheel: at(deepWheel({ ...wheelOpts, spokes: 24, cassette: 0.055, hubHalf: 0.068 }), rearAxle),
      frontWheel: at(deepWheel({ ...wheelOpts, spokes: 24, hubHalf: 0.05 }), frontAxle),
      cranks: cranksAt(bb, 0.17),
      anchors,
    });
  },
};

/* ------------------------------------------------------------------------ */
/* Rove Xenon AW — deep-section aero road bike                               */
/* ------------------------------------------------------------------------ */

export const roveXenonAW: BikeDesign = {
  id: "rove-xenon-aw",
  name: "Xenon AW",
  category: "aero",
  description: "Rove's aero flagship: deep, razor-slim tubes, a near-level top tube, one-piece cockpit and 65 mm carbon wheels.",
  defaultColors: { frame: "#101114", accent: "#e11d2e" },
  build({ frame: paint, accent }: BikeColors): BikeBuild {
    const R = 0.34;
    const f = solveFrame({ R, bbDrop: 0.07, chainstay: 0.408, stack: 0.565, reach: 0.395, headAngle: 73.5, headTube: 0.15, offset: 0.045, seatAngle: 73.5, saddleHeight: 0.73 });
    const { bb, rearAxle, frontAxle, headBottom, up, fwd, seatAt, seatDir, steerAt } = f;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const K = mat.black();

    const steerTop = steerAt(0.014);
    const stemDir = v(0, Math.sin(-1 * (Math.PI / 180)), Math.cos(-1 * (Math.PI / 180)));
    const clamp = steerTop.clone().addScaledVector(stemDir, 0.11);
    const hands = v(0.2, clamp.y - 0.004, clamp.z + 0.07);
    const anchors: BikeAnchors = { wheelRadius: R, rearAxle, frontAxle, bottomBracket: bb, crankLength: 0.1725, saddle: f.saddle, hands, posture: 0.68 };

    const sf = forward(seatDir);
    const ttFront = steerAt(-0.022);
    // near-level top tube: ~3° of slope back to the cluster
    const clusterD = (ttFront.y - 0.035 - bb.y) / seatDir.y;
    const cluster = seatAt(clusterD);
    const crownBot = headBottom.clone().addScaledVector(up, -0.04);
    const dtHead = steerAt(-0.115);
    const parts = new THREE.Group();
    parts.add(
      // very deep, slim head tube
      loftPath([crownBot, headBottom, steerAt(0.004)], [0.044, 0.034], [0.1, 0.088], P, { tail: 5.5, exp: 2.2, n: 3 }),
      // deep, narrow down tube
      loftPath([bb.clone().add(v(0, 0.014, -0.016)), lerp(bb, dtHead, 0.5), dtHead], [0.042, 0.034], [0.068, 0.086], P, { tail: 5, n: 2 }),
      lateralDisc(0.034, 0.086, P, bb, 14),
      // straight, slim top tube
      loftPath([cluster.clone().addScaledVector(seatDir, -0.014), ttFront], [0.025, 0.029], [0.04, 0.052], P, { exp: 2.4, tail: 4 }),
      // deep seat tube with a wheel cut-out
      loftPath(
        [bb, seatAt(0.15).addScaledVector(sf, 0.016), seatAt(0.33).addScaledVector(sf, 0.014), seatAt(clusterD - 0.04), seatAt(clusterD + 0.02)],
        [0.032, 0.027],
        [0.068, 0.06],
        P,
        { tail: 5.5, n: 8 }
      ),
      // deep aero post
      loftPath([seatAt(clusterD), f.saddle.clone().addScaledVector(seatDir, -0.045)], 0.022, 0.05, K, { tail: 5 }),
      box(0.03, 0.016, 0.05, K, f.saddle.clone().add(v(0, -0.038, 0.004))),
      saddle(f.saddle, K),
      // very low dropped, bladed seatstays + deep chainstays
      ...loftPair([withX(seatAt(0.3), 0.017), withX(rearAxle, 0.066).add(v(0, 0.014, 0.004))], [0.012, 0.011], [0.028, 0.018], P, { exp: 2.4, tail: 3 }),
      ...loftPair([withX(bb, 0.036).add(v(0, 0.004, -0.03)), withX(rearAxle, 0.066).add(v(0, -0.002, 0.012))], [0.019, 0.012], [0.036, 0.02], P, { exp: 2.8 }),
      // deep straight fork blades, integrated crown
      ...loftPair([withX(frontAxle, 0.054), withX(lerp(frontAxle, crownBot, 0.5), 0.052).addScaledVector(fwd, 0.005), withX(crownBot, 0.046).addScaledVector(up, 0.01)], [0.013, 0.019], [0.032, 0.056], P, {
        tail: 5,
        n: 6,
      }),
      loftPath([crownBot.clone().addScaledVector(up, -0.006), crownBot.clone().addScaledVector(up, 0.03)], 0.108, [0.07, 0.09], P, { exp: 3.5, tail: 5 }),
      // one-piece cockpit: level stem flowing from the head tube, wide wing tops
      ...aeroStem(steerTop, steerAt(0), clamp, K, { w: 0.036, d: 0.028, capD: 0.084 }),
      aeroBar(hands, K, { chord: 0.05 }),
      ...drivetrain(bb, rearAxle, seatAt(0.17)),
      ...hardware(f, 0.066, 0.05, 0.054)
    );
    const frame = mergeByMaterial(parts);
    frame.add(
      ...tubeDecals("rove", accent, bb, dtHead, 0.34, 0.02, 0.5),
      ...tubeDecals("rove", accent, cluster, ttFront, 0.12, 0.0145, 0.5)
    );
    const wheelOpts = { R, tyre: 0.0135, depth: 0.066, rim: K, rotor: 0.08, decal: { brand: "rove", color: accent }, rimWidth: 0.027 };
    return centre({
      frame,
      rearWheel: at(deepWheel({ ...wheelOpts, spokes: 24, cassette: 0.05, hubHalf: 0.066 }), rearAxle),
      frontWheel: at(deepWheel({ ...wheelOpts, spokes: 20, hubHalf: 0.05 }), frontAxle),
      cranks: cranksAt(bb, 0.1725),
      anchors,
    });
  },
};

/** Licensed-lookalike bikes, wave 1 (see src/game/catalog/bikes.json). */
export const BIKES_D: BikeDesign[] = [canopyAerion, canopyUltra, canopyGrain, roveXenonAW];
