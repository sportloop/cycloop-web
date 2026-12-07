import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { toonColor } from "../toon";
import type { BikeBuild } from "./types";
import { curve, ink, mat, tube, v } from "./parts";

/**
 * Bespoke parts for the off-road / gravel set (setB): economical knobbly
 * wheels, suspension forks, rear shock, dropper posts, bags and brakes.
 */

const D2R = Math.PI / 180;
const Y = new THREE.Vector3(0, 1, 0);

type V3 = THREE.Vector3;

/** Matrix that maps a unit Y-aligned cylinder centred at origin onto a→b. */
function spanMatrix(a: V3, b: V3) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const q = new THREE.Quaternion().setFromUnitVectors(Y, dir.clone().normalize());
  const p = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  return new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
}

function meshOf(geos: THREE.BufferGeometry[], material: THREE.Material) {
  const m = new THREE.Mesh(mergeGeometries(geos), material);
  geos.forEach((g) => g.dispose());
  m.castShadow = true;
  return m;
}

/** Left/right pair of tubes mirrored across x. `a`/`b` use their |x| as the offset. */
export function pair(a: V3, b: V3, radius: number, material: THREE.Material, radiusB = radius, segments = 6) {
  return [-1, 1].map((s) =>
    tube(v(s * Math.abs(a.x), a.y, a.z), v(s * Math.abs(b.x), b.y, b.z), radius, material, radiusB, segments)
  );
}

export const lerp3 = (a: V3, b: V3, t: number) => new THREE.Vector3().lerpVectors(a, b, t);

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                    */
/* ------------------------------------------------------------------ */

/**
 * Steering geometry from the head-tube top. Returns the steering-axis unit
 * vector (`up`, pointing up/back), the forward perpendicular (`fwd`), the head
 * tube bottom and the front axle placed at y = R with the given fork offset.
 */
export function steering(headTop: V3, headAngleDeg: number, headTubeLen: number, offset: number, R: number) {
  const a = headAngleDeg * D2R;
  const up = v(0, Math.sin(a), -Math.cos(a));
  const fwd = v(0, Math.cos(a), Math.sin(a));
  const headBottom = headTop.clone().addScaledVector(up, -headTubeLen);
  const s = (headTop.y + offset * Math.cos(a) - R) / Math.sin(a);
  const frontAxle = headTop.clone().addScaledVector(up, -s).addScaledVector(fwd, offset);
  frontAxle.y = R;
  return { up, fwd, headTop, headBottom, frontAxle, angle: headAngleDeg };
}
export type Steering = ReturnType<typeof steering>;

/** Point along the seat-tube line from the BB. */
export function seatLine(bb: V3, angleDeg: number, len: number) {
  const a = angleDeg * D2R;
  return v(0, bb.y + Math.sin(a) * len, bb.z - Math.cos(a) * len);
}

/** Rear axle from BB, chainstay length and wheel radius. */
export function rearAxleFrom(bb: V3, chainstay: number, R: number) {
  const dy = R - bb.y;
  return v(0, R, bb.z - Math.sqrt(chainstay * chainstay - dy * dy));
}

/** Headset spacers + stem. Returns parts and the bar clamp centre. */
export function stem(st: Steering, spacer: number, length: number, riseDeg: number, material: THREE.Material) {
  const top = st.headTop.clone().addScaledVector(st.up, spacer);
  const ang = (90 - st.angle + riseDeg) * D2R;
  const clamp = top.clone().add(v(0, Math.sin(ang) * length, Math.cos(ang) * length));
  const parts = [
    tube(st.headTop, top.clone().addScaledVector(st.up, 0.012), 0.017, mat.black(), 0.017, 8),
    tube(top.clone().addScaledVector(st.up, -0.005), clamp, 0.016, material, 0.015, 8),
    tube(v(-0.03, clamp.y, clamp.z), v(0.03, clamp.y, clamp.z), 0.02, material, 0.02, 8),
  ];
  return { parts, clamp };
}

