import * as THREE from "three";
import { toonColor, toonMaterial } from "../toon";

/**
 * Shared kit of bicycle parts. Designs should compose these (and add their
 * own bespoke shapes) so all bikes share proportions and the toon look.
 * All helpers return meshes already using toon materials with ink outlines.
 */

const Y = new THREE.Vector3(0, 1, 0);

export const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const ink = { thickness: 0.0025 };

/** Material helpers (cached). */
export const mat = {
  paint: (hex: string) => toonColor(hex, ink),
  black: () => toonColor("#1b1c22", ink),
  rubber: () => toonColor("#141418", ink),
  alloy: () => toonColor("#b9c0c9", ink),
  darkAlloy: () => toonColor("#4a4f59", ink),
  chrome: () => toonMaterial({ color: "#e6ebf0", emissive: "#3a4048" }, ink),
  leather: () => toonColor("#7a4b2a", ink),
  tan: () => toonColor("#c99a5b", ink),
};

/** A round tube from `a` to `b`. `radiusB` tapers the far end. */
export function tube(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material, radiusB = radius, segments = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radiusB, radius, len, segments);
  const m = new THREE.Mesh(geo, material);
  m.position.addVectors(a, b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(Y, dir.normalize());
  m.castShadow = true;
  return m;
}

/** Aero / flattened tube: elliptical section, `depth` is fore-aft size, `width` lateral. */
export function aeroTube(a: THREE.Vector3, b: THREE.Vector3, width: number, depth: number, material: THREE.Material) {
  const m = tube(a, b, 0.5, material, 0.5, 12);
  // Cylinder local X/Z are the section axes. Scale lateral = X.
  m.scale.set(width, 1, depth);
  return m;
}

/** Smooth bent tube through several points (handlebars, curved stays, fenders). */
export function curve(points: THREE.Vector3[], radius: number, material: THREE.Material, segments = 24) {
  const path = new THREE.CatmullRomCurve3(points);
  const m = new THREE.Mesh(new THREE.TubeGeometry(path, segments, radius, 6, false), material);
  m.castShadow = true;
  return m;
}

export type WheelOptions = {
  radius: number;
  /** Tyre cross-section radius (0.012 road … 0.05 fat bike) */
  tyre: number;
  /** Rim depth in metres (0.02 box rim … 0.08 deep aero) */
  rimDepth?: number;
  rimMaterial?: THREE.Material;
  /** "spokes" (count), "disc", or "tri" (3-spoke) */
  style?: "spokes" | "disc" | "tri";
  spokes?: number;
  tyreColor?: string;
  /** Knobbly tread (mtb / cx / fat) */
  knobs?: boolean;
};

/** A wheel centred at the origin, spinning around X. Position it at the axle. */
export function wheel(opts: WheelOptions) {
  const { radius, tyre, rimDepth = 0.025, style = "spokes", spokes = 16, knobs = false } = opts;
  const g = new THREE.Group();
  const rimMat = opts.rimMaterial ?? mat.black();
  const tyreMat = toonColor(opts.tyreColor ?? "#18181c", ink);

  const t = new THREE.Mesh(new THREE.TorusGeometry(radius - tyre, tyre, 8, 40), tyreMat);
  t.rotation.y = Math.PI / 2;
  t.castShadow = true;
  g.add(t);

  if (knobs) {
    const knob = new THREE.BoxGeometry(tyre * 1.6, tyre * 0.5, tyre * 0.7);
    const n = Math.round((radius * Math.PI * 2) / (tyre * 1.3));
    for (let i = 0; i < n; i += 1) {
      const k = new THREE.Mesh(knob, tyreMat);
      const a = (i / n) * Math.PI * 2;
      k.position.set(0, Math.cos(a) * radius, Math.sin(a) * radius);
      k.rotation.x = -a;
      g.add(k);
    }
  }

  const rimR = radius - tyre * 2;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, 0.02, 40, 1, true), rimMat);
  rim.rotation.z = Math.PI / 2;
  g.add(rim);
  if (rimDepth > 0.03) {
    // Deep-section rim face
    const face = new THREE.Mesh(new THREE.RingGeometry(rimR - rimDepth, rimR, 40), rimMat);
    face.rotation.y = Math.PI / 2;
    const face2 = face.clone();
    face.position.x = 0.011;
    face2.position.x = -0.011;
    face2.rotation.y = -Math.PI / 2;
    g.add(face, face2);
  }

  if (style === "disc") {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, 0.03, 40), rimMat);
    disc.rotation.z = Math.PI / 2;
    g.add(disc);
  } else if (style === "tri") {
    for (let i = 0; i < 3; i += 1) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.018, rimR, 0.05), rimMat);
      s.geometry.translate(0, rimR / 2, 0);
      s.rotation.x = (i / 3) * Math.PI * 2;
      g.add(s);
    }
  } else {
    const spokeMat = mat.alloy();
    for (let i = 0; i < spokes; i += 1) {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, rimR - 0.02, 3), spokeMat);
      s.geometry.translate(0, (rimR - 0.02) / 2 + 0.02, 0);
      s.rotation.x = (i / spokes) * Math.PI * 2;
      s.position.x = i % 2 ? 0.012 : -0.012;
      g.add(s);
    }
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.1, 10), mat.darkAlloy());
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  return g;
}

