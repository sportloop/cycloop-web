import * as THREE from "three";
import { createRng } from "../../../core/math";
import { offSummit, plateauDistance } from "../../../world/roads/ashcrownPlan";
import { createFolk, type FolkSpec } from "../../event/folk";
import { CrowdAnim } from "../../event/people";
import { Item } from "../../event/person";
import { mergeParts, paint } from "../../props/countryside-geo";
import { clothMaterial } from "../../props/kit";
import { KitBaker, kitLod, meshStats, type Geo } from "../castle/common";
import { bikeGeometry, carGeometry } from "../plateau/vehicles";
import { carRoofHeight } from "../../props/cars";
import { SignAtlas } from "../signage/atlas";
import { Mesher, signMaterials } from "../signage/mesher";
import type { KitSteps } from "../steps";
import type { KitBuild, SiteContext } from "../types";
import { cafePanel, komBanner, namePanel, observatoryPanel, summitPlate } from "./boards";
import { bench, cafe, CAFE, CAFE_TABLES, cyclistMonument, flagCloth, flagPole, hotel, HOTEL, kiosk, KIOSK, summitObservatory, telescope, weatherStation } from "./buildings";
import { nearestAsh, sampleAsh, type AshPath } from "./path";
import { noteParked, noteSeat, seatLocal } from "./seat";
import { bayLine, carFootprint, Parking, triSurface } from "../../props/parking";
import { laneGeometry } from "./lane";
import { ASH, boulder, CAMPERVAN_FOOTPRINT, cairn, campervan, dressFor, gantryFrame, puffGeo, railing, summitStone } from "./props";

/**
 * The top of Mount Ashcrown: the plateau the climb tops out on
 * (world/roads/ashcrownPlan.ts `PLATEAU`). Riders come over the KOM line at
 * its north end, pass under the summit gate and sweep across to the crater
 * rim, with the village on their right — the Grand Hotel and its forecourt of
 * flags, the Crater Café, the observatory, a car park with campervans and a
 * team car, the cyclists' monument, a weather mast on the edge — and the
 * crater viewpoint (railings, telescopes, the summit stone, a souvenir kiosk)
 * on their left. Round it all the crater itself: a boulder-strewn rim,
 * sulphur-stained floor, snow in the hollows and steam vents (animated puffs).
 *
 * The site plan (`SITE`) is in metres from the crater's centre (+x east, +z
 * south); every building keeps well over 6 m from the road.
 */

export type AshSummitSpec = {
  path: AshPath;
  /** Crater centre and rim radius (m). */
  crater: { x: number; z: number; rim: number };
  clearance: (x: number, z: number) => number;
};

/** Yaw that turns local +Z towards (fx, fz). */
const facing = (fx: number, fz: number) => Math.atan2(fx, fz);

const SITE = {
  hotel: { dx: -331, dz: 18, yaw: facing(1, 0) },
  cafe: { dx: -324, dz: -36, yaw: facing(0.96, -0.28) },
  observatory: { dx: -356, dz: 96, yaw: facing(0.8, 0.6) },
  weather: { dx: -428, dz: 22, yaw: facing(0.9, -0.4) },
  monument: { dx: -311, dz: -66, yaw: facing(0.35, -0.94) },
  kiosk: { dx: -268.5, dz: 34, yaw: facing(-1, 0) },
  stone: { dx: -268, dz: -30, yaw: facing(-0.9, -0.45) },
  /** Car park (centre, size) and the drive in from the road. */
  parking: { dx: -386, dz: -52, w: 46, d: 24 },
  drive: [
    [-385.5, -119.5],
    [-389, -100],
    [-390, -64],
  ] as [number, number][],
  forecourt: { x0: -319.5, x1: -295.2, z0: -1, z1: 37 },
  /** Footpaths: car park → hotel → café, hotel → observatory. */
  paths: [
    [
      [-363, -48],
      [-350, -22],
      [-336, -10],
      [-319, 2],
    ],
    [
      [-307, -1],
      [-309, -16],
      [-311.5, -32],
    ],
    [
      [-312, 37],
      [-322, 62],
      [-337, 88],
      [-341, 97],
    ],
    [
      [-404, -41],
      [-414, -18],
      [-422, 17],
    ],
  ] as [number, number][][],
};
/** Crater viewpoint terrace along the road (dz range). */
const VIEW = { z0: -48, z1: 62 };
/** The car park's bay width (12 bays along each long side). */
const SUMMIT_BAY = (SITE.parking.w - 2) / 12;
/** Summit gate: this far past the KOM line (clear of the race barriers and the finish arch). */
const GATE = 52;