/** Shift a finished build along z so the wheelbase is centred on the origin. */
export function centre(build: BikeBuild): BikeBuild {
  const { anchors } = build;
  const dz = -(anchors.frontAxle.z + anchors.rearAxle.z) / 2;
  for (const o of [build.frame, build.rearWheel, build.frontWheel, ...build.cranks]) o.position.z += dz;
  for (const p of [anchors.rearAxle, anchors.frontAxle, anchors.bottomBracket, anchors.saddle, anchors.hands]) p.z += dz;
  return build;
}

/* ------------------------------------------------------------------ */
/* Wheels                                                              */
/* ------------------------------------------------------------------ */

export type TreadStyle = "slick" | "file" | "cx" | "xc" | "trail";

export type WheelBOptions = {
  radius: number;
  /** Tyre cross-section radius */
  tyre: number;
  tread: TreadStyle;
  /** Sidewall colour (tan-wall); tread is always dark rubber */
  sidewall?: string;
  rimMaterial?: THREE.Material;
  rimDepth?: number;
  spokes?: number;
  /** Disc rotor radius (left side), 0 = none */
  rotor?: number;
  /** Cassette radius (right side), 0 = none (front wheel) */
  cassette?: number;
  /** Lateral hub half-width (boost hubs are wider) */
  hubHalf?: number;
};

/** Box without its bottom (-Y) face: 10 triangles per knob. */
function knobGeometry(w: number, h: number, d: number) {
  const box = new THREE.BoxGeometry(w, h, d);
  const idx = Array.from(box.index!.array);
  const ny = box.groups[3];
  idx.splice(ny.start, ny.count);
  box.setIndex(idx);
  box.clearGroups();
  return box;
}

