import * as THREE from "three";
import { createRng } from "../../../core/math";
import { at, mergeParts, paint, paintBy, prep, textGeometry, type Geo } from "../../props/countryside-geo";
import { PROP_ENV, bakedMaterial, pbox, pcyl, rbox, withSway } from "../../props/kit";
import { setOutline, toonGradient } from "../../toon";
import type { KitBuild, SiteContext } from "../types";
import { registerBuilding } from "../standalone";
import { mergeSteps } from "../castle/common";
import { runSteps, type KitSteps } from "../steps";
import { Sink, finishBuild, nightPool, nightQuad, tickPlateau, trs, type Vec2 } from "./common";
import { gliderGeometry, lightAircraftGeometry, propellerGeometry } from "./vehicles";

/**
 * Grass airfield beside a plateau road: mown grass strip with painted
 * thresholds, designators and edge markers, an animated windsock, an arched
 * hangar (plane inside), a club house with a little glazed tower, parked
 * light aircraft and gliders, and a white post-and-rail boundary fence along
 * the road. A tow plane launches a glider on a ~4.5 min loop (take-off,
 * circuit, release, thermalling, landing back towards the launch point) —
 * purely visual, a function of time.
 *
 * Draw calls: static VC, ground decals, cloth, windsock, glider, tow plane,
 * propeller, night glow (≤ 10).
 */

export type AirfieldSpec = {
  /** Runway centreline ends (world XZ). The strip should be flattened by the terrain. */
  strip: { start: Vec2; end: Vec2 };
  /** Which side of the strip (looking start → end) the public road runs: +1 right, −1 left. Buildings + fence go on that side. */
  roadSide: 1 | -1;
  /** Strip centreline → road centreline distance (m). Default 70. */
  roadOffset?: number;
  /** Road width (m), for the fence setback. Default 6. */
  roadWidth?: number;
  /** Mown strip width (m). Default 30. */
  stripWidth?: number;
  /** Disable the launch animation. */
  animate?: boolean;
};

export type AirfieldBuild = KitBuild & {
  /** Gap in the boundary fence for an access drive (world XZ, on the fence line). */
  gate: { x: number; z: number };
  /** Areas to keep flora / props out of (strip as a capsule + buildings). */
  footprints: { x: number; z: number; r: number }[];
  /** Runway designators (start end, end end), e.g. [9, 27]. */
  designators: [number, number];
};

// ---------------------------------------------------------------- decal material

let decalMat: THREE.MeshToonMaterial | null = null;
/** Vertex-coloured, no ink, pulled towards the camera so it sits on the terrain. */
function groundDecalMaterial() {
  if (decalMat) return decalMat;
  decalMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  setOutline(decalMat, { thickness: 0 });
  decalMat.userData.nightLit = true;
  return decalMat;
}

// ---------------------------------------------------------------- builders (local, +Z forward)

function hangar(): Geo {
  const p: Geo[] = [];
  const W = 20;
  const D = 24;
  const R = W / 2;
  // Quonset shell: half cylinder along Z, corrugated stripes.
  const shell = new THREE.CylinderGeometry(R, R, D, 24, 1, true, -Math.PI / 2, Math.PI);
  shell.rotateX(Math.PI / 2);
  shell.rotateZ(Math.PI / 2);
  shell.scale(1, 0.72, 1);
  p.push(paintBy(shell, (pos, _n, out) => out.set(Math.floor((Math.atan2(pos.y, pos.x) / Math.PI) * 48) % 2 ? "#9fb0a2" : "#8fa192")));
  // Back wall.
  const back = new THREE.CircleGeometry(R, 24, 0, Math.PI);
  back.scale(1, 0.72, 1);
  back.rotateY(Math.PI);
  p.push(paint(at(back, 0, 0, -D / 2), "#8fa192"));
  // Front: dark interior + open sliding doors at the sides.
  const front = new THREE.CircleGeometry(R - 0.05, 24, 0, Math.PI);
  front.scale(1, 0.72, 1);
  p.push(paint(at(front, 0, 0, D / 2 - 1.2), "#2a2c34"));
  for (const s of [-1, 1]) p.push(pbox(4.2, 5.6, 0.2, "#d9dde4", s * (R - 2.1), 0, D / 2 + 0.1));
  p.push(pbox(W - 8.4, 1.6, 0.25, "#d9dde4", 0, 5.6, D / 2 + 0.05));
  // Floor slab + apron lip.
  p.push(pbox(W + 0.6, 0.3, D + 0.6, "#b9b6ad", 0, -0.25, 0));
  p.push(pbox(W - 2, 0.12, 8, "#c9c6bd", 0, -0.08, D / 2 + 4));
  // Sign.
  p.push(rbox(9.5, 1.3, 0.15, "#26406e", 0, 5.9, D / 2 + 0.25, 0.05));
  p.push(at(textGeometry("AEROCLUB", 0.8, "#ffffff", 0.5), 0, 6.15, D / 2 + 0.34));
  // Roof vents.
  for (const z of [-6, 0, 6]) p.push(pcyl(0.35, 0.35, 0.9, "#c7ccd6", 0, R * 0.72 - 0.1, z, 8));
  return mergeParts(p);
}

