import * as THREE from "three";
import type { World } from "../../../world/island";
import { mainlandPadded } from "../../../world/mainland";
import { ASHCROWN_ROADS, forceCrossing } from "../../../world/roads/ashcrown";
import { FORCE, ashcrownWater } from "../../../world/terrain/ashcrown";
import { ATMO_UNIFORMS } from "../../atmosphere/uniforms";
import type { MainlandKitFactory } from "../../mainlandKits";
import { paint } from "../../props/countryside-geo";
import { bakedMaterial } from "../../props/kit";
import { bridgeName } from "../../roadBridges";
import { Builder, Facets, hashN, kitOf, Pacer, type P3 } from "../features/common";
import { RIVER_UNIFORMS, riverWaterMaterial, tickRiverTime } from "../river/materials";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { ASH } from "./props";
import { ravineArchSteps } from "./structures";
import { keepOutSteps } from "../castle/common";

/**
 * The Ashfall Force (terrain: world/terrain/ashcrown.ts `FORCE`): the torrent
 * runs out along a rock spur on to Ashfall Crag, a big outcrop right beside
 * the climb, splits round a boss on its brink and comes down the crag's
 * road-facing side in two falls, each a sheet draped on the rock face itself
 * (same surface function, a hand's breadth off it) with its own shader
 * (foam streaks accelerating down it as in free fall, churned white at the
 * foot). They land in a plunge pool at the road's edge; the pool drains under
 * the road through a stone bridge and on down its gorge (the torrent kit,
 * structures.ts). Spray boils up from both feet and drifts over the road (one
 * point cloud each, all motion in the vertex shader); the road is wet under it.
 * Water: two draw calls (falls, pool) + the mist.
 */

// ---------------------------------------------------------------------------
// Curtain material
// ---------------------------------------------------------------------------

const FALL_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  attribute vec4 aFall;
  varying vec4 vFall;
  uniform float uRiverTime;
  void main() {
    vFall = aFall;
    vec4 world = modelMatrix * vec4(position, 1.0);
    // A slight shiver of the sheet, growing towards the foot.
    float k = clamp(aFall.z / 20.0, 0.0, 1.0);
    world.x += sin(uRiverTime * 3.1 + aFall.z * 0.9 + aFall.y) * 0.05 * k;
    world.z += cos(uRiverTime * 2.7 + aFall.z * 0.7 - aFall.y) * 0.05 * k;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FALL_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float uRiverTime;
  uniform float uDrop;
  uniform vec3 uBlue;
  uniform vec3 uLight;
  uniform vec3 uWhite;
  uniform float atmoGlow;
  // x = time (s) the water takes to get here from the brink (free fall: grows as sqrt of the drop; negative on the crag top),
  // y = metres across, z = metres fallen below the brink (negative before it), w = |edge| 0..1.
  varying vec4 vFall;

  float fh(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
  float fn(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(fh(i), fh(i + vec2(1.0, 0.0)), u.x), mix(fh(i + vec2(0.0, 1.0)), fh(i + vec2(1.0)), u.x), u.y);
  }

  void main() {
    float tau = vFall.x;
    float a = vFall.y;
    float s = vFall.z;
    // The pattern is carried with the water: a feature at time-of-travel tau now was at tau - dt dt ago,
    // so it moves down the sheet, speeding up (and stretching) as the water falls.
    float v = tau - uRiverTime;
    vec2 p = vec2(a * 1.5, v * 3.2);
    float n = fn(p) * 0.55 + fn(p * vec2(2.3, 2.0) + 3.7) * 0.3 + fn(vec2(a * 5.0, v * 7.5) + 9.1) * 0.15;
    float night = clamp((atmoGlow - 1.0) / 2.2, 0.0, 1.0);
    vec3 tint = mix(vec3(1.0), vec3(0.45, 0.5, 0.82), night);
    vec3 col = uBlue;
    col = mix(col, uLight, step(0.4, n));
    col = mix(col, uWhite, step(0.58, n));
    // White over the brink (air drawn in) and churned white at the foot.
    float foam = smoothstep(-0.8, 0.2, s) * (1.0 - smoothstep(0.4, 2.6, s));
    foam = max(foam, smoothstep(uDrop - 4.5, uDrop - 0.8, s));
    // The sides fray into spray.
    foam = max(foam, smoothstep(0.7, 0.98, vFall.w) * 0.8);
    col = mix(col, uWhite, foam) * tint;
    float alpha = mix(0.82, 0.97, step(0.4, n));
    alpha *= 1.0 - smoothstep(0.85, 1.0, vFall.w) * 0.6;
    gl_FragColor = vec4(col, alpha);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

let fallMat: THREE.ShaderMaterial | null = null;
function fallMaterial(drop: number) {
  if (fallMat) {
    fallMat.uniforms.uDrop.value = drop;
    return fallMat;
  }
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uRiverTime: RIVER_UNIFORMS.uRiverTime,
      uDrop: { value: drop },
      uBlue: { value: new THREE.Color("#5fa7c4") },
      uLight: { value: new THREE.Color("#a9dcec") },
      uWhite: { value: new THREE.Color("#f4fbff") },
      atmoGlow: ATMO_UNIFORMS.atmoGlow,
    },
    vertexShader: FALL_VERT,
    fragmentShader: FALL_FRAG,
  });
  // Like the river water: normal blending, alpha 0 into the target (ink mask).
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.SrcAlphaFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor;
  m.blendDstAlpha = THREE.ZeroFactor;
  m.userData.outlineParameters = { thickness: 0, visible: false };
  m.userData.shared = true;
  fallMat = m;
  return m;
}

