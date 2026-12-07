import * as THREE from "three";
import type { BikeAnchors, BikeColors, BikeDesign } from "./types";
import { at, chain, crank, curve, dropBar, flatBar, mat, saddle, tube, v, wheel } from "./parts";
import {
  arcPoint,
  basket,
  bottle,
  box,
  chainAt,
  fender,
  flat,
  forkBlades,
  dropBarLite,
  kickstand,
  lightenTyre,
  ring,
  lamp,
  lug,
  pair,
  pannier,
  rack,
  spring,
  stays,
  sx,
  xCyl,
} from "./setC-kit";

const lerp = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);

/** Point on the bb→saddle line at fraction t (seat tube follows the saddle line). */
const seatLine = (a: BikeAnchors, t: number) => lerp(a.bottomBracket, a.saddle, t);

/** Steerer extension above `top` following the head-tube axis. */
const alongHead = (bottom: THREE.Vector3, top: THREE.Vector3, extra: number) =>
  top.clone().addScaledVector(new THREE.Vector3().subVectors(top, bottom).normalize(), extra);

/** Brooks-style leather saddle with rails + copper rivets. */
function leatherSaddle(top: THREE.Vector3, leather: THREE.Material, wide = false) {
  const g = new THREE.Group();
  g.add(saddle(top, leather, wide));
  const copper = flat("#c8793a");
  const w = wide ? 0.09 : 0.055;
  const rivetGeo = new THREE.SphereGeometry(0.005, 5, 3);
  for (let i = 0; i < 3; i += 1) {
    const t = (i / 2 - 0.5) * 2;
    const rivet = new THREE.Mesh(rivetGeo, copper);
    rivet.position.set(t * w * 0.85, top.y - 0.012 - Math.abs(t) * 0.006, top.z - 0.118 + Math.abs(t) * 0.02);
    g.add(rivet);
  }
  g.add(...pair((s) => tube(v(s * 0.022, top.y - 0.05, top.z - 0.1), v(s * 0.012, top.y - 0.04, top.z + 0.11), 0.003, mat.chrome(), 0.003, 4)));
  return g;
}

