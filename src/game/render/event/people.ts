import * as THREE from "three";
import { SKIN_TONES } from "../rider/look";
import { addShaderPatch, toonMaterial } from "../toon";
import { BODY, PART, PHONE_ARM, personGeometry, phoneRig, SLOT, type Item, type Lod } from "./person";

/**
 * Instanced spectators (body geometry: `person.ts`), posed and coloured in the
 * vertex shader from `CROWD_UNIFORMS` (time, hype, nearby riders), so a
 * thousand fans cost no per-frame JS.
 *
 * Per-instance attributes:
 *  - `aShirt`, `aHair`, `aAccent`  colours;
 *  - `aAnim`  (anim type, phase, base energy, packed skin + 8*pants + 64*sign);
 *  - `aLook`  (hair + 8*hat + 32*item, top + 4*bottom + 16*shoe, girth, head scale);
 *  - `aLod`   1 = drawn by the detailed LOD instead (far mesh hides it, but
 *             keeps casting its shadow).
 *
 * Motion rules: every oscillation runs on a per-person clock at a constant
 * per-person tempo (excitement only changes amplitudes and pose blends, never
 * frequency, so nothing can lurch). Excitement is a pure function of where
 * each rider is along its direction of travel: it ramps up over ~1 s before
 * the rider arrives (with a per-person reaction delay so it ripples) and
 * fades over ~3 s after the rider has passed.
 */

export enum CrowdAnim {
  Idle = 0,
  Clap = 1,
  Wave = 2,
  Jump = 3,
  Flag = 4,
  Sign = 5,
  Cowbell = 6,
  /** Seated on a chair / bench (seat top at ~0.45 m, feet planted in front): claps when riders pass. */
  Sit = 7,
  /** Race marshal: hand on hip, flag held out and swept slowly. */
  Marshal = 8,
}

export const MAX_CROWD_RIDERS = 8;

export const CROWD_UNIFORMS = {
  uCrowdTime: { value: 0 },
  uCrowdHype: { value: 0 },
  /** 0 by day .. 1 at night: share of fans filming with their phone's flash on. */
  uCrowdPhone: { value: 0 },
  /** Main camera position (near-camera / sight-line hide). */
  uCrowdCam: { value: new THREE.Vector3() },
  /** xyz world position, w weight (focus 1.4, others 0.9, unused 0). Index 0 = focus. */
  uCrowdRiders: { value: Array.from({ length: MAX_CROWD_RIDERS }, () => new THREE.Vector4()) },
  /** xz unit direction of travel, w speed (m/s). */
  uCrowdRiderVel: { value: Array.from({ length: MAX_CROWD_RIDERS }, () => new THREE.Vector4(0, 0, 1, 0)) },
  uSkin: { value: SKIN_TONES.map((h) => new THREE.Color(h)) },
  uPants: {
    value: ["#24345e", "#3f6fb0", "#c9b48a", "#1d1f27", "#f2f2ea", "#6b7d3d", "#8a2f3a", "#5b5f6b"].map((h) => new THREE.Color(h)),
  },
  uShoe: { value: ["#f8fafc", "#1f2430", "#ef4444", "#3b82f6", "#9ca3af", "#c08a4e"].map((h) => new THREE.Color(h)) },
};

export const SIGN_TEXTS = ["ALLEZ!", "GO GO GO", "♥ KOM ♥", "VAMOS!", "SUGOI!", "HUP HUP", "FORZA!", "YOU GOT THIS"];

export function crowdGeometry(lod: Lod, item?: Item) {
  return personGeometry(lod, item);
}

// ---------------------------------------------------------------------------
// Shader
// ---------------------------------------------------------------------------

const f = (n: number) => n.toFixed(4);
const S = BODY.shoulder;
const PH = phoneRig().restCentre;