// ---------------------------------------------------------------------------
// Mist
// ---------------------------------------------------------------------------

const MIST_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  uniform float uRiverTime;
  uniform vec3 uOrigin;
  uniform vec2 uDir;
  uniform float uRise;
  uniform float uReach;
  uniform float uPx;
  varying float vAlpha;
  void main() {
    vec3 seed = position;
    float life = 6.0 + seed.z * 4.0;
    float ph = fract(uRiverTime / life + seed.x);
    vec3 p = uOrigin;
    float ang = seed.y * 6.2831 + seed.x * 3.0;
    float r0 = 1.0 + seed.z * 3.5;
    p.xz += vec2(cos(ang), sin(ang)) * r0 * (0.5 + ph * 1.2);
    // Spray boils up off the foot (half of it hangs there), the rest drifts over the pool and the road.
    float far = step(0.5, seed.y);
    p.xz += uDir * uReach * ph * (0.25 + 0.75 * seed.z) * far;
    p.y += uRise * (1.0 - (1.0 - ph) * (1.0 - ph)) * (0.55 + 0.6 * seed.x) * mix(0.55, 1.0, far);
    p.x += sin(uRiverTime * 0.7 + seed.x * 20.0) * 0.9;
    p.z += cos(uRiverTime * 0.6 + seed.y * 20.0) * 0.9;
    vAlpha = sin(3.14159 * ph) * (0.15 + 0.13 * seed.z) * mix(1.0, 0.7, far);
    vec4 mvPosition = viewMatrix * vec4(p, 1.0);
    float size = 2.0 + 7.5 * ph;
    gl_PointSize = clamp(size * uPx / max(1.0, -mvPosition.z), 1.0, 220.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const MIST_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float atmoGlow;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    float night = clamp((atmoGlow - 1.0) / 2.2, 0.0, 1.0);
    vec3 col = mix(vec3(0.93, 0.97, 1.0), vec3(0.5, 0.55, 0.75), night);
    gl_FragColor = vec4(col, vAlpha * (1.0 - d * d));
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

function mistPoints(origin: P3, dir: [number, number], rise: number, reach: number, count: number) {
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    seeds[i * 3] = (hashN(i, 1.3) + 1) / 2;
    seeds[i * 3 + 1] = (hashN(i, 7.9) + 1) / 2;
    seeds[i * 3 + 2] = (hashN(i, 4.1) + 1) / 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(seeds, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(origin.x, origin.y + rise / 2, origin.z), reach + rise + 10);
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uRiverTime: RIVER_UNIFORMS.uRiverTime,
      uOrigin: { value: new THREE.Vector3(origin.x, origin.y, origin.z) },
      uDir: { value: new THREE.Vector2(dir[0], dir[1]) },
      uRise: { value: rise },
      uReach: { value: reach },
      uPx: { value: 420 },
      atmoGlow: ATMO_UNIFORMS.atmoGlow,
    },
    vertexShader: MIST_VERT,
    fragmentShader: MIST_FRAG,
  });
  m.userData.outlineParameters = { thickness: 0, visible: false };
  const pts = new THREE.Points(g, m);
  pts.name = "force-mist";
  pts.renderOrder = 3;
  pts.frustumCulled = false;
  return pts;
}