// ---------------------------------------------------------------------------
// 1. Vintage lugged steel road bike
// ---------------------------------------------------------------------------
const classicSteel: BikeDesign = {
  id: "classic-lugged-steel",
  name: "Eroica",
  category: "classic",
  description: "Lugged Reynolds-style steel racer: chrome crown, quill stem, downtube shifters and a honey-leather saddle.",
  defaultColors: { frame: "#1f6b4f", accent: "#efe2bf" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.34;
    const anchors: BikeAnchors = {
      wheelRadius: R,
      rearAxle: v(0, R, -0.505),
      frontAxle: v(0, R, 0.52),
      bottomBracket: v(0, 0.27, -0.07),
      crankLength: 0.17,
      saddle: v(0, 0.96, -0.29),
      hands: v(0.2, 0.97, 0.46),
      posture: 0.5,
    };
    const { rearAxle, frontAxle, bottomBracket: bb } = anchors;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const C = mat.chrome();
    const r = 0.0145; // skinny 1" steel tubes

    const headTop = v(0, 0.86, 0.37);
    const headBottom = v(0, 0.715, 0.41);
    const seatTop = seatLine(anchors, 0.85);

    const frame = new THREE.Group();
    // main triangle (level top tube — classic square frame)
    frame.add(
      tube(bb, seatTop, r, P),
      tube(seatTop, headTop.clone().setY(0.845), r * 0.95, P),
      tube(bb, headBottom, r * 1.05, P),
      tube(headBottom, headTop, r * 1.25, P),
      // head tube accent panel
      tube(lerp(headBottom, headTop, 0.3), lerp(headBottom, headTop, 0.7), r * 1.3, A)
    );
    // lugs
    const ttFront = headTop.clone().setY(0.845);
    frame.add(
      lug(ttFront, seatTop, r, C),
      lug(headBottom, bb, r, C),
      lug(seatTop, ttFront, r, C),
      lug(seatTop, bb, r, C),
      lug(bb, headBottom, r, C, 0.04),
      lug(bb, seatTop, r, C, 0.04),
      tube(alongHead(headTop, headBottom, 0.0), alongHead(headTop, headBottom, 0.012), r * 1.6, C), // headset lower cup
      tube(headTop, alongHead(headBottom, headTop, 0.018), r * 1.6, C), // headset upper cup
      xCyl(bb, 0.021, 0.075, C, 12)
    );
    // stays
    const stayTop = lerp(bb, seatTop, 0.97);
    frame.add(
      ...stays(bb, rearAxle, 0.03, 0.062, 0.0095, P, 0.007),
      ...stays(stayTop, rearAxle, 0.02, 0.062, 0.008, P, 0.0065),
      ...pair((s) => box(v(s * 0.062, rearAxle.y, rearAxle.z + 0.01), 0.006, 0.03, 0.04, C)), // chrome dropouts
      box(v(0, stayTop.y - 0.12, stayTop.z - 0.075), 0.06, 0.012, 0.012, P) // brake bridge
    );
    // chrome fork with crown and curved blades
    const crown = lerp(headBottom, frontAxle, 0.05);
    frame.add(
      box(crown, 0.1, 0.022, 0.04, C),
      ...forkBlades(crown, frontAxle, 0.05, 0.0105, P, 0.045),
      ...pair((s) => tube(sx(lerp(crown, frontAxle, 0.8), s * 0.05), sx(frontAxle, s * 0.05), 0.0108, C, 0.009, 6)) // chromed fork tips
    );
    // side-pull brakes
    frame.add(
      box(v(0, crown.y - 0.01, crown.z + 0.035), 0.055, 0.05, 0.014, C),
      box(v(0, stayTop.y - 0.135, stayTop.z - 0.09), 0.055, 0.05, 0.014, C)
    );
    // quill stem + bars
    const quillTop = alongHead(headBottom, headTop, 0.085);
    const clamp = v(0, anchors.hands.y, anchors.hands.z - 0.06);
    frame.add(tube(headTop, quillTop, 0.011, C), tube(quillTop, clamp, 0.011, C, 0.012), xCyl(clamp, 0.016, 0.04, C, 10));
    frame.add(dropBar(anchors.hands, A));
    // downtube shifters
    const shifter = lerp(bb, headBottom, 0.72);
    frame.add(...pair((s) => tube(sx(shifter, s * 0.022), v(s * 0.03, shifter.y + 0.05, shifter.z + 0.012), 0.004, C, 0.003, 5)));
    // seatpost + leather saddle
    frame.add(tube(seatTop, v(0, anchors.saddle.y - 0.05, anchors.saddle.z), 0.0115, C), leatherSaddle(anchors.saddle, mat.tan()));
    // pump under top tube (period detail)
    frame.add(tube(lerp(seatTop, ttFront, 0.1).add(v(0, -0.028, 0)), lerp(seatTop, ttFront, 0.75).add(v(0, -0.028, 0)), 0.011, A));
    frame.add(ring(bb, 0.1, C), ...chain(bb, rearAxle, 0.1, 0.035), xCyl(sx(rearAxle, 0.045), 0.035, 0.02, C, 14));

    const w = () =>
      lightenTyre(wheel({ radius: R, tyre: 0.0125, rimDepth: 0.018, rimMaterial: mat.chrome(), spokes: 32, tyreColor: "#c99a5b" }));
    return {
      frame,
      rearWheel: at(w(), rearAxle),
      frontWheel: at(w(), frontAxle),
      cranks: [at(crank(0.17, -1, C), bb.clone().setX(-0.075)), at(crank(0.17, 1, C), bb.clone().setX(0.075))],
      anchors,
    };
  },
};

