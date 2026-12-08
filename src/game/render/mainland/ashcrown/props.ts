import * as THREE from "three";
import { at, mergeParts, paint, type Geo } from "../../props/countryside-geo";
import { pball, pbar, pbox, pcyl, prod, rbox, v3 } from "../../props/kit";
import { rockGeo } from "../../props/landmarks-kit";

/**
 * Mount Ashcrown's props as painted geometry (vertex colours, local space,
 * ground at y = 0, +Z = front) for the kit baker: wind-bent pines, forest
 * pines, volcanic rocks and cairns, Armco, the KOM gantry, the summit café,
 * the observatory, railings and a campervan.
 */

export const ASH = {
  rock: ["#5b524c", "#6c625a", "#4a4440", "#7b7068"],
  scree: ["#8a7c6e", "#766a5f", "#9b8d7d"],
  sulphur: "#e8d04a",
  wall: "#a59a8a",
  wallDark: "#8b8173",
  coping: "#d3c9b6",
  pineTrunk: "#6e4a32",
  pine: ["#2f6b45", "#3a7a4c", "#285c3d", "#44875a"],
  bentPine: ["#3f7748", "#4e8a52", "#356a40"],
  armco: "#c9ced4",
  post: "#8d949b",
  white: "#f6f3ec",
  red: "#e2262e",
  timber: "#9a6a43",
  timberDark: "#6f4a2e",
  roofSlate: "#5b6270",
  dome: "#f2f2ee",
  asphalt: "#4a505c",
  kerbRed: "#d8473b",
};

const pickC = (rng: () => number, a: readonly string[]) => a[Math.floor(rng() * a.length) % a.length];

/** A pine bent by the prevailing wind (leans and streams towards +X), ~6–9 m. */
export function bentPine(rng: () => number): Geo {
  const parts: Geo[] = [];
  const h = 5.5 + rng() * 3.5;
  const lean = 0.35 + rng() * 0.35;
  // Trunk: three bent segments.
  let p = v3(0, 0, 0);
  const segs = 3;
  for (let k = 1; k <= segs; k += 1) {
    const f = k / segs;
    const q = v3(Math.sin(f * 1.3) * lean * h * 0.55, f * h * 0.85, (rng() - 0.5) * 0.3);
    parts.push(prod(p, q, 0.22 * (1 - f * 0.55), ASH.pineTrunk, 5));
    p = q;
  }
  // Canopy: flat tiers streamed downwind.
  const tiers = 3 + Math.floor(rng() * 2);
  const col = pickC(rng, ASH.bentPine);
  for (let k = 0; k < tiers; k += 1) {
    const f = 0.45 + (k / tiers) * 0.55;
    const r = (1.9 - k * 0.32) * (0.85 + rng() * 0.3);
    const g = new THREE.IcosahedronGeometry(1, 0);
    g.scale(r * 1.35, 0.42 + rng() * 0.12, r * 0.85);
    parts.push(at(paint(g, col), Math.sin(f * 1.3) * lean * h * 0.55 + r * 0.45, f * h * 0.85 + 0.25, 0));
  }
  return mergeParts(parts);
}

/** A forest pine (straight, layered cone), height `h`. */
export function forestPine(rng: () => number, h: number): Geo {
  const parts: Geo[] = [pcyl(0.14 * h * 0.08 + 0.12, 0.22 + h * 0.012, h * 0.35, ASH.pineTrunk, 0, 0, 0, 5)];
  const col = pickC(rng, ASH.pine);
  const tiers = 3;
  for (let k = 0; k < tiers; k += 1) {
    const f = k / tiers;
    const r = h * (0.3 - f * 0.07);
    const ch = h * (0.42 - f * 0.06);
    const g = new THREE.ConeGeometry(r, ch, 7);
    parts.push(at(paint(g, col), 0, h * 0.25 + f * h * 0.24 + ch / 2, 0));
  }
  return mergeParts(parts);
}

