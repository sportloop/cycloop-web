import * as THREE from "three";
import { textGeometry } from "../../props/countryside-geo";
import { pball, pbox, pcyl } from "../../props/kit";
import type { KitBuild, SiteContext } from "../types";
import { Builder, hashN, kitOf, placed, type Frame } from "./common";

/**
 * Saltwind Strand furniture and the Saltings boardwalk:
 *  - `buildTimingGantry`: a road-spanning timing gantry (START / SPLIT /
 *    FINISH) with a clock; the start one has the TT start house and its
 *    ramp on the landward verge;
 *  - `buildPierHead`: the pier-head platform inside the loop deck with a
 *    bandstand, lamps and benches along the pier;
 *  - `buildSaltings`: a bird hide on stilts beside the boardwalk, info
 *    boards at both ends and marker posts in the creeks.
 */

const PAINT = "#f3f1ea";
const BLUE = "#1d5f9e";
const RED = "#d8402f";

/** Gantry across the road at frame `f` (y = road). `landSide` = +1 right of the frame's travel, −1 left. */
export function buildTimingGantry(ctx: SiteContext, f: Frame, half: number, label: string, startHouse: boolean, landSide: 1 | -1): KitBuild {
  const root = new THREE.Group();
  root.name = `feature-gantry-${label.toLowerCase()}`;
  const b = new Builder();
  const span = half + 1.6;
  const yaw = Math.atan2(f.tx, f.tz);
  const H = 6.2;
  for (const s of [-1, 1]) {
    const x = f.x + f.rx * span * s;
    const z = f.z + f.rz * span * s;
    const g = ctx.heightAt(x, z);
    b.vc(pbox(0.55, H + f.y - g + 0.6, 0.55, "#2b3036", x, g - 0.3, z));
    b.vc(pbox(1.1, 0.4, 1.1, "#8a8f96", x, g - 0.2, z));
  }
  // Beam with banner both faces.
  const mid = { x: f.x, y: f.y + H, z: f.z };
  b.vc(placed(pbox(span * 2 + 0.6, 0.5, 0.5, "#2b3036", 0, 0, 0), mid.x, mid.y, mid.z, yaw));
  b.vc(placed(pbox(span * 2 - 0.6, 1.5, 0.22, label === "FINISH" ? RED : BLUE, 0, 0, 0), mid.x, mid.y - 1.55, mid.z, yaw));
  for (const face of [1, -1]) {
    const t = textGeometry(label, 0.9, "#ffffff");
    if (face < 0) t.rotateY(Math.PI);
    t.translate(0, 0, 0.13 * face);
    b.vc(placed(t, mid.x, mid.y - 1.37, mid.z, yaw));
    // Clock box with glowing digits.
    const ox = f.rx * (span - 1.5);
    const oz = f.rz * (span - 1.5);
    b.vc(placed(pbox(2.2, 0.9, 0.3, "#15181c", 0, 0, 0.0), mid.x + ox, mid.y + 0.7, mid.z + oz, yaw));
    const d = textGeometry("00:00", 0.42, "#ffd34d");
    if (face < 0) d.rotateY(Math.PI);
    d.translate(0, 0, 0.17 * face);
    b.glow(placed(d, mid.x + ox, mid.y + 0.92, mid.z + oz, yaw));
  }
  // Timing mat (chequered strip) on the road.
  for (let k = 0; k < 8; k += 1) {
    const a = -half + ((k + 0.5) * 2 * half) / 8;
    b.vc(placed(pbox((2 * half) / 8, 0.03, 0.7, k % 2 ? "#111111" : "#f6f6f6", 0, 0, 0), f.x + f.rx * a, f.y + 0.02, f.z + f.rz * a, yaw + Math.PI / 2));
  }

  if (startHouse) {
    // House on the landward verge, its ramp falling onto the road edge in the travel direction.
    const off = half + 8.5;
    const hx = f.x + f.rx * off * landSide - f.tx * 8;
    const hz = f.z + f.rz * off * landSide - f.tz * 8;
    const g = Math.min(ctx.heightAt(hx, hz), f.y);
    const deck = f.y + 1.3;
    const face = Math.atan2(-f.rx * landSide, -f.rz * landSide);
    // Platform + cabin (open to the road), roof, flags.
    b.vc(placed(pbox(7, deck - g + 0.4, 6, "#c9c1ae", 0, 0, 0), hx, g - 0.4, hz, face));
    b.vc(placed(pbox(7.2, 0.18, 6.2, "#5b4a3a", 0, 0, 0), hx, deck - 0.05, hz, face));
    const back = (u: number, v: number) => ({ x: hx + Math.cos(face) * u + Math.sin(face) * v, z: hz - Math.sin(face) * u + Math.cos(face) * v });
    const bw = back(0, -2.8);
    b.vc(placed(pbox(7, 3, 0.3, PAINT, 0, 0, 0), bw.x, deck, bw.z, face));
    for (const s of [-1, 1]) {
      const sw = back(3.35 * s, -0.4);
      b.vc(placed(pbox(0.3, 3, 4.8, PAINT, 0, 0, 0), sw.x, deck, sw.z, face));
    }
    b.vc(placed(pbox(7.8, 0.3, 6.8, BLUE, 0, 0, 0), hx, deck + 3, hz, face));
    const tb = back(0, 3.05);
    const tt = textGeometry("SALTWIND TT", 0.5, "#ffffff");
    tt.translate(0, 0, 0.18);
    b.vc(placed(pbox(7.8, 0.8, 0.2, BLUE, 0, 0, 0), tb.x, deck + 3.3, tb.z, face));
    b.vc(placed(tt, tb.x, deck + 3.45, tb.z, face));
    // Start hut table + clock on a post.
    const ck = back(-2.4, 1.6);
    b.vc(pcyl(0.07, 0.07, 2.4, "#2b3036", ck.x, deck, ck.z, 6));
    b.vc(placed(pbox(1.1, 1.1, 0.2, "#15181c", 0, 0, 0), ck.x, deck + 2.3, ck.z, face));
    b.glow(placed(pball(0.38, "#ff5a3d", 0, 0, 0, 0.3, 10), ck.x, deck + 2.85, ck.z, face));
    // Ramp: from the platform's road edge down to the road, sloping along travel.
    const rampLen = 7;
    const r0x = f.x + f.rx * (half + 4.2) * landSide - f.tx * 8;
    const r0z = f.z + f.rz * (half + 4.2) * landSide - f.tz * 8;
    const slope = Math.atan2(1.3, rampLen);
    const ramp = pbox(2.6, 0.22, Math.hypot(rampLen, 1.3), "#2f3740", 0, -0.11, 0);
    ramp.rotateX(slope);
    ramp.rotateY(yaw);
    const rmx = r0x + f.tx * (rampLen / 2 + 1);
    const rmz = r0z + f.tz * (rampLen / 2 + 1);
    ramp.translate(rmx, f.y + 0.65, rmz);
    b.vc(ramp);
    const carpet = pbox(1.4, 0.04, Math.hypot(rampLen, 1.3) - 0.3, RED, 0, 0.0, 0);
    carpet.rotateX(slope);
    carpet.rotateY(yaw);
    carpet.translate(rmx, f.y + 0.68, rmz);
    b.vc(carpet);
    // Barrier fence along the verge either side of the gantry.
    for (let k = -6; k <= 6; k += 1) {
      if (Math.abs(k) < 1) continue;
      for (const s of [-1, 1]) {
        if (s === landSide && k < 1 && k > -3) continue;
        const x = f.x + f.rx * (half + 1.2) * s + f.tx * k * 2.6;
        const z = f.z + f.rz * (half + 1.2) * s + f.tz * k * 2.6;
        b.vc(placed(pbox(2.4, 1.0, 0.08, k % 2 ? "#f6f6f6" : BLUE, 0, 0, 0), x, f.y, z, yaw + Math.PI / 2));
      }
    }
  }
  b.build(root);
  return kitOf(root);
}