/** Economical wheel: merged knobs/spokes, box-section rim, optional rotor & cassette. */
export function wheelB(o: WheelBOptions) {
  const { radius: R, tyre: t, tread, rimDepth = 0.022, spokes = 24, rotor = 0, cassette = 0, hubHalf = 0.05 } = o;
  const g = new THREE.Group();
  const rubber = toonColor("#1a1a1f", ink);
  const sideMat = o.sidewall ? toonColor(o.sidewall, ink) : rubber;
  const rimMat = o.rimMaterial ?? mat.black();

  // knob height; knob outer faces sit exactly at R so the wheel touches y = 0
  const kh = tread === "trail" ? t * 0.34 : tread === "xc" ? t * 0.26 : tread === "cx" ? t * 0.38 : 0;
  const outer = kh > 0 ? R - kh * 0.65 : R - 0.003;
  const tubular = R > 0.35 ? 32 : 30;
  const torus = new THREE.Mesh(new THREE.TorusGeometry(outer - t, t, 6, tubular), sideMat);
  torus.rotation.y = Math.PI / 2;
  torus.castShadow = true;
  g.add(torus);

  if (kh === 0) {
    // Smooth/file tread cap over (possibly tan) sidewalls
    const band = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.0006, R - 0.0006, t * 0.95, tubular, 1, true), rubber);
    band.rotation.z = Math.PI / 2;
    g.add(band);
  } else {
    const geos: THREE.BufferGeometry[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const s1 = new THREE.Vector3(1, 1, 1);
    const add = (w: number, d: number, angle: number, x: number, r: number, tilt: number, h = kh) => {
      const box = knobGeometry(w, h, d);
      e.set(-angle, 0, 0);
      q.setFromEuler(e);
      const qt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt);
      q.multiply(qt);
      m.compose(new THREE.Vector3(x, Math.cos(angle) * r, Math.sin(angle) * r), q, s1);
      box.applyMatrix4(m);
      geos.push(box);
    };
    const circ = Math.PI * 2 * R;
    if (tread === "cx") {
      // staggered chevron-ish knobs, alternating sides
      const n = Math.round(circ / (t * 2.1));
      for (let i = 0; i < n; i += 1) {
        const a = (i / n) * Math.PI * 2;
        const s = i % 2 ? 1 : -1;
        add(t * 0.75, t * 0.6, a, s * t * 0.42, R - kh / 2, 0);
      }
    } else {
      // centre blocks alternating with shoulder pairs
      const n = Math.round(circ / (t * (tread === "trail" ? 2.3 : 2.5)));
      for (let i = 0; i < n; i += 1) {
        const a = (i / n) * Math.PI * 2;
        if (i % 2 === 0) add(t * 1.0, t * 0.55, a, 0, R - kh / 2, 0);
        else {
          const r = R - kh / 2 - t * 0.22;
          add(t * 0.6, t * 0.6, a, t * 0.78, r, -0.55);
          add(t * 0.6, t * 0.6, a, -t * 0.78, r, 0.55);
        }
      }
    }
    g.add(meshOf(geos, rubber));
  }

  // Box-section rim (lathe profile around the axle)
  const rimOut = outer - t * 1.75;
  const rimIn = rimOut - rimDepth;
  const w = Math.max(0.018, t * 0.9);
  const prof = [v(rimIn, -w / 2, 0), v(rimOut, -w / 2, 0), v(rimOut, w / 2, 0), v(rimIn, w / 2, 0), v(rimIn, -w / 2, 0)].map(
    (p) => new THREE.Vector2(p.x, p.y)
  );
  const rimGeo = new THREE.LatheGeometry(prof, 24);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  rim.rotation.z = Math.PI / 2;
  g.add(rim);

  // Spokes: two-cross-ish tangential lacing, merged
  const sg: THREE.BufferGeometry[] = [];
  for (let i = 0; i < spokes; i += 1) {
    const side = i % 2 ? 1 : -1;
    const a0 = (i / spokes) * Math.PI * 2;
    const a1 = a0 + (i % 4 < 2 ? 0.35 : -0.35);
    const hub = v(side * hubHalf * 0.6, Math.cos(a0) * 0.024, Math.sin(a0) * 0.024);
    const rimP = v(side * 0.004, Math.cos(a1) * (rimIn + 0.002), Math.sin(a1) * (rimIn + 0.002));
    const len = hub.distanceTo(rimP);
    const c = new THREE.CylinderGeometry(0.0017, 0.0017, len, 3, 1, true);
    c.applyMatrix4(spanMatrix(hub, rimP));
    sg.push(c);
  }
  g.add(meshOf(sg, mat.alloy()));

  const hubMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, hubHalf * 2, 8), mat.darkAlloy());
  hubMesh.rotation.z = Math.PI / 2;
  g.add(hubMesh);

  if (rotor > 0) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(rotor, rotor, 0.002, 20), mat.chrome());
    disc.rotation.z = Math.PI / 2;
    disc.position.x = -hubHalf + 0.006;
    const spider = new THREE.Mesh(new THREE.CylinderGeometry(rotor * 0.62, rotor * 0.62, 0.005, 6), mat.darkAlloy());
    spider.rotation.z = Math.PI / 2;
    spider.position.x = -hubHalf + 0.006;
    g.add(disc, spider);
  }
  if (cassette > 0) {
    const cas = new THREE.Mesh(new THREE.CylinderGeometry(cassette * 0.45, cassette, 0.035, 14), mat.alloy());
    cas.rotation.z = Math.PI / 2;
    cas.position.x = hubHalf - 0.022;
    g.add(cas);
  }
  return g;
}

/* ------------------------------------------------------------------ */
/* Forks                                                               */
/* ------------------------------------------------------------------ */

/** Rigid fork: crown just below the head tube, legs bow forward to the axle. */
export function rigidFork(st: Steering, material: THREE.Material, legHalf = 0.055, crownWidth = 0.1) {
  const g = new THREE.Group();
  const crown = st.headBottom.clone().addScaledVector(st.up, -0.03);
  const axle = st.frontAxle;
  for (const s of [-1, 1]) {
    const top = v(s * 0.045, crown.y, crown.z);
    const bot = v(s * legHalf, axle.y, axle.z);
    const mid = lerp3(top, bot, 0.5).addScaledVector(st.fwd, 0.012);
    g.add(curve([top, mid, bot], 0.013, material, 6));
  }
  const crownBox = new THREE.Mesh(new THREE.BoxGeometry(crownWidth, 0.035, 0.05), material);
  crownBox.position.copy(crown);
  crownBox.quaternion.setFromUnitVectors(Y, st.up);
  g.add(crownBox, tube(crown, st.headBottom, 0.02, material, 0.022, 8));
  return { group: g, legPoint: (s: number, t: number) => lerp3(v(s * 0.045, crown.y, crown.z), v(s * legHalf, axle.y, axle.z), t) };
}

