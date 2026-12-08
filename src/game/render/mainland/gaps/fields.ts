import * as THREE from "three";
import type { World } from "../../../world/island";
import { coastDistanceAt } from "../../../world/mainland";
import { FIELD_CELL, FIELD_LOOKS, fieldAt, fieldCell, type FieldUse } from "../../../world/mainlandFields";
import { REGIONS } from "../../../world/regions";
import { DISTILLERY } from "../../../world/terrain/gaps";
import { mergeParts, paint, type Geo } from "../../props/countryside-geo";
import { pbox } from "../../props/kit";
import { buildFieldDressing, type FieldKind, type FieldSpec } from "../plateau";
import { Sink, trs } from "../plateau/common";
import type { KitBuild, SiteContext } from "../types";
import type { MainlandKitFactory } from "../../mainlandKits";

/**
 * Field dressing on the mainland's real fields (world/mainlandFields.ts):
 * lavender / sunflower rows and hay bales on the field cells beside the
 * roads, in ~1.2 km tiles (each its own lazily built, distance-culled kit),
 * plus the lavender distillery's estate on the plateau road: its yard and
 * drive, the distillery (plateau kit), its own lavender plots and hives.
 *
 * Cheap by construction: only cells whose site is within `ROADSIDE` m of a
 * road are dressed (that's what riders see), each as one inscribed rectangle
 * capped in size; the plateau kit merges a tile into ≤ 6 draw calls.
 */

const TILE = 1200;
/** Only fields this close to a road get 3D dressing (m, cell site to road). */
const ROADSIDE = 230;
const MAX_SIZE: Record<FieldKind, number> = { lavender: 70, sunflower: 56, hay: 110 };
const MIN_SIZE = 26;
/** Row instances per tile, at most (the nearest-to-road fields first). */
const TILE_ROWS = 2500;
/** Row pitch matching the terrain paint (FIELD_LOOKS spacing). */
const PITCH: Record<FieldKind, number> = { lavender: FIELD_LOOKS.lavender.spacing, sunflower: FIELD_LOOKS.sunflower.spacing * 1.5, hay: FIELD_LOOKS.hay.spacing };
const DRESSED: Partial<Record<FieldUse, FieldKind>> = { lavender: "lavender", sunflower: "sunflower", hay: "hay" };

/**
 * A field-aligned square inside cell (ix, iz): inscribed in the cell's
 * incircle round its site (the site's distance to the nearest cell edge), off
 * the headland, shrunk once if a road clips it.
 */
function fitField(world: World, ix: number, iz: number): FieldSpec | null {
  const c = fieldCell(ix, iz);
  if (!c) return null;
  const kind = DRESSED[c.use];
  if (!kind) return null;
  if (!world.roadNear(c.x, c.z, ROADSIDE, "")) return null;
  // Terrain rows run perpendicular to n = (cos a, sin a); the kit's rows run along `heading`, across (cos h, −sin h).
  const a = c.angle;
  const nx = Math.cos(a);
  const nz = Math.sin(a);
  const lx = -Math.sin(a);
  const lz = Math.cos(a);
  const r = fieldAt(c.x, c.z, c.kind).edge - FIELD_LOOKS[c.use].headland - 2;
  let size = Math.min(MAX_SIZE[kind], r * Math.SQRT2);
  const clear = (s: number) => {
    const h = s / 2;
    for (const [u, v] of [[-h, -h], [h, -h], [h, h], [-h, h], [0, -h], [0, h], [-h, 0], [h, 0], [0, 0]]) {
      if (world.roadNear(c.x + nx * u + lx * v, c.z + nz * u + lz * v, 4, "")) return false;
    }
    return true;
  };
  if (size >= MIN_SIZE && !clear(size)) size *= 0.7;
  if (size < MIN_SIZE || !clear(size)) return null;
  // Snap the centre across the rows so the kit's rows sit on the painted ones.
  const pitch = PITCH[kind];
  const nRows = Math.max(1, Math.floor(size / pitch));
  const first = c.x * nx + c.z * nz - ((nRows - 1) * pitch) / 2;
  const want = (Math.floor(first / pitch) + 0.5) * pitch;
  const du = want - first;
  return { kind, centre: { x: c.x + nx * du, z: c.z + nz * du }, size: [size, size], heading: -a, rowSpacing: pitch };
}

