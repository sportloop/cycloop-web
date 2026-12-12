import * as THREE from "three";
import { postBehind } from "./post";
import type { BoardTone, ChevronBoard, DirectionSign, KmStone, PlaceBoard, SignagePlan, SignItem, WarningSign } from "../../../world/signage";
import { signageStrings } from "../../../world/signage";
import { runSteps, type KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { SignAtlas, type IconId } from "./atlas";
import { Mesher, signMaterials } from "./mesher";

/**
 * European-style toon road signs from a `SignagePlan` (world/signage.ts):
 * finger-board direction signs, km stones, village entry/exit boards, warning
 * triangles and bend chevrons. Everything is merged into two meshes (solid +
 * printed atlas quads); see mesher.ts for per-sign distance culling.
 */

export const SIGN_COLORS = {
  post: "#9aa3ad",
  back: "#b4bcc6",
  ink: "#1d1b20",
  white: "#fbfaf6",
  red: "#d8262e",
  blue: "#1f57b8",
  yellow: "#f7c82e",
  stone: "#f4f1e8",
  plinth: "#7c7a76",
};

const TONES: Record<BoardTone, { face: string; ink: string }> = {
  white: { face: SIGN_COLORS.white, ink: SIGN_COLORS.ink },
  blue: { face: SIGN_COLORS.blue, ink: SIGN_COLORS.white },
  yellow: { face: SIGN_COLORS.yellow, ink: SIGN_COLORS.ink },
};

/** Direction-board line pitch and text quad height (cap ≈ 0.52 × quad). */
const LINE = 0.7;
const TEXT = 0.6;

export type SignageBuildOptions = {
  /** Whole signs vanish beyond this distance (m). */
  cullDistance?: number;
  /** Text / pictograms vanish beyond this (boards stay). */
  printDistance?: number;
};

// ---------------------------------------------------------------------------
// Geometry helpers (cached base shapes; the mesher clones on transform)
// ---------------------------------------------------------------------------

const cache = new Map<string, THREE.BufferGeometry>();
const cached = (key: string, make: () => THREE.BufferGeometry) => {
  let g = cache.get(key);
  if (!g) {
    g = make();
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k);
    cache.set(key, g);
  }
  return g;
};
const post = (r: number, h: number) => cached(`post|${r}|${h.toFixed(2)}`, () => new THREE.CylinderGeometry(r, r, h, 8).translate(0, h / 2, 0));
const box = (w: number, h: number, d: number) => cached(`box|${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`, () => new THREE.BoxGeometry(w, h, d));
const flat = (shape: THREE.Shape) => new THREE.ShapeGeometry(shape);
const slab = (shape: THREE.Shape, depth: number) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth);

const M = new THREE.Matrix4();
const T = new THREE.Matrix4();
const at = (base: THREE.Matrix4, x: number, y: number, z: number, rz = 0) => {
  T.makeRotationZ(rz).setPosition(x, y, z);
  return M.multiplyMatrices(base, T);
};

function polyShape(pts: [number, number][]) {
  return new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
}

function triangle(side: number, cy: number) {
  const r = side / Math.sqrt(3); // circumradius
  return polyShape([
    [0, cy + r],
    [-side / 2, cy - r / 2],
    [side / 2, cy - r / 2],
  ]);
}

/** Flat sign plate: grey back slab, coloured border face, inner face. */
function plate(mesher: Mesher, m: THREE.Matrix4, outer: THREE.Shape, inner: THREE.Shape | null, border: string, face: string) {
  const back = slab(outer, 0.04);
  mesher.solid(back, SIGN_COLORS.back, m);
  back.dispose();
  const o = flat(outer).translate(0, 0, 0.003);
  mesher.solid(o, border, m);
  o.dispose();
  if (inner) {
    const i = flat(inner).translate(0, 0, 0.006);
    mesher.solid(i, face, m);
    i.dispose();
  }
}

function rectShape(x0: number, y0: number, x1: number, y1: number) {
  return polyShape([
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]);
}

// ---------------------------------------------------------------------------
// Sign builders (local frame: +Z faces the riders, +X = their right, y = ground)
// ---------------------------------------------------------------------------

