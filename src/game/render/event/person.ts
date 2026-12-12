import * as THREE from "three";
import { animeSkullGeometry, loft, mat, type Ring } from "../rider/body";

/**
 * Spectator body, modelled in the rider's language (lofted torso with chest,
 * shoulders and neck, deltoids, elbows, hands, knees, sneakers, the anime
 * skull) but standing in casual clothes. Built in model space in a rest pose:
 * facing +Z, feet at y = 0, arms hanging; the person's left is +X.
 *
 * Every vertex carries `aRig` = (slot, part, feature, aux):
 *  - slot     colour role (see `SLOT`), resolved per instance in the shader;
 *  - part     rigid rig part (see `PART`) it follows;
 *  - feature  0 = always, else `category * 256 + bitmask` of the style values
 *             that show it (hair style, hat, held item, top, bottom);
 *  - aux      flag cloth weight (0 at the stick, 1 at the free edge); head:
 *             1 mouth, 2 fringe (hidden under hats); sign: 1 textured face.
 *
 * Three LODs share the layout: `0` detailed, `1` mid, `2` far (see `QUALITY`).
 */

export const BODY = {
  ankleY: 0.095,
  hipY: 0.945,
  hipX: 0.09,
  thigh: 0.43,
  shin: 0.42,
  shoulder: new THREE.Vector3(0.165, 1.415, -0.015),
  upper: 0.28,
  fore: 0.26,
  neck: new THREE.Vector3(0, 1.605, 0.01),
  skull: new THREE.Vector3(0, 1.68, 0.03),
  mouthY: 1.68 - 0.058,
  /** Right-hand grip (rest pose). */
  grip: new THREE.Vector3(-0.165, 1.415 - 0.28 - 0.26 - 0.06, 0.0),
  /** Sign board centre (held overhead). */
  sign: new THREE.Vector3(0, 2.1, 0.13),
};

export const PART = {
  torso: 0,
  head: 1,
  upperL: 2,
  foreL: 3,
  upperR: 4,
  foreR: 5,
  thighL: 6,
  shinL: 7,
  footL: 8,
  thighR: 9,
  shinR: 10,
  footR: 11,
  sign: 12,
  cloth: 13,
  /** Superfan extras (cape). */
  cape: 14,
  /** Crowd only: phone held up in the left hand (follows the left forearm, shown at night). */
  phone: 15,
} as const;
/** Parts posed by `posePerson` (superfans never hold phones). */
export const PART_COUNT = 15;

export const SLOT = {
  Skin: 0,
  Shirt: 1,
  /** T-shirt sleeve: skin on a tank top. */
  SleeveTop: 2,
  /** Lower arm: shirt on long sleeves. */
  SleeveLong: 3,
  /** Shirt front: inner layer (accent) on an open jacket. */
  Front: 4,
  Pants: 5,
  /** Lower thigh + knee: pants on trousers / long shorts. */
  ThighLow: 6,
  /** Shin: pants on trousers. */
  Shin: 7,
  Hair: 8,
  Accent: 9,
  Shoe: 10,
  Sole: 11,
  Baked: 12,
  Blush: 13,
  SkinShade: 14,
} as const;

export enum Hair {
  Short = 0,
  Long = 1,
  Bun = 2,
  Ponytail = 3,
  Spiky = 4,
  Bob = 5,
}
export enum Hat {
  None = 0,
  Cap = 1,
  SunHat = 2,
  /** Winter: knitted beanie with a pompom (+ a scarf round the neck). */
  Beanie = 3,
}
export enum Item {
  None = 0,
  Cowbell = 1,
  Flag = 2,
  Sign = 3,
}
export enum Top {
  Tee = 0,
  Tank = 1,
  Jacket = 2,
  Hoodie = 3,
}
export enum Bottom {
  Shorts = 0,
  Trousers = 1,
  Skirt = 2,
  LongShorts = 3,
}

export const CAT = { hair: 1, hat: 2, item: 3, top: 4, bottom: 5 } as const;
export type Category = keyof typeof CAT;
export const feature = (cat: Category, ...values: number[]) => CAT[cat] * 256 + values.reduce((m, v) => m | (1 << v), 0);

/** Selected style per category, as packed into the instance `aLook`. */
export type Style = { hair: Hair; hat: Hat; item: Item; top: Top; bottom: Bottom };