/** A low scrubby bush (juniper / broom). */
export function scrub(rng: () => number): Geo {
  const g = new THREE.IcosahedronGeometry(0.8 + rng() * 0.7, 0);
  g.scale(1.3, 0.55, 1);
  return at(paint(g, rng() < 0.3 ? "#b9a43a" : "#5c7a3e"), 0, 0.25, 0);
}

/** A volcanic boulder, radius ~r. */
export function boulder(rng: () => number, r: number, palette: readonly string[] = ASH.rock): Geo {
  return paint(rockGeo(rng, r, 0.55 + rng() * 0.3), pickC(rng, palette));
}

/** A cairn: stacked flat stones, ~1–1.6 m. */
export function cairn(rng: () => number): Geo {
  const parts: Geo[] = [];
  let y = 0;
  const n = 5 + Math.floor(rng() * 4);
  for (let k = 0; k < n; k += 1) {
    const r = 0.55 * (1 - k / (n + 2)) + rng() * 0.08;
    const g = new THREE.CylinderGeometry(r * 0.9, r, 0.16 + rng() * 0.08, 6);
    g.rotateY(rng() * 3);
    parts.push(at(paint(g, pickC(rng, ASH.scree)), (rng() - 0.5) * 0.08, y + 0.1, (rng() - 0.5) * 0.08));
    y += 0.17 + rng() * 0.05;
  }
  return mergeParts(parts);
}

/** Armco crash barrier along a polyline of (x, y, z) points (posts every ~4 m), in world space. */
export function armco(pts: THREE.Vector3[]): Geo {
  const parts: Geo[] = [];
  let acc = 0;
  for (let i = 0; i < pts.length; i += 1) {
    if (i > 0) {
      const a = pts[i - 1];
      const b = pts[i];
      parts.push(pbar(v3(a.x, a.y + 0.62, a.z), v3(b.x, b.y + 0.62, b.z), 0.32, ASH.armco, 0.08));
      acc += a.distanceTo(b);
    }
    if (i === 0 || acc >= 3.8 || i === pts.length - 1) {
      const p = pts[i];
      parts.push(pbox(0.12, 0.8, 0.12, ASH.post, p.x, p.y - 0.1, p.z));
      acc = 0;
    }
  }
  return mergeParts(parts);
}

/** Viewpoint railing: posts + two rails, along a world polyline. */
export function railing(pts: THREE.Vector3[]): Geo {
  const parts: Geo[] = [];
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    parts.push(pcyl(0.05, 0.05, 1.1, ASH.timberDark, p.x, p.y, p.z, 5));
    if (i > 0) {
      const a = pts[i - 1];
      parts.push(prod(v3(a.x, a.y + 1.05, a.z), v3(p.x, p.y + 1.05, p.z), 0.045, ASH.timber, 5));
      parts.push(prod(v3(a.x, a.y + 0.55, a.z), v3(p.x, p.y + 0.55, p.z), 0.035, ASH.timber, 5));
    }
  }
  return mergeParts(parts);
}

/** KOM gantry frame over a road `width` m wide (the banner is printed separately): local X across. */
export function gantryFrame(width: number, height: number): Geo {
  const parts: Geo[] = [];
  for (const sx of [-1, 1]) {
    parts.push(rbox(0.5, height + 1.4, 0.5, ASH.white, (sx * width) / 2, 0, 0, 0.06));
    parts.push(pbox(0.9, 0.3, 0.9, "#9a9a9a", (sx * width) / 2, 0, 0));
    // Polka dots up the legs.
    for (let k = 0; k < 6; k += 1) parts.push(pball(0.12, ASH.red, (sx * width) / 2 + (k % 2 ? 0.26 : -0.26) * 0, 0.8 + k * ((height + 0.4) / 6), 0.26, 1, 5));
  }
  parts.push(rbox(width + 0.6, 1.5, 0.4, ASH.white, 0, height, 0, 0.06));
  return mergeParts(parts);
}

