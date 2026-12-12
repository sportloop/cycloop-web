import * as THREE from "three";
import { createRng } from "../../../core/math";
import { SHIRTS_COMMON, dressSpectator } from "../../event/crowd";
import { CROWD_UNIFORMS, CrowdAnim, folkMaterials } from "../../event/people";
import { Item, personGeometry } from "../../event/person";
import { at, mergeParts, paint, textGeometry, type Geo } from "../../props/countryside-geo";
import { pbox, pcyl, rbox, withSway } from "../../props/kit";
import { setOutline, toonGradient, toonMaterial } from "../../toon";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { Sink, canvasTexture, finishBuild, fitFont, nightPool, tickPlateau, trs, type Vec2, type Vec3 } from "./common";

/**
 * Port Cadence velodrome — the city finish. An outdoor concrete oval
 * (≈ 394 m, 9 m wide) banked 12° on the straights and 32° in the turns, with
 * the blue côte d'azur, black / red / blue lines and a checkered finish line;
 * a seating bowl all round (benches in team-colour blocks, ~3k seated fans),
 * a roofed main stand with a press box on the home straight, a finish
 * gantry with banner + clock, four floodlight masts (lit at night) and an
 * entrance tunnel through the stands from the city road onto the back
 * straight.
 *
 * Riding direction is anticlockwise seen from above (riders turn left): the
 * infield is on the riders' left. Track data is exposed for physics:
 * `track.centreline[i]` (1 m spacing, closed), `track.banking[i]` (radians,
 * outer edge up), `track.outward[i]` (unit XZ, towards the outside), so the
 * surface height at lateral offset `o` (m, + = outward) is
 * `centreline[i].y + o · tan(banking[i])` for |o| ≤ width / 2.
 *
 * Draw calls: static VC, track, crowd (6 chunks), gantry banner, roof cloth,
 * floodlight glow, night pools (≤ 14).
 */

export type StadiumSpec = {
  /** Oval centre (world XZ). Terrain should be flat around it (r ≈ 110 m). */
  centre: Vec2;
  /** Direction of travel on the home straight (yaw, atan2(dx, dz)). The main stand is on the right of it. */
  heading: number;
  /**
   * Optional closed track centreline (world XZ, riding order, anticlockwise).
   * Default: straights 90 m + turns of radius 34 m.
   */
  trackPath?: PathXZ;
  /** Where the city road arrives (the tunnel opens on the side facing it). Default: behind the back straight. */
  entranceFrom?: Vec2;
  /**
   * Explicit tunnels through the stands: track points (world XZ, nearest
   * centreline sample) where each tunnel meets the outer edge. Overrides
   * `entranceFrom`; the first is `entrance`. (Port Cadence: in + out tunnels
   * on the back straight for the rideable velodrome loop.)
   */
  tunnels?: Vec2[];
  /** Seat occupancy 0..1. Default 0.34. */
  crowd?: number;
  /** Banner text. Default "PORT CADENCE". */
  name?: string;
  /**
   * Drawn road surface height at a point (null off the roads). The tunnel
   * floor is kept just under it where a road runs through, so the floor ramp
   * doesn't stand proud of the road that rides it.
   */
  roadY?: (x: number, z: number) => number | null;
};

export type VelodromeTrack = {
  /** Closed centreline, 1 m spacing, y = surface height on the centreline. */
  centreline: Vec3[];
  /** Banking (radians) per sample, outer edge higher. */
  banking: number[];
  /** Unit outward direction (XZ) per sample. */
  outward: Vec2[];
  /** Riding width (m). */
  width: number;
  /** Lap length (m). */
  length: number;
  /** Sample index of the finish line (home straight). */
  finishIndex: number;
};

export type StadiumBuild = KitBuild & {
  track: VelodromeTrack;
  /** Entrance tunnel centreline from the outside (ground) to the track's outer edge on the back straight. */
  entrance: { outside: Vec3; inside: Vec3; path: Vec3[]; trackIndex: number };
  /** Floodlight head positions (for the night light field). */
  floodlights: Vec3[];
  /** Overall footprint. */
  footprint: { x: number; z: number; r: number };
};

const WIDTH = 9;
const BANK_STRAIGHT = THREE.MathUtils.degToRad(12);
const BANK_TURN = THREE.MathUtils.degToRad(32);
const ROWS = 12;
const ROW_D = 0.85;
const ROW_H = 0.45;
const WALL = 1.1;

/** Default oval: straights `ls` + semicircles radius `r`, anticlockwise from the finish (mid home straight). */
function defaultOval(c: Vec2, heading: number, ls = 90, r = 34): { x: number; z: number }[] {
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  // Right of travel (codebase convention).
  const rx = -fz;
  const rz = fx;
  const pts: { x: number; z: number }[] = [];
  const L = 2 * ls + 2 * Math.PI * r;
  for (let s = 0; s < L; s += 1) {
    let u: number;
    let v: number;
    // Local frame: u along heading, v to the right. Home straight at v = +r, travelling +u; turns centred at u = ±ls/2.
    let t = (s + ls / 2) % L; // start at the middle of the home straight
    if (t < ls) {
      u = -ls / 2 + t;
      v = r;
    } else if ((t -= ls) < Math.PI * r) {
      const a = t / r; // turning left: centre at (ls/2, 0)
      u = ls / 2 + Math.sin(a) * r;
      v = Math.cos(a) * r;
    } else if ((t -= Math.PI * r) < ls) {
      u = ls / 2 - t;
      v = -r;
    } else {
      t -= ls;
      const a = t / r;
      u = -ls / 2 - Math.sin(a) * r;
      v = -Math.cos(a) * r;
    }
    pts.push({ x: c.x + fx * u + rx * v, z: c.z + fz * u + rz * v });
  }
  return pts;
}