export function styleHas(style: Style, f: number) {
  if (!f) return true;
  const cat = Math.floor(f / 256);
  const mask = f - cat * 256;
  const key = (Object.keys(CAT) as Category[]).find((k) => CAT[k] === cat)!;
  return ((mask >> style[key]) & 1) === 1;
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

type SlotFn = number | ((c: THREE.Vector3, n: THREE.Vector3) => number);
type AddOpts = { feature?: number; aux?: (p: THREE.Vector3) => number; color?: string; uv?: boolean };

const va = new THREE.Vector3();
const vb = new THREE.Vector3();
const vc = new THREE.Vector3();
const cen = new THREE.Vector3();
const fn = new THREE.Vector3();
const tmp = new THREE.Vector3();
const nm = new THREE.Matrix3();
const IDENT = new THREE.Matrix4();

export class PersonBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  rig: number[] = [];
  col: number[] = [];
  /** Only keep pieces whose feature passes (superfans bake a single style). */
  constructor(private filter?: (feature: number) => boolean) {}

  add(geo: THREE.BufferGeometry, part: number, slot: SlotFn, m: THREE.Matrix4 = IDENT, o: AddOpts = {}) {
    const f = o.feature ?? 0;
    if (this.filter && !this.filter(f)) {
      geo.dispose();
      return;
    }
    const p = geo.getAttribute("position");
    const n = geo.getAttribute("normal");
    const uv = geo.getAttribute("uv");
    const index = geo.getIndex();
    const count = index ? index.count : p.count;
    nm.getNormalMatrix(m);
    const color = new THREE.Color(o.color ?? "#ffffff");
    const vi = [0, 0, 0];
    const ps = [va, vb, vc];
    for (let t = 0; t < count; t += 3) {
      for (let k = 0; k < 3; k += 1) {
        vi[k] = index ? index.getX(t + k) : t + k;
        ps[k].fromBufferAttribute(p, vi[k]).applyMatrix4(m);
      }
      cen.copy(va).add(vb).add(vc).divideScalar(3);
      fn.subVectors(vc, vb).cross(tmp.subVectors(va, vb)).normalize();
      if (!Number.isFinite(fn.x)) continue;
      const s = typeof slot === "number" ? slot : slot(cen, fn);
      for (let k = 0; k < 3; k += 1) {
        const v = ps[k];
        this.pos.push(v.x, v.y, v.z);
        tmp.fromBufferAttribute(n, vi[k]).applyMatrix3(nm).normalize();
        this.nrm.push(tmp.x, tmp.y, tmp.z);
        if (o.uv && uv) this.uv.push(uv.getX(vi[k]), uv.getY(vi[k]));
        else this.uv.push(0, 0);
        this.rig.push(s, part, f, o.aux ? o.aux(v) : 0);
        this.col.push(color.r, color.g, color.b);
      }
    }
    geo.dispose();
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("aRig", new THREE.Float32BufferAttribute(this.rig, 4));
    g.computeBoundingSphere();
    return g;
  }
}

/** Matrix product helper: a · b (b applied first). */
const mul = (a: THREE.Matrix4, b: THREE.Matrix4) => a.clone().multiply(b);

// ---------------------------------------------------------------------------
// Body parts
// ---------------------------------------------------------------------------

/** 0 = detailed (near camera), 1 = mid, 2 = far. */
export type Lod = 0 | 1 | 2;

/** Per-LOD tessellation. */
const QUALITY = [
  { torso: 10, limb: 7, skull: [10, 8], shell: [10, 5], round: [6, 4], hat: 9, brim: 12 },
  { torso: 5, limb: 3, skull: [6, 4], shell: [6, 2], round: [4, 2], hat: 5, brim: 6 },
  { torso: 4, limb: 3, skull: [5, 3], shell: [5, 1], round: [3, 1], hat: 4, brim: 4 },
] as const;

/** Keep rings whose index is listed for this LOD (all for the detailed one). */
const pick = <T,>(rings: T[], lod: Lod, keep: number[][]) => (lod === 0 ? rings : keep[lod - 1].map((i) => rings[i]));