/**
 * Telescopic suspension fork with legs parallel to the steering axis.
 * `lowerLen` = axle → top of lowers, travel visible above.
 */
export function suspensionFork(
  st: Steering,
  opts: { stanchionR: number; lowerR: number; lowerLen: number; crown: THREE.Material; lowers: THREE.Material; legHalf?: number }
) {
  const { stanchionR, lowerR, lowerLen, legHalf = 0.058 } = opts;
  const g = new THREE.Group();
  const axle = st.frontAxle;
  const tCrown = st.headBottom.clone().sub(axle).dot(st.up) - 0.025;
  const at = (s: number, t: number) => axle.clone().addScaledVector(st.up, t).setX(s * legHalf);
  const stanMat = toonColor("#e0b04a", ink); // kashima-gold stanchions
  for (const s of [-1, 1]) {
    g.add(tube(at(s, -0.015), at(s, lowerLen), lowerR, opts.lowers, lowerR * 1.05, 8));
    g.add(tube(at(s, lowerLen - 0.02), at(s, tCrown + 0.01), stanchionR, stanMat, stanchionR, 8));
    // dust seal
    g.add(tube(at(s, lowerLen - 0.004), at(s, lowerLen + 0.012), lowerR * 1.08, mat.black(), lowerR * 1.0, 8));
  }
  // Arch over the tyre, in front of the legs
  const archBase = axle.clone().addScaledVector(st.up, lowerLen - 0.03);
  g.add(
    curve(
      [
        v(-legHalf, archBase.y, archBase.z).addScaledVector(st.fwd, 0.005),
        archBase.clone().addScaledVector(st.fwd, 0.04).addScaledVector(st.up, 0.04).setX(-legHalf * 0.5),
        archBase.clone().addScaledVector(st.fwd, 0.045).addScaledVector(st.up, 0.05).setX(0),
        archBase.clone().addScaledVector(st.fwd, 0.04).addScaledVector(st.up, 0.04).setX(legHalf * 0.5),
        v(legHalf, archBase.y, archBase.z).addScaledVector(st.fwd, 0.005),
      ],
      lowerR * 0.6,
      opts.lowers,
      10
    )
  );
  // Crown
  const crownC = at(0, tCrown).setX(0).addScaledVector(st.fwd, -0.012);
  const crownBox = new THREE.Mesh(new THREE.BoxGeometry(legHalf * 2 + stanchionR * 2.4, 0.035, 0.065), opts.crown);
  crownBox.position.copy(crownC);
  crownBox.quaternion.setFromUnitVectors(Y, st.up);
  g.add(crownBox, tube(crownC, st.headBottom, 0.021, mat.black(), 0.021, 8));
  // Axle ends & air cap
  g.add(tube(at(-1, 0).setX(-legHalf - 0.012), at(1, 0).setX(legHalf + 0.012), 0.009, mat.darkAlloy(), 0.009, 6));
  g.add(tube(at(-1, tCrown + 0.01), at(-1, tCrown + 0.035), stanchionR * 0.8, mat.darkAlloy(), stanchionR * 0.8, 6));
  return { group: g, at, travel: tCrown - lowerLen };
}

/* ------------------------------------------------------------------ */
/* Cockpit                                                             */
/* ------------------------------------------------------------------ */

/** Gravel drop bar with flared drops. `hands` = right hood; clamp is 0.065 behind. */
export function flaredDropBar(hands: V3, material: THREE.Material, tape: THREE.Material, flare = 1) {
  const g = new THREE.Group();
  const { x, y, z } = hands;
  const cz = z - 0.065;
  const tops = x - 0.015;
  g.add(tube(v(-tops, y, cz), v(tops, y, cz), 0.013, material, 0.013, 8));
  for (const s of [-1, 1]) {
    g.add(
      curve(
        [
          v(s * tops, y, cz),
          v(s * (x + 0.002 * flare), y + 0.008, cz + 0.05),
          v(s * (x + 0.02 * flare), y - 0.04, cz + 0.095),
          v(s * (x + 0.045 * flare), y - 0.105, cz + 0.07),
          v(s * (x + 0.06 * flare), y - 0.12, cz - 0.005),
        ],
        0.013,
        tape,
        10
      )
    );
    // hood + lever blade
    g.add(tube(v(s * x, y - 0.005, z - 0.012), v(s * (x + 0.004), y + 0.03, z + 0.035), 0.016, mat.black(), 0.013, 8));
    g.add(tube(v(s * (x + 0.004), y + 0.022, z + 0.035), v(s * (x + 0.022), y - 0.075, z + 0.06), 0.006, mat.black(), 0.005, 5));
  }
  return g;
}

