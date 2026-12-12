import * as THREE from "three";
import { createRng } from "../../../core/math";
import { bakedGlowMaterial, bakedMaterial, clothMaterial } from "../../props/kit";
import { toonMaterial } from "../../toon";
import { KitBaker, kitLod, meshStats, type KitLamp } from "../castle/common";
import { cobbleRoadMaterial } from "../castle/cobble";
import { roadBike } from "../castle/furniture";
import { carGeometry } from "../plateau/vehicles";
import { carFootprint, Parking } from "../../props/parking";
import { Sink, canvasTexture, fitFont, nightFactor, tickPlateau, trs } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { buildCrowd, type Fan } from "./crowd";
import { lampRecord } from "./landmarks";
import { Mesher, shade, type V } from "./mesher";
import { cityPlanSteps, type CityRoad } from "./plan";
import { cityWaterSD } from "../../../world/cadenceLayout";

/**
 * Port Cadence crit dressing — a technical night-crit street circuit:
 * sponsor barriers both sides the whole lap (gaps where other roads join,
 * none on the bridges: their parapets do), hay bales on the outside of the
 * real corners, the Cathedral climb's brick setts (a tinted cobble overlay
 * on the asphalt), the finish line + gantry with banner and clock on the
 * harbour quay, two grandstands facing the line, festoon lights strung down
 * the finish straight, the paddock (two rows of team buses, gazebos, team
 * cars, bikes on stands) on the south quay, the podium on the quay apron
 * past the line, and fans along the barriers (deepest at the finish, the
 * climb and the corners) and on the stands. Night: bulbs, gantry lights,
 * floodlights over the finish and pools of light draped on the road.
 */

export type CritSpec = {
  roads: CityRoad[];
  seed: number;
  /** Crit edge id. */
  crit: string;
  /** Polygon corners [x, z, r]. */
  corners: [number, number, number][];
  finish: { x: number; z: number };
  /** Cobbled (brick) stretches: end points (world XZ) on the crit. */
  cobbles: [[number, number], [number, number]][];
  /** Overlay tint for the cobbles (brick red for the climb). */
  cobbleTint?: string;
  name: string;
};

export type CritBuild = KitBuild & { lamps: KitLamp[]; floodlights: { x: number; y: number; z: number }[] };

const SPONSORS = ["#e2483d", "#2f6fd0", "#f6c945", "#1f2a44", "#2aa69a", "#f08a2c", "#8b2f4b", "#3b8f6a"];
const TEAMS: [string, string][] = [
  ["#e2483d", "#ffffff"],
  ["#2f6fd0", "#f6c945"],
  ["#1f2a44", "#2aa69a"],
  ["#f6c945", "#1f2a44"],
  ["#2aa69a", "#ffffff"],
  ["#8b2f4b", "#f4e6d0"],
];

type Frame = { x: number; y: number; z: number; tx: number; tz: number; s: number };

class Line {
  readonly cum: number[] = [0];
  readonly length: number;
  constructor(readonly r: CityRoad) {
    for (let i = 1; i < r.xs.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(r.xs[i] - r.xs[i - 1], r.zs[i] - r.zs[i - 1]));
    this.length = this.cum[this.cum.length - 1];
  }
  at(s: number): Frame {
    const L = this.length;
    s = ((s % L) + L) % L;
    let lo = 0;
    let hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (this.cum[m] <= s) lo = m;
      else hi = m;
    }
    const r = this.r;
    const seg = this.cum[hi] - this.cum[lo] || 1;
    const t = (s - this.cum[lo]) / seg;
    return {
      x: r.xs[lo] + (r.xs[hi] - r.xs[lo]) * t,
      y: r.ys[lo] + (r.ys[hi] - r.ys[lo]) * t,
      z: r.zs[lo] + (r.zs[hi] - r.zs[lo]) * t,
      tx: (r.xs[hi] - r.xs[lo]) / seg,
      tz: (r.zs[hi] - r.zs[lo]) / seg,
      s,
    };
  }
  project(x: number, z: number) {
    let best = { s: 0, d: Infinity };
    const r = this.r;
    for (let i = 0; i + 1 < r.xs.length; i++) {
      const dx = r.xs[i + 1] - r.xs[i];
      const dz = r.zs[i + 1] - r.zs[i];
      const L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - r.xs[i]) * dx + (z - r.zs[i]) * dz) / L2));
      const d = Math.hypot(x - r.xs[i] - dx * t, z - r.zs[i] - dz * t);
      if (d < best.d) best = { s: this.cum[i] + Math.sqrt(L2) * t, d };
    }
    return best;
  }
}

/** Point at lateral offset `o` (+ = right of travel, (−tz, tx)). */
const off = (f: Frame, o: number): [number, number] => [f.x - f.tz * o, f.z + f.tx * o];