type Ctx = {
  mesher: Mesher;
  atlas: SignAtlas;
  /**
   * `local` moved up / down so its origin sits on the lowest drawn ground under
   * its posts (local X offsets): a post stepped out from the item's spot (a
   * fingerpost's overhang, a place board's legs) stood on the spot's height and
   * floated off embankments (dev/propAudit.ts).
   */
  seat: (local: THREE.Matrix4, posts: number[]) => THREE.Matrix4;
};

function textW(atlas: SignAtlas, s: string, h: number) {
  const r = atlas.text(s);
  return r ? r.aspect * h : 0;
}

function text(c: Ctx, m: THREE.Matrix4, s: string, x: number, y: number, z: number, h: number, ink: string, align: "left" | "center" | "right" = "center", back = false) {
  const r = c.atlas.text(s);
  if (!r) return;
  const w = r.aspect * h;
  const cx = align === "center" ? x : align === "left" ? x + w / 2 : x - w / 2;
  c.mesher.quad(m, back ? -cx : cx, y, z, w, h, r, ink, { back });
}

function directionSign(c: Ctx, base: THREE.Matrix4, it: DirectionSign) {
  type Lay = { w: number; h: number; x0: number; x1: number; kind: "left" | "right" | "rect"; nameW: number; kmW: number };
  const pad = 0.16;
  const gap = 0.3;
  const lays: Lay[] = it.boards.map((b) => {
    const nameW = Math.max(...b.destinations.map((d) => textW(c.atlas, d.name, TEXT)));
    const kmW = Math.max(...b.destinations.map((d) => textW(c.atlas, d.text, TEXT)));
    const h = b.destinations.length * LINE + 0.08;
    const pointed = b.arrow === "left" || b.arrow === "right";
    const arrowW = pointed ? 0 : 0.62;
    const point = pointed ? h * 0.42 : 0;
    const w = pad * 2 + arrowW + nameW + gap + kmW + point;
    const kind = b.arrow === "left" ? "left" : b.arrow === "right" ? "right" : "rect";
    const x0 = kind === "left" ? 0.1 - w : kind === "right" ? -0.1 : -w / 2;
    return { w, h, x0, x1: x0 + w, kind, nameW, kmW };
  });
  const minX = Math.min(...lays.map((l) => l.x0));
  const maxX = Math.max(...lays.map((l) => l.x1));
  // Keep the boards off the road: the post steps out by the overhang toward it.
  const shift = it.side > 0 ? Math.max(0, -minX - 0.3) : -Math.max(0, maxX - 0.3);
  const local = c.seat(new THREE.Matrix4().multiplyMatrices(base, new THREE.Matrix4().makeTranslation(shift, 0, 0)), [0]);
  const total = lays.reduce((s, l) => s + l.h + 0.07, 0);
  // Plate back (0.04 slab) clear of the post (r 0.055) and its clamp bands (0.12 deep).
  const PLATE_Z = 0.04 - postBehind(0, 0.06);
  let top = 1.7 + total;
  c.mesher.solid(post(0.055, top + 0.12), SIGN_COLORS.post, local);
  c.mesher.solid(cached("cap", () => new THREE.SphereGeometry(0.07, 8, 5)), SIGN_COLORS.post, at(local, 0, top + 0.12, 0));
  it.boards.forEach((b, bi) => {
    const l = lays[bi];
    const tone = TONES[b.tone];
    const cy = top - l.h / 2;
    top -= l.h + 0.07;
    const m = at(local, 0, cy, PLATE_Z).clone();
    const hh = l.h / 2;
    const bw = 0.05; // border
    const pt = l.kind === "rect" ? 0 : l.h * 0.42;
    let outer: THREE.Shape;
    let inner: THREE.Shape;
    if (l.kind === "rect") {
      outer = rectShape(l.x0, -hh, l.x1, hh);
      inner = rectShape(l.x0 + bw, -hh + bw, l.x1 - bw, hh - bw);
    } else {
      const s = l.kind === "right" ? 1 : -1;
      const butt = l.kind === "right" ? l.x0 : l.x1;
      const tip = l.kind === "right" ? l.x1 : l.x0;
      const shoulder = tip - s * pt;
      outer = polyShape(
        s > 0
          ? [[butt, -hh], [shoulder, -hh], [tip, 0], [shoulder, hh], [butt, hh]]
          : [[tip, 0], [shoulder, -hh], [butt, -hh], [butt, hh], [shoulder, hh]]
      );
      const ib = butt + s * bw;
      const it2 = tip - s * bw * 1.5;
      const is = shoulder - s * bw * 0.4;
      inner = polyShape(
        s > 0
          ? [[ib, -hh + bw], [is, -hh + bw], [it2, 0], [is, hh - bw], [ib, hh - bw]]
          : [[it2, 0], [is, -hh + bw], [ib, -hh + bw], [ib, hh - bw], [is, hh - bw]]
      );
    }
    plate(c.mesher, m, outer, inner, tone.ink, tone.face);
    // Bolted to the post: two clamp bands.
    for (const dy of [-hh * 0.5, hh * 0.5]) c.mesher.solid(box(0.16, 0.05, 0.12), SIGN_COLORS.post, at(local, 0, cy + dy, 0));
    // Text: name left, km right; the point side gets the extra room.
    const leftEdge = l.x0 + pad + (l.kind === "left" ? pt : 0);
    const rightEdge = l.x1 - pad - (l.kind === "right" ? pt : 0);
    let nameX = leftEdge;
    if (l.kind === "rect") {
      const rot = b.arrow === "ahead" ? 0 : b.arrow === "ahead-left" ? Math.PI / 4 : -Math.PI / 4;
      const as = 0.52;
      c.mesher.quad(m, leftEdge + as / 2, 0, 0.012, as, as, c.atlas.icon("arrow"), tone.ink, { rot });
      nameX += 0.62;
    }
    b.destinations.forEach((d, di) => {
      const y = hh - 0.04 - LINE * (di + 0.5);
      text(c, m, d.name, nameX, y, 0.012, TEXT, tone.ink, "left");
      text(c, m, d.text, rightEdge, y, 0.012, TEXT, tone.ink, "right");
    });
  });
}