// ---------------------------------------------------------------------------
// 2. Loaded touring bike
// ---------------------------------------------------------------------------
const touringLoaded: BikeDesign = {
  id: "touring-loaded",
  name: "Packhorse",
  category: "touring",
  description: "Long-wheelbase steel tourer with racks, four panniers, full fenders and a bar bag — home is wherever you stop.",
  defaultColors: { frame: "#25466e", accent: "#e8a92a" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.35;
    const anchors: BikeAnchors = {
      wheelRadius: R,
      rearAxle: v(0, R, -0.56),
      frontAxle: v(0, R, 0.53),
      bottomBracket: v(0, 0.28, -0.08),
      crankLength: 0.17,
      saddle: v(0, 0.97, -0.31),
      hands: v(0.22, 1.0, 0.43),
      posture: 0.35,
    };
    const { rearAxle, frontAxle, bottomBracket: bb } = anchors;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const rackMat = mat.darkAlloy();
    const black = mat.black();
    const r = 0.016;

    const headTop = v(0, 0.9, 0.355);
    const headBottom = v(0, 0.735, 0.405);
    const seatTop = seatLine(anchors, 0.81);

    const frame = new THREE.Group();
    frame.add(
      tube(bb, seatTop, r, P),
      tube(seatTop, lerp(headBottom, headTop, 0.85), r, P),
      tube(bb, headBottom, r * 1.15, P),
      tube(headBottom, headTop, r * 1.3, P),
      xCyl(bb, 0.022, 0.075, black, 12),
      ...stays(bb, rearAxle, 0.032, 0.066, 0.01, P, 0.0075),
      ...stays(lerp(bb, seatTop, 0.97), rearAxle, 0.022, 0.066, 0.0085, P, 0.007)
    );
    // fork (steel, generous rake) + headset spacers + stem
    const crown = lerp(headBottom, frontAxle, 0.05);
    frame.add(box(crown, 0.1, 0.022, 0.04, P), ...forkBlades(crown, frontAxle, 0.052, 0.011, P, 0.05));
    const steerTop = alongHead(headBottom, headTop, 0.07);
    const clamp = v(0, anchors.hands.y, anchors.hands.z - 0.06);
    frame.add(tube(headTop, steerTop, 0.016, black), tube(lerp(headTop, steerTop, 0.6), clamp, 0.014, mat.alloy(), 0.013));
    frame.add(dropBarLite(anchors.hands, black));
    // bar-end shifters at the drops
    frame.add(...pair((s) => tube(v(s * anchors.hands.x, clamp.y - 0.15, clamp.z + 0.02), v(s * anchors.hands.x, clamp.y - 0.15, clamp.z - 0.02), 0.012, mat.alloy(), 0.008, 6)));
    // handlebar bag
    frame.add(box(v(0, clamp.y - 0.06, clamp.z + 0.12), 0.2, 0.14, 0.14, A), box(v(0, clamp.y + 0.008, clamp.z + 0.125), 0.205, 0.02, 0.15, black));
    // saddle
    frame.add(tube(seatTop, v(0, anchors.saddle.y - 0.05, anchors.saddle.z), 0.012, mat.alloy()), leatherSaddle(anchors.saddle, mat.leather()));
    // drivetrain: triple chainset, derailleur
    frame.add(ring(bb, 0.105, mat.darkAlloy()), ring(bb, 0.085, mat.darkAlloy(), 0.047), ...chain(bb, rearAxle, 0.105, 0.05));
    frame.add(xCyl(sx(rearAxle, 0.045), 0.05, 0.03, mat.alloy(), 14), box(v(0.055, rearAxle.y - 0.08, rearAxle.z + 0.01), 0.015, 0.07, 0.03, mat.darkAlloy()));
    // full fenders
    frame.add(fender(rearAxle, R + 0.03, 55, -135, 0.055, black), fender(frontAxle, R + 0.03, -100, 70, 0.055, black));
    // rear rack + panniers
    const rackY = 0.79;
    const stayAt = lerp(lerp(bb, seatTop, 0.97), rearAxle, 0.2);
    frame.add(rack(rearAxle, rackY, -0.73, -0.37, 0.07, sx(stayAt, 0.03), rackMat));
    frame.add(...pair((s) => pannier(v(s * 0.13, 0.6, -0.57), 0.11, 0.33, 0.3, A, black)));
    // tent roll on top of rear rack
    const tent = xCyl(v(0, rackY + 0.07, -0.56), 0.065, 0.36, mat.paint("#3d6b3a"), 10);
    frame.add(tent, ...pair((s) => xCyl(v(s * 0.12, rackY + 0.07, -0.56), 0.068, 0.02, black, 10)));
    // front low-rider rack + panniers
    frame.add(
      ...pair((s) => [
        tube(v(s * 0.09, 0.48, frontAxle.z - 0.12), v(s * 0.09, 0.48, frontAxle.z + 0.12), 0.005, rackMat, 0.005, 4),
        tube(v(s * 0.09, 0.48, frontAxle.z + 0.12), v(s * 0.052, frontAxle.y + 0.02, frontAxle.z), 0.005, rackMat, 0.005, 4),
        tube(v(s * 0.09, 0.48, frontAxle.z - 0.05), sx(lerp(crown, frontAxle, 0.55), s * 0.052), 0.005, rackMat, 0.005, 4),
        pannier(v(s * 0.13, 0.39, frontAxle.z), 0.1, 0.26, 0.24, A, black),
      ])
    );
    // bottle + kickstand
    frame.add(...bottle(lerp(bb, headBottom, 0.25), lerp(bb, headBottom, 0.6), 0.05, flat("#e8eef2"), black));
    frame.add(...kickstand(v(-0.045, bb.y + 0.01, bb.z - 0.12), v(-0.07, rearAxle.y - 0.045, rearAxle.z + 0.14), mat.alloy())); // folded up for riding

    const w = () => lightenTyre(wheel({ radius: R, tyre: 0.019, rimDepth: 0.022, rimMaterial: mat.alloy(), spokes: 32, tyreColor: "#1f1d1b" }));
    return {
      frame,
      rearWheel: at(w(), rearAxle),
      frontWheel: at(w(), frontAxle),
      cranks: [at(crank(0.17, -1, mat.alloy()), bb.clone().setX(-0.075)), at(crank(0.17, 1, mat.alloy()), bb.clone().setX(0.075))],
      anchors,
    };
  },
};

