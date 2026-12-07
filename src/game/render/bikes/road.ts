import * as THREE from "three";
import type { BikeColors, BikeDesign } from "./types";
import { at, chain, chainring, crank, dropBar, mat, saddle, tube, v, wheel } from "./parts";

/** Reference design — copy this structure for new bikes. */
export const roadEndurance: BikeDesign = {
  id: "road-endurance",
  name: "Domestique",
  category: "road",
  description: "All-day endurance road bike with a relaxed, slightly taller front end.",
  defaultColors: { frame: "#2563eb", accent: "#f8fafc" },
  build({ frame: paint, accent }: BikeColors) {
    const R = 0.34;
    const anchors = {
      wheelRadius: R,
      rearAxle: v(0, R, -0.5),
      frontAxle: v(0, R, 0.5),
      bottomBracket: v(0, 0.29, -0.06),
      crankLength: 0.17,
      saddle: v(0, 0.95, -0.26),
      hands: v(0.21, 0.99, 0.47),
      posture: 0.45,
    };
    const { rearAxle, frontAxle, bottomBracket: bb } = anchors;
    const P = mat.paint(paint);
    const A = mat.paint(accent);
    const headTop = v(0, 0.86, 0.36);
    const headBottom = v(0, 0.72, 0.4);
    const seatTop = v(0, 0.8, -0.2);

    const frame = new THREE.Group();
    frame.add(
      tube(bb, seatTop, 0.02, P),
      tube(seatTop, headTop, 0.018, P),
      tube(bb, headBottom, 0.024, P, 0.02),
      tube(headBottom, headTop, 0.024, P),
      tube(bb, rearAxle, 0.012, P),
      tube(v(0, 0.78, -0.21), rearAxle, 0.011, P),
      tube(headBottom, frontAxle, 0.016, A, 0.012),
      tube(seatTop, v(0, 0.92, -0.25), 0.012, mat.black()),
      tube(headTop, v(0, 0.95, 0.42), 0.014, mat.black()),
      dropBar(anchors.hands, mat.black()),
      saddle(anchors.saddle, mat.black()),
      chainring(bb),
      ...chain(bb, rearAxle)
    );
    return {
      frame,
      rearWheel: at(wheel({ radius: R, tyre: 0.014, rimDepth: 0.035 }), rearAxle),
      frontWheel: at(wheel({ radius: R, tyre: 0.014, rimDepth: 0.035 }), frontAxle),
      cranks: [at(crank(0.17, -1), bb.clone().setX(-0.075)), at(crank(0.17, 1), bb.clone().setX(0.075))],
      anchors,
    };
  },
};