/** Fields to dress whose cell site falls in tile (tx, tz). */
function tileFields(world: World, tx: number, tz: number): FieldSpec[] {
  const out: FieldSpec[] = [];
  const x0 = tx * TILE;
  const z0 = tz * TILE;
  const i0 = Math.floor(x0 / FIELD_CELL) - 1;
  const i1 = Math.floor((x0 + TILE) / FIELD_CELL) + 1;
  const j0 = Math.floor(z0 / FIELD_CELL) - 1;
  const j1 = Math.floor((z0 + TILE) / FIELD_CELL) + 1;
  for (let ix = i0; ix <= i1; ix += 1)
    for (let iz = j0; iz <= j1; iz += 1) {
      const c = fieldCell(ix, iz);
      if (!c || c.x < x0 || c.x >= x0 + TILE || c.z < z0 || c.z >= z0 + TILE) continue;
      if (Math.hypot(c.x - DISTILLERY.x, c.z - DISTILLERY.z) < 260) continue;
      const f = fitField(world, ix, iz);
      if (f) out.push(f);
    }
  // Row budget: hay is nearly free (a few bales); rows go to the fields in cell order until the budget's spent.
  let rows = 0;
  return out.filter((f) => {
    if (f.kind === "hay") return true;
    rows += Math.floor(f.size[0] / (f.rowSpacing ?? 2)) * Math.floor(f.size[1] / 4);
    return rows <= TILE_ROWS;
  });
}

/** One kit per ~1.2 km tile of the mainland's land (fields are found when the tile is built). */
export function fieldTileKits(world: World): MainlandKitFactory[] {
  const b = REGIONS.find((r) => r.id === "mainland")!.bounds;
  const out: MainlandKitFactory[] = [];
  for (let tx = Math.floor(b.minX / TILE); tx * TILE < b.maxX; tx += 1)
    for (let tz = Math.floor(b.minZ / TILE); tz * TILE < b.maxZ; tz += 1) {
      const cx = (tx + 0.5) * TILE;
      const cz = (tz + 0.5) * TILE;
      // Skip open sea (a tile's centre more than its half-diagonal offshore).
      if (coastDistanceAt(cx, cz) < -TILE * 0.75) continue;
      out.push({
        id: `fields:${tx},${tz}`,
        at: { x: cx, z: cz },
        reach: TILE * 0.71,
        view: 650,
        build: (ctx) => {
          const fields = tileFields(world, tx, tz);
          if (!fields.length) return emptyKit();
          // The terrain paints the fields: the kit adds only plants and bales.
          return buildFieldDressing(ctx, { fields, ground: false });
        },
      });
    }
  return out;
}

function emptyKit(): KitBuild {
  const g = new THREE.Group();
  g.name = "fields-empty";
  return { object: g, dispose: () => g.removeFromParent(), stats: { drawCalls: 0, triangles: 0 } };
}

// ---------------------------------------------------------------------------
// Lavender distillery estate
// ---------------------------------------------------------------------------

/** Draped quad strip (gravel yard / drive) in a local frame (u along, v across) — cell `step` m. */
function drape(heightAt: (x: number, z: number) => number, o: { x: number; z: number }, ux: number, uz: number, vx: number, vz: number, u0: number, u1: number, v0: number, v1: number, hex: string, lift = 0.06, step = 5): Geo {
  const nu = Math.max(1, Math.ceil((u1 - u0) / step));
  const nv = Math.max(1, Math.ceil((v1 - v0) / step));
  const pos: number[] = [];
  const P = (u: number, v: number) => {
    const x = o.x + ux * u + vx * v;
    const z = o.z + uz * u + vz * v;
    return [x, heightAt(x, z) + lift, z];
  };
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const a0 = u0 + ((u1 - u0) * i) / nu;
      const a1 = u0 + ((u1 - u0) * (i + 1)) / nu;
      const b0 = v0 + ((v1 - v0) * j) / nv;
      const b1 = v0 + ((v1 - v0) * (j + 1)) / nv;
      const q = [P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1)];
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
  return paint(g, hex);
}

/** Nearest road sample to (x, z) with its tangent and the road's half width. */
function nearestRoad(world: World, x: number, z: number) {
  let best = { d: Infinity, x: 0, z: 0, tx: 1, tz: 0, half: 4 };
  for (const e of world.roads.edges) {
    const L = e.line;
    for (let i = 0; i < L.count; i += 1) {
      const d = Math.hypot(L.xs[i] - x, L.zs[i] - z);
      if (d < best.d) best = { d, x: L.xs[i], z: L.zs[i], tx: L.txs[i], tz: L.tzs[i], half: e.style.half };
    }
  }
  return best;
}