function torso(b: PersonBuilder, lod: Lod) {
  const Y = BODY.hipY;
  const q = QUALITY[lod];
  const rings: Ring[] = [
    { y: -0.1, rx: 0.075, zf: 0.05, zb: 0.06, cz: -0.01 },
    { y: -0.06, rx: 0.145, zf: 0.085, zb: 0.105, cz: -0.012 },
    { y: 0.02, rx: 0.157, zf: 0.09, zb: 0.108, cz: -0.01 },
    { y: 0.07, rx: 0.152, zf: 0.089, zb: 0.098, cz: -0.003 },
    { y: 0.18, rx: 0.138, zf: 0.088, zb: 0.082 },
    { y: 0.34, rx: 0.158, zf: 0.107, zb: 0.09 },
    { y: 0.415, rx: 0.172, zf: 0.102, zb: 0.092 },
    { y: 0.465, rx: 0.178, zf: 0.088, zb: 0.088 },
    { y: 0.515, rx: 0.14, zf: 0.072, zb: 0.077 },
    { y: 0.548, rx: 0.088, zf: 0.06, zb: 0.062 },
    { y: 0.575, rx: 0.053, zf: 0.049, zb: 0.049 },
    { y: 0.67, rx: 0.045, zf: 0.044, zb: 0.044 },
  ];
  b.add(
    loft(
      pick(rings, lod, [
        [0, 2, 7, 9, 11],
        [0, 2, 7, 11],
      ]).map((r) => ({ ...r, y: r.y + Y })),
      q.torso,
      [true, false]
    ),
    PART.torso,
    (c, n) => {
      const ly = c.y - Y;
      if (ly > 0.548) return SLOT.Skin;
      if (ly < 0.07) return SLOT.Pants;
      if (!lod && n.z > 0.5 && Math.abs(c.x) < 0.075 && ly > 0.07 && ly < 0.5) return SLOT.Front;
      return SLOT.Shirt;
    }
  );
  // Hood bunched behind the neck (hoodies).
  if (lod < 2) {
    b.add(new THREE.SphereGeometry(0.1, lod ? 4 : 6, lod ? 1 : 3, 0, Math.PI * 2, 0, Math.PI / 2), PART.torso, SLOT.Shirt, mat(0, Y + 0.5, -0.085, -1.25, 0, 0, 1.25, 0.65, 0.9), {
      feature: feature("top", Top.Hoodie),
    });
  }
  // Scarf (winter kit, worn with the beanie): a wrap round the neck and a tail down the chest.
  {
    const scarf = feature("hat", Hat.Beanie);
    const g = new THREE.TorusGeometry(0.072, 0.03, lod ? 3 : 5, lod === 2 ? 6 : 10);
    g.rotateX(Math.PI / 2);
    b.add(g, PART.torso, SLOT.Accent, mat(0, Y + 0.56, 0.0, 0.12, 0, 0, 1.18, 1, 1.05), { feature: scarf });
    if (lod < 2) b.add(new THREE.BoxGeometry(0.07, 0.22, 0.025), PART.torso, SLOT.Accent, mat(0.05, Y + 0.44, 0.098, -0.12, 0, 0.08), { feature: scarf });
  }
  // Skirt.
  b.add(
    loft(
      [
        { y: Y - 0.32, rx: 0.235, zf: 0.19, zb: 0.2, cz: -0.01 },
        { y: Y - 0.12, rx: 0.19, zf: 0.13, zb: 0.145, cz: -0.012 },
        { y: Y + 0.08, rx: 0.158, zf: 0.094, zb: 0.1 },
      ].filter((_, i) => !lod || i !== 1),
      q.torso,
      [false, false]
    ),
    PART.torso,
    SLOT.Pants,
    IDENT,
    { feature: feature("bottom", Bottom.Skirt) }
  );
}

function arm(b: PersonBuilder, side: number, lod: Lod) {
  const S = BODY.shoulder;
  const q = QUALITY[lod];
  const sx = side * S.x;
  const upper = side > 0 ? PART.upperL : PART.upperR;
  const fore = side > 0 ? PART.foreL : PART.foreR;
  const down = (y: number) => mat(sx, y, S.z, 0, 0, Math.PI);
  const E = S.y - BODY.upper;
  const W = E - BODY.fore;
  if (!lod) b.add(new THREE.SphereGeometry(0.066, 6, 4), upper, SLOT.SleeveTop, mat(sx + side * 0.004, S.y - 0.012, S.z, 0, 0, 0, 1, 1.1, 1));
  b.add(
    loft(
      pick(
        [
          { y: lod ? -0.03 : 0.0, rx: 0.062, zf: 0.062 },
          { y: 0.15, rx: 0.056, zf: 0.057 },
          { y: 0.152, rx: 0.046, zf: 0.048 },
          { y: 0.29, rx: 0.037, zf: 0.037 },
        ],
        lod,
        [
          [0, 3],
          [0, 3],
        ]
      ),
      q.limb,
      lod ? [true, true] : [false, true]
    ),
    upper,
    (c) => (S.y - c.y < 0.151 ? SLOT.SleeveTop : SLOT.SleeveLong),
    down(S.y)
  );
  b.add(
    loft(
      pick(
        [
          { y: -0.01, rx: 0.038, zf: 0.038 },
          { y: 0.07, rx: 0.041, zf: 0.043 },
          { y: 0.211, rx: 0.029, zf: 0.03 },
          { y: 0.25, rx: 0.026, zf: 0.028 },
          { y: 0.33, rx: 0.028, zf: 0.034 },
        ],
        lod,
        [
          [0, 2, 4],
          [0, 4],
        ]
      ).slice(0, lod ? undefined : 4),
      q.limb,
      [false, true]
    ),
    fore,
    (c) => (E - c.y < 0.211 ? SLOT.SleeveLong : SLOT.Skin),
    down(E)
  );
  if (!lod) {
    // Relaxed hand: flat palm facing the thigh, thumb forward.
    b.add(new THREE.SphereGeometry(0.042, 6, 4), fore, SLOT.Skin, mat(sx, W - 0.038, S.z + 0.004, 0, 0, 0, 0.62, 1.15, 1.0));
    b.add(new THREE.CapsuleGeometry(0.012, 0.028, 1, 4), fore, SLOT.Skin, mat(sx - side * 0.006, W - 0.035, S.z + 0.04, 0.45, 0, 0));
  }
}

