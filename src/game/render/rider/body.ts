import * as THREE from "three";
import type { HairStyle } from "../../core/types";
import { addShaderPatch, toonVertexColors } from "../toon";
import { KIT_PATTERNS, type RiderLook } from "./look";
import { clusterIndex, indexAttribute } from "./lod";

/**
 * The cyclist body: one skinned mesh per rider (a single draw call), rigidly
 * skinned — every vertex belongs to exactly one bone. Each body part is
 * authored in its bone's local space; the pose code in `riderModel.ts` sets
 * bone transforms directly in model space every frame (no hierarchy).
 *
 * Colours are per-vertex (painted per triangle for crisp toon regions). Jersey
 * patterns, side panels, collar/cuffs and the race number are drawn
 * procedurally in the fragment shader from the bone-local position, so no
 * textures are needed (safe to construct in Node).
 */

// --- Skeleton -----------------------------------------------------------------

export const BONE = {
  torso: 0,
  head: 1,
  pony: 2,
  thighL: 3,
  thighR: 4,
  shinL: 5,
  shinR: 6,
  footL: 7,
  footR: 8,
  upperL: 9,
  upperR: 10,
  foreL: 11,
  foreR: 12,
  handL: 13,
  handR: 14,
  bottle: 15,
} as const;
export const BONE_COUNT = 16;

/** Body dimensions (metres, 178 cm rider). Limbs run along their bone's +Y. */
export const DIM = {
  thigh: 0.43,
  shin: 0.42,
  upperArm: 0.28,
  foreArm: 0.26,
  /** Wrist → centre of the grip, along hand +Y */
  grip: 0.055,
  /** Torso space: shoulder joint */
  shoulder: new THREE.Vector3(0.165, 0.47, -0.015),
  /** Torso space: top of the neck (head bone origin) */
  neckTop: new THREE.Vector3(0, 0.66, 0.01),
  /** Torso space: hip joints (x = ±) */
  hip: new THREE.Vector3(0.09, 0, 0),
  /** Foot space: pedal spindle under the ball of the foot */
  ball: new THREE.Vector3(0, -0.095, 0.1),
  /** Head space: centre of the skull */
  skull: new THREE.Vector3(0, 0.075, 0.02),
  /** Head space: ponytail root */
  ponyRoot: new THREE.Vector3(0, 0.05, -0.1),
  /** Head space: mouth (drinking target) */
  mouth: new THREE.Vector3(0, 0.02, 0.13),
};

// --- Regions ------------------------------------------------------------------

const enum R {
  Skin,
  SkinShade,
  Jersey,
  Sleeve,
  JerseySolid,
  Shorts,
  Sock,
  Shoe,
  ShoeAccent,
  Sole,
  Cleat,
  Helmet,
  HelmetStripe,
  Vent,
  LensTop,
  LensBottom,
  Frame,
  Hair,
  Glove,
  Mouth,
  Bottle,
  BottleCap,
  Blush,
}

type RegionFn = R | ((c: THREE.Vector3, n: THREE.Vector3) => R);

// --- Geometry helpers ---------------------------------------------------------

export type Ring = { y: number; rx: number; zf: number; zb?: number; cz?: number; cx?: number };

/**
 * Loft along local +Y through elliptical rings. θ = 0 faces +Z ("front").
 * `zf`/`zb` are the front/back half-depths so chests, calves and shoes can be
 * asymmetric. Ends are closed with slightly domed caps.
 */