function kmStone(c: Ctx, base: THREE.Matrix4, it: KmStone) {
  const w = 0.5;
  const h = 0.62;
  const d = 0.24;
  c.mesher.solid(box(w + 0.12, 0.12, d + 0.14), SIGN_COLORS.plinth, at(base, 0, 0.0, 0));
  c.mesher.solid(box(w, h, d), SIGN_COLORS.stone, at(base, 0, h / 2, 0));
  const cap = cached("kmcap", () => new THREE.CylinderGeometry(w / 2, w / 2, d, 16, 1, false, Math.PI / 2, Math.PI).rotateX(Math.PI / 2));
  c.mesher.solid(cap, SIGN_COLORS.red, at(base, 0, h, 0));
  c.mesher.solid(box(w + 0.01, 0.06, d + 0.01), SIGN_COLORS.red, at(base, 0, h - 0.03, 0));
  for (const back of [false, true]) {
    const z = back ? -d / 2 - 0.004 : d / 2 + 0.004;
    text(c, base, it.ref, 0, h + 0.1, z, 0.26, SIGN_COLORS.white, "center", back);
    const label = it.lines[1];
    const tw = textW(c.atlas, label, 0.5);
    const th = tw > w * 0.92 ? (0.5 * w * 0.92) / tw : 0.5;
    text(c, base, label, 0, h * 0.5, z, th, SIGN_COLORS.ink, "center", back);
  }
}

