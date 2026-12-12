import * as THREE from "three";
import type { World } from "../world/island";
import { mainlandPadded } from "../world/mainland";
import { TUNNEL_BORE } from "../world/roads/ashcrownPlan";
import { ridgeWindows, TUNNEL_WINDOW } from "../world/terrain/ashcrown";
import type { ShaderPatch } from "./toon";

/**
 * Tunnel portals cut into the drawn terrain. A road tunnel runs under the
 * hill (world/terrain/ashcrown.ts keeps the mountain over the Ridge
 * Tunnel's bore), but the terrain is a heightfield on a ~8.9 m lattice: at a
 * portal it ramps from the approach cutting up to the hillside over the bore,
 * through the opening. The terrain shader discards that ramp round each
 * portal: a column over the road for `OUT` m in front of the portal, the bore's
 * arch for `IN` m inside it (the lining shows instead). Terrain seen from
 * inside the bore deeper in faces away (culled) — but not the streamed
 * terrain's skirts (vertical strips under its nodes' edges, deep where a node
 * is rough), so the bore's own cross-section is clipped all the way through
 * too (`uAxis`: its axis as a polyline, chords within ~0.3 m of the road).
 *
 * The window galleries (world/terrain/ashcrown.ts ridgeWindows) stand in a
 * sheer step of the hillside the lattice can't draw: round each gallery the
 * terrain is clipped whole (a column in the gallery's own frame, `GALLERY_CLIP`)
 * and the tunnel kit draws the ground there itself, finely, out to a little
 * past the clip where it meets the drawn ground (render/mainland/ashcrown/tunnel.ts).
 */

const OUT = 10;
const IN = 19;
const MAX = 4;
const MAX_WIN = 8;
/** The bore's axis as a polyline (points): every tunnel's whole length, for the bore clip. */
const MAX_AXIS = 32;

/**
 * A gallery's ground column (gallery frame: t along from its first pier, u out
 * to the valley): from the bore's far side to well out past the face, and
 * past the face's tapered ends by a lattice cell's reach (the drawn ramps
 * into the cut). The kit draws `t0..t1 × u0..u1`; the shader clips it `inset` m in.
 */
export const GALLERY_CLIP = {
  t0: -(TUNNEL_WINDOW.end + TUNNEL_WINDOW.blend + 13),
  /** Past the gallery's length L. */
  t1: TUNNEL_WINDOW.end + TUNNEL_WINDOW.blend + 13,
  u0: -8,
  u1: TUNNEL_WINDOW.face + 15,
  inset: 1.5,
};
/** Clearance (m) round the bore's outline. */
const PAD = 0.35;
/**
 * In front of a portal: the column cleared over the approach (`out` m long, `half` m either side of the
 * road's centreline), from `floor` m over the road up. The kit (render/mainland/ashcrown/tunnel.ts)
 * draws the verges in it and wing walls retaining the cutting along its sides.
 */
export const PORTAL_CLIP = { out: OUT, half: TUNNEL_BORE.r + PAD, floor: -2 };

export const TUNNEL_CLIP_UNIFORMS = {
  uBoreA: { value: Array.from({ length: MAX }, () => new THREE.Vector4()) },
  uBoreB: { value: Array.from({ length: MAX }, () => new THREE.Vector4()) },
  uBoreN: { value: 0 },
  // The Ridge Tunnel's window galleries (world/terrain/ashcrown.ts ridgeWindows): A = (a, curvature), B = (along, out), C = clip t0, t1, u0, u1.
  uWinA: { value: Array.from({ length: MAX_WIN }, () => new THREE.Vector4()) },
  uWinB: { value: Array.from({ length: MAX_WIN }, () => new THREE.Vector4()) },
  uWinC: { value: Array.from({ length: MAX_WIN }, () => new THREE.Vector4()) },
  uWinN: { value: 0 },
  uAxis: { value: Array.from({ length: MAX_AXIS }, () => new THREE.Vector4()) },
  uAxisN: { value: 0 },
  /** The axis' bounds (min x, min z, max x, max z), padded. */
  uAxisBox: { value: new THREE.Vector4(1, 1, -1, -1) },
};