const DECLS = /* glsl */ `
attribute vec4 aRig;
attribute vec3 aShirt;
attribute vec3 aHair;
attribute vec3 aAccent;
attribute vec4 aAnim;
attribute vec4 aLook;
attribute float aLod;
uniform float uCrowdTime;
uniform float uCrowdHype;
uniform float uCrowdPhone;
uniform vec3 uCrowdCam;
uniform vec4 uCrowdRiders[${MAX_CROWD_RIDERS}];
uniform vec4 uCrowdRiderVel[${MAX_CROWD_RIDERS}];
uniform vec3 uSkin[${SKIN_TONES.length}];
uniform vec3 uPants[8];
uniform vec3 uShoe[6];
varying float vCrowdSign;
varying float vCrowdHide;

const float C_HIP_Y = ${f(BODY.hipY)};
const float C_HIP_X = ${f(BODY.hipX)};
const float C_ANKLE_Y = ${f(BODY.ankleY)};
const float C_THIGH = ${f(BODY.thigh)};
const float C_SHIN = ${f(BODY.shin)};
const vec3 C_SHOULDER = vec3(${f(S.x)}, ${f(S.y)}, ${f(S.z)});
const float C_UPPER = ${f(BODY.upper)};
const vec3 C_NECK = vec3(${f(BODY.neck.x)}, ${f(BODY.neck.y)}, ${f(BODY.neck.z)});
const float C_MOUTH_Y = ${f(BODY.mouthY)};
const vec3 C_PHONE = vec3(${f(PH.x)}, ${f(PH.y)}, ${f(PH.z)});
const vec4 C_PHONE_ARM = vec4(${PHONE_ARM.map(f).join(", ")});

/** Filming weight of the last \`crowdDeform\` call (0 = no phone up). */
float crowdPhoneW = 0.;

/**
 * Night: a deterministic share of fans (not sign holders) films with the
 * flash on, and more lift their phones as riders approach.
 */
float crowdPhone(float ph, float type, float e) {
  if (uCrowdPhone <= 0. || (type > 4.5 && type < 5.5) || type > 6.5) return 0.;
  float pick = fract(sin(ph * 12.9898 + aAnim.z * 78.233) * 43758.5453);
  float share = uCrowdPhone * (0.2 + 0.25 * smoothstep(0.25, 0.8, e));
  return clamp((share - pick) * 12., 0., 1.);
}

mat3 cRX(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); }
mat3 cRY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); }
mat3 cRZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }

int crowdSel(int cat) {
  int lx = int(aLook.x + .5);
  int ly = int(aLook.y + .5);
  if (cat == 1) return lx % 8;
  if (cat == 2) return (lx / 8) % 4;
  if (cat == 3) return lx / 32;
  if (cat == 4) return ly % 4;
  return (ly / 4) % 4;
}

bool crowdHas() {
  int fe = int(aRig.z + .5);
  if (fe == 0) return true;
  int cat = fe / 256;
  int mask = fe - cat * 256;
  return ((mask >> crowdSel(cat)) & 1) == 1;
}

/**
 * Excitement from rider proximity along their direction of travel (pure
 * function of positions, so it ramps / fades smoothly as riders move).
 * \`look\` receives the most exciting rider's position.
 */
float crowdExcite(vec3 ip, float delay, out vec3 look, out float lookW) {
  float ex = 0.;
  lookW = 0.;
  look = ip;
  for (int i = 0; i < ${MAX_CROWD_RIDERS}; i++) {
    vec4 r = uCrowdRiders[i];
    if (r.w <= 0.) continue;
    vec4 v = uCrowdRiderVel[i];
    vec2 rel = ip.xz - r.xz;
    float along = dot(rel, v.xz);
    float lat = length(rel - v.xz * along);
    float eta = along / max(v.w, 2.5) - delay;
    float k = eta > 0. ? 1. - smoothstep(0.5, 1.6, eta) : 1. - smoothstep(0.6, 3.8, -eta);
    k *= 1. - smoothstep(7., 15., lat);
    float c = r.w * k;
    ex += c;
    float near = c * (1. - smoothstep(10., 45., length(rel)));
    if (near > lookW) { lookW = near; look = r.xyz; }
  }
  float h = uCrowdHype * (1. - smoothstep(50., 180., distance(ip.xz, uCrowdRiders[0].xz)));
  return clamp(aAnim.z * 0.3 + ex + h, 0., 1.3);
}

/**
 * 0 = visible .. 1 = hidden. Only people who would really spoil the shot
 * go: the camera is (nearly) inside them, or they stand on the sight line
 * between the camera and the focus rider. Everyone else, including fans at
 * the screen edge right beside the lens, stays as is. The colour pass fades
 * them with a screen-space dither (no shrinking); shadows are kept.
 */
float crowdHide(vec3 ip, float sc) {
  vec3 c = uCrowdCam;
  // Distance from the lens to the body's vertical axis (feet .. head).
  float ay = clamp(c.y, ip.y + 0.15 * sc, ip.y + 1.75 * sc);
  float near = 1. - smoothstep(0.7, 1.05, distance(c, vec3(ip.x, ay, ip.z)));
  float sight = 0.;
  vec4 fo = uCrowdRiders[0];
  if (fo.w > 0.) {
    vec3 cf = fo.xyz + vec3(0., 1., 0.) - c;
    float h = clamp(dot(ip.xz - c.xz, cf.xz) / max(dot(cf.xz, cf.xz), 1e-3), 0., 1.);
    float line = distance(ip.xz, c.xz + cf.xz * h);
    // Height of the sight line there: does it pass through the body?
    float ly = c.y + cf.y * h - ip.y;
    float body = smoothstep(-0.3, 0., ly) * (1. - smoothstep(1.9 * sc, 2.3 * sc, ly));
    sight = (1. - smoothstep(0.45, 0.8, line)) * smoothstep(0.02, 0.06, h) * (1. - smoothstep(0.86, 0.94, h)) * body;
  }
  return max(near, sight);
}

/** Hide weight of the last \`crowdDeform\` call (colour pass dither). */
float crowdHideW = 0.;

/** Rotation whose +Y follows \`up\` with +Z as close to \`fwd\` as possible. */
mat3 crowdBasis(vec3 up, vec3 fwd) {
  vec3 z = normalize(fwd - dot(fwd, up) * up);
  return mat3(cross(up, z), up, z);
}

void crowdDeform(inout vec3 p, inout vec3 n) {
  crowdPhoneW = 0.;
  crowdHideW = 0.;
  if (!crowdHas() || (aRig.w > 1.5 && int(aRig.y + .5) == ${PART.head} && crowdSel(2) > 0)) { p = vec3(0.); return; }
#ifndef CROWD_DEPTH
  if (aLod > 0.5) { p = vec3(0.); return; }
#endif
  vec3 ip = (modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz;
#ifndef CROWD_DEPTH
  // Fully hidden: skip the work (shadows are kept, see \`crowdHide\`).
  crowdHideW = crowdHide(ip, length(instanceMatrix[1].xyz));
  if (crowdHideW > 0.995) { p = vec3(0.); return; }
#endif

  int part = int(aRig.y + .5);
  float g = aLook.z;
  float gl = mix(1., g, 0.6);

  // --- per-person clock & excitement ----------------------------------------
  float type = aAnim.x;
  float ph = aAnim.y;
  float tempo = 0.85 + 0.3 * fract(ph * 1.913);
  float tt = uCrowdTime * tempo + ph * 7.;
  vec3 look; float lookW;
  float e = crowdExcite(ip, 0.45 * fract(ph * 2.718), look, lookW);
  float up = smoothstep(0.25, 0.85, e);
  float idleStyle = fract(ph * 5.17);

  // --- pose ---------------------------------------------------------------
  float breathe = sin(tt * 1.3);
  // Weight shift: slow, small, feet stay planted (legs use IK).
  float shift = sin(tt * 0.31 + ph * 3.) * 0.6 + sin(tt * 0.53) * 0.4;
  vec3 dp = vec3(0.022 * shift, 0.004 * breathe, 0.);
  float yaw = 0.07 * sin(tt * 0.23 + ph);
  float lean = 0.;
  float hop = 0.;
  float crouch = 0.;
  float sit = type > 6.5 && type < 7.5 ? 1. : 0.;
  // arm: forward raise, sideways raise, internal twist, elbow
  vec4 L = vec4(0.03 + 0.03 * sin(tt * 0.7), 0.1 + 0.015 * breathe, 0.25, 0.2 + 0.05 * sin(tt * 0.6 + 1.));
  vec4 R = vec4(0.03 + 0.03 * sin(tt * 0.7 + 2.), 0.1 + 0.015 * breathe, 0.25, 0.2 + 0.05 * sin(tt * 0.6 + 2.5));
  if (type < 0.5 && idleStyle < 0.3) {
    // hands on hips
    L = vec4(-0.25, 0.42, 1.25, 1.75);
    R = L;
  } else if (type < 0.5 && idleStyle < 0.5) {
    // arms crossed
    L = vec4(0.35, -0.05, 1.45, 1.95);
    R = vec4(0.4, -0.02, 1.35, 1.95);
  }
  vec4 cheerL = vec4(0.25 + 0.1 * sin(tt * 4.1), 2.55 + 0.12 * sin(tt * 4.1), 0.2, 0.35 + 0.25 * sin(tt * 4.1));
  vec4 cheerR = vec4(0.25 + 0.1 * sin(tt * 4.1 + 1.1), 2.55 + 0.12 * sin(tt * 4.1 + 1.1), 0.2, 0.35 + 0.25 * sin(tt * 4.1 + 1.1));
  float bob = 0.5 + 0.5 * sin(tt * 4.1 * 2.);
  if (type < 0.5) {
    L = mix(L, cheerL, up);
    R = mix(R, cheerR, up);
    crouch = 0.025 * up * bob;
  } else if (type < 1.5) {
    // Clap: forearms meet in front of the chest; faster & higher when excited.
    float cl = sin(tt * 6.);
    vec4 clap = vec4(0.55 + 0.35 * up, 0.12, 1.1 + 0.08 * cl, 1.3 - 0.25 * up - 0.12 * cl);
    float a = smoothstep(0.05, 0.4, e);
    L = mix(L, clap, a);
    R = mix(R, clap, a);
    crouch = 0.015 * a * (0.5 + 0.5 * cl);
  } else if (type < 2.5) {
    // Wave: arm out to the side, forearm swinging in the frontal plane.
    vec4 wave = vec4(0.15, 1.75 + 0.35 * up, -1.5, 0.85 + 0.45 * sin(tt * 3.6));
    R = mix(mix(R, wave, smoothstep(0.05, 0.4, e)), cheerR, smoothstep(0.85, 1.2, e));
    L = mix(L, cheerL, smoothstep(0.6, 1.1, e));
  } else if (type < 3.5) {
    // Jump: knees dip, push off, arms fly up; loops smoothly.
    float a = smoothstep(0.2, 0.8, e);
    float j = sin(tt * 5.5);
    hop = max(0., j) * 0.26 * a;
    crouch = max(0., -j) * 0.09 * a + 0.02 * up;
    float arms = smoothstep(-0.6, 0.6, j) * a;
    L = mix(mix(L, vec4(0.6, 0.35, 0.3, 0.9), a), cheerL, arms);
    R = mix(mix(R, vec4(0.6, 0.35, 0.3, 0.9), a), cheerR, arms);
  } else if (type < 4.5) {
    // Flag: arm up, swinging the flag in wide arcs.
    float sw = sin(tt * 2.2);
    R = vec4(0.15, 2.35 + (0.25 + 0.15 * up) * sw, 0., 0.15);
    L = mix(L, cheerL, smoothstep(0.55, 1.1, e));
  } else if (type < 5.5) {
    // Sign: both hands at the board's lower corners.
    float b = sin(tt * 3.) * (0.3 + 0.7 * up);
    L = vec4(0.3, 2.45 + 0.03 * b, 0.1, 0.35 + 0.05 * b);
    R = L;
    hop = 0.;
    crouch = 0.03 * (0.5 + 0.5 * b) * up;
  } else if (type < 6.5) {
    // Cowbell: forearm up, bell shaken with the wrist/elbow.
    float sh = sin(tt * 11.) * (0.12 + 0.18 * up);
    R = vec4(0.55 + 0.1 * up, 0.3, 0.35, 1.5 + sh);
    L = mix(L, cheerL, smoothstep(0.6, 1.1, e));
  } else if (type < 7.5) {
    // Seated: hands resting on the lap / table, a clap as riders go by.
    dp = vec3(0.006 * shift, 0.003 * breathe - 0.4, -0.015);
    vec4 rest = vec4(0.55 + 0.03 * sin(tt * 0.7), 0.06, 0.35, 1.2 + 0.05 * sin(tt * 0.6 + 1.));
    float cl = sin(tt * 6.);
    vec4 clap = vec4(0.7 + 0.2 * up, 0.12, 1.1 + 0.08 * cl, 1.25 - 0.2 * up - 0.12 * cl);
    float a = smoothstep(0.3, 0.7, e);
    L = mix(mix(rest, clap, a), cheerL, smoothstep(0.95, 1.25, e));
    R = mix(mix(rest + vec4(0.04, 0., -0.05, 0.08), clap, a), cheerR, smoothstep(0.95, 1.25, e));
  } else {
    // Marshal: left hand on the hip, flag held up and out, swept slowly.
    float sw = sin(tt * 1.7);
    L = vec4(-0.25, 0.42, 1.25, 1.75);
    R = vec4(0.25, 2.1 + (0.18 + 0.17 * up) * sw, -0.1, 0.18);
  }
  // Filming: left arm holds the phone up (gentle hand sway), clappers stop clapping.
  float phoneW = crowdPhone(ph, type, e);
  crowdPhoneW = phoneW;
  if (phoneW > 0.) {
    vec4 P = C_PHONE_ARM + vec4(0.05 * sin(tt * 0.83 + ph), 0.04 * sin(tt * 0.61 + 1.7), 0.06 * sin(tt * 0.47), 0.05 * sin(tt * 1.07 + 0.4));
    L = mix(L, P, phoneW);
    if (type > 0.5 && type < 1.5) R = mix(R, vec4(0.05, 0.12, 0.25, 0.25), phoneW);
  }
  lean = mix(0.06 * up, -0.06, sit);
  float roll = -dp.x * 1.4;

  // Head: follow the most exciting rider, otherwise glance around slowly.
  float hy = 0.35 * sin(tt * 0.19 + ph * 4.) + 0.15 * sin(tt * 0.41);
  float hp = 0.03 * sin(tt * 0.27);
  if (lookW > 0.) {
    vec3 d = look - ip;
    vec3 c0 = instanceMatrix[0].xyz;
    vec3 c2 = instanceMatrix[2].xyz;
    vec3 c1 = (modelMatrix * vec4(c0, 0.)).xyz;
    vec3 c3 = (modelMatrix * vec4(c2, 0.)).xyz;
    float ly = atan(dot(c1, d), dot(c3, d));
    hy = mix(hy, clamp(ly, -1.2, 1.2), smoothstep(0., 0.4, lookW));
    hp = mix(hp, -0.1 + 0.08 * up * sin(tt * 4.1 * 2.), up);
  }
  yaw += hy * 0.3;
  hy -= hy * 0.3;

  // --- rest-pose tweaks (girth / head size / cloth / mouth) ------------------
  vec3 q = p;
  vec3 nq = n;
  if (part == ${PART.torso} || part == ${PART.cape}) {
    q.x *= g;
    q.z *= mix(1., g, 0.85);
  } else if (part == ${PART.head}) {
    if (aRig.w > 0.5 && aRig.w < 1.5) q.y = C_MOUTH_Y + (q.y - C_MOUTH_Y) * (1. + 1.8 * up);
    q = C_NECK + (q - C_NECK) * aLook.w;
  } else if (part >= ${PART.upperL} && part <= ${PART.foreR} || part == ${PART.cloth} || part == ${PART.phone}) {
    // The phone pops out of the hand while the arm comes up.
    if (part == ${PART.phone}) q = C_PHONE + (q - C_PHONE) * smoothstep(0.35, 0.9, phoneW);
    float s = (part <= ${PART.foreL} || part == ${PART.phone}) ? 1. : -1.;
    float k = aRig.x == ${f(SLOT.Baked)} || part == ${PART.cloth} || (aRig.x == ${f(SLOT.Accent)} && part == ${PART.foreR}) ? 1. : gl;
    q.x = s * C_SHOULDER.x * g + (q.x - s * C_SHOULDER.x) * k;
    q.z = C_SHOULDER.z + (q.z - C_SHOULDER.z) * k;
    if (part == ${PART.cloth}) q.z += sin(tt * 5.5 - aRig.w * 4.5) * 0.13 * aRig.w * (0.5 + 0.5 * up);
  } else if (part >= ${PART.thighL} && part <= ${PART.footR}) {
    float s = part <= ${PART.footL} ? 1. : -1.;
    float k = part == ${PART.footL} || part == ${PART.footR} ? 1. : gl;
    q.x = s * C_HIP_X * g + (q.x - s * C_HIP_X) * k;
    q.z *= k;
  }

  // --- skeleton -----------------------------------------------------------
  mat3 Rt = cRY(yaw) * cRX(lean) * cRZ(roll);
  vec3 hip = vec3(0., C_HIP_Y, 0.);
  vec3 pelvis = hip + dp + vec3(0., hop - crouch, 0.);
  mat3 Rp = Rt;
  vec3 pv;
  if (part == ${PART.torso} || part == ${PART.cape}) {
    pv = Rt * (q - hip) + pelvis;
  } else if (part == ${PART.sign}) {
    pv = Rt * (q - hip) + pelvis;
  } else if (part == ${PART.head}) {
    Rp = Rt * cRY(hy) * cRX(hp);
    vec3 N = Rt * (C_NECK - hip) + pelvis;
    pv = Rp * (q - C_NECK) + N;
  } else if (part <= ${PART.foreR} || part == ${PART.cloth} || part == ${PART.phone}) {
    bool left = part <= ${PART.foreL} || part == ${PART.phone};
    float s = left ? 1. : -1.;
    vec4 A = left ? L : R;
    vec3 Sh = vec3(s * C_SHOULDER.x * g, C_SHOULDER.y, C_SHOULDER.z);
    vec3 Sp = Rt * (Sh - hip) + pelvis;
    mat3 Ru = Rt * cRX(-A.x) * cRZ(s * A.y) * cRY(-s * A.z);
    if (part == ${PART.upperL} || part == ${PART.upperR}) {
      Rp = Ru;
      pv = Ru * (q - Sh) + Sp;
    } else {
      vec3 El = Sh - vec3(0., C_UPPER, 0.);
      vec3 Ep = Ru * (El - Sh) + Sp;
      Rp = Ru * cRX(-A.w);
      pv = Rp * (q - El) + Ep;
    }
  } else {
    // Legs: two-bone IK from the posed hip to a planted ankle.
    bool left = part <= ${PART.footL};
    float s = left ? 1. : -1.;
    vec3 J = vec3(s * C_HIP_X * g, C_HIP_Y, 0.);
    vec3 Jp = Rt * (J - hip) + pelvis;
    vec3 Ak = vec3(s * (C_HIP_X * g + 0.035 + 0.035 * sit), C_ANKLE_Y + hop * 0.8, 0.43 * sit);
    vec3 d = Ak - Jp;
    float len = length(d);
    vec3 dn = d / len;
    float lc = min(len, C_THIGH + C_SHIN - 0.002);
    vec3 F = Rt * vec3(0., 0., 1.);
    vec3 Fp = normalize(F - dot(F, dn) * dn);
    float ca = clamp((C_THIGH * C_THIGH + lc * lc - C_SHIN * C_SHIN) / (2. * C_THIGH * lc), -1., 1.);
    vec3 Kp = Jp + C_THIGH * (ca * dn + sqrt(1. - ca * ca) * Fp);
    vec3 Ap = Jp + dn * lc;
    vec3 K = vec3(J.x, C_ANKLE_Y + C_SHIN, 0.);
    vec3 A0 = vec3(J.x, C_ANKLE_Y, 0.);
    // Bone front = side axis × bone axis (stays defined for a level thigh when seated).
    vec3 X = Rt * vec3(1., 0., 0.);
    if (part == ${PART.thighL} || part == ${PART.thighR}) {
      vec3 u = normalize(Jp - Kp);
      Rp = crowdBasis(u, cross(X, u));
      pv = Rp * (q - J) + Jp;
    } else if (part == ${PART.shinL} || part == ${PART.shinR}) {
      vec3 u = normalize(Kp - Ap);
      Rp = crowdBasis(u, cross(X, u));
      pv = Rp * (q - K) + Kp;
    } else {
      Rp = cRY(yaw * 0.3) * cRX(0.5 * smoothstep(0.02, 0.15, hop));
      pv = Rp * (q - A0) + Ap;
    }
  }
  p = pv;
  n = Rp * nq;
}

vec3 crowdColor(vec3 base) {
  int slot = int(aRig.x + .5);
  float packed = aAnim.w;
  int si = int(mod(packed, 8.));
  int pi = int(mod(floor(packed / 8.), 8.));
  int ly = int(aLook.y + .5);
  int top = ly % 4;
  int bottom = (ly / 4) % 4;
  int shoe = ly / 16;
  vec3 skin = uSkin[si];
  vec3 pants = uPants[pi];
  if (slot == ${SLOT.Skin}) return skin;
  if (slot == ${SLOT.Shirt}) return aShirt;
  if (slot == ${SLOT.SleeveTop}) return top == 1 ? skin : aShirt;
  if (slot == ${SLOT.SleeveLong}) return top >= 2 ? aShirt : skin;
  if (slot == ${SLOT.Front}) return top == 2 ? aAccent : aShirt;
  if (slot == ${SLOT.Pants}) return pants;
  if (slot == ${SLOT.ThighLow}) return (bottom == 1 || bottom == 3) ? pants : skin;
  if (slot == ${SLOT.Shin}) return bottom == 1 ? pants : skin;
  if (slot == ${SLOT.Hair}) return aHair;
  if (slot == ${SLOT.Accent}) return aAccent;
  if (slot == ${SLOT.Shoe}) return uShoe[shoe];
  if (slot == ${SLOT.Sole}) return dot(uShoe[shoe], vec3(0.3, 0.59, 0.11)) < 0.35 ? vec3(0.92) : vec3(0.16, 0.17, 0.21);
  if (slot == ${SLOT.Blush}) return mix(skin, vec3(1., 0.48, 0.54), 0.28);
  if (slot == ${SLOT.SkinShade}) return skin * 0.86;
  return base;
}
`;