export function loft(rings: Ring[], seg: number, caps: [boolean, boolean] = [true, true]): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const r of rings) {
    for (let j = 0; j < seg; j += 1) {
      const t = (j / seg) * Math.PI * 2;
      const s = Math.sin(t);
      const c = Math.cos(t);
      const d = c >= 0 ? r.zf : (r.zb ?? r.zf);
      pos.push((r.cx ?? 0) + r.rx * s, r.y, (r.cz ?? 0) + d * c);
    }
  }
  for (let i = 0; i < rings.length - 1; i += 1) {
    for (let j = 0; j < seg; j += 1) {
      const a = i * seg + j;
      const b = i * seg + ((j + 1) % seg);
      const c = a + seg;
      const d = b + seg;
      idx.push(a, b, c, b, d, c);
    }
  }
  const cap = (ri: number, dir: number) => {
    const r = rings[ri];
    const centre = pos.length / 3;
    const dome = Math.min(r.rx, r.zf) * 0.45;
    pos.push(r.cx ?? 0, r.y + dir * dome, r.cz ?? 0);
    for (let j = 0; j < seg; j += 1) {
      const a = ri * seg + j;
      const b = ri * seg + ((j + 1) % seg);
      if (dir > 0) idx.push(a, b, centre);
      else idx.push(b, a, centre);
    }
  };
  if (caps[0]) cap(0, -1);
  if (caps[1]) cap(rings.length - 1, 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const V = new THREE.Vector3();
const S = new THREE.Vector3();
export function mat(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return new THREE.Matrix4().compose(V.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(sx, sy, sz));
}

class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  region: number[] = [];
  bone: number[] = [];
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private c = new THREE.Vector3();
  private cen = new THREE.Vector3();
  private fn = new THREE.Vector3();
  private nm = new THREE.Matrix3();

  add(geo: THREE.BufferGeometry, bone: number, region: RegionFn, m: THREE.Matrix4 = M.identity()) {
    const p = geo.getAttribute("position");
    const n = geo.getAttribute("normal");
    const index = geo.getIndex();
    const count = index ? index.count : p.count;
    this.nm.getNormalMatrix(m);
    const vi = [0, 0, 0];
    for (let t = 0; t < count; t += 3) {
      for (let k = 0; k < 3; k += 1) vi[k] = index ? index.getX(t + k) : t + k;
      this.a.fromBufferAttribute(p, vi[0]);
      this.b.fromBufferAttribute(p, vi[1]);
      this.c.fromBufferAttribute(p, vi[2]);
      this.cen.copy(this.a).add(this.b).add(this.c).divideScalar(3);
      this.fn.subVectors(this.c, this.b).cross(V.subVectors(this.a, this.b)).normalize();
      const reg = typeof region === "number" ? region : region(this.cen, this.fn);
      for (let k = 0; k < 3; k += 1) {
        V.fromBufferAttribute(p, vi[k]).applyMatrix4(m);
        this.pos.push(V.x, V.y, V.z);
        V.fromBufferAttribute(n, vi[k]).applyMatrix3(this.nm).normalize();
        this.nrm.push(V.x, V.y, V.z);
        this.region.push(reg);
        this.bone.push(bone);
      }
    }
    geo.dispose();
  }
}

// --- Body parts (each in its bone's local space) ------------------------------

function torso(b: Builder) {
  // Arched back: the centre line bows toward -Z (the back) mid-spine.
  const bow = (y: number) => -0.03 * Math.sin(Math.PI * THREE.MathUtils.clamp(y / 0.56, 0, 1));
  const rings: Ring[] = [
    { y: -0.075, rx: 0.08, zf: 0.05, zb: 0.06, cz: -0.02 },
    { y: -0.045, rx: 0.13, zf: 0.09, zb: 0.11, cz: -0.02 },
    { y: 0.02, rx: 0.15, zf: 0.105, zb: 0.12 },
    { y: 0.085, rx: 0.145, zf: 0.1, zb: 0.115 },
    { y: 0.15, rx: 0.135, zf: 0.095, zb: 0.11 },
    { y: 0.25, rx: 0.14, zf: 0.1, zb: 0.115 },
    { y: 0.34, rx: 0.16, zf: 0.115, zb: 0.12 },
    { y: 0.415, rx: 0.175, zf: 0.12, zb: 0.115 },
    { y: 0.47, rx: 0.18, zf: 0.105, zb: 0.1 },
    { y: 0.52, rx: 0.15, zf: 0.085, zb: 0.088 },
    { y: 0.552, rx: 0.095, zf: 0.066, zb: 0.07 },
    { y: 0.575, rx: 0.06, zf: 0.052, zb: 0.052 },
    { y: 0.6, rx: 0.046, zf: 0.046, zb: 0.046 },
    { y: 0.67, rx: 0.044, zf: 0.044, zb: 0.044 },
  ].map((r) => ({ ...r, cz: (r.cz ?? 0) + bow(r.y) }));
  b.add(loft(rings, 14, [true, false]), BONE.torso, (c) => (c.y > 0.58 ? R.Skin : c.y < 0.085 ? R.Shorts : R.Jersey));
  // Rear pockets: a chunky bulge low on the back.
  b.add(new THREE.SphereGeometry(1, 8, 4), BONE.torso, R.JerseySolid, mat(0, 0.14, -0.1, 0.15, 0, 0, 0.115, 0.055, 0.04));
}