function resampleClosed(path: PathXZ, step = 1) {
  const pts = path.map((p) => ({ x: p.x, z: p.z }));
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i % pts.length];
    cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const L = cum[cum.length - 1];
  const n = Math.round(L / step);
  const out: { x: number; z: number }[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const s = (k / n) * L;
    while (cum[j + 1] < s) j++;
    const a = pts[j];
    const b = pts[(j + 1) % pts.length];
    const t = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  }
  return out;
}

/** Banner texture for the finish gantry. */
function bannerTexture(name: string) {
  return canvasTexture(1024, 160, (g) => {
    const grad = g.createLinearGradient(0, 0, 1024, 0);
    grad.addColorStop(0, "#d8392f");
    grad.addColorStop(0.5, "#f08a2c");
    grad.addColorStop(1, "#d8392f");
    g.fillStyle = grad;
    g.fillRect(0, 0, 1024, 160);
    // Checker bands top and bottom.
    for (let x = 0; x < 1024; x += 20) {
      for (const y of [0, 140]) {
        g.fillStyle = (x / 20 + y / 20) % 2 ? "#1d1b20" : "#ffffff";
        g.fillRect(x, y, 20, 20);
      }
    }
    g.fillStyle = "#ffffff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    fitFont(g, `${name.toUpperCase()} · FINISH`, 960, 92, 900);
    g.lineWidth = 8;
    g.strokeStyle = "#1d1b20";
    g.strokeText(`${name.toUpperCase()} · FINISH`, 512, 82);
    g.fillText(`${name.toUpperCase()} · FINISH`, 512, 82);
  });
}