/** Pier head: round platform inside the loop deck + bandstand; lamps and benches along both legs. */
export function buildPierHead(ctx: SiteContext, centre: { x: number; z: number }, radius: number, deckY: number, legs: Frame[][], half: number): KitBuild {
  const root = new THREE.Group();
  root.name = "feature-pier-head";
  const b = new Builder();
  const r = radius - half - 0.5;
  const plat = new THREE.CylinderGeometry(r, r, 0.4, 24);
  plat.translate(centre.x, deckY - 0.2, centre.z);
  b.vc(paintPlanks(plat));
  for (let k = 0; k < 12; k += 1) {
    const a = (k / 12) * Math.PI * 2;
    for (const rr of [r * 0.45, r - 1]) {
      const x = centre.x + Math.cos(a) * rr;
      const z = centre.z + Math.sin(a) * rr;
      const g = Math.max(-8, ctx.heightAt(x, z));
      b.vc(pcyl(0.35, 0.4, deckY - g + 0.5, "#6a5440", x, g - 0.5, z, 6));
    }
  }
  // Bandstand: 8 posts, white rail, a blue-and-white striped roof, a flag.
  const R = 7;
  for (let k = 0; k < 8; k += 1) {
    const a = (k / 8) * Math.PI * 2;
    b.vc(pcyl(0.14, 0.14, 3.6, PAINT, centre.x + Math.cos(a) * R, deckY + 0.6, centre.z + Math.sin(a) * R, 6));
  }
  b.vc(pcyl(R + 0.4, R + 0.4, 0.6, "#cfc6b4", centre.x, deckY, centre.z, 16));
  const roof = new THREE.ConeGeometry(R + 1.4, 3.2, 8);
  roof.translate(centre.x, deckY + 5.8, centre.z);
  b.vc(stripes(roof, centre));
  b.vc(pcyl(0.08, 0.08, 3, "#eeeeee", centre.x, deckY + 7.2, centre.z, 5));
  b.cloth(pbox(1.6, 1.0, 0.04, RED, centre.x + 0.8, deckY + 9.6, centre.z));
  // Rail round the platform edge (inside the loop deck).
  const n = 36;
  for (let k = 0; k < n; k += 1) {
    const a0 = (k / n) * Math.PI * 2;
    const a1 = ((k + 1) / n) * Math.PI * 2;
    const x0 = centre.x + Math.cos(a0) * (r - 0.3);
    const z0 = centre.z + Math.sin(a0) * (r - 0.3);
    const x1 = centre.x + Math.cos(a1) * (r - 0.3);
    const z1 = centre.z + Math.sin(a1) * (r - 0.3);
    b.vc(
      placed(
        pbox(Math.hypot(x1 - x0, z1 - z0), 0.08, 0.08, PAINT, 0, 0, 0),
        (x0 + x1) / 2,
        deckY + 1.0,
        (z0 + z1) / 2,
        Math.atan2(x1 - x0, z1 - z0) + Math.PI / 2,
      ),
    );
    if (k % 3 === 0) b.vc(pcyl(0.05, 0.05, 1.05, PAINT, x0, deckY, z0, 4));
  }
  // Benches round the platform, inboard of its rail, looking out to sea over
  // the loop deck. (The legs' 7 m deck has no footway: its rail stands 0.3 m
  // off the carriageway, so a bench there stood in the rail and half in the
  // road envelope, where roadClearance trimmed its seat.)
  for (let k = 0; k < 8; k += 1) {
    const a = ((k + 0.5) / 8) * Math.PI * 2;
    const ux = Math.cos(a);
    const uz = Math.sin(a);
    const rr = r - 0.3 - 0.75;
    const yaw = Math.atan2(ux, uz);
    for (const g of benchParts()) b.vc(placed(g, centre.x + ux * rr, deckY, centre.z + uz * rr, yaw));
  }
  // Lamps along the legs, on the rail line.
  for (const leg of legs) {
    let acc = 0;
    for (let i = 1; i < leg.length; i += 1) {
      acc += Math.hypot(leg[i].x - leg[i - 1].x, leg[i].z - leg[i - 1].z);
      if (acc < 18) continue;
      acc = 0;
      const f = leg[i];
      for (const s of [-1, 1]) {
        const x = f.x + f.rx * (half + 0.3) * s;
        const z = f.z + f.rz * (half + 0.3) * s;
        b.vc(pcyl(0.07, 0.1, 3.6, "#2a3a44", x, f.y, z, 6));
        b.vc(pcyl(0.05, 0.05, 0.6, "#2a3a44", x, f.y + 3.6, z, 4));
        b.glow(pball(0.24, "#fff1c4", x, f.y + 4.3, z, 1.3, 6));
      }
    }
  }
  b.build(root);
  return kitOf(root);
}

