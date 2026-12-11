import * as THREE from "three";
import { at, mergeParts, paint, prep, type Geo } from "../../props/countryside-geo";
import { mergeSteps } from "../castle/common";
import { runSteps, type KitSteps } from "../steps";
import { bakedGlowMaterial, bakedMaterial, pbox, pcyl } from "../../props/kit";

/**
 * Building blocks shared by the bridge / mill / towpath builders: a merge
 * collector that keeps parts ordered by path distance (so long builds can be
 * windowed with a draw range), oriented boxes, gable roofs and windows that
 * glow at night.
 */

/** Painted geometry transformed by a matrix (clone; source untouched). */
export function xform(g: Geo, m: THREE.Matrix4): Geo {
  const c = g.clone();
  c.applyMatrix4(m);
  return c;
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpS = new THREE.Vector3();
const tmpP = new THREE.Vector3();

/** Matrix from position + YXZ euler + scale. */
export function trs(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  tmpE.set(rx, ry, rz, "YXZ");
  tmpQ.setFromEuler(tmpE);
  return tmpM.clone().compose(tmpP.set(x, y, z), tmpQ, tmpS.set(sx, sy, sz));
}

/**
 * Collects painted (vertex-coloured, non-indexed) parts for one solid and one
 * glow material, each tagged with a distance `s`. `build()` merges them in `s`
 * order and returns meshes plus a `window(s0, s1)` that limits drawing to the
 * parts in range (one draw call each, whatever the length).
 */
export class Collector {
  solid: { g: Geo; s: number }[] = [];
  glow: { g: Geo; s: number }[] = [];
  add(g: Geo, s = 0) {
    this.solid.push({ g, s });
    return this;
  }
  addGlow(g: Geo, s = 0) {
    this.glow.push({ g, s });
    return this;
  }
  /** Add a group of parts transformed by `m`. */
  addAll(list: Geo[], m: THREE.Matrix4 | null, s = 0) {
    for (const g of list) this.add(m ? xform(g, m) : g, s);
    return this;
  }
  addGlowAll(list: Geo[], m: THREE.Matrix4 | null, s = 0) {
    for (const g of list) this.addGlow(m ? xform(g, m) : g, s);
    return this;
  }
  build(name: string, shadow = true) {
    return runSteps(this.buildSteps(name, shadow));
  }
  /** `build`, sliced (mainland/steps.ts): the merges run in bounded steps. */
  *buildSteps(name: string, shadow = true) {
    const out: { mesh: THREE.Mesh; starts: Float32Array; offsets: Uint32Array }[] = [];
    const group = new THREE.Group();
    group.name = name;
    for (const [list, mat] of [
      [this.solid, bakedMaterial()],
      [this.glow, bakedGlowMaterial()],
    ] as const) {
      if (!list.length) continue;
      const sorted = [...list].sort((a, b) => a.s - b.s);
      const geo = yield* mergePartsSteps(sorted.map((p) => p.g));
      const starts = new Float32Array(sorted.length);
      const offsets = new Uint32Array(sorted.length + 1);
      let o = 0;
      sorted.forEach((p, i) => {
        starts[i] = p.s;
        offsets[i] = o;
        o += p.g.attributes.position.count;
      });
      offsets[sorted.length] = o;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `${name}:${mat === bakedMaterial() ? "solid" : "glow"}`;
      mesh.castShadow = shadow && mat === bakedMaterial();
      mesh.receiveShadow = mat === bakedMaterial();
      group.add(mesh);
      out.push({ mesh, starts, offsets });
    }
    const window = (s0: number, s1: number) => {
      for (const { mesh, starts, offsets } of out) {
        if (s1 < s0) {
          mesh.visible = false;
          continue;
        }
        let i0 = 0;
        while (i0 < starts.length && starts[i0] < s0) i0 += 1;
        let i1 = i0;
        while (i1 < starts.length && starts[i1] <= s1) i1 += 1;
        mesh.visible = i1 > i0;
        mesh.geometry.setDrawRange(offsets[i0], offsets[i1] - offsets[i0]);
        // The bounding sphere of the whole thing is fine for frustum culling of long builds.
      }
    };
    let triangles = 0;
    for (const { mesh } of out) triangles += mesh.geometry.attributes.position.count / 3;
    return { group, window, triangles, meshes: out.map((o) => o.mesh) };
  }
}

/** Vertices prepared per step by `mergePartsSteps`. */
const PREP_STEP = 12_000;

/** `mergeParts` (props/countryside-geo), sliced: parts prepared a few at a time, then copied in bounded steps — same result. */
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
    if (work > PREP_STEP) {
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

/** Box between two points along its length (x = width, y = height, along = a→b). Bottom at a.y/b.y. */
export function beam(a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, hex: string): Geo {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.BoxGeometry(w, h, len);
  const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir, new THREE.Vector3(0, 1, 0));
  if (Math.abs(dir.clone().normalize().y) > 0.999) m.lookAt(new THREE.Vector3(), dir, new THREE.Vector3(1, 0, 0));
  g.applyMatrix4(m);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return paint(g, hex);
}

/** Gable roof prism: ridge along Z, eaves width `w` (+ overhang), ridge height `h`, length `l`; base at y. */
export function gableRoof(w: number, h: number, l: number, hex: string, y: number, thickness = 0.18): Geo[] {
  // Two slabs so the underside reads from inside too.
  const half = w / 2;
  const slope = Math.hypot(half, h);
  const ang = Math.atan2(h, half);
  const parts: Geo[] = [];
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(slope + 0.05, thickness, l);
    g.translate(0, thickness / 2, 0);
    g.rotateZ(s * -ang);
    g.translate(s * half / 2, y + h / 2, 0);
    parts.push(paint(g, hex));
  }
  return parts;
}