function leg(b: PersonBuilder, side: number, lod: Lod) {
  const x = side * BODY.hipX;
  const q = QUALITY[lod];
  const thigh = side > 0 ? PART.thighL : PART.thighR;
  const shin = side > 0 ? PART.shinL : PART.shinR;
  const foot = side > 0 ? PART.footL : PART.footR;
  const K = BODY.ankleY + BODY.shin;
  const down = (y: number) => mat(x, y, 0, 0, 0, Math.PI);
  const thighRings: Ring[] = [
    { y: -0.04, rx: 0.074, zf: 0.074 },
    { y: 0.03, rx: 0.088, zf: 0.09, zb: 0.085 },
    { y: 0.21, rx: 0.079, zf: 0.082, zb: 0.074 },
    { y: 0.35, rx: 0.06, zf: 0.06, zb: 0.058 },
    { y: 0.44, rx: 0.05, zf: 0.05 },
  ];
  b.add(
    loft(
      pick(thighRings, lod, [
        [0, 2, 4],
        [0, 4],
      ]),
      q.limb,
      [true, false]
    ),
    thigh,
    (c) => (BODY.hipY - c.y < 0.21 ? SLOT.Pants : SLOT.ThighLow),
    down(BODY.hipY)
  );
  if (!lod) b.add(new THREE.SphereGeometry(0.048, 5, 3), shin, SLOT.ThighLow, mat(x, K + 0.005, 0.012, 0, 0, 0, 1, 1.05, 0.95));
  const shinRings: Ring[] = [
    { y: -0.02, rx: 0.048, zf: 0.047 },
    { y: 0.12, rx: 0.046, zf: 0.039, zb: 0.066 },
    { y: 0.23, rx: 0.038, zf: 0.033, zb: 0.045 },
    { y: 0.41, rx: 0.033, zf: 0.033 },
  ];
  b.add(
    loft(
      pick(shinRings, lod, [
        [0, 3],
        [0, 3],
      ]),
      q.limb,
      [false, false]
    ),
    shin,
    (c) => (K - c.y < 0.12 ? SLOT.ThighLow : SLOT.Shin),
    down(K)
  );
  // Sneaker: rider shoe loft, a little chunkier, toes turned out slightly.
  const shoeRings: Ring[] = [
    { y: -0.09, rx: 0.032, zf: 0.04, cz: 0.047 },
    { y: -0.06, rx: 0.045, zf: 0.052, zb: 0.056, cz: 0.043 },
    { y: 0.08, rx: 0.052, zf: 0.042, zb: 0.035, cz: 0.056 },
    { y: 0.2, rx: 0.036, zf: 0.028, zb: 0.018, cz: 0.07 },
  ];
  b.add(
    loft(
      pick(shoeRings, lod, [
        [0, 3],
        [0, 3],
      ]),
      lod ? 3 : Math.max(4, q.limb - 1)
    ),
    foot,
    (c) => (c.y < 0.022 ? SLOT.Sole : SLOT.Shoe),
    mul(mat(x, BODY.ankleY, -0.015, 0, side * 0.12, 0), mat(0, 0, 0, Math.PI / 2))
  );
}

