import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createNoise2D } from "../../core/noise";
import { createRng, wrap } from "../../core/math";
import type { SegmentDefinition } from "../../core/segments";
import { ROAD_WIDTH, SEA_LEVEL, WORLD_SEED, WORLD_SIZE, naturalHeight, type World } from "../../world/island";
import type { Animated } from "../scenery";
import { isOnTrafficCorridor } from "../../world/traffic";
import { villageFootprints } from "../structures";
import { createSurfaceSampler } from "./surface";
import { plannedFarmProps } from "./farmstead";
import { LAMP_HEADS, plannedStreetLamps } from "./streetlamps";
import { landAt } from "../../world/landscape";
import { bakedGlowMaterial, bakedMaterial, tickPropTime } from "./kit";
import type { GroundMode, PropDefinition, PropZone } from "./types";

type Spot = { x: number; z: number; zone: PropZone; facing: number };
type Placed = { x: number; z: number; r: number };

/** How many props to scatter per zone. */
const BUDGET: Record<PropZone, number> = {
  harbour: 70,
  village: 90,
  roadside: 130,
  meadow: 150,
  forest: 70,
  beach: 70,
  water: 22,
  hillside: 45,
  summit: 16,
  shore: 26,
};

const VILLAGE_BEFORE = 520;
const VILLAGE_AFTER = 320;

function slopeAt(x: number, z: number) {
  const d = 3;
  return Math.hypot(naturalHeight(x + d, z) - naturalHeight(x - d, z), naturalHeight(x, z + d) - naturalHeight(x, z - d)) / (2 * d);
}

/** Which side of the road (−1 left / +1 right) faces the sea at distance d. */
function seaSide(world: World, d: number) {
  const s = world.route.sample(d);
  const left = naturalHeight(s.x + s.tz * 40, s.z - s.tx * 40);
  const right = naturalHeight(s.x - s.tz * 40, s.z + s.tx * 40);
  return right < left ? 1 : -1;
}

function roadside(world: World, d: number, side: number, offset: number, zone: PropZone): Spot {
  const s = world.route.sample(d);
  const x = s.x - s.tz * offset * side;
  const z = s.z + s.tx * offset * side;
  // +Z of the prop faces back toward the road.
  return { x, z, zone, facing: Math.atan2(s.tz * side, -s.tx * side) };
}

function facingRoad(world: World, x: number, z: number) {
  const near = world.route.nearest(x, z, 200);
  if (!near) return 0;
  return Math.atan2(world.route.xs[near.index] - x, world.route.zs[near.index] - z);
}