/** Anime skull (narrow V chin, slightly flat cheeks), centred on the origin. Shared with the spectators. */
export function animeSkullGeometry(radius = 0.112, widthSegments = 13, heightSegments = 9) {
  const k = radius / 0.112;
  const skull = new THREE.SphereGeometry(radius, widthSegments, heightSegments);
  const p = skull.getAttribute("position");
  for (let i = 0; i < p.count; i += 1) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    const low = THREE.MathUtils.clamp(-y / radius, 0, 1);
    const front = THREE.MathUtils.clamp((z + 0.03 * k) / (0.1 * k), 0, 1);
    const t = low * front;
    x *= 1 - 0.38 * t * t;
    y -= 0.022 * k * t;
    z += 0.012 * k * t;
    p.setXYZ(i, x * 0.94, y * 1.04, z);
  }
  skull.computeVertexNormals();
  return skull;
}

function head(b: Builder, style: HairStyle) {
  const C = DIM.skull;
  const skull = animeSkullGeometry();
  b.add(skull, BONE.head, (c, n) => (n.z > 0.55 && c.y < -0.035 && c.y > -0.07 && Math.abs(c.x) > 0.035 ? R.Blush : R.Skin), mat(C.x, C.y, C.z));
  // Nose, mouth, ears.
  b.add(new THREE.ConeGeometry(0.015, 0.035, 4), BONE.head, R.SkinShade, mat(C.x, C.y - 0.02, C.z + 0.112, Math.PI / 2 + 0.35, 0, Math.PI / 4, 1, 1, 0.8));
  b.add(new THREE.BoxGeometry(0.036, 0.008, 0.012), BONE.head, R.Mouth, mat(C.x, C.y - 0.058, C.z + 0.1, 0.2));
  for (const s of [-1, 1]) {
    b.add(new THREE.SphereGeometry(0.024, 5, 3), BONE.head, R.Skin, mat(s * 0.105, C.y - 0.01, C.z - 0.012, 0, 0, 0, 0.5, 1, 0.8));
  }

  // Helmet: elongated shell, tilted so the rim rides above the brow and drops behind.
  const hc = new THREE.Vector3(C.x, C.y + 0.03, C.z - 0.022);
  const shell = new THREE.SphereGeometry(0.128, 20, 9, Math.PI / 20, Math.PI * 2, 0, Math.PI * 0.56);
  b.add(
    shell,
    BONE.head,
    (c) => {
      // Classify by sphere grid cell so regions follow the mesh lines.
      const col = Math.floor(((Math.atan2(c.z, -c.x) - Math.PI / 20 + Math.PI * 4) % (Math.PI * 2)) / (Math.PI / 10));
      const row = Math.floor(Math.acos(THREE.MathUtils.clamp(c.y / 0.128, -1, 1)) / ((Math.PI * 0.56) / 9));
      if (row >= 8) return R.Frame;
      if (col === 4 || col === 14) return R.HelmetStripe;
      if (row >= 2 && row <= 5 && col % 2 === 1 && col !== 9 && col !== 19) return R.Vent;
      return R.Helmet;
    },
    mat(hc.x, hc.y, hc.z, -0.22, 0, 0, 0.98, 0.86, 1.2)
  );
  // Tail fin at the back of the helmet.
  b.add(new THREE.ConeGeometry(0.05, 0.07, 6), BONE.head, R.Helmet, mat(0, hc.y - 0.005, hc.z - 0.15, -Math.PI / 2 - 0.4, 0, 0, 1, 1, 0.55));

  // Wraparound sunglasses: an open band hugging the face at eye level.
  const band = new THREE.CylinderGeometry(0.119, 0.112, 0.046, 12, 3, true, -1.45, 2.9);
  b.add(
    band,
    BONE.head,
    (c) => {
      if (Math.abs(Math.atan2(c.x, c.z)) > 1.05) return R.Frame;
      if (c.y > 0.008) return R.Frame;
      return c.y > -0.008 ? R.LensTop : R.LensBottom;
    },
    mat(C.x, C.y + 0.012, C.z + 0.004, -0.06)
  );

  // Hair: fringe tufts under the helmet front, plus a back shell.
  const tufts = style === "spiky" ? 5 : 3;
  for (let i = 0; i < tufts; i += 1) {
    const u = i / (tufts - 1) - 0.5;
    const x = u * (style === "spiky" ? 0.13 : 0.09);
    b.add(
      new THREE.ConeGeometry(0.03, style === "spiky" ? 0.075 : 0.06, 4),
      BONE.head,
      R.Hair,
      mat(C.x + x, C.y + 0.06, C.z + 0.088, Math.PI - 0.5, 0, -u * 0.9, 1, 1, 0.55)
    );
  }
  b.add(new THREE.SphereGeometry(0.117, 10, 4, Math.PI * 0.62, Math.PI * 1.76, Math.PI * 0.32, Math.PI * 0.36), BONE.head, R.Hair, mat(C.x, C.y + 0.005, C.z - 0.006, 0, 0, 0, 1, 1, 1.03));
  if (style === "bun") {
    b.add(new THREE.SphereGeometry(0.048, 8, 6), BONE.head, R.Hair, mat(C.x, C.y - 0.02, C.z - 0.13));
  } else if (style === "spiky") {
    for (const [x, y, rz, ry] of [
      [-0.1, -0.02, 2.2, 0.5],
      [0.1, -0.02, -2.2, -0.5],
      [-0.05, -0.05, 2.6, 0.9],
      [0.05, -0.05, -2.6, -0.9],
    ]) {
      b.add(new THREE.ConeGeometry(0.03, 0.08, 4), BONE.head, R.Hair, mat(C.x + x, C.y + y, C.z - 0.08, -0.6, ry, rz, 1, 1, 0.6));
    }
  } else if (style === "ponytail") {
    // Hangs along the pony bone's -Y; the bone is animated with a spring.
    const tail = loft(
      [
        { y: 0.01, rx: 0.026, zf: 0.026 },
        { y: -0.04, rx: 0.038, zf: 0.034 },
        { y: -0.12, rx: 0.04, zf: 0.035 },
        { y: -0.2, rx: 0.026, zf: 0.024 },
        { y: -0.25, rx: 0.008, zf: 0.008 },
      ].reverse(),
      7
    );
    b.add(tail, BONE.pony, R.Hair);
    b.add(new THREE.TorusGeometry(0.026, 0.008, 4, 8), BONE.pony, R.HelmetStripe, mat(0, -0.005, 0, Math.PI / 2));
  }
}