function bannerTexture(text: string, sub: string) {
  return canvasTexture(1024, 192, (g) => {
    g.fillStyle = "#1f2a44";
    g.fillRect(0, 0, 1024, 192);
    for (let x = 0; x < 1024; x += 24) {
      for (const y of [0, 168]) {
        g.fillStyle = (x / 24 + y / 24) % 2 ? "#1d1b20" : "#ffffff";
        g.fillRect(x, y, 24, 24);
      }
    }
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "#f6c945";
    fitFont(g, text, 980, 84, 900);
    g.fillText(text, 512, 84);
    g.fillStyle = "#ffffff";
    fitFont(g, sub, 900, 30, 700);
    g.fillText(sub, 512, 138);
  });
}

export function* critSteps(ctx: SiteContext, spec: CritSpec): KitSteps<CritBuild> {
  const plan = yield* cityPlanSteps(spec.roads, ctx.heightAt, spec.seed);
  const road = spec.roads.find((r) => r.id === spec.crit)!;
  const line = new Line(road);
  const L = line.length;
  const half = road.half;
  const rng = createRng(spec.seed + 17);
  const H = ctx.heightAt;
  /** Where things stand: the city's hardscape top (plan.hard; render/walkable.ts), else the ground. */
  const stand = (x: number, z: number) => plan.hard.walkTop(x, z) ?? plan.surfaceAt(x, z) ?? H(x, z);
  /** Footprint (radius r) clear of every carriageway (the crit's own and any other)? */
  const offRoads = (x: number, z: number, r: number) => plan.hard.kerbDistance(x, z) >= r;
  const baker = new KitBaker(1200, 1200);
  const lamps: KitLamp[] = [];
  const floodlights: { x: number; y: number; z: number }[] = [];
  const root = new THREE.Group();
  root.name = "cadence-crit";
  const own: THREE.Material[] = [];
  const textures: (THREE.Texture | null)[] = [];

  // --- Corner zones: polygon corner → arc length, outer side.
  const corners = spec.corners.map(([cx, cz]) => {
    const p = line.project(cx, cz);
    const f = line.at(p.s);
    const side = Math.sign((cx - f.x) * -f.tz + (cz - f.z) * f.tx) || 1;
    return { s: p.s, side };
  });
  const cornerAt = (s: number, side: number, pad = 0) => corners.some((c) => c.side === side && Math.abs(wrapD(s - c.s, L)) < 22 + pad);
  const finishS = line.project(spec.finish.x, spec.finish.z).s;
  const nearFinish = (s: number, d: number) => Math.abs(wrapD(s - finishS, L)) < d;
  const mouth = (f: Frame, side: number) => {
    for (const o of [half + 0.6, half + 1.5, half + 3, half + 5]) {
      const [x, z] = off(f, o * side);
      if (!offRoads(x, z, 0.25)) return true;
    }
    return false;
  };

  /** Over water or off a raised deck (bridges, quay edges): no barriers, bales or fans. */
  const offDeck = (f: Frame, o: number) => {
    const [x, z] = off(f, o);
    return cityWaterSD(x, z) < 1 || f.y - H(x, z) > 1.2;
  };
  // Brick climb s-ranges (more fans there).
  const climbs = spec.cobbles.map(([pa, pb]) => {
    const sa = line.project(pa[0], pa[1]).s;
    const sb = line.project(pb[0], pb[1]).s;
    return [Math.min(sa, sb), Math.max(sa, sb)] as const;
  });
  const onClimb = (s: number) => climbs.some(([a, b]) => s >= a && s <= b);

  // --- Barriers: 2.5 m panels on both sides at half + 0.6.
  const bar = new Mesher();
  let k = 0;
  const STEP = 2.5;
  for (let s = 0; s < L - STEP; s += STEP, k++) {
    const a = line.at(s);
    const b = line.at(s + STEP - 0.12);
    for (const side of [1, -1]) {
      if (cornerAt(s, side) || mouth(a, side) || mouth(b, side) || offDeck(a, (half + 0.6) * side) || offDeck(b, (half + 0.6) * side)) continue;
      if (nearFinish(s, 7) && side === 1) continue; // gantry leg gap
      const o = (half + 0.6) * side;
      const pa = off(a, o);
      const pb = off(b, o);
      // Each end on the pavement under it (feet plates flat on it, the panel spanning between).
      const ya = stand(pa[0], pa[1]);
      const yb = stand(pb[0], pb[1]);
      const col = SPONSORS[Math.floor(k / 6 + (side > 0 ? 3 : 0)) % SPONSORS.length];
      const front = (p0: [number, number], p1: [number, number], y0: number, y1: number, h0: number, h1: number, c: string | [number, number, number]) => {
        // Face towards the road and away (two quads).
        const q0: V = [p0[0], y0 + h0, p0[1]];
        const q1: V = [p1[0], y1 + h0, p1[1]];
        const q2: V = [p1[0], y1 + h1, p1[1]];
        const q3: V = [p0[0], y0 + h1, p0[1]];
        if (side > 0) {
          bar.quad(q1, q0, q3, q2, c);
          bar.quad(q0, q1, q2, q3, shade(typeof c === "string" ? c : "#888888", 0.85));
        } else {
          bar.quad(q0, q1, q2, q3, c);
          bar.quad(q1, q0, q3, q2, shade(typeof c === "string" ? c : "#888888", 0.85));
        }
      };
      front(pa, pb, ya, yb, 0.12, 0.8, col);
      front(pa, pb, ya, yb, 0.8, 1.02, "#f4f1ea");
      // Feet (flat plates across the barrier line), each on the surface under it.
      for (const p of [pa, pb]) {
        const fx = -a.tz * 0.35;
        const fz = a.tx * 0.35;
        const y = Math.max(stand(p[0] + fx, p[1] + fz), stand(p[0] - fx, p[1] - fz)) + 0.012;
        bar.quad([p[0] + fx - a.tx * 0.07, y, p[1] + fz - a.tz * 0.07], [p[0] + fx + a.tx * 0.07, y, p[1] + fz + a.tz * 0.07], [p[0] - fx + a.tx * 0.07, y, p[1] - fz + a.tz * 0.07], [p[0] - fx - a.tx * 0.07, y, p[1] - fz - a.tz * 0.07], "#8d939a");
      }
    }
    if (k % 40 === 0) yield;
  }
  baker.geo(bar.geometry(), undefined, "detail", bakedMaterial(), false);

  // --- Hay bales round the outside of each corner (two high, some wrapped).
  const hay = new Mesher();
  for (const c of corners) {
    for (let s = c.s - 20; s <= c.s + 20; s += 1.35) {
      const f = line.at(s);
      const [x, z] = off(f, (half + 1.0) * c.side);
      // Clear of every carriageway by the bale's footprint (a side street's mouth), on the pavement's top.
      if (!offRoads(x, z, 0.75)) continue;
      if (offDeck(f, (half + 1.0) * c.side)) continue;
      // The bale's lowest corner on the surface (it sits level; nothing floats).
      let by = Infinity;
      for (const [u, v] of [[0.6, 0.42], [-0.6, 0.42], [0.6, -0.42], [-0.6, -0.42], [0, 0]]) by = Math.min(by, stand(x + f.tx * u - f.tz * v, z + f.tz * u + f.tx * v));
      const yaw = Math.atan2(f.tx, f.tz);
      const wrapped = Math.floor((s - c.s) / 4) % 2 === 0;
      for (let lvl = 0; lvl < 2; lvl++) {
        const m = new Mesher();
        const colour = wrapped && lvl === 1 ? (Math.floor(s) % 2 ? "#e2483d" : "#f4f1ea") : lvl ? "#e8cf7a" : "#d9bb5c";
        m.box(-0.6, 0.6, 0, 0.62, -0.42, 0.42, colour, 0b110111, lvl ? "#efd98a" : undefined);
        hay.pos.push(...transformed(m, trs(x, by - 0.02 + lvl * 0.62, z, yaw + (rng() - 0.5) * 0.06)));
        hay.nor.push(...m.nor);
        hay.col.push(...m.col);
      }
    }
  }
  if (!hay.isEmpty()) baker.geo(fixNormals(hay.geometry()), undefined, "detail", bakedMaterial(), false);
  yield;

  // --- Cobbled pavé stretch(es): textured overlay on the carriageway.
  // Just over the asphalt (drawn ~0.067 m over the centreline) and pulled forward in depth, so the setts win without floating.
  const cobbleBase = cobbleRoadMaterial({ style: "road", tint: spec.cobbleTint ?? "#f2ede4" });
  const cobbleMat = cobbleBase.clone();
  // userData holds shader patches (functions): clone() would JSON-copy them away.
  cobbleMat.userData = cobbleBase.userData;
  cobbleMat.polygonOffsetFactor = -4;
  cobbleMat.polygonOffsetUnits = -4;
  own.push(cobbleMat);
  for (const [pa, pb] of spec.cobbles) {
    const sa = line.project(pa[0], pa[1]).s;
    const sb = line.project(pb[0], pb[1]).s;
    const s0 = Math.min(sa, sb);
    const s1 = Math.max(sa, sb);
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const n = Math.ceil((s1 - s0) / 2);
    const w = half - 0.15;
    // Other roads joining here (the setts stop at the junction mouth: the side road's own surface takes over).
    const others: [number, number, number][] = [];
    for (const r of spec.roads) {
      if (r.id === spec.crit) continue;
      for (let i = 0; i < r.xs.length; i++) {
        if (Math.min(Math.hypot(r.xs[i] - pa[0], r.zs[i] - pa[1]), Math.hypot(r.xs[i] - pb[0], r.zs[i] - pb[1])) > (s1 - s0) + 40) continue;
        const pr = line.project(r.xs[i], r.zs[i]);
        if (pr.d < 40 && pr.s > s0 - 20 && pr.s < s1 + 20) others.push([r.xs[i], r.zs[i], r.half + 1]);
      }
    }
    const inMouth = (x: number, z: number) => others.some(([ox, oz, oh]) => Math.hypot(x - ox, z - oz) < oh + 1.5);
    const clear: boolean[] = [];
    for (let i = 0; i <= n; i++) {
      const s = s0 + ((s1 - s0) * i) / n;
      const f = line.at(s);
      let ok = true;
      for (const o of [-w, 0, w]) {
        const [x, z] = off(f, o);
        pos.push(x, f.y + 0.075, z);
        uv.push(o, s);
        if (inMouth(x, z)) ok = false;
      }
      clear.push(ok);
    }
    for (let i = 0; i <= n; i++) {
      if (i < n && clear[i] && clear[i + 1]) {
        const b = i * 3;
        // Counter-clockwise seen from above (offsets run left → right of travel).
        idx.push(b, b + 1, b + 3, b + 1, b + 4, b + 3, b + 1, b + 2, b + 4, b + 2, b + 5, b + 4);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nrm = g.attributes.normal;
    for (let i = 0; i < nrm.count; i++) if (nrm.getY(i) < 0) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, cobbleMat);
    mesh.receiveShadow = true;
    mesh.name = "cadence-pave";
    root.add(mesh);
    // Warning boards at the foot of the stretch.
    const f = line.at(s0 - 30);
    for (const side of [1, -1]) {
      const [x, z] = off(f, (half + 1.8) * side);
      const m = new Mesher();
      m.prism(0, 0, 0, 0.05, 1.6, 5, "#8d939a");
      m.box(-0.5, 0.5, 1.6, 2.4, -0.04, 0.04, "#f6c945", 0b110011);
      m.box(-0.35, 0.35, 1.75, 2.25, 0.04, 0.06, "#1d1b20", 0b010000);
      if (!offRoads(x, z, 0.3)) continue;
      baker.geo(m.geometry(trs(x, stand(x, z), z, Math.atan2(-f.tx, -f.tz))), undefined, "detail");
    }
  }
  yield;

  // --- Finish: chequered line, gantry with banner + clock, lights.
  const fin = line.at(finishS);
  const yawRoad = Math.atan2(fin.tx, fin.tz);
  {
    const m = new Mesher();
    const cells = 16;
    const W = half * 2;
    for (let i = 0; i < cells; i++) {
      for (let j = 0; j < 2; j++) {
        const u0 = -W / 2 + (W * i) / cells;
        const u1 = u0 + W / cells;
        const v0 = -0.5 + j * 0.5;
        m.quad([u0, 0.085, v0 + 0.5], [u1, 0.085, v0 + 0.5], [u1, 0.085, v0], [u0, 0.085, v0], (i + j) % 2 ? "#1d1b20" : "#ffffff");
      }
    }
    baker.geo(m.geometry(trs(fin.x, fin.y, fin.z, yawRoad)), undefined, "solid", bakedMaterial(), false);
  }
  const span = half * 2 + 3.4;
  {
    const m = new Mesher();
    const glow = new Mesher();
    const legH = 7.2;
    for (const sx of [-1, 1]) {
      const x = (sx * span) / 2;
      // Lattice truss legs (4 posts + braces).
      for (const [dx, dz] of [
        [-0.3, -0.3],
        [0.3, -0.3],
        [-0.3, 0.3],
        [0.3, 0.3],
      ])
        m.bar([x + dx, 0, dz], [x + dx, legH, dz], 0.07, "#c9ccd0");
      for (let y = 0.6; y < legH; y += 1.2) m.bar([x - 0.3, y, 0.3], [x + 0.3, y + 1.2, 0.3], 0.05, "#c9ccd0");
      m.cbox(x, 0, 0, 1.0, 0.25, 1.0, "#5c5f66");
    }
    // Top truss beam + clock.
    for (const [dy, dz] of [
      [0, -0.35],
      [0, 0.35],
      [0.7, -0.35],
      [0.7, 0.35],
    ])
      m.bar([-span / 2 - 0.3, legH + dy, dz], [span / 2 + 0.3, legH + dy, dz], 0.07, "#c9ccd0");
    m.box(-1.4, 1.4, legH + 0.8, legH + 1.8, -0.3, 0.3, "#1d1b20", 0b110111);
    for (const sz of [1, -1]) {
      glow.quad(...clockFace(sz), "#ffcf4a");
      // Spot lamps under the beam.
      for (const x of [-span / 2 + 1.5, -1.8, 1.8, span / 2 - 1.5]) glow.prism(x, legH - 0.35, sz * 0.4, 0.16, 0.25, 6, "#fff3d6", true, 0.22);
    }
    const M = trs(fin.x, fin.y + 0.06, fin.z, yawRoad);
    baker.geo(m.geometry(M), undefined, "solid");
    baker.geo(glow.geometry(M), undefined, "solid", bakedGlowMaterial(), false);
    // Banner (both faces), textured.
    const tex = bannerTexture(spec.name.toUpperCase(), "START · FINISH · ARRIVÉE");
    textures.push(tex);
    const bannerMat = toonMaterial({ map: tex }, { thickness: 0 });
    own.push(bannerMat);
    const geos: THREE.BufferGeometry[] = [];
    for (const side of [1, -1]) {
      const g = new THREE.PlaneGeometry(span - 0.6, 1.5);
      if (side < 0) g.rotateY(Math.PI);
      g.translate(0, legH - 1.15, side * 0.38);
      geos.push(g);
    }
    const bg = mergeTwo(geos);
    bg.applyMatrix4(M);
    const bm = new THREE.Mesh(bg, bannerMat);
    bm.name = "cadence-crit-banner";
    root.add(bm);
    for (const sx of [-1, 1]) {
      const [x, z] = off(fin, (sx * span) / 2);
      floodlights.push({ x, y: fin.y + legH, z });
    }
  }
  yield;

  // --- Festoon lights across the finish straight (+ a few registered as lights).
  {
    const wire = new Mesher();
    const bulbs = new Mesher();
    let n = 0;
    for (let s = finishS - 160; s <= finishS + 160; s += 20) {
      const f = line.at(s);
      if (Math.abs(wrapD(s - finishS, L)) < 8 || offDeck(f, half + 2.6) || offDeck(f, -(half + 2.6))) continue;
      const [ax, az] = off(f, half + 2.6);
      const [bx, bz] = off(f, -(half + 2.6));
      const y = f.y + 7.0;
      const seg = 10;
      let prev: V | null = null;
      for (let i = 0; i <= seg; i++) {
        const t = i / seg;
        const sag = Math.sin(t * Math.PI) * 0.9;
        const p: V = [ax + (bx - ax) * t, y - sag, az + (bz - az) * t];
        if (prev) wire.bar(prev, p, 0.025, "#2a2d33");
        if (i > 0 && i < seg) bulbs.cbox(p[0], p[1] - 0.28, p[2], 0.16, 0.2, 0.16, ["#ffd36b", "#ff8a5c", "#fff2c8", "#8fd6ff", "#ff6b9a"][(i + n) % 5]);
        prev = p;
      }
      // Posts each side.
      for (const [px, pz] of [
        [ax, az],
        [bx, bz],
      ])
        wire.prism(px, stand(px, pz) - 0.05, pz, 0.08, 7.05, 6, "#2f3a44");
      if (n % 2 === 0) lamps.push({ id: "cadence-festoon", x: f.x, y: f.y, z: f.z, yaw: 0, head: { x: f.x, y: y - 0.8, z: f.z }, range: 16, intensity: 1.4 });
      n++;
    }
    baker.geo(wire.geometry(), undefined, "detail", bakedMaterial(), false);
    baker.geo(bulbs.geometry(), undefined, "solid", bakedGlowMaterial(), false);
  }
  yield;

  // --- Paddock: team buses, gazebos, team cars, bikes; podium by the finish.
  const P = plan.paddock;
  {
    const m = new Mesher();
    const cloth = new Mesher();
    // Two rows of three teams: bus along X, the gazebo + bikes + car on its awning side (−Z).
    const paddockCars = new Parking({ surface: (px, pz) => H(px, pz) + 0.05, maxFloat: 0.15 });
    for (let i = 0; i < TEAMS.length; i++) {
      const [c0, c1] = TEAMS[i];
      const row = Math.floor(i / 3);
      const x = P.x0 + 22 + (i % 3) * 34;
      const z = P.z1 - 8 - row * 36;
      const y = stand(x, z);
      const bus = new Mesher();
      teamBus(bus, c0, c1);
      // Along the street, awning side (+X local → towards the street after the turn).
      baker.geo(bus.geometry(trs(x, y, z, -Math.PI / 2)), undefined, "solid");
      // Gazebo + bikes on stands between the bus and the barriers.
      const gx = x - 3;
      const gz = z - 13;
      const gy = stand(gx, gz);
      const gaz = new Mesher();
      const gc = new Mesher();
      gazebo(gaz, gc, c0, c1);
      const GM = trs(gx, gy, gz, rng() * 0.2);
      baker.geo(gaz.geometry(GM), undefined, "detail");
      cloth.pos.push(...transformed(gc, GM));
      cloth.nor.push(...gc.nor);
      cloth.col.push(...gc.col);
      for (let b = 0; b < 4; b++) {
        const bike = roadBike(c0, c1);
        baker.geo(bike, trs(gx - 2.1 + b * 1.4, gy, gz + 0.2, Math.PI / 2), "detail");
      }
      // Team car beside the gazebo (placed through render/props/parking.ts: footprint, wheels on the ground).
      const car = paddockCars.place(carFootprint("car"), x + 8, z - 12, Math.PI / 2, "team car");
      if (car) baker.geo(carGeometry("car", c0).clone(), trs(car.x, car.y, car.z, Math.PI / 2, car.pitch, car.roll), "detail");
    }
    if (!cloth.isEmpty()) {
      const g = fixNormals(cloth.geometry());
      g.setAttribute("sway", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      baker.geo(g, undefined, "detail", clothMaterial(), false);
    }
    // Podium (1-2-3) + backdrop on the harbour apron just past the line (right of travel, the boats behind).
    const pf = line.at(finishS + 28);
    const [px, pz] = off(pf, half + 5.6);
    const py = stand(px, pz);
    m.box(-1, 1, 0, 1.2, -1, 1, "#f4f1ea", 0b110111, "#f6c945");
    m.box(-3, -1, 0, 0.8, -1, 1, "#f4f1ea", 0b110111, "#c9ccd0");
    m.box(1, 3, 0, 0.55, -1, 1, "#f4f1ea", 0b110111, "#d08a2f");
    m.box(-4.5, 4.5, 0, 4.2, -2.2, -1.9, "#1f2a44", 0b110111);
    for (let i = 0; i < 6; i++) m.box(-4.2 + i * 1.5, -3.2 + i * 1.5, 1.4, 3.8, -1.88, -1.86, SPONSORS[i], 0b010000);
    // Local +Z faces the road: the backdrop (local −Z) stands on the water side.
    baker.geo(m.geometry(trs(px, py, pz, Math.atan2(pf.tz, -pf.tx))), undefined, "solid");
    yield;
  }

  // --- Grandstands facing the finish straight (plan.stands): stepped tiers, back wall, a cantilever roof; fans on the tiers.
  const standFans: Fan[] = [];
  {
    const m = new Mesher();
    const TIERS = 7;
    for (const st of plan.stands) {
      // Local frame: +X towards the road (front), Z along the stand.
      const fx = Math.sin(st.yaw);
      const fz = Math.cos(st.yaw);
      // Which way is the road? Face the stand towards the crit.
      const pr = line.project(st.x, st.z);
      const rf = line.at(pr.s);
      const dir = Math.sign((rf.x - st.x) * fx + (rf.z - st.z) * fz) || 1;
      const yaw = Math.atan2(fx * dir, fz * dir) - Math.PI / 2;
      // On the pavement / ground under it: the lowest point of its footprint (sunk on the uphill side, never hovering).
      let y0 = stand(st.x, st.z);
      for (const [a, b] of [
        [st.depth / 2, st.len / 2],
        [st.len / 2, st.depth / 2],
      ])
        for (const [sa, sb] of [
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ])
          y0 = Math.min(y0, stand(st.x + fx * a * sa + fz * b * sb, st.z + fz * a * sa - fx * b * sb));
      const D = st.depth;
      const Lh = st.len / 2;
      const td = D / TIERS;
      for (let t = 0; t < TIERS; t++) {
        const x1 = D / 2 - t * td;
        const x0 = x1 - td;
        const top = 0.6 + t * 0.55;
        // Between the side walls (ends flush with the walls' outer faces would z-fight).
        m.box(x0, x1, 0, top, -Lh + 0.25, Lh - 0.25, t % 2 ? "#c9ccd0" : "#d6d8dc", 0b110111, t % 2 ? "#2f6fd0" : "#3b7be0");
      }
      // Back wall + side walls (sponsor colours), roof on posts.
      const back = -D / 2;
      const topY = 0.6 + (TIERS - 1) * 0.55;
      m.box(back - 0.3, back, 0, topY + 3.4, -Lh, Lh, "#1f2a44", 0b111111);
      for (const sz of [-1, 1]) m.box(back, D / 2, 0, topY + 0.9, sz * Lh - (sz > 0 ? 0.25 : 0), sz * Lh + (sz > 0 ? 0 : 0.25), SPONSORS[(st.z | 0) & 7], 0b111111);
      for (let z = -Lh + 3; z <= Lh - 3; z += 8.5) m.bar([back + 0.2, 0, z], [back + 0.2, topY + 3.6, z], 0.12, "#8d939a");
      m.quad([back - 0.3, topY + 3.4, Lh], [D / 2 + 1.2, topY + 2.9, Lh], [D / 2 + 1.2, topY + 2.9, -Lh], [back - 0.3, topY + 3.4, -Lh], "#f4f1ea");
      m.quad([back - 0.3, topY + 3.25, -Lh], [D / 2 + 1.2, topY + 2.75, -Lh], [D / 2 + 1.2, topY + 2.75, Lh], [back - 0.3, topY + 3.25, Lh], "#c9ccd0");
      // Fascia board along the roof front.
      m.box(D / 2 + 1.1, D / 2 + 1.25, topY + 2.2, topY + 2.9, -Lh, Lh, "#e2483d", 0b111111);
      const M = trs(st.x, y0, st.z, yaw);
      baker.geo(m.geometry(M), undefined, "solid");
      m.pos = [];
      m.nor = [];
      m.col = [];
      // Fans on the tiers (world positions through the same matrix).
      const v = new THREE.Vector3();
      for (let t = 0; t < TIERS; t++) {
        const x = D / 2 - t * td - td * 0.5;
        const top = 0.6 + t * 0.55;
        for (let z = -Lh + 1; z <= Lh - 1; z += 0.75) {
          if (rng() > 0.72) continue;
          v.set(x + (rng() - 0.5) * 0.2, top, z).applyMatrix4(M);
          standFans.push({ x: v.x, y: v.y, z: v.z, yaw: yaw + Math.PI / 2 + (rng() - 0.5) * 0.4, chunk: 9000 + Math.floor((st.z - z) / 30), energy: 1.2 });
        }
      }
    }
  }
  yield;

  // --- Fans.
  const fans: Fan[] = [];
  for (let s = 0; s < L; s += 1.0) {
    const f = line.at(s);
    const dF = Math.abs(wrapD(s - finishS, L));
    const atFinish = dF < 130;
    const climb = onClimb(s);
    for (const side of [1, -1]) {
      const corner = cornerAt(s, side, 6);
      const rows = dF < 60 || climb ? 2 : 1;
      const p = atFinish ? 0.7 : climb ? 0.55 : corner ? 0.6 : 0.1;
      if (mouth(f, side) || offDeck(f, (half + 2) * side)) continue;
      if (dF < 7) continue;
      for (let r = 0; r < rows; r++) {
        if (rng() > p) continue;
        const o = (half + (corner ? 2.6 : 1.45) + r * 0.85 + (rng() - 0.5) * 0.25) * side;
        const [x, z] = off(f, o);
        const jx = x + (rng() - 0.5) * 0.3 * f.tx;
        const jz = z + (rng() - 0.5) * 0.3 * f.tz;
        // Chunks of ~150 m along the lap (distance culling + local LOD).
        if (!offRoads(jx, jz, 0.35)) continue;
        fans.push({ x: jx, y: stand(jx, jz), z: jz, yaw: Math.atan2(f.tz * side, -f.tx * side) + (rng() - 0.5) * 0.6, chunk: Math.floor(s / 75), energy: atFinish ? 1.3 : 1 });
      }
    }
  }
  fans.push(...standFans);
  const crowd = buildCrowd(fans, rng, { far: 280 });
  for (const m of crowd.meshes) root.add(m);
  yield;

  // --- Night: warm pools of light down the whole lap (brighter at the finish), night only.
  const pools = new Sink();
  // Not over junctions (the side roads' surfaces differ from the crit's).
  const sidePts: [number, number][] = [];
  {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < road.xs.length; i++) {
      x0 = Math.min(x0, road.xs[i]);
      x1 = Math.max(x1, road.xs[i]);
      z0 = Math.min(z0, road.zs[i]);
      z1 = Math.max(z1, road.zs[i]);
    }
    for (const r of spec.roads) {
      if (r.id === spec.crit) continue;
      for (let i = 0; i < r.xs.length; i += 2) {
        const x = r.xs[i];
        const z = r.zs[i];
        if (x < x0 - 20 || x > x1 + 20 || z < z0 - 20 || z > z1 + 20) continue;
        if (line.project(x, z).d < 20) sidePts.push([x, z]);
      }
    }
  }
  for (let s = 0; s < L; s += 17) {
    const f = line.at(s);
    const pr = nearFinish(s, 170) ? 11 : 8.5;
    if (sidePts.some(([x, z]) => Math.hypot(x - f.x, z - f.z) < pr + 8)) continue;
    const fin2 = nearFinish(s, 170);
    const [x, z] = off(f, (Math.floor(s / 17) % 2 ? 1 : -1) * 2.5);
    // Draped on the road (a flat disc floats over the slopes; big fan triangles reaching the pavements lift off the tarmac).
    const drape = (px: number, pz: number) => {
      const q = line.at(s + (px - f.x) * f.tx + (pz - f.z) * f.tz);
      const lat = Math.abs((px - q.x) * -q.tz + (pz - q.z) * q.tx);
      return (lat < half + 0.3 ? q.y : Math.max(q.y, H(px, pz))) + 0.07;
    };
    pools.night(drapedPool(x, z, fin2 ? 11 : 8.5, fin2 ? "#8a6a3a" : "#6e5230", 0.12, drape));
  }
  const poolMeshes = pools.build(root, false);

  // --- Assemble.
  const built = yield* baker.buildSteps("cadence-crit-baked");
  root.add(built.root);
  const lod = kitLod(built, 320, 9999);
  const stats = meshStats(root);
  // The banner and the pavé are their own draw calls; register the gantry spots as lamps too.
  for (const sx of [-1, 1]) {
    const [x, z] = off(fin, sx * 2);
    lamps.push(lampRecord(x, fin.y, z, 0, [0, 6.6, 0], 18, 2.6));
  }
  return {
    object: root,
    update: (time, camera) => {
      lod(camera);
      crowd.update(time, camera);
      tickPlateau(time);
      const night = nightFactor() > 0.02;
      for (const p of poolMeshes) p.visible = night;
    },
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh) m.geometry.dispose();
      });
      for (const m of own) m.dispose();
      for (const t of textures) t?.dispose();
    },
    stats,
    lamps,
    floodlights,
  };
}