function candidates(world: World, segments: SegmentDefinition[], rng: () => number): Spot[] {
  const route = world.route;
  const spots: Spot[] = [];
  const forest = createNoise2D(WORLD_SEED + 12);
  const inVillage = (d: number) => {
    const w = wrap(d, route.length);
    return w > route.length - VILLAGE_BEFORE || w < VILLAGE_AFTER;
  };

  // Village & harbour: along the start/finish straight. Village spots form a
  // "pavement" strip between the road and the house fronts.
  for (let d = -VILLAGE_BEFORE; d < VILLAGE_AFTER; d += 4) {
    const sea = seaSide(world, d);
    spots.push(roadside(world, d + rng() * 4, sea, ROAD_WIDTH / 2 + 9 + rng() * 16, "harbour"));
    spots.push(roadside(world, d + rng() * 4, -sea, ROAD_WIDTH / 2 + 4.6 + rng() * 2.8, "village"));
    spots.push(roadside(world, d + rng() * 4, sea, ROAD_WIDTH / 2 + 4.6 + rng() * 2.8, "village"));
  }

  // Roadside anywhere else.
  for (let d = 0; d < route.length; d += 10) {
    if (inVillage(d)) continue;
    const side = rng() < 0.5 ? -1 : 1;
    spots.push(roadside(world, d + rng() * 8, side, ROAD_WIDTH / 2 + 3 + rng() * 4, "roadside"));
  }

  // Summit: around the end of the KOM.
  for (const seg of segments.filter((s) => s.kind === "climb")) {
    for (let k = 0; k < 70; k += 1) {
      const d = seg.end + (rng() - 0.5) * 140;
      spots.push(roadside(world, d, rng() < 0.5 ? -1 : 1, ROAD_WIDTH / 2 + 3.5 + rng() * 30, "summit"));
    }
  }

  // Open-world zones from a jittered grid.
  const half = WORLD_SIZE / 2 - 60;
  const step = 18;
  for (let gx = -half; gx < half; gx += step) {
    for (let gz = -half; gz < half; gz += step) {
      const x = gx + (rng() - 0.5) * step;
      const z = gz + (rng() - 0.5) * step;
      const h = naturalHeight(x, z);
      const facing = rng() * Math.PI * 2;
      if (h < SEA_LEVEL - 1.5 && h > SEA_LEVEL - 7) {
        spots.push({ x, z, zone: "water", facing });
        continue;
      }
      if (h > SEA_LEVEL - 0.6 && h < SEA_LEVEL + 0.5) {
        // Shoreline: +Z points downhill (out to sea).
        const e = 4;
        const gxh = naturalHeight(x + e, z) - naturalHeight(x - e, z);
        const gzh = naturalHeight(x, z + e) - naturalHeight(x, z - e);
        if (Math.hypot(gxh, gzh) > 0.05) spots.push({ x, z, zone: "shore", facing: Math.atan2(-gxh, -gzh) });
        continue;
      }
      if (h < SEA_LEVEL + 0.6) continue;
      const slope = slopeAt(x, z);
      if (h < SEA_LEVEL + 3 && slope < 0.15) {
        spots.push({ x, z, zone: "beach", facing: facingRoad(world, x, z) + Math.PI });
        continue;
      }
      const f = forest(x / 220, z / 220);
      if (h > 45 && slope > 0.18) spots.push({ x, z, zone: "hillside", facing });
      else if (f > 0.35 && slope < 0.5) spots.push({ x, z, zone: "forest", facing });
      else if (h < 70 && slope < 0.22 && f < 0.1) spots.push({ x, z, zone: "meadow", facing });
    }
  }

  // Farm parcels, yards and farm tracks are dressed from the land-use plan only.
  const kept = spots.filter((s) => {
    const l = landAt(s.x, s.z);
    if (l.dirt < 4.5) return false;
    return s.zone === "roadside" || s.zone === "village" || s.zone === "harbour" || s.zone === "summit" ? l.edge < 1 : !l.id;
  });
  spots.length = 0;
  spots.push(...kept);

  // Shuffle so budgets sample evenly across the map.
  for (let i = spots.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  return spots;
}

function pick(defs: PropDefinition[], rng: () => number) {
  const total = defs.reduce((a, d) => a + d.weight, 0);
  let r = rng() * total;
  for (const d of defs) {
    r -= d.weight;
    if (r <= 0) return d;
  }
  return defs[defs.length - 1];
}

const CHUNK = 250;
const SMALL_CULL = 420;
/** Landmark-sized baked props (barns, lighthouse…) beyond this (m) are a few pixels: hidden. */
const BIG_CULL = 4000;
const noop = () => {};
const GLOBAL_PATCHES = new Set(["atmo", "ink-mask", "atmo-glow"]);
const UP = new THREE.Vector3(0, 1, 0);
const tmpN = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpYaw = new THREE.Quaternion();
const tmpColor = new THREE.Color();

function groundModeOf(def: PropDefinition, zone: PropZone): GroundMode {
  if (zone === "water") return "water";
  return def.ground ?? (def.radius >= 3 ? "level" : "min");
}

/** Plinth geometry from local y = top down to y = bottom (both <= 0.1). */
function foundationGeometry(def: PropDefinition, top: number, bottom: number) {
  const f = def.foundation!;
  const h = top - bottom;
  const g =
    f.shape === "round"
      ? new THREE.CylinderGeometry(f.w / 2, f.w / 2 + h * 0.08, h, 16)
      : new THREE.BoxGeometry(f.w + 0.02, h, f.d + 0.02);
  g.translate(0, bottom + h / 2, 0);
  // Two-tone: courses of stone darker toward the bottom.
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const light = new THREE.Color(f.color ?? "#c9b89a");
  const dark = new THREE.Color(f.color ?? "#c9b89a").multiplyScalar(0.78);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - bottom) / Math.max(0.01, h);
    tmpColor.copy(dark).lerp(light, Math.min(1, t * 1.4));
    col.set([tmpColor.r, tmpColor.g, tmpColor.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, bakedMaterial());
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}


type AnyMat = THREE.Material & { map?: THREE.Texture | null; vertexColors?: boolean; color?: THREE.Color; transparent?: boolean };

/** Map flat-colour toon / glow materials onto the shared vertex-colour ones. */
function convertMaterial(source: AnyMat): { material: THREE.Material; paintColor: THREE.Color | null } {
  // Global patches every toon/glow material carries don't block merging.
  const patched = ((source.userData.shaderPatches as { key: string }[] | undefined) ?? []).some((p) => !GLOBAL_PATCHES.has(p.key));
  const plain = !source.map && !source.transparent && source.side === THREE.FrontSide && !patched;
  if (plain && (source as THREE.MeshToonMaterial).isMeshToonMaterial) {
    return { material: bakedMaterial(), paintColor: source.vertexColors ? null : source.color! };
  }
  if (plain && (source as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
    return { material: bakedGlowMaterial(), paintColor: source.vertexColors ? null : source.color! };
  }
  return { material: source, paintColor: null };
}

function referenced(root: THREE.Object3D) {
  const set = new Set<THREE.Object3D>();
  const visit = (v: unknown, depth: number) => {
    if (!v || depth > 3) return;
    if ((v as THREE.Object3D).isObject3D) set.add(v as THREE.Object3D);
    else if (Array.isArray(v)) v.forEach((x) => visit(x, depth + 1));
    else if (typeof v === "object") Object.values(v as object).forEach((x) => visit(x, depth + 1));
  };
  visit(root.userData, 0);
  return set;
}

/**
 * Animated props stay live, but their static meshes don't need to be
 * separate draw calls: per node, merge unnamed, unreferenced child meshes
 * into one vertex-colour mesh (one per material kind).
 */
export function compactLive(root: THREE.Object3D) {
  const refs = referenced(root);
  const nodes: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) nodes.push(o);
  });
  for (const node of nodes) {
    const groups = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; shadow: boolean; keep: string[] }>();
    const remove: THREE.Object3D[] = [];
    for (const child of node.children) {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || mesh.name || refs.has(mesh) || mesh.children.length || Array.isArray(mesh.material)) continue;
      const { material, paintColor } = convertMaterial(mesh.material as AnyMat);
      if (material !== bakedMaterial() && material !== bakedGlowMaterial()) continue;
      mesh.updateMatrix();
      const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      geo.applyMatrix4(mesh.matrix);
      if (mesh.matrix.determinant() < 0) flipWinding(geo);
      if (paintColor) {
        const n = geo.attributes.position.count;
        const arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) arr.set([paintColor.r, paintColor.g, paintColor.b], i * 3);
        geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      }
      if (!geo.attributes.color) continue;
      for (const name of Object.keys(geo.attributes)) if (!["position", "normal", "color"].includes(name)) geo.deleteAttribute(name);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      const g = groups.get(material) ?? { geos: [], shadow: false, keep: [] };
      g.geos.push(geo);
      g.shadow ||= mesh.castShadow;
      groups.set(material, g);
      remove.push(mesh);
    }
    if (remove.length < 2) continue;
    for (const r of remove) node.remove(r);
    groups.forEach(({ geos, shadow }, material) => {
      const merged = mergeGeometries(geos, false);
      if (!merged) return;
      merged.computeBoundingSphere();
      const m = new THREE.Mesh(merged, material);
      m.castShadow = shadow;
      m.receiveShadow = true;
      node.add(m);
    });
  }
  return root;
}