function arm(b: Builder, side: number) {
  const upper = side < 0 ? BONE.upperL : BONE.upperR;
  const fore = side < 0 ? BONE.foreL : BONE.foreR;
  const hand = side < 0 ? BONE.handL : BONE.handR;
  // Deltoid cap + short sleeve, then a skin upper arm.
  b.add(new THREE.SphereGeometry(0.066, 8, 5), upper, R.Sleeve, mat(0, 0.015, 0, 0, 0, 0, 1, 1.12, 1));
  b.add(
    loft(
      [
        { y: 0.0, rx: 0.062, zf: 0.062 },
        { y: 0.09, rx: 0.058, zf: 0.06 },
        { y: 0.155, rx: 0.054, zf: 0.055 },
        { y: 0.158, rx: 0.044, zf: 0.046 },
        { y: 0.22, rx: 0.044, zf: 0.047 },
        { y: 0.29, rx: 0.036, zf: 0.036 },
      ],
      9,
      [false, true]
    ),
    upper,
    (c) => (c.y < 0.156 ? R.Sleeve : R.Skin)
  );
  b.add(new THREE.SphereGeometry(0.038, 6, 4), fore, R.Skin);
  b.add(
    loft(
      [
        { y: 0.0, rx: 0.036, zf: 0.036 },
        { y: 0.07, rx: 0.04, zf: 0.042 },
        { y: 0.17, rx: 0.032, zf: 0.033 },
        { y: 0.215, rx: 0.028, zf: 0.028 },
        { y: 0.218, rx: 0.033, zf: 0.033 },
        { y: 0.265, rx: 0.031, zf: 0.031 },
      ],
      8,
      [false, true]
    ),
    fore,
    (c) => (c.y > 0.216 ? R.Glove : R.Skin)
  );
  // Gloved fist: palm block, curled fingers (fingerless), thumb.
  b.add(new THREE.SphereGeometry(0.04, 7, 5), hand, R.Glove, mat(0, 0.035, 0.003, 0, 0, 0, 1.05, 1.15, 0.72));
  b.add(new THREE.CapsuleGeometry(0.019, 0.05, 2, 6), hand, R.Skin, mat(0, 0.072, -0.012, 0, 0, Math.PI / 2));
  b.add(new THREE.CapsuleGeometry(0.013, 0.03, 2, 5), hand, R.Skin, mat(side * 0.036, 0.045, -0.018, 0.5, 0, -side * 0.5));
}

