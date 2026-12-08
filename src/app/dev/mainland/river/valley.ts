import * as THREE from "three";
import { planTowpath, type TowpathPlan, type TowpathSpec } from "@/game/render/mainland/river";
import type { PathXZ, SiteContext } from "@/game/render/mainland/types";

/**
 * A fabricated river valley for the dev page: an analytic meandering river
 * (centre z = f(x), flowing +x), a carved channel, floodplain, rolling valley
 * sides, and a canal carved alongside on the north bank from the towpath plan.
 */

export const X0 = -2600;
export const X1 = 2600;
export const WEIR_X = -260;
export const WEIR_DROP = 1.3;

export const zc = (x: number) => 230 * Math.sin(x / 520) + 80 * Math.sin(x / 190 + 1.3);
const dzc = (x: number) => (230 / 520) * Math.cos(x / 520) + (80 / 190) * Math.cos(x / 190 + 1.3);
export const riverWidth = (x: number) => 21 + 5 * Math.sin(x / 330 + 0.4);

/** Water level by x (falls gently downstream, steps down at the weir). */
export const waterLevelX = (x: number) => 18 - 0.0024 * x - (x > WEIR_X ? WEIR_DROP : 0);
/** Same, with the weir step eased over the apron (for the terrain). */
const bedLevelX = (x: number) => 18 - 0.0024 * x - WEIR_DROP * Math.max(0, Math.min(1, (x - WEIR_X) / 4));
const floodplain = (x: number, z: number) => 19.5 - 0.0024 * x + 0.35 * Math.sin(x / 37 + z / 53) * Math.sin(z / 41 - x / 71);

/** Signed perpendicular-ish distance from the river centreline (+ = south / +z). */
export function riverOffset(x: number, z: number) {
  const c = Math.cos(Math.atan(dzc(x)));
  return (z - zc(x)) * c;
}

/** Centreline as a dense path with arc lengths (for s ↔ x lookups). */
export function riverPath(): { path: PathXZ; sAtX: (x: number) => number; xAtS: (s: number) => number } {
  const pts: { x: number; z: number }[] = [];
  const ss: number[] = [];
  let s = 0;
  for (let x = X0 + 60; x <= X1 - 60; x += 6) {
    const p = { x, z: zc(x) };
    if (pts.length) s += Math.hypot(p.x - pts[pts.length - 1].x, p.z - pts[pts.length - 1].z);
    pts.push(p);
    ss.push(s);
  }
  const sAtX = (x: number) => {
    const f = (x - (X0 + 60)) / 6;
    const i = Math.max(0, Math.min(ss.length - 2, Math.floor(f)));
    return ss[i] + (ss[i + 1] - ss[i]) * (f - i);
  };
  const xAtS = (sv: number) => {
    let lo = 0;
    let hi = ss.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (ss[m] < sv) lo = m;
      else hi = m;
    }
    const t = (sv - ss[lo]) / Math.max(1e-6, ss[hi] - ss[lo]);
    return pts[lo].x + (pts[hi].x - pts[lo].x) * Math.max(0, Math.min(1, t));
  };
  return { path: pts, sAtX, xAtS };
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Natural terrain (no canal). */
export function baseHeight(x: number, z: number) {
  const d = riverOffset(x, z);
  const ad = Math.abs(d);
  const hw = riverWidth(x) / 2;
  const W = bedLevelX(x);
  const F = floodplain(x, z);
  let h: number;
  if (ad < hw) {
    const u = ad / hw;
    h = W - 0.15 - 2.0 * (1 - u * u);
  } else if (ad < hw + 3.5) {
    h = W - 0.15 + (F - (W - 0.15)) * smooth(hw, hw + 3.5, ad);
  } else h = F;
  // Valley sides + rolling hills further out.
  const far = Math.max(0, ad - 140);
  h += Math.pow(far, 1.22) * 0.05;
  const hills = Math.sin(x / 230 + 1.7) * Math.sin(z / 180 - 0.4) * 9 + Math.sin(x / 97 - z / 133) * 3.5;
  h += hills * smooth(150, 420, ad);
  return h;
}

export const CANAL_X0 = -1650;
export const CANAL_X1 = -420;
/** Towpath sits this far north of the river centre (negative offset); canal on its left (north). */
export const TOWPATH_OFFSET = -40;