function flipWinding(geo: THREE.BufferGeometry) {
  for (const name of Object.keys(geo.attributes)) {
    const attr = geo.attributes[name] as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const s = attr.itemSize;
    for (let i = 0; i < attr.count; i += 3) {
      for (let c = 0; c < s; c++) {
        const t = arr[(i + 1) * s + c];
        arr[(i + 1) * s + c] = arr[(i + 2) * s + c];
        arr[(i + 2) * s + c] = t;
      }
    }
  }
}

/**
 * Scatter props into their zones and fit them to the terrain. Static props
 * are baked: flat-colour toon and vertex-colour materials are converted to
 * vertex colours and merged into ONE mesh per chunk (plus one for glowing
 * bits and one for wind-animated cloth), so hundreds of props cost a few
 * draw calls. Animated props stay as live objects.
 */
export function placeProps(world: World, segments: SegmentDefinition[], defs: PropDefinition[]) {
  const rng = createRng(WORLD_SEED + 404);
  const group = new THREE.Group();
  group.name = "props";
  // Always-on clock for shader-animated props (cloth, smoke).
  const animated: Animated[] = [{ update: tickPropTime }];
  if (!defs.length) return { group, animated };

  const surface = createSurfaceSampler(world);
  // Placement log (dev tooling / art review: which prop sits where).
  // `yaw` lets the night lighting find lamp lanterns.
  const debug: { id: string; x: number; y: number; z: number; zone: PropZone; yaw: number }[] = (group.userData.placed = []);
  const placed: Placed[] = [...villageFootprints(world)];
  const counts = new Map<string, number>();
  const zoneUsed = new Map<PropZone, number>();
  const buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[]; shadow: boolean; keep: string[]; big: boolean }>();

  const fits = (x: number, z: number, r: number) => {
    if (world.route.nearest(x, z, ROAD_WIDTH / 2 + r + 0.5)) return false;
    if (isOnTrafficCorridor(x, z, r + 1)) return false;
    return placed.every((p) => (p.x - x) ** 2 + (p.z - z) ** 2 > (p.r + r + 0.6) ** 2);
  };

  const bake = (obj: THREE.Object3D, big: boolean) => {
    obj.updateMatrixWorld(true);
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.visible) return;
      const { material, paintColor } = convertMaterial(mesh.material as THREE.Material);
      const keep: string[] = (material.userData.bakeKeep as string[] | undefined) ?? [];
      let geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      geo.applyMatrix4(mesh.matrixWorld);
      if (mesh.matrixWorld.determinant() < 0) flipWinding(geo);
      if (paintColor) {
        const n = geo.attributes.position.count;
        const arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) arr.set([paintColor.r, paintColor.g, paintColor.b], i * 3);
        geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      }
      const vc = material === bakedMaterial() || material === bakedGlowMaterial() || (material as { vertexColors?: boolean }).vertexColors;
      for (const name of Object.keys(geo.attributes)) {
        if (name === "position" || name === "normal") continue;
        if (name === "uv" && (material as { map?: unknown }).map) continue;
        if (name === "color" && vc) continue;
        if (keep.includes(name)) continue;
        geo.deleteAttribute(name);
      }
      if (vc && !geo.attributes.color) return;
      if (!geo.attributes.normal) geo.computeVertexNormals();
      geo = geo.index ? geo.toNonIndexed() : geo;
      const chunk = `${Math.floor(mesh.matrixWorld.elements[12] / CHUNK)},${Math.floor(mesh.matrixWorld.elements[14] / CHUNK)}`;
      const key = `${material.uuid}|${chunk}|${big ? "big" : "small"}|${Object.keys(geo.attributes).sort().join(",")}`;
      let b = buckets.get(key);
      if (!b) {
        b = { material, geos: [], shadow: false, keep, big };
        buckets.set(key, b);
      }
      b.geos.push(geo);
      b.shadow ||= mesh.castShadow;
    });
  };

  const spots = candidates(world, segments, rng);
  // Landmarks (capped props) first so they get the best spots.
  const ordered = [...defs].sort((a, b) => (a.maxCount ?? 1e9) - (b.maxCount ?? 1e9));
  const landmarks = ordered.filter((d) => (d.maxCount ?? Infinity) <= 2);

  const tryPlace = (def: PropDefinition, spot: Spot, planned = false, rand = rng) => {
    if (planned) {
      if (world.route.nearest(spot.x, spot.z, ROAD_WIDTH / 2 + def.radius * 0.5 + 0.3)) return false;
    } else {
      if ((counts.get(def.id) ?? 0) >= (def.maxCount ?? Infinity)) return false;
      if (!fits(spot.x, spot.z, def.radius)) return false;
    }
    const mode = groundModeOf(def, spot.zone);
    const centre = surface(spot.x, spot.z);
    if (spot.zone !== "water" && spot.zone !== "shore" && centre < SEA_LEVEL + 0.3) return false;

    // Sample the footprint: centre + two rings.
    let lo = centre;
    let hi = centre;
    const r = Math.max(0.3, def.radius * 0.85);
    for (const k of [0.5, 1]) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const h = surface(spot.x + Math.cos(a) * r * k, spot.z + Math.sin(a) * r * k);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
    }
    const drop = hi - lo;
    const maxDrop = def.maxDrop ?? (mode === "level" ? Math.max(1.4, def.radius * 0.45) : mode === "align" ? def.radius * 0.9 + 0.4 : def.radius * 0.7 + 0.35);
    if (!planned && mode !== "water" && spot.zone !== "shore" && drop > maxDrop) return false;

    const obj = def.build(rand);
    const rotation = planned
      ? spot.facing
      : def.orient === "random"
        ? rng() * Math.PI * 2
        : def.orient === "along-road"
          ? spot.facing + Math.PI / 2
          : spot.facing;
    const sink = def.sink ?? 0.04;
    let y = centre;
    tmpYaw.setFromAxisAngle(UP, rotation);
    if (mode === "water") {
      y = SEA_LEVEL;
      obj.quaternion.copy(tmpYaw);
    } else if (mode === "align") {
      const a = Math.max(0.4, def.radius * 0.6);
      const dx = (surface(spot.x + a, spot.z) - surface(spot.x - a, spot.z)) / (2 * a);
      const dz = (surface(spot.x, spot.z + a) - surface(spot.x, spot.z - a)) / (2 * a);
      tmpN.set(-dx, 1, -dz).normalize();
      const tilt = Math.acos(Math.min(1, tmpN.y));
      const maxTilt = def.maxTilt ?? 0.3;
      if (tilt > maxTilt) tmpN.lerp(UP, 1 - maxTilt / tilt).normalize();
      tmpQ.setFromUnitVectors(UP, tmpN);
      obj.quaternion.copy(tmpQ).multiply(tmpYaw);
      // Clamped tilt leaves the uphill rim proud: drop by the residual.
      const residual = Math.max(0, Math.tan(Math.max(0, tilt - maxTilt))) * def.radius * 0.7;
      y = centre - sink - residual * 0.5;
    } else if (mode === "level") {
      obj.quaternion.copy(tmpYaw);
      y = hi - sink;
      if (def.foundation && y - lo > 0.08) obj.add(foundationGeometry(def, 0.12, lo - y - 0.35));
    } else {
      obj.quaternion.copy(tmpYaw);
      y = lo - sink;
    }
    obj.position.set(spot.x, y, spot.z);
    debug.push({ id: def.id, x: spot.x, y, z: spot.z, zone: spot.zone, yaw: rotation });
    placed.push({ x: spot.x, z: spot.z, r: def.radius });
    counts.set(def.id, (counts.get(def.id) ?? 0) + 1);
    zoneUsed.set(spot.zone, (zoneUsed.get(spot.zone) ?? 0) + 1);
    if (def.animate) {
      compactLive(obj);
      obj.userData.propId = def.id;
      group.add(obj);
      const animate = def.animate.bind(def);
      // Landmarks stay visible from afar; small animated props cull early.
      const big = (def.maxCount ?? Infinity) <= 2 || def.radius > 4;
      animated.push({ update: (t) => animate(obj, t), object: obj, cullDistance: big ? 4000 : 260 });
    } else {
      bake(obj, def.radius >= 3 || (def.maxCount ?? Infinity) <= 3);
    }
    return true;
  };

  for (const def of landmarks) {
    for (const spot of spots) {
      if (!def.zones.includes(spot.zone)) continue;
      if (tryPlace(def, spot) && (counts.get(def.id) ?? 0) >= (def.maxCount ?? 1)) break;
    }
  }

  // Farms: buildings, vehicles, walls, fences and gates exactly where the plan puts them.
  const byId = new Map(defs.map((d) => [d.id, d]));
  for (const p of plannedFarmProps(world)) {
    const def = byId.get(p.id);
    if (def) tryPlace(def, { x: p.x, z: p.z, zone: "meadow", facing: p.yaw }, true);
  }

  const common = defs.filter((d) => !landmarks.includes(d));
  for (const spot of spots) {
    if ((zoneUsed.get(spot.zone) ?? 0) >= BUDGET[spot.zone]) continue;
    const options = common.filter((d) => d.zones.includes(spot.zone) && (counts.get(d.id) ?? 0) < (d.maxCount ?? Infinity));
    if (!options.length) continue;
    tryPlace(pick(options, rng), spot);
  }

  // Street lamps go last with their own rng so they never reshuffle the
  // scatter above; each slides along the verge to the nearest free spot.
  const lampRng = createRng(WORLD_SEED + 405);
  const near = (x: number, z: number, r: number) => debug.some((e) => e.id in LAMP_HEADS && (e.x - x) ** 2 + (e.z - z) ** 2 < r * r);
  for (const p of plannedStreetLamps(world)) {
    const def = byId.get(p.id);
    // A scattered lamp post already lights this stretch.
    if (!def || near(p.x, p.z, p.id === "harbour-street-lamp" ? 13 : 4)) continue;
    for (const k of [0, 1.6, -1.6, 3.2, -3.2, 4.8]) {
      const x = p.x + p.ax * k;
      const z = p.z + p.az * k;
      if (!fits(x, z, def.radius)) continue;
      if (tryPlace(def, { x, z, zone: "village", facing: p.yaw }, true, lampRng)) break;
    }
  }

  buckets.forEach(({ material, geos, shadow, big }) => {
    const merged = mergeGeometries(geos, false);
    if (!merged) return;
    merged.computeBoundingSphere();
    // Centre each chunk mesh on its contents so distance culling works.
    const c = merged.boundingSphere!.center.clone();
    merged.translate(-c.x, -c.y, -c.z);
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.position.copy(c);
    // Small clutter disappears beyond ~600 m (it is sub-pixel there anyway);
    // landmarks only once far out over the archipelago.
    animated.push({ update: noop, object: mesh, cullDistance: (big ? BIG_CULL : SMALL_CULL) + merged.boundingSphere!.radius });
    mesh.castShadow = shadow && !(material as THREE.MeshBasicMaterial).isMeshBasicMaterial;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  return { group, animated };
}