/** Summit café / mountain hut: stone ground floor, timber upper, slate roof, terrace. Footprint ~14 × 10 m, front +Z. */
export function summitCafe(): Geo {
  const parts: Geo[] = [];
  const W = 14;
  const D = 9;
  parts.push(rbox(W, 3.4, D, "#b8ab96", 0, 0, 0, 0.12));
  parts.push(rbox(W - 0.6, 2.6, D - 0.6, "#c99a62", 0, 3.4, 0, 0.08));
  // Pitched slate roof (ridge along X).
  const roof = new THREE.BufferGeometry();
  const hw = W / 2 + 0.8;
  const hd = D / 2 + 0.9;
  const y0 = 6;
  const y1 = 9.3;
  const P = [
    [-hw, y0, hd], [hw, y0, hd], [hw, y1, 0], [-hw, y0, hd], [hw, y1, 0], [-hw, y1, 0],
    [hw, y0, -hd], [-hw, y0, -hd], [-hw, y1, 0], [hw, y0, -hd], [-hw, y1, 0], [hw, y1, 0],
    [-hw, y0, -hd], [-hw, y0, hd], [-hw, y1, 0], [hw, y0, hd], [hw, y0, -hd], [hw, y1, 0],
  ].flat();
  roof.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  roof.computeVertexNormals();
  parts.push(paint(roof, ASH.roofSlate));
  // Windows (dark) and shutters.
  for (let k = -2; k <= 2; k += 1) {
    parts.push(pbox(1.1, 1.2, 0.12, "#2f4a63", k * 2.6, 1.3, D / 2 + 0.02));
    parts.push(pbox(1.0, 1.0, 0.12, "#2f4a63", k * 2.6, 4.3, D / 2 - 0.28));
    parts.push(pbox(0.35, 1.2, 0.1, ASH.red, k * 2.6 - 0.75, 4.2, D / 2 - 0.24));
    parts.push(pbox(0.35, 1.2, 0.1, ASH.red, k * 2.6 + 0.75, 4.2, D / 2 - 0.24));
  }
  parts.push(pbox(1.6, 2.4, 0.14, ASH.timberDark, 0, 0, D / 2 + 0.03));
  // Chimney.
  parts.push(rbox(0.9, 3.0, 0.9, "#9e9282", W / 2 - 2, 7.2, -1.2, 0.05));
  // Terrace in front: deck, tables with parasols.
  parts.push(pbox(W + 2, 0.3, 6, "#a37a52", 0, 0, D / 2 + 3));
  for (const [tx, tz] of [
    [-4.5, D / 2 + 2.6],
    [0, D / 2 + 3.8],
    [4.5, D / 2 + 2.6],
  ]) {
    parts.push(pcyl(0.55, 0.55, 0.08, ASH.white, tx, 1.05, tz, 10));
    parts.push(pcyl(0.06, 0.06, 1.05, "#555", tx, 0.3, tz, 5));
    parts.push(pcyl(0.05, 0.05, 2.4, "#ddd", tx, 0.3, tz, 5));
    const umb = new THREE.ConeGeometry(1.7, 0.7, 8);
    parts.push(at(paint(umb, tx === 0 ? ASH.red : "#f2c84b"), tx, 2.9, tz));
    for (const a of [0, Math.PI]) parts.push(rbox(0.45, 0.5, 0.45, ASH.timber, tx + Math.cos(a) * 0.9, 0.3, tz + Math.sin(a) * 0.9, 0.05));
  }
  // Bike rack.
  for (let k = 0; k < 6; k += 1) parts.push(prod(v3(-W / 2 + 1 + k * 0.7, 0.3, D / 2 + 6.4), v3(-W / 2 + 1 + k * 0.7, 1.0, D / 2 + 6.4), 0.04, "#444", 5));
  parts.push(prod(v3(-W / 2 + 0.8, 1.0, D / 2 + 6.4), v3(-W / 2 + 4.8, 1.0, D / 2 + 6.4), 0.04, "#444", 5));
  return mergeParts(parts);
}

