import { onHairpinApron } from "../../world/roads/ashcrownPlan";
import * as THREE from "three";
import { createRng, wrap } from "../../core/math";
import { SEA_LEVEL, WORLD_SEED, type World } from "../../world/island";
import { isOnOtherRoad } from "../../world/traffic";
import { bridgeDeckAt } from "../../world/bridgeDeck";
import { snowLineAt } from "../../world/snow";
import { walkableOf } from "../walkable";
import { ashcrownSnowbankKeepOut } from "../mainland/ashcrown";
import type { FrameContext, WorldSystem } from "../systems";
import { createSignAtlas } from "../textures";
import type { CrowdZone, EventLayout } from "./layout";
import {
  CROWD_UNIFORMS,
  CrowdAnim,
  MAX_CROWD_RIDERS,
  SIGN_TEXTS,
  crowdGeometry,
  crowdMaterials,
  disposeCrowdMaterials,
  mayFilm,
  phoneFlareGeometry,
  phoneFlareMaterial,
} from "./people";
import { Bottom, Hair, Hat, Item, Top } from "./person";
import { hype } from "./shared";

/**
 * Instanced spectator crowds. Placement and looks are deterministic (seeded
 * per zone); animation runs in the vertex shader (`people.ts`). Crowds are
 * chunked along the road so each chunk can be distance culled (shadows only
 * up close). Three LODs of the same body (`person.ts`):
 *  - near: the `NEAR_MAX` people closest to the camera are copied into one
 *    shared detailed, inked mesh and hidden in their chunk via `aLod` (their
 *    chunk body still casts the shadow, so the near mesh has no shadow pass);
 *  - mid / far: each chunk draws one mesh per held item, switching geometry
 *    (same instance buffers) at `MID_DISTANCE`.
 */

const CHUNK_LENGTH = 60;
const NEAR_RADIUS = 26;
/** Chunks closer than this (edge distance) use the mid body, beyond it the far one. */
const MID_DISTANCE = 90;
const NEAR_MAX = 20;
const CULL_DISTANCE = 430;
const SHADOW_DISTANCE = 35;

export const SHIRTS_COMMON = ["#ff4d6d", "#3a86ff", "#ffbe0b", "#06d6a0", "#ff7b00", "#8338ec", "#ffffff", "#118ab2", "#ef476f", "#f15bb5", "#00bbf9", "#2b2d42"];
const SHIRTS_BY_AREA: Record<string, string[]> = {
  kom: ["#ffffff", "#e63946", "#ffffff", "#e63946", "#ffd60a"],
  sprint: ["#2dc653", "#38b000", "#ffffff", "#ffd60a"],
  village: ["#f4a261", "#e9c46a", "#2a9d8f"],
  roadside: ["#ff006e", "#fb5607"],
};
const HAIR = ["#1d1a22", "#2e1d14", "#4a2c1a", "#7a4a26", "#d9a441", "#f1d27a", "#b5452b", "#e3e3e3", "#ff6fae", "#3cc6c0", "#7b5cff"];
const HAIR_WEIGHTS = [6, 5, 4, 3, 2, 1.5, 1, 0.8, 0.6, 0.5, 0.5];
const SKIN_TONES_COUNT = 6;
const ACCENT = ["#e63946", "#ffd60a", "#1d4ed8", "#ffffff", "#2dc653", "#ff7b00", "#111827"];

export type Spectator = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  item: Item;
  anim: CrowdAnim;
  phase: number;
  energy: number;
  shirt: THREE.Color;
  hair: THREE.Color;
  accent: THREE.Color;
  packed: number;
  /** hair + 8*hat + 32*item, top + 4*bottom + 16*shoe, girth, head scale */
  look: [number, number, number, number];
  /** Route distance (lap-relative), used for chunking. */
  d: number;
};