function bindUniforms(shader: THREE.WebGLProgramParametersWithUniforms, depth: boolean) {
  Object.assign(shader.uniforms, CROWD_UNIFORMS);
  shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\n${depth ? "#define CROWD_DEPTH\n" : ""}${DECLS}`);
}

/** Cel-shaded body material (ink lines come from the screen-space post pass). */
function bodyMaterial(signAtlas: THREE.Texture, ink: boolean) {
  const m = toonMaterial({ vertexColors: true, map: signAtlas }, { thickness: ink ? 0.003 : 0 });
  addShaderPatch(m, {
    key: ink ? "crowd-person-ink" : "crowd-person",
    apply(shader) {
      bindUniforms(shader, false);
      shader.vertexShader = shader.vertexShader
        .replace("#include <beginnormal_vertex>", "vec3 crowdP = position;\nvec3 objectNormal = normal;\ncrowdDeform(crowdP, objectNormal);")
        .replace("#include <begin_vertex>", "vec3 transformed = crowdP;\nvCrowdHide = crowdHideW;")
        .replace(
          "#include <color_vertex>",
          `#include <color_vertex>
          vColor.rgb = crowdColor(vColor.rgb);
          vCrowdSign = (int(aRig.y + .5) == ${PART.sign} && aRig.w > 0.5) ? 1. : 0.;`
        )
        .replace(
          "#include <uv_vertex>",
          `#include <uv_vertex>
          {
            float signIdx = floor(aAnim.w / 64.);
            vMapUv = (uv + vec2(mod(signIdx, 4.), 1. - floor(signIdx / 4.))) / vec2(4., 2.);
          }`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vCrowdSign;\nvarying float vCrowdHide;")
        .replace(
          "#include <clipping_planes_fragment>",
          // Screen-space dither fade (interleaved gradient noise): no shrinking, no sorting.
          `if (vCrowdHide > 0.001 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < vCrowdHide) discard;
          #include <clipping_planes_fragment>`
        )
        .replace("#include <map_fragment>", "if (vCrowdSign > 0.5) {\n#include <map_fragment>\n}")
        // No ink while fading: the screen-space outline would trace every dither hole.
        .replace("#include <dithering_fragment>", "if (vCrowdHide > 0.001) gl_FragColor.a = 0.;\n#include <dithering_fragment>");
    },
  });
  return m;
}