// ---------------------------------------------------------------------------
// The kit
// ---------------------------------------------------------------------------

type Line = { xs: ArrayLike<number>; zs: ArrayLike<number>; cum: ArrayLike<number>; length: number };
function lineAt(L: Line, s: number) {
  let i = 0;
  let j = L.cum.length - 1;
  s = Math.max(0, Math.min(L.length, s));
  while (j - i > 1) {
    const m = (i + j) >> 1;
    if (L.cum[m] <= s) i = m;
    else j = m;
  }
  const t = (s - L.cum[i]) / Math.max(1e-6, L.cum[j] - L.cum[i]);
  const ex = L.xs[j] - L.xs[i];
  const ez = L.zs[j] - L.zs[i];
  const l = Math.hypot(ex, ez) || 1;
  return { x: L.xs[i] + ex * t, z: L.zs[i] + ez * t, tx: ex / l, tz: ez / l };
}

/** The climb's edge carrying the bridge over the Force's gorge, the bridge span (edge m) and its index. */
function forceBridge(world: World) {
  const c = forceCrossing();
  if (!c) return null;
  for (const id of world.roads.chains.get(ASHCROWN_ROADS.chain) ?? []) {
    const e = world.roads.edge(id);
    if (!e || e.kind === "bridge-stone") continue;
    for (let k = 0; k < e.bridges.length; k += 1) {
      const [s0, s1] = e.bridges[k];
      const L = e.line;
      const i = Math.round((s0 + s1) / 2 / L.step);
      if (i >= 0 && i < L.count && Math.hypot(L.xs[i] - c.x, L.zs[i] - c.z) < 25) return { e, s0, s1, k };
    }
  }
  return null;
}

/**
 * Ashfall Crag's surface, in polar form round its centre (angle `phi` from
 * the face direction, towards the pool; +phi turns to the right, `rx/rz`):
 * the brink height per angle (`edge`), the rock's radius at a height
 * (`wallR`) and the crag top's height at radius `rho`. The falls are draped
 * on the same functions, so the water lies on the rock.
 */
