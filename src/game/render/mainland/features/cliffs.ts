import * as THREE from "three";
import { createRng } from "../../../core/math";
import { CLIFFS, cliffEnds, coveFactor, lighthouseSpot, sdLine } from "../../../world/terrain/features";
import { paint, textGeometry } from "../../props/countryside-geo";
import { HARBOUR_PROPS } from "../../props/harbour";
import { pball, pbox, pcyl } from "../../props/kit";
import { LANDMARK_PROPS } from "../../props/landmarks";
import { trs } from "../plateau/common";
import type { KitBuild, SiteContext } from "../types";
import { Builder, cottage, Facets, flatNormalsSteps, hashN, kitOf, Pacer, placed, type P3 } from "./common";
import { runSteps, type KitSteps } from "../steps";
import { registerBuilding } from "../standalone";

/**
 * The white cliffs of the south coast (terrain: world/terrain/features.ts
 * `cliffs`) and the fishing cove:
 *  - `buildChalkFace`: a sheer chalk face (flint bands, turf lip) stood just
 *    seaward of the terrain's steep step, per ~1 km stretch, plus sea stacks;
 *  - `buildLighthouse`: the striped lighthouse (rotating lamp) on the
 *    headland with its keeper's cottage and a fenced garden;
 *  - `buildCove`: the harbour — quay, two breakwaters with harbour lights,
 *    moored fishing boats and rowboats, nets, crates and a café on the quay.
 * (The cove's houses are a plateau `buildVillage` placed by index.ts.)
 */

const CHALK = ["#f6f3ea", "#efebdf", "#f3efe4", "#e6e0d0"];
const FLINT = "#c9c1ae";
const TURF = "#7fbf4c";
const FOOT = "#b9b2a2";

/** Chalk face columns over [x0, x1). Skips the cove and the low ends. */
export function buildChalkFace(ctx: SiteContext, x0: number, x1: number): KitBuild {
  return runSteps(chalkFaceSteps(ctx, x0, x1));
}

/** `buildChalkFace`, sliced (KitSteps). */
export function* chalkFaceSteps(ctx: SiteContext, x0: number, x1: number): KitSteps<KitBuild> {
  const pace = new Pacer();
  const root = new THREE.Group();
  root.name = "feature-chalk";
  const f = new Facets();
  const col = new THREE.Color();
  const step = 5;
  const rows = 9;
  const db = CLIFFS.beach - 1.2;
  const dt = CLIFFS.beach + CLIFFS.face + 2.5;
  let prev: P3[] | null = null;
  for (let x = x0; x <= x1 + 0.01; x += step) {
    yield* pace.tick();
    let cur: P3[] | null = null;
    if (cliffEnds(x) > 0.6 && coveFactor(x) < 0.35) {
      const zb = sdLine(x, db);
      const zt = sdLine(x, dt);
      const base = ctx.heightAt(x, zb) - 0.8;
      const top = ctx.heightAt(x, zt);
      if (top - base > 8) {
        cur = [];
        for (let k = 0; k <= rows; k += 1) {
          const q = k / rows;
          const jag = k > 0 && k < rows ? 0.9 * hashN(x * 0.21, k) : 0;
          const d = db + (dt - db) * Math.pow(q, 3.2) - (k > 0 && k < rows ? 0.6 + jag * 0.5 : 0);
          const z = zb + ((zt - zb) * (d - db)) / (dt - db);
          const y = base + (top + 0.2 - base) * q + (k > 0 && k < rows ? hashN(x, k * 2.3) * 0.5 : 0);
          cur.push({ x: x + (k > 0 && k < rows ? jag * 0.6 : 0), y, z });
        }
      }
    }
    if (prev && cur) {
      for (let k = 0; k < rows; k += 1) {
        const yMid = (prev[k].y + cur[k + 1].y) / 2;
        if (k === rows - 1) col.set(TURF);
        else if (k === 0) col.set(FOOT);
        else {
          col.set(CHALK[(k + Math.floor(x / 23)) & 3]);
          if (Math.abs((yMid % 5.5) - 2.7) < 0.45) col.set(FLINT);
        }
        // Faces look out to sea (+z side, towards lower cliffSd).
        f.quad(prev[k], prev[k + 1], cur[k + 1], cur[k], col);
      }
    }
    prev = cur;
  }
  const b = new Builder();
  if (!f.empty) {
    const g = yield* f.geometrySteps();
    // Make sure the faces look seaward (sd decreasing = the shore line's z side).
    b.vc(yield* orientToSteps(g, seaSign(x0, x1)));
  }
  // Sea stacks off the stretch's headlands.
  const rng = createRng(Math.round(x0));
  for (let k = 0; k < 2; k += 1) {
    yield* pace.tick();
    const x = x0 + (x1 - x0) * (0.3 + 0.4 * rng());
    if (cliffEnds(x) < 0.8 || coveFactor(x) > 0.05) continue;
    const z = sdLine(x, -28 - 30 * rng());
    const h = 14 + 16 * rng();
    const g = new THREE.CylinderGeometry(3 + rng() * 2, 6 + rng() * 3, h + 3, 6, 3);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i += 1) {
      const j = 1 + 0.18 * hashN(i * 1.3 + x, p.getY(i));
      p.setX(i, p.getX(i) * j);
      p.setZ(i, p.getZ(i) * j);
    }
    const s = g.toNonIndexed();
    s.translate(x, (h + 3) / 2 - 3, z);
    s.computeVertexNormals();
    b.vc(paintBands(s, h));
    const cap = new THREE.ConeGeometry(3.4, 1.6, 6);
    cap.translate(x, h + 0.6, z);
    b.vc(paint(cap, TURF));
  }
  yield;
  yield* b.buildSteps(root);
  return kitOf(root);
}