/** Triangular gable wall (in X/Y, thickness along Z), base width w, height h, base at y. */
export function gableWall(w: number, h: number, d: number, hex: string, y: number, z: number): Geo {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(0, h);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
  g.translate(0, y, z - d / 2);
  return paint(g, hex);
}

/**
 * A window on a wall facing +Z at (x, y) (bottom-left origin = centre bottom):
 * frame + sill + mullions (solid) and a pane that glows at night (glow).
 */
export function windowParts(w: number, h: number, x: number, y: number, z: number, frame = "#fbf6ec", pane = "#ffd98a", shutters?: string) {
  const solid: Geo[] = [];
  const glow: Geo[] = [];
  const t = 0.08;
  // z = wall surface; everything sits just proud of it.
  solid.push(pbox(w + t * 2, t, 0.1, frame, x, y + h, z + 0.05));
  solid.push(pbox(w + t * 3, t * 1.2, 0.2, frame, x, y - t * 1.2, z + 0.1));
  solid.push(pbox(t, h, 0.1, frame, x - w / 2 - t / 2, y, z + 0.05));
  solid.push(pbox(t, h, 0.1, frame, x + w / 2 + t / 2, y, z + 0.05));
  solid.push(pbox(0.05, h, 0.05, frame, x, y, z + 0.04));
  solid.push(pbox(w, 0.05, 0.05, frame, x, y + h * 0.55, z + 0.04));
  glow.push(pbox(w, h, 0.02, pane, x, y, z + 0.012));
  if (shutters) {
    for (const s of [-1, 1]) solid.push(pbox(w * 0.5, h * 1.02, 0.06, shutters, x + s * (w * 0.75 + t), y - h * 0.01, z + 0.04));
  }
  return { solid, glow };
}

/** Chimney stack with pots. */
export function chimney(x: number, y: number, z: number, h: number, hex = "#b8644a"): Geo[] {
  return [pbox(0.7, h, 0.55, hex, x, y, z), pbox(0.8, 0.12, 0.65, "#e3d6bf", x, y + h, z), pcyl(0.1, 0.12, 0.35, "#c4553b", x - 0.15, y + h + 0.12, z, 8), pcyl(0.1, 0.12, 0.3, "#c4553b", x + 0.17, y + h + 0.12, z, 8)];
}

/** Hanging lantern (solid bracket + glowing lamp) facing +Z from a wall at (x, y, z). */
export function wallLantern(x: number, y: number, z: number) {
  const solid = [pbox(0.06, 0.06, 0.45, "#2c3138", x, y + 0.3, z + 0.2), pcyl(0.16, 0.04, 0.12, "#2c3138", x, y + 0.24, z + 0.4, 6), pcyl(0.04, 0.12, 0.08, "#2c3138", x, y - 0.06, z + 0.4, 6)];
  const glow = [pcyl(0.1, 0.1, 0.24, "#ffe08a", x, y, z + 0.4, 6)];
  return { solid, glow };
}

/** Stone block texture: a set of slightly proud, varied stones on a wall face (+Z) — cheap masonry detail. */
export function stonePatch(rng: () => number, x0: number, x1: number, y0: number, y1: number, z: number, tones: string[], density = 0.35): Geo[] {
  const parts: Geo[] = [];
  const area = (x1 - x0) * (y1 - y0);
  const n = Math.floor(area * density);
  for (let k = 0; k < n; k += 1) {
    const w = 0.35 + rng() * 0.5;
    const h = 0.22 + rng() * 0.18;
    const x = x0 + w / 2 + rng() * Math.max(0, x1 - x0 - w);
    const y = y0 + rng() * Math.max(0, y1 - y0 - h);
    parts.push(pbox(w, h, 0.06, tones[Math.floor(rng() * tones.length)], x, y, z + 0.02));
  }
  return parts;
}

export { at, mergeParts, paint };
export type { Geo };
