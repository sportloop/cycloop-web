import * as THREE from "three";
import { FALLS, lakeById } from "../../../world/terrain/hollowpine";
import { paint } from "../../props/countryside-geo";
import { riverWaterMaterial, tickRiverTime } from "../river/materials";
import { Builder, hashN, kitOf } from "../features/common";
import { Pacer } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { polyAt, polyLength, put, rngOf, type XZ } from "./common";

/**
 * Pine Lake falls (terrain: world/terrain/hollowpine.ts `FALLS`): the stream
 * off Hollow Fell runs down its notch to the lip, drops ~28 m off the
 * escarpment as a white sheet (the river-water shader at full white water,
 * racing downwards) into a churning plunge pool, and runs on down to Pine
 * Lake under the forest road's bridge. Boulders round the pool and the foot
 * of the face.
 */

const LOOK = { deep: "#123f5c", mid: "#1f6d86", shallow: "#3f9c95" };

type Strip = { pos: number[]; aw: number[]; idx: number[] };
const strip = (): Strip => ({ pos: [], aw: [], idx: [] });

function meshOf(s: Strip, speed: number, both: boolean, name: string) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(s.pos, 3));
  g.setAttribute("aRiver", new THREE.Float32BufferAttribute(s.aw, 4));
  const idx = both ? [...s.idx, ...s.idx.slice().reverse()] : s.idx;
  g.setIndex(idx);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, riverWaterMaterial({ speed, ...LOOK }));
  m.renderOrder = 2;
  m.name = name;
  return m;
}

/** A ribbon down a stream polyline (water surface from `level(t)`), `half` m each side. */
function streamRibbon(ctx: SiteContext, pts: readonly XZ[], half: number, level: (t: number, L: number) => number, rough: (t: number, L: number) => number): Strip {
  const out = strip();
  const L = polyLength(pts);
  const n = Math.max(2, Math.ceil(L / 3));
  const across = [-1, -0.5, 0, 0.5, 1];
  for (let r = 0; r <= n; r += 1) {
    const s = (r / n) * L;
    const p = polyAt(pts, s);
    const y = level(s, L);
    for (const a of across) {
      const w = a * half;
      const x = p.x - p.tz * w;
      const z = p.z + p.tx * w;
      out.pos.push(x, y, z);
      out.aw.push(s, w, y - ctx.heightAt(x, z), rough(s, L));
    }
    if (r > 0) {
      const A = (r - 1) * across.length;
      const B = r * across.length;
      for (let k = 0; k + 1 < across.length; k += 1) out.idx.push(A + k, B + k, A + k + 1, A + k + 1, B + k, B + k + 1);
    }
  }
  return out;
}

