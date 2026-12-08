import * as THREE from "three";
import { toonMaterial, toonVertexColors } from "@/game/render/toon";
import type { KitBuild, PathXZ, SiteContext } from "@/game/render/mainland/types";
import {
  buildHotSprings,
  buildLavaField,
  buildRailTrack,
  buildRailTunnelPortal,
  buildRailwayViaduct,
  buildVineyardTerraces,
  buildWindFarm,
  buildWinery,
} from "@/game/render/mainland/foothills";

/**
 * A fabricated foothills landscape (analytic height field) with every kit
 * placed on it. Used by the dev page only.
 */
const gauss = (d2: number, r: number) => Math.exp(-d2 / (r * r));

function naturalHeight(x: number, z: number) {
  let h = -0.1 * z; // rises to the north (towards the volcano)
  h += 14 * gauss(x * x + (z + 380) ** 2, 95); // winery hill
  h -= 48 * gauss((x - 540) ** 2, 75); // river valley (N–S)
  h += 38 * gauss((x - 790) ** 2 + (z + 150) ** 2, 95); // tunnel hill east of the valley
  h += 150 * gauss((z + 1350) ** 2, 230); // wind-farm ridge
  h += 3 * Math.sin(x / 47) * Math.cos(z / 61) + 2 * Math.sin((x + z) / 83);
  h -= 10 * gauss((x + 500) ** 2 + (z + 320) ** 2, 220); // lava basin (gentle)
  h += 18 * gauss((x - 380) ** 2 + (z + 150) ** 2, 80); // spur west of the valley (viaduct abutment)
  return h;
}

/** Rail top across the viaduct (level with the west abutment). */
export const VIA_Y = naturalHeight(395, -150) + 0.45;

export function fakeHeight(x: number, z: number) {
  let h = naturalHeight(x, z);
  // Railway cutting up to the tunnel portal (what the foundation's carving would do).
  if (x > 640 && x < 738) h = Math.min(h, VIA_Y - 0.7 + Math.max(0, Math.abs(z + 150) - 11) * 0.75);
  return h;
}

export const ROAD: PathXZ = [
  { x: 30, z: 40 },
  { x: 20, z: -40 },
  { x: -40, z: -120 },
  { x: 45, z: -200 },
  { x: -15, z: -265 },
  { x: 0, z: -318 },
];
/** Loop around the winery courtyard (keep clear). */
export const WINERY_LOOP: PathXZ = (() => {
  const pts: { x: number; z: number }[] = [{ x: 0, z: -318 }];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    pts.push({ x: Math.sin(a) * 13, z: -335 + Math.cos(a) * 13 });
  }
  return pts;
})();

export type Site = { id: string; label: string; build: () => KitBuild; view: [number, number, number, number, number, number] };

export function createTerrain(): THREE.Mesh {
  const size = 3600;
  const seg = 450;
  const g = new THREE.PlaneGeometry(size, size, seg, seg);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, -500);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const lo = new THREE.Color("#8fdc55");
  const hi = new THREE.Color("#5cbf45");
  const dry = new THREE.Color("#c8d96a");
  const rock = new THREE.Color("#a99f93");
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = fakeHeight(x, z);
    pos.setY(i, h);
    const n = Math.sin(x / 37) * Math.cos(z / 29) * 0.5 + 0.5;
    c.copy(lo).lerp(hi, Math.min(1, Math.max(0, (h - 20) / 140)));
    c.lerp(dry, n * 0.35);
    if (h > 200) c.lerp(rock, Math.min(1, (h - 200) / 60));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, toonVertexColors({ thickness: 0 }));
  m.receiveShadow = true;
  return m;
}