function pickWeighted<T>(rng: () => number, items: T[], weights: number[]) {
  let total = 0;
  for (const w of weights) total += w;
  let r = rng() * total;
  for (let i = 0; i < items.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

/** Everything about a spectator but where they stand. */
export type Dress = Omit<Spectator, "x" | "y" | "z" | "yaw" | "d">;
export type DressOptions = { adult?: boolean; hat?: Hat; top?: Top; bottom?: Bottom; shirt?: string; accent?: string };

/**
 * Random look for a spectator (seeded `rng`; overrides are applied after the
 * draws, so they never reshuffle the sequence). Shared with roadside folk
 * (`folk.ts`).
 */
export function dressSpectator(rng: () => number, shirts: string[], item: Item, anim: CrowdAnim, o: DressOptions = {}): Dress {
  const kid = !o.adult && item === Item.None && rng() < 0.08;
  const fem = rng() < 0.5;
  const skin = Math.floor(rng() * SKIN_TONES_COUNT);
  const pants = Math.floor(rng() * 8);
  const sign = Math.floor(rng() * SIGN_TEXTS.length);
  const hair = fem
    ? pickWeighted(rng, [Hair.Long, Hair.Bun, Hair.Ponytail, Hair.Bob, Hair.Short], [3, 2, 2.5, 2, 1])
    : pickWeighted(rng, [Hair.Short, Hair.Spiky, Hair.Long, Hair.Bun], [5, 1.6, 0.4, 0.3]);
  const hat = hair === Hair.Spiky ? Hat.None : pickWeighted(rng, [Hat.None, Hat.Cap, Hat.SunHat], [0.62, 0.22, 0.16]);
  const top = pickWeighted(rng, [Top.Tee, Top.Tank, Top.Jacket, Top.Hoodie], [0.5, 0.12, 0.18, 0.2]);
  const bottom = fem
    ? pickWeighted(rng, [Bottom.Shorts, Bottom.Trousers, Bottom.Skirt, Bottom.LongShorts], [0.3, 0.3, 0.25, 0.15])
    : pickWeighted(rng, [Bottom.Shorts, Bottom.Trousers, Bottom.LongShorts], [0.35, 0.4, 0.25]);
  const shoe = pickWeighted(rng, [0, 1, 2, 3, 4, 5], [4, 3, 1, 1, 1.5, 1]);
  const girth = kid ? 0.9 : (fem ? 0.88 : 0.95) + rng() ** 2 * 0.36;
  const headScale = kid ? 1.22 : 0.97 + rng() * 0.06;
  // Spikes poke through a forced hat.
  const hairStyle = hair === Hair.Spiky && o.hat ? Hair.Short : hair;
  return {
    scale: kid ? 0.6 + rng() * 0.1 : fem ? 0.9 + rng() * 0.1 : 0.95 + rng() * 0.11,
    item,
    anim,
    phase: rng() * Math.PI * 2,
    energy: rng(),
    shirt: new THREE.Color(o.shirt ?? shirts[Math.floor(rng() * shirts.length)]),
    hair: new THREE.Color(pickWeighted(rng, HAIR, HAIR_WEIGHTS)),
    accent: new THREE.Color(o.accent ?? ACCENT[Math.floor(rng() * ACCENT.length)]),
    packed: skin + 8 * pants + 64 * sign,
    look: [hairStyle + 8 * (o.hat ?? hat) + 32 * item, (o.top ?? top) + 4 * (o.bottom ?? bottom) + 16 * shoe, girth, headScale],
  };
}

/** Winter kit above (or just under) Ashcrown's snow line: padded jackets, beanies and scarves. */
const WINTER_JACKETS = ["#e63946", "#1d4ed8", "#ffbe0b", "#2b2d42", "#06d6a0", "#ff7b00", "#8338ec", "#f1f5f9", "#118ab2", "#ef476f"];
const WINTER_ACCENTS = ["#e63946", "#ffd60a", "#f8fafc", "#1d4ed8", "#2dc653", "#ff7bac", "#111827"];
/** Metres under the snow line that still dress for the cold. */
const WINTER_MARGIN = 60;

/** Is a spectator at (x, y, z) dressed for snow? */
export function isWintry(x: number, y: number, z: number) {
  return y > snowLineAt(x, z) - WINTER_MARGIN;
}

/** Override a dress for the cold (own rng draws, after the base look, so the sequence is unchanged elsewhere). */
function winterize(d: Dress, rng: () => number): Dress {
  const [hairHat, topBottomShoe, girth, head] = d.look;
  const hair = hairHat % 8;
  const item = Math.floor(hairHat / 32);
  const shoe = Math.floor(topBottomShoe / 16);
  const top = rng() < 0.65 ? Top.Jacket : Top.Hoodie;
  // Spikes don't fit under a beanie.
  const hairStyle = hair === Hair.Spiky ? Hair.Short : hair;
  return {
    ...d,
    shirt: new THREE.Color(WINTER_JACKETS[Math.floor(rng() * WINTER_JACKETS.length)]),
    accent: new THREE.Color(WINTER_ACCENTS[Math.floor(rng() * WINTER_ACCENTS.length)]),
    look: [hairStyle + 8 * Hat.Beanie + 32 * item, top + 4 * Bottom.Trousers + 16 * shoe, girth * 1.06, head],
  };
}

/** Test hook (kept for callers): the walkable surface is memoised per world in render/walkable.ts. */
export function resetCrowdGround() {}

/**
 * Where a spectator stands at (x, z) beside the road at height `roadY`: the
 * walkable surface there (render/walkable.ts — a town's pavement / square /
 * quay, else the drawn ground, lowest under the feet so nobody hovers on
 * convex ground). null: the ground falls away (embankment / cutting edge),
 * nobody stands there.
 */
export function spectatorFloor(world: World, x: number, z: number, roadY: number, _lat?: number, _half?: number): number | null {
  const W = walkableOf(world);
  const y = W.floorAt(x, z, 0.2);
  if (y < roadY - 1.2) return null;
  if (W.kindAt(x, z) !== "ground") return y;
  // Too steep to stand (a cutting / cliff edge under the feet).
  let top = y;
  for (const [dx, dz] of [
    [0.2, 0],
    [-0.2, 0],
    [0, 0.2],
    [0, -0.2],
  ])
    top = Math.max(top, W.topAt(x + dx, z + dz));
  if (top - y > 0.3) return null;
  return y;
}

export function layoutSpectators(world: World, layout: EventLayout, accept?: (x: number, z: number) => boolean): { zone: CrowdZone; people: Spectator[] }[] {
  const steps = spectatorSteps(world, layout, accept);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** Candidate spots per slice of `spectatorSteps`. */
const SPECTATOR_SLICE = 48;

/** `layoutSpectators` in slices (yields every `SPECTATOR_SLICE` candidate spots; same result). */
export function* spectatorSteps(world: World, layout: EventLayout, accept?: (x: number, z: number) => boolean): Generator<void, { zone: CrowdZone; people: Spectator[] }[]> {
  const route = layout.route;
  const L = route.length;
  const banks = route.id.startsWith("ashcrown") ? ashcrownSnowbankKeepOut(world) : null;
  const out: { zone: CrowdZone; people: Spectator[] }[] = [];
  let tick = 0;
  for (const zone of layout.zones) {
    const rng = createRng(WORLD_SEED + 900 + zone.seed * 31);
    const people: Spectator[] = [];
    const shirts = [...SHIRTS_COMMON, ...(SHIRTS_BY_AREA[zone.area] ?? []), ...(SHIRTS_BY_AREA[zone.area] ?? [])];
    const step = 1 / zone.density;
    for (const side of zone.sides) {
      for (let d = zone.from + rng() * step; d < zone.to; d += step * (0.55 + rng() * 0.9)) {
        if (++tick % SPECTATOR_SLICE === 0) yield;
        const dd = wrap(d, L);
        if (layout.arches.some((a) => Math.abs(wrap(dd - a + L / 2, L) - L / 2) < 2.6) && rng() < 0.9) continue;
        const s = route.sample(dd);
        // Front rows are denser: bias lateral offset towards the road.
        // Zones are laid out for the loop's 8 m road; narrower lanes pull the crowd in.
        const widen = route.halfWidthAt(dd) - 4;
        const u = rng() ** 1.6;
        let lat = zone.near + widen + (zone.far - zone.near) * u;
        // On a bridge deck: only on its footway (its top, not the water below), else nobody.
        const deck = bridgeDeckAt(world, route.id, dd);
        if (deck && !deck.footway) continue;
        if (deck?.footway) lat = deck.footway.inner + 0.35 + (deck.footway.outer - deck.footway.inner - 0.7) * u;
        const rx = -s.tz;
        const rz = s.tx;
        const x = s.x + rx * lat * side;
        const z = s.z + rz * lat * side;
        const near = route.nearest(x, z, zone.near + 1);
        if (near && near.distance < zone.near + widen - 0.4) continue; // other road nearby
        // Not on a hairpin's paved inside (the outside of the bend is fine), nor on any paved surface
        // (a junction arm the route rides elsewhere isn't an "other road" to isOnOtherRoad).
        const paved = world.traffic.edgeDistance(x, z, 6);
        if (onHairpinApron(x, z, paved, 3) || (!deck && paved < 0.3)) continue;
        // Not in the Wall's ploughed snow banks (kit props the ground probe can't see).
        if (banks?.(x, z)) continue;
        // Clear of gantry legs and barriers laid out by other sites (event/plan.ts).
        if (accept && !accept(x, z)) continue;
        const floor = deck?.footway ? s.y + deck.footway.top : spectatorFloor(world, x, z, s.y, lat, route.halfWidthAt(dd));
        if (floor === null) continue;
        const y = floor;
        if (y < SEA_LEVEL + 0.6) continue;
        if (Math.abs(y - s.y) > 3.2) continue; // cliff / cutting wall
        if (isOnOtherRoad(x, z, 2, route.id)) continue; // bridges, slip roads, cuttings, junction arms
        // Face the road, biased towards oncoming riders.
        const fx = -rx * side - s.tx * 0.45 + (rng() - 0.5) * 0.5;
        const fz = -rz * side - s.tz * 0.45 + (rng() - 0.5) * 0.5;
        const item = pickWeighted(rng, [Item.None, Item.Cowbell, Item.Flag, Item.Sign], [0.52, zone.area === "kom" ? 0.16 : 0.08, 0.2, 0.14]);
        const anim =
          item === Item.None
            ? pickWeighted(rng, [CrowdAnim.Idle, CrowdAnim.Clap, CrowdAnim.Wave, CrowdAnim.Jump], [0.35, 0.3, 0.2, 0.15])
            : item === Item.Cowbell
              ? CrowdAnim.Cowbell
              : item === Item.Flag
                ? CrowdAnim.Flag
                : CrowdAnim.Sign;
        const dress = dressSpectator(rng, shirts, item, anim);
        people.push({ x, y, z, yaw: Math.atan2(fx, fz), d: dd, ...(isWintry(x, y, z) ? winterize(dress, rng) : dress) });
      }
    }
    out.push({ zone, people });
  }
  return out;
}

type Chunk = {
  center: THREE.Vector3;
  radius: number;
  group: THREE.Group;
  /** One mesh per held item (each geometry only carries its own item). */
  subs: Sub[];
  people: Placed[];
};

type Sub = {
  mesh: THREE.InstancedMesh;
  /** Mid / far geometry (shared instance attributes). */
  geos: [THREE.BufferGeometry, THREE.BufferGeometry];
  lod: THREE.InstancedBufferAttribute;
  dirty: boolean;
};

/** A spectator's slot in its chunk mesh + near-LOD bookkeeping. */
type Placed = { p: Spectator; sub: Sub; index: number; near: boolean; key: number; stamp: number };

const INSTANCE_ATTRS = [
  ["aShirt", 3],
  ["aHair", 3],
  ["aAccent", 3],
  ["aAnim", 4],
  ["aLook", 4],
] as const;

const tmpMatrix = new THREE.Matrix4();
const tmpQuat = new THREE.Quaternion();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Geometry sharing the base vertex buffers, plus per-instance attributes. */
function instancedGeometry(base: THREE.BufferGeometry, count: number) {
  const g = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(base.attributes)) g.setAttribute(name, attr);
  for (const [name, size] of INSTANCE_ATTRS) g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(count * size), size));
  const lod = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  g.setAttribute("aLod", lod);
  return { g, lod };
}