/** One crank arm + pedal for side `side` (-1 left, +1 right). Arm points down at rotation 0. */
export function crank(length: number, side: -1 | 1, material: THREE.Material = mat.darkAlloy(), flatPedal = false) {
  const g = new THREE.Group();
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.018, length, 0.03), material);
  arm.position.y = -length / 2;
  const pedal = new THREE.Mesh(
    flatPedal ? new THREE.BoxGeometry(0.1, 0.02, 0.1) : new THREE.BoxGeometry(0.08, 0.015, 0.07),
    mat.black()
  );
  pedal.position.set(side * 0.05, -length, 0);
  g.add(arm, pedal);
  g.position.x = side * 0.075;
  return g;
}

/** Chainring disc at the bottom bracket (static, drive side). */
export function chainring(bb: THREE.Vector3, radius = 0.1, material: THREE.Material = mat.darkAlloy()) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.006, 32), material);
  m.rotation.z = Math.PI / 2;
  m.position.copy(bb).setX(0.055);
  return m;
}

/** Chain run from chainring to rear cog (two straight lines). */
export function chain(bb: THREE.Vector3, rearAxle: THREE.Vector3, ringR = 0.1, cogR = 0.04) {
  const m = mat.darkAlloy();
  const x = 0.05;
  return [
    tube(v(x, bb.y + ringR, bb.z), v(x, rearAxle.y + cogR, rearAxle.z), 0.004, m),
    tube(v(x, bb.y - ringR, bb.z), v(x, rearAxle.y - cogR, rearAxle.z), 0.004, m),
  ];
}

/** Saddle with its top at `top`. */
export function saddle(top: THREE.Vector3, material: THREE.Material = mat.black(), wide = false) {
  const shape = new THREE.Shape();
  const w = wide ? 0.11 : 0.07;
  shape.moveTo(0, -0.12);
  shape.bezierCurveTo(w, -0.12, w, 0.02, 0.018, 0.13);
  shape.lineTo(-0.018, 0.13);
  shape.bezierCurveTo(-w, 0.02, -w, -0.12, 0, -0.12);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 2 });
  geo.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(geo, material);
  m.position.set(top.x, top.y, top.z);
  m.castShadow = true;
  return m;
}

/** Classic drop handlebar; `hands` = right hood position. */
export function dropBar(hands: THREE.Vector3, material: THREE.Material) {
  const x = hands.x;
  const g = new THREE.Group();
  const c = hands.clone();
  g.add(tube(v(-x, c.y, c.z - 0.06), v(x, c.y, c.z - 0.06), 0.013, material));
  for (const s of [-1, 1]) {
    g.add(
      curve(
        [v(s * x, c.y, c.z - 0.06), v(s * x, c.y + 0.01, c.z + 0.03), v(s * x, c.y - 0.06, c.z + 0.08), v(s * x, c.y - 0.14, c.z + 0.04), v(s * x, c.y - 0.15, c.z - 0.04)],
        0.012,
        material
      )
    );
    // brake hood
    g.add(tube(v(s * x, c.y - 0.005, c.z - 0.005), v(s * x, c.y + 0.03, c.z + 0.05), 0.016, mat.black()));
  }
  return g;
}

/** Straight/riser flat bar centred above `center`; grips at ±halfWidth. */
export function flatBar(center: THREE.Vector3, halfWidth: number, material: THREE.Material, rise = 0) {
  const g = new THREE.Group();
  g.add(
    curve(
      [v(-halfWidth, center.y + rise, center.z), v(-0.08, center.y, center.z), v(0.08, center.y, center.z), v(halfWidth, center.y + rise, center.z)],
      0.012,
      material,
      12
    )
  );
  for (const s of [-1, 1]) g.add(tube(v(s * (halfWidth - 0.1), center.y + rise, center.z), v(s * halfWidth, center.y + rise, center.z), 0.017, mat.black()));
  return g;
}

/** Convenience: wrap an Object3D positioned at `p`. */
export function at<T extends THREE.Object3D>(o: T, p: THREE.Vector3) {
  o.position.copy(p);
  return o;
}