export function buildDistilleryEstate(ctx: SiteContext, world: World): KitBuild {
  const { heightAt } = ctx;
  const road = nearestRoad(world, DISTILLERY.x, DISTILLERY.z);
  // Estate frame: u along the road, v away from it (towards the yard).
  const ux = road.tx;
  const uz = road.tz;
  let vx = -uz;
  let vz = ux;
  if ((DISTILLERY.x - road.x) * vx + (DISTILLERY.z - road.z) * vz < 0) {
    vx = -vx;
    vz = -vz;
  }
  const off = (DISTILLERY.x - road.x) * vx + (DISTILLERY.z - road.z) * vz;
  const at = (u: number, v: number) => ({ x: road.x + ux * u + vx * (off + v), z: road.z + uz * u + vz * (off + v) });
  // The distillery's front (its +Z) faces the road.
  const heading = Math.atan2(-vx, -vz);
  const roadSide = Math.atan2(ux, uz);
  const fieldHeading = roadSide;
  const lav = (u: number, v: number, w: number, d: number, kind: FieldKind = "lavender"): FieldSpec => ({
    kind,
    centre: at(u, v),
    size: [w, d],
    heading: fieldHeading,
    rowSpacing: PITCH[kind],
  });
  // Plots: behind and either side of the yard, a sunflower strip by the road.
  // Plots inside the pad's tree-free ring (~70 m): either side of the yard, behind it, sunflowers by the drive.
  const fields: FieldSpec[] = [
    lav(-45, 10, 46, 30),
    lav(45, 10, 46, 30),
    lav(0, 46, 24, 76),
    lav(-22, -26, 10, 28, "sunflower"),
    lav(22, -26, 10, 28, "sunflower"),
  ];
  // Hives between the yard wall and the back plot, facing the road (south-ish, the morning sun).
  const hives = [
    { ...at(-20, 27), yaw: heading, count: 6 },
    { ...at(16, 27), yaw: heading, count: 5 },
  ];
  const b = buildFieldDressing(ctx, { fields, hives, distillery: { x: DISTILLERY.x, z: DISTILLERY.z, heading, name: "Distillerie" } });
  // Yard (gravel) + drive to the road + a low dry-stone wall round the back of the yard.
  const sink = new Sink();
  const o = at(0, 0);
  const parts: Geo[] = [drape(heightAt, o, ux, uz, vx, vz, -22, 22, -16, 18, "#d8c9a6", 0.05, 4), drape(heightAt, at(0, -off), ux, uz, vx, vz, -4, 4, road.half - 0.5, off - 16, "#d2c29c", 0.06, 4)];
  sink.vc(mergeParts(parts));
  const wall: Geo[] = [];
  const W = (u0: number, v0: number, u1: number, v1: number) => {
    const n = Math.max(1, Math.round(Math.hypot(u1 - u0, v1 - v0) / 3));
    for (let k = 0; k < n; k++) {
      const a = at(u0 + ((u1 - u0) * (k + 0.5)) / n, v0 + ((v1 - v0) * (k + 0.5)) / n);
      const y = heightAt(a.x, a.z);
      const g = pbox(3.05, 0.9, 0.55, k % 2 ? "#b8ab95" : "#a99c86", 0, -0.2, 0);
      g.applyMatrix4(trs(a.x, y, a.z, Math.atan2(ux * (u1 - u0) + vx * (v1 - v0), uz * (u1 - u0) + vz * (v1 - v0)) + Math.PI / 2));
      wall.push(g);
    }
  };
  W(-24, -16, -24, 20);
  W(-24, 20, 24, 20);
  W(24, 20, 24, -16);
  sink.vc(mergeParts(wall));
  // A sign at the drive's mouth.
  const sp = at(7, -off + road.half + 2.5);
  const sy = heightAt(sp.x, sp.z);
  sink.vc(mergeParts([pbox(0.14, 1.9, 0.14, "#7a5432", -0.8, 0, 0), pbox(0.14, 1.9, 0.14, "#7a5432", 0.8, 0, 0), pbox(2.1, 0.7, 0.1, "#6b3f8f", 0, 1.3, 0), pbox(1.8, 0.14, 0.12, "#e9d8ff", 0, 1.6, 0)]), trs(sp.x, sy, sp.z, roadSide + Math.PI / 2));
  sink.build(b.object);
  return b;
}

/** The distillery estate kit. */
export function distilleryKit(world: World): MainlandKitFactory {
  return {
    id: "lavender-distillery",
    at: { x: DISTILLERY.x, z: DISTILLERY.z },
    reach: 120,
    view: 1500,
    build: (ctx) => buildDistilleryEstate(ctx, world),
  };
}