function head(b: PersonBuilder, lod: Lod) {
  const C = BODY.skull;
  const H = PART.head;
  const q = QUALITY[lod];
  const skull = animeSkullGeometry(0.112, q.skull[0], q.skull[1]);
  b.add(skull, H, (c, n) => (!lod && n.z > 0.55 && c.y - C.y < -0.035 && c.y - C.y > -0.07 && Math.abs(c.x) > 0.035 ? SLOT.Blush : SLOT.Skin), mat(C.x, C.y, C.z));
  // Eyes: big dark ovals with an iris, highlight and lash line; brows.
  for (const s of [-1, 1]) {
    const x0 = s * 0.041;
    const y0 = -0.004;
    const xs = x0 / 0.94;
    const ys = y0 / 1.04;
    const z0 = Math.sqrt(0.112 * 0.112 - xs * xs - ys * ys);
    const yaw = Math.atan2(xs, z0);
    const at = (dx: number, dy: number, out: number, rz = 0, sx = 1, sy = 1) =>
      mul(mat(C.x + x0, C.y + y0, C.z, 0, yaw, 0), mat(dx, dy, z0 + out, 0, 0, rz, sx, sy, 1));
    if (lod) {
      if (lod === 1) b.add(new THREE.PlaneGeometry(0.024, 0.034), H, SLOT.Baked, at(0, 0, 0.003), { color: "#2a1d3a" });
      continue;
    }
    b.add(new THREE.CircleGeometry(0.0125, 7), H, SLOT.Baked, at(0, -0.002, 0.0022, 0, 0.95, 1.4), { color: "#2a1d3a" });
    b.add(new THREE.CircleGeometry(0.0085, 5), H, SLOT.Baked, at(0, -0.008, 0.0028, 0, 0.9, 0.9), { color: "#6a4c93" });
    b.add(new THREE.CircleGeometry(0.0045, 4), H, SLOT.Baked, at(-s * 0.004, 0.006, 0.0034), { color: "#ffffff" });
    b.add(new THREE.PlaneGeometry(0.03, 0.005), H, SLOT.Baked, at(s * 0.002, 0.016, 0.0032, s * -0.18), { color: "#1b1424" });
    b.add(new THREE.PlaneGeometry(0.026, 0.0055), H, SLOT.Hair, at(s * 0.002, 0.032, 0.002, s * 0.12));
  }
  if (!lod) {
    b.add(new THREE.ConeGeometry(0.014, 0.032, 4), H, SLOT.SkinShade, mat(C.x, C.y - 0.022, C.z + 0.11, Math.PI / 2 + 0.35, 0, Math.PI / 4, 1, 1, 0.8));
    b.add(new THREE.CircleGeometry(0.014, 6), H, SLOT.Baked, mat(C.x, BODY.mouthY, C.z + 0.096, -0.35, 0, 0, 1, 0.42, 1), { color: "#7a2e38", aux: () => 1 });
    for (const s of [-1, 1]) b.add(new THREE.SphereGeometry(0.024, 4, 3), H, SLOT.Skin, mat(s * 0.104, C.y - 0.01, C.z - 0.012, 0, 0, 0, 0.5, 1, 0.8));
  }
  // Hair shell: covers the crown and back, hairline above the brows.
  b.add(new THREE.SphereGeometry(0.12, q.shell[0], q.shell[1], 0, Math.PI * 2, 0, Math.PI * 0.58), H, SLOT.Hair, mat(C.x, C.y + 0.006, C.z - 0.006, -0.6, 0, 0, 0.96, 1.02, 1.03));
  if (!lod) {
    for (let i = 0; i < 3; i += 1) {
      const u = i / 2 - 0.5;
      b.add(new THREE.ConeGeometry(0.034, 0.062, 4), H, SLOT.Hair, mat(C.x + u * 0.11, C.y + 0.062, C.z + 0.088, Math.PI - 0.55, 0, -u * 0.9, 1, 1, 0.5), {
        feature: feature("hair", Hair.Short, Hair.Long, Hair.Bun, Hair.Ponytail, Hair.Bob),
        aux: () => 2, // fringe: tucked away under hats (shader)
      });
    }
  }
  // Styles.
  const back = (h: number, top: number, bottom: number, y: number, f: number) =>
    b.add(new THREE.CylinderGeometry(top, bottom, h, q.hat, 1, true, Math.PI / 2 - 0.25, Math.PI + 0.5), H, SLOT.Hair, mat(C.x, C.y + y, C.z - 0.012, 0, 0, 0, 0.97, 1, 1), { feature: f });
  if (lod) back(0.19, 0.118, 0.136, -0.075, feature("hair", Hair.Long, Hair.Bob));
  else {
    back(0.25, 0.118, 0.135, -0.105, feature("hair", Hair.Long));
    back(0.13, 0.119, 0.138, -0.045, feature("hair", Hair.Bob));
  }
  b.add(new THREE.SphereGeometry(0.05, q.round[0], q.round[1]), H, SLOT.Hair, mat(C.x, C.y + 0.07, C.z - 0.095), { feature: feature("hair", Hair.Bun) });
  const tail = feature("hair", Hair.Ponytail);
  if (lod) b.add(new THREE.ConeGeometry(0.035, 0.24, 3, 1, lod === 2), H, SLOT.Hair, mat(C.x, C.y - 0.07, C.z - 0.13, Math.PI + 0.25), { feature: tail });
  else
    b.add(
      loft(
        [
          { y: -0.25, rx: 0.008, zf: 0.008 },
          { y: -0.2, rx: 0.026, zf: 0.024 },
          { y: -0.1, rx: 0.04, zf: 0.035 },
          { y: 0.01, rx: 0.026, zf: 0.026 },
        ].filter((_, i) => !lod || i !== 1),
        lod ? 4 : 5,
        [false, true]
      ),
      H,
      SLOT.Hair,
      mat(C.x, C.y + 0.035, C.z - 0.115, 0.25),
      { feature: tail }
    );
  const spikes = lod
    ? [
        [0, 0.1, -0.02, 0, 0],
        [0, 0.06, -0.09, -0.9, 0],
      ].slice(0, 3 - lod)
    : [
        [0, 0.11, 0.0, 0.15, 0],
        [-0.055, 0.095, -0.04, -0.3, 0.7],
        [0.055, 0.095, -0.04, -0.3, -0.7],
        [0, 0.08, -0.08, -0.9, 0],
      ];
  for (const [x, y, z, rx, rz] of spikes) {
    b.add(new THREE.ConeGeometry(0.045, 0.11, lod ? 3 : 4, 1, true), H, SLOT.Hair, mat(C.x + x, C.y + y, C.z + z, rx, 0, rz), { feature: feature("hair", Hair.Spiky) });
  }
  // Hats.
  const cap = feature("hat", Hat.Cap);
  const sun = feature("hat", Hat.SunHat);
  /** Flat disc, visible from above and below. */
  const disc = (r: number, seg: number, y: number, z: number, part: number, slot: number, o: AddOpts, faces = [-1, 1]) => {
    for (const face of faces) {
      const g = new THREE.CircleGeometry(r, seg);
      g.rotateX((face * -Math.PI) / 2);
      b.add(g, part, slot, mat(C.x, C.y + y + (face < 0 ? -0.006 : 0), C.z + z, -0.12), o);
    }
  };
  b.add(new THREE.SphereGeometry(0.127, q.hat, lod ? 1 : 3, 0, Math.PI * 2, 0, Math.PI / 2), H, SLOT.Accent, mat(C.x, C.y + 0.02, C.z - 0.008, -0.12, 0, 0, 0.97, 0.88, 1.03), { feature: cap });
  // Peak: half disc pointing forward (circle θ is measured from +X, so rotate it to the front).
  for (const face of lod ? [1] : [-1, 1]) {
    // Top face (normal up) needs the -Y half of the circle to end up in front, the bottom face the +Y half.
    const g = new THREE.CircleGeometry(0.1, lod ? 3 : 6, face > 0 ? Math.PI : 0, Math.PI);
    g.rotateX((face * -Math.PI) / 2);
    b.add(g, H, SLOT.Accent, mat(C.x, C.y + 0.035 - (face < 0 ? 0.008 : 0), C.z + 0.085, 0.18, 0, 0, 0.95, 1, 0.85), { feature: cap });
  }
  b.add(new THREE.CylinderGeometry(0.098, 0.124, 0.1, q.hat, 1, true), H, SLOT.Baked, mat(C.x, C.y + 0.085, C.z - 0.01, -0.12), { feature: sun, color: "#ecd9a0" });
  if (!lod) disc(0.098, q.hat, 0.135, -0.004, H, SLOT.Baked, { feature: sun, color: "#ecd9a0" });
  disc(0.25, q.brim, 0.04, -0.005, H, SLOT.Baked, { feature: sun, color: "#e4cf91" }, lod ? [1] : [-1, 1]);
  if (!lod) b.add(new THREE.CylinderGeometry(0.125, 0.123, 0.026, q.hat, 1, true), H, SLOT.Accent, mat(C.x, C.y + 0.055, C.z - 0.008, -0.12, 0, 0, 1.01, 1, 1.01), { feature: sun });
  // Beanie: knitted dome over the hair shell, a turned-up cuff, a pompom.
  const beanie = feature("hat", Hat.Beanie);
  b.add(new THREE.SphereGeometry(0.133, q.hat, lod ? 2 : 4, 0, Math.PI * 2, 0, Math.PI * 0.56), H, SLOT.Accent, mat(C.x, C.y + 0.012, C.z - 0.01, -0.12, 0, 0, 0.98, 1.08, 1.04), { feature: beanie });
  b.add(new THREE.CylinderGeometry(0.137, 0.139, 0.055, q.hat, 1, true), H, SLOT.Accent, mat(C.x, C.y + 0.0, C.z - 0.01, -0.12, 0, 0, 0.99, 1, 1.05), { feature: beanie });
  if (lod < 2) b.add(new THREE.SphereGeometry(0.036, q.round[0], q.round[1]), H, SLOT.Baked, mat(C.x, C.y + 0.155, C.z - 0.03), { feature: beanie, color: "#f4f4f2" });
}