function depthMaterial() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  addShaderPatch(m, {
    key: "crowd-person-depth",
    apply(shader) {
      bindUniforms(shader, true);
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `vec3 transformed = position;
        vec3 crowdN = normal;
        crowdDeform(transformed, crowdN);`
      );
    },
  });
  return m;
}

// ---------------------------------------------------------------------------
// Phone flashes (night): one additive instanced draw for every fan who may
// film. Same rig as the bodies (`crowdDeform` on part `phone`), so the
// flash sits on the phone in the hand; the shader drops everyone not filming.
// ---------------------------------------------------------------------------

/** Fans who may film (the shader picks the actual share per frame). */
export function mayFilm(anim: CrowdAnim) {
  return anim !== CrowdAnim.Sign;
}

/** Flash billboard (aRig.w = 1) + a faint light cone towards the road (aRig.w = 2). */
export function phoneFlareGeometry() {
  const rig = phoneRig();
  const pos: number[] = [];
  const nrm: number[] = [];
  const corner: number[] = [];
  const rigA: number[] = [];
  const index: number[] = [];
  const v = new THREE.Vector3();
  const flash = rig.flash.clone().applyMatrix4(rig.toRest);
  // Phone back normal (filming frame +Z) in rest space.
  const back = new THREE.Vector3(0, 0, 1).transformDirection(rig.toRest);
  const quad = (pts: THREE.Vector3[], uvs: number[][], kind: number) => {
    const base = pos.length / 3;
    pts.forEach((p, i) => {
      pos.push(p.x, p.y, p.z);
      nrm.push(back.x, back.y, back.z);
      corner.push(uvs[i][0], uvs[i][1]);
      rigA.push(SLOT.Baked, PART.phone, 0, kind);
    });
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  quad([flash, flash, flash, flash], [[-1, -1], [1, -1], [1, 1], [-1, 1]], 1);
  // Cone in the filming frame: from the flash, 2.6 m out, dipping towards the road.
  const at = (x: number, y: number, z: number) => v.set(x, y, z).add(rig.flash).applyMatrix4(rig.toRest).clone();
  const L = 2.6;
  const W = 0.55;
  quad([at(-0.015, 0, 0.01), at(0.015, 0, 0.01), at(W, -0.35, L), at(-W, -0.35, L)], [[-1, 0], [1, 0], [1, 1], [-1, 1]], 2);
  quad([at(0, -0.015, 0.01), at(0, 0.015, 0.01), at(0, W * 0.7 - 0.35, L), at(0, -W * 0.7 - 0.35, L)], [[-1, 0], [1, 0], [1, 1], [-1, 1]], 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute("aCorner", new THREE.Float32BufferAttribute(corner, 2));
  g.setAttribute("aRig", new THREE.Float32BufferAttribute(rigA, 4));
  g.setIndex(index);
  return g;
}

const FLARE_VERT = /* glsl */ `
  ${DECLS}
  attribute vec2 aCorner;
  uniform float uFlareHaze;
  varying vec2 vUv;
  varying float vKind;
  varying float vI;
  void main() {
    vec3 p = position;
    vec3 n = normal;
    crowdDeform(p, n);
    float w = smoothstep(0.35, 0.9, crowdPhoneW);
    vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
    vec3 toCam = cameraPosition - wp.xyz;
    float dist = length(toCam);
    if (w <= 0.001 || dist > 330.) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
    vec3 wn = normalize((modelMatrix * instanceMatrix * vec4(n, 0.0)).xyz);
    // Flash faces the road: fade out when seen from behind the phone.
    float facing = smoothstep(-0.25, 0.35, dot(wn, toCam / dist));
    vec4 mv = viewMatrix * wp;
    vKind = aRig.w;
    vUv = aCorner;
    float shimmer = 0.9 + 0.1 * sin(uCrowdTime * 2.3 + aAnim.y * 11.);
    vI = w * shimmer * (1.0 - smoothstep(230., 330., dist)) * (1.0 - crowdHideW);
    if (aRig.w < 1.5) {
      float s = 0.11 * max(1.0, dist * 0.0065 / 0.11);
      mv.xyz += normalize(-mv.xyz) * 0.05;
      mv.xy += aCorner * s * (1.0 + 0.6 * uFlareHaze);
      vI *= facing;
    } else {
      vI *= 0.45 + 0.75 * uFlareHaze;
    }
    gl_Position = projectionMatrix * mv;
  }
`;

const FLARE_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying float vKind;
  varying float vI;
  void main() {
    vec3 col;
    if (vKind < 1.5) {
      float r2 = dot(vUv, vUv);
      if (r2 > 1.0) discard;
      float g = exp(-r2 * 4.0) * (1.0 - r2) * 0.9 + exp(-r2 * 26.0) * 11.0;
      col = vec3(0.92, 0.96, 1.0) * g;
    } else {
      float across = 1.0 - abs(vUv.x);
      float t = clamp(vUv.y, 0.0, 1.0);
      col = vec3(0.8, 0.88, 1.0) * across * across * (1.0 - t) * smoothstep(0.0, 0.08, t) * 0.2;
    }
    gl_FragColor = vec4(col * vI, 0.0);
  }
`;

/** Additive flash / cone material (dest alpha kept so the ink mask is untouched). */
export function phoneFlareMaterial() {
  const m = new THREE.ShaderMaterial({
    vertexShader: FLARE_VERT,
    fragmentShader: FLARE_FRAG,
    uniforms: { ...CROWD_UNIFORMS, uFlareHaze: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneFactor;
  m.blendSrcAlpha = THREE.ZeroFactor;
  m.blendDstAlpha = THREE.OneFactor;
  m.userData.outlineParameters = { thickness: 0, visible: false };
  return m;
}

export type CrowdMaterials = {
  /** Far LOD (no ink: too busy at distance). */
  far: THREE.MeshToonMaterial;
  /** Detailed LOD near the camera, inked like the riders. */
  near: THREE.MeshToonMaterial;
  depth: THREE.MeshDepthMaterial;
};

let materials: CrowdMaterials | null = null;
export function crowdMaterials(signAtlas: THREE.Texture): CrowdMaterials {
  if (materials) return materials;
  materials = { far: bodyMaterial(signAtlas, false), near: bodyMaterial(signAtlas, true), depth: depthMaterial() };
  return materials;
}

let folk: CrowdMaterials | null = null;
/**
 * Same shader for people outside the event crowds (roadside fans, marshals):
 * no sign atlas needed (a 1×1 stand-in keeps the program identical), so it
 * can be built without a DOM.
 */
export function folkMaterials(): CrowdMaterials {
  if (folk) return folk;
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blank.needsUpdate = true;
  folk = { far: bodyMaterial(blank, false), near: bodyMaterial(blank, true), depth: depthMaterial() };
  return folk;
}

/** Drop cached materials (renderer teardown). Geometries are kept; they're immutable. */
export function disposeCrowdMaterials() {
  for (const m of [materials, folk]) {
    if (!m) continue;
    m.far.dispose();
    m.near.dispose();
    m.depth.dispose();
  }
  materials = null;
  folk = null;
}