/** A promenade bench (local: sitter looks +Z, seat centred on the origin, y = deck): closed boxes only. */
function benchParts() {
  const wood = "#8a6a48";
  const iron = "#2a3a44";
  return [
    pbox(1.8, 0.08, 0.46, wood, 0, 0.42, 0.02),
    pbox(1.8, 0.42, 0.07, wood, 0, 0.56, -0.24),
    ...[-0.78, 0.78].flatMap((u) => [pbox(0.07, 0.42, 0.44, iron, u, 0, 0), pbox(0.07, 0.62, 0.07, iron, u, 0.4, -0.24)]),
  ];
}

function paintPlanks(g: THREE.BufferGeometry) {
  const s = g.toNonIndexed();
  const p = s.attributes.position;
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
    c.set(Math.floor(x / 1.2) % 2 ? "#a7845e" : "#9a7754");
    for (let k = 0; k < 3; k += 1) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  s.setAttribute("color", new THREE.BufferAttribute(col, 3));
  s.computeVertexNormals();
  return s;
}

function stripes(g: THREE.BufferGeometry, c: { x: number; z: number }) {
  const s = g.toNonIndexed();
  const p = s.attributes.position;
  const col = new Float32Array(p.count * 3);
  const a = new THREE.Color(BLUE);
  const w = new THREE.Color("#ffffff");
  for (let i = 0; i < p.count; i += 3) {
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3 - c.x;
    const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3 - c.z;
    const k = Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 8);
    const cc = k % 2 ? a : w;
    for (let q = 0; q < 3; q += 1) col.set([cc.r, cc.g, cc.b], (i + q) * 3);
  }
  s.setAttribute("color", new THREE.BufferAttribute(col, 3));
  s.computeVertexNormals();
  return s;
}