function items(b: PersonBuilder, lod: Lod) {
  const G = BODY.grip;
  const F = PART.foreR;
  const bell = feature("item", Item.Cowbell);
  b.add(new THREE.CylinderGeometry(0.045, 0.082, 0.15, lod === 2 ? 3 : lod ? 4 : 7, 1, !!lod), F, SLOT.Baked, mat(G.x, G.y - 0.13, G.z + 0.01), { feature: bell, color: "#f2b632" });
  if (!lod) b.add(new THREE.BoxGeometry(0.024, 0.08, 0.024), F, SLOT.Baked, mat(G.x, G.y - 0.035, G.z + 0.01), { feature: bell, color: "#6b4a2a" });
  // Flag: the stick continues the arm line (points up once the arm is raised).
  const flag = feature("item", Item.Flag);
  const stick = 1.15;
  b.add(new THREE.CylinderGeometry(0.014, 0.014, stick, lod ? 3 : 4, 1, true), F, SLOT.Baked, mat(G.x, G.y + 0.05 - stick / 2, G.z + 0.01), { feature: flag, color: "#7a5230" });
  const w = 0.72;
  const h = 0.46;
  const top = G.y + 0.05 - stick + 0.03;
  const bands = lod === 2 ? 1 : 3;
  for (let i = 0; i < bands; i += 1) {
    for (const face of [0, 1]) {
      const g = new THREE.PlaneGeometry(w / bands, h, lod ? 1 : 2, 1);
      if (face) g.rotateY(Math.PI);
      b.add(g, PART.cloth, i === 1 ? SLOT.Accent : SLOT.Shirt, mat(G.x - w / (2 * bands) - (i * w) / bands, top + h / 2, G.z + 0.01 + (face ? -0.004 : 0)), {
        feature: flag,
        aux: (p) => Math.min(1, (G.x - p.x) / w),
      });
    }
  }
  // Sign board overhead.
  const sign = feature("item", Item.Sign);
  const S = BODY.sign;
  b.add(new THREE.PlaneGeometry(0.88, 0.44), PART.sign, SLOT.Baked, mat(S.x, S.y, S.z + 0.012), { feature: sign, color: "#ffffff", uv: true, aux: () => 1 });
  if (!lod) b.add(new THREE.BoxGeometry(0.92, 0.48, 0.02), PART.sign, SLOT.Accent, mat(S.x, S.y, S.z), { feature: sign });
  else b.add(new THREE.PlaneGeometry(0.92, 0.48), PART.sign, SLOT.Accent, mat(S.x, S.y, S.z - 0.005, 0, Math.PI, 0), { feature: sign });
}