function seaSign(x0: number, x1: number) {
  const x = (x0 + x1) / 2;
  return Math.sign(sdLine(x, 0) - sdLine(x, 50)) || 1;
}

/** `orientTo`, sliced: flips a chunk of triangles per step, then the flat normals likewise (same result). */
function* orientToSteps(g: THREE.BufferGeometry, sz: number): KitSteps<THREE.BufferGeometry> {
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const c = g.attributes.color as THREE.BufferAttribute;
  if (g.index || !(p.array instanceof Float32Array) || !(n.array instanceof Float32Array)) return orientTo(g, sz);
  for (let i = 0; i < p.count; i += 3) {
    if (i % 12_000 === 0 && i) yield;
    if (n.getZ(i) * sz >= 0) continue;
    for (const a of [p, c]) {
      const t = [a.getX(i + 1), a.getY(i + 1), a.getZ(i + 1)];
      a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2));
      a.setXYZ(i + 2, t[0], t[1], t[2]);
    }
  }
  yield;
  yield* flatNormalsSteps(p.array, n.array);
  n.needsUpdate = true;
  return g;
}

/** Flip triangles whose normals don't face the sea side (z sign). */
function orientTo(g: THREE.BufferGeometry, sz: number) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const c = g.attributes.color as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 3) {
    if (n.getZ(i) * sz >= 0) continue;
    for (const a of [p, c]) {
      const t = [a.getX(i + 1), a.getY(i + 1), a.getZ(i + 1)];
      a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2));
      a.setXYZ(i + 2, t[0], t[1], t[2]);
    }
  }
  g.computeVertexNormals();
  return g;
}