// ---------------------------------------------------------------------------
// 3. Dutch city bike (omafiets)
// ---------------------------------------------------------------------------
const dutchCity: BikeDesign = {
  id: "dutch-omafiets",
  name: "Oma",
  category: "city",
  description: "Step-through Dutch city bike: bolt-upright, swept-back bars, wicker basket, chain guard and a dynamo lamp.",
  defaultColors: { frame: "#7cc4ae", accent: "#f4ecd8" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.35;
    const anchors: BikeAnchors = {
      wheelRadius: R,
      rearAxle: v(0, R, -0.56),
      frontAxle: v(0, R, 0.6),
      bottomBracket: v(0, 0.27, -0.05),
      crankLength: 0.17,
      saddle: v(0, 0.96, -0.3),
      hands: v(0.26, 1.095, 0.31),
      posture: 0,
    };
    const { rearAxle, frontAxle, bottomBracket: bb } = anchors;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const C = mat.chrome();
    const black = mat.black();

    const headTop = v(0, 0.93, 0.37);
    const headBottom = v(0, 0.73, 0.45);
    const seatTop = seatLine(anchors, 0.8);

    const frame = new THREE.Group();
    // step-through double swoop
    const joinLow = seatLine(anchors, 0.22);
    frame.add(
      tube(bb, seatTop, 0.02, P),
      tube(headBottom, headTop, 0.024, P),
      curve([lerp(headBottom, headTop, 0.75), v(0, 0.72, 0.3), v(0, 0.52, 0.14), v(0, 0.44, 0.0), joinLow], 0.017, P, 10),
      curve([headBottom, v(0, 0.56, 0.36), v(0, 0.37, 0.16), v(0, 0.3, 0.02), bb], 0.023, P, 10),
      xCyl(bb, 0.024, 0.075, P, 12),
      ...stays(bb, rearAxle, 0.032, 0.066, 0.01, P, 0.008),
      ...stays(lerp(bb, seatTop, 0.96), rearAxle, 0.022, 0.066, 0.009, P, 0.008)
    );
    // fork + long steerer + stem
    const crown = lerp(headBottom, frontAxle, 0.04);
    frame.add(box(crown, 0.1, 0.024, 0.045, P), ...forkBlades(crown, frontAxle, 0.052, 0.012, P, 0.06));
    const steerTop = alongHead(headBottom, headTop, 0.07);
    const clamp = v(0, 1.035, 0.41);
    frame.add(tube(headTop, steerTop, 0.014, C), tube(steerTop, clamp, 0.013, C));
    // swept-back "North Road" bars
    const h = anchors.hands;
    frame.add(
      curve(
        [
          v(-h.x - 0.02, h.y + 0.002, h.z - 0.045),
          v(-h.x + 0.02, h.y - 0.005, h.z + 0.04),
          v(-0.19, 1.065, 0.42),
          v(-0.08, 1.04, 0.425),
          clamp,
          v(0.08, 1.04, 0.425),
          v(0.19, 1.065, 0.42),
          v(h.x - 0.02, h.y - 0.005, h.z + 0.04),
          v(h.x + 0.02, h.y + 0.002, h.z - 0.045),
        ],
        0.011,
        C,
        16
      ),
      ...pair((s) => tube(v(s * (h.x - 0.022), h.y - 0.004, h.z + 0.05), v(s * (h.x + 0.024), h.y + 0.003, h.z - 0.055), 0.017, mat.leather(), 0.017, 8)),
      ...pair((s) => tube(v(s * 0.18, 1.06, 0.42), v(s * 0.2, 1.04, 0.5), 0.005, C, 0.004, 5)) // brake levers
    );
    // bell
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2), C);
    bell.position.set(-0.14, 1.06, 0.43);
    frame.add(bell);
    // sprung saddle
    const st = anchors.saddle;
    frame.add(
      tube(seatTop, v(0, st.y - 0.07, st.z - 0.01), 0.013, C),
      tube(v(-0.05, st.y - 0.07, st.z - 0.08), v(0.05, st.y - 0.07, st.z - 0.08), 0.004, C),
      tube(v(0, st.y - 0.07, st.z - 0.01), v(0, st.y - 0.07, st.z - 0.08), 0.004, C),
      ...pair((s) => spring(v(s * 0.045, st.y - 0.07, st.z - 0.085), 0.03, 0.009, C)),
      leatherSaddle(st, mat.leather(), true)
    );
    // drivetrain + full chain guard (outboard of ring, inboard of crank)
    frame.add(ring(bb, 0.09, black), ...chain(bb, rearAxle, 0.09, 0.04));
    const gShape = new THREE.Shape();
    gShape.moveTo(bb.z + 0.11, bb.y + 0.0);
    gShape.absarc(bb.z, bb.y, 0.11, 0, Math.PI * 0.62, false);
    gShape.lineTo(rearAxle.z + 0.02, rearAxle.y + 0.065);
    gShape.absarc(rearAxle.z + 0.02, rearAxle.y, 0.065, Math.PI / 2, Math.PI * 1.5, false);
    gShape.lineTo(bb.z - 0.08, bb.y - 0.06);
    gShape.lineTo(bb.z - 0.02, bb.y + 0.02);
    const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: 0.006, bevelEnabled: false, curveSegments: 4 });
    gGeo.rotateY(-Math.PI / 2); // shape x → world z, extrude → -x
    const guard = new THREE.Mesh(gGeo, P);
    guard.position.x = 0.066;
    guard.castShadow = true;
    frame.add(guard);
    // fenders + rear rack + ring lock + rear light
    const fr = R + 0.03;
    frame.add(fender(rearAxle, fr, 50, -140, 0.07, P), fender(frontAxle, fr, -105, 75, 0.07, P));
    const rackY = 0.77;
    frame.add(rack(rearAxle, rackY, -0.76, -0.36, 0.08, sx(lerp(lerp(bb, seatTop, 0.96), rearAxle, 0.22), 0.03), C, 3));
    frame.add(...pair((s) => tube(v(s * 0.06, rackY + 0.02, -0.74), v(s * 0.06, rackY + 0.02, -0.42), 0.004, C, 0.004, 5))); // spring clip
    frame.add(lamp(v(0, rackY - 0.01, -0.775), 0.022, black, "#ff4040", -1));
    frame.add(box(arcPoint(rearAxle, fr, -118).add(v(0, 0, -0.005)), 0.05, 0.02, 0.012, flat("#e23b3b"))); // fender reflector
    const lockAt = lerp(lerp(bb, seatTop, 0.96), rearAxle, 0.5);
    frame.add(box(lockAt.clone().add(v(0, 0.01, 0)), 0.11, 0.05, 0.035, black));
    // wicker basket on the front, with dynamo headlamp
    const bc = v(0, 0.81, 0.63);
    frame.add(basket(bc, 0.34, 0.19, 0.28, flat("#c89b5c"), flat("#8a5a2b")));
    frame.add(
      tube(v(0, bc.y + 0.05, bc.z - 0.14), lerp(headTop, headBottom, 0.3), 0.006, C, 0.006, 5),
      ...pair((s) => tube(v(s * 0.12, bc.y - 0.005, bc.z + 0.1), sx(frontAxle, s * 0.055), 0.0045, C, 0.0045, 5)),
      lamp(v(0, bc.y - 0.03, bc.z + 0.16), 0.03, C),
      tube(v(0, bc.y - 0.005, bc.z + 0.13), v(0, bc.y - 0.02, bc.z + 0.14), 0.004, C, 0.004, 4)
    );
    // accent head-tube band + kickstand
    frame.add(tube(lerp(headBottom, headTop, 0.3), lerp(headBottom, headTop, 0.7), 0.026, A));
    frame.add(...kickstand(v(-0.05, rearAxle.y - 0.02, rearAxle.z + 0.08), v(-0.085, rearAxle.y - 0.06, rearAxle.z - 0.17), C)); // folded up

    const w = (dynamo: boolean) => {
      const g = lightenTyre(wheel({ radius: R, tyre: 0.022, rimDepth: 0.02, rimMaterial: mat.chrome(), spokes: 28, tyreColor: accent }));
      g.add(xCyl(v(0, 0, 0), dynamo ? 0.038 : 0.032, dynamo ? 0.06 : 0.07, dynamo ? mat.alloy() : black, 14)); // hub dynamo / hub gear
      return g;
    };
    return {
      frame,
      rearWheel: at(w(false), rearAxle),
      frontWheel: at(w(true), frontAxle),
      cranks: [at(crank(0.17, -1, C, true), bb.clone().setX(-0.078)), at(crank(0.17, 1, C, true), bb.clone().setX(0.078))],
      anchors,
    };
  },
};