/**
 * Phone held up to film (crowd at night): slab in the left hand, built in
 * the posed "filming" frame (upright, camera facing +Z) and mapped back to
 * rest space through the left forearm's pose, so the vertex shader's arm
 * rig puts it exactly in the hand.
 */
function phone(b: PersonBuilder, lod: Lod) {
  const r = phoneRig();
  const slab = new THREE.BoxGeometry(0.07, 0.142, 0.011);
  b.add(slab, PART.phone, SLOT.Baked, r.toRest, { color: "#1b1e2b" });
  if (!lod) {
    // Screen glow on the face side + camera bump on the back.
    const screen = new THREE.PlaneGeometry(0.06, 0.124);
    screen.rotateY(Math.PI);
    b.add(screen, PART.phone, SLOT.Baked, r.toRest.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.0062)), { color: "#9fc4ff" });
    b.add(new THREE.BoxGeometry(0.024, 0.03, 0.006), PART.phone, SLOT.Baked, r.toRest.clone().multiply(new THREE.Matrix4().makeTranslation(0.016, 0.05, 0.007)), { color: "#3a3f52" });
  }
}

/** Left arm pose while filming: forward raise, sideways raise, twist, elbow. */
export const PHONE_ARM: ArmPose = [1.42, -0.12, 0.05, 1.12];

type PhoneRig = {
  /** Posed phone frame (centre, upright, +Z = camera side) → rest space. */
  toRest: THREE.Matrix4;
  /** Posed → rest for any point / direction in the filming frame. */
  inverse: THREE.Matrix4;
  /** Flash position in the phone frame. */
  flash: THREE.Vector3;
  /** Phone centre, rest space. */
  restCentre: THREE.Vector3;
};
let phoneCache: PhoneRig | null = null;
export function phoneRig(): PhoneRig {
  if (phoneCache) return phoneCache;
  const pose = restPose();
  pose.armL = PHONE_ARM;
  const mats = Array.from({ length: PART_COUNT }, () => new THREE.Matrix4());
  posePerson(pose, mats);
  const fore = mats[PART.foreL];
  const inverse = fore.clone().invert();
  const S = BODY.shoulder;
  const hand = new THREE.Vector3(S.x, S.y - BODY.upper - BODY.fore - 0.045, S.z).applyMatrix4(fore);
  // Held by its lower half, a little in front of the palm and towards the face.
  const centre = hand.add(new THREE.Vector3(-0.02, 0.05, 0.03));
  const toRest = inverse.clone().multiply(new THREE.Matrix4().makeTranslation(centre.x, centre.y, centre.z));
  phoneCache = { toRest, inverse, flash: new THREE.Vector3(0.016, 0.05, 0.011), restCentre: new THREE.Vector3().applyMatrix4(toRest) };
  return phoneCache;
}

/** All pieces of a person (every style option, gated by `aRig.z`). */
export function buildPerson(b: PersonBuilder, lod: Lod) {
  torso(b, lod);
  head(b, lod);
  for (const s of [-1, 1]) {
    arm(b, s, lod);
    leg(b, s, lod);
  }
  items(b, lod);
}

const cache = new Map<string, THREE.BufferGeometry>();
/**
 * Geometry for a LOD; with `item`, only that held item's pieces are kept (no
 * wasted triangles). Crowd bodies also carry the night-time phone (near / mid
 * LODs; sign holders need both hands).
 */