function placeBoard(c: Ctx, base: THREE.Matrix4, it: PlaceBoard) {
  const th = 0.66;
  const tw = textW(c.atlas, it.place, th);
  const bw = Math.max(1.7, tw + 0.55);
  const bh = 1.05;
  const y0 = 1.45;
  const cy = y0 + bh / 2;
  // Stand clear of the road by half the board.
  const local = c.seat(new THREE.Matrix4().multiplyMatrices(base, new THREE.Matrix4().makeTranslation((it.side * bw) / 2 - it.side * 0.3, 0, 0)), [-(bw / 2 - 0.22), bw / 2 - 0.22]);
  for (const s of [-1, 1]) c.mesher.solid(post(0.05, cy + bh / 2 + 0.05), SIGN_COLORS.post, at(local, s * (bw / 2 - 0.22), 0, postBehind(-0.04, 0.05)));
  const m = at(local, 0, cy, 0.0).clone();
  const b = 0.09;
  plate(c.mesher, m, rectShape(-bw / 2, -bh / 2, bw / 2, bh / 2), rectShape(-bw / 2 + b, -bh / 2 + b, bw / 2 - b, bh / 2 - b), SIGN_COLORS.red, SIGN_COLORS.white);
  text(c, m, it.place, 0, 0, 0.012, th, SIGN_COLORS.ink);
  if (it.kind === "place-exit") {
    const len = Math.hypot(bw - 0.3, bh - 0.25);
    c.mesher.solid(box(len, 0.1, 0.01), SIGN_COLORS.red, at(m, 0, 0, 0.05, Math.atan2(bh - 0.25, bw - 0.3)));
  }
}

const HAZARD_ICON: Record<WarningSign["hazard"], IconId> = {
  grade: "slope",
  bend: "bend",
  "cattle-grid": "cow",
  "level-crossing": "train",
  cobbles: "cobbles",
  gravel: "gravel",
};

function warningSign(c: Ctx, base: THREE.Matrix4, it: WarningSign) {
  const side = 1.6;
  const cy = 2.3;
  const plateH = it.plate ? 0.42 : 0;
  const bottom = cy - side / Math.sqrt(3) / 2;
  const local = new THREE.Matrix4().multiplyMatrices(base, new THREE.Matrix4().makeTranslation(it.side * 0.3, 0, 0));
  c.mesher.solid(post(0.05, cy + 0.2), SIGN_COLORS.post, at(local, 0, 0, postBehind(-0.04, 0.05)));
  const m = at(local, 0, 0, 0.0).clone();
  plate(c.mesher, m, triangle(side, cy), triangle(side * 0.74, cy), SIGN_COLORS.red, SIGN_COLORS.white);
  const icon = c.atlas.icon(HAZARD_ICON[it.hazard]);
  const flipU = (it.hazard === "bend" && it.turn === -1) || (it.hazard === "grade" && (it.grade ?? 0) < 0);
  if (it.hazard === "grade") {
    c.mesher.quad(m, 0, cy + 0.13, 0.012, 0.42, 0.42, icon, SIGN_COLORS.ink, { flipU });
    text(c, m, it.lines[0], 0, cy - 0.17, 0.012, 0.4, SIGN_COLORS.ink);
  } else {
    c.mesher.quad(m, 0, cy - 0.03, 0.012, 0.6, 0.6, icon, SIGN_COLORS.ink, { flipU });
  }
  if (it.plate) {
    const pw = Math.max(0.8, textW(c.atlas, it.plate, 0.4) + 0.2);
    const py = bottom - 0.1 - plateH / 2;
    plate(c.mesher, at(local, 0, py, 0).clone(), rectShape(-pw / 2, -plateH / 2, pw / 2, plateH / 2), rectShape(-pw / 2 + 0.035, -plateH / 2 + 0.035, pw / 2 - 0.035, plateH / 2 - 0.035), SIGN_COLORS.ink, SIGN_COLORS.white);
    text(c, at(local, 0, py, 0).clone(), it.plate, 0, 0, 0.012, 0.4, SIGN_COLORS.ink);
  }
}