/** The observatory: drum with a white dome and an open slit, a little annex. ~12 m. */
export function observatory(): Geo {
  const parts: Geo[] = [];
  parts.push(pcyl(6.2, 6.6, 5, "#d9d3c6", 0, 0, 0, 20));
  parts.push(pcyl(6.5, 6.5, 0.4, "#b5ada0", 0, 5, 0, 20));
  const dome = new THREE.SphereGeometry(6.2, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  parts.push(at(paint(dome, ASH.dome), 0, 5.4, 0));
  // Slit: a dark band over the dome (towards +Z).
  for (let k = 0; k < 7; k += 1) {
    const a = (k / 6) * (Math.PI / 2 - 0.12);
    parts.push(at(paint(new THREE.BoxGeometry(1.4, 0.5, 0.4), "#28313d"), 0, 5.4 + Math.sin(a) * 6.2, Math.cos(a) * 6.22));
  }
  parts.push(rbox(7, 3.4, 5, "#d9d3c6", 7.5, 0, -1, 0.1));
  parts.push(pbox(7.6, 0.3, 5.6, "#8e8a85", 7.5, 3.4, -1));
  parts.push(pbox(1.1, 2.2, 0.12, "#3a4656", 7.5, 0, 1.55));
  // Mast with antennae.
  parts.push(prod(v3(10, 3.6, -2.6), v3(10, 12, -2.6), 0.08, "#9aa2ab", 5));
  parts.push(prod(v3(9.2, 10.5, -2.6), v3(10.8, 10.5, -2.6), 0.05, "#9aa2ab", 5));
  return mergeParts(parts);
}

/** A campervan (front +Z). */
export function campervan(rng: () => number): Geo {
  const body = ["#f4f1ea", "#9fd3e0", "#f2c84b", "#e9a46b"][Math.floor(rng() * 4)];
  const parts: Geo[] = [];
  parts.push(rbox(2.2, 2.4, 5.8, body, 0, 0.45, 0, 0.25));
  parts.push(rbox(2.24, 0.7, 2.0, "#2f4a63", 0, 1.75, 1.7, 0.1));
  parts.push(rbox(2.0, 0.5, 1.0, body, 0, 2.85, -1.6, 0.15));
  for (const [x, z] of [
    [-1.05, 1.9],
    [1.05, 1.9],
    [-1.05, -1.9],
    [1.05, -1.9],
  ]) {
    const w = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 10);
    w.rotateZ(Math.PI / 2);
    parts.push(at(paint(w, "#222"), x, 0.42, z));
  }
  // Awning + camping chairs.
  parts.push(pbox(0.1, 0.06, 3.2, "#777", 1.2, 2.5, -0.4));
  parts.push(pbar(v3(1.2, 2.5, -0.4), v3(3.4, 2.1, -0.4), 3.2, "#e2483d", 0.05));
  for (const z of [-1.2, 0.4]) parts.push(rbox(0.5, 0.45, 0.5, "#2f7fd1", 2.6, 0, z, 0.05));
  return mergeParts(parts);
}

/** A white summit marker stone (the printed plate goes on its +Z face). */
export function summitStone(): Geo {
  return mergeParts([rbox(1.6, 2.2, 0.7, "#ece6d8", 0, 0, 0, 0.15), pbox(1.9, 0.3, 1.0, "#a99f93", 0, 0, 0)]);
}

/** A km marker post (white column with a yellow cap; the plate is printed separately on +Z). */
export function kmPost(): Geo {
  return mergeParts([rbox(0.8, 1.5, 0.35, ASH.white, 0, 0, 0, 0.08), rbox(0.84, 0.28, 0.39, "#f6c945", 0, 1.5, 0, 0.08)]);
}

/** A hairpin board's post pair (board printed separately, ~1.9 × 1.1 m centred at y = 2.2). */
export function boardPosts(width = 1.9, top = 2.8): Geo {
  return mergeParts([pcyl(0.05, 0.05, top, "#8d949b", -width * 0.35, 0, -0.04, 5), pcyl(0.05, 0.05, top, "#8d949b", width * 0.35, 0, -0.04, 5), pbox(width + 0.08, 1.18, 0.05, "#e7e7e7", 0, 2.2 - 0.59, -0.06)]);
}

/** Steam puff (unit size, low poly). */
export function puffGeo(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1);
  return g;
}

export { pbox, pcyl, rbox, v3 };