export function personGeometry(lod: Lod, item?: Item) {
  const key = `${lod}:${item ?? "all"}`;
  let g = cache.get(key);
  if (!g) {
    const b = new PersonBuilder(item === undefined ? undefined : (f) => Math.floor(f / 256) !== CAT.item || ((f >> item) & 1) === 1);
    buildPerson(b, lod);
    if (lod < 2 && item !== Item.Sign) phone(b, lod);
    cache.set(key, (g = b.geometry()));
  }
  return g;
}

// ---------------------------------------------------------------------------
// CPU pose (superfans): rigid parts posed in model space, same joints as the
// crowd shader. Each part's matrix maps rest model space to posed model space.
// ---------------------------------------------------------------------------

/** Arm pose: forward raise, sideways raise, internal twist, elbow bend (radians). */
export type ArmPose = [number, number, number, number];

export type PersonPose = {
  pelvis: THREE.Vector3;
  /** Torso yaw / forward lean / roll. */
  torso: [number, number, number];
  /** Head yaw / pitch (relative to the torso). */
  head: [number, number];
  armL: ArmPose;
  armR: ArmPose;
  /** Leg forward swing / knee bend, per side. */
  legL: [number, number];
  legR: [number, number];
};

export const restPose = (): PersonPose => ({
  pelvis: new THREE.Vector3(),
  torso: [0, 0, 0],
  head: [0, 0],
  armL: [0.05, 0.12, 0.2, 0.2],
  armR: [0.05, 0.12, 0.2, 0.2],
  legL: [0, 0],
  legR: [0, 0],
});

const E = new THREE.Euler();
const R = new THREE.Matrix4();
const R2 = new THREE.Matrix4();
const Rt = new THREE.Matrix4();
const P = new THREE.Vector3();
const P2 = new THREE.Vector3();
const rx = (a: number) => new THREE.Matrix4().makeRotationX(a);
const ry = (a: number) => new THREE.Matrix4().makeRotationY(a);
const rz = (a: number) => new THREE.Matrix4().makeRotationZ(a);

/** out = T(posed) · rot · T(-rest) */
function joint(out: THREE.Matrix4, rot: THREE.Matrix4, rest: THREE.Vector3, posed: THREE.Vector3) {
  out.copy(rot);
  P2.copy(rest).applyMatrix4(rot);
  out.setPosition(posed.x - P2.x, posed.y - P2.y, posed.z - P2.z);
  return out;
}

/** Writes one matrix per `PART` into `out` (length PART_COUNT). */
export function posePerson(pose: PersonPose, out: THREE.Matrix4[]) {
  const hip = P.set(0, BODY.hipY, 0);
  Rt.makeRotationFromEuler(E.set(pose.torso[1], pose.torso[0], pose.torso[2], "YXZ"));
  const pelvis = hip.clone().add(pose.pelvis);
  joint(out[PART.torso], Rt, hip, pelvis);
  const T = out[PART.torso];
  out[PART.sign].copy(T);
  out[PART.cape].copy(T);
  const neck = BODY.neck.clone().applyMatrix4(T);
  joint(out[PART.head], R.copy(Rt).multiply(ry(pose.head[0])).multiply(rx(pose.head[1])), BODY.neck, neck);
  for (const s of [1, -1]) {
    const a = s > 0 ? pose.armL : pose.armR;
    const S = new THREE.Vector3(s * BODY.shoulder.x, BODY.shoulder.y, BODY.shoulder.z);
    const Ru = R.copy(Rt).multiply(rx(-a[0])).multiply(rz(s * a[1])).multiply(ry(-s * a[2]));
    const up = out[s > 0 ? PART.upperL : PART.upperR];
    joint(up, Ru, S, S.clone().applyMatrix4(T));
    const El = new THREE.Vector3(S.x, S.y - BODY.upper, S.z);
    const fore = out[s > 0 ? PART.foreL : PART.foreR];
    joint(fore, R2.copy(Ru).multiply(rx(-a[3])), El, El.clone().applyMatrix4(up));
    if (s < 0) out[PART.cloth].copy(fore);
    const l = s > 0 ? pose.legL : pose.legR;
    const J = new THREE.Vector3(s * BODY.hipX, BODY.hipY, 0);
    const Rth = R.copy(Rt).multiply(rx(-l[0]));
    const th = out[s > 0 ? PART.thighL : PART.thighR];
    joint(th, Rth, J, J.clone().applyMatrix4(T));
    const K = new THREE.Vector3(J.x, BODY.ankleY + BODY.shin, 0);
    const Rsh = R2.copy(Rth).multiply(rx(l[1]));
    const sh = out[s > 0 ? PART.shinL : PART.shinR];
    joint(sh, Rsh, K, K.clone().applyMatrix4(th));
    const A = new THREE.Vector3(J.x, BODY.ankleY, 0);
    joint(out[s > 0 ? PART.footL : PART.footR], Rsh.multiply(rx(-l[1] * 0.4)), A, A.clone().applyMatrix4(sh));
  }
}