function clubhouse(): { geo: Geo; windows: { x: number; y: number; z: number; w: number; h: number; ry: number }[] } {
  const p: Geo[] = [];
  const windows: { x: number; y: number; z: number; w: number; h: number; ry: number }[] = [];
  const W = 12;
  const D = 7;
  p.push(pbox(W + 0.3, 0.4, D + 0.3, "#b9b6ad", 0, -0.3, 0));
  p.push(pbox(W, 3.2, D, "#f6f2ea", 0, 0, 0));
  p.push(pbox(W + 0.8, 0.25, D + 0.8, "#26406e", 0, 3.2, 0));
  // Veranda + posts.
  p.push(pbox(W, 0.2, 3, "#a8703f", 0, 0, D / 2 + 1.5));
  p.push(pbox(W + 0.4, 0.15, 3.4, "#e2483d", 0, 2.9, D / 2 + 1.6));
  for (let i = 0; i < 5; i++) p.push(pbox(0.14, 2.9, 0.14, "#f6f2ea", -W / 2 + 0.2 + (i * (W - 0.4)) / 4, 0, D / 2 + 3.1));
  for (let i = 0; i < 4; i++) {
    const x = -W / 2 + 1.6 + i * 2.9;
    p.push(pbox(1.6, 1.4, 0.1, "#2f5f8a", x, 1.0, D / 2 + 0.02));
    windows.push({ x, y: 1.7, z: D / 2 + 0.1, w: 1.5, h: 1.3, ry: 0 });
  }
  // Glazed tower room at one end.
  p.push(pbox(3.4, 2.6, 3.4, "#f6f2ea", W / 2 - 2, 3.45, 0));
  p.push(pbox(3.6, 1.2, 3.6, "#2f5f8a", W / 2 - 2, 4.6, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(pbox(0.14, 1.2, 0.14, "#f6f2ea", W / 2 - 2 + sx * 1.75, 4.6, sz * 1.75));
  p.push(pbox(4.2, 0.25, 4.2, "#26406e", W / 2 - 2, 5.8, 0));
  p.push(pcyl(0.04, 0.04, 2.2, "#c7ccd6", W / 2 - 1, 6.0, 1, 4)); // antenna
  windows.push({ x: W / 2 - 2, y: 5.2, z: 1.81, w: 3.4, h: 1.1, ry: 0 });
  // Benches + umbrella on the lawn.
  for (const x of [-3.5, 2]) {
    p.push(pbox(1.8, 0.75, 0.8, "#a8703f", x, 0, D / 2 + 5.5));
    p.push(pbox(1.8, 0.08, 0.35, "#a8703f", x, 0.45, D / 2 + 4.7));
    p.push(pbox(1.8, 0.08, 0.35, "#a8703f", x, 0.45, D / 2 + 6.3));
  }
  // Fuel pump.
  p.push(rbox(0.9, 1.7, 0.6, "#e2483d", -W / 2 - 4, 0, D / 2 + 2, 0.08));
  p.push(pbox(0.7, 0.4, 0.05, "#f6f2ea", -W / 2 - 4, 1.0, D / 2 + 2.31));
  p.push(pbox(2.4, 0.15, 2.0, "#b9b6ad", -W / 2 - 4, -0.1, D / 2 + 2));
  return { geo: mergeParts(p), windows };
}

/** Windsock: pole (static) + sock (animated, pivot at the ring). */
function windsockPole(): Geo {
  return mergeParts([pcyl(0.07, 0.09, 6.2, "#f6f2ea", 0, 0, 0, 8), pcyl(0.5, 0.5, 0.12, "#f6f2ea", 0, -0.1, 0, 10), pbox(0.08, 0.08, 0.6, "#3c3f4a", 0, 5.95, 0.25)]);
}
function windsockGeometry(): Geo {
  const p: Geo[] = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const r0 = 0.45 - i * 0.055;
    const r1 = 0.45 - (i + 1) * 0.055;
    const g = new THREE.CylinderGeometry(r1, r0, 0.72, 10, 1, true);
    g.rotateX(Math.PI / 2); // along +Z
    p.push(paint(at(g, 0, 0, 0.36 + i * 0.72), i % 2 ? "#f6f4ee" : "#f08a2b"));
  }
  p.push(paint(at(new THREE.TorusGeometry(0.46, 0.035, 4, 12), 0, 0, 0), "#3c3f4a"));
  return mergeParts(p);
}

// ---------------------------------------------------------------- flight path

type Key = [t: number, u: number, v: number, h: number];

/** Piecewise Catmull-Rom over timed keys (local strip coordinates u along, v right, h above strip). */
class Flight {
  private pts: THREE.Vector3[];
  private times: number[];
  private curve: THREE.CatmullRomCurve3;
  constructor(keys: Key[]) {
    this.times = keys.map((k) => k[0]);
    this.pts = keys.map((k) => new THREE.Vector3(k[1], k[3], k[2]));
    this.curve = new THREE.CatmullRomCurve3(this.pts, false, "centripetal", 0.5);
  }
  /** Position (u, h, v) at time t. */
  at(t: number, out: THREE.Vector3) {
    const T = this.times;
    if (t <= T[0]) return out.copy(this.pts[0]);
    if (t >= T[T.length - 1]) return out.copy(this.pts[this.pts.length - 1]);
    let i = 0;
    while (i + 1 < T.length && T[i + 1] <= t) i++;
    const f = (t - T[i]) / (T[i + 1] - T[i] || 1);
    // Curve parameter for key i is i / (n − 1).
    const n = T.length - 1;
    return this.curve.getPoint((i + f) / n, out);
  }
}

const CYCLE = 270;

// ---------------------------------------------------------------- build

export function buildAirfield(ctx: SiteContext, spec: AirfieldSpec): AirfieldBuild {
  return runSteps(airfieldSteps(ctx, spec));
}

/** `mergeParts`, sliced: parts prepared a few at a time, then copied in bounded steps — same result. */
function* mergePartsSteps(parts: Geo[]): KitSteps<Geo> {
  const clean: Geo[] = [];
  let work = 0;
  for (const p of parts) {
    const g = prep(p);
    for (const name of Object.keys(g.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "color") g.deleteAttribute(name);
    }
    g.morphAttributes = {};
    clean.push(g);
    work += g.attributes.position.count;
    if (work > 12_000) {
      work = 0;
      yield;
    }
  }
  const merged = yield* mergeSteps(clean);
  if (!merged) throw new Error("mergeParts: incompatible geometries");
  yield;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** `buildAirfield`, sliced (mainland/steps.ts): bounded pieces of work between yields — same result. */
export function* airfieldSteps(ctx: SiteContext, spec: AirfieldSpec): KitSteps<AirfieldBuild> {
  const { heightAt } = ctx;
  const rng = createRng(ctx.seed);
  const { start, end } = spec.strip;
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const Ls = Math.hypot(dx, dz);
  const ux = dx / Ls;
  const uz = dz / Ls;
  // Right of travel (matches the road convention (-tz, tx)).
  const vx = -uz;
  const vz = ux;
  const side = spec.roadSide;
  const SW = spec.stripWidth ?? 30;
  const roadOff = spec.roadOffset ?? 70;
  const roadW = spec.roadWidth ?? 6;
  const fenceOff = roadOff - roadW / 2 - 4;
  const heading = Math.atan2(ux, uz);
  const W = (u: number, v: number) => ({ x: start.x + ux * u + vx * v, z: start.z + uz * u + vz * v });
  const Hw = (u: number, v: number) => {
    const p = W(u, v);
    return heightAt(p.x, p.z);
  };
  /** World matrix at strip-local (u, v), yaw relative to the strip heading. */
  const M = (u: number, v: number, yaw = 0, dy = 0) => {
    const p = W(u, v);
    return trs(p.x, heightAt(p.x, p.z) + dy, p.z, heading + yaw);
  };

  const root = new THREE.Group();
  root.name = "airfield";
  const sink = new Sink();
  const decal = groundDecalMaterial();
  const footprints: AirfieldBuild["footprints"] = [];

  // --- Mown strip (stripes), thresholds, designators, edge markers — draped decals.
  const decals: Geo[] = [];
  const quad = (u0: number, u1: number, v0: number, v1: number, hex: string, lift = 0.12, step = 6) => {
    const nu = Math.max(1, Math.ceil(Math.abs(u1 - u0) / step));
    const nv = Math.max(1, Math.ceil(Math.abs(v1 - v0) / step));
    const pos: number[] = [];
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const a = [u0 + ((u1 - u0) * i) / nu, v0 + ((v1 - v0) * j) / nv];
        const b = [u0 + ((u1 - u0) * (i + 1)) / nu, v0 + ((v1 - v0) * (j + 1)) / nv];
        const c = [
          [a[0], a[1]],
          [b[0], a[1]],
          [b[0], b[1]],
          [a[0], b[1]],
        ];
        const P = c.map(([u, v]) => {
          const w = W(u, v);
          return [w.x, heightAt(w.x, w.z) + lift, w.z];
        });
        for (const k of [0, 2, 1, 0, 3, 2]) pos.push(...P[k]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    if ((g.attributes.normal as THREE.BufferAttribute).getY(0) < 0) {
      const a = g.attributes.position.array as Float32Array;
      for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) [a[i + 3 + k], a[i + 6 + k]] = [a[i + 6 + k], a[i + 3 + k]];
      g.computeVertexNormals();
    }
    decals.push(paint(g, hex));
  };
  const stripe = 15;
  for (let u = -30, k = 0; u < Ls + 30; u += stripe, k++) {
    quad(u, Math.min(Ls + 30, u + stripe), -SW / 2, SW / 2, k % 2 ? "#9ad960" : "#8dcf57", 0.1, 7.5);
    if (k % 4 === 3) yield;
  }
  yield;
  // Thresholds (piano keys), designators, aiming marks, centre dashes.
  const bearing = (Math.atan2(ux, -uz) * 180) / Math.PI;
  const des = (b: number) => {
    const n = Math.round((((b % 360) + 360) % 360) / 10);
    return n === 0 ? 36 : n;
  };
  const designators: [number, number] = [des(bearing), des(bearing + 180)];
  for (const [u0, dir] of [
    [6, 1],
    [Ls - 6, -1],
  ] as [number, number][]) {
    for (let i = 0; i < 6; i++) {
      const v = -SW / 2 + 3 + i * ((SW - 6) / 5);
      quad(u0, u0 + dir * 14, v - 0.9, v + 0.9, "#ffffff", 0.16, 7);
    }
    quad(u0 + dir * 40, u0 + dir * 62, -5, -2.4, "#ffffff", 0.16, 11);
    quad(u0 + dir * 40, u0 + dir * 62, 2.4, 5, "#ffffff", 0.16, 11);
    yield;
  }
  for (let u = 110; u < Ls - 110; u += 50) quad(u, u + 22, -0.5, 0.5, "#ffffff", 0.16, 11);
  yield;
  root.add(Object.assign(new THREE.Mesh(yield* mergePartsSteps(decals), decal), { name: "airfield-decals", receiveShadow: true }));
  yield;
  // Designator digits, flat, readable from the approach.
  for (const [u0, dir, num] of [
    [30, 1, designators[0]],
    [Ls - 30, -1, designators[1]],
  ] as [number, number, number][]) {
    const txt = String(num).padStart(2, "0");
    const g = textGeometry(txt, 7, "#ffffff", 0.55);
    g.rotateX(-Math.PI / 2); // lying flat, reading towards −Z (local)
    const yaw = dir > 0 ? Math.PI : 0;
    const m = M(u0, 0, yaw, 0.2);
    sink.add(g.applyMatrix4(m), decal);
  }
  // Edge markers: white / orange boards every 60 m along both edges.
  for (let u = 0; u <= Ls; u += 60) {
    for (const s of [-1, 1]) {
      const g = mergeParts([pbox(1.2, 0.35, 0.25, (u / 60) % 2 ? "#f08a2b" : "#ffffff", 0, 0, 0), pbox(1.0, 0.08, 0.6, "#ffffff", 0, 0, 0)]);
      sink.vc(g, M(u, s * (SW / 2 + 1.2), 0, -0.05));
    }
    if ((u / 60) % 8 === 7) yield;
  }
  yield;
  footprints.push({ x: (start.x + end.x) / 2, z: (start.z + end.z) / 2, r: Ls / 2 + 30 });

  // --- Buildings on the road side, about a third of the way along.
  const uB = Ls * 0.3;
  const vB = side * (SW / 2 + 32);
  // Buildings face the strip: local +Z points along −side·v.
  const yawTo = (tx: number, tz: number) => Math.atan2(tx, tz);
  const toStrip = yawTo(-vx * side, -vz * side);
  const hp = W(uB, vB + side * 8);
  const hRange = { lo: Math.min(Hw(uB - 12, vB), Hw(uB + 12, vB + side * 20)), hi: Math.max(Hw(uB - 12, vB), Hw(uB + 12, vB + side * 20)) };
  const hy = Hw(uB, vB + side * 8);
  const hM = trs(hp.x, hy, hp.z, toStrip);
  registerBuilding({ name: "airfield hangar", x: hp.x, z: hp.z, w: 21, d: 25, yaw: toStrip, floor: hy });
  sink.vc(mergeParts([hangar(), pbox(21, Math.max(0.3, hy - hRange.lo + 0.4), 25, "#b9b6ad", 0, -Math.max(0.3, hy - hRange.lo + 0.4) - 0.2, 0)]), hM);
  // A plane half inside, nose out.
  sink.vc(lightAircraftGeometry("#f6f4ee", "#26406e"), trs(0, 0, 6).premultiply(hM));
  footprints.push({ x: hp.x, z: hp.z, r: 17 });
  yield;
  const cp = W(uB + 30, vB + side * 4);
  const cy = heightAt(cp.x, cp.z);
  const club = clubhouse();
  registerBuilding({ name: "airfield club house", x: cp.x, z: cp.z, w: 12, d: 7, yaw: toStrip, floor: cy });
  const cM = trs(cp.x, cy, cp.z, toStrip);
  sink.vc(club.geo, cM);
  for (const w of club.windows) sink.night(nightQuad(w.x, w.y, w.z, w.ry, w.w, w.h, "#ffb45a", 0.3 + rng() * 0.2).applyMatrix4(cM));
  sink.glow(paint(at(new THREE.SphereGeometry(0.18, 6, 4), 6 - 1, 8.25, 1), "#ff3b30"), cM); // antenna beacon
  footprints.push({ x: cp.x, z: cp.z, r: 10 });
  yield;
  // Flagpole with a club flag (cloth).
  const fpM = M(uB + 22, vB - side * 6, 0, 0);
  sink.vc(pcyl(0.05, 0.07, 8, "#f6f2ea", 0, 0, 0, 6), fpM);
  const flag = new THREE.PlaneGeometry(2.2, 1.4, 6, 2);
  flag.translate(1.1, 7.2, 0);
  sink.cloth(withSway(paintBy(flag, (p, _n, out) => out.set(p.y > 7.2 ? "#26406e" : "#f6c945")), (p) => p.x * 0.5, 1), fpM);
  // Apron: two light aircraft tied down + a fuel bowser.
  for (const [du, col, stripeCol, yaw] of [
    [-14, "#f6f4ee", "#e2483d", 0.25],
    [-26, "#f6c945", "#26406e", -0.15],
  ] as [number, string, string, number][]) {
    sink.vc(lightAircraftGeometry(col, stripeCol), M(uB + du, vB - side * 18, toStrip - heading + Math.PI + yaw));
    yield;
  }
  // Gliders parked on the grass near the launch end; one tilted on its wing tip.
  const gliders: [number, number, string, number, number][] = [
    [40, side * (SW / 2 + 12), "#e2483d", 0.5, 0.06],
    [58, side * (SW / 2 + 14), "#2aa69a", 0.2, -0.06],
  ];
  for (const [u, v, trim, yaw, roll] of gliders) {
    const p = W(u, v);
    const m = trs(p.x, heightAt(p.x, p.z) - 0.05, p.z, heading + yaw, 0, roll);
    sink.vc(gliderGeometry(trim), m);
    yield;
  }
  // Glider trailer.
  sink.vc(mergeParts([rbox(1.9, 1.6, 9, "#f6f4ee", 0, 0.5, 0, 0.3), pbox(0.08, 0.08, 1.8, "#3c3f4a", 0, 0.5, 5.3), ...[-2, 2].map((z) => pcyl(0.35, 0.35, 0.25, "#24252c", 1.0, 0.0, z, 8))]), M(75, side * (SW / 2 + 22), 0.3));

  // --- Windsock across the strip (opposite side, mid strip).
  const wsP = W(Ls * 0.55, -side * (SW / 2 + 8));
  const wsY = heightAt(wsP.x, wsP.z);
  sink.vc(windsockPole(), trs(wsP.x, wsY, wsP.z));
  sink.vc(mergeParts([pbox(5, 0.05, 5, "#f6f4ee", 0, 0.03, 0)]), trs(wsP.x, wsY, wsP.z, heading + 0.785));
  const sock = new THREE.Mesh(windsockGeometry(), bakedMaterial());
  sock.position.set(wsP.x, wsY + 6.1, wsP.z + 0);
  sock.castShadow = true;
  sock.name = "windsock";
  root.add(sock);

  // --- Boundary fence along the road side (white post & rail), gap at the club drive.
  const gateU = uB + 30;
  yield;
  for (let u = -40, n = 0; u < Ls + 40; u += 3, n++) {
    if (n % 20 === 19) yield;
    if (Math.abs(u - gateU) < 4) continue;
    const a = W(u, side * fenceOff);
    const b = W(u + 3, side * fenceOff);
    const ya = heightAt(a.x, a.z);
    const yb = heightAt(b.x, b.z);
    const parts: Geo[] = [pbox(0.14, 1.25, 0.14, "#f6f4ee", 0, -0.1, 0)];
    sink.vc(mergeParts(parts), trs(a.x, ya, a.z, heading));
    if (Math.abs(u + 3 - gateU) < 4) continue;
    const len = Math.hypot(b.x - a.x, b.z - a.z, yb - ya);
    for (const h of [0.55, 1.0]) {
      const rail = new THREE.BoxGeometry(0.06, 0.12, len);
      rail.rotateX(-Math.atan2(yb - ya, 3));
      sink.vc(paint(rail, "#f6f4ee"), trs((a.x + b.x) / 2, (ya + yb) / 2 + h, (a.z + b.z) / 2, heading));
    }
  }
  const gate = W(gateU, side * fenceOff);
  // Gate posts + sign.
  for (const s of [-1, 1]) sink.vc(pbox(0.25, 1.6, 0.25, "#a8703f", 0, 0, 0), M(gateU + s * 4, side * fenceOff, 0));
  sink.night(nightPool(hp.x - vx * side * 14, hy, hp.z - vz * side * 14, 8, "#7a5a2c", 0.15, heightAt));

  // --- Animated tow plane + glider.
  const glider = new THREE.Mesh(gliderGeometry("#f08a2b"), bakedMaterial());
  glider.castShadow = true;
  glider.name = "glider-flying";
  const tow = new THREE.Mesh(lightAircraftGeometry("#e2483d", "#f6f4ee"), bakedMaterial());
  tow.castShadow = true;
  tow.name = "towplane";
  const prop = new THREE.Mesh(propellerGeometry(), bakedMaterial());
  prop.position.set(0, 1.25, 3.42);
  tow.add(prop);
  root.add(glider, tow);
  yield;
  const s1 = side; // circuits fly on the side away from the road? keep them over the fields (−side)
  const c = -s1;
  const gKeys: Key[] = [
    [0, 20, 0, 0],
    [6, 20, 0, 0],
    [14, 140, 0, 0],
    [19, 300, 0, 6],
    [30, Ls + 120, 0, 50],
    [42, Ls + 330, c * 160, 110],
    [56, Ls * 0.6, c * 420, 190],
    [72, -180, c * 300, 250],
    // Release + thermal circles (r ≈ 110 around (Ls/2, c·320)).
    ...Array.from({ length: 13 }, (_, i): Key => {
      const a = (i / 12) * Math.PI * 4;
      return [84 + i * 7.5, Ls * 0.35 + Math.cos(a) * 110, c * 320 + Math.sin(a) * 110, 255 + i * 4];
    }),
    [190, Ls * 0.9, c * 260, 220],
    [206, Ls + 260, c * 200, 150],
    [218, Ls + 300, 0, 90],
    [228, Ls + 90, 0, 22],
    [233, Ls - 60, 0, 0.6],
    [236, Ls - 120, 0, 0],
    [250, 60, 0, 0],
    [258, 20, 0, 0],
    [CYCLE, 20, 0, 0],
  ];
  const gFlight = new Flight(gKeys);
  // Tow plane: lead the glider by ~48 m of path until release, then a descending circuit to land.
  const dense: { t: number; p: THREE.Vector3; s: number }[] = [];
  {
    let sAcc = 0;
    const prev = new THREE.Vector3();
    for (let t = 0; t <= 84; t += 0.1) {
      const p = gFlight.at(t, new THREE.Vector3());
      if (dense.length) sAcc += p.distanceTo(prev);
      prev.copy(p);
      dense.push({ t, p, s: sAcc });
      if (dense.length % 200 === 0) yield;
    }
  }
  const towAhead = (t: number, out: THREE.Vector3) => {
    const i = Math.min(dense.length - 1, Math.max(0, Math.round(t / 0.1)));
    const target = dense[i].s + 48;
    let j = i;
    while (j + 1 < dense.length && dense[j].s < target) j++;
    if (dense[j].s < target) {
      // Beyond the precomputed range: extrapolate along the last direction.
      const a = dense[dense.length - 2].p;
      const b = dense[dense.length - 1].p;
      return out.copy(b).addScaledVector(b.clone().sub(a).normalize(), target - dense[dense.length - 1].s);
    }
    return out.copy(dense[j].p);
  };
  const rel = towAhead(76, new THREE.Vector3());
  const tKeys: Key[] = [
    [76, rel.x, rel.z, rel.y],
    [78, -320, c * 200, 230],
    [92, -150, -c * 80, 160],
    [106, Ls + 150, -c * 160, 110],
    [118, Ls + 260, 0, 60],
    [126, Ls + 60, 0, 15],
    [130, Ls - 60, 0, 0.6],
    [133, Ls - 110, 0, 0],
    [150, 120, 0, 0],
    [160, 72, -side * 8, 0],
    [CYCLE, 72, -side * 8, 0],
  ];
  const tmp = new THREE.Vector3();
  const look = new THREE.Vector3();
  const place = (obj: THREE.Object3D, local: THREE.Vector3, ahead: THREE.Vector3, bank: number) => {
    const w = W(local.x, local.z);
    const ground = heightAt(w.x, w.z);
    const minY = ground + 0.02;
    obj.position.set(w.x, Math.max(minY, ground + local.y), w.z);
    const aw = W(ahead.x, ahead.z);
    const ddx = aw.x - w.x;
    const ddz = aw.z - w.z;
    const flat = Math.hypot(ddx, ddz);
    if (flat > 0.05) {
      const yaw = Math.atan2(ddx, ddz);
      const pitch = local.y > 0.5 ? -Math.atan2(ahead.y - local.y, flat) * 0.8 : 0;
      obj.rotation.set(pitch, yaw, bank, "YXZ");
    }
  };
  let lastYawG = 0;
  let lastYawT = 0;
  const bankOf = (obj: THREE.Object3D, last: number, dt: number) => {
    let d = obj.rotation.y - last;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return THREE.MathUtils.clamp((-d / Math.max(dt, 1e-3)) * 1.6, -0.6, 0.6);
  };
  const tFlight = new Flight(tKeys);
  const centre = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
  let lastT = -1;
  const animate = spec.animate !== false;

  const update = (time: number, camera: THREE.Vector3) => {
    tickPlateau(time);
    // Windsock: point downwind, droop in light air, flutter.
    const str = PROP_ENV.strength;
    const yaw = Math.atan2(PROP_ENV.windX, PROP_ENV.windZ);
    const droop = (1 - THREE.MathUtils.clamp(str * 1.6 + 0.15, 0, 1)) * 1.1;
    sock.rotation.set(droop + Math.sin(time * 3.1) * 0.05, yaw + Math.sin(time * 2.3) * 0.08 * (0.3 + str), 0, "YXZ");
    if (!animate) {
      glider.visible = tow.visible = false;
      return;
    }
    // Far away: update the flight at ~2 Hz only.
    const far = Math.hypot(camera.x - centre.x, camera.z - centre.z) > 2500;
    if (far && Math.abs(time - lastT) < 0.5) return;
    const dt = lastT < 0 ? 0.016 : Math.max(1e-3, time - lastT);
    lastT = time;
    const t = ((time % CYCLE) + CYCLE) % CYCLE;
    // Glider.
    const gp = gFlight.at(t, new THREE.Vector3());
    const ga = gFlight.at(t + 0.6, new THREE.Vector3());
    const gBank = gp.y > 3 ? bankOf(glider, lastYawG, dt) : 0;
    lastYawG = glider.rotation.y;
    place(glider, gp, ga, gBank);
    // Tow plane.
    let tp: THREE.Vector3;
    let ta: THREE.Vector3;
    if (t < 6) {
      // Taxi from the waiting spot onto the centreline, 45 m ahead of the glider.
      const k = THREE.MathUtils.smoothstep(t, 0, 6);
      tp = tmp.set(THREE.MathUtils.lerp(72, 68, k), 0, THREE.MathUtils.lerp(-side * 8, 0, k));
      ta = look.set(tp.x + 3, 0, tp.z * 0.5);
    } else if (t < 76) {
      tp = towAhead(t, tmp);
      ta = towAhead(t + 0.6, look);
    } else {
      tp = tFlight.at(t, tmp);
      ta = tFlight.at(t + 0.6, look);
    }
    const tBank = tp.y > 3 ? bankOf(tow, lastYawT, dt) : 0;
    lastYawT = tow.rotation.y;
    place(tow, tp, ta, tBank);
    // Engine running while moving / taxiing.
    const running = t < 136;
    if (running) prop.rotation.z += dt * 60;
  };
  update(0, new THREE.Vector3(1e6, 0, 1e6));
  yield;

  yield* sink.buildSteps(root);
  yield;
  const build = finishBuild(root, update);
  return { ...build, gate, footprints, designators };
}