function paintBands(g: THREE.BufferGeometry, h: number) {
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    c.set(y < 1.2 ? FOOT : y > h - 0.5 ? TURF : CHALK[Math.floor(y / 3) & 3]);
    for (let k = 0; k < 3; k += 1) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

// ---------------------------------------------------------------------------
// Lighthouse
// ---------------------------------------------------------------------------

export function buildHeadLight(ctx: SiteContext): KitBuild {
  return runSteps(headLightSteps(ctx));
}

/** `buildHeadLight`, sliced (KitSteps). */
export function* headLightSteps(ctx: SiteContext): KitSteps<KitBuild> {
  const pace = new Pacer();
  const root = new THREE.Group();
  root.name = "feature-lighthouse";
  const spot = lighthouseSpot();
  const def = LANDMARK_PROPS.find((p) => p.id === "landmark-lighthouse")!;
  const lh = def.build(createRng(91));
  const y = ctx.heightAt(spot.x, spot.z);
  lh.position.set(spot.x, y - 0.2, spot.z);
  lh.scale.setScalar(1.7);
  root.add(lh);
  yield;
  const b = new Builder();
  // Plinth.
  b.stone(pcyl(6.8, 7.4, 1.6, "#ddd6c6", spot.x, y - 1.3, spot.z, 12), 2);
  // Keeper's cottage + whitewashed garden wall, inland of the tower.
  const inland = -spot.sea[1];
  const cx = spot.x - 16;
  const cz = spot.z + inland * 14;
  cottage(b, ctx.heightAt, cx, cz, Math.atan2(0, -inland), {
    w: 8,
    d: 6,
    seed: 4380,
    name: "lighthouse keeper's cottage",
    floors: 1,
    extra: 0.6,
    wall: "#fbfaf4",
    roof: ["#4f6371", "#435562"],
    shutter: "#c2412e",
  });
  yield;
  const wall: [number, number][] = [
    [spot.x - 30, spot.z - 2 * inland],
    [spot.x - 30, spot.z + 28 * inland],
    [spot.x + 12, spot.z + 28 * inland],
    [spot.x + 12, spot.z - 2 * inland],
  ];
  for (let i = 0; i + 1 < wall.length; i += 1) {
    const [ax, az] = wall[i];
    const [bx, bz] = wall[i + 1];
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 3);
    for (let k = 0; k < n; k += 1) {
      yield* pace.tick();
      const t = (k + 0.5) / n;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      const len = Math.hypot(bx - ax, bz - az) / n;
      b.vc(placed(pbox(len + 0.05, 1.0, 0.45, "#f4f1e8", 0, 0, 0), x, ctx.heightAt(x, z) - 0.15, z, Math.atan2(bx - ax, bz - az) + Math.PI / 2));
    }
  }
  // Sign.
  const sx = spot.x + 14;
  const sz = spot.z + inland * 30;
  const sy = ctx.heightAt(sx, sz);
  b.vc(pbox(0.12, 1.6, 0.12, "#5a4632", sx - 1.1, sy, sz));
  b.vc(pbox(0.12, 1.6, 0.12, "#5a4632", sx + 1.1, sy, sz));
  b.vc(pbox(2.8, 0.8, 0.1, "#1f4e6e", sx, sy + 1.3, sz));
  const t = textGeometry("BEACHY POINT", 0.26, "#ffffff");
  t.rotateY(inland > 0 ? 0 : Math.PI);
  b.vc(placed(t, sx, sy + 1.57, sz + inland * 0.07));
  yield;
  yield* b.buildSteps(root);
  return kitOf(root, (time) => def.animate?.(lh, time));
}

// ---------------------------------------------------------------------------
// Fishing cove harbour
// ---------------------------------------------------------------------------

export function buildCove(ctx: SiteContext): KitBuild {
  return runSteps(coveSteps(ctx));
}