function leg(b: Builder, side: number) {
  const thigh = side < 0 ? BONE.thighL : BONE.thighR;
  const shin = side < 0 ? BONE.shinL : BONE.shinR;
  const foot = side < 0 ? BONE.footL : BONE.footR;
  b.add(
    loft(
      [
        { y: -0.04, rx: 0.07, zf: 0.07 },
        { y: 0.03, rx: 0.088, zf: 0.09, zb: 0.085 },
        { y: 0.16, rx: 0.083, zf: 0.088, zb: 0.078 },
        { y: 0.27, rx: 0.07, zf: 0.072, zb: 0.066 },
        { y: 0.325, rx: 0.064, zf: 0.064 },
        { y: 0.35, rx: 0.062, zf: 0.062 },
        { y: 0.352, rx: 0.054, zf: 0.054 },
        { y: 0.43, rx: 0.048, zf: 0.05 },
      ],
      9,
      [true, true]
    ),
    thigh,
    (c) => (c.y < 0.325 ? R.Shorts : c.y < 0.351 ? R.JerseySolid : R.Skin)
  );
  // Knee + kneecap.
  b.add(new THREE.SphereGeometry(0.05, 7, 5), shin, R.Skin);
  b.add(
    loft(
      [
        { y: 0.0, rx: 0.048, zf: 0.047 },
        { y: 0.07, rx: 0.048, zf: 0.042, zb: 0.062 },
        { y: 0.14, rx: 0.046, zf: 0.038, zb: 0.068 },
        { y: 0.23, rx: 0.038, zf: 0.033, zb: 0.045 },
        { y: 0.3, rx: 0.031, zf: 0.03, zb: 0.032 },
        { y: 0.302, rx: 0.036, zf: 0.035, zb: 0.037 },
        { y: 0.39, rx: 0.035, zf: 0.034, zb: 0.036 },
      ],
      9,
      [false, false]
    ),
    shin,
    (c) => (c.y > 0.301 ? R.Sock : R.Skin)
  );
  // Shoe: lofted heel → toe along +Z (loft built along +Y, then rotated; loft
  // "front" (+Z) becomes -Y, i.e. the sole side).
  const shoe = loft(
    [
      { y: -0.085, rx: 0.028, zf: 0.035, cz: 0.045 },
      { y: -0.06, rx: 0.042, zf: 0.05, zb: 0.058, cz: 0.04 },
      { y: 0.0, rx: 0.046, zf: 0.045, zb: 0.05, cz: 0.045 },
      { y: 0.07, rx: 0.049, zf: 0.035, zb: 0.035, cz: 0.06 },
      { y: 0.14, rx: 0.045, zf: 0.028, zb: 0.027, cz: 0.068 },
      { y: 0.195, rx: 0.033, zf: 0.022, zb: 0.02, cz: 0.073 },
    ],
    10
  );
  b.add(
    shoe,
    foot,
    (c, n) => {
      // pre-rotation space: loft +Z = sole side, +Y = toe direction
      if (n.z > 0.55 || c.z > 0.085) return R.Sole;
      if (c.z < 0.02 && c.y > -0.02 && c.y < 0.07 && n.z < -0.3) return R.ShoeAccent;
      return R.Shoe;
    },
    mat(0, 0, 0, Math.PI / 2)
  );
  b.add(new THREE.BoxGeometry(0.045, 0.014, 0.055), foot, R.Cleat, mat(0, DIM.ball.y + 0.008, DIM.ball.z));
  // BOA dial
  b.add(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 6), foot, R.Cleat, mat(side * 0.03, -0.015, 0.035, 0, 0, side * 1.1));
}

function bottle(b: Builder) {
  b.add(
    loft(
      [
        { y: -0.1, rx: 0.033, zf: 0.033 },
        { y: 0.04, rx: 0.034, zf: 0.034 },
        { y: 0.07, rx: 0.026, zf: 0.026 },
        { y: 0.09, rx: 0.016, zf: 0.016 },
        { y: 0.115, rx: 0.008, zf: 0.008 },
      ],
      8
    ),
    BONE.bottle,
    (c) => (c.y > 0.075 ? R.BottleCap : c.y > -0.02 && c.y < 0.02 ? R.BottleCap : R.Bottle)
  );
}

// --- Templates & painting -----------------------------------------------------