const PUFFS_PER_VENT = 7;
const PUFF_LIFE = 7;

export function* buildAshcrownSummit(ctx: SiteContext, spec: AshSummitSpec): KitSteps<KitBuild> {
  const rng = createRng(ctx.seed * 31 + 11);
  const H = (x: number, z: number) => ctx.heightAt(x, z);
  const P = spec.path;
  const baker = new KitBaker(200, 120);
  const root = new THREE.Group();
  root.name = "ashcrown-summit";
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const eul = new THREE.Euler();
  const put = (g: Geo, x: number, y: number, z: number, yaw: number, scale = 1, layer: "solid" | "detail" = "solid", material?: THREE.Material, pitch = 0, roll = 0) => {
    if (pitch || roll) q.setFromEuler(eul.set(pitch, yaw, roll, "YXZ"));
    else q.setFromAxisAngle(UP, yaw);
    m4.compose(pv.set(x, y, z), q, sc.setScalar(scale));
    baker.geo(g, m4, layer, material);
  };
  const { crater } = spec;
  const line = sampleAsh(P, P.komS);
  const folk: FolkSpec[] = [];
  const person = (x: number, z: number, yaw: number, anim: CrowdAnim, item = Item.None, y = H(x, z)) => folk.push({ x, y, z, yaw, anim, item, dress: dressFor(rng, x, y, z) });
  const cheer = (): [CrowdAnim, Item] => {
    const r = rng();
    if (r < 0.3) return [CrowdAnim.Clap, Item.None];
    if (r < 0.5) return [CrowdAnim.Flag, Item.Flag];
    if (r < 0.65) return [CrowdAnim.Cowbell, Item.Cowbell];
    return [r < 0.85 ? CrowdAnim.Wave : CrowdAnim.Jump, Item.None];
  };

  /** A site in world space, its floor at the highest ground under a w × d footprint (the footings fill the rest). */
  const site = (s: { dx: number; dz: number; yaw: number }, w: number, d: number) => {
    const [x, z] = offSummit(s.dx, s.dz);
    const c = Math.cos(s.yaw);
    const n = Math.sin(s.yaw);
    const at = (lx: number, lz: number) => ({ x: x + lx * c + lz * n, z: z - lx * n + lz * c });
    let y = -Infinity;
    for (const u of [-0.5, 0, 0.5])
      for (const v of [-0.5, 0, 0.5]) {
        const p = at(u * w, v * d);
        y = Math.max(y, H(p.x, p.z));
      }
    return { x, y, z, yaw: s.yaw, at };
  };

  // --- Surfaces draped on the ground: car park, forecourt, paths, viewpoint terrace --------------
  const patch = (grid: [number, number][][], lift: number, colour: (i: number, j: number) => string) => {
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    const push = (p: [number, number]) => {
      pos.push(p[0], H(p[0], p[1]) + lift, p[1]);
      col.push(c.r, c.g, c.b);
    };
    for (let i = 0; i + 1 < grid.length; i += 1)
      for (let j = 0; j + 1 < grid[i].length; j += 1) {
        c.set(colour(i, j));
        const a = grid[i][j];
        const b = grid[i + 1][j];
        const d = grid[i + 1][j + 1];
        const e = grid[i][j + 1];
        // Facing up whichever way the grid runs.
        const up = (b[1] - a[1]) * (e[0] - a[0]) - (b[0] - a[0]) * (e[1] - a[1]) > 0;
        for (const p of up ? [a, b, d, a, d, e] : [a, d, b, a, e, d]) push(p);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    baker.geo(g, undefined, "solid", undefined, false);
    return g;
  };
  const rect = (x0: number, x1: number, z0: number, z1: number, cell: number) => {
    const nx = Math.max(1, Math.round((x1 - x0) / cell));
    const nz = Math.max(1, Math.round((z1 - z0) / cell));
    return Array.from({ length: nx + 1 }, (_, i) => Array.from({ length: nz + 1 }, (_, j) => offSummit(x0 + ((x1 - x0) * i) / nx, z0 + ((z1 - z0) * j) / nz)));
  };
  /** A strip `w` m wide along a smoothed polyline (offsets from the summit). */
  const strip = (pts: [number, number][], w: number) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const n = Math.max(2, Math.round(curve.getLength() / 3));
    return Array.from({ length: n + 1 }, (_, i) => {
      const p = curve.getPointAt(i / n);
      const t = curve.getTangentAt(i / n);
      return [-0.5, 0, 0.5].map((k) => offSummit(p.x - t.z * w * k, p.z + t.x * w * k));
    });
  };
  const checker = (a: string, b: string) => (i: number, j: number) => ((i + j) % 2 ? a : b);
  const S = SITE;
  const cafeSite = site(S.cafe, CAFE.w, CAFE.d + CAFE.terrace);
  /** The car park's tarmac (exact mesh height): bay lines and vehicles stand on it. */
  let lotY: (x: number, z: number) => number = (x, z) => H(x, z) + 0.09;
  {
    const k = S.parking;
    const [x0, x1, z0, z1] = [k.dx - k.w / 2, k.dx + k.w / 2, k.dz - k.d / 2, k.dz + k.d / 2];
    // The drive: out of a flared mouth flush with the road's edge (square off the road), on to the car park.
    {
      const [ax, az] = offSummit(...S.drive[0]);
      const n = nearestAsh(P, ax, az, Math.max(0, Math.floor((P.komS - 300) / P.step)), Math.min(P.count, Math.ceil((P.summitS + 300) / P.step)));
      const R = sampleAsh(P, n.s);
      const side = Math.sign((ax - R.x) * -R.tz + (az - R.z) * R.tx) || 1;
      const lane = laneGeometry(H, R, side, [...S.drive.slice(1).map(([dx, dz]) => offSummit(dx, dz)), offSummit(S.parking.dx - 4, S.parking.dz - 2)], 6, "#585b61", 0.06);
      baker.geo(lane.geo, undefined, "solid", undefined, false);
      ((root.userData.lanes ??= []) as [number, number][][]).push(lane.line);
    }
    lotY = triSurface(patch(rect(x0, x1, z0, z1, 3), 0.09, () => "#5d6066"), lotY);
    // Bay lines along both long sides, draped on the tarmac (render/props/parking.ts).
    const lines: Geo[] = [];
    for (let i = 0; i <= 12; i += 1) {
      const x = x0 + 1 + i * SUMMIT_BAY;
      for (const z of [z0, z1 - 6]) lines.push(bayLine(lotY, ...offSummit(x, z + 0.4), ...offSummit(x, z + 5.8), 0.16, "#e8e6df"));
    }
    baker.geo(mergeParts(lines), undefined, "solid", undefined, false);
    for (const p of S.paths) patch(strip(p, 3), 0.07, () => "#a2978a");
    const f = S.forecourt;
    patch(rect(f.x0, f.x1, f.z0, f.z1, 2.4), 0.1, checker("#b7aea0", "#bdb4a6"));
    // Gravel before the café's terrace.
    {
      const [x, z] = offSummit(0, 0);
      const ends = [-8.5, 0, 8.5].map((lx) => cafeSite.at(lx, 14.2)).map((p): [number, number] => [p.x - x, p.z - z]);
      patch(strip(ends, 5.4), 0.1, () => "#a2978a");
    }
    // Viewpoint terrace: from beside the road to the plateau's edge over the crater.
    const grid: [number, number][][] = [];
    const rail: THREE.Vector3[] = [];
    for (let dz = VIEW.z0; dz <= VIEW.z1; dz += 2.75) {
      let outer = -300;
      while (plateauDistance(...offSummit(outer, dz)) < -2.5 && outer < -230) outer += 0.25;
      let inner = outer;
      while (spec.clearance(...offSummit(inner, dz)) > 1.6 && inner > -300) inner -= 0.25;
      // Tapered ends.
      const u = Math.min(1, (dz - VIEW.z0) / 16, (VIEW.z1 - dz) / 16);
      const o = inner + (outer - inner) * (0.25 + 0.75 * Math.sqrt(Math.max(0, u)));
      grid.push(Array.from({ length: 8 }, (_, j) => offSummit(inner + ((o - inner) * j) / 7, dz)));
      const [x, z] = offSummit(o - 0.3, dz);
      rail.push(new THREE.Vector3(x, H(x, z) - 0.05, z));
    }
    patch(grid, 0.1, checker("#b4ab9c", "#bbb2a3"));
    baker.geo(railing(rail));
    // Telescopes, benches and people along the rail, looking into the crater.
    rail.forEach((p, i) => {
      if (i < 4 || i > rail.length - 5) return;
      if (i % 9 === 4) put(telescope(), p.x - 1, H(p.x - 1, p.z) + 0.1, p.z, Math.PI / 2, 1, "detail");
      if (i % 9 === 8) put(bench(), p.x - 4, H(p.x - 4, p.z) + 0.1, p.z, Math.PI / 2, 1, "detail");
      if (i % 4 === 2) person(p.x - 0.9, p.z + rng(), Math.PI / 2 + (rng() - 0.5), rng() < 0.4 ? CrowdAnim.Wave : CrowdAnim.Idle);
    });
  }
  yield;

  // --- Buildings --------------------------------------------------------------------------------
  /** Record a building's footprint (its footings reach `FOOT` = 1.2 m under its floor). */
  const building = (what: string, p: { x: number; y: number; z: number; yaw: number }, w: number, d: number) => noteSeat(root, { what, kind: "building", x: p.x, z: p.z, yaw: p.yaw, w, d, base: p.y - 1.2, floor: p.y, access: "the summit car park" });
  const ho = site(S.hotel, HOTEL.w, HOTEL.d + 6);
  building("hotel", ho, HOTEL.w, HOTEL.d);
  put(hotel(), ho.x, ho.y, ho.z, ho.yaw);
  yield;
  const ca = cafeSite;
  put(cafe(), ca.x, ca.y, ca.z, ca.yaw);
  yield;
  building("cafe", ca, CAFE.w, CAFE.d);
  const ob = site(S.observatory, 16, 12);
  building("observatory", ob, 16, 12);
  put(summitObservatory(), ob.x, ob.y, ob.z, ob.yaw);
  const we = site(S.weather, 4, 3);
  put(weatherStation(), we.x, we.y, we.z, we.yaw);
  const ki = site(S.kiosk, KIOSK.w, KIOSK.d);
  put(kiosk(), ki.x, ki.y + 0.05, ki.z, ki.yaw);
  const mo = site(S.monument, 7, 4.6);
  put(cyclistMonument(), mo.x, mo.y, mo.z, mo.yaw);
  const st = site(S.stone, 1.6, 0.7);
  put(summitStone(), st.x, st.y, st.z, st.yaw);
  yield;

  // Flags along the forecourt's road side.
  const FLAGS = [
    ["#2f6fd1", "#f6f3ec", "#d8342c"],
    ["#f6f3ec", "#e2262e", "#f6f3ec", "#e2262e"],
    ["#1d1d22", "#f2c84b", "#d8342c"],
    ["#2e9a4f", "#f6f3ec", "#d8342c"],
    ["#f2c84b", "#2f6fd1"],
  ];
  FLAGS.forEach((c, k) => {
    const [x, z] = offSummit(-301.5, 2 + k * 8);
    const y = H(x, z);
    put(flagPole(), x, y, z, 0);
    put(flagCloth(c, k * 1.3), x, y, z, -0.6, 1, "solid", clothMaterial());
  });

  // Car park: campervans along the back (awning over the next bay), cars and the team car (bikes on
  // the roof) along the front — each centred in its bay on the tarmac, clear of the others and the
  // people (render/props/parking.ts).
  {
    const k = S.parking;
    const lot = new Parking({ surface: lotY, maxFloat: 0.06 });
    const bayCentre = (i: number, back: boolean) => offSummit(k.dx - k.w / 2 + 1 + SUMMIT_BAY * (i + 0.5), back ? k.dz + k.d / 2 - 2.95 : k.dz - k.d / 2 + 3.1);
    const people: [number, number][] = [];
    for (let n = 0; n < 5; n += 1) people.push(offSummit(k.dx - 16 + n * 8, k.dz + 1 + rng() * 2));
    for (const [x, z] of people) lot.blockCircle(x, z, 0.6);
    const fv = CAMPERVAN_FOOTPRINT;
    for (const i of [0, 3, 8]) {
      // The body in bay i: its footprint's centre 1.13 m towards the awning (+X, bay i + 1).
      const [bx, bz] = bayCentre(i, true);
      const v = lot.place(fv, bx, bz, 0, "campervan");
      if (!v) continue;
      put(campervan(rng), v.x, v.y, v.z, 0);
      noteParked(root, "campervan", v);
    }
    const cars: [number, string, "car" | "hatch" | "cinquecento"][] = [
      [1, "#d8d4cb", "hatch"],
      [2, "#2f6fd1", "cinquecento"],
      [6, "#f6f3ec", "car"],
      [9, "#c8473b", "hatch"],
    ];
    for (const [i, c, kind] of cars) {
      const yaw = i % 2 ? 0 : Math.PI;
      const fp = carFootprint(kind);
      const [bx, bz] = bayCentre(i, false);
      const [x, z] = seatLocal(bx, bz, yaw, -fp.cx, -fp.cz);
      const p = lot.place(fp, x, z, yaw, kind);
      if (!p) continue;
      put(carGeometry(kind, c).clone(), p.x, p.y, p.z, yaw, 1, "solid", undefined, p.pitch, p.roll);
      noteParked(root, kind, p);
      // The team car: four bikes on its roof.
      if (kind === "car") for (let b = 0; b < 4; b += 1) put(bikeGeometry(["#e2262e", "#2f6fd1", "#f2c84b", "#1d1d22"][b]).clone(), p.x - 0.6 + b * 0.4, p.y + carRoofHeight(kind) + 0.07, p.z - 0.3, b % 2 ? 0 : Math.PI, 0.9, "detail");
    }
    for (const [x, z] of people) person(x, z, rng() * 6.3, rng() < 0.5 ? CrowdAnim.Wave : CrowdAnim.Idle, Item.None, lotY(x, z));
  }

  // The summit gate over the road, beyond the KOM line.
  const gate = sampleAsh(P, P.komS + GATE);
  const across = Math.atan2(gate.tx, gate.tz); // local +Z along the road
  const gW = gate.half * 2 + 3.4;
  const gH = 5.6;
  put(gantryFrame(gW, gH), gate.x, gate.y - 0.15, gate.z, across);

  // West lookout by the weather station: a rail along the edge, over the sea and Hollowpine.
  {
    const rail: THREE.Vector3[] = [];
    for (let dz = -14; dz <= 60; dz += 2.5) {
      let dx = -420;
      while (plateauDistance(...offSummit(dx, dz)) < -4 && dx > -480) dx -= 0.25;
      const [x, z] = offSummit(dx, dz);
      rail.push(new THREE.Vector3(x, H(x, z) - 0.05, z));
      if (Math.abs((dz + 14) % 25) < 0.1 && dz > -14) put(bench(), x + 2.5, H(x + 2.5, z), z, -Math.PI / 2, 1, "detail");
    }
    baker.geo(railing(rail));
    for (const k of [6, 14]) person(rail[k].x + 1, rail[k].z, -Math.PI / 2, CrowdAnim.Idle);
  }

  // Ground cover on the open plateau: cushions of mountain grass, stones.
  {
    const keep: [number, number, number][] = [
      [S.hotel.dx, S.hotel.dz, 20],
      [-307, 18, 24],
      [S.cafe.dx, S.cafe.dz, 13],
      [S.cafe.dx + 9, S.cafe.dz - 2, 14],
      [S.observatory.dx + 4, S.observatory.dz - 2, 17],
      [S.weather.dx, S.weather.dz, 8],
      [S.monument.dx, S.monument.dz, 7],
      [S.parking.dx - 12, S.parking.dz, 18],
      [S.parking.dx + 12, S.parking.dz, 18],
      ...[...S.paths, S.drive].flatMap((p) =>
        p.slice(1).flatMap(([bx, bz], i) => Array.from({ length: 12 }, (_, t): [number, number, number] => [p[i][0] + ((bx - p[i][0]) * t) / 11, p[i][1] + ((bz - p[i][1]) * t) / 11, 5]))
      ),
    ];
    const tufts = ["#6f6c40", "#7a7447", "#626540", "#75684a"].map((c) => cushion(rng, c));
    const stones = Array.from({ length: 5 }, (_, k) => boulder(rng, 0.25 + k * 0.14, k % 2 ? ASH.rock : ASH.scree));
    // Clumped: seeds, each with a handful of cushions round it.
    for (let k = 0; k < 120; k += 1) {
      const cx = -455 + rng() * 195;
      const cz = -230 + rng() * 420;
      const n = 3 + Math.floor(rng() * 5);
      for (let i = 0; i < n; i += 1) {
        const a = rng() * 6.3;
        const r = Math.sqrt(rng()) * 6;
        const dx = cx + Math.cos(a) * r;
        const dz = cz + Math.sin(a) * r;
        const [x, z] = offSummit(dx, dz);
        if (plateauDistance(x, z) > 2 || spec.clearance(x, z) < 5) continue;
        if (dx > -287 && dz > VIEW.z0 - 4 && dz < VIEW.z1 + 4) continue;
        if (keep.some(([kx, kz, kr]) => (kx - dx) ** 2 + (kz - dz) ** 2 < kr * kr)) continue;
        const g = rng() < 0.25 ? stones[Math.floor(rng() * stones.length)] : tufts[Math.floor(rng() * tufts.length)];
        put(g.clone(), x, H(x, z) - 0.04, z, rng() * 6.3, 0.7 + rng() * 0.8, "detail");
      }
    }
  }

  // Cairns and a few boulders on the plateau's outer edge.
  for (let k = 0; k < 14; k += 1) {
    const [x, z] = offSummit(-455 + rng() * 12, -120 + k * 18);
    if (spec.clearance(x, z) < 9 || Math.abs(plateauDistance(x, z)) > 8) continue;
    if (k % 4 === 0) put(cairn(rng), x, H(x, z) - 0.1, z, rng() * 6, 1.3, "detail");
    else put(boulder(rng, 0.6 + rng() * 0.9), x, H(x, z) - 0.2, z, rng() * 6);
  }
  yield;

  // --- Crater: rim boulders, sulphur, vents --------------------------------------------------------
  const rocks = Array.from({ length: 8 }, (_, k) => boulder(rng, 0.7 + (k % 4) * 0.5));
  const vents: { x: number; y: number; z: number; s: number; ph: number }[] = [];
  {
    for (let k = 0; k < 150; k += 1) {
      const a = rng() * Math.PI * 2;
      const r = crater.rim * (0.86 + rng() * 0.22);
      const x = crater.x + Math.cos(a) * r;
      const z = crater.z + Math.sin(a) * r;
      if (spec.clearance(x, z) < 8) continue;
      if (plateauDistance(x, z) < 6) continue;
      const big = rng() < 0.3;
      const size = big ? 1.6 + rng() * 1.6 : 0.7 + rng() * 0.6;
      const fr = (0.7 + ((k % rocks.length) % 4) * 0.5) * size;
      // Bedded half in the ground across its width; none where the rim falls away more than the rock is tall.
      const ring = [H(x, z), ...Array.from({ length: 8 }, (_, q) => H(x + Math.cos(q * 0.785) * fr, z + Math.sin(q * 0.785) * fr))];
      const lo = Math.min(...ring);
      const hi = Math.max(...ring);
      const yaw = rng() * 6.3;
      if (hi - lo > 0.8 * fr) continue;
      put(rocks[k % rocks.length].clone(), x, (lo + hi) / 2 - 0.1, z, yaw, size, big ? "solid" : "detail");
    }
    // Sulphur stains on the crater floor and inner wall (flat painted blobs following the ground).
    for (let k = 0; k < 14; k += 1) {
      const a = rng() * Math.PI * 2;
      const r = crater.rim * (0.2 + rng() * 0.6);
      const x = crater.x + Math.cos(a) * r;
      const z = crater.z + Math.sin(a) * r;
      baker.geo(stain(H, x, z, 6 + rng() * 12, rng() < 0.7 ? ASH.sulphur : "#c9b48a", rng), undefined, "solid", undefined, false);
      if (k < 9) vents.push({ x, y: H(x, z), z, s: 1.6 + rng() * 2.2, ph: rng() * PUFF_LIFE });
    }
      // Snow left in the hollows: the shaded inner wall of the crater and the banks at either end of the plateau.
    for (let k = 0, tries = 0; k < 16 && tries < 200; tries += 1) {
      const wall = k < 10;
      const a = wall ? Math.PI * (0.15 + rng() * 0.7) : Math.PI * (0.8 + rng() * 0.5);
      const r = wall ? crater.rim * (0.7 + rng() * 0.2) : crater.rim * (1.02 + rng() * 0.5);
      const x = crater.x + Math.cos(a) * r;
      const z = crater.z + Math.sin(a) * r;
      const d = plateauDistance(x, z);
      if (spec.clearance(x, z) < 16 || d < 14 || (!wall && d > 60)) continue;
      baker.geo(stain(H, x, z, 4 + rng() * 6, "#eef3f7", rng), undefined, "solid", undefined, false);
      k += 1;
    }
  }

  // --- Signs: gate banner (both faces), name boards, plates --------------------------------------
  const elev = Math.round(line.y);
  const atlas = new SignAtlas(
    [],
    [],
    [
      komBanner("ash:kom", "ASHCROWN", elev),
      summitPlate("ash:plate", elev),
      cafePanel("ash:cafe"),
      observatoryPanel("ash:obs"),
      namePanel("ash:hotel", "Grand Hotel Ashcrown", "Crater view · Est. 1904", "#7a2a28"),
      namePanel("ash:kiosk", "Souvenirs", null, "#26406e"),
      namePanel("ash:riders", "To all who climb", "Ashcrown cyclists' memorial", "#4c3a26", "#e9d9b0"),
    ]
  );
  const mesher = new Mesher();
  const one = new THREE.Vector3(1, 1, 1);
  const frame = (x: number, y: number, z: number, yaw: number) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, yaw), one);
  /** A board at (cx, cy, z) in a building's frame: backing box + print. */
  const board = (s: { x: number; y: number; z: number; yaw: number }, id: string, cx: number, cy: number, z: number, w: number, h: number, backing: string | null) => {
    const f = frame(s.x, s.y, s.z, s.yaw);
    mesher.anchor.set(s.x, s.y, s.z);
    if (backing) mesher.solid(new THREE.BoxGeometry(w + 0.2, h + 0.2, 0.12).translate(cx, cy, z), backing, f);
    mesher.quad(f, cx, cy, z + 0.07, w, h, atlas.panel(id), "#ffffff");
  };
  {
    const bw = gW - 0.4;
    for (const flip of [0, Math.PI]) board({ x: gate.x, y: gate.y - 0.15, z: gate.z, yaw: across + flip }, "ash:kom", 0, gH + 0.75, 0.16, bw, Math.min(1.4, bw / 6.4), null);
    board(st, "ash:plate", 0, 1.25, 0.29, 1.25, 1.5, null);
    board(ca, "ash:cafe", 0, CAFE.signY, CAFE.signZ - 0.06, 5, 1.05, "#3b2a1f");
    board(ho, "ash:hotel", 0, HOTEL.signY, HOTEL.signZ - 0.04, 5.6, 1.2, "#f3ecdc");
    board({ ...ki, y: ki.y + 0.05 }, "ash:kiosk", 0, KIOSK.signY, KIOSK.signZ, 2.8, 0.6, "#26406e");
    board(mo, "ash:riders", 0, 1.4, 0.95, 3.2, 0.7, null);
    // The observatory's board stands on two posts before its annex.
    const p = ob.at(15, 5.5);
    const o = { x: p.x, y: H(p.x, p.z), z: p.z, yaw: ob.yaw };
    const f = frame(o.x, o.y, o.z, o.yaw);
    mesher.anchor.set(o.x, o.y, o.z);
    for (const sx of [-1.6, 1.6]) mesher.solid(new THREE.CylinderGeometry(0.07, 0.07, 2.5, 6).translate(sx, 0.95, -0.02), "#6b6f75", f);
    board(o, "ash:obs", 0, 1.75, 0.06, 3.85, 0.82, "#e9e4d8");
  }
  const signCam = new THREE.Vector3(0, 1e6, 0);
  const mats = signMaterials(atlas.texture, signCam, 1500, 600);
  const geos = mesher.build();
  const signSolid = new THREE.Mesh(geos.solid, mats.solid);
  signSolid.castShadow = true;
  const signPrint = new THREE.Mesh(geos.print, mats.print);
  signPrint.renderOrder = 1;
  root.add(signSolid, signPrint);
  yield;

  // --- People -----------------------------------------------------------------------------------
  {
    // Cheering along the plateau road (the race-day kit has its own crowd up to ~45 m past the line).
    for (let k = 0; k < 34; k += 1) {
      const a = P.komS + 50;
      const s = k < 18 ? a + rng() * 100 : a + 100 + rng() * (P.summitS - a - 60);
      const R = sampleAsh(P, s);
      const side = rng() < 0.5 ? 1 : -1;
      const o = R.half + 1.8 + rng() * 2.2;
      const x = R.x - R.tz * side * o;
      const z = R.z + R.tx * side * o;
      if (spec.clearance(x, z) < 1.2) continue;
      if (Math.hypot(x - gate.x, z - gate.z) < 7) continue;
      person(x, z, Math.atan2(R.tz * side, -R.tx * side), ...cheer());
    }
    // Café terrace: guests at the tables (stools), a couple standing by the steps.
    for (const [tx, tz] of CAFE_TABLES)
      for (const sx of [-1, 1]) {
        if (rng() < 0.25) continue;
        const p = ca.at(tx + sx, tz);
        person(p.x, p.z, ca.yaw - (sx * Math.PI) / 2, CrowdAnim.Sit, Item.None, ca.y + CAFE.deck);
      }
    for (const [lx, lz] of [
      [-1.8, 12.4],
      [1.6, 12.8],
    ]) {
      const p = ca.at(lx, lz);
      person(p.x, p.z, ca.yaw + lx * 0.2, CrowdAnim.Wave);
    }
    // Hotel forecourt, kiosk customers, monument.
    for (let k = 0; k < 8; k += 1) {
      const [x, z] = offSummit(-316 + rng() * 12, 2 + rng() * 32);
      person(x, z, Math.PI / 2 + (rng() - 0.5) * 2, rng() < 0.5 ? CrowdAnim.Wave : CrowdAnim.Idle);
    }
    for (const lx of [-1.1, 0.3, 1.3]) {
      const p = ki.at(lx, 3.4 + rng() * 0.6);
      person(p.x, p.z, ki.yaw + Math.PI, CrowdAnim.Idle);
    }
    for (const lx of [-1.5, 1.2]) {
      const p = mo.at(lx, 3.6);
      person(p.x, p.z, mo.yaw + lx * 0.3, CrowdAnim.Wave);
    }
    root.add(createFolk(folk, rng));
  }
  yield;

  // --- Steam (instanced puffs, animated) -------------------------------------------------------------
  const puffMat = new THREE.MeshLambertMaterial({ color: "#f3f1ec", transparent: true, opacity: 0.42, depthWrite: false });
  const puffGeom = puffGeo();
  const puffs = new THREE.InstancedMesh(puffGeom, puffMat, Math.max(1, vents.length * PUFFS_PER_VENT));
  puffs.count = vents.length * PUFFS_PER_VENT;
  puffs.frustumCulled = false;
  puffs.renderOrder = 2;
  puffs.name = "ashcrown-summit-steam";
  root.add(puffs);
  const animate = (t: number) => {
    let i = 0;
    for (const v of vents) {
      for (let k = 0; k < PUFFS_PER_VENT; k += 1) {
        const age = (t + v.ph + (k * PUFF_LIFE) / PUFFS_PER_VENT) % PUFF_LIFE;
        const u = age / PUFF_LIFE;
        const size = v.s * (0.6 + u * 2.4) * Math.sin(Math.PI * Math.min(1, u * 1.3 + 0.05)) + 0.01;
        // Drift downwind (+X) as it rises.
        m4.compose(pv.set(v.x + u * u * 14 + Math.sin(k * 1.7) * 1.2, v.y + 0.5 + u * 22, v.z + Math.cos(k * 2.3) * 1.2), q.identity(), sc.setScalar(size));
        puffs.setMatrixAt(i, m4);
        i += 1;
      }
    }
    puffs.instanceMatrix.needsUpdate = true;
  };
  animate(0);

  const built = yield* baker.buildSteps("ashcrown-summit");
  root.add(built.root);
  const lod = kitLod(built, 700, 1e9);
  const stats = meshStats(root);
  const centre = new THREE.Vector3(crater.x, line.y, crater.z);
  return {
    object: root,
    update(t, cam) {
      lod(cam);
      signCam.copy(cam);
      const near = cam.distanceTo(centre) < 3500;
      puffs.visible = near;
      if (near) animate(t);
    },
    dispose() {
      built.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      geos.solid.dispose();
      geos.print.dispose();
      mats.solid.dispose();
      mats.print.dispose();
      atlas.dispose();
      puffGeom.dispose();
      puffMat.dispose();
      puffs.dispose();
    },
    stats,
  };
}