function cragShape(W: ReturnType<typeof ashcrownWater>) {
  const F = W.force;
  const C = F.crag;
  const R = C.r;
  const lipY = F.y;
  const pool = F.pool;
  const yBot = pool.y - FORCE.floor - 1.2;
  const rx = -C.fz;
  const rz = C.fx;
  const ss = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const nz = (a: number, b: number) => Math.sin(a * 1.7 + b * 0.9) * 0.5 + Math.sin(a * 3.1 - b * 2.3 + 1.3) * 0.3 + Math.sin(a * 5.3 + b * 4.1 + 2.1) * 0.2;
  /** The two falls: |u| (m across the face) from FALL[0] to FALL[1], either side of the boss. */
  const FALL = [1.7, 5.0] as const;
  const frontness = (phi: number) => ss(0.8, 0.93, Math.cos(phi));
  const boss = (u: number) => Math.exp(-((u / 1.3) ** 2));
  /** 1 on the falls' chutes (front, across the bands), 0 elsewhere. */
  const chute = (phi: number) => {
    const u = Math.abs(R * Math.sin(phi));
    return frontness(phi) * ss(FALL[0] - 0.5, FALL[0], u) * (1 - ss(FALL[1], FALL[1] + 0.8, u));
  };
  /** The notch at the back where the stream comes in off the spur. */
  const notch = (phi: number) => ss(0.85, 0.95, -Math.cos(phi)) * (1 - ss(1.8, 2.6, Math.abs(R * Math.sin(phi))));
  const edge = (phi: number) => {
    const u = R * Math.sin(phi);
    let y = lipY + 1.8 + 0.8 * nz(phi * 3, 1.3);
    const w = Math.max(chute(phi), notch(phi));
    y += (lipY + 0.05 - y) * w;
    const b = boss(u) * frontness(phi);
    y += (lipY + 1.2 - y) * b;
    return y;
  };
  const wallR = (phi: number, y: number) => {
    const u = R * Math.sin(phi);
    const e = edge(phi);
    const wet = chute(phi);
    const fr = frontness(phi);
    // Lobed in plan (less so on the face), narrowing as it rises: a rounded mass, not a drum.
    let r = R * (1 + (0.12 * nz(phi * 2.3, 0.5) + 0.05 * nz(phi * 5.1, 2.2)) * (1 - 0.7 * fr));
    const h = Math.max(0, Math.min(1, (y - yBot) / Math.max(1, e - yBot)));
    r *= 1 - 0.22 * h * h * (1 - 0.5 * fr);
    // The face leans back as it rises (the falls slide down it); rounded over at the brink.
    r += (e - y) * 0.05 * fr;
    const top = Math.max(0, 1 - (e - y) / 1.4);
    r -= top * top * 1.1;
    r += 0.45 * nz(phi * 11, y * 0.35) * (1 - 0.8 * wet);
    r += 1.1 * boss(u) * fr;
    return r;
  };
  const top = (rho: number, phi: number) => {
    const e = edge(phi);
    const rim = wallR(phi, e);
    const k = Math.min(1, rho / Math.max(0.1, rim));
    const u = rho * Math.sin(phi);
    const w = rho * Math.cos(phi);
    let y = e + 1.6 * (1 - k * k) + 0.25 * nz(u * 0.7, w * 0.7) * k;
    // The channel across the top (from the notch at the back, widening to both chutes), split by the boss.
    const cw = 2.2 + (FALL[1] - 2.2) * ss(-R * 0.2, R * 0.7, w);
    const b = boss(u) * ss(R * 0.45, R * 0.8, w);
    const chan = (1 - ss(cw - 0.9, cw, Math.abs(u))) * (1 - b);
    y += (lipY + 0.05 - y) * chan;
    return Math.max(y, lipY + 1.2 * b);
  };
  const at = (phi: number, rho: number, y: number): P3 => ({ x: C.x + (C.fx * Math.cos(phi) + rx * Math.sin(phi)) * rho, y, z: C.z + (C.fz * Math.cos(phi) + rz * Math.sin(phi)) * rho });
  return { C, R, lipY, pool, yBot, rx, rz, FALL, edge, wallR, top, at, chute, nz };
}

/** The crag's rock bands (warm greys of the volcanic flanks). */
const STRATA = ["#6c625a", "#5f5650", "#756a61", "#665d56"];