/** Portal clip segments (a → b along the road into the bore; y = road surface), for every tunnel span in the world's route roads. */
export function tunnelPortals(world: World) {
  const out: { a: [number, number, number]; b: [number, number, number] }[] = [];
  for (const r of world.routeRoads) {
    for (const [s0, s1] of r.tunnels ?? []) {
      for (const [s, dir] of [
        [s0, 1],
        [s1, -1],
      ] as const) {
        const at = (d: number) => {
          const f = Math.max(0, Math.min(r.count - 1, d / 2));
          const i = Math.min(r.count - 2, Math.floor(f));
          const t = f - i;
          return [r.xs[i] + (r.xs[i + 1] - r.xs[i]) * t, r.ys[i] + (r.ys[i + 1] - r.ys[i]) * t, r.zs[i] + (r.zs[i + 1] - r.zs[i]) * t] as [number, number, number];
        };
        // Straight in from the portal along its tangent (beyond the road's ends: extrapolated).
        const p = at(s);
        const q = at(s + dir * 4);
        const l = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
        const tx = (q[0] - p[0]) / l;
        const tz = (q[2] - p[2]) / l;
        const gy = (q[1] - p[1]) / l;
        out.push({ a: [p[0] - tx * OUT, p[1] - gy * OUT, p[2] - tz * OUT], b: [p[0] + tx * IN, p[1] + gy * IN, p[2] + tz * IN] });
      }
    }
  }
  return out.slice(0, MAX);
}

/** The tunnels' axes (points every ≤ 40 m, y = road), one polyline per tunnel, flattened with a break (w = 0) between tunnels. */
export function tunnelAxes(world: World) {
  const out: [number, number, number, number][] = [];
  for (const r of world.routeRoads) {
    for (const [s0, s1] of r.tunnels ?? []) {
      const n = Math.max(1, Math.ceil((s1 - s0) / 40));
      for (let k = 0; k <= n; k += 1) {
        const f = Math.max(0, Math.min(r.count - 1, (s0 + ((s1 - s0) * k) / n) / 2));
        const i = Math.min(r.count - 2, Math.floor(f));
        const t = f - i;
        // w: 1 = joined to the previous point.
        out.push([r.xs[i] + (r.xs[i + 1] - r.xs[i]) * t, r.ys[i] + (r.ys[i + 1] - r.ys[i]) * t, r.zs[i] + (r.zs[i + 1] - r.zs[i]) * t, k > 0 ? 1 : 0]);
      }
    }
  }
  return out.slice(0, MAX_AXIS);
}

export function setTunnelClips(world: World) {
  const axis = tunnelAxes(world);
  axis.forEach((p, k) => TUNNEL_CLIP_UNIFORMS.uAxis.value[k].set(p[0], p[1], p[2], p[3]));
  TUNNEL_CLIP_UNIFORMS.uAxisN.value = axis.length;
  if (axis.length) {
    const pad = 20;
    TUNNEL_CLIP_UNIFORMS.uAxisBox.value.set(Math.min(...axis.map((p) => p[0])) - pad, Math.min(...axis.map((p) => p[2])) - pad, Math.max(...axis.map((p) => p[0])) + pad, Math.max(...axis.map((p) => p[2])) + pad);
  }
  const list = tunnelPortals(world);
  list.forEach((c, k) => {
    TUNNEL_CLIP_UNIFORMS.uBoreA.value[k].set(c.a[0], c.a[1], c.a[2], TUNNEL_BORE.r + PAD);
    TUNNEL_CLIP_UNIFORMS.uBoreB.value[k].set(c.b[0], c.b[1], c.b[2], OUT / (OUT + IN));
  });
  TUNNEL_CLIP_UNIFORMS.uBoreN.value = list.length;
  const wins = ridgeWindows(mainlandPadded).slice(0, MAX_WIN);
  const G = GALLERY_CLIP;
  wins.forEach((w, k) => {
    TUNNEL_CLIP_UNIFORMS.uWinA.value[k].set(w.ax, w.ay, w.az, w.k);
    TUNNEL_CLIP_UNIFORMS.uWinB.value[k].set(w.dx, w.dz, w.sx, w.sz);
    TUNNEL_CLIP_UNIFORMS.uWinC.value[k].set(G.t0 + G.inset, w.L + G.t1 - G.inset, G.u0 + G.inset, G.u1 - G.inset);
  });
  TUNNEL_CLIP_UNIFORMS.uWinN.value = wins.length;
}