export function towpathPath(): PathXZ {
  const pts: { x: number; z: number }[] = [];
  for (let x = CANAL_X0; x <= CANAL_X1; x += 8) {
    const c = Math.cos(Math.atan(dzc(x)));
    pts.push({ x, z: zc(x) + TOWPATH_OFFSET / c });
  }
  return pts;
}

export type Valley = {
  ctx: SiteContext;
  plan: TowpathPlan;
  towSpec: TowpathSpec;
};

export function createValley(seed = 7): Valley {
  const towSpec: TowpathSpec = {
    path: towpathPath(),
    side: "left",
    canal: { width: 7, locks: [380, 760], lockCottages: true, boats: 6 },
  };
  const baseCtx: SiteContext = { heightAt: baseHeight, seed };
  const plan = planTowpath(baseCtx, towSpec);
  const canal = plan.canal!;
  const heightAt = (x: number, z: number) => {
    const h = baseHeight(x, z);
    if (x < CANAL_X0 - 30 || x > CANAL_X1 + 30) return h;
    const d = riverOffset(x, z);
    // Quick reject: the canal centre lies at TOWPATH_OFFSET + offset from the river centre.
    if (Math.abs(d - (TOWPATH_OFFSET + canal.offset)) > 16) return h;
    const n = canal.nearest(x, z);
    if (n.s <= 0.01 || n.s >= canal.length - 0.01) return h;
    const half = canal.width / 2;
    const lat = Math.abs(n.lateral);
    if (lat > half + 2.5) return h;
    const level = canal.levelAt(n.s);
    const bed = level - 1.5;
    const top = Math.max(h, level + 0.45);
    if (lat < half) return bed + (lat / half) ** 4 * 0.6;
    // Banks: steep up to the coping, then blend back into the field.
    return Math.min(top, level + 0.45) + (h - Math.min(top, level + 0.45)) * smooth(half + 0.8, half + 2.5, lat);
  };
  return { ctx: { heightAt, seed }, plan, towSpec };
}

/**
 * Terrain mesh on a grid sheared along the river (columns every `dx` m in x,
 * rows at offsets from the river centre — dense near the water and canal).
 */
export function buildTerrainMesh(heightAt: (x: number, z: number) => number, material: THREE.Material) {
  const offs: number[] = [];
  const add = (a: number, b: number, step: number) => {
    for (let v = a; v < b; v += step) offs.push(v);
  };
  add(-1300, -260, 40);
  add(-260, -70, 12);
  add(-70, -30, 1.2);
  add(-30, -18, 4);
  add(-18, 18, 1.0);
  add(18, 60, 4);
  add(60, 260, 12);
  add(260, 1301, 40);
  const xs: number[] = [];
  for (let x = X0; x <= X1; x += 3) xs.push(x);
  const rows = offs.length;
  const cols = xs.length;
  const pos = new Float32Array(rows * cols * 3);
  const col = new Float32Array(rows * cols * 3);
  const low = new THREE.Color("#8fdc55");
  const high = new THREE.Color("#5cbf45");
  const dry = new THREE.Color("#c8d96a");
  const mud = new THREE.Color("#b9a27a");
  const tmp = new THREE.Color();
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x = xs[c];
      const cz = Math.cos(Math.atan(dzc(x)));
      const z = zc(x) + offs[r] / cz;
      const h = heightAt(x, z);
      const i = r * cols + c;
      pos.set([x, h, z], i * 3);
      const W = waterLevelX(x);
      tmp.copy(low).lerp(high, Math.max(0, Math.min(1, (h - W - 2) / 25)));
      tmp.lerp(dry, 0.25 + 0.25 * Math.sin(x / 61 + z / 47) * Math.sin(z / 29));
      if (h < W + 0.6) tmp.copy(mud);
      col.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rows - 1; r += 1)
    for (let c = 0; c < cols - 1; c += 1) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Make sure faces point up.
  const n = g.attributes.normal;
  if (n.getY(Math.floor(n.count / 2)) < 0) {
    const arr = g.index!.array as Uint32Array;
    for (let t = 0; t < arr.length; t += 3) [arr[t + 1], arr[t + 2]] = [arr[t + 2], arr[t + 1]];
    g.computeVertexNormals();
  }
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  return mesh;
}