function* forceSteps(ctx: SiteContext, world: World): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = "ashcrown-force";
  const pace = new Pacer(1);
  const H = (x: number, z: number) => ctx.heightAt(x, z);
  const W = ashcrownWater(mainlandPadded);
  const F = W.force;
  const P = F.pool;
  const K = cragShape(W);
  const { R, lipY, at } = K;
  const drop = lipY - P.y;

  // --- The falls: two sheets on the crag's face, from the channel on its top over the brink down into the pool.
  const feet: P3[] = [];
  {
    const pos: number[] = [];
    const aw: number[] = [];
    const idx: number[] = [];
    const COLS = 8;
    // Rows: three on the top (metres before the brink), then down the face (fraction of the drop, closer near the brink).
    const before = [3.2, 2.0, 1.0, 0.35];
    const down = Array.from({ length: 22 }, (_, k) => (k / 21) ** 1.6);
    for (const side of [-1, 1]) {
      const base = pos.length / 3;
      const [ua, ub] = K.FALL;
      const rows = before.length + down.length;
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c <= COLS; c += 1) {
          const e = c / COLS;
          // Spreads a little as it falls.
          const f = r < before.length ? 0 : down[r - before.length];
          const spread = 1 + 0.18 * f;
          const mid = (ua + ub) / 2;
          const u = side * (mid + (e - 0.5) * (ub - ua) * spread);
          const phi = Math.asin(Math.max(-0.95, Math.min(0.95, u / R)));
          const edgeY = K.edge(phi);
          let p: P3;
          let s: number;
          let tau: number;
          if (r < before.length) {
            const d = before[r];
            const rho = K.wallR(phi, edgeY) - d;
            p = at(phi, rho, Math.max(K.top(rho, phi), lipY + 0.05) + 0.38);
            s = -d;
            tau = -d / 2.2;
          } else {
            const y = edgeY + 0.3 - (edgeY + 0.3 - (P.y + 0.05)) * f;
            const fallen = edgeY - y;
            // A hand's breadth off the rock, thickening (and leaving it a little) as it falls.
            const off = 0.22 + 0.35 * f + (f > 0.92 ? (f - 0.92) * 8 : 0);
            p = at(phi, K.wallR(phi, Math.min(y, edgeY)) + off, y);
            s = Math.max(0, fallen);
            tau = Math.sqrt((2 * Math.max(0, fallen)) / 9.8) + 0.05;
          }
          pos.push(p.x, p.y, p.z);
          aw.push(tau, u, s, Math.abs(e - 0.5) * 2);
          if (r === rows - 1 && c === COLS / 2) feet.push(p);
        }
        if (r > 0) {
          const A = base + (r - 1) * (COLS + 1);
          const B = base + r * (COLS + 1);
          for (let c = 0; c < COLS; c += 1) idx.push(A + c, B + c, A + c + 1, A + c + 1, B + c, B + c + 1);
        }
      }
    }
    // The channel on the crag's top: from the notch at the back (where the torrent comes in) to the falls' first rows.
    {
      const base = pos.length / 3;
      const ROWS = 12;
      const ACROSS = 7;
      const back = K.wallR(Math.PI, K.edge(Math.PI));
      for (let r = 0; r <= ROWS; r += 1) {
        const t = r / ROWS;
        // Along the crag's axis from the back rim to ~3 m short of the front brink.
        const w = -back - 0.6 + (back + 0.6 + R - 3.6) * t;
        const cw = 2.0 + (K.FALL[1] - 2.2) * Math.max(0, Math.min(1, (w + R * 0.2) / (R * 0.9)));
        for (let c = 0; c <= ACROSS; c += 1) {
          const u = (c / ACROSS - 0.5) * 2 * (cw - 0.3);
          const rho = Math.hypot(u, w);
          const phi = Math.atan2(u, w);
          const p = at(phi, rho, lipY + 0.43);
          const d = (R - 3.2) - w + 3.2;
          pos.push(p.x, p.y, p.z);
          aw.push(-d / 2.2, u, -d, Math.abs(c / ACROSS - 0.5) * 2);
        }
        if (r > 0) {
          const A = base + (r - 1) * (ACROSS + 1);
          const B = base + r * (ACROSS + 1);
          for (let c = 0; c < ACROSS; c += 1) idx.push(A + c, B + c, A + c + 1, A + c + 1, B + c, B + c + 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aFall", new THREE.Float32BufferAttribute(aw, 4));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, fallMaterial(drop));
    m.name = "force-curtain";
    m.renderOrder = 3;
    root.add(m);
  }
  yield* pace.tick();

  // --- Plunge pool: rings out from the centre, churned white round both feet. Depth is nominal (the basin's rock is its shore).
  {
    const pos: number[] = [];
    const aw: number[] = [];
    const idx: number[] = [];
    const Rp = FORCE.poolR + 1.5;
    const rings = 9;
    const segs = 32;
    const white = (x: number, z: number) => Math.min(0.95, Math.max(0, ...feet.map((f) => 1 - Math.hypot(x - f.x, z - f.z) / 5.5)) * 0.95);
    // Per direction, the water reaches to the basin's rim or stops at the weir where the outflow drops away
    // (the drawn ground falling below the water: the gorge under the bridge) — no sheet floating over it.
    const reach = Array.from({ length: segs }, (_, k) => {
      const a = (k / segs) * Math.PI * 2;
      for (let r = FORCE.poolR * 0.55; r <= Rp; r += 0.4) if (H(P.x + Math.cos(a) * r, P.z + Math.sin(a) * r) < P.y - 1.2) return r;
      return Rp;
    });
    pos.push(P.x, P.y, P.z);
    aw.push(0, 0, 2, white(P.x, P.z));
    for (let i = 1; i <= rings; i += 1) {
      for (let k = 0; k < segs; k += 1) {
        const rr = (i / rings) * reach[k];
        const a = (k / segs) * Math.PI * 2;
        const x = P.x + Math.cos(a) * rr;
        const z = P.z + Math.sin(a) * rr;
        pos.push(x, P.y, z);
        aw.push(rr, a * rr, Math.min(2, P.y - H(x, z)), white(x, z));
      }
    }
    for (let k = 0; k < segs; k += 1) idx.push(0, 1 + ((k + 1) % segs), 1 + k);
    for (let i = 1; i < rings; i += 1) {
      const A = 1 + (i - 1) * segs;
      const B = 1 + i * segs;
      for (let k = 0; k < segs; k += 1) {
        const k1 = (k + 1) % segs;
        idx.push(A + k, A + k1, B + k, A + k1, B + k1, B + k);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aRiver", new THREE.Float32BufferAttribute(aw, 4));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, riverWaterMaterial({ speed: 1.6, deep: "#16455e", mid: "#23728a", shallow: "#46a39a" }));
    m.name = "force-pool";
    m.renderOrder = 2;
    root.add(m);
  }
  yield* pace.tick();

  // --- Ashfall Crag: a closed rock mass (top, brink, faces down past the basin floor), mossy on top, dark and wet under the falls.
  {
    const rock = new Facets();
    const NPHI = 56;
    const TOP = [0, 0.3, 0.55, 0.75, 0.9, 1];
    const DOWN = [0, 0.02, 0.06, 0.13, 0.22, 0.34, 0.48, 0.63, 0.78, 0.9, 1];
    const ring: P3[][] = [];
    const tint: string[][] = [];
    for (let j = 0; j < NPHI; j += 1) {
      const phi = (j / NPHI) * Math.PI * 2 - Math.PI;
      const e = K.edge(phi);
      const rim = K.wallR(phi, e);
      const col: P3[] = [];
      const cs: string[] = [];
      for (const t of TOP) {
        const rho = rim * t;
        col.push(at(phi, rho, t === 1 ? e : K.top(rho, phi)));
        cs.push(t < 0.85 && K.top(rho, phi) > lipY + 0.5 ? (K.nz(j * 0.7, t * 3) > 0 ? "#5d7a40" : "#668344") : STRATA[1]);
      }
      for (let k = 1; k < DOWN.length; k += 1) {
        const y = e - (e - K.yBot) * DOWN[k];
        col.push(at(phi, K.wallR(phi, y), y));
        const wet = K.chute(phi) > 0.4;
        // Strata: bands by height, wavering round the crag; dark and wet under the falls.
        const band = Math.floor((y + 1.6 * K.nz(phi * 2, 0.7) + 400) / 2.4) % STRATA.length;
        cs.push(wet ? (k % 2 ? "#3d3936" : "#46413d") : STRATA[band]);
      }
      ring.push(col);
      tint.push(cs);
    }
    // Faces turned outward (and up on the top).
    const quad = (a: P3, b: P3, c: P3, d: P3, hex: string, ox: number, oy: number, oz: number) => {
      const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
      const vx = d.x - a.x, vy = d.y - a.y, vz = d.z - a.z;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz2 = ux * vy - uy * vx;
      if (nx * ox + ny * oy + nz2 * oz < 0) rock.quad(a, d, c, b, hex);
      else rock.quad(a, b, c, d, hex);
    };
    const n = TOP.length + DOWN.length - 1;
    for (let j = 0; j < NPHI; j += 1) {
      const j1 = (j + 1) % NPHI;
      for (let k = 0; k + 1 < n; k += 1) {
        const a = ring[j][k];
        const b = ring[j1][k];
        const c = ring[j1][k + 1];
        const d = ring[j][k + 1];
        const onTop = k + 1 < TOP.length;
        const ox = onTop ? 0 : (a.x + b.x) / 2 - K.C.x;
        const oz = onTop ? 0 : (a.z + b.z) / 2 - K.C.z;
        quad(a, b, c, d, tint[j][k + 1], ox, onTop ? 1 : 0, oz);
      }
    }
    yield;
    const rm = new THREE.Mesh(yield* rock.geometrySteps(), bakedMaterial());
    rm.castShadow = true;
    rm.receiveShadow = true;
    rm.name = "force-rock";
    root.add(rm);
  }
  yield* pace.tick();

  // --- Boulders round the pool's shore and in the outflow (none in front of the falls, none on the crag).
  {
    const b = new Builder();
    const boulder = (x: number, z: number, r: number, k: number) => {
      const g = new THREE.IcosahedronGeometry(r, 0);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i += 1) p.setXYZ(i, p.getX(i) * (0.85 + hashN(k, i) * 0.25), p.getY(i) * (0.6 + hashN(i, k) * 0.15), p.getZ(i) * (0.85 + hashN(k + 3, i) * 0.25));
      g.computeVertexNormals();
      g.rotateY(k * 1.3);
      g.translate(x, Math.max(H(x, z), P.y - 0.6) + r * 0.15, z);
      b.vc(paint(g, ASH.rock[k % ASH.rock.length]));
    };
    for (let k = 0; k < 12; k += 1) {
      const a = (k / 12) * Math.PI * 2 + hashN(k, 2) * 0.3;
      const rr = FORCE.poolR - 0.8 + hashN(k, 3) * 0.8;
      const x = P.x + Math.cos(a) * rr;
      const z = P.z + Math.sin(a) * rr;
      if (feet.some((f) => Math.hypot(x - f.x, z - f.z) < 6)) continue;
      if (Math.hypot(x - K.C.x, z - K.C.z) < R + 1.5) continue;
      // Not under the road (the bridge spans the outflow).
      if (world.traffic.edgeDistance(x, z, 10) < 1.5) continue;
      boulder(x, z, 0.9 + (hashN(k, 4) + 1) * 0.6, k);
    }
    yield;
    yield* b.buildSteps(root);
  }

  // --- Mist boiling up off both feet, drifting over the pool and the road.
  const c = forceCrossing();
  if (c) {
    for (const f of feet) {
      let mx = c.x - f.x;
      let mz = c.z - f.z;
      const ml = Math.hypot(mx, mz) || 1;
      mx /= ml;
      mz /= ml;
      root.add(mistPoints({ x: f.x + mx * 1.2, y: P.y + 0.3, z: f.z + mz * 1.2 }, [mx, mz], F.road + 3 - P.y, ml + 8, 260));
    }
  }
  yield* keepOutSteps([
    { x: K.C.x, z: K.C.z, r: R + 2 },
    { x: P.x, z: P.z, r: FORCE.poolR + 2 },
  ]);

  // --- Wet road under the spray: a dark translucent sheen across the carriageway, fading out either side.
  const br = forceBridge(world);
  if (br && c) {
    const L = br.e.line;
    const half = br.e.style.half + 0.25;
    // Nearest sample to the crossing.
    let ic = 0;
    let best = Infinity;
    for (let i = 0; i < L.count; i += 1) {
      const d = (L.xs[i] - c.x) ** 2 + (L.zs[i] - c.z) ** 2;
      if (d < best) {
        best = d;
        ic = i;
      }
    }
    const reach = Math.round(34 / L.step);
    const pos: number[] = [];
    const cl: number[] = [];
    const idx: number[] = [];
    let row = 0;
    for (let i = Math.max(0, ic - reach); i <= Math.min(L.count - 1, ic + reach); i += 1) {
      const s = Math.abs(i - ic) * L.step;
      const a = 0.34 * (1 - Math.min(1, Math.max(0, (s - 8) / 26)) ** 2);
      const bank = br.e.bank?.[i] ?? 0;
      for (const u of [-1, -0.5, 0, 0.5, 1]) {
        const w = u * half;
        // Right of travel: (−tz, tx).
        pos.push(L.xs[i] - L.tzs[i] * w, L.ys[i] + 0.045 + bank * w, L.zs[i] + L.txs[i] * w);
        const edge = 1 - Math.abs(u) * 0.35;
        cl.push(1, 1, 1, a * edge);
      }
      if (row > 0) {
        const A = (row - 1) * 5;
        const B = row * 5;
        for (let k = 0; k < 4; k += 1) idx.push(A + k, A + k + 1, B + k, A + k + 1, B + k + 1, B + k);
      }
      row += 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(cl, 4));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.MeshBasicMaterial({ color: "#16222c", vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide });
    m.userData.outlineParameters = { thickness: 0, visible: false };
    const wet = new THREE.Mesh(g, m);
    wet.name = "force-wet-road";
    wet.renderOrder = 1;
    root.add(wet);
  }
  return kitOf(root, (t) => tickRiverTime(t));
}

/** The Force and the bridge over its gorge (stone, replacing the generic deck). */
export function ashcrownForceFactories(world: World): MainlandKitFactory[] {
  const W = ashcrownWater(mainlandPadded);
  const P = W.force.pool;
  const out: MainlandKitFactory[] = [{ id: "ashcrown-force", at: { x: P.x, z: P.z }, reach: 40, view: 1300, build: (ctx) => forceSteps(ctx, world) }];
  const br = forceBridge(world);
  if (br) {
    const { e, s0, s1, k } = br;
    const L = e.line;
    const i0 = Math.max(0, Math.round(s0 / L.step));
    const i1 = Math.min(L.count - 1, Math.round(s1 / L.step));
    const im = (i0 + i1) >> 1;
    out.push({
      id: "ashcrown-force-bridge",
      at: { x: L.xs[im], z: L.zs[im] },
      reach: (s1 - s0) / 2 + 20,
      view: 1300,
      hides: [bridgeName(e.id, k)],
      build: (ctx) => {
        const n = i1 - i0 + 1;
        const sub = (a: ArrayLike<number>) => Float32Array.from({ length: n }, (_, k) => a[i0 + k]);
        return ravineArchSteps(ctx, { xs: sub(L.xs), ys: sub(L.ys), zs: sub(L.zs), count: n, step: L.step }, e.style.half, "ashcrown-force-bridge");
      },
    });
  }
  return out;
}