/** Grey ribbon for a road (so keep-clear corridors read). */
export function roadRibbon(path: PathXZ, width: number): THREE.Mesh {
  const pts: number[] = [];
  const dense: { x: number; z: number }[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3);
    for (let k = 0; k < n; k++) dense.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  dense.push(path[path.length - 1]);
  for (let i = 0; i < dense.length - 1; i++) {
    const a = dense[i];
    const b = dense[i + 1];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const px = (-(b.z - a.z) / l) * (width / 2);
    const pz = ((b.x - a.x) / l) * (width / 2);
    const P = (p: { x: number; z: number }, s: number) => [p.x + px * s, fakeHeight(p.x + px * s, p.z + pz * s) + 0.7, p.z + pz * s];
    const [a0, a1, b0, b1] = [P(a, -1), P(a, 1), P(b, -1), P(b, 1)];
    pts.push(...a0, ...b0, ...a1, ...a1, ...b0, ...b1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  g.computeVertexNormals();
  const mat = toonMaterial({ color: "#8d8a86", side: THREE.DoubleSide }, { thickness: 0 });
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

export function createSites(): Site[] {
  const ctx = (seed: number): SiteContext => ({ heightAt: fakeHeight, seed });
  const viaY = VIA_Y;
  const viaPath: PathXZ = [
    { x: 395, z: -150, y: viaY },
    { x: 470, z: -150, y: viaY },
    { x: 560, z: -158, y: viaY },
    { x: 640, z: -150, y: viaY },
    { x: 705, z: -150, y: viaY },
  ];
  const trackWest: PathXZ = [
    { x: 230, z: -110 },
    { x: 320, z: -140 },
    { x: 395, z: -150 },
  ];
  return [
    {
      id: "vineyard",
      label: "Vineyard terraces",
      view: [140, 30, 30, -20, -10, -190],
      build: () =>
        buildVineyardTerraces(ctx(1), {
          polygon: [
            { x: -200, z: -60 },
            { x: 170, z: -70 },
            { x: 190, z: -250 },
            { x: 60, z: -300 },
            { x: -160, z: -290 },
          ],
          keepClear: [ROAD],
        }),
    },
    {
      id: "winery",
      label: "Winery",
      view: [45, 50, -270, 0, 40, -345],
      build: () => buildWinery(ctx(2), { position: { x: 0, z: -360 }, heading: 0, keepClear: WINERY_LOOP }),
    },
    {
      id: "viaduct",
      label: "Viaduct + train",
      view: [470, 25, -20, 560, 20, -150],
      build: () => buildRailwayViaduct(ctx(3), { path: viaPath, train: { period: 40, extend: { before: trackWest, after: [{ x: 705, z: -150, y: viaY }, { x: 800, z: -150, y: viaY }] } } }),
    },
    {
      id: "portal",
      label: "Tunnel portal",
      view: [690, 40, -130, 730, 35, -150],
      build: () => buildRailTunnelPortal(ctx(4), { position: { x: 730, z: -150 }, heading: -Math.PI / 2, deckY: viaY }),
    },
    {
      id: "track",
      label: "Disused track",
      view: [300, 20, -90, 330, 10, -140],
      build: () => buildRailTrack(ctx(5), { path: trackWest }),
    },
    {
      id: "cutting",
      label: "Track in cutting",
      view: [690, 40, -130, 730, 35, -150],
      build: () => buildRailTrack(ctx(9), { path: [{ x: 712, z: -150, y: viaY }, { x: 731, z: -150, y: viaY }], disused: false, poles: 0 }),
    },
    {
      id: "windfarm",
      label: "Wind farm",
      view: [0, 140, -650, 0, 210, -1350],
      build: () =>
        buildWindFarm(ctx(6), {
          ridge: [
            { x: -800, z: -1330 },
            { x: -300, z: -1370 },
            { x: 200, z: -1340 },
            { x: 800, z: -1360 },
          ],
          count: 11,
        }),
    },
    {
      id: "lava",
      label: "Lava field",
      view: [-380, 40, -160, -520, 10, -330],
      build: () =>
        buildLavaField(ctx(7), {
          polygon: [
            { x: -700, z: -200 },
            { x: -420, z: -230 },
            { x: -360, z: -420 },
            { x: -560, z: -520 },
            { x: -760, z: -400 },
          ],
        }),
    },
    {
      id: "springs",
      label: "Hot springs",
      view: [-215, 30, 185, -260, 12, 120],
      build: () => buildHotSprings(ctx(8), { position: { x: -260, z: 120 }, heading: 0.4 }),
    },
  ];
}