type Template = {
  position: THREE.BufferAttribute;
  normal: THREE.BufferAttribute;
  region: Uint8Array;
  skinIndex: THREE.BufferAttribute;
  skinWeight: THREE.BufferAttribute;
  count: number;
  /** Shared index: [identity (the body is authored unindexed) | far LOD]; see `lowRange`. */
  index: THREE.BufferAttribute;
  lowCount: number;
};

/** Grid cell (m) for the body's far LOD (vertex clustering per bone × colour region). */
const BODY_LOW_CELL = 0.04;
const templates = new Map<HairStyle, Template>();

function template(style: HairStyle): Template {
  let t = templates.get(style);
  if (t) return t;
  const b = new Builder();
  torso(b);
  head(b, style);
  for (const s of [-1, 1]) {
    arm(b, s);
    leg(b, s);
  }
  bottle(b);
  const count = b.pos.length / 3;
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    skinIndex[i * 4] = b.bone[i];
    skinWeight[i * 4] = 1;
  }
  const position = new THREE.Float32BufferAttribute(b.pos, 3);
  const region = Uint8Array.from(b.region);
  const groups = new Int32Array(count);
  for (let i = 0; i < count; i += 1) groups[i] = b.bone[i] * 64 + region[i];
  const low = clusterIndex(position, groups, BODY_LOW_CELL);
  t = {
    position,
    normal: new THREE.Float32BufferAttribute(b.nrm, 3),
    region,
    skinIndex: new THREE.Uint16BufferAttribute(skinIndex, 4),
    skinWeight: new THREE.Float32BufferAttribute(skinWeight, 4),
    count,
    index: indexAttribute(Array.from({ length: count }, (_, i) => i).concat(low), count),
    lowCount: low.length,
  };
  templates.set(style, t);
  return t;
}

const tmpColor = new THREE.Color();
const shade = (hex: string, k: number) => tmpColor.set(hex).multiplyScalar(k).getHexString();

