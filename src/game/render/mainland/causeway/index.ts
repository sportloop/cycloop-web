import * as THREE from "three";
import { createRng } from "../../../core/math";
import type { World } from "../../../world/island";
import { CAUSEWAY_ARCH, CAUSEWAY_FLATS, CAUSEWAY_ISLETS, CAUSEWAY_SANDBARS, GULL_ROCK } from "../../../world/mainlandLayout";
import { MAINLAND_ROADS } from "../../../world/mainlandRoads";
import { CrowdAnim } from "../../event/people";
import { createFolk, type FolkSpec } from "../../event/folk";
import { at, paint, textGeometry } from "../../props/countryside-geo";
import { HARBOUR_PROPS } from "../../props/harbour";
import { bakedGlowMaterial, pball, pbar, pbox, pcyl, prod, v3 } from "../../props/kit";
import { bridgeName } from "../../roadBridges";
import { KitBaker, kitLod, meshStats, resolvePath, samplePath, type Geo, type KitLamp, type ResolvedPath } from "../castle/common";
import { placeLamp } from "../castle/furniture";
import { buildBridge } from "../river";
import { runSteps, type KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { registerBuilding } from "../standalone";

/**
 * The causeway from Saltwind Strand to Cycloop Island, dressed so the 3.4 km
 * over open water reads as a built crossing: rock armour (riprap) along both
 * embankment toes, a low stone parapet, seafront lamps, a humped stone arch
 * over the boat channel (with channel marks and boats riding at anchor),
 * Gull Rock half way across (lay-by, fishing hut, beacon, jetty, moored
 * boats, anglers), wading birds on the sandbars and tidal flats, gulls over
 * the rocks and name boards at both ends. The shallows themselves (flats,
 * sandbars, islets, the channel) are terrain: world/mainland.ts.
 *
 * Static parts bake into a few vertex-coloured meshes per ~420 m chunk
 * (riprap / parapet / birds hide beyond `DETAIL_FAR`); boats, the beacon
 * flash and gulls are small live objects.
 */

type P3 = { x: number; y: number; z: number };

export type CausewaySpec = {
  /** Road centreline (y = road surface), mainland end first. */
  path: P3[];
  /** Carriageway half width (m). */
  half: number;
  /** Deck spans over the boat channel (distances along `path`). */
  decks: [number, number][];
};

export type CausewayBuild = KitBuild & { lamps: KitLamp[] };

const DETAIL_FAR = 750;
const LAMP_EVERY = 62;

const STONE = ["#a39a8b", "#8f877a", "#b3aa98", "#7d776c"];
const WALL = "#c4b79c";
const COPING = "#ddd3bd";

// ---------------------------------------------------------------------------
// Factory (placed from the road graph + world/mainlandLayout)
// ---------------------------------------------------------------------------

/** The causeway kit's factory entry (see render/mainlandKits.ts). */
export function causewayKit(world: World) {
  const e = world.roads.edges.find((r) => r.id === MAINLAND_ROADS.causeway);
  if (!e) throw new Error("causeway kit: no causeway edge");
  const L = e.line;
  const path: P3[] = [];
  for (let i = 0; i < L.count; i += 2) path.push({ x: L.xs[i], y: L.ys[i], z: L.zs[i] });
  const last = L.count - 1;
  if (last % 2) path.push({ x: L.xs[last], y: L.ys[last], z: L.zs[last] });
  let cx = 0;
  let cz = 0;
  for (const p of path) {
    cx += p.x;
    cz += p.z;
  }
  const c = { x: cx / path.length, z: cz / path.length };
  const reach = path.reduce((m, p) => Math.max(m, Math.hypot(p.x - c.x, p.z - c.z)), 0);
  const spec: CausewaySpec = { path, half: e.style.half, decks: e.bridges.map(([a, b]) => [a, b] as [number, number]) };
  return {
    id: "causeway",
    at: c,
    reach: reach + 60,
    view: 1200,
    onIsland: true,
    hides: e.bridges.map((_, i) => bridgeName(e.id, i)),
    build: (ctx: SiteContext) => causewaySteps(ctx, spec),
  };
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

export function buildCauseway(ctx: SiteContext, spec: CausewaySpec): CausewayBuild {
  return runSteps(causewaySteps(ctx, spec));
}

/** `buildCauseway`, sliced (see mainland/steps.ts). */
export function* causewaySteps(ctx: SiteContext, spec: CausewaySpec): KitSteps<CausewayBuild> {
  const rng = createRng(ctx.seed * 31 + 7);
  const root = new THREE.Group();
  root.name = "causeway-kit";
  const baker = new KitBaker(420, 420);
  const P = resolvePath(spec.path, ctx);
  const H = (x: number, z: number) => ctx.heightAt(x, z);
  const half = spec.half;
  const onDeck = (d: number, pad = 0) => spec.decks.some(([a, b]) => d > a - pad && d < b + pad);
  const disposables: { dispose(): void }[] = [];
  const live: ((t: number) => void)[] = [];

  // Gull Rock: which side of the road it lies, and the stretch it covers.
  const gull = nearestOn(P, GULL_ROCK.x, GULL_ROCK.z);
  const gs = samplePath(P, gull.d);
  const gullSide = Math.sign((GULL_ROCK.x - gs.x) * -gs.tz + (GULL_ROCK.z - gs.z) * gs.tx) || 1;
  const layBy: [number, number] = [gull.d - 30, gull.d + 30];
  const inLayBy = (d: number, side: number) => side === gullSide && d > layBy[0] - 14 && d < layBy[1] + 14;

  // --- Riprap, parapet, lamps along both sides --------------------------------
  const lamps: KitLamp[] = [];
  const rocks = rockVariants();
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sv = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const addRock = (x: number, y: number, z: number, r: number, layer: "detail" | "solid" = "detail") => {
    const g = paint(rocks[Math.floor(rng() * rocks.length)].clone(), STONE[Math.floor(rng() * STONE.length)]);
    q.setFromEuler(e.set((rng() - 0.5) * 0.5, rng() * Math.PI * 2, (rng() - 0.5) * 0.5));
    m4.compose(pv.set(x, y, z), q, sv.set(r * (0.9 + rng() * 0.4), r * (0.6 + rng() * 0.35), r * (0.9 + rng() * 0.4)));
    baker.geo(g, m4, layer);
  };
  /** Offset (m from the centreline) where the embankment meets the sea on `side`, or null (land / deck). */
  const waterline = (s: { x: number; z: number; tx: number; tz: number }, side: number) => {
    const nx = -s.tz * side;
    const nz = s.tx * side;
    const h = (o: number) => H(s.x + nx * o, s.z + nz * o);
    let lo = half + 1;
    let hi = half + 22;
    if (h(lo) < 0.3 || h(hi) > 0.3) return null;
    for (let k = 0; k < 7; k += 1) {
      const mid = (lo + hi) / 2;
      if (h(mid) > 0.3) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };

  const STATION = 6;
  /** The parapet's outer face, m beyond the road's half width (wall at half + 0.9, 0.5 thick). */
  const PARAPET_CLEAR = 1.2;
  for (const side of [-1, 1]) {
    let wallRun: { a: THREE.Vector3; b: THREE.Vector3 }[] = [];
    const flushWall = () => {
      for (const w of wallRun) {
        baker.geo(wallPiece(w.a, w.b, 0.62, 0.5, WALL), undefined, "solid");
        baker.geo(wallPiece(v3(w.a.x, w.a.y + 0.62, w.a.z), v3(w.b.x, w.b.y + 0.62, w.b.z), 0.1, 0.62, COPING), undefined, "solid");
      }
      // A capped end pier at each end of the run, so the wall doesn't stop in a bare cut.
      if (wallRun.length) {
        const ends: [THREE.Vector3, THREE.Vector3][] = [
          [wallRun[0].a, wallRun[0].b],
          [wallRun[wallRun.length - 1].b, wallRun[wallRun.length - 1].a],
        ];
        for (const [p, q] of ends) {
          const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
          const ux = ((q.x - p.x) / l) * 0.42;
          const uz = ((q.z - p.z) / l) * 0.42;
          const lo = p.y - 0.3;
          baker.geo(wallPiece(v3(p.x - ux, lo, p.z - uz), v3(p.x + ux, lo, p.z + uz), 0.3 + 0.95, 0.84, WALL), undefined, "solid");
          baker.geo(wallPiece(v3(p.x - ux * 1.15, p.y + 0.95, p.z - uz * 1.15), v3(p.x + ux * 1.15, p.y + 0.95, p.z + uz * 1.15), 0.14, 0.98, COPING), undefined, "solid");
        }
      }
      wallRun = [];
    };
    let prevWall: THREE.Vector3 | null = null;
    for (let d = 0; d <= P.length; d += STATION) {
      if (d % (STATION * 8) === 0) yield;
      const s = samplePath(P, d);
      const nx = -s.tz * side;
      const nz = s.tx * side;
      const wl = onDeck(d, 3) ? null : waterline(s, side);
      // Riprap: big blocks at the waterline, a row of smaller ones above, the odd one awash.
      if (wl !== null && !inLayBy(d, side)) {
        for (let k = 0; k < 2; k += 1) {
          const dd = d + k * 3 + rng() * 1.2;
          const p = samplePath(P, dd);
          const o = wl - 0.4 + (rng() - 0.5) * 0.9;
          const x = p.x - p.tz * side * o;
          const z = p.z + p.tx * side * o;
          // On a steep bank, sit on the slope (half way up to its high side), not sunk into it.
          const rr = 0.85 + rng() * 0.6;
          let hiSide = H(x, z);
          for (let k2 = 0; k2 < 4; k2 += 1) hiSide = Math.max(hiSide, H(x + Math.cos(k2 * 1.571) * rr, z + Math.sin(k2 * 1.571) * rr));
          // Riprap stays outside the parapet (a block within reach of it would sit on the wall's coping).
          const clearOfParapet = (off: number, r: number) => off - r * 1.3 > half + PARAPET_CLEAR;
          if (clearOfParapet(o, rr)) addRock(x, Math.max(-0.6, (H(x, z) + hiSide) / 2) - 0.25, z, rr);
          if (rng() < 0.7) {
            const o2 = wl - 2 + rng() * 0.6;
            const x2 = p.x - p.tz * side * o2;
            const z2 = p.z + p.tx * side * o2;
            const r2 = 0.5 + rng() * 0.35;
            if (clearOfParapet(o2, r2)) addRock(x2, H(x2, z2) - 0.2, z2, r2);
          }
          if (rng() < 0.2) {
            const o3 = wl + 1 + rng() * 1.6;
            const x3 = p.x - p.tz * side * o3;
            const z3 = p.z + p.tx * side * o3;
            // Awash only where the bed is below it (not sunk into a bank past the waterline).
            if (H(x3, z3) < -0.9) addRock(x3, -0.55, z3, 0.6 + rng() * 0.4);
          }
        }
      }
      // Parapet: a low stone wall on the shoulder wherever the road is out over the water.
      const overWater = !onDeck(d, 1) && wl !== null && !inLayBy(d, side);
      if (overWater) {
        const o = half + 0.9;
        const x = s.x + nx * o;
        const z = s.z + nz * o;
        const y = Math.min(s.y - 0.3, H(x, z)) - 0.05;
        const cur = v3(x, y, z);
        if (prevWall) wallRun.push({ a: prevWall, b: cur });
        prevWall = cur;
      } else {
        flushWall();
        prevWall = null;
      }
    }
    flushWall();
  }
  // Lamps: staggered sides, arms over the road.
  yield;
  {
    let side = 1;
    for (let d = 30; d < P.length - 30; d += LAMP_EVERY / 2) {
      side = -side;
      if (onDeck(d, 10) || inLayBy(d, side)) continue;
      const s = samplePath(P, d);
      if (waterline(s, side) === null) continue;
      const o = half + 1.6;
      const x = s.x - s.tz * side * o;
      const z = s.z + s.tx * side * o;
      const yaw = Math.atan2(s.tz * side, -s.tx * side);
      lamps.push(placeLamp(baker, "harbour-street-lamp", rng, x, Math.min(s.y, H(x, z)) - 0.05, z, yaw));
    }
  }

  // --- The boat-channel arch ----------------------------------------------------
  yield;
  for (const [a, b] of spec.decks) {
    const sa = samplePath(P, a);
    const sb = samplePath(P, b);
    const br = buildBridge(ctx, {
      kind: "stone-arch",
      start: { x: sa.x, y: sa.y, z: sa.z },
      end: { x: sb.x, y: sb.y, z: sb.z },
      deckY: [sa.y, sb.y],
      roadWidth: half * 2,
      riverWidth: CAUSEWAY_ARCH.half * 2,
      waterLevel: 0,
      rise: 0,
      surface: false,
    });
    root.add(br.object);
    disposables.push(br);
    // Channel marks (red to the north-west, green to the south-east) and boats at anchor.
    const mid = samplePath(P, (a + b) / 2);
    for (const side of [-1, 1]) {
      for (const along of [-1, 1]) {
        const o = 40 + rng() * 8;
        const x = mid.x - mid.tz * side * o + mid.tx * along * (CAUSEWAY_ARCH.half + 3);
        const z = mid.z + mid.tx * side * o + mid.tz * along * (CAUSEWAY_ARCH.half + 3);
        baker.geo(channelMark(along < 0 ? "#d8392f" : "#2f9a52", along < 0), new THREE.Matrix4().makeTranslation(x, -1.2, z), "solid");
      }
      const o = 70 + rng() * 40;
      const bx = mid.x - mid.tz * side * o + mid.tx * (rng() - 0.5) * 30;
      const bz = mid.z + mid.tx * side * o + mid.tz * (rng() - 0.5) * 30;
      root.add(boat(side > 0 ? "harbour-fishing-boat" : "harbour-rowboat", rng, bx, bz, rng() * Math.PI * 2, live));
    }
    // An angler on the parapet each side of the arch.
    const folk: FolkSpec[] = [];
    for (const side of [-1, 1]) {
      const d = side > 0 ? a - 14 : b + 14;
      const s = samplePath(P, d);
      const o = half + 0.55;
      const x = s.x - s.tz * side * o;
      const z = s.z + s.tx * side * o;
      folk.push({ x, y: s.y - 0.15, z, yaw: Math.atan2(-s.tz * side, s.tx * side), anim: CrowdAnim.Idle });
      baker.geo(rod(x, s.y - 0.15, z, -s.tz * side, s.tx * side), undefined, "detail");
    }
    root.add(createFolk(folk, rng));
  }

  // --- Gull Rock: lay-by, hut, beacon, jetty, boats, anglers ----------------------
  yield;
  {
    const nx = -gs.tz * gullSide;
    const nz = gs.tx * gullSide;
    // Lay-by: a tarmac pull-out off the carriageway with a kerb and a bench.
    baker.geo(layByGeometry(P, layBy[0], layBy[1], half, gullSide), undefined, "solid");
    const bench = HARBOUR_PROPS.find((p) => p.id === "harbour-bench")!;
    for (const k of [-1, 1]) {
      const s = samplePath(P, gull.d + k * 9);
      const o = half + 6.6;
      const x = s.x - s.tz * gullSide * o;
      const z = s.z + s.tx * gullSide * o;
      baker.object(bench.build(rng), x, Math.min(s.y, H(x, z)), z, Math.atan2(s.tz * gullSide, -s.tx * gullSide), "detail");
    }
    // Name board at the lay-by, facing the road.
    {
      const s = samplePath(P, gull.d - 2);
      const o = half + 7.4;
      const x = s.x - s.tz * gullSide * o;
      const z = s.z + s.tx * gullSide * o;
      const board = nameBoard("GULL ROCK", 2.6, "#2f5f8a");
      baker.geo(board, new THREE.Matrix4().compose(v3(x, Math.min(s.y, H(x, z)), z), new THREE.Quaternion().setFromAxisAngle(UPV, Math.atan2(s.tz * gullSide, -s.tx * gullSide)), v3(1, 1, 1)), "solid");
    }
    // Hut and beacon on the rock beyond the lay-by.
    const hx = GULL_ROCK.x + nx * 8 - gs.tx * 14;
    const hz = GULL_ROCK.z + nz * 8 - gs.tz * 14;
    const hutYaw = Math.atan2(-nx, -nz);
    registerBuilding({ name: "Gull Rock fishing hut", x: hx, z: hz, w: 4.6, d: 3.6, yaw: hutYaw, floor: H(hx, hz) - 0.1 });
    baker.geo(fishingHut(), new THREE.Matrix4().compose(v3(hx, H(hx, hz) - 0.1, hz), new THREE.Quaternion().setFromAxisAngle(UPV, hutYaw), v3(1, 1, 1)), "solid");
    for (let k = 0; k < 5; k += 1) {
      const a = hutYaw + (rng() - 0.5) * 1.6;
      const r = 4.2 + rng() * 2;
      const px = hx + Math.sin(a) * r;
      const pz = hz + Math.cos(a) * r;
      baker.geo(lobsterPot(k % 2 ? "#e2482f" : "#f4cf3a"), new THREE.Matrix4().compose(v3(px, H(px, pz), pz), new THREE.Quaternion().setFromAxisAngle(UPV, rng() * 6), v3(1, 1, 1)), "detail");
    }
    const bx = GULL_ROCK.x + nx * (GULL_ROCK.r * 0.45) + gs.tx * (GULL_ROCK.r * 0.55);
    const bz = GULL_ROCK.z + nz * (GULL_ROCK.r * 0.45) + gs.tz * (GULL_ROCK.r * 0.55);
    const by = Math.max(0.4, H(bx, bz)) - 0.1;
    baker.geo(beaconTower(), new THREE.Matrix4().makeTranslation(bx, by, bz), "solid");
    const lamp = new THREE.Mesh(beaconLamp(), bakedGlowMaterial());
    lamp.position.set(bx, by, bz);
    lamp.castShadow = false;
    root.add(lamp);
    live.push((t) => {
      // Gull Rock light: two flashes every 6 s.
      const ph = t % 6;
      lamp.visible = ph < 0.35 || (ph > 0.8 && ph < 1.15);
    });
    // Jetty off the south beach, boats alongside.
    const jx = GULL_ROCK.x + nx * (GULL_ROCK.r * 1.02) - gs.tx * 8;
    const jz = GULL_ROCK.z + nz * (GULL_ROCK.r * 1.02) - gs.tz * 8;
    const jl = 30;
    const jyaw = Math.atan2(nx, nz);
    baker.geo(jetty(jl), new THREE.Matrix4().compose(v3(jx, 0, jz), new THREE.Quaternion().setFromAxisAngle(UPV, jyaw), v3(1, 1, 1)), "solid");
    for (const [k, id] of [
      [0.45, "harbour-rowboat"],
      [0.7, "harbour-fishing-boat"],
      [0.95, "harbour-rowboat"],
    ] as const) {
      const side = k === 0.7 ? -1 : 1;
      const x = jx + nx * jl * k + gs.tx * side * 3.2;
      const z = jz + nz * jl * k + gs.tz * side * 3.2;
      root.add(boat(id, rng, x, z, jyaw + (rng() - 0.5) * 0.2, live));
    }
    // Anglers at the jetty end, a third mending nets by the hut.
    const folk: FolkSpec[] = [];
    for (const side of [-1, 1]) {
      const x = jx + nx * (jl - 1) + gs.tx * side * 0.9;
      const z = jz + nz * (jl - 1) + gs.tz * side * 0.9;
      folk.push({ x, y: 1.05, z, yaw: jyaw + side * 0.35, anim: CrowdAnim.Idle });
      baker.geo(rod(x, 1.05, z, Math.sin(jyaw + side * 0.35), Math.cos(jyaw + side * 0.35)), undefined, "detail");
    }
    folk.push({ x: hx + Math.sin(hutYaw) * 3, y: H(hx, hz), z: hz + Math.cos(hutYaw) * 3, yaw: hutYaw + Math.PI, anim: CrowdAnim.Sit });
    root.add(createFolk(folk, rng));
    // Boulders round the rim (not on the road side, nor the jetty's beach).
    for (let k = 0; k < 26; k += 1) {
      const a = rng() * Math.PI * 2;
      const ox = Math.cos(a);
      const oz = Math.sin(a);
      const towardRoad = ox * -nx + oz * -nz;
      const towardBeach = ox * nx + oz * nz;
      if (towardRoad > 0.45 || towardBeach > 0.85) continue;
      const r = GULL_ROCK.r * (0.86 + rng() * 0.16);
      const x = GULL_ROCK.x + ox * r;
      const z = GULL_ROCK.z + oz * r;
      addRock(x, H(x, z) - 0.3, z, 0.9 + rng() * 1.3, "solid");
    }
    // Gulls wheeling over the rock.
    root.add(gulls(GULL_ROCK.x, 14, GULL_ROCK.z, 5, rng, live));
  }

  // --- Birds on the sandbars, flats and islets ---------------------------------------
  yield;
  {
    const spots: { x: number; z: number; n: number; r: number }[] = [
      ...CAUSEWAY_SANDBARS.map((b) => ({ x: b.x, z: b.z, n: 5, r: b.rx * 0.6 })),
      { x: CAUSEWAY_FLATS.x, z: CAUSEWAY_FLATS.z, n: 9, r: CAUSEWAY_FLATS.r * 0.5 },
    ];
    for (const sp of spots) {
      let placed = 0;
      for (let tries = 0; tries < 60 && placed < sp.n; tries += 1) {
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * sp.r;
        const x = sp.x + Math.cos(a) * r;
        const z = sp.z + Math.sin(a) * r;
        const h = H(x, z);
        // Wading: on the sand or in a hand's depth of water.
        if (h < -0.35 || h > 0.9) continue;
        if (nearestOn(P, x, z).dist < half + 14) continue;
        baker.geo(wader(rng() < 0.3), new THREE.Matrix4().compose(v3(x, Math.max(h, -0.25), z), new THREE.Quaternion().setFromAxisAngle(UPV, rng() * 6.28), v3(1, 1, 1)), "detail");
        placed += 1;
      }
    }
    for (const i of CAUSEWAY_ISLETS) {
      // A couple of loose boulders round each islet and gulls sitting on top.
      for (let k = 0; k < 4; k += 1) {
        const a = rng() * Math.PI * 2;
        const x = i.x + Math.cos(a) * i.r * (0.9 + rng() * 0.4);
        const z = i.z + Math.sin(a) * i.r * (0.9 + rng() * 0.4);
        addRock(x, H(x, z) - 0.3, z, 1 + rng() * 1.2, "solid");
      }
      for (let k = 0; k < 3; k += 1) {
        const a = rng() * Math.PI * 2;
        const x = i.x + Math.cos(a) * i.r * 0.3 * rng();
        const z = i.z + Math.sin(a) * i.r * 0.3 * rng();
        baker.geo(sittingGull(), new THREE.Matrix4().compose(v3(x, H(x, z), z), new THREE.Quaternion().setFromAxisAngle(UPV, rng() * 6.28), v3(1, 1, 1)), "detail");
      }
    }
  }

  // --- Name boards at both ends ------------------------------------------------------
  yield;
  for (const [d, dir] of [
    [26, 1],
    [P.length - 40, -1],
  ] as const) {
    const s = samplePath(P, d);
    // On the right of traffic arriving onto the causeway, facing it.
    const side = dir;
    const o = half + 2.2;
    const x = s.x - s.tz * side * o;
    const z = s.z + s.tx * side * o;
    const yaw = Math.atan2(-s.tx * dir, -s.tz * dir);
    baker.geo(nameBoard(dir > 0 ? "THE CAUSEWAY" : "THE CAUSEWAY", 4.4, "#2f5f8a", dir > 0 ? "CYCLOOP ISLAND 3.4 KM" : "SALTWIND STRAND 3.4 KM"), new THREE.Matrix4().compose(v3(x, Math.min(s.y, H(x, z)), z), new THREE.Quaternion().setFromAxisAngle(UPV, yaw), v3(1, 1, 1)), "solid");
  }

  yield;
  const built = yield* baker.buildSteps("causeway");
  root.add(built.root);
  const lod = kitLod(built, DETAIL_FAR, DETAIL_FAR);
  const stats = meshStats(root);
  return {
    object: root,
    lamps,
    stats,
    update(time, camera) {
      lod(camera);
      for (const f of live) f(time);
    },
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      for (const d of disposables) d.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const UPV = new THREE.Vector3(0, 1, 0);

function nearestOn(P: ResolvedPath, x: number, z: number) {
  let best = { dist: Infinity, d: 0 };
  for (let i = 0; i < P.xs.length; i += 1) {
    const dd = Math.hypot(P.xs[i] - x, P.zs[i] - z);
    if (dd < best.dist) best = { dist: dd, d: P.ds[i] };
  }
  return best;
}

/** Wall block from a to b (bottoms), `h` tall, `t` thick, slightly overlapping its neighbours. */
function wallPiece(a: THREE.Vector3, b: THREE.Vector3, h: number, t: number, hex: string): Geo {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz) + 0.08;
  const g = new THREE.BoxGeometry(len, h, t);
  g.rotateZ(Math.atan2(b.y - a.y, len));
  g.rotateY(-Math.atan2(dz, dx));
  return paint(at(g, (a.x + b.x) / 2, (a.y + b.y) / 2 + h / 2, (a.z + b.z) / 2), hex);
}

/** Faceted low-poly boulders (unit size, base at y ≈ 0). */
function rockVariants(): Geo[] {
  const out: Geo[] = [];
  for (let v = 0; v < 6; v += 1) {
    const r = createRng(911 + v * 17);
    const g = new THREE.IcosahedronGeometry(1, 0);
    const p = g.attributes.position as THREE.BufferAttribute;
    const k = new Map<string, number>();
    for (let i = 0; i < p.count; i += 1) {
      const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
      let s = k.get(key);
      if (s === undefined) {
        s = 0.72 + r() * 0.5;
        k.set(key, s);
      }
      p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.8, p.getZ(i) * s);
    }
    g.computeVertexNormals();
    g.translate(0, 0.35, 0);
    out.push(g);
  }
  return out;
}

/** Tarmac pull-out on `side` between d0 and d1 (tapered ends) with a kerb on the outside. */
function layByGeometry(P: ResolvedPath, d0: number, d1: number, half: number, side: number): Geo {
  const pos: number[] = [];
  const col: number[] = [];
  const tar = new THREE.Color("#6d6f76");
  const kerb = new THREE.Color("#d9d4c8");
  /** Quad a-b-c-d, wound to face up (or both ways for the vertical skirt). */
  const quad = (a: number[], b: number[], c: number[], d: number[], cc: THREE.Color, both = false) => {
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const order = ny >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
    const all = both ? [...order, ...[order[0], order[2], order[1], order[3], order[5], order[4]]] : order;
    for (const v of all) {
      pos.push(v[0], v[1], v[2]);
      col.push(cc.r, cc.g, cc.b);
    }
  };
  const taper = 14;
  const step = 2;
  const width = 5.6;
  const pt = (d: number, o: number, dy: number) => {
    const s = samplePath(P, d);
    return [s.x - s.tz * side * o, s.y + dy, s.z + s.tx * side * o];
  };
  const w = (d: number) => width * Math.min(1, Math.max(0, (d - (d0 - taper)) / taper), Math.max(0, (d1 + taper - d) / taper));
  for (let d = d0 - taper; d < d1 + taper; d += step) {
    const e = d + step;
    const ia = half - 0.4;
    const oa = half + w(d);
    const ob = half + w(e);
    // Wound so the faces look up whichever side the lay-by is on.
    quad(pt(d, ia, -0.03), pt(d, oa, -0.03), pt(e, ob, -0.03), pt(e, ia, -0.03), tar);
    quad(pt(d, oa, 0.12), pt(d, oa + 0.3, 0.12), pt(e, ob + 0.3, 0.12), pt(e, ob, 0.12), kerb);
    quad(pt(d, oa + 0.3, 0.12), pt(d, oa + 0.3, -1.2), pt(e, ob + 0.3, -1.2), pt(e, ob + 0.3, 0.12), kerb, true);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Name board on two posts (faces +Z), optional second line. */
function nameBoard(text: string, width: number, hex: string, sub?: string): Geo {
  const h = sub ? 1.5 : 0.9;
  const y0 = 1.2;
  const parts: Geo[] = [];
  for (const x of [-width / 2 + 0.25, width / 2 - 0.25]) parts.push(pcyl(0.06, 0.06, y0 + h, "#5c6068", x, 0, -0.06));
  parts.push(pbox(width, h, 0.08, hex, 0, y0, 0));
  parts.push(pbox(width + 0.1, 0.06, 0.12, "#f2efe6", 0, y0 + h - 0.03, 0));
  parts.push(at(textGeometry(text, Math.min(0.42, (width - 0.4) / (text.length * 0.75)), "#ffffff"), 0, y0 + h - 0.62, 0.05));
  if (sub) parts.push(at(textGeometry(sub, Math.min(0.24, (width - 0.4) / (sub.length * 0.75)), "#f4cf3a"), 0, y0 + 0.22, 0.05));
  return mergeAll(parts);
}

/** Lateral channel mark: post on a concrete block, can (red) or cone (green) topmark. Base at the sea bed (y = 0 → −1.2). */
function channelMark(hex: string, can: boolean): Geo {
  const parts: Geo[] = [pcyl(0.55, 0.7, 1.1, "#a8a59c", 0, 0, 0), pcyl(0.12, 0.12, 4.6, hex, 0, 1.1, 0)];
  for (let k = 0; k < 2; k += 1) parts.push(pcyl(0.14, 0.14, 0.35, "#f2efe6", 0, 2.4 + k * 1.1, 0));
  if (can) parts.push(pbox(0.6, 0.7, 0.6, hex, 0, 5.6, 0));
  else parts.push(at(paint(new THREE.ConeGeometry(0.42, 0.8, 8), hex), 0, 6.0, 0));
  return mergeAll(parts);
}

/** Timber fishing hut with a lean-to, faces +Z. */
function fishingHut(): Geo {
  const p: Geo[] = [];
  p.push(pbox(4.6, 0.3, 3.6, "#8f877a", 0, 0, 0));
  p.push(pbox(4.2, 2.4, 3.2, "#3f7fb0", 0, 0.3, 0));
  for (let k = -3; k <= 3; k += 1) p.push(pbox(0.06, 2.4, 0.04, "#2f6390", k * 0.6, 0.3, 1.62));
  p.push(pbox(0.9, 1.8, 0.06, "#f2efe6", -0.9, 0.3, 1.64));
  p.push(pbox(0.8, 0.7, 0.06, "#f6e7a8", 1.1, 1.3, 1.64));
  p.push(pbox(0.95, 0.08, 0.1, "#f2efe6", 1.1, 2.04, 1.66));
  // Pitched roof (two slabs) running along X.
  for (const s of [-1, 1]) {
    const slab = new THREE.BoxGeometry(4.8, 0.12, 2.1);
    slab.rotateX(s * 0.42);
    p.push(paint(at(slab, 0, 3.12, s * 0.95), "#c9503a"));
  }
  for (const z of [1.6, -1.6]) {
    const tri = new THREE.BufferGeometry();
    const v = z > 0 ? [-2.1, 2.7, z, 2.1, 2.7, z, 0, 3.5, z] : [2.1, 2.7, z, -2.1, 2.7, z, 0, 3.5, z];
    tri.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    tri.computeVertexNormals();
    p.push(paint(tri, "#3f7fb0"));
  }
  // Stovepipe, nets on a rail, a buoy on the wall.
  p.push(pcyl(0.12, 0.12, 1.2, "#3c3f4a", 1.4, 3.0, -0.6));
  p.push(pbox(2.4, 1.3, 0.05, "#7d8a6a", 0.6, 0.8, -1.72));
  p.push(pball(0.22, "#f08a2c", 2.16, 1.6, 0.8));
  return mergeAll(p);
}

function lobsterPot(hex: string): Geo {
  const parts: Geo[] = [pbox(0.7, 0.06, 0.5, "#5c3b22", 0, 0, 0)];
  const body = new THREE.CylinderGeometry(0.25, 0.25, 0.68, 8, 1, false, -Math.PI / 2, Math.PI);
  body.rotateZ(Math.PI / 2);
  parts.push(paint(at(body, 0, 0.06, 0), "#5b7f6a"));
  parts.push(pball(0.08, hex, 0.3, 0.35, 0.2));
  return mergeAll(parts);
}

/** Squat red-and-white beacon tower with a gallery (lamp housing at ~8.4 m). Base at y = 0. */
function beaconTower(): Geo {
  const p: Geo[] = [pcyl(2.2, 2.6, 1.0, "#8f877a", 0, 0, 0)];
  for (let k = 0; k < 4; k += 1) p.push(pcyl(1.25 - k * 0.08, 1.33 - k * 0.08, 1.6, k % 2 ? "#d8392f" : "#fbfbf7", 0, 1 + k * 1.6, 0, 14));
  p.push(pcyl(1.5, 1.5, 0.18, "#3c3f4a", 0, 7.4, 0, 14));
  for (let k = 0; k < 10; k += 1) {
    const a = (k / 10) * Math.PI * 2;
    p.push(prod(v3(Math.cos(a) * 1.42, 7.58, Math.sin(a) * 1.42), v3(Math.cos(a) * 1.42, 8.2, Math.sin(a) * 1.42), 0.03, "#3c3f4a", 4));
  }
  p.push(pcyl(0.85, 0.85, 0.2, "#3c3f4a", 0, 7.58, 0, 12));
  p.push(at(paint(new THREE.ConeGeometry(0.95, 0.8, 12), "#d8392f"), 0, 9.25 + 0.4, 0));
  p.push(pball(0.14, "#3c3f4a", 0, 10.05, 0));
  // Door.
  p.push(pbox(0.7, 1.5, 0.1, "#26406e", 0, 1.0, 1.28));
  return mergeAll(p);
}

/** The beacon's lantern (glow, flashes). */
function beaconLamp(): Geo {
  // Up to the cap (9.25 m): the cap sat 0.4 m clear of the lantern on nothing.
  return mergeAll([pcyl(0.62, 0.62, 1.45, "#fff2b0", 0, 7.8, 0, 12)]);
}

/** Plank jetty along +Z from the shore (origin) `len` m out, deck ~1 m above the sea, posts to the bed. */
function jetty(len: number): Geo {
  const p: Geo[] = [];
  const deck = 1.0;
  for (let z = 0; z < len; z += 0.5) p.push(pbox(2.2, 0.08, 0.42, (Math.round(z * 2) % 3 ? "#a8784a" : "#94683f"), 0, deck, z + 0.25));
  for (let z = 0; z <= len; z += 3) for (const x of [-1.05, 1.05]) p.push(pcyl(0.12, 0.12, deck + 3, "#5c3b22", x, -3, z));
  p.push(pbox(0.12, 0.12, len, "#5c3b22", -1.05, deck + 0.85, len / 2));
  for (let z = 0; z <= len; z += 3) p.push(pcyl(0.05, 0.05, 0.85, "#5c3b22", -1.05, deck, z));
  // Mooring bollards and a life ring.
  for (const z of [len * 0.45, len * 0.7, len * 0.95]) p.push(pcyl(0.14, 0.16, 0.35, "#3c3f4a", 1.0, deck + 0.08, z));
  const ring = new THREE.TorusGeometry(0.32, 0.08, 5, 12);
  p.push(paint(at(ring, -1.12, deck + 0.75, len * 0.6), "#f08a2c"));
  return mergeAll(p);
}

/** A fishing rod held out from (x, y, z) towards (dx, dz), line down to the water. */
function rod(x: number, y: number, z: number, dx: number, dz: number): Geo {
  const l = Math.hypot(dx, dz) || 1;
  const ux = dx / l;
  const uz = dz / l;
  const butt = v3(x + ux * 0.3, y + 1.0, z + uz * 0.3);
  const tip = v3(x + ux * 3.4, y + 2.6, z + uz * 3.4);
  return mergeAll([prod(butt, tip, 0.02, "#3c3f4a", 4), prod(tip, v3(tip.x, -0.1, tip.z), 0.006, "#e8e8e8", 3), pball(0.06, "#e2482f", tip.x, 0.02, tip.z)]);
}

/** Little egret / heron standing (≈0.9 m), faces +Z. */
function wader(grey: boolean): Geo {
  const body = grey ? "#9aa3ad" : "#fbfbf7";
  const p: Geo[] = [];
  for (const x of [-0.05, 0.05]) p.push(prod(v3(x, 0, 0), v3(x, 0.45, -0.02), 0.012, "#26232a", 3));
  p.push(pball(0.16, body, 0, 0.55, -0.05, 0.75, 7));
  p.push(prod(v3(0, 0.6, 0.06), v3(0, 0.82, 0.12), 0.035, body, 5));
  p.push(prod(v3(0, 0.82, 0.12), v3(0, 0.9, 0.08), 0.035, body, 5));
  p.push(pball(0.05, body, 0, 0.92, 0.1));
  p.push(prod(v3(0, 0.92, 0.13), v3(0, 0.9, 0.3), 0.012, grey ? "#e9b43c" : "#26232a", 3));
  p.push(prod(v3(0, 0.52, -0.18), v3(0, 0.45, -0.34), 0.06, body, 4));
  return mergeAll(p);
}

/** Gull sitting on a rock, faces +Z. */
function sittingGull(): Geo {
  return mergeAll([
    pball(0.15, "#fbfbf7", 0, 0.15, 0, 0.8, 6),
    pball(0.08, "#fbfbf7", 0, 0.28, 0.12),
    prod(v3(0, 0.28, 0.18), v3(0, 0.27, 0.26), 0.02, "#f4cf3a", 3),
    pbox(0.32, 0.05, 0.26, "#9aa3ad", 0, 0.2, -0.05),
  ]);
}

/** Gulls wheeling round (cx, y, cz). */
function gulls(cx: number, y: number, cz: number, n: number, rng: () => number, live: ((t: number) => void)[]): THREE.Object3D {
  const g = new THREE.Group();
  g.name = "causeway-gulls";
  const wings = new THREE.BufferGeometry();
  wings.setAttribute("position", new THREE.Float32BufferAttribute([0, 0.02, 0.1, -0.75, 0.18, -0.05, 0, 0.02, -0.1, 0, 0.02, -0.1, 0.75, 0.18, -0.05, 0, 0.02, 0.1], 3));
  wings.computeVertexNormals();
  const geo = mergeAll([pball(0.14, "#fbfbf7", 0, 0, 0, 0.7, 6), paint(wings, "#f2f2f2")]);
  const mat = new THREE.MeshToonMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  g.add(mesh);
  const birds: { r: number; w: number; ph: number; h: number }[] = [];
  for (let k = 0; k < n; k += 1) birds.push({ r: 18 + rng() * 30, w: (0.25 + rng() * 0.2) * (rng() < 0.5 ? -1 : 1), ph: rng() * 6.28, h: y + rng() * 10 });
  const o = new THREE.Object3D();
  live.push((t) => {
    birds.forEach((b, k) => {
      const a = b.ph + t * b.w;
      o.position.set(cx + Math.cos(a) * b.r, b.h + Math.sin(t * 0.7 + b.ph) * 1.5, cz + Math.sin(a) * b.r);
      o.rotation.set(0, -a + (b.w > 0 ? 0 : Math.PI), Math.sin(t * 3 + b.ph) * 0.25 * Math.sign(b.w));
      o.scale.set(1, 0.8 + Math.sin(t * 5 + b.ph) * 0.3, 1);
      o.updateMatrix();
      mesh.setMatrixAt(k, o.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return g;
}

/** A harbour boat prop baked to a couple of meshes, riding the swell. */
function boat(id: string, rng: () => number, x: number, z: number, yaw: number, live: ((t: number) => void)[]): THREE.Object3D {
  const def = HARBOUR_PROPS.find((p) => p.id === id)!;
  // Baked well inside one bake chunk (one mesh per material), then shifted back to the origin.
  const kb = new KitBaker(1e6, 1e6);
  kb.object(def.build(rng), 1000, 0, 1000, 0, "solid");
  const inner = kb.build(`causeway-${id}`).root;
  inner.position.set(-1000, 0, -1000);
  const b = new THREE.Group();
  b.add(inner);
  b.position.set(x, 0, z);
  b.rotation.y = yaw;
  const ph = rng() * 6.28;
  live.push((t) => {
    b.position.y = Math.sin(t * 1.1 + ph) * 0.07;
    b.rotation.z = Math.sin(t * 0.9 + ph * 1.3) * 0.05;
    b.rotation.x = Math.sin(t * 0.7 + ph * 0.7) * 0.03;
  });
  return b;
}

function mergeAll(parts: Geo[]): Geo {
  const clean = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (k !== "position" && k !== "normal" && k !== "color") n.deleteAttribute(k);
    if (!n.attributes.normal) n.computeVertexNormals();
    return n;
  });
  const geo = new THREE.BufferGeometry();
  let count = 0;
  for (const g of clean) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  let o = 0;
  for (const g of clean) {
    pos.set(g.attributes.position.array as Float32Array, o * 3);
    nor.set(g.attributes.normal.array as Float32Array, o * 3);
    if (g.attributes.color) col.set(g.attributes.color.array as Float32Array, o * 3);
    o += g.attributes.position.count;
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return geo;
}