// ---------------------------------------------------------------------------
// 4. Fat bike
// ---------------------------------------------------------------------------
const fatBike: BikeDesign = {
  id: "fat-snowmad",
  name: "Snowmad",
  category: "fat",
  description: "Rigid fat bike on 4.5-inch tyres: oversized tubes, wide bar and enough float for snow, sand and silliness.",
  defaultColors: { frame: "#ff7a1a", accent: "#22252b" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.37;
    const tyre = 0.055;
    const anchors: BikeAnchors = {
      wheelRadius: R,
      rearAxle: v(0, R, -0.56),
      frontAxle: v(0, R, 0.6),
      bottomBracket: v(0, 0.32, -0.08),
      crankLength: 0.17,
      saddle: v(0, 1.0, -0.3),
      hands: v(0.33, 1.05, 0.4),
      posture: 0.3,
    };
    const { rearAxle, frontAxle, bottomBracket: bb } = anchors;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const black = mat.black();

    const headTop = v(0, 0.95, 0.37);
    const headBottom = v(0, 0.8, 0.42);
    const seatTop = seatLine(anchors, 0.7);

    const frame = new THREE.Group();
    frame.add(
      tube(bb, seatTop, 0.022, P),
      tube(seatTop, lerp(headBottom, headTop, 0.8), 0.025, P, 0.022),
      tube(bb, headBottom, 0.032, P, 0.03),
      tube(headBottom.clone().add(v(0, -0.01, 0.003)), headTop, 0.03, P, 0.026),
      xCyl(bb, 0.03, 0.12, P, 12),
      // wide-spaced stays to clear the fat tyre
      ...stays(bb, rearAxle, 0.06, 0.095, 0.014, P, 0.011),
      ...stays(lerp(bb, seatTop, 0.96), rearAxle, 0.03, 0.095, 0.012, P, 0.01),
      ...pair((s) => box(v(s * 0.095, rearAxle.y, rearAxle.z + 0.015), 0.012, 0.05, 0.06, P)),
      xCyl(rearAxle, 0.008, 0.22, black, 6)
    );
    // big rigid fork
    const crown = lerp(headBottom, frontAxle, 0.04);
    frame.add(
      box(crown, 0.19, 0.035, 0.055, P),
      ...pair((s) => tube(sx(crown, s * 0.085), sx(frontAxle, s * 0.085), 0.017, P, 0.014)),
      xCyl(frontAxle, 0.008, 0.2, black, 6)
    );
    // stem + wide flat bar
    const steerTop = alongHead(headBottom, headTop, 0.04);
    const barC = v(0, anchors.hands.y - 0.02, anchors.hands.z);
    frame.add(tube(headTop, steerTop, 0.018, black), tube(steerTop, barC, 0.018, black, 0.02), flatBar(barC, 0.38, A, 0.02));
    // dropper post + saddle
    frame.add(
      tube(seatTop, lerp(seatTop, anchors.saddle, 0.55), 0.016, black),
      tube(lerp(seatTop, anchors.saddle, 0.55), v(0, anchors.saddle.y - 0.05, anchors.saddle.z), 0.0135, mat.alloy()),
      saddle(anchors.saddle, A)
    );
    // wide-chainline 1x drivetrain + clutch derailleur
    frame.add(ring(bb, 0.085, black, 0.1), ...chainAt(bb, rearAxle, 0.085, 0.055, 0.1));
    frame.add(box(v(0.11, rearAxle.y - 0.1, rearAxle.z + 0.01), 0.02, 0.09, 0.035, black));
    // disc brake calipers (left side)
    frame.add(
      box(v(-0.1, rearAxle.y + 0.07, rearAxle.z + 0.06), 0.03, 0.04, 0.06, mat.darkAlloy()),
      box(v(-0.1, frontAxle.y + 0.07, frontAxle.z - 0.06), 0.03, 0.04, 0.06, mat.darkAlloy())
    );
    // frame bag in accent
    const bagTop = lerp(seatTop, headTop, 0.5);
    frame.add(box(v(0, bagTop.y - 0.1, bagTop.z - 0.02), 0.06, 0.13, 0.3, A));

    const w = () => {
      const g = wheel({ radius: R - tyre * 0.25, tyre, rimDepth: 0.02, rimMaterial: black, spokes: 32, knobs: true, tyreColor: "#1a1a1e" });
      const rimR = R - tyre * 0.25 - tyre * 2;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, 0.085, 40, 1, true), mat.paint(paint));
      rim.rotation.z = Math.PI / 2;
      g.add(rim);
      g.add(xCyl(v(0, 0, 0), 0.03, 0.19, mat.darkAlloy(), 12)); // wide hub
      g.add(xCyl(v(-0.1, 0, 0), 0.09, 0.003, mat.alloy(), 24)); // disc rotor
      return g;
    };
    return {
      frame,
      rearWheel: at(w(), rearAxle),
      frontWheel: at(w(), frontAxle),
      cranks: [at(crank(0.17, -1, black, true), bb.clone().setX(-0.115)), at(crank(0.17, 1, black, true), bb.clone().setX(0.115))],
      anchors,
    };
  },
};

export const BIKES_C: BikeDesign[] = [classicSteel, touringLoaded, dutchCity, fatBike];