/** Per-rider geometry: shares position/normal/skin buffers with the template, owns colours. */
export function riderGeometry(look: RiderLook): THREE.BufferGeometry {
  const t = template(look.hairStyle);
  const darkShoe = new THREE.Color(look.shoes).getHSL({ h: 0, s: 0, l: 0 }).l < 0.3;
  const palette: string[] = [];
  palette[R.Skin] = look.skin;
  palette[R.SkinShade] = `#${shade(look.skin, 0.86)}`;
  palette[R.Blush] = `#${new THREE.Color(look.skin).lerp(new THREE.Color("#ff7a8a"), 0.28).getHexString()}`;
  palette[R.Jersey] = look.jersey;
  palette[R.Sleeve] = look.jersey;
  palette[R.JerseySolid] = look.jersey;
  palette[R.Shorts] = look.shorts;
  palette[R.Sock] = look.socks;
  palette[R.Shoe] = look.shoes;
  palette[R.ShoeAccent] = look.accent.toLowerCase() === look.shoes.toLowerCase() ? look.jersey : look.accent;
  palette[R.Sole] = darkShoe ? "#e5e7eb" : "#1f2430";
  palette[R.Cleat] = "#262a33";
  palette[R.Helmet] = look.helmet;
  palette[R.HelmetStripe] = look.helmetStripe;
  palette[R.Vent] = new THREE.Color(look.helmet).getHSL({ h: 0, s: 0, l: 0 }).l < 0.25 ? "#4b5263" : "#20232c";
  palette[R.LensTop] = "#2f5fd0";
  palette[R.LensBottom] = "#7fd8ff";
  palette[R.Frame] = "#1c1e26";
  palette[R.Hair] = look.hair;
  palette[R.Glove] = look.gloves;
  palette[R.Mouth] = "#7a2e38";
  palette[R.Bottle] = "#f1f5f9";
  palette[R.BottleCap] = look.jersey;
  const rgb = palette.map((h) => new THREE.Color(h));
  const alt = new THREE.Color(look.accent);
  const patternIndex = KIT_PATTERNS.indexOf(look.pattern);
  const colors = new Float32Array(t.count * 3);
  const kit = new Float32Array(t.count * 4);
  for (let i = 0; i < t.count; i += 1) {
    const r = t.region[i];
    const c = rgb[r];
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    if (r === R.Jersey || r === R.Sleeve) {
      kit[i * 4] = alt.r;
      kit[i * 4 + 1] = alt.g;
      kit[i * 4 + 2] = alt.b;
      // code = pattern + 1 | part << 3 | number << 4
      kit[i * 4 + 3] = patternIndex + 1 + (r === R.Sleeve ? 8 : 0) + look.number * 16;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", t.position);
  g.setAttribute("normal", t.normal);
  g.setAttribute("skinIndex", t.skinIndex);
  g.setAttribute("skinWeight", t.skinWeight);
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute("kit", new THREE.Float32BufferAttribute(kit, 4));
  g.setIndex(t.index);
  // Index ranges for distance LOD (see RiderView): full detail / far.
  g.userData.lod = { full: { start: 0, count: t.count }, low: { start: t.count, count: t.lowCount } };
  g.setDrawRange(0, t.count);
  return g;
}

// --- Material -----------------------------------------------------------------

const KIT_FRAGMENT = /* glsl */ `
varying vec3 vKitPos;
varying vec3 vKitNrm;
varying vec4 vKit;
float kitSeg(vec2 q, int mask) {
  // 7-segment digit in a unit cell (q.x right, q.y up)
  float t = 0.2;
  float on = 0.0;
  if ((mask & 1) != 0 && q.y > 1.0 - t) on = 1.0;
  if ((mask & 2) != 0 && q.x > 1.0 - t && q.y > 0.5) on = 1.0;
  if ((mask & 4) != 0 && q.x > 1.0 - t && q.y < 0.5) on = 1.0;
  if ((mask & 8) != 0 && q.y < t) on = 1.0;
  if ((mask & 16) != 0 && q.x < t && q.y < 0.5) on = 1.0;
  if ((mask & 32) != 0 && q.x < t && q.y > 0.5) on = 1.0;
  if ((mask & 64) != 0 && abs(q.y - 0.5) < t * 0.5) on = 1.0;
  return on;
}
int kitDigitMask(int d) {
  int m[10] = int[10](63, 6, 91, 79, 102, 109, 125, 7, 127, 111);
  return m[clamp(d, 0, 9)];
}
vec3 kitColor(vec3 base, vec3 alt, float code, vec3 p, vec3 n) {
  float c = floor(code + 0.5);
  float pattern = mod(c, 8.0) - 1.0;
  float part = mod(floor(c / 8.0), 2.0);
  float num = floor(c / 16.0);
  float m = 0.0;
  if (pattern > 0.5 && pattern < 1.5) m = step(0.5, fract(p.x / 0.08 + 0.25));
  else if (pattern < 2.5 && pattern > 1.5) m = step(0.55, fract(p.y / 0.11 + 0.3));
  else if (pattern < 3.5 && pattern > 2.5) m = step(abs(p.y - 0.29 - p.x * 1.35), 0.055);
  else if (pattern < 4.5 && pattern > 3.5) {
    vec2 q = vec2(p.x + p.z * 0.6, p.y) / 0.07;
    q.x += 0.5 * mod(floor(q.y), 2.0);
    m = step(length(fract(q) - 0.5), 0.24);
  } else if (pattern > 4.5) m = smoothstep(0.12, 0.46, p.y);
  if (part > 0.5) {
    // sleeve: only horizontal patterns carry over, plus a contrasting cuff
    if (pattern < 0.5 || pattern > 2.5 || pattern < 1.5) m = 0.0;
    if (pattern > 4.5) m = 1.0;
    if (p.y > 0.12) m = 1.0;
    return mix(base, alt, m);
  }
  vec3 col = mix(base, alt, m);
  // dark side panels
  if (abs(n.x) > 0.8 && p.y > 0.1 && p.y < 0.44) col = mix(base, vec3(0.03, 0.035, 0.05), 0.72);
  // collar
  if (p.y > 0.545) col = alt;
  // race number on the back
  if (n.z < -0.25 && abs(p.x) < 0.085 && p.y > 0.2 && p.y < 0.34) {
    col = vec3(0.96);
    int digits = num >= 100.0 ? 3 : (num >= 10.0 ? 2 : 1);
    float w = 0.036;
    float gap = 0.012;
    float total = float(digits) * w + float(digits - 1) * gap;
    // seen from behind, the rider's -X is the viewer's right
    float u = (-p.x + total * 0.5);
    float v = (p.y - 0.225) / 0.09;
    int idx = int(floor(u / (w + gap)));
    float lu = (u - float(idx) * (w + gap)) / w;
    if (u >= 0.0 && idx < digits && lu <= 1.0 && v > 0.0 && v < 1.0) {
      int place = digits - 1 - idx;
      int d = int(mod(floor(num / pow(10.0, float(place))), 10.0));
      if (kitSeg(vec2(lu, v), kitDigitMask(d)) > 0.5) col = vec3(0.06, 0.07, 0.1);
    }
  }
  return col;
}
`;

/**
 * Crowd proxies (`render/crowd.ts`) recolour a rider per instance. Per body
 * vertex: [slot, shade] — slot 1 skin, 2 jersey, 3 shorts, 4 helmet, 5 hair;
 * 0 keeps the baked colour.
 */
export function crowdSlots(style: HairStyle): Float32Array {
  const t = template(style);
  const out = new Float32Array(t.count * 2);
  for (let i = 0; i < t.count; i += 1) {
    const r = t.region[i];
    let slot = 0;
    let k = 1;
    if (r === R.Skin || r === R.Blush) slot = 1;
    else if (r === R.SkinShade) (slot = 1), (k = 0.86);
    else if (r === R.Jersey || r === R.Sleeve || r === R.JerseySolid || r === R.BottleCap) slot = 2;
    else if (r === R.Shorts) slot = 3;
    else if (r === R.Helmet) slot = 4;
    else if (r === R.Hair) slot = 5;
    out[i * 2] = slot;
    out[i * 2 + 1] = k;
  }
  return out;
}

let material: THREE.MeshToonMaterial | null = null;

/** Shared rider material: vertex colours + procedural kit patterns. */
export function riderMaterial(): THREE.MeshToonMaterial {
  if (material) return material;
  const m = toonVertexColors({ thickness: 0.0032 });
  addShaderPatch(m, {
    key: "rider-kit",
    apply(shader) {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nattribute vec4 kit;\nvarying vec3 vKitPos;\nvarying vec3 vKitNrm;\nvarying vec4 vKit;"
        )
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvKitPos = position;\nvKitNrm = normal;\nvKit = kit;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${KIT_FRAGMENT}`)
        .replace(
          "#include <color_fragment>",
          "#include <color_fragment>\nif (vKit.w > 0.5) diffuseColor.rgb = kitColor(diffuseColor.rgb, vKit.rgb, vKit.w, vKitPos, normalize(vKitNrm));"
        )
        // Compacted bike parts (kit.w ≈ 0.25) carry their material's emissive in kit.rgb.
        .replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\nif (vKit.w > 0.1 && vKit.w < 0.5) totalEmissiveRadiance += vKit.rgb;"
        );
    },
  });
  material = m;
  return m;
}

/**
 * Build a rider's skinned body mesh with its 16 bones (added as children of
 * `parent`). With `bike` (a compacted bike, see `bikes/compact.ts`) the
 * skeleton gets one extra bone per bike part — parented to that part's root so
 * the wheels / cranks / rig transforms drive it — and a second SkinnedMesh
 * sharing the skeleton and material draws the whole lit bike in one call.
 */
export function createBody(look: RiderLook, parent: THREE.Object3D, bike?: { hosts: THREE.Object3D[]; geometry: THREE.BufferGeometry }) {
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < BONE_COUNT; i += 1) {
    const bone = new THREE.Bone();
    bone.matrixAutoUpdate = true;
    bones.push(bone);
    parent.add(bone);
  }
  const all = [...bones];
  if (bike) {
    for (const host of bike.hosts) {
      const bone = new THREE.Bone();
      host.add(bone);
      all.push(bone);
    }
  }
  const skeleton = new THREE.Skeleton(
    all,
    all.map(() => new THREE.Matrix4())
  );
  const mesh = new THREE.SkinnedMesh(riderGeometry(look), riderMaterial());
  mesh.castShadow = true;
  mesh.bind(skeleton, new THREE.Matrix4());
  // Skinned bounds can't be derived from the bind pose (all bones at origin).
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0.1), 1.3);
  parent.add(mesh);
  let bikeMesh: THREE.SkinnedMesh | null = null;
  if (bike) {
    // Bike skin indices are 0..4 (part order); shift them past the body bones.
    const si = bike.geometry.getAttribute("skinIndex") as THREE.BufferAttribute;
    const arr = si.array as Uint8Array;
    for (let i = 0; i < arr.length; i += 4) arr[i] += BONE_COUNT;
    si.needsUpdate = true;
    bikeMesh = new THREE.SkinnedMesh(bike.geometry, riderMaterial());
    bikeMesh.name = "rider-bike";
    bikeMesh.castShadow = true;
    bikeMesh.bind(skeleton, new THREE.Matrix4());
    bikeMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 1.3);
    parent.add(bikeMesh);
  }
  return { mesh, bones, bikeMesh };
}