function buildSub(people: Spectator[], item: Item, mats: ReturnType<typeof crowdMaterials>, box: THREE.Box3): Sub {
  const { g, lod } = instancedGeometry(crowdGeometry(1, item), people.length);
  const mesh = new THREE.InstancedMesh(g, mats.far, people.length);
  const at = (name: string) => g.getAttribute(name) as THREE.InstancedBufferAttribute;
  people.forEach((p, i) => {
    tmpPos.set(p.x, p.y, p.z);
    tmpQuat.setFromAxisAngle(UP, p.yaw);
    tmpScale.setScalar(p.scale);
    tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
    mesh.setMatrixAt(i, tmpMatrix);
    at("aShirt").array.set([p.shirt.r, p.shirt.g, p.shirt.b], i * 3);
    at("aHair").array.set([p.hair.r, p.hair.g, p.hair.b], i * 3);
    at("aAccent").array.set([p.accent.r, p.accent.g, p.accent.b], i * 3);
    at("aAnim").array.set([p.anim, p.phase, p.energy, p.packed], i * 4);
    at("aLook").array.set(p.look, i * 4);
    box.expandByPoint(tmpPos);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.boundingSphere!.radius += 1.5; // raised arms / jumps / signs
  mesh.customDepthMaterial = mats.depth;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = `crowd-item${item}`;
  const far = new THREE.BufferGeometry();
  const farBase = crowdGeometry(2, item);
  for (const [name, attr] of Object.entries(g.attributes)) far.setAttribute(name, attr instanceof THREE.InstancedBufferAttribute ? attr : farBase.getAttribute(name));
  return { mesh, geos: [g, far], lod, dirty: false };
}

function buildChunk(people: Spectator[], signAtlas: THREE.Texture): Chunk {
  const mats = crowdMaterials(signAtlas);
  const group = new THREE.Group();
  const box = new THREE.Box3();
  const subs: Sub[] = [];
  const placed: Placed[] = [];
  for (const item of [Item.None, Item.Cowbell, Item.Flag, Item.Sign]) {
    const list = people.filter((p) => p.item === item);
    if (!list.length) continue;
    const sub = buildSub(list, item, mats, box);
    group.add(sub.mesh);
    subs.push(sub);
    list.forEach((p, index) => placed.push({ p, sub, index, near: false, key: 0, stamp: -1 }));
  }
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  return { center: sphere.center, radius: sphere.radius + 2, group, subs, people: placed };
}

/** A batch of spectators added to a crowd system (one site's people), removable as a whole. */
export type CrowdGroup = { root: THREE.Group; chunks: Chunk[]; flares: THREE.InstancedMesh | null; count: number };

export type CrowdSystem = WorldSystem & {
  /** Add people (chunked along `d`, distance culled, LOD'd); returns a handle for `remove`. */
  add(people: Spectator[], name?: string): CrowdGroup;
  /** Take a group out and free its GPU buffers (the shared body geometry stays). */
  remove(group: CrowdGroup): void;
};

/** Night phone flashes for the fans in `chunks` who may film (one additive draw), or null. */
function buildFlares(chunks: Chunk[], flareMat: THREE.Material) {
  const filming = chunks.flatMap((c) => c.people.filter((s) => mayFilm(s.p.anim)));
  if (!filming.length) return null;
  const flareBase = phoneFlareGeometry();
  const flareGeo = new THREE.InstancedBufferGeometry();
  flareGeo.index = flareBase.index;
  for (const [name, attr] of Object.entries(flareBase.attributes)) flareGeo.setAttribute(name, attr);
  const fAnim = new Float32Array(filming.length * 4);
  const fLook = new Float32Array(filming.length * 4);
  filming.forEach((s, i) => {
    fAnim.set([s.p.anim, s.p.phase, s.p.energy, s.p.packed], i * 4);
    fLook.set(s.p.look, i * 4);
  });
  flareGeo.setAttribute("aAnim", new THREE.InstancedBufferAttribute(fAnim, 4));
  flareGeo.setAttribute("aLook", new THREE.InstancedBufferAttribute(fLook, 4));
  flareGeo.setAttribute("aLod", new THREE.InstancedBufferAttribute(new Float32Array(filming.length), 1));
  const flares = new THREE.InstancedMesh(flareGeo, flareMat, filming.length);
  filming.forEach((s, i) => flares.setMatrixAt(i, tmpMatrix.fromArray(s.sub.mesh.instanceMatrix.array, s.index * 16)));
  flares.count = filming.length;
  flares.name = "crowd-phone-flares";
  flares.frustumCulled = false;
  flares.renderOrder = 3;
  flares.visible = false;
  return flares;
}

/** Free a geometry's own buffers, leaving attributes (and index) it shares with others alone. */
function disposeOwn(g: THREE.BufferGeometry, shared: THREE.BufferGeometry) {
  for (const name of Object.keys(g.attributes)) if (shared.getAttribute(name) === g.getAttribute(name)) g.deleteAttribute(name);
  if (g.index && g.index === shared.index) g.setIndex(null);
  g.dispose();
}

/**
 * Spectator crowds. `layout` (optional): its people are added at once (the
 * village café crowd, dev pages); the world's race-day sites add and remove
 * theirs as they stream in and out (event/index.ts).
 */
export function createCrowdSystem(world: World, layout?: EventLayout | null): CrowdSystem {
  const root = new THREE.Group();
  root.name = "event-crowds";
  const sign = createSignAtlas(SIGN_TEXTS, 4);
  let chunks: Chunk[] = [];
  const groups: CrowdGroup[] = [];
  let total = 0;
  const flareMat = phoneFlareMaterial();

  const add = (people: Spectator[], name = "crowd-group"): CrowdGroup => {
    const g: CrowdGroup = { root: new THREE.Group(), chunks: [], flares: null, count: people.length };
    g.root.name = name;
    // Split into chunks along the road.
    const byChunk = new Map<number, Spectator[]>();
    const d0 = people.reduce((m, p) => Math.min(m, p.d), Infinity);
    for (const p of people) {
      const k = Math.floor((p.d - d0) / CHUNK_LENGTH);
      let arr = byChunk.get(k);
      if (!arr) byChunk.set(k, (arr = []));
      arr.push(p);
    }
    byChunk.forEach((list) => {
      const c = buildChunk(list, sign.texture);
      g.chunks.push(c);
      g.root.add(c.group);
    });
    g.flares = buildFlares(g.chunks, flareMat);
    if (g.flares) g.root.add(g.flares);
    groups.push(g);
    chunks = groups.flatMap((x) => x.chunks);
    total += people.length;
    root.userData.spectators = total;
    root.add(g.root);
    return g;
  };

  const remove = (g: CrowdGroup) => {
    const i = groups.indexOf(g);
    if (i < 0) return;
    groups.splice(i, 1);
    root.remove(g.root);
    // People of this group shown in the near LOD drop out of it.
    if (current.some((s) => g.chunks.some((c) => c.people.includes(s)))) {
      current = [];
      nearMesh.count = 0;
    }
    for (const c of g.chunks)
      for (const sub of c.subs) {
        const item = Number(sub.mesh.name.replace("crowd-item", "")) as Item;
        disposeOwn(sub.geos[0], crowdGeometry(1, item));
        disposeOwn(sub.geos[1], crowdGeometry(2, item));
        sub.mesh.dispose();
      }
    if (g.flares) {
      g.flares.geometry.dispose(); // its own copy of the flare quad
      g.flares.dispose();
    }
    chunks = groups.flatMap((x) => x.chunks);
    total -= g.count;
    root.userData.spectators = total;
  };

  if (layout) for (const { people } of layoutSpectators(world, layout)) if (people.length) add(people);

  // Detailed LOD: one shared mesh for the people nearest the camera.
  const near = instancedGeometry(crowdGeometry(0), NEAR_MAX);
  const nearMesh = new THREE.InstancedMesh(near.g, crowdMaterials(sign.texture).near, NEAR_MAX);
  nearMesh.name = "crowd-near";
  nearMesh.count = 0;
  nearMesh.frustumCulled = false;
  nearMesh.castShadow = false;
  nearMesh.receiveShadow = true;
  root.add(nearMesh);
  const nearAttrs = INSTANCE_ATTRS.map(([name, size]) => [near.g.getAttribute(name) as THREE.InstancedBufferAttribute, size, name] as const);
  let current: Placed[] = [];
  let wanted: Placed[] = [];
  const candidates: Placed[] = [];
  const byKey = (a: Placed, b: Placed) => a.key - b.key;
  let frame = 0;

  const updateNear = (cam: THREE.Vector3) => {
    frame += 1;
    candidates.length = 0;
    for (const c of chunks) {
      if (!c.group.visible || cam.distanceTo(c.center) - c.radius > NEAR_RADIUS) continue;
      for (const s of c.people) {
        const d = Math.hypot(s.p.x - cam.x, s.p.y - cam.y, s.p.z - cam.z);
        // Hysteresis so people at the boundary don't flicker between LODs.
        s.key = d - (s.near ? 2.5 : 0);
        if (s.key < NEAR_RADIUS) candidates.push(s);
      }
    }
    candidates.sort(byKey);
    wanted.length = 0;
    for (let i = 0; i < candidates.length && i < NEAR_MAX; i += 1) {
      candidates[i].stamp = frame;
      wanted.push(candidates[i]);
    }
    let changed = wanted.length !== current.length;
    for (const s of current) {
      if (s.stamp === frame) continue;
      s.near = false;
      s.sub.lod.array[s.index] = 0;
      s.sub.dirty = true;
      changed = true;
    }
    for (const s of wanted) {
      if (s.near) continue;
      s.near = true;
      s.sub.lod.array[s.index] = 1;
      s.sub.dirty = true;
      changed = true;
    }
    if (!changed) return;
    wanted.forEach((s, i) => {
      const src = s.sub.mesh.geometry;
      nearMesh.instanceMatrix.array.set(s.sub.mesh.instanceMatrix.array.subarray(s.index * 16, s.index * 16 + 16), i * 16);
      for (const [attr, size, name] of nearAttrs) {
        const from = (src.getAttribute(name) as THREE.InstancedBufferAttribute).array;
        attr.array.set(from.subarray(s.index * size, s.index * size + size), i * size);
      }
    });
    nearMesh.count = wanted.length;
    nearMesh.instanceMatrix.needsUpdate = true;
    for (const [attr] of nearAttrs) attr.needsUpdate = true;
    for (const c of chunks) {
      for (const sub of c.subs) {
        if (!sub.dirty) continue;
        sub.dirty = false;
        sub.lod.needsUpdate = true;
      }
    }
    [current, wanted] = [wanted, current];
  };

  const riders = CROWD_UNIFORMS.uCrowdRiders.value;
  const vel = CROWD_UNIFORMS.uCrowdRiderVel.value;
  let hypeEased = 0;
  return {
    name: "event-crowds",
    object: root,
    update(ctx: FrameContext) {
      CROWD_UNIFORMS.uCrowdTime.value = ctx.time;
      // Ease hype in/out so cheering never snaps on.
      hypeEased += (hype.value - hypeEased) * (1 - Math.exp(-Math.min(ctx.dt, 0.1) / 0.45));
      CROWD_UNIFORMS.uCrowdHype.value = hypeEased;
      CROWD_UNIFORMS.uCrowdCam.value.copy(ctx.cameraPosition);
      // Phones come out once it's properly dark.
      const phones = Math.min(1, Math.max(0, (0.55 - ctx.env.daylight) / 0.25));
      CROWD_UNIFORMS.uCrowdPhone.value = phones;
      for (const g of groups) if (g.flares) g.flares.visible = phones > 0;
      flareMat.uniforms.uFlareHaze.value = Math.min(1, ctx.env.mist + ctx.env.rain * 0.8);
      // Rider slots: focus first, then the others (list order is fine; it's short).
      let n = 0;
      const put = (r: FrameContext["riders"][number], w: number) => {
        riders[n].set(r.position.x, r.position.y, r.position.z, w);
        vel[n].set(Math.sin(r.heading), 0, Math.cos(r.heading), Math.max(0, r.state.speed));
        n += 1;
      };
      if (ctx.focus) put(ctx.focus, 1.4);
      for (const r of ctx.riders) {
        if (n >= MAX_CROWD_RIDERS) break;
        if (r === ctx.focus) continue;
        put(r, 0.9);
      }
      for (; n < MAX_CROWD_RIDERS; n += 1) riders[n].w = 0;

      const cam = ctx.cameraPosition;
      for (const c of chunks) {
        const d = cam.distanceTo(c.center) - c.radius;
        const visible = d < CULL_DISTANCE;
        c.group.visible = visible;
        if (!visible) continue;
        for (const sub of c.subs) {
          sub.mesh.castShadow = d < SHADOW_DISTANCE;
          const geo = sub.geos[d < MID_DISTANCE ? 0 : 1];
          if (sub.mesh.geometry !== geo) sub.mesh.geometry = geo;
        }
      }
      updateNear(cam);
    },
    add,
    remove,
    dispose() {
      for (const g of [...groups]) remove(g);
      flareMat.dispose();
      sign.texture.dispose();
      disposeCrowdMaterials();
    },
  };
}