/** Terrain shader patch: discard fragments in the portals' clip volumes. */
export const TUNNEL_CLIP_PATCH: ShaderPatch = {
  key: "tunnel-clip",
  apply(shader) {
    Object.assign(shader.uniforms, TUNNEL_CLIP_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", "varying vec3 vBoreWorld;\nvoid main() {")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n  vBoreWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader.replace("void main() {", `varying vec3 vBoreWorld;
uniform vec4 uBoreA[${MAX}];
uniform vec4 uBoreB[${MAX}];
uniform int uBoreN;
uniform vec4 uWinA[${MAX_WIN}];
uniform vec4 uWinB[${MAX_WIN}];
uniform vec4 uWinC[${MAX_WIN}];
uniform int uWinN;
uniform vec4 uAxis[${MAX_AXIS}];
uniform int uAxisN;
uniform vec4 uAxisBox;
void main() {`).replace(
      "#include <clipping_planes_fragment>",
      `#include <clipping_planes_fragment>
  for (int i = 0; i < ${MAX}; i++) {
    if (i >= uBoreN) break;
    vec3 a = uBoreA[i].xyz;
    vec3 b = uBoreB[i].xyz;
    vec2 ab = b.xz - a.xz;
    float L2 = max(1e-3, dot(ab, ab));
    float t = dot(vBoreWorld.xz - a.xz, ab) / L2;
    if (t < 0.0 || t > 1.0) continue;
    vec2 dir = ab * inversesqrt(L2);
    float u = abs(dot(vBoreWorld.xz - a.xz, vec2(-dir.y, dir.x)));
    float R = uBoreA[i].w;
    if (u > R) continue;
    float v = vBoreWorld.y - mix(a.y, b.y, t);
    // In front of the portal: the whole column over the road; inside: the bore's arch.
    bool front = t < uBoreB[i].w;
    float top = front ? 40.0 : ${TUNNEL_BORE.spring.toFixed(2)} + sqrt(max(0.0, R * R - u * u));
    float floorV = front ? ${PORTAL_CLIP.floor.toFixed(2)} : -2.0;
    if (v > floorV && v < top) discard;
  }
  // The bore itself, all the way through (skirts hang into it otherwise).
  if (vBoreWorld.x > uAxisBox.x && vBoreWorld.z > uAxisBox.y && vBoreWorld.x < uAxisBox.z && vBoreWorld.z < uAxisBox.w) {
    for (int i = 1; i < ${MAX_AXIS}; i++) {
      if (i >= uAxisN) break;
      if (uAxis[i].w < 0.5) continue;
      vec3 a = uAxis[i - 1].xyz;
      vec3 b = uAxis[i].xyz;
      vec2 ab = b.xz - a.xz;
      float L2 = max(1e-3, dot(ab, ab));
      float t = dot(vBoreWorld.xz - a.xz, ab) / L2;
      if (t < -0.02 || t > 1.02) continue;
      vec2 dir = ab * inversesqrt(L2);
      float u = abs(dot(vBoreWorld.xz - a.xz, vec2(-dir.y, dir.x)));
      float R = ${(TUNNEL_BORE.r + 0.8).toFixed(2)};
      if (u > R) continue;
      float v = vBoreWorld.y - mix(a.y, b.y, t);
      if (v > -1.5 && v < ${(TUNNEL_BORE.spring + 0.5).toFixed(2)} + sqrt(max(0.0, R * R - u * u))) discard;
    }
  }
  // Window galleries: the ground column round each (the kit draws it).
  for (int i = 0; i < ${MAX_WIN}; i++) {
    if (i >= uWinN) break;
    vec4 A = uWinA[i];
    vec4 B = uWinB[i];
    vec4 C = uWinC[i];
    vec2 p = vBoreWorld.xz - A.xz;
    float t = dot(p, B.xy);
    float u = dot(p, B.zw);
    if (A.w != 0.0) {
      float rho = 1.0 / A.w;
      float sg = sign(rho);
      float lx = t;
      float ly = u;
      u = rho - sg * length(vec2(lx, ly - rho));
      t = abs(rho) * atan(lx, sg * (rho - ly));
    }
    if (t > C.x && t < C.y && u > C.z && u < C.w) discard;
  }`
    );
  },
};