/** A low cushion of mountain grass (~0.8 m). */
function cushion(rng: () => number, hex: string): Geo {
  const parts: Geo[] = [];
  for (let k = 0; k < 4; k += 1) {
    const g = new THREE.IcosahedronGeometry(0.2 + rng() * 0.18, 1);
    g.scale(1.25, 0.5, 1.25);
    parts.push(paint(g.translate((rng() - 0.5) * 0.7, 0.06, (rng() - 0.5) * 0.7), hex));
  }
  return mergeParts(parts);
}

/** An irregular blob draped on the ground (sulphur / ash stains, snow): rings of ~3 m, so it follows the terrain grid. */
function stain(H: (x: number, z: number) => number, cx: number, cz: number, r: number, hex: string, rng: () => number): Geo {
  const N = 20;
  const ph = rng() * 6.3;
  const radii = Array.from({ length: N }, (_, k) => {
    const a = (k / N) * Math.PI * 2;
    return r * (0.78 + 0.2 * Math.sin(a * 2 + ph) + 0.12 * Math.sin(a * 3 - ph * 2) + (rng() - 0.5) * 0.06);
  });
  const rings = Math.max(1, Math.round(r / 3));
  const p = (k: number, j: number) => {
    const a = ((k % N) / N) * Math.PI * 2;
    const d = (radii[k % N] * j) / rings;
    const x = cx + Math.cos(a) * d;
    const z = cz + Math.sin(a) * d;
    return [x, H(x, z) + 0.1, z];
  };
  const pos: number[] = [];
  for (let k = 0; k < N; k += 1)
    for (let j = 0; j < rings; j += 1) {
      // Counter-clockwise seen from above.
      pos.push(...p(k, j), ...p(k + 1, j + 1), ...p(k, j + 1));
      if (j > 0) pos.push(...p(k, j), ...p(k + 1, j), ...p(k + 1, j + 1));
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return paint(g, hex);
}
