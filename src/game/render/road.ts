import * as THREE from "three";
import type { Route } from "../core/route";
import { ROAD_WIDTH } from "../world/island";
import { PALETTE } from "./palette";
import { createCheckerTexture, createRoadTexture } from "./textures";
import { setOutline, toonGradient } from "./toon";

const ROAD_LIFT = 0.06;
const SHOULDER = 1.4;
const TEXTURE_LENGTH = 9; // metres of road per texture repeat

/** Tarmac ribbon plus sloped gravel shoulders that tuck into the terrain. */
export function createRoad(route: Route, anisotropy: number) {
  const n = route.count;
  const half = ROAD_WIDTH / 2;

  // Tarmac: 2 vertices per sample, one extra ring to close the loop with continuous UVs.
  const rings = n + 1;
  const roadPos = new Float32Array(rings * 2 * 3);
  const roadUv = new Float32Array(rings * 2 * 2);
  // Shoulders: 4 vertices per sample (outer-left, inner-left, inner-right, outer-right).
  const shPos = new Float32Array(rings * 4 * 3);

  for (let r = 0; r < rings; r += 1) {
    const i = r % n;
    const x = route.xs[i];
    const z = route.zs[i];
    const y = route.elevations[i];
    // right-hand normal of travel direction
    const rx = -route.tzs[i];
    const rz = route.txs[i];
    const v = (r * route.step) / TEXTURE_LENGTH;

    roadPos.set([x - rx * half, y + ROAD_LIFT, z - rz * half, x + rx * half, y + ROAD_LIFT, z + rz * half], r * 6);
    roadUv.set([0, v, 1, v], r * 4);

    const o = half + SHOULDER;
    shPos.set(
      [
        x - rx * o, y - 0.45, z - rz * o,
        x - rx * half, y + ROAD_LIFT - 0.01, z - rz * half,
        x + rx * half, y + ROAD_LIFT - 0.01, z + rz * half,
        x + rx * o, y - 0.45, z + rz * o,
      ],
      r * 12
    );
  }

  const roadIdx: number[] = [];
  const shIdx: number[] = [];
  for (let r = 0; r < n; r += 1) {
    const a = r * 2;
    const b = (r + 1) * 2;
    roadIdx.push(a, a + 1, b, a + 1, b + 1, b);
    const s = r * 4;
    const t = (r + 1) * 4;
    shIdx.push(s, s + 1, t, s + 1, t + 1, t); // left shoulder
    shIdx.push(s + 2, s + 3, t + 2, s + 3, t + 3, t + 2); // right shoulder
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute("position", new THREE.BufferAttribute(roadPos, 3));
  roadGeo.setAttribute("uv", new THREE.BufferAttribute(roadUv, 2));
  roadGeo.setIndex(roadIdx);
  roadGeo.computeVertexNormals();
  const roadMat = new THREE.MeshToonMaterial({
    gradientMap: toonGradient(),
    map: createRoadTexture(anisotropy),
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  setOutline(roadMat, { thickness: 0 });
  roadMat.userData.wetSurface = true; // atmosphere: wet-road sheen when raining
  roadMat.userData.nightLit = true; // night: lamp / headlight pools (render/night)
  const road = new THREE.Mesh(roadGeo, roadMat);
  road.receiveShadow = true;

  const shGeo = new THREE.BufferGeometry();
  shGeo.setAttribute("position", new THREE.BufferAttribute(shPos, 3));
  shGeo.setIndex(shIdx);
  shGeo.computeVertexNormals();
  const shoulders = new THREE.Mesh(
    shGeo,
    setOutline(new THREE.MeshToonMaterial({ color: PALETTE.gravel, side: THREE.DoubleSide, gradientMap: toonGradient() }), { thickness: 0 })
  );
  shoulders.receiveShadow = true;
  (shoulders.material as THREE.Material).userData.nightLit = true;

  const group = new THREE.Group();
  group.add(road, shoulders);
  return group;
}

/** A painted checkered line across the road at `distance`. */
export function createRoadLine(route: Route, distance: number) {
  const s = route.sample(distance);
  const geo = new THREE.PlaneGeometry(ROAD_WIDTH, 1.2);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshToonMaterial({
      gradientMap: toonGradient(),
      map: createCheckerTexture(),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    })
  );
  setOutline(mesh.material as THREE.Material, { thickness: 0 });
  mesh.position.set(s.x, s.y + 0.08, s.z);
  mesh.rotation.y = Math.atan2(s.tx, s.tz);
  mesh.receiveShadow = true;
  return mesh;
}

// ---------------------------------------------------------------------------
// Live public roads (world/traffic.ts): dual carriageway, slip roads, farm track
// ---------------------------------------------------------------------------

export type CorridorStyle = "highway" | "ramp" | "track";

const corridorTextures = new Map<CorridorStyle, THREE.CanvasTexture>();

/** Lane-marked asphalt (U across the full paved width, V along). */
function corridorTexture(style: CorridorStyle, width: number, anisotropy: number) {
  const cached = corridorTextures.get(style);
  if (cached) return cached;
  const W = 512;
  const H = 512;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const px = W / width; // pixels per metre across
  const rng = (() => {
    let a = style.length * 9301 + 49297;
    return () => ((a = (a * 9301 + 49297) % 233280) / 233280);
  })();
  const line = (centre: number, w: number, dash?: [number, number], color = "#ffffff") => {
    g.fillStyle = color;
    const x = W / 2 + centre * px - (w * px) / 2;
    if (!dash) g.fillRect(x, 0, w * px, H);
    else g.fillRect(x, 0, w * px, (H * dash[0]) / (dash[0] + dash[1]));
  };
  if (style === "track") {
    g.fillStyle = "#cbb486";
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 900; i += 1) {
      g.fillStyle = rng() > 0.5 ? "rgba(150,120,80,0.35)" : "rgba(240,225,180,0.35)";
      g.fillRect(rng() * W, rng() * H, 4, 4);
    }
    g.fillStyle = "rgba(120,95,60,0.35)";
    for (const o of [-0.85, 0.85]) g.fillRect(W / 2 + o * px - 0.3 * px, 0, 0.6 * px, H);
    g.fillStyle = "#8fcf55";
    g.fillRect(W / 2 - 0.35 * px, 0, 0.7 * px, H);
  } else {
    g.fillStyle = style === "highway" ? "#4f5566" : "#5a6070";
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 1600; i += 1) {
      const v = 70 + rng() * 40;
      g.fillStyle = `rgba(${v},${v + 4},${v + 14},0.35)`;
      g.fillRect(rng() * W, rng() * H, 2, 2);
    }
    const half = width / 2;
    if (style === "highway") {
      // Median strip (under the concrete barrier) + solid inner edge lines.
      g.fillStyle = "#6c7282";
      g.fillRect(W / 2 - 0.6 * px, 0, 1.2 * px, H);
      for (const s of [-1, 1]) {
        line(s * 0.75, 0.15);
        line(s * (0.8 + 3.5), 0.15, [4, 8]);
        line(s * (0.8 + 7.0), 0.2);
        // tyre polish in each lane
        g.fillStyle = "rgba(35,38,50,0.16)";
        for (const l of [0.8 + 1.75, 0.8 + 5.25]) for (const w of [-0.8, 0.8]) g.fillRect(W / 2 + (s * l + w) * px - 0.35 * px, 0, 0.7 * px, H);
      }
    } else {
      for (const s of [-1, 1]) line(s * (half - 0.45), 0.18);
      // Event closure: red/white hatching along the slip road centre.
      line(0, 0.15, [3, 3], "#ffffff");
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  corridorTextures.set(style, tex);
  return tex;
}

type CorridorLike = {
  count: number;
  closed: boolean;
  xs: Float32Array;
  zs: Float32Array;
  ys: Float32Array;
  txs: Float32Array;
  tzs: Float32Array;
  half: number;
};

/**
 * Ribbon for a live road. Looks distinct from the race route: lane dashes and
 * white edge lines on darker asphalt (highway), edge-lined slip roads, or a
 * dirt farm track with a grass crown.
 */
export function createCorridorRoad(path: CorridorLike, style: CorridorStyle, anisotropy = 4, step = 2) {
  const n = path.count;
  const rings = path.closed ? n + 1 : n;
  const half = path.half;
  const lift = style === "track" ? 0.08 : ROAD_LIFT;
  const repeat = style === "highway" ? 12 : style === "ramp" ? 6 : 10;
  const pos = new Float32Array(rings * 2 * 3);
  const uv = new Float32Array(rings * 2 * 2);
  const sh = new Float32Array(rings * 4 * 3);
  const o = half + (style === "track" ? 0.6 : SHOULDER);
  const drop = style === "track" ? 0.25 : 0.5;
  for (let r = 0; r < rings; r += 1) {
    const i = r % n;
    const x = path.xs[i];
    const z = path.zs[i];
    const y = path.ys[i] + lift;
    const rx = -path.tzs[i];
    const rz = path.txs[i];
    pos.set([x - rx * half, y, z - rz * half, x + rx * half, y, z + rz * half], r * 6);
    const v = (r * step) / repeat;
    uv.set([0, v, 1, v], r * 4);
    sh.set(
      [
        x - rx * o, y - drop, z - rz * o,
        x - rx * half, y - 0.01, z - rz * half,
        x + rx * half, y - 0.01, z + rz * half,
        x + rx * o, y - drop, z + rz * o,
      ],
      r * 12
    );
  }
  const idx: number[] = [];
  const shIdx: number[] = [];
  for (let r = 0; r < rings - 1; r += 1) {
    const a = r * 2;
    const b = (r + 1) * 2;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
    const s = r * 4;
    const t = (r + 1) * 4;
    shIdx.push(s, s + 1, t, s + 1, t + 1, t, s + 2, s + 3, t + 2, s + 3, t + 3, t + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshToonMaterial({
    gradientMap: toonGradient(),
    map: corridorTexture(style, half * 2, anisotropy),
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  setOutline(mat, { thickness: 0 });
  const road = new THREE.Mesh(geo, mat);
  road.receiveShadow = true;

  const shGeo = new THREE.BufferGeometry();
  shGeo.setAttribute("position", new THREE.BufferAttribute(sh, 3));
  shGeo.setIndex(shIdx);
  shGeo.computeVertexNormals();
  const shoulders = new THREE.Mesh(
    shGeo,
    setOutline(
      new THREE.MeshToonMaterial({
        color: style === "track" ? "#b8a06e" : PALETTE.gravel,
        side: THREE.DoubleSide,
        gradientMap: toonGradient(),
      }),
      { thickness: 0 }
    )
  );
  shoulders.receiveShadow = true;
  (shoulders.material as THREE.Material).userData.nightLit = true;
  const group = new THREE.Group();
  group.name = `corridor:${style}`;
  group.add(road, shoulders);
  return group;
}