/** Saltings: bird hide on stilts beside the boardwalk, info boards at both ends, creek marker posts. */
export function buildSaltings(ctx: SiteContext, deck: Frame[], half: number): KitBuild {
  const root = new THREE.Group();
  root.name = "feature-saltings";
  const b = new Builder();
  // Bird hide off a short spur, at ~60% along, on the seaward (south, +z) side.
  const f = deck[Math.floor(deck.length * 0.6)];
  const side = f.rz > 0 ? 1 : -1;
  const off = half + 9;
  const hx = f.x + f.rx * off * side;
  const hz = f.z + f.rz * off * side;
  const yaw = Math.atan2(f.rx * side, f.rz * side);
  const fl = f.y + 0.6;
  for (const [u, v] of [
    [-2.2, -1.8],
    [2.2, -1.8],
    [-2.2, 1.8],
    [2.2, 1.8],
  ]) {
    const x = hx + Math.cos(yaw) * u + Math.sin(yaw) * v;
    const z = hz - Math.sin(yaw) * u + Math.cos(yaw) * v;
    const g = ctx.heightAt(x, z);
    b.vc(pcyl(0.16, 0.18, fl - g + 0.8, "#5e4a36", x, g - 0.8, z, 5));
  }
  b.vc(placed(pbox(5, 0.2, 4.2, "#8b6b4a", 0, 0, 0), hx, fl - 0.2, hz, yaw));
  b.vc(placed(pbox(4.8, 2.4, 4.0, "#7a5c3e", 0, 0, 0), hx, fl, hz, yaw));
  const slit = { x: hx + Math.sin(yaw) * 2.02, z: hz + Math.cos(yaw) * 2.02 };
  b.vc(placed(pbox(3.6, 0.35, 0.06, "#1b1612", 0, 0, 0), slit.x, fl + 1.45, slit.z, yaw));
  const roof = pbox(5.6, 0.18, 5.0, "#3d4a3a", 0, 0, 0);
  roof.rotateX(-0.12);
  b.vc(placed(roof, hx, fl + 2.45, hz, yaw));
  // Spur walk from the boardwalk.
  const ls = off - 2.1 - half;
  const sm = half + ls / 2;
  b.vc(placed(pbox(1.6, 0.14, ls, "#9c7a55", 0, 0, 0), f.x + f.rx * sm * side, fl - 0.2, f.z + f.rz * sm * side, yaw));
  // Info boards at both ends of the deck.
  for (const e of [deck[3], deck[deck.length - 4]]) {
    const x = e.x + e.rx * (half + 2) * side;
    const z = e.z + e.rz * (half + 2) * side;
    const g = ctx.heightAt(x, z);
    const by = Math.max(g, e.y - 0.3);
    const fy = Math.atan2(-e.rx * side, -e.rz * side);
    // Posts down to the marsh (the board is kept at deck height).
    b.vc(placed(pbox(0.14, by + 1.4 - g, 0.14, "#5e4a36", -0.9, 0, 0), x, g, z, fy));
    b.vc(placed(pbox(0.14, by + 1.4 - g, 0.14, "#5e4a36", 0.9, 0, 0), x, g, z, fy));
    const board = pbox(2.2, 1.2, 0.1, "#2f6a4f", 0, 0, 0);
    board.rotateX(-0.35);
    b.vc(placed(board, x, by + 1.2, z, fy));
    const t = textGeometry("SALTINGS", 0.24, "#ffffff");
    t.rotateX(-0.35);
    t.translate(0, 0.25, 0.1);
    b.vc(placed(t, x, by + 1.5, z, fy));
  }
  // Creek marker posts (red tops) every ~70 m out in the marsh.
  for (let i = 10; i < deck.length; i += 35) {
    const e = deck[i];
    const s = i % 2 ? 1 : -1;
    const x = e.x + e.rx * (half + 14 + 6 * hashN(i, 2)) * s;
    const z = e.z + e.rz * (half + 14 + 6 * hashN(i, 2)) * s;
    const g = ctx.heightAt(x, z);
    b.vc(pcyl(0.09, 0.11, 2.4, "#6a5440", x, g - 0.4, z, 5));
    b.vc(pcyl(0.12, 0.12, 0.35, RED, x, g + 2.0, z, 6));
  }
  b.build(root);
  return kitOf(root);
}
