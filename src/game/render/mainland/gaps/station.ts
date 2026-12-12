import * as THREE from "three";
import { createRng } from "../../../core/math";
import { at, mergeParts, paint, textGeometry, type Geo } from "../../props/countryside-geo";
import { pbox, pcyl } from "../../props/kit";
import type { KitLamp } from "../castle";
import type { KitBuild, SiteContext } from "../types";
import { registerBuilding } from "../standalone";
import { Sink, finishBuild, nightPool, nightQuad, tickPlateau, trs } from "../plateau/common";

/**
 * A railway terminus at grade: buffer stop, a 150 m platform along the last
 * of the line (following its curve), a glazed canopy, a two-storey head
 * building across the end of the tracks with its name on the gable and the
 * entrance facing the forecourt (and the road beyond), lamps, benches, name
 * boards, a trolley. Optionally a water tower for the locos.
 *
 * Local frame per piece: +X out past the buffers, +Z the platform side.
 * Draw calls: static VC, glow, night glow (3).
 */

export type StationSpec = {
  name: string;
  /** Rail top at line distance `s` from the buffers (increasing into the line). */
  railAt: (s: number) => { x: number; y: number; z: number };
  /** Which side of the line (looking out past the buffers) the platform is on: +1 left (+Z), −1 right. */
  side: 1 | -1;
  /** Platform length (m). Default 150. */
  platform?: number;
  /** Water tower + crane at the platform's far end. */
  waterTower?: boolean;
  /** A paved drive from the forecourt to this point (the road's edge). */
  approachTo?: { x: number; z: number };
};

export type StationBuild = KitBuild & { lamps: KitLamp[]; footprints: { x: number; z: number; r: number }[] };

const EDGE = 1.75;
const PW = 6;
const PH = 0.9;

const WALL = "#efe2c4";
const TRIM = "#c9b48e";
const ROOF = "#c8643f";
const IRON = "#2f6a4f";
const BRICK = "#b46a4c";

/** Gable roof (ridge along local Z) of width w, depth d, rise h, sitting at y = 0. */
function gable(w: number, d: number, h: number, hex: string): Geo {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(0, h);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
  g.translate(0, 0, -d / 2);
  return paint(g, hex);
}

function lampPost(): Geo {
  return mergeParts([pcyl(0.07, 0.1, 3.6, IRON, 0, 0, 0, 6), pbox(0.5, 0.06, 0.08, IRON, 0.2, 3.45, 0), pcyl(0.16, 0.12, 0.35, "#26302c", 0.42, 3.1, 0, 6)]);
}

function bench(): Geo {
  return mergeParts([
    pbox(1.8, 0.07, 0.45, "#a8703f", 0, 0.44, 0),
    pbox(1.8, 0.4, 0.06, "#a8703f", 0, 0.55, -0.22),
    ...[-0.75, 0.75].map((x) => pbox(0.08, 0.44, 0.45, IRON, x, 0, 0)),
  ]);
}

function nameBoard(name: string): Geo {
  const w = Math.max(3, name.length * 0.42 + 0.8);
  const g: Geo[] = [pbox(0.1, 2.2, 0.1, IRON, -w / 2 + 0.2, 0, 0), pbox(0.1, 2.2, 0.1, IRON, w / 2 - 0.2, 0, 0), pbox(w, 0.75, 0.1, "#1f3f66", 0, 2.1, 0), pbox(w - 0.2, 0.6, 0.12, "#f6f4ee", 0, 2.17, 0)];
  const t = textGeometry(name, 0.34, "#1f3f66", 0.5);
  g.push(at(t, 0, 2.3, 0.08));
  const back = textGeometry(name, 0.34, "#1f3f66", 0.5).rotateY(Math.PI);
  g.push(at(back, 0, 2.3, -0.08));
  return mergeParts(g);
}

