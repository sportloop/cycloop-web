import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { toonVertexColors } from "../toon";
import { createAdSurface } from "./index";

/**
 * Roadside billboard installations that work for both directions of travel.
 *
 * - `"v"`: two boards joined at the apex, the point of the V nearest the
 *   road and the V opening away from it (the real-world layout). Each board
 *   faces one direction of travel, angled ~35° towards the tarmac, and sits
 *   on the near side of the apex for the riders it faces, so nothing stands
 *   between them and the creative (with the apex away from the road the near
 *   arm's back hid the far board).
 * - `"back-to-back"`: one frame with a board on each face, set square to the
 *   road — the fallback where a V's arms don't fit.
 *
 * World code supplies the site (apex / centre, road tangent, unit vector
 * towards the road) and a ground sampler; ad slots are registered through
 * `createAdSurface`, ids `${id}-a` (faces riders travelling +tangent) and
 * `${id}-b` (faces riders travelling -tangent).
 */

export type BillboardMode = "v" | "back-to-back";

export type BillboardSite = {
  /** Apex of the V (its point nearest the road) or centre of a back-to-back frame, world XZ. */
  x: number;
  z: number;
  /** Road tangent (unit, XZ) at the site. */
  tx: number;
  tz: number;
  /** Unit vector (XZ) from the site towards the road. */
  rx: number;
  rz: number;
};

export type BillboardOptions = {
  id: string;
  area?: string;
  mode: BillboardMode;
  heightAt: (x: number, z: number) => number;
  /** Board width (m); default 6 (2:1 billboard format). */
  width?: number;
};

/** Sine / cosine of the board's angle off square-to-the-road (~35°). */
const TOE_S = 0.57;
const TOE_C = 0.82;
/** Clear height under the board. */
const LIFT = 2.2;

let frameMat: THREE.Material | null = null;
function material() {
  if (!frameMat) frameMat = toonVertexColors({ thickness: 0.003 });
  return frameMat;
}

const tmpColor = new THREE.Color();
function box(w: number, h: number, d: number, color: string, x: number, y: number, z: number, m: THREE.Matrix4) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  g.applyMatrix4(m);
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  tmpColor.set(color);
  for (let i = 0; i < n; i += 1) c.set([tmpColor.r, tmpColor.g, tmpColor.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  g.deleteAttribute("uv");
  return g;
}

/** Ground points the installation stands on (post feet), for fit / slope checks. */
export function billboardFootprint(site: BillboardSite, mode: BillboardMode, width = 6): [number, number][] {
  const { x, z, tx, tz, rx, rz } = site;
  if (mode === "back-to-back") {
    const h = width / 2 - 0.7;
    return [
      [x - rx * h, z - rz * h],
      [x + rx * h, z + rz * h],
    ];
  }
  const out: [number, number][] = [[x, z]];
  for (const s of [1, -1]) {
    const ux = -s * TOE_S * tx - TOE_C * rx;
    const uz = -s * TOE_S * tz - TOE_C * rz;
    out.push([x + ux * width * 0.5, z + uz * width * 0.5], [x + ux * (width - 0.4), z + uz * (width - 0.4)]);
  }
  return out;
}

/**
 * Build one installation. Returns a group positioned in world space (origin
 * at the site, y at the lowest post foot) holding the merged frame and the
 * two ad surfaces.
 */
export function createBillboardPair(site: BillboardSite, opts: BillboardOptions): THREE.Group {
  const W = opts.width ?? 6;
  const H = W / 2;
  const feet = billboardFootprint(site, opts.mode, W);
  let gy = Infinity;
  for (const [fx, fz] of feet) gy = Math.min(gy, opts.heightAt(fx, fz));
  const holder = new THREE.Group();
  holder.name = `billboard:${opts.id}`;
  holder.userData.billboardMode = opts.mode;
  holder.position.set(site.x, gy, site.z);
  const { tx, tz, rx, rz } = site;
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const basisX = new THREE.Vector3();
  const basisZ = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  /** Local frame: X along the board, Z = the face normal, origin at the board's centre foot (relative to holder). */
  const frameAt = (cx: number, cz: number, nx: number, nz: number) => {
    basisZ.set(nx, 0, nz).normalize();
    basisX.crossVectors(up, basisZ).normalize();
    m.makeBasis(basisX, up, basisZ).setPosition(cx, 0, cz);
    return m.clone();
  };
  // Posts run from 0.6 below the lowest foot to the board top; extra depth
  // where a foot stands lower is hidden by the ground.
  const postH = LIFT + H * 0.6 + 1.2;
  const board = (fm: THREE.Matrix4, face: "a" | "b", posts: number[], back: boolean, withFrame = true) => {
    for (const px of posts) parts.push(box(0.25, postH, 0.25, "#3b3f4c", px, postH / 2 - 0.6, back ? 0 : -0.25, fm));
    if (withFrame) {
      parts.push(box(W + 0.4, H + 0.4, back ? 0.3 : 0.18, "#1b1530", 0, LIFT + H / 2, back ? 0 : -0.1, fm));
      parts.push(box(W + 0.6, 0.18, back ? 0.9 : 0.5, "#ffd60a", 0, LIFT + H + 0.25, 0, fm));
      parts.push(box(W * 0.9, 0.08, back ? 1.2 : 0.7, "#3b3f4c", 0, LIFT - 0.25, back ? 0 : 0.1, fm));
    }
    const ad = createAdSurface({ id: `${opts.id}-${face}`, format: "billboard", width: W, area: opts.area });
    ad.applyMatrix4(fm);
    ad.translateZ(back ? 0.16 : 0.01);
    ad.translateY(LIFT);
    holder.add(ad);
  };
  if (opts.mode === "v") {
    for (const s of [1, -1] as const) {
      // Arm runs from the apex away from the road, back along -s·tangent
      // (towards the riders it serves); its face points out of the V, at
      // riders travelling s·tangent. The two faces meet at the apex edge.
      const ux = -s * TOE_S * tx - TOE_C * rx;
      const uz = -s * TOE_S * tz - TOE_C * rz;
      const nx = -s * TOE_C * tx + TOE_S * rx;
      const nz = -s * TOE_C * tz + TOE_S * rz;
      const half = (W + 0.4) / 2;
      const cx = ux * half;
      const cz = uz * half;
      const fm = frameAt(cx, cz, nx, nz);
      // X axis of this frame is up × n: find which end is the apex.
      const apexEnd = basisX.x * ux + basisX.z * uz > 0 ? -1 : 1;
      board(fm, s > 0 ? "a" : "b", [apexEnd * (W / 2 - 0.2), -apexEnd * (W / 2 - 0.7)], false);
    }
    // Shared apex post, just inside the V.
    parts.push(box(0.32, postH + 0.3, 0.32, "#3b3f4c", 0, postH / 2 - 0.6, 0, new THREE.Matrix4().makeTranslation(-rx * 0.35, 0, -rz * 0.35)));
  } else {
    // Square to the road: face "a" towards -tangent (riders travelling +tangent), "b" the other way.
    for (const [s, face] of [
      [1, "a"],
      [-1, "b"],
    ] as const) {
      const fm = frameAt(0, 0, -s * tx, -s * tz);
      // One frame (built with face "a"), a creative on each side.
      board(fm, face, s > 0 ? [-(W / 2 - 0.7), W / 2 - 0.7] : [], true, s > 0);
    }
  }
  const frame = new THREE.Mesh(mergeGeometries(parts, false)!, material());
  frame.castShadow = true;
  frame.name = "billboard-frame";
  holder.add(frame);
  parts.forEach((g) => g.dispose());
  return holder;
}