/** A night pool (colour fading to the rim) in rings, every vertex on the surface `yAt` (cf. plateau `nightPool`). */
function drapedPool(x: number, z: number, r: number, color: string, on: number, yAt: (x: number, z: number) => number) {
  const SEG = 14;
  const RINGS = 5;
  const c = new THREE.Color(color);
  const pos: number[] = [];
  const col: number[] = [];
  const pt = (ring: number, k: number) => {
    const a = (k / SEG) * Math.PI * 2;
    const rr = (ring / RINGS) * r;
    const px = x + Math.cos(a) * rr;
    const pz = z + Math.sin(a) * rr;
    const w = 1 - ring / RINGS;
    return [px, yAt(px, pz), pz, c.r * w, c.g * w, c.b * w];
  };
  const push = (...vs: number[][]) => {
    for (const v of vs) {
      pos.push(v[0], v[1], v[2]);
      col.push(v[3], v[4], v[5]);
    }
  };
  for (let ring = 0; ring < RINGS; ring++) {
    for (let k = 0; k < SEG; k++) {
      const a0 = pt(ring, k);
      const a1 = pt(ring, k + 1);
      const b0 = pt(ring + 1, k);
      const b1 = pt(ring + 1, k + 1);
      if (ring === 0) push(a0, b1, b0);
      else push(a0, b1, b0, a0, a1, b1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute("aOn", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(on), 1));
  return g;
}

const wrapD = (d: number, L: number) => ((((d + L / 2) % L) + L) % L) - L / 2;

function clockFace(sz: number): [V, V, V, V] {
  const z = sz * 0.31;
  const y0 = 7.2 + 0.95;
  const y1 = 7.2 + 1.65;
  return sz > 0
    ? [
        [-1.2, y0, z],
        [1.2, y0, z],
        [1.2, y1, z],
        [-1.2, y1, z],
      ]
    : [
        [1.2, y0, z],
        [-1.2, y0, z],
        [-1.2, y1, z],
        [1.2, y1, z],
      ];
}

/** Mesher contents transformed by a matrix (positions only; normals recomputed by `fixNormals`). */
function transformed(m: Mesher, M: THREE.Matrix4): number[] {
  const v = new THREE.Vector3();
  const out: number[] = [];
  for (let i = 0; i < m.pos.length; i += 3) {
    v.set(m.pos[i], m.pos[i + 1], m.pos[i + 2]).applyMatrix4(M);
    out.push(v.x, v.y, v.z);
  }
  m.pos = [];
  return out;
}

/** Recompute flat normals of a non-indexed geometry (after `transformed` concatenation). */
function fixNormals(g: THREE.BufferGeometry) {
  g.deleteAttribute("normal");
  g.computeVertexNormals();
  return g;
}

function mergeTwo(geos: THREE.BufferGeometry[]) {
  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  for (const g0 of geos) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.push(...(g.attributes.position.array as Float32Array));
    uv.push(...(g.attributes.uv.array as Float32Array));
    nor.push(...(g.attributes.normal.array as Float32Array));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Team bus along local Z (12.5 m), livery c0 / c1. */
function teamBus(m: Mesher, c0: string, c1: string) {
  const W = 2.55;
  m.box(-W / 2, W / 2, 0.45, 1.6, -6.25, 6.25, c0, 0b110011);
  m.box(-W / 2, W / 2, 1.6, 2.9, -6.25, 6.25, "#1d2430", 0b110011);
  m.box(-W / 2, W / 2, 2.9, 3.7, -6.25, 6.25, c1, 0b110111, "#e9ecef");
  // Livery swoosh + windscreen.
  for (const sx of [-1, 1]) m.box(sx > 0 ? W / 2 : -W / 2 - 0.01, sx > 0 ? W / 2 + 0.01 : -W / 2, 1.0, 1.35, -5, 3, c1, sx > 0 ? 1 : 2);
  m.box(-W / 2 + 0.1, W / 2 - 0.1, 1.5, 3.2, 6.25, 6.27, "#2c3846", 0b010000);
  for (const z of [-4.2, -2.9, 4.0]) for (const sx of [-1, 1]) m.box(sx * W / 2 - 0.15, sx * W / 2 + 0.15, 0, 0.9, z - 0.45, z + 0.45, "#1d1f24", 0b110111);
  // Awning out of the side.
  m.quad([W / 2, 3.2, -4], [W / 2, 3.2, 3], [W / 2 + 2.6, 2.6, 3], [W / 2 + 2.6, 2.6, -4], c1);
}

/** 3 × 3 m pop-up gazebo: legs + rails (m), canopy (cloth). */
function gazebo(m: Mesher, cloth: Mesher, c0: string, c1: string) {
  for (const [x, z] of [
    [-1.5, -1.5],
    [1.5, -1.5],
    [-1.5, 1.5],
    [1.5, 1.5],
  ])
    m.bar([x, 0, z], [x, 2.3, z], 0.05, "#c9ccd0");
  const t = 3.05;
  cloth.quad([-1.55, 2.3, 1.55], [1.55, 2.3, 1.55], [0, t, 0], [0, t, 0], c0);
  cloth.tri([1.55, 2.3, 1.55], [1.55, 2.3, -1.55], [0, t, 0], c1);
  cloth.tri([1.55, 2.3, -1.55], [-1.55, 2.3, -1.55], [0, t, 0], c0);
  cloth.tri([-1.55, 2.3, -1.55], [-1.55, 2.3, 1.55], [0, t, 0], c1);
  for (const [a, b] of [
    [
      [-1.55, 1.55],
      [1.55, 1.55],
    ],
    [
      [1.55, -1.55],
      [-1.55, -1.55],
    ],
  ] as [number, number][][])
    cloth.quad([a[0], 2.0, a[1]], [b[0], 2.0, b[1]], [b[0], 2.3, b[1]], [a[0], 2.3, a[1]], c1);
}