/** Brake levers + shifter pod for a flat/riser bar. */
export function mtbControls(center: V3, halfWidth: number, rise: number) {
  const g = new THREE.Group();
  for (const s of [-1, 1]) {
    const base = v(s * (halfWidth - 0.115), center.y + rise * 0.9, center.z);
    g.add(tube(base, base.clone().add(v(s * 0.075, -0.012, 0.045)), 0.005, mat.darkAlloy(), 0.004, 5));
    g.add(tube(base.clone().add(v(0, 0, -0.012)), base.clone().add(v(0, 0.012, 0.012)), 0.011, mat.black(), 0.011, 6));
  }
  return g;
}

/* ------------------------------------------------------------------ */
/* Seatposts, shock, brakes, bags                                      */
/* ------------------------------------------------------------------ */

/** Dropper post from the seat-tube top to just under the saddle. */
export function dropperPost(seatTop: V3, saddleTop: V3) {
  const g = new THREE.Group();
  const dir = new THREE.Vector3().subVectors(saddleTop, seatTop).normalize();
  const end = saddleTop.clone().addScaledVector(dir, -0.045);
  const collar = seatTop.clone().addScaledVector(dir, 0.012);
  const lowerEnd = seatTop.clone().addScaledVector(dir, Math.min(0.12, seatTop.distanceTo(end) * 0.55));
  g.add(
    tube(seatTop.clone().addScaledVector(dir, -0.01), collar, 0.02, mat.darkAlloy(), 0.02, 8),
    tube(collar, lowerEnd, 0.0165, mat.black(), 0.0165, 8),
    tube(lowerEnd.clone().addScaledVector(dir, -0.008), lowerEnd.clone().addScaledVector(dir, 0.006), 0.0185, mat.darkAlloy(), 0.0185, 8),
    tube(lowerEnd, end, 0.0125, toonColor("#2a2b31", ink), 0.0125, 8),
    tube(end.clone().add(v(0, 0, -0.03)), end.clone().add(v(0, 0.012, 0.03)), 0.012, mat.darkAlloy(), 0.012, 6)
  );
  // actuation cable loop out of the collar
  g.add(
    curve(
      [collar.clone().add(v(0.012, 0, 0.012)), collar.clone().add(v(0.02, -0.05, 0.07)), collar.clone().add(v(0.015, -0.12, 0.09))],
      0.003,
      mat.black(),
      6
    )
  );
  return g;
}

/** Simple rigid seatpost with a clamp head. */
export function seatpost(seatTop: V3, saddleTop: V3, material: THREE.Material = mat.black()) {
  const dir = new THREE.Vector3().subVectors(saddleTop, seatTop).normalize();
  const end = saddleTop.clone().addScaledVector(dir, -0.04);
  return [
    tube(seatTop.clone().addScaledVector(dir, -0.02), end, 0.0136, material, 0.0136, 8),
    tube(seatTop.clone().addScaledVector(dir, -0.005), seatTop.clone().addScaledVector(dir, 0.015), 0.019, mat.darkAlloy(), 0.019, 8),
    tube(end.clone().add(v(0, 0, -0.025)), end.clone().add(v(0, 0.01, 0.025)), 0.01, mat.darkAlloy(), 0.01, 6),
  ];
}

