import * as THREE from "three";
import {
  FALLS,
  LAKES,
  hollowpineLakeAt,
  type Lake,
} from "../../../world/terrain/hollowpine";
import { paint, type Geo } from "../../props/countryside-geo";
import { pbox, pcyl } from "../../props/kit";
import { riverWaterMaterial, tickRiverTime } from "../river/materials";
import { Builder, kitOf } from "../features/common";
import { Pacer, tickPlateau } from "../plateau/common";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { footprintGround, registerBuilding } from "../standalone";
import { put, rngOf, yawTo } from "./common";

/**
 * Hollowpine's lakes (terrain: world/terrain/hollowpine.ts `LAKES`): a still
 * water surface per lake (river-water shader, no flow; depth bands from the
 * basin), timber jetties on the shore nearest a road with canoes tied up
 * alongside and a few pulled up on the bank, and a boathouse on the bigger
 * lakes.
 */

const LOOK = { speed: 0, deep: "#123f5c", mid: "#1f6d86", shallow: "#3f9c95" };

/** Still-water grid over a lake (cells only where the basin is under its level). */
export function* lakeWaterSteps(
  ctx: SiteContext,
  L: Lake,
  pace: Pacer,
  step = 8,
): KitSteps<THREE.Mesh | null> {
  const ext = Math.max(L.rx, L.rz) * 1.25 + 20;
  const minX = L.x - ext;
  const minZ = L.z - ext;
  const n = Math.ceil((2 * ext) / step) + 1;
  const depth = new Float32Array(n * n);
  const inL = new Uint8Array(n * n);
  for (let j = 0; j < n; j += 1) {
    yield* pace.tick();
    for (let i = 0; i < n; i += 1) {
      const x = minX + i * step;
      const z = minZ + j * step;
      const k = j * n + i;
      inL[k] = hollowpineLakeAt(x, z, 40) === L ? 1 : 0;
      depth[k] = inL[k] ? L.level - ctx.heightAt(x, z) : -5;
    }
  }
  const pos: number[] = [];
  const aw: number[] = [];
  const idx: number[] = [];
  const map = new Int32Array(n * n).fill(-1);
  const vert = (i: number, j: number) => {
    const k = j * n + i;
    if (map[k] >= 0) return map[k];
    const x = minX + i * step;
    const z = minZ + j * step;
    map[k] = pos.length / 3;
    pos.push(x, L.level, z);
    aw.push(x, z, Math.max(-3, depth[k]), 0);
    return map[k];
  };
  for (let j = 0; j + 1 < n; j += 1) {
    yield* pace.tick();
    for (let i = 0; i + 1 < n; i += 1) {
      const ks = [
        j * n + i,
        j * n + i + 1,
        (j + 1) * n + i,
        (j + 1) * n + i + 1,
      ];
      if (!ks.some((k) => inL[k] && depth[k] > 0)) continue;
      if (!ks.every((k) => inL[k])) continue;
      const a = vert(i, j);
      const b = vert(i + 1, j);
      const c = vert(i, j + 1);
      const d = vert(i + 1, j + 1);
      idx.push(a, c, b, b, c, d);
    }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aRiver", new THREE.Float32BufferAttribute(aw, 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, riverWaterMaterial(LOOK));
  m.name = `lake:${L.id}`;
  m.renderOrder = 1;
  return m;
}

/** Canoe hull along local +Z (bow), bottom near y = 0. */
export function canoeGeo(hex: string, len = 4.8): Geo[] {
  // Lower half of a stretched sphere: a bowl open at the top.
  const h = new THREE.SphereGeometry(
    1,
    10,
    4,
    0,
    Math.PI * 2,
    Math.PI / 2,
    Math.PI / 2,
  );
  h.scale(0.42, 0.36, len / 2);
  h.translate(0, 0.36, 0);
  const floor = new THREE.CircleGeometry(1, 10);
  floor.rotateX(-Math.PI / 2);
  floor.scale(0.34, 1, len * 0.42);
  floor.translate(0, 0.16, 0);
  return [
    paint(h, hex),
    paint(floor, "#b98d5c"),
    pbox(0.7, 0.04, 0.18, "#c9a06a", 0, 0.3, 0.6),
    pbox(0.7, 0.04, 0.18, "#c9a06a", 0, 0.3, -0.7),
    paddle(),
  ];
}

function paddle(): Geo {
  const g = new THREE.BoxGeometry(0.06, 0.03, 1.5);
  g.translate(0.15, 0.4, 0);
  return paint(g, "#b88a55");
}

const CANOES = ["#d8452f", "#e9a23b", "#2f7d5c", "#2d6fa3", "#f1e4c6"];

/** Shore point of a lake along bearing `a` from its centre (first dry ground going out), with the inward unit direction. */
function shoreAlong(ctx: SiteContext, L: Lake, a: number) {
  const dx = Math.cos(a);
  const dz = Math.sin(a);
  for (let r = 10; r < L.rx * 1.6; r += 2) {
    const x = L.x + dx * r;
    const z = L.z + dz * r;
    if (ctx.heightAt(x, z) > L.level + 0.25) return { x, z, ix: -dx, iz: -dz };
  }
  return null;
}

export type LakeDressing = {
  lake: Lake;
  /** Number of jetties (on the shore nearest a road, spread apart). */
  jetties: number;
  boathouse: boolean;
  /** Distance from a point to the nearest road edge (m) (world.traffic.edgeDistance). */
  roadDist: (x: number, z: number) => number;
};

/** A lake: water + jetties, canoes, a boathouse. */
export function* lakeSteps(
  ctx: SiteContext,
  spec: LakeDressing,
): KitSteps<KitBuild> {
  const L = spec.lake;
  const root = new THREE.Group();
  root.name = `hollowpine-lake:${L.id}`;
  const pace = new Pacer(1);
  const water = yield* lakeWaterSteps(ctx, L, pace, L.rx > 300 ? 10 : 6);
  if (water) root.add(water);

  const b = new Builder();
  const rng = rngOf(L.seed * 977 + 13);
  // Candidate shore spots: near a road (seen from it) but not on it.
  const cands: {
    x: number;
    z: number;
    ix: number;
    iz: number;
    a: number;
    d: number;
  }[] = [];
  for (let k = 0; k < 48; k += 1) {
    const a = (k / 48) * Math.PI * 2;
    const p = shoreAlong(ctx, L, a);
    if (!p) continue;
    const d = spec.roadDist(p.x, p.z);
    if (d < 14 || d > 140) continue;
    cands.push({ ...p, a, d });
  }
  cands.sort((p, q) => p.d - q.d);
  const chosen: typeof cands = [];
  for (const c of cands) {
    if (chosen.length >= spec.jetties) break;
    if (chosen.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < 160)) continue;
    chosen.push(c);
  }
  for (const [ji, c] of chosen.entries()) {
    yield* pace.tick();
    const yaw = yawTo(c.ix, c.iz);
    const len = 16 + rng() * 8;
    const deck = L.level + 0.7;
    const parts: Geo[] = [];
    // Deck planks + stringers, posts every 3 m, a T-head at the end.
    for (let s = -3; s < len; s += 0.5)
      parts.push(
        pbox(2.4, 0.08, 0.42, s % 1 ? "#a77a4c" : "#9b6f43", 0, deck, s + 0.25),
      );
    for (const sx of [-1.05, 1.05])
      parts.push(
        pbox(0.16, 0.22, len + 3, "#6d4c30", sx, deck - 0.22, len / 2 - 1.5),
      );
    for (let s = 0; s <= len; s += 3) {
      for (const sx of [-1.1, 1.1]) {
        const gy = Math.min(
          L.level - 1.5,
          ctx.heightAt(c.x + c.ix * s, c.z + c.iz * s),
        );
        parts.push(pcyl(0.13, 0.15, deck - gy + 0.4, "#5b3f28", sx, gy, s, 6));
      }
    }
    parts.push(pbox(6, 0.08, 2.6, "#a77a4c", 0, deck, len + 1.2));
    for (const sx of [-2.8, 2.8])
      parts.push(
        pcyl(0.13, 0.15, 2.2, "#5b3f28", sx, L.level - 1.5, len + 1.2, 6),
      );
    // A bench and a lifebuoy post at the end.
    parts.push(
      pbox(1.6, 0.08, 0.4, "#8b6038", 0, deck + 0.45, len + 2.2),
      pbox(0.1, 0.45, 0.3, "#6d4c30", -0.6, deck, len + 2.2),
      pbox(0.1, 0.45, 0.3, "#6d4c30", 0.6, deck, len + 2.2),
    );
    parts.push(pcyl(0.06, 0.06, 1.6, "#ffffff", 2.6, deck, len + 0.4, 5));
    {
      const ring = new THREE.TorusGeometry(0.36, 0.09, 5, 10);
      parts.push(put(paint(ring, "#e8482f"), 2.6, deck + 1.2, len + 0.5));
    }
    for (const p of parts) b.vc(put(p, c.x, 0, c.z, yaw));
    // Canoes tied up alongside (on the water) and two on the bank.
    const nc = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < nc; i += 1) {
      const side = i % 2 ? 1 : -1;
      const s = 4 + i * 3.2 + rng();
      const hull = canoeGeo(CANOES[(ji * 3 + i) % CANOES.length]);
      for (const g of hull)
        b.vc(
          put(
            put(g, side * 2.2, L.level - 0.12, s, (rng() - 0.5) * 0.08),
            c.x,
            0,
            c.z,
            yaw,
          ),
        );
    }
    for (let i = 0; i < 2; i += 1) {
      const ox = (i ? 5 : -5) + (rng() - 0.5);
      const bx = c.x - c.ix * 4 + Math.cos(yaw) * ox;
      const bz = c.z - c.iz * 4 - Math.sin(yaw) * ox;
      const gy = ctx.heightAt(bx, bz);
      for (const g of canoeGeo(CANOES[(ji + i + 2) % CANOES.length])) {
        // Upside down on the bank.
        g.rotateZ(Math.PI);
        g.translate(0, 0.72, 0);
        b.vc(put(g, bx, gy, bz, yaw + 1.3 + rng() * 0.4));
      }
    }
    // Boathouse beside the first jetty's root.
    if (spec.boathouse && ji === 0) {
      // Out over the water until the bank behind doesn't rise into its walls.
      let hx = 0;
      let hz = 0;
      let gy = 0;
      let dig = Infinity;
      for (const ox of [9, -9, 14, -14])
        for (const t of [
          -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, -4, -5, -6,
        ]) {
          if (dig <= 0.3) break;
          const px = c.x + c.ix * t + Math.cos(yaw) * ox;
          const pz = c.z + c.iz * t - Math.sin(yaw) * ox;
          const py = Math.max(L.level + 0.2, ctx.heightAt(px, pz));
          const d =
            footprintGround(ctx.heightAt, px, pz, 5.2, 9, yaw).hi - (py + 0.1);
          if (d < dig - 0.05) [hx, hz, gy, dig] = [px, pz, py, d];
        }
      registerBuilding({
        name: "boathouse",
        x: hx,
        z: hz,
        w: 5.2,
        d: 9,
        yaw,
        floor: gy + 0.1,
        water: true,
      });
      const bh: Geo[] = [];
      bh.push(pbox(5.2, 3, 9, "#8a8378", 0, -2.9, 0));
      bh.push(pbox(5, 3, 8.6, "#8b4b2b", 0, 0.1, 0));
      bh.push(pbox(3.2, 2.4, 0.1, "#3a2a1e", 0, 0.1, 4.31));
      // Steep gable roof (ridge along z).
      for (const s of [-1, 1]) {
        const r = new THREE.BoxGeometry(3.4, 0.14, 10.2);
        r.rotateZ(s * 0.78);
        bh.push(put(paint(r, "#3f3a36"), s * 1.2, 4.3, 0));
      }
      const tri = new THREE.Shape([
        new THREE.Vector2(-2.5, 0),
        new THREE.Vector2(2.5, 0),
        new THREE.Vector2(0, 2.4),
      ]);
      const gab = new THREE.ExtrudeGeometry(tri, {
        depth: 8.6,
        bevelEnabled: false,
      });
      gab.translate(0, 3.1, -4.3);
      bh.push(paint(gab, "#9a5a35"));
      for (const g of bh) b.vc(put(g, hx, gy, hz, yaw));
    }
  }
  yield;
  yield* b.buildSteps(root);
  return kitOf(root, (t) => {
    tickRiverTime(t);
    tickPlateau(t);
  });
}

export { LAKES, FALLS };