/** `buildCove`, sliced (KitSteps): yields every ~2 ms of work. */
export function* coveSteps(ctx: SiteContext): KitSteps<KitBuild> {
  const pace = new Pacer();
  const root = new THREE.Group();
  root.name = "feature-cove";
  const b = new Builder();
  const C = CLIFFS.cove;
  const pt = (x: number, sd: number) => ({ x, z: sdLine(x, sd) });
  const sea = Math.sign(pt(C.x, -10).z - pt(C.x, 20).z) || 1;

  // Quay: a paved stone apron along the cove's beach, a sheer wall to the water.
  const qx0 = C.x - 120;
  const qx1 = C.x + 120;
  const qTop = 2.0;
  const quay = new Facets();
  const wallF = new Facets();
  let prev: { f: P3; bk: P3; fb: P3 } | null = null;
  for (let x = qx0; x <= qx1; x += 4) {
    yield* pace.tick();
    const f0 = pt(x, 3);
    const b0 = pt(x, 26);
    const cur = { f: { x, y: qTop, z: f0.z }, bk: { x, y: Math.max(qTop, ctx.heightAt(x, b0.z) + 0.1), z: b0.z }, fb: { x, y: -2.2, z: f0.z } };
    if (prev) {
      const pave = Math.floor(x / 4) % 2 ? "#d9cfbb" : "#d1c6b0";
      quay.quad(prev.f, cur.f, cur.bk, prev.bk, pave);
      wallF.quad(prev.fb, cur.fb, cur.f, prev.f, "#bdb29c");
    }
    prev = cur;
  }
  yield* pace.tick();
  b.stone(orientUp(yield* quay.geometrySteps()), 2);
  yield* pace.tick();
  b.stone(orientTo(yield* wallF.geometrySteps(), sea), 1);
  yield* pace.tick();
  // Coping, bollards, lamps along the quay edge — none where the coast road
  // runs over the quay's east end.
  const clear = (x: number, z: number, r: number) => (ctx.roadDistance?.(x, z) ?? Infinity) > r;
  for (let x = qx0 + 6; x <= qx1 - 6; x += 12) {
    const p = pt(x, 3.6);
    if (clear(x, p.z, 0.6)) b.vc(pcyl(0.28, 0.32, 0.6, "#2c3238", x, qTop, p.z, 8));
    if (clear(x, p.z, 0.6)) b.vc(pball(0.3, "#2c3238", x, qTop + 0.62, p.z, 0.7, 6));
    if (Math.round(x / 12) % 3 === 0 && clear(x + 3, pt(x + 3, 22).z, 0.6)) {
      const lp = pt(x + 3, 22);
      b.vc(pcyl(0.08, 0.11, 3.8, "#2a3a44", x + 3, qTop, lp.z, 6));
      b.glow(pball(0.25, "#fff0c0", x + 3, qTop + 3.9, lp.z, 1.3, 6));
    }
  }

  // Breakwaters: from each side of the cove, out and curving to the mouth.
  const moles: { x: number; sd: number }[][] = [
    [
      { x: C.x - 175, sd: 14 },
      { x: C.x - 178, sd: -30 },
      { x: C.x - 160, sd: -75 },
      { x: C.x - 120, sd: -110 },
      { x: C.x - 70, sd: -128 },
    ],
    [
      { x: C.x + 175, sd: 14 },
      { x: C.x + 180, sd: -30 },
      { x: C.x + 165, sd: -70 },
      { x: C.x + 130, sd: -98 },
      { x: C.x + 85, sd: -112 },
    ],
  ];
  const lights: { x: number; z: number; colour: string }[] = [];
  for (let mi = 0; mi < moles.length; mi += 1) {
    const m = moles[mi];
    const pts = m.map((q) => pt(q.x, q.sd));
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p.x, 0, p.z)));
    const n = Math.ceil(curve.getLength() / 5);
    for (let k = 0; k < n; k += 1) {
      yield* pace.tick();
      const a = curve.getPointAt(k / n);
      const c = curve.getPointAt((k + 1) / n);
      const len = a.distanceTo(c);
      const mx = (a.x + c.x) / 2;
      const mz = (a.z + c.z) / 2;
      const yaw = Math.atan2(c.x - a.x, c.z - a.z);
      const g = Math.max(ctx.heightAt(mx, mz), -6);
      b.stone(placed(pbox(7.5, 2.6 - g + 0.5, len + 0.3, "#c4b9a2", 0, 0, 0), mx, g - 0.5, mz, yaw), 1);
      b.vc(placed(pbox(7.9, 0.3, len + 0.32, "#d8cfbc", 0, 0, 0), mx, 2.55, mz, yaw));
      // Riprap on the sea side.
      for (const s of [-1, 1]) {
        const rx = mx + Math.cos(yaw) * 4.6 * s;
        const rz = mz - Math.sin(yaw) * 4.6 * s;
        const r = new THREE.IcosahedronGeometry(1.6 + 0.6 * hashN(k, mi + s), 0);
        r.scale(1.4, 0.8, 1.2);
        r.rotateY(k * 1.3 + s);
        r.translate(rx, 0.1, rz);
        b.vc(paint(r, hashN(k * 1.7, s) > 0 ? "#9b958b" : "#b0a99c"));
      }
    }
    const end = curve.getPointAt(1);
    lights.push({ x: end.x, z: end.z, colour: mi === 0 ? "#d9382f" : "#2f9a4a" });
  }
  for (const l of lights) {
    b.vc(pcyl(1.1, 1.3, 5.2, l.colour, l.x, 2.7, l.z, 10));
    b.vc(pcyl(1.2, 1.2, 0.8, "#ffffff", l.x, 4.6, l.z, 10));
    b.vc(pcyl(0.75, 0.75, 0.9, "#30363c", l.x, 7.9, l.z, 8));
    b.glow(pcyl(0.6, 0.6, 0.7, "#fff3c8", l.x, 8.8, l.z, 8));
    b.vc(pcyl(0.1, 0.95, 0.55, l.colour, l.x, 9.5, l.z, 8));
  }

  // Quay furniture: nets, crates, café set, benches, market stall.
  const rng = createRng(3150);
  const props: [string, number, number][] = [
    ["harbour-nets", -95, 12],
    ["harbour-crates", -70, 8],
    ["harbour-nets", -40, 10],
    ["harbour-crates", -28, 18],
    ["harbour-cafe-set", 20, 18],
    ["harbour-cafe-set", 30, 20],
    ["harbour-cafe-set", 40, 17],
    ["harbour-market-stall", 62, 19],
    ["harbour-bench", 80, 8],
    ["harbour-crates", 98, 12],
    ["harbour-bike-rack", 6, 21],
    ["harbour-flagpole", 110, 18],
  ];
  for (const [id, dx, sd] of props) {
    yield* pace.tick();
    const def = HARBOUR_PROPS.find((p) => p.id === id);
    if (!def) continue;
    const p = pt(C.x + dx, sd);
    if (!clear(p.x, p.z, 2)) continue;
    const yaw = sea > 0 ? Math.PI : 0;
    b.sink.prop(def.build(rng), trs(p.x, qTop, p.z, yaw + (rng() - 0.5) * 0.4));
  }
  // Café: a small whitewashed kiosk with an awning, facing the water.
  {
    const p = pt(C.x + 30, 24);
    const yaw = sea > 0 ? 0 : Math.PI;
    registerBuilding({ name: "harbour café", x: p.x, z: p.z - sea * 1.2, w: 7, d: 4.5, yaw, floor: qTop });
    b.vc(placed(pbox(7, 3.2, 4.5, "#fbf7ee", 0, 0, 0), p.x, qTop, p.z - sea * 1.2, yaw));
    b.vc(placed(pbox(7.6, 0.35, 5.1, "#3c79a8", 0, 0, 0), p.x, qTop + 3.2, p.z - sea * 1.2, yaw));
    for (let k = 0; k < 6; k += 1)
      b.cloth(placed(pbox(1.25, 0.08, 2.4, k % 2 ? "#ffffff" : "#2f7fc2", 0, 0, 0), p.x - 3.1 + k * 1.24, qTop + 2.7, p.z + sea * 2.2, yaw + 0 * k));
    const t = textGeometry("CAFE DU PORT", 0.42, "#ffffff");
    if (sea < 0) t.rotateY(Math.PI);
    b.vc(placed(t, p.x, qTop + 2.62, p.z + sea * 1.07));
  }

  // Boats moored in the harbour (bobbing).
  const boats: THREE.Object3D[] = [];
  const bob: { o: THREE.Object3D; ph: number }[] = [];
  const moor: [string, number, number, number][] = [
    ["harbour-fishing-boat", -70, -22, 0.2],
    ["harbour-fishing-boat", -30, -26, -0.1],
    ["harbour-fishing-boat", 50, -24, 0.15],
    ["harbour-rowboat", 0, -14, 0.6],
    ["harbour-rowboat", 15, -16, 1.1],
    ["harbour-rowboat", 85, -15, -0.5],
    ["harbour-fishing-boat", 20, -70, 1.2],
  ];
  for (const [id, dx, sd, yaw] of moor) {
    yield* pace.tick();
    const def = HARBOUR_PROPS.find((p) => p.id === id);
    if (!def) continue;
    const p = pt(C.x + dx, sd);
    if (ctx.heightAt(p.x, p.z) > -0.4) continue;
    const sink = new Builder();
    sink.sink.prop(def.build(rng), new THREE.Matrix4());
    const g = new THREE.Group();
    sink.build(g);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = yaw + (sea > 0 ? Math.PI / 2 : -Math.PI / 2);
    boats.push(g);
    bob.push({ o: g, ph: rng() * 6.28 });
    root.add(g);
  }

  yield;
  yield* b.buildSteps(root);
  return kitOf(root, (t) => {
    for (const { o, ph } of bob) {
      o.position.y = Math.sin(t * 1.1 + ph) * 0.08;
      o.rotation.z = Math.sin(t * 0.9 + ph * 1.3) * 0.05;
      o.rotation.x = Math.sin(t * 0.7 + ph) * 0.03;
    }
  });
}

function orientUp(g: THREE.BufferGeometry) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const c = g.attributes.color as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 3) {
    if (n.getY(i) >= 0) continue;
    for (const a of [p, c]) {
      const t = [a.getX(i + 1), a.getY(i + 1), a.getZ(i + 1)];
      a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2));
      a.setXYZ(i + 2, t[0], t[1], t[2]);
    }
  }
  g.computeVertexNormals();
  return g;
}