/** Air shock with piggyback-free can, between two eyelets. */
export function airShock(a: V3, b: V3, body: THREE.Material, can: THREE.Material) {
  const g = new THREE.Group();
  const L = a.distanceTo(b);
  const p = (t: number) => lerp3(a, b, t);
  g.add(
    tube(a, p(0.06), 0.012, mat.darkAlloy(), 0.012, 6),
    tube(p(0.04), p(0.5), 0.024, can, 0.024, 8), // air can
    tube(p(0.48), p(0.52), 0.027, mat.black(), 0.027, 8), // seal ring
    tube(p(0.5), p(0.5 + 0.05 / L), 0.01, mat.chrome(), 0.01, 6), // exposed shaft
    tube(p(0.5 + 0.04 / L), p(0.94), 0.017, body, 0.015, 8), // damper body
    tube(p(0.75), p(0.75).add(v(0.03, 0.02, 0)), 0.008, toonColor("#3b82f6", ink), 0.008, 6), // lever
    tube(p(0.92), b, 0.012, mat.darkAlloy(), 0.012, 6)
  );
  for (const e of [a, b]) {
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.05, 8), mat.alloy());
    bolt.rotation.z = Math.PI / 2;
    bolt.position.copy(e);
    g.add(bolt);
  }
  return g;
}

/** Pivot bolt across the frame. */
export function pivot(p: V3, width = 0.1, r = 0.011) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, width, 8), mat.darkAlloy());
  m.rotation.z = Math.PI / 2;
  m.position.copy(p);
  return m;
}

/** Disc caliper (left side) centred on the rotor edge in direction `dir` from the axle. */
export function caliper(axle: V3, dir: V3, rotorR: number, hubHalf = 0.05) {
  const d = dir.clone().setX(0).normalize();
  const p = axle.clone().addScaledVector(d, rotorR - 0.006);
  p.x = -hubHalf + 0.004;
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.026, 0.055), mat.darkAlloy());
  m.position.copy(p);
  // long side tangent to the rotor
  m.rotation.x = Math.atan2(d.z, d.y);
  m.castShadow = true;
  return m;
}

/** Water bottle in a cage, lying along the line a→b, offset outward along `normal`. */
export function bottle(a: V3, b: V3, normal: V3, color: string) {
  const g = new THREE.Group();
  const n = normal.clone().normalize();
  const p0 = a.clone().addScaledVector(n, 0.045);
  const p1 = b.clone().addScaledVector(n, 0.045);
  const dir = new THREE.Vector3().subVectors(p1, p0).normalize();
  g.add(
    tube(p0, p1.clone().addScaledVector(dir, -0.03), 0.036, toonColor(color, ink), 0.036, 10),
    tube(p1.clone().addScaledVector(dir, -0.032), p1, 0.022, toonColor(color, ink), 0.012, 8),
    tube(p1, p1.clone().addScaledVector(dir, 0.015), 0.009, mat.black(), 0.009, 6)
  );
  for (const s of [-1, 1]) {
    g.add(tube(a.clone().add(v(s * 0.02, 0, 0)).addScaledVector(n, 0.02), b.clone().add(v(s * 0.02, 0, 0)).addScaledVector(n, 0.02), 0.003, mat.black(), 0.003, 4));
  }
  return g;
}

/** Soft bag: extruded side-profile polygon (points given as [z, y]) of lateral width `w`. */
export function softBag(profile: [number, number][], w: number, material: THREE.Material, x = 0) {
  const shape = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z, y)));
  const depth = Math.max(0.001, w - 0.016);
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1, curveSegments: 4 });
  geo.rotateY(-Math.PI / 2); // shape x -> world z, extrusion -> world -x
  geo.translate(depth / 2 + x, 0, 0);
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true;
  return m;
}

/** Wide-profile cantilever brake on a boss; returns arm tip for the straddle cable. */
export function cantilever(boss: V3, side: -1 | 1, inward: V3) {
  const g = new THREE.Group();
  const b = boss.clone().setX(side * Math.abs(boss.x));
  const tip = b.clone().add(v(side * 0.05, 0.03, 0)).addScaledVector(inward, -0.004);
  g.add(tube(b, tip, 0.006, mat.alloy(), 0.005, 5));
  // pad pointing inward to the rim
  const pad = b.clone().add(v(-side * 0.022, 0.004, 0)).addScaledVector(inward, 0.006);
  g.add(tube(b, pad, 0.004, mat.alloy(), 0.004, 4));
  const padBox = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.01, 0.035), mat.black());
  padBox.position.copy(pad);
  g.add(padBox);
  return { group: g, tip };
}