function chevron(c: Ctx, base: THREE.Matrix4, it: ChevronBoard) {
  const w = 1.5;
  const h = 0.8;
  const cy = 1.3;
  c.mesher.solid(post(0.045, cy), SIGN_COLORS.post, at(base, 0, 0, postBehind(-0.02, 0.045)));
  c.mesher.solid(box(w, h, 0.04), SIGN_COLORS.back, at(base, 0, cy, 0));
  const face = cached("chevface", () => new THREE.PlaneGeometry(w - 0.02, h - 0.02));
  c.mesher.solid(face, SIGN_COLORS.red, at(base, 0, cy, 0.022));
  const backFace = cached("chevback", () => new THREE.PlaneGeometry(w - 0.02, h - 0.02).rotateY(Math.PI));
  c.mesher.solid(backFace, SIGN_COLORS.red, at(base, 0, cy, -0.022));
  const icon = c.atlas.icon("chevrons");
  const flipU = it.turn < 0;
  c.mesher.quad(base, 0, cy, 0.03, 1.3, 0.65, icon, SIGN_COLORS.white, { flipU });
  c.mesher.quad(base, 0, cy, -0.03, 1.3, 0.65, icon, SIGN_COLORS.white, { flipU, back: true });
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

const yAxis = new THREE.Vector3(0, 1, 0);

export function buildSignage(ctx: SiteContext, plan: SignagePlan, opts: SignageBuildOptions = {}): KitBuild {
  return runSteps(signageSteps(ctx, plan, opts));
}

/** `buildSignage`, sliced (see mainland/steps.ts): a batch of signs per step. */
export function* signageSteps(ctx: SiteContext, plan: SignagePlan, opts: SignageBuildOptions = {}): KitSteps<KitBuild> {
  const cull = opts.cullDistance ?? 650;
  const printCull = opts.printDistance ?? 260;
  const icons: IconId[] = ["arrow", "slope", "bend", "cow", "train", "cobbles", "gravel", "chevrons"];
  const atlas = new SignAtlas(signageStrings(plan), icons, [], { deferDraw: true });
  yield;
  yield* atlas.drawSteps();
  const mesher = new Mesher();
  const probe = new THREE.Vector3();
  const seat = (local: THREE.Matrix4, posts: number[]) => {
    const o = new THREE.Vector3().setFromMatrixPosition(local);
    let lo = Infinity;
    for (const x of posts) {
      probe.set(x, 0, 0).applyMatrix4(local);
      lo = Math.min(lo, ctx.heightAt(probe.x, probe.z));
    }
    return Number.isFinite(lo) ? new THREE.Matrix4().makeTranslation(0, lo - o.y, 0).multiply(local) : local;
  };
  const c: Ctx = { mesher, atlas, seat };
  const base = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  const box3 = new THREE.Box3();
  yield;
  let t = performance.now();
  for (const it of plan.items) {
    if (performance.now() - t > 1.5) {
      yield;
      t = performance.now();
    }
    const ground = ctx.heightAt(it.x, it.z);
    pos.set(it.x, ground, it.z);
    box3.expandByPoint(pos);
    base.compose(pos, q.setFromAxisAngle(yAxis, it.heading), one);
    mesher.anchor.copy(pos);
    buildItem(c, base, it);
  }
  const camera = new THREE.Vector3(0, 1e6, 0);
  const mats = signMaterials(atlas.texture, camera, cull, printCull);
  yield;
  const geos = yield* mesher.buildSteps();
  yield;
  const group = new THREE.Group();
  group.name = "signage";
  const solid = new THREE.Mesh(geos.solid, mats.solid);
  solid.castShadow = true;
  solid.receiveShadow = true;
  const print = new THREE.Mesh(geos.print, mats.print);
  print.renderOrder = 1;
  group.add(solid, print);
  box3.expandByScalar(cull);
  return {
    object: group,
    update(_time, cam) {
      camera.copy(cam);
      group.visible = box3.containsPoint(cam);
    },
    dispose() {
      geos.solid.dispose();
      geos.print.dispose();
      mats.solid.dispose();
      mats.print.dispose();
      atlas.dispose();
    },
    stats: { drawCalls: 2, triangles: Math.round(mesher.triangles) },
  };
}

function buildItem(c: Ctx, base: THREE.Matrix4, it: SignItem) {
  switch (it.kind) {
    case "direction":
      return directionSign(c, base, it);
    case "km":
      return kmStone(c, base, it);
    case "place-entry":
    case "place-exit":
      return placeBoard(c, base, it);
    case "warning":
      return warningSign(c, base, it);
    case "chevron":
      return chevron(c, base, it);
  }
}