export function* fallsSteps(ctx: SiteContext): KitSteps<KitBuild> {
  const root = new THREE.Group();
  root.name = "hollowpine-falls";
  const pace = new Pacer(1);
  const [lx, lz] = FALLS.lip;
  const [px, pz] = FALLS.pool;
  const lake = lakeById("pine-lake");

  // --- The sheet: rows from the lip down to the pool, kept just off the face.
  const dx0 = px - lx;
  const dz0 = pz - lz;
  const dl = Math.hypot(dx0, dz0) || 1;
  const dx = dx0 / dl;
  const dz = dz0 / dl;
  const top = FALLS.top - 0.3;
  const bottom = FALLS.poolLevel;
  const sheet = strip();
  const across = [-1, -0.6, -0.2, 0.2, 0.6, 1];
  const rows = 28;
  let u = -2;
  for (let r = 0; r <= rows; r += 1) {
    yield* pace.tick();
    const f = r / rows;
    const y = top + (bottom - top) * f;
    // Out past the face (first point whose ground is under the water), then a little free-fall kick.
    let free = u;
    for (let q = Math.max(u, -2); q < dl + 6; q += 0.5) {
      free = q;
      if (ctx.heightAt(lx + dx * q, lz + dz * q) < y - 0.7) break;
    }
    u = Math.max(u, free);
    const off = u + Math.sqrt(top - y) * 0.35;
    const half = 3.6 + f * 2.2;
    for (const a of across) {
      const w = a * half + hashN(r, a * 7) * 0.25;
      sheet.pos.push(lx + dx * off - dz * w, y, lz + dz * off + dx * w);
      sheet.aw.push(top - y, w, 1.6, Math.abs(a) > 0.9 ? 0.8 : 1);
    }
    if (r > 0) {
      const A = (r - 1) * across.length;
      const B = r * across.length;
      for (let k = 0; k + 1 < across.length; k += 1) sheet.idx.push(A + k, B + k, A + k + 1, A + k + 1, B + k, B + k + 1);
    }
  }
  root.add(meshOf(sheet, 7, true, "falls-sheet"));

  // --- Plunge pool: rings, white water fading out from the foot of the falls.
  const pool = strip();
  const R = FALLS.poolR + 8;
  const rings = 8;
  const segs = 28;
  pool.pos.push(px, bottom, pz);
  pool.aw.push(0, 0, bottom - ctx.heightAt(px, pz), 1);
  for (let i = 1; i <= rings; i += 1) {
    yield* pace.tick();
    const rr = (i / rings) * R;
    for (let k = 0; k < segs; k += 1) {
      const a = (k / segs) * Math.PI * 2;
      const x = px + Math.cos(a) * rr;
      const z = pz + Math.sin(a) * rr;
      pool.pos.push(x, bottom, z);
      pool.aw.push(rr, a * rr, bottom - ctx.heightAt(x, z), Math.max(0, 1 - rr / (FALLS.poolR * 0.85)) * 0.95);
    }
  }
  for (let k = 0; k < segs; k += 1) pool.idx.push(0, 1 + ((k + 1) % segs), 1 + k);
  for (let i = 1; i < rings; i += 1) {
    const A = 1 + (i - 1) * segs;
    const B = 1 + i * segs;
    for (let k = 0; k < segs; k += 1) {
      const k1 = (k + 1) % segs;
      pool.idx.push(A + k, A + k1, B + k, A + k1, B + k1, B + k);
    }
  }
  root.add(meshOf(pool, 1.6, false, "falls-pool"));

  // --- Streams above and below.
  yield* pace.tick();
  const upper = streamRibbon(
    ctx,
    FALLS.upper,
    4,
    (s, L) => FALLS.top - 1.1 + (1 - s / L) * 9 + 0.7,
    (s, L) => 0.25 + 0.6 * Math.max(0, (s - (L - 20)) / 20),
  );
  root.add(meshOf(upper, 2.4, false, "falls-upper"));
  yield* pace.tick();
  const lower = streamRibbon(
    ctx,
    FALLS.lower,
    5,
    (s, L) => bottom - 0.25 + (lake.level + 0.05 - (bottom - 0.25)) * (s / L),
    (s) => Math.max(0.15, 0.7 - s * 0.03),
  );
  root.add(meshOf(lower, 1.8, false, "falls-lower"));

  // --- Boulders round the pool and along the foot of the face.
  const b = new Builder();
  const rng = rngOf(8811);
  const rock = (x: number, z: number, r: number) => {
    const g = new THREE.IcosahedronGeometry(r, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i += 1) p.setXYZ(i, p.getX(i) * (0.8 + rng() * 0.5), p.getY(i) * (0.55 + rng() * 0.3), p.getZ(i) * (0.8 + rng() * 0.5));
    g.computeVertexNormals();
    const shade = ["#8c8a84", "#7a7872", "#9a968c", "#6f6e69"][Math.floor(rng() * 4)];
    b.vc(put(paint(g, shade), x, ctx.heightAt(x, z) + r * 0.2, z, rng() * 6));
  };
  for (let i = 0; i < 22; i += 1) {
    const a = rng() * Math.PI * 2;
    const rr = FALLS.poolR - 1 + rng() * 9;
    const x = px + Math.cos(a) * rr;
    const z = pz + Math.sin(a) * rr;
    if (Math.abs((x - lx) * -dz + (z - lz) * dx) < 5 && (x - lx) * dx + (z - lz) * dz < dl) continue; // not in the sheet
    rock(x, z, 0.8 + rng() * 1.8);
  }
  const [[ax, az], [bx, bz]] = FALLS.scarp;
  for (let i = 0; i < 26; i += 1) {
    const t = 0.25 + rng() * 0.5;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t + 6 + rng() * 12;
    if (Math.hypot(x - px, z - pz) < FALLS.poolR + 2) continue;
    rock(x, z, 1 + rng() * 2.6);
  }
  yield;
  yield* b.buildSteps(root);
  return kitOf(root, (t) => tickRiverTime(t));
}