/** Two-storey head building, entrance on +X, platform doors on −X. Origin at the centre of its footprint, floor at y = 0. */
function headBuilding(name: string, W: number, D: number, sink: Sink, m: THREE.Matrix4, plinth: number) {
  const H = 8;
  const p: Geo[] = [];
  p.push(pbox(D + 0.6, plinth + 0.35, W + 0.6, TRIM, 0, -plinth, 0));
  p.push(pbox(D, H, W, WALL, 0, 0, 0));
  // String course + cornice.
  p.push(pbox(D + 0.3, 0.3, W + 0.3, TRIM, 0, 3.9, 0));
  p.push(pbox(D + 0.5, 0.4, W + 0.5, TRIM, 0, H - 0.1, 0));
  // Quoins.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let k = 0; k < 9; k++) p.push(pbox(0.45, 0.42, 0.45, k % 2 ? TRIM : "#ddd0b0", sx * (D / 2 - 0.15), k * 0.9, sz * (W / 2 - 0.15)));
  // Hipped-ish roof: a gable along Z plus end cheeks.
  p.push(at(gable(D + 1.0, W + 1.0, 3.2, ROOF), 0, H + 0.3, 0));
  // Central entrance pavilion (+X): a little forward, with its own gable and the name.
  const pw = 8;
  p.push(pbox(1.2, H + 1.6, pw, WALL, D / 2 + 0.5, 0, 0));
  p.push(at(gable(pw + 0.8, 2.0, 2.4, ROOF).rotateY(Math.PI / 2), D / 2 + 0.6, H + 1.6, 0));
  p.push(pbox(1.3, 0.35, pw + 0.4, TRIM, D / 2 + 0.55, H + 1.4, 0));
  // Clock in the pavilion gable.
  const clock = new THREE.CylinderGeometry(0.85, 0.85, 0.2, 20).rotateZ(Math.PI / 2);
  p.push(paint(at(clock, D / 2 + 1.2, H + 2.35, 0), "#f6f4ee"));
  p.push(paint(at(new THREE.TorusGeometry(0.85, 0.08, 4, 20).rotateY(Math.PI / 2), D / 2 + 1.25, H + 2.35, 0), IRON));
  p.push(pbox(0.05, 0.6, 0.08, "#222", D / 2 + 1.33, H + 2.3, 0));
  p.push(paint(at(new THREE.BoxGeometry(0.05, 0.08, 0.45), D / 2 + 1.33, H + 2.35, 0.2), "#222"));
  // Name across the pavilion.
  p.push(pbox(0.12, 1.0, pw - 0.6, "#1f3f66", D / 2 + 1.12, H - 0.6, 0));
  const txt = textGeometry(name, Math.min(0.62, (pw - 1.2) / (name.length * 0.75)), "#f6f4ee", 0.5).rotateY(Math.PI / 2);
  p.push(at(txt, D / 2 + 1.2, H - 0.42, 0));
  // Entrance: three arched doorways (dark) with fanlights.
  for (const z of [-2.4, 0, 2.4]) {
    p.push(pbox(0.1, 3.0, 1.6, "#3b2d26", D / 2 + 1.12, 0, z));
    p.push(paint(at(new THREE.CylinderGeometry(0.8, 0.8, 0.1, 10, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateY(Math.PI / 2), D / 2 + 1.12, 3.0, z), "#3b2d26"));
  }
  // Windows: two rows along both long faces and the platform face.
  const win = (x: number, y: number, z: number, ry: number) => {
    const g = mergeParts([pbox(1.2, 1.7, 0.12, "#3c4a5a", 0, 0, 0), pbox(1.45, 0.18, 0.2, TRIM, 0, -0.1, 0), pbox(1.45, 0.25, 0.2, TRIM, 0, 1.7, 0)]);
    g.applyMatrix4(trs(x, y, z, ry));
    p.push(g);
    sink.night(nightQuad(x, y + 0.85, z, ry, 1.1, 1.5, "#ffc070", 0.3 + ((x * 7 + z * 3) % 1 + 1) % 1 * 0.3, 0.09), m);
  };
  for (const y of [1.0, 4.8]) {
    for (let k = -2; k <= 2; k++) {
      const z = k * (W / 5.2);
      if (Math.abs(z) > pw / 2 + 0.5 || y > 4) win(D / 2 + (Math.abs(z) < pw / 2 ? 1.12 : 0.02), y, z, Math.PI / 2);
      win(-D / 2 - 0.02, y, z, -Math.PI / 2);
    }
    for (const x of [-D / 4, D / 4]) for (const s of [-1, 1]) win(x, y, s * (W / 2 + 0.02), s > 0 ? 0 : Math.PI);
  }
  // Platform-side doors.
  for (const z of [-W / 4, W / 4]) p.push(pbox(0.1, 2.6, 1.4, "#5b3a2a", -D / 2 - 0.05, 0, z));
  // Chimneys.
  for (const z of [-W / 2 + 2, W / 2 - 2]) p.push(pbox(0.9, 2.6, 0.9, BRICK, 0, H + 1.2, z));
  sink.vc(mergeParts(p), m);
}

export function buildStation(ctx: SiteContext, spec: StationSpec): StationBuild {
  const { heightAt } = ctx;
  const rng = createRng(ctx.seed);
  const root = new THREE.Group();
  root.name = `station:${spec.name}`;
  const sink = new Sink();
  const lamps: KitLamp[] = [];
  const side = spec.side;
  const PL = spec.platform ?? 150;

  /** Frame at line distance s: origin on the rail top, +X out past the buffers, +Z = platform side. */
  const frame = (s: number) => {
    const p = spec.railAt(s);
    const a = spec.railAt(Math.max(0, s - 2));
    const b = spec.railAt(s + 2);
    const ox = a.x - b.x;
    const oz = a.z - b.z;
    const l = Math.hypot(ox, oz) || 1;
    const yaw = Math.atan2(-oz / l, ox / l);
    // trs maps local +Z to (sin yaw, cos yaw); flip by mirroring the local z when the platform is on the right.
    const nx = Math.sin(yaw) * side;
    const nz = Math.cos(yaw) * side;
    return { p, ox: ox / l, oz: oz / l, nx, nz, yaw };
  };
  /** World point at local (along the frame's +X offset u, across v) of the frame at s. */
  const W = (f: ReturnType<typeof frame>, u: number, v: number) => ({ x: f.p.x + f.ox * u + f.nx * v, z: f.p.z + f.oz * u + f.nz * v });
  const M = (f: ReturnType<typeof frame>, u: number, v: number, y: number, yaw = 0) => {
    const q = W(f, u, v);
    return trs(q.x, y, q.z, f.yaw + yaw);
  };
  const zs = (v: number) => v * side; // local z for "v across towards the platform"

  // --- Platform: 6 m pieces along the line (it curves), brick face, stone coping, tactile edge.
  const top = spec.railAt(0).y + PH;
  const seg = 6;
  for (let s = 0; s < PL; s += seg) {
    const f = frame(s + seg / 2);
    const ground = Math.min(heightAt(W(f, 0, EDGE + 0.5).x, W(f, 0, EDGE + 0.5).z), heightAt(W(f, 0, EDGE + PW).x, W(f, 0, EDGE + PW).z));
    const y = f.p.y + PH;
    const h = y - ground + 0.6;
    const g = mergeParts([
      pbox(seg + 0.05, h, PW, BRICK, 0, -h, zs(EDGE + PW / 2)),
      pbox(seg + 0.05, 0.12, PW - 0.6, "#cfc8bb", 0, -0.12, zs(EDGE + PW / 2 + 0.3)),
      pbox(seg + 0.05, 0.14, 0.6, "#ece6d8", 0, -0.13, zs(EDGE + 0.3)),
      pbox(seg + 0.05, 0.02, 0.35, "#f2c94c", 0, 0, zs(EDGE + 0.75)),
    ]);
    sink.vc(g, trs(f.p.x, y, f.p.z, f.yaw));
  }
  // Concourse round the buffer end (and across the end of the track), level with the platform.
  const f0 = frame(0);
  {
    const ground = heightAt(f0.p.x, f0.p.z);
    const h = top - ground + 0.6;
    sink.vc(mergeParts([pbox(6, h, PW + EDGE + 8, BRICK, 3.5, -h, zs((EDGE + PW - 8) / 2)), pbox(6, 0.12, PW + EDGE + 8, "#cfc8bb", 3.5, -0.12, zs((EDGE + PW - 8) / 2))]), trs(f0.p.x, top, f0.p.z, f0.yaw));
  }
  // Buffer stop: red beam, two buffers, raked struts.
  sink.vc(
    mergeParts([
      pbox(0.5, 0.6, 2.8, "#c0392b", -0.2, 0.55, 0),
      ...[-0.8, 0.8].map((z) => paint(at(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 8).rotateZ(Math.PI / 2), -0.7, 1.05, z), "#2a2830")),
      ...[-0.72, 0.72].map((z) => paint(at(new THREE.BoxGeometry(2.2, 0.16, 0.16).rotateZ(0.45), 0.5, 0.55, z), "#2a2830")),
      pbox(0.4, 0.4, 0.4, "#f6f4ee", -0.2, 1.15, 0),
    ]),
    trs(f0.p.x, f0.p.y - 0.2, f0.p.z, f0.yaw)
  );

  // --- Canopy over the first 66 m: columns on the back line, a roof sloping to the track, valance.
  const CAN = Math.min(PL - 6, 66);
  for (let s = 0; s < CAN; s += seg) {
    const f = frame(s + seg / 2);
    const y = f.p.y + PH;
    const parts: Geo[] = [];
    const roof = new THREE.BoxGeometry(seg + 0.05, 0.18, PW + 0.6);
    roof.rotateX(0.12 * side);
    parts.push(paint(at(roof, 0, 4.6, zs(EDGE + PW / 2 + 0.1)), "#8a9aa6"));
    // Valance (sawtooth board along the track edge).
    for (let k = 0; k < 6; k++) parts.push(paint(at(new THREE.ConeGeometry(0.42, 0.55, 3).rotateX(Math.PI).rotateY(Math.PI / 2), -seg / 2 + 0.5 + k, 4.05, zs(EDGE + 0.15)), "#f6f4ee"));
    parts.push(pbox(seg + 0.05, 0.3, 0.08, "#f6f4ee", 0, 4.35, zs(EDGE + 0.12)));
    if ((s / seg) % 2 === 0) {
      parts.push(pcyl(0.12, 0.14, 4.9, IRON, -seg / 2, 0, zs(EDGE + PW - 0.9), 8));
      parts.push(paint(at(new THREE.BoxGeometry(0.12, 0.12, PW - 1.2).rotateX(0.12 * side), -seg / 2, 4.45, zs(EDGE + PW / 2 - 0.2)), IRON));
    }
    sink.vc(mergeParts(parts), trs(f.p.x, y, f.p.z, f.yaw));
  }

  // --- Platform furniture: lamps, benches, name boards, a trolley, planters.
  for (let s = 8; s < PL - 4; s += 22) {
    const f = frame(s);
    const q = W(f, 0, EDGE + PW - 0.6);
    const m = trs(q.x, top, q.z, f.yaw - (side > 0 ? Math.PI / 2 : -Math.PI / 2));
    sink.vc(lampPost(), m);
    const head = new THREE.Vector3(0.42, 3.25, 0).applyMatrix4(m);
    sink.glow(paint(at(new THREE.SphereGeometry(0.14, 8, 6), 0.42, 3.25, 0), "#ffe2a0"), m);
    lamps.push({ id: "harbour-street-lamp", x: q.x, y: top, z: q.z, yaw: f.yaw, head: { x: head.x, y: head.y, z: head.z }, range: 13, intensity: 2.6 });
    sink.night(nightPool(head.x, top, head.z, 4.5, "#7a5a2c", 0.12));
  }
  for (const s of [18, 40, 62, 96, 128]) {
    if (s > PL - 4) continue;
    const f = frame(s);
    sink.vc(bench(), M(f, 0, EDGE + PW - 1.4, top, side > 0 ? Math.PI : 0));
  }
  for (const s of [30, PL - 20]) {
    const f = frame(s);
    sink.vc(nameBoard(spec.name), M(f, 0, EDGE + PW / 2 + 0.6, top, 0));
  }
  {
    // Luggage trolley with trunks.
    const f = frame(12);
    const g = mergeParts([pbox(2.2, 0.1, 1.1, "#7a5432", 0, 0.5, 0), ...[-0.8, 0.8].map((x) => pcyl(0.25, 0.25, 0.1, "#2a2830", x, 0.2, 0.6, 8)), pbox(0.9, 0.55, 0.6, "#5e2330", -0.4, 0.6, 0), pbox(0.7, 0.4, 0.5, "#2f6a4f", 0.5, 0.6, 0.1), pbox(0.08, 0.9, 1.0, IRON, 1.1, 0.5, 0)]);
    sink.vc(g, M(f, 0, EDGE + 2.6, top, 0.2));
    for (const s of [24, 50]) {
      const fp = frame(s);
      sink.vc(mergeParts([pbox(0.9, 0.55, 0.9, "#9a6a40", 0, 0, 0), ...Array.from({ length: 5 }, (_, k) => pcyl(0.15, 0.05, 0.6, k % 2 ? "#e2483d" : "#f6c945", -0.25 + (k % 3) * 0.25, 0.5, -0.2 + (k % 2) * 0.35, 6))]), M(fp, 0, EDGE + PW - 0.7, top, 0));
    }
  }

  // --- Head building across the end of the line, entrance towards the forecourt.
  const D = 12;
  const BW = 24;
  const bu = 6 + D / 2;
  const bv = (EDGE + PW - 8) / 2 + 1;
  const bc = W(f0, bu, bv);
  let lo = Infinity;
  for (const du of [-D / 2, D / 2]) for (const dv of [-BW / 2, BW / 2]) {
    const q = W(f0, bu + du, bv + dv);
    lo = Math.min(lo, heightAt(q.x, q.z));
  }
  const floor = Math.max(top, lo + 0.2);
  registerBuilding({ name: `${spec.name} station`, x: bc.x, z: bc.z, w: D, d: BW, yaw: f0.yaw, floor });
  headBuilding(spec.name.toUpperCase(), BW, D, sink, trs(bc.x, floor, bc.z, f0.yaw), floor - lo + 0.3);
  // Forecourt: a paved apron beyond the entrance, bollards, a bike rack, two lamps.
  {
    const parts: Geo[] = [];
    const apron = (u0: number, u1: number, v0: number, v1: number) => {
      const n = 6;
      const pos: number[] = [];
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const c = [
            [u0 + ((u1 - u0) * i) / n, v0 + ((v1 - v0) * j) / n],
            [u0 + ((u1 - u0) * (i + 1)) / n, v0 + ((v1 - v0) * j) / n],
            [u0 + ((u1 - u0) * (i + 1)) / n, v0 + ((v1 - v0) * (j + 1)) / n],
            [u0 + ((u1 - u0) * i) / n, v0 + ((v1 - v0) * (j + 1)) / n],
          ].map(([u, v]) => {
            const q = W(f0, u, v);
            return [q.x, heightAt(q.x, q.z) + 0.06, q.z];
          });
          for (const k of [0, 1, 2, 0, 2, 3]) pos.push(...c[k]);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      if ((g.attributes.normal as THREE.BufferAttribute).getY(0) < 0) {
        const a = g.attributes.position.array as Float32Array;
        for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) [a[i + 3 + k], a[i + 6 + k]] = [a[i + 6 + k], a[i + 3 + k]];
        g.computeVertexNormals();
      }
      parts.push(paint(g, "#d9d0bf"));
    };
    apron(bu + D / 2, bu + D / 2 + 26, bv - BW / 2 - 4, bv + BW / 2 + 4);
    if (spec.approachTo) {
      // Drive: a draped 6 m strip from the forecourt's outer edge to the road.
      const a0 = W(f0, bu + D / 2 + 24, bv);
      const dx = spec.approachTo.x - a0.x;
      const dz = spec.approachTo.z - a0.z;
      const len = Math.hypot(dx, dz);
      if (len > 4) {
        const ux = dx / len;
        const uz = dz / len;
        const pos: number[] = [];
        const n = Math.max(1, Math.ceil(len / 6));
        const P = (t: number, v: number) => {
          const x = a0.x + ux * t - uz * v;
          const z = a0.z + uz * t + ux * v;
          return [x, heightAt(x, z) + 0.07, z];
        };
        for (let i = 0; i < n; i++) {
          const t0 = (len * i) / n;
          const t1 = (len * (i + 1)) / n;
          const q = [P(t0, -3), P(t1, -3), P(t1, 3), P(t0, 3)];
          for (const k of [0, 1, 2, 0, 2, 3]) pos.push(...q[k]);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        g.computeVertexNormals();
        if ((g.attributes.normal as THREE.BufferAttribute).getY(0) < 0) {
          const a = g.attributes.position.array as Float32Array;
          for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) [a[i + 3 + k], a[i + 6 + k]] = [a[i + 6 + k], a[i + 3 + k]];
          g.computeVertexNormals();
        }
        parts.push(paint(g, "#cbc2b0"));
      }
    }
    sink.vc(mergeParts(parts));
    for (let k = 0; k < 7; k++) {
      const q = W(f0, bu + D / 2 + 24, bv - 9 + k * 3);
      sink.vc(pcyl(0.14, 0.16, 0.9, IRON, 0, 0, 0, 6), trs(q.x, heightAt(q.x, q.z), q.z));
    }
    const rk = W(f0, bu + D / 2 + 5, bv + BW / 2 - 2);
    const rack: Geo[] = [];
    for (let k = 0; k < 5; k++) rack.push(paint(at(new THREE.TorusGeometry(0.4, 0.04, 4, 10, Math.PI), k * 0.8 - 1.6, 0.1, 0), "#8c949e"));
    sink.vc(mergeParts(rack), trs(rk.x, heightAt(rk.x, rk.z), rk.z, f0.yaw));
    for (const dv of [-BW / 2 - 2, BW / 2 + 2]) {
      const q = W(f0, bu + D / 2 + 3, bv + dv);
      const y = heightAt(q.x, q.z);
      const m = trs(q.x, y, q.z, f0.yaw);
      sink.vc(lampPost(), m);
      sink.glow(paint(at(new THREE.SphereGeometry(0.14, 8, 6), 0.42, 3.25, 0), "#ffe2a0"), m);
      const head = new THREE.Vector3(0.42, 3.25, 0).applyMatrix4(m);
      lamps.push({ id: "harbour-street-lamp", x: q.x, y, z: q.z, yaw: f0.yaw, head: { x: head.x, y: head.y, z: head.z }, range: 13, intensity: 2.6 });
    }
  }
  const footprints = [{ x: bc.x, z: bc.z, r: 16 }];

  // --- Water tower + crane for the locos at the far end of the platform.
  if (spec.waterTower) {
    const f = frame(PL + 14);
    const q = W(f, 0, -7);
    const y = heightAt(q.x, q.z);
    const t: Geo[] = [];
    for (const [x, z] of [
      [-1.6, -1.6],
      [1.6, -1.6],
      [-1.6, 1.6],
      [1.6, 1.6],
    ]) t.push(pbox(0.5, 6, 0.5, BRICK, x, -0.5, z));
    t.push(pbox(4.2, 0.4, 4.2, TRIM, 0, 5.5, 0));
    t.push(pcyl(2.3, 2.3, 3.2, "#5b6b74", 0, 5.9, 0, 14));
    for (const yy of [6.6, 7.8, 8.8]) t.push(pcyl(2.36, 2.36, 0.12, "#3a4248", 0, yy, 0, 14));
    t.push(pcyl(2.6, 2.4, 0.3, "#3a4248", 0, 9.1, 0, 14));
    sink.vc(mergeParts(t), trs(q.x, y, q.z, f.yaw));
    const c = W(f, -6, -2.8);
    const crane = mergeParts([pcyl(0.18, 0.22, 4.2, IRON, 0, 0, 0, 8), pbox(0.2, 0.2, 2.6, IRON, 0, 3.9, 1.2), pcyl(0.14, 0.14, 1.2, "#2a2830", 0, 2.8, 2.4, 6)]);
    sink.vc(crane, trs(c.x, heightAt(c.x, c.z), c.z, f.yaw + (side > 0 ? Math.PI : 0)));
    footprints.push({ x: q.x, z: q.z, r: 4 });
  }

  void rng;
  sink.build(root);
  const build = finishBuild(root, (t) => tickPlateau(t));
  return { ...build, lamps, footprints };
}