export function buildStadium(ctx: SiteContext, spec: StadiumSpec): StadiumBuild {
  const { heightAt } = ctx;
  const rng = createRng(ctx.seed);
  const C = spec.centre;
  const y0 = heightAt(C.x, C.z);
  const root = new THREE.Group();
  root.name = "stadium";
  const sink = new Sink();
  const raw = spec.trackPath ? resampleClosed(spec.trackPath, 1) : defaultOval(C, spec.heading);
  const n = raw.length;

  // --- Track frames: tangent, outward normal, curvature → banking.
  const cx = raw.reduce((a, p) => a + p.x, 0) / n;
  const cz = raw.reduce((a, p) => a + p.z, 0) / n;
  const tang = raw.map((_, i) => {
    const a = raw[(i - 1 + n) % n];
    const b = raw[(i + 1) % n];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { x: (b.x - a.x) / l, z: (b.z - a.z) / l };
  });
  // Outward = right of travel or left; pick the one pointing away from the centroid on average.
  let sgn = 0;
  raw.forEach((p, i) => (sgn += (-tang[i].z * (p.x - cx) + tang[i].x * (p.z - cz)) > 0 ? 1 : -1));
  const os = sgn >= 0 ? 1 : -1;
  const outward = tang.map((t) => ({ x: -t.z * os, z: t.x * os }));
  const curv = raw.map((_, i) => {
    const a = tang[(i - 3 + n) % n];
    const b = tang[(i + 3) % n];
    return Math.abs(a.x * b.z - a.z * b.x) / 6;
  });
  const kMax = Math.max(...curv, 1e-4);
  const smoothK = curv.map((_, i) => {
    let s = 0;
    for (let d = -14; d <= 14; d++) s += curv[(i + d + n) % n];
    return s / 29;
  });
  const banking = smoothK.map((k) => BANK_STRAIGHT + (BANK_TURN - BANK_STRAIGHT) * THREE.MathUtils.clamp(k / (kMax * 0.9), 0, 1));
  const tanB = banking.map((b) => Math.tan(b));
  const innerY = y0 + 0.3;
  const centreline: Vec3[] = raw.map((p, i) => ({ x: p.x, y: innerY + (WIDTH / 2) * tanB[i], z: p.z }));
  const lap = n;
  // Finish: middle of the home straight (sample 0 for the default oval; else the lowest-curvature sample).
  let finishIndex = 0;
  if (spec.trackPath) {
    let best = Infinity;
    smoothK.forEach((k, i) => {
      if (k < best) {
        best = k;
        finishIndex = i;
      }
    });
  }
  const at3 = (i: number, o: number, dy = 0) => {
    const p = raw[(i + n) % n];
    const w = outward[(i + n) % n];
    const ii = (i + n) % n;
    return new THREE.Vector3(p.x + w.x * o, centreline[ii].y + o * tanB[ii] + dy, p.z + w.z * o);
  };

  // --- Entrance tunnel: through the stand where it faces `entranceFrom` most directly (default: mid back
  // straight), kept clear of the finish straight's main stand (±45 m).
  let tunnelIdx = (finishIndex + Math.round(lap / 2)) % lap;
  if (spec.entranceFrom) {
    let best = -Infinity;
    for (let i = 0; i < n; i++) {
      let df = Math.abs(i - finishIndex);
      df = Math.min(df, lap - df);
      if (df < 45) continue;
      const w = outward[i];
      const dx = spec.entranceFrom.x - raw[i].x;
      const dz = spec.entranceFrom.z - raw[i].z;
      const score = (dx * w.x + dz * w.z) / (Math.hypot(dx, dz) || 1);
      if (score > best + 1e-6) {
        best = score;
        tunnelIdx = i;
      }
    }
  }
  const tunnelIdxs = spec.tunnels?.length
    ? spec.tunnels.map((t) => {
        let bi = 0;
        let bd = Infinity;
        raw.forEach((p, i) => {
          const d = (p.x - t.x) ** 2 + (p.z - t.z) ** 2;
          if (d < bd) {
            bd = d;
            bi = i;
          }
        });
        return bi;
      })
    : [tunnelIdx];
  tunnelIdx = tunnelIdxs[0];
  const TUN_W = 7;
  const TUN_H = 3.6;
  /** Tunnel (track index) the stand segment i → j at outward offset o cuts into, or -1. */
  const tunnelAt = (i: number, j: number, o: number) => {
    for (const t of tunnelIdxs) if (inOneTunnel(t, i, j, o)) return t;
    return -1;
  };
  const inTunnel = (i: number, j: number, o: number) => tunnelAt(i, j, o) >= 0;
  /** Does the stand segment i → j at outward offset o cut into tunnel `ti` (metric test, so turns work too)? */
  const inOneTunnel = (ti: number, i: number, j: number, o: number) => {
    const b = raw[ti];
    const tw = outward[ti];
    const lat = (k: number) => {
      const x = raw[k].x + outward[k].x * o - b.x;
      const z = raw[k].z + outward[k].z * o - b.z;
      return { l: -x * tw.z + z * tw.x, f: x * tw.x + z * tw.z };
    };
    const a = lat(i);
    const c = lat(j);
    if (a.f < 0 && c.f < 0) return false;
    const lim = TUN_W / 2 + 0.3;
    return Math.abs(a.l) < lim || Math.abs(c.l) < lim || a.l * c.l < 0;
  };

  // --- Track surface (own material: no ink, night-lit).
  const tPos: number[] = [];
  const tCol: number[] = [];
  const lines: [number, string][] = [
    [-WIDTH / 2 - 4.2, "#a9a6a0"], // safety zone
    [-WIDTH / 2 - 1.8, "#a9a6a0"],
    [-WIDTH / 2 - 1.8, "#3a86c8"], // côte d'azur
    [-WIDTH / 2, "#3a86c8"],
    [-WIDTH / 2, "#d9d6cf"],
    [-WIDTH / 2 + 0.15, "#d9d6cf"],
    [-WIDTH / 2 + 0.15, "#1d1b20"], // measurement line
    [-WIDTH / 2 + 0.2, "#1d1b20"],
    [-WIDTH / 2 + 0.2, "#d9d6cf"],
    [-WIDTH / 2 + 0.85, "#d9d6cf"],
    [-WIDTH / 2 + 0.85, "#d8392f"], // sprinters' line
    [-WIDTH / 2 + 0.9, "#d8392f"],
    [-WIDTH / 2 + 0.9, "#d9d6cf"],
    [-WIDTH / 2 + WIDTH / 3, "#d9d6cf"],
    [-WIDTH / 2 + WIDTH / 3, "#2f6fd0"], // stayers' line
    [-WIDTH / 2 + WIDTH / 3 + 0.05, "#2f6fd0"],
    [-WIDTH / 2 + WIDTH / 3 + 0.05, "#d9d6cf"],
    [WIDTH / 2, "#cfccc5"],
  ];
  const surfY = (i: number, o: number) => {
    const ii = (i + n) % n;
    if (o < -WIDTH / 2) return o < -WIDTH / 2 - 1.8 ? y0 + 0.15 : innerY - 0.15 * ((-WIDTH / 2 - o) / 1.8);
    return centreline[ii].y + o * tanB[ii];
  };
  const col = new THREE.Color();
  const checker = (i: number) => {
    let d = i - finishIndex;
    d = ((d % lap) + lap) % lap;
    return d === 0 || d === lap - 1;
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    for (let k = 0; k + 1 < lines.length; k++) {
      const [o0, c0] = lines[k];
      const [o1] = lines[k + 1];
      if (o1 - o0 < 1e-4) continue;
      const P = (ii: number, o: number) => {
        const p = raw[ii];
        const w = outward[ii];
        return [p.x + w.x * o, surfY(ii, o), p.z + w.z * o];
      };
      const q = [P(i, o0), P(i, o1), P(j, o1), P(j, o0)];
      const fin = checker(i) && o0 >= -WIDTH / 2;
      for (const v of [0, 2, 1, 0, 3, 2]) {
        tPos.push(...q[v]);
        if (fin) {
          const cell = Math.floor((q[v][0] * 0 + (o0 + 10) * 2)) + (v >= 2 ? 1 : 0);
          col.set(cell % 2 ? "#1d1b20" : "#ffffff");
        } else col.set(c0);
        tCol.push(col.r, col.g, col.b);
      }
    }
  }
  const trackG = new THREE.BufferGeometry();
  trackG.setAttribute("position", new THREE.Float32BufferAttribute(tPos, 3));
  trackG.setAttribute("color", new THREE.Float32BufferAttribute(tCol, 3));
  trackG.computeVertexNormals();
  if ((trackG.attributes.normal as THREE.BufferAttribute).getY(0) < 0) {
    const a = trackG.attributes.position.array as Float32Array;
    const c = trackG.attributes.color.array as Float32Array;
    for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) {
      [a[i + 3 + k], a[i + 6 + k]] = [a[i + 6 + k], a[i + 3 + k]];
      [c[i + 3 + k], c[i + 6 + k]] = [c[i + 6 + k], c[i + 3 + k]];
    }
    trackG.computeVertexNormals();
  }
  const trackMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() });
  setOutline(trackMat, { thickness: 0 });
  trackMat.userData.nightLit = true;
  trackMat.userData.wetSurface = true;
  const trackMesh = new THREE.Mesh(trackG, trackMat);
  trackMesh.receiveShadow = true;
  trackMesh.name = "velodrome-track";
  root.add(trackMesh);
  // Finish line: proper checks across the track (thin VC slab on top).
  for (let k = 0; k < 18; k++) {
    const o = -WIDTH / 2 + (k + 0.5) * (WIDTH / 18);
    for (const r of [0, 1]) {
      const p = at3(finishIndex, o, 0.012);
      const t = tang[finishIndex];
      sink.vc(paint(new THREE.BoxGeometry(WIDTH / 18, 0.02, 0.5), (k + r) % 2 ? "#1d1b20" : "#ffffff"), trs(p.x + t.x * (r - 0.5) * 0.5, p.y, p.z + t.z * (r - 0.5) * 0.5, Math.atan2(t.x, t.z), 0, -banking[finishIndex] * Math.sign(outward[finishIndex].x * -t.z + outward[finishIndex].z * t.x || 1)));
    }
  }

  // --- Infield: grass disc + apron, team area.
  {
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < n; i += 2) ring.push(at3(i, -WIDTH / 2 - 4.2));
    const pos: number[] = [];
    const ccol: number[] = [];
    const g1 = new THREE.Color("#7fcf4f");
    const g2 = new THREE.Color("#8ad65a");
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      pos.push(cx, y0 + 0.14, cz, a.x, y0 + 0.14, a.z, b.x, y0 + 0.14, b.z);
      const c = Math.floor(i / 6) % 2 ? g1 : g2;
      for (let k = 0; k < 3; k++) ccol.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(ccol, 3));
    g.computeVertexNormals();
    if ((g.attributes.normal as THREE.BufferAttribute).getY(0) < 0) {
      const a = g.attributes.position.array as Float32Array;
      for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) [a[i + 3 + k], a[i + 6 + k]] = [a[i + 6 + k], a[i + 3 + k]];
      g.computeVertexNormals();
    }
    sink.vc(g);
    // Team gazebos + podium on the infield near the finish.
    const f = raw[finishIndex];
    const w = outward[finishIndex];
    const t = tang[finishIndex];
    for (let k = 0; k < 4; k++) {
      const u = -24 + k * 12;
      const x = f.x - w.x * 17 + t.x * u;
      const z = f.z - w.z * 17 + t.z * u;
      const colours = ["#e2483d", "#26406e", "#f6c945", "#2aa69a"];
      const m = trs(x, y0 + 0.14, z, Math.atan2(t.x, t.z));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) sink.vc(pcyl(0.05, 0.05, 2.5, "#c7ccd6", sx * 1.9, 0, sz * 1.9, 4), m);
      sink.vc(paint(at(new THREE.ConeGeometry(2.9, 1.1, 4).rotateY(Math.PI / 4), 0, 3.05, 0), colours[k]), m);
      sink.vc(pbox(1.6, 0.8, 0.6, "#f6f4ee", 0, 0, 0), m);
    }
    const pm = trs(f.x - w.x * 9.5 + t.x * 14, y0 + 0.14, f.z - w.z * 9.5 + t.z * 14, Math.atan2(-w.x, -w.z) + Math.PI);
    sink.vc(mergeParts([pbox(1.5, 1.0, 1.4, "#f6c945", 0, 0, 0), pbox(1.5, 0.7, 1.4, "#c7ccd6", -1.5, 0, 0), pbox(1.5, 0.45, 1.4, "#c27a3e", 1.5, 0, 0), pbox(6, 0.1, 2.4, "#26406e", 0, -0.02, 0)]), pm);
  }

  // --- Outer wall with advertising boards, seating bowl, back wall.
  const ADS = ["#e2483d", "#26406e", "#f6c945", "#2aa69a", "#f6f4ee", "#9a6fd8", "#f08a2b"];
  const SEATS = ["#2f6fd0", "#2f6fd0", "#f6c945", "#e2483d", "#2f6fd0", "#f6f4ee"];
  const stand: number[] = [];
  const standCol: number[] = [];
  const pushQ = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, hex: string) => {
    col.set(hex);
    for (const v of [a, b, c, a, c, d]) {
      stand.push(v.x, v.y, v.z);
      standCol.push(col.r, col.g, col.b);
    }
  };
  const STEP = 2;
  const oOut = WIDTH / 2;
  const rowO = (r: number) => oOut + 0.35 + r * ROW_D;
  const top = (i: number) => surfY(i, oOut) + WALL;
  const rowY = (i: number, r: number) => top(i) + 0.15 + r * ROW_H;
  const backO = rowO(ROWS) + 0.3;
  const seats: { x: number; y: number; z: number; yaw: number; front: boolean; chunk: number }[] = [];
  const nChunks = 6;
  for (let i = 0; i < n; i += STEP) {
    const j = (i + STEP) % n;
    const adHex = ADS[Math.floor(i / 8) % ADS.length];
    const A = (ii: number, o: number, y: number) => {
      const p = raw[ii];
      const w = outward[ii];
      return new THREE.Vector3(p.x + w.x * o, y, p.z + w.z * o);
    };
    // Safety wall (inner face) with ad boards; gap at the tunnel.
    if (!inTunnel(i, j, oOut)) {
      pushQ(A(i, oOut, surfY(i, oOut)), A(j, oOut, surfY(j, oOut)), A(j, oOut, top(j)), A(i, oOut, top(i)), "#e9e6df");
      pushQ(A(i, oOut - 0.02, surfY(i, oOut) + 0.15), A(j, oOut - 0.02, surfY(j, oOut) + 0.15), A(j, oOut - 0.02, top(j) - 0.12), A(i, oOut - 0.02, top(i) - 0.12), adHex);
      pushQ(A(i, oOut, top(i)), A(j, oOut, top(j)), A(j, rowO(0), top(j)), A(i, rowO(0), top(i)), "#c9c6bd");
    }
    // Rows: tread + riser (+ bench) — the lower rows give way to the tunnel.
    for (let r = 0; r < ROWS; r++) {
      const ya = rowY(i, r);
      const yb = rowY(j, r);
      const o0 = rowO(r);
      const o1 = rowO(r + 1);
      const cut = inTunnel(i, j, o0) || inTunnel(i, j, o1);
      if (cut && ya < top(i) + TUN_H + 0.4) continue;
      pushQ(A(i, o0, (r ? rowY(i, r - 1) : top(i))), A(j, o0, (r ? rowY(j, r - 1) : top(j))), A(j, o0, yb), A(i, o0, ya), "#bdb9b0"); // riser
      pushQ(A(i, o0, ya), A(j, o0, yb), A(j, o1, yb), A(i, o1, ya), "#d9d6cf"); // tread
      // Bench (seat colour blocks by section).
      const seatHex = SEATS[Math.floor(i / 24) % SEATS.length];
      const sb = o1 - 0.32;
      pushQ(A(i, sb - 0.3, ya + 0.42), A(j, sb - 0.3, yb + 0.42), A(j, sb + 0.05, yb + 0.42), A(i, sb + 0.05, ya + 0.42), seatHex);
      pushQ(A(i, sb - 0.3, ya), A(j, sb - 0.3, yb), A(j, sb - 0.3, yb + 0.42), A(i, sb - 0.3, ya + 0.42), seatHex);
      // Seats for spectators (0.75 m apart).
      if (!cut) {
        for (let k = 0; k < STEP / 0.75; k++) {
          if (rng() > (spec.crowd ?? 0.34) * (r < 4 ? 1.2 : 0.9)) continue;
          const t = (k + 0.5) / (STEP / 0.75);
          const p = A(i, sb - 0.12, 0).lerp(A(j, sb - 0.12, 0), t);
          const w = outward[i];
          seats.push({ x: p.x, y: ya + (yb - ya) * t, z: p.z, yaw: Math.atan2(-w.x, -w.z), front: r < 2, chunk: Math.floor((i / n) * nChunks) });
        }
      }
    }
    // Top rail, back wall down to the ground (pilasters every 8 m).
    const yt = rowY(i, ROWS - 1);
    const ytb = rowY(j, ROWS - 1);
    pushQ(A(i, rowO(ROWS), yt), A(j, rowO(ROWS), ytb), A(j, backO, ytb), A(i, backO, yt), "#c9c6bd");
    pushQ(A(i, backO, yt), A(j, backO, ytb), A(j, backO, ytb + 1.1), A(i, backO, yt + 1.1), "#e9e6df");
    const gi = Math.min(y0, heightAt(A(i, backO, 0).x, A(i, backO, 0).z)) - 0.5;
    const gj = Math.min(y0, heightAt(A(j, backO, 0).x, A(j, backO, 0).z)) - 0.5;
    const backHex = Math.floor(i / 8) % 2 ? "#d9d3c4" : "#e6e0d1";
    if (inTunnel(i, j, backO)) {
      // Lintel over the tunnel mouth (portal height from that tunnel's own floor).
      const tt = tunnelAt(i, j, backO);
      pushQ(A(i, backO, gi + TUN_H + top(tt) - y0), A(j, backO, gj + TUN_H + top(tt) - y0), A(j, backO, ytb), A(i, backO, yt), backHex);
    } else pushQ(A(j, backO, gj), A(i, backO, gi), A(i, backO, yt), A(j, backO, ytb), backHex);
    // (The wall stops under the top rail's band: the two in one plane, double-sided, would z-fight.)
  }
  {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(stand, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(standCol, 3));
    g.computeVertexNormals();
    const mat = toonMaterial({ vertexColors: true, side: THREE.DoubleSide });
    void mat;
    sink.add(g, standMaterial());
  }

  // --- Tunnel: floor ramp from outside ground to the track's outer edge, walls, portal.
  const tPaths: Vec3[][] = [];
  for (const tunnelIdx of tunnelIdxs) {
    const tPath: Vec3[] = [];
    tPaths.push(tPath);
    const w = outward[tunnelIdx];
    const t = tang[tunnelIdx];
    const p = raw[tunnelIdx];
    const yaw = Math.atan2(w.x, w.z);
    const edgeY = surfY(tunnelIdx, oOut);
    const len = backO - oOut + 14;
    for (let d = 0; d <= len; d += 2) {
      const o = oOut + d;
      let y = d < 4 ? edgeY : THREE.MathUtils.lerp(edgeY, y0 + 0.1, THREE.MathUtils.clamp((d - 4) / (len - 8), 0, 1));
      const x = p.x + w.x * o;
      const z = p.z + w.z * o;
      const ry = spec.roadY?.(x, z);
      if (ry != null) y = Math.min(y, ry - 0.03);
      tPath.push({ x, y, z });
    }
    tPath.reverse(); // outside → track
    for (let k = 0; k + 1 < tPath.length; k++) {
      const a = tPath[k];
      const b = tPath[k + 1];
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const pitch = Math.atan2(b.y - a.y, L);
      const m = trs((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, yaw + Math.PI, -pitch);
      sink.vc(pbox(TUN_W, 0.3, L + 0.05, "#8f8c86", 0, -0.3, 0), m);
      sink.vc(pbox(TUN_W - 1.6, 0.02, L + 0.05, "#5d6475", 0, 0, 0), m);
      const inside = Math.hypot(a.x - p.x, a.z - p.z) < backO + 0.5;
      if (inside) {
        for (const s of [-1, 1]) sink.vc(pbox(0.4, TUN_H + 0.4, L + 0.05, "#bdb9b0", s * (TUN_W / 2 + 0.2), -0.3, 0), m);
        sink.vc(pbox(TUN_W + 0.8, 0.4, L + 0.05, "#bdb9b0", 0, TUN_H, 0), m);
      }
    }
    // Portal frame + sign on the outside face.
    const pp = new THREE.Vector3(p.x + w.x * (backO + 0.15), 0, p.z + w.z * (backO + 0.15));
    const py = Math.min(y0, heightAt(pp.x, pp.z));
    const pm = trs(pp.x, py, pp.z, yaw);
    void t;
    sink.vc(mergeParts([pbox(TUN_W + 5.4, 0.8, 0.5, "#26406e", 0, TUN_H + top(tunnelIdx) - y0 + 0.1, 0), ...[-1, 1].map((s) => pbox(2.7, TUN_H + top(tunnelIdx) - y0 + 0.1, 0.5, "#26406e", s * (TUN_W / 2 + 1.35), 0, 0)), at(textGeometry("VELODROME", 0.5, "#f6c945", 0.5), 0, TUN_H + top(tunnelIdx) - y0 + 0.25, 0.26)]), pm);
    // Where a road runs out of the tunnel the pool is a smaller one lying on it
    // (the pool's centre-to-rim triangles would otherwise span the road's cutting).
    const cx = pp.x + w.x * 5;
    const cz = pp.z + w.z * 5;
    const onRoad = spec.roadY?.(cx, cz) != null;
    const poolY = (x: number, z: number) => Math.min(heightAt(x, z), spec.roadY?.(x, z) ?? Infinity);
    sink.night(nightPool(cx, py, cz, onRoad ? 3.2 : 7, "#7a5a2c", 0.1, onRoad ? poolY : heightAt));
  }
  const tPath = tPaths[0];
  const entrance = { outside: tPath[0], inside: tPath[tPath.length - 1], path: tPath, trackIndex: tunnelIdx };

  // --- Main stand roof + press box over the home straight.
  {
    const span = 70;
    const half = Math.round(span / 2);
    const roofParts: Geo[] = [];
    for (let d = -half; d <= half; d += 10) {
      const i = (finishIndex + d + n) % n;
      const base = at3(i, backO + 0.6, 0);
      const yt = rowY(i, ROWS - 1) + 1.1;
      const w = outward[i];
      const yaw = Math.atan2(w.x, w.z);
      const m = trs(base.x, Math.min(y0, heightAt(base.x, base.z)) - 0.2, base.z, yaw);
      roofParts.push(pbox(0.5, yt - y0 + 6.4, 0.5, "#e9e6df", 0, 0, 0).applyMatrix4(m));
      // Cantilever truss arm over the seats.
      const arm = new THREE.BoxGeometry(0.35, 0.5, ROWS * ROW_D + 3);
      arm.translate(0, 0, -(ROWS * ROW_D + 3) / 2);
      arm.rotateX(-0.12);
      roofParts.push(paint(arm, "#e9e6df").applyMatrix4(trs(0, yt - y0 + 6.2, 0).premultiply(m)));
    }
    sink.vc(mergeParts(roofParts));
    // Roof membrane: segments following the stand (double-sided cloth, static).
    const memb: number[] = [];
    const mcol: number[] = [];
    for (let d = -half; d < half; d += 2) {
      const i = (finishIndex + d + n) % n;
      const j = (i + 2) % n;
      const q = [i, j].map((ii) => {
        const yt = rowY(ii, ROWS - 1) + 1.1 + 6.3;
        return [at3(ii, backO + 0.6, 0).setY(yt), at3(ii, oOut + 1.0, 0).setY(yt - (ROWS * ROW_D + 3) * 0.12 + 0.3)];
      });
      const c = new THREE.Color(Math.floor(d / 6) % 2 ? "#f6f4ee" : "#e2483d");
      for (const v of [q[0][0], q[1][0], q[1][1], q[0][0], q[1][1], q[0][1]]) {
        memb.push(v.x, v.y, v.z);
        mcol.push(c.r, c.g, c.b);
      }
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute("position", new THREE.Float32BufferAttribute(memb, 3));
    mg.setAttribute("color", new THREE.Float32BufferAttribute(mcol, 3));
    mg.computeVertexNormals();
    sink.cloth(withSway(mg, () => 0));
    // Press box at the top of the main stand.
    const pb = at3(finishIndex, backO - 1.2, 0);
    const w = outward[finishIndex];
    const pbY = rowY(finishIndex, ROWS - 1) + 1.1;
    const pbm = trs(pb.x, pbY, pb.z, Math.atan2(-w.x, -w.z));
    sink.vc(mergeParts([pbox(16, 3.2, 3, "#f6f4ee", 0, 0, 0), pbox(15.6, 1.4, 0.1, "#2f5f8a", 0, 1.2, 1.52), pbox(16.4, 0.3, 3.4, "#26406e", 0, 3.2, 0)]), pbm);
  }

  // --- Finish gantry: truss portal from the infield apron to behind the wall, banner + clock.
  let bannerMat: THREE.MeshToonMaterial | null = null;
  const banner = bannerTexture(spec.name ?? "Port Cadence");
  {
    const i = finishIndex;
    const t = tang[i];
    const a = at3(i, -WIDTH / 2 - 2.6, 0);
    a.y = y0 + 0.14;
    const b = at3(i, oOut + 0.2, 0);
    b.y = top(i);
    const H = 6.8;
    const yaw = Math.atan2(t.x, t.z);
    const parts: Geo[] = [];
    for (const p of [a, b]) {
      const m = trs(p.x, p.y, p.z, yaw);
      for (const sx of [-0.35, 0.35]) for (const sz of [-0.35, 0.35]) parts.push(pcyl(0.07, 0.07, y0 + H - p.y + 0.6, "#c7ccd6", sx, 0, sz, 6).applyMatrix4(m));
      for (let h = 0.8; h < y0 + H - p.y; h += 1.2) parts.push(pbox(0.8, 0.06, 0.8, "#c7ccd6", 0, h, 0).applyMatrix4(m));
    }
    const mid = a.clone().lerp(b, 0.5);
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    const across = Math.atan2(b.x - a.x, b.z - a.z);
    const mm = trs(mid.x, y0 + H, mid.z, across);
    parts.push(pbox(0.8, 1.9, span + 0.8, "#c7ccd6", 0, 0, 0).applyMatrix4(mm));
    // Timing clock box on top.
    parts.push(rbox(2.6, 1.0, 0.6, "#1d1b20", 0, 2.0, 0).applyMatrix4(trs(0, 0, 0, Math.PI / 2).premultiply(mm)));
    parts.push(pbox(2.2, 0.6, 0.05, "#f6c945", 0, 2.2, 0.31).applyMatrix4(trs(0, 0, 0, Math.PI / 2).premultiply(mm)));
    parts.push(pbox(2.2, 0.6, 0.05, "#f6c945", 0, 2.2, -0.31).applyMatrix4(trs(0, 0, 0, Math.PI / 2).premultiply(mm)));
    sink.vc(mergeParts(parts));
    // Banner faces both directions (front + back quads).
    if (banner) {
      bannerMat = toonMaterial({ map: banner }, { thickness: 0 });
      const geos: THREE.BufferGeometry[] = [];
      for (const side of [-1, 1]) {
        const g = new THREE.PlaneGeometry(span - 0.4, 1.6);
        if (side < 0) g.rotateY(Math.PI);
        g.translate(0, 0.95, 0);
        g.rotateY(Math.PI / 2);
        g.translate(side * 0.42, 0, 0);
        geos.push(g.applyMatrix4(mm));
      }
      const pos: number[] = [];
      const uv: number[] = [];
      const nrm: number[] = [];
      for (const g0 of geos) {
        const g = g0.toNonIndexed();
        pos.push(...(g.attributes.position.array as Float32Array));
        uv.push(...(g.attributes.uv.array as Float32Array));
        nrm.push(...(g.attributes.normal.array as Float32Array));
      }
      const bg = new THREE.BufferGeometry();
      bg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      bg.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      bg.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
      const bm = new THREE.Mesh(bg, bannerMat);
      bm.name = "finish-banner";
      root.add(bm);
    }
  }

  // --- Floodlights: four masts outside the bowl at the turn diagonals.
  const floodlights: Vec3[] = [];
  {
    // Diagonal directions from the centroid, beyond the back wall.
    let far = 0;
    for (const p of raw) far = Math.max(far, Math.hypot(p.x - cx, p.z - cz));
    const fx = Math.sin(spec.heading);
    const fz = Math.cos(spec.heading);
    const rxv = -fz;
    const rzv = fx;
    for (const [su, sv] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      const dx = fx * su * 0.82 + rxv * sv * 0.57;
      const dz = fz * su * 0.82 + rzv * sv * 0.57;
      const R = far + backO - oOut + 2;
      const x = cx + dx * R;
      const z = cz + dz * R;
      const gy = heightAt(x, z);
      const H = 34;
      const yaw = Math.atan2(-dx, -dz); // head faces the centre
      const m = trs(x, gy, z, yaw);
      sink.vc(mergeParts([pcyl(0.35, 0.6, H, "#c7ccd6", 0, 0, 0, 8), pbox(1.6, 0.8, 1.6, "#9aa3ad", 0, -0.2, 0), pbox(5.2, 2.6, 0.5, "#3c3f4a", 0, H - 0.3, 0.2)]), m);
      // Lamp grid (glow: brighter at night).
      const lamps: Geo[] = [];
      for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) lamps.push(pbox(0.62, 0.62, 0.08, "#fff6d8", -2.1 + c * 0.84, H + 0.1 + r * 0.8 - 0.2, 0.47));
      sink.glow(mergeParts(lamps), m);
      floodlights.push({ x, y: gy + H + 1, z });
    }
  }
  // Night: soft pools over the track and infield (one additive mesh).
  for (let i = 0; i < n; i += 24) {
    const p = at3(i, 0, 0);
    // Flat pools: shrink one that would reach out over a road dropping away
    // from the tunnels (it would hang over the tarmac).
    let r = 20;
    const over = (rr: number) => {
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        for (const f of [0.5, 1]) {
          const ry = spec.roadY?.(p.x + Math.cos(a) * rr * f, p.z + Math.sin(a) * rr * f);
          if (ry != null && ry < p.y + 0.05) return true;
        }
      }
      return false;
    };
    while (r > 6 && spec.roadY && over(r)) r -= 2;
    sink.night(nightPool(p.x, p.y + 0.05, p.z, r, "#8a7c5c", 0.25));
  }
  sink.night(nightPool(cx, y0 + 0.2, cz, 42, "#5a5440", 0.25));

  // --- Crowd: seated fans in chunks (one draw each), LOD by distance (never the inked near LOD).
  const crowdMeshes: THREE.InstancedMesh[] = [];
  const mats = folkMaterials();
  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const UPV = new THREE.Vector3(0, 1, 0);
  const crowdRng = createRng(ctx.seed + 99);
  const shirts = [...SHIRTS_COMMON, "#e2483d", "#f6c945", "#2f6fd0", "#f6c945"];
  for (let c = 0; c < nChunks; c++) {
    const list = seats.filter((s) => s.chunk === c);
    if (!list.length) continue;
    const N = list.length;
    const attrs = {
      aShirt: new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3),
      aHair: new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3),
      aAccent: new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3),
      aAnim: new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4),
      aLook: new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4),
      aLod: new THREE.InstancedBufferAttribute(new Float32Array(N), 1),
    };
    const geos = ([1, 2] as const).map((lod) => {
      const base = personGeometry(lod, Item.Flag);
      const g = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
      for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
      g.boundingSphere = base.boundingSphere;
      return g;
    });
    const mesh = new THREE.InstancedMesh(geos[1], mats.far, N);
    list.forEach((s, i) => {
      const standing = s.front && crowdRng() < 0.35;
      const anim = standing ? (crowdRng() < 0.5 ? CrowdAnim.Clap : crowdRng() < 0.6 ? CrowdAnim.Wave : CrowdAnim.Flag) : CrowdAnim.Sit;
      const d = dressSpectator(crowdRng, shirts, anim === CrowdAnim.Flag ? Item.Flag : Item.None, anim, { adult: true });
      mesh.setMatrixAt(i, m4.compose(new THREE.Vector3(s.x, s.y + (standing ? 0 : 0), s.z), q4.setFromAxisAngle(UPV, s.yaw), new THREE.Vector3().setScalar(d.scale)));
      attrs.aShirt.array.set([d.shirt.r, d.shirt.g, d.shirt.b], i * 3);
      attrs.aHair.array.set([d.hair.r, d.hair.g, d.hair.b], i * 3);
      attrs.aAccent.array.set([d.accent.r, d.accent.g, d.accent.b], i * 3);
      attrs.aAnim.array.set([d.anim, d.phase, d.energy, d.packed], i * 4);
      attrs.aLook.array.set(d.look, i * 4);
    });
    mesh.computeBoundingSphere();
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = "folk";
    const centre = mesh.boundingSphere!.center.clone();
    const radius = mesh.boundingSphere!.radius;
    mesh.onBeforeRender = (_r, _s, camera) => {
      if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
      const dist = camera.position.distanceTo(centre) - radius * 0.5;
      mesh.geometry = dist < 45 ? geos[0] : geos[1];
    };
    root.add(mesh);
    crowdMeshes.push(mesh);
  }

  sink.build(root);

  const update = (time: number, camera: THREE.Vector3) => {
    tickPlateau(time);
    // The crowd shader reads these shared uniforms (the event system writes the same values when it runs).
    CROWD_UNIFORMS.uCrowdTime.value = time;
    CROWD_UNIFORMS.uCrowdCam.value.copy(camera);
  };
  const build = finishBuild(root, update, [trackMat, ...(bannerMat ? [bannerMat] : [])], [banner]);
  let far = 0;
  for (const p of raw) far = Math.max(far, Math.hypot(p.x - cx, p.z - cz));
  return {
    ...build,
    track: { centreline, banking, outward, width: WIDTH, length: lap, finishIndex },
    entrance,
    floodlights,
    footprint: { x: cx, z: cz, r: far + backO + 4 },
  };
}

let standMat: THREE.MeshToonMaterial | null = null;
/** Double-sided VC for the seating bowl (quads built without caring about winding). */
function standMaterial() {
  if (!standMat) {
    standMat = toonMaterial({ vertexColors: true, side: THREE.DoubleSide });
  }
  return standMat;
}
