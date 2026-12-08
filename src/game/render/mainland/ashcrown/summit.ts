import * as THREE from "three";
import { createRng } from "../../../core/math";
import { createFolk, type FolkSpec } from "../../event/folk";
import { CrowdAnim } from "../../event/people";
import { Item } from "../../event/person";
import { KitBaker, kitLod, meshStats, type Geo } from "../castle/common";
import { SignAtlas } from "../signage/atlas";
import { Mesher, signMaterials } from "../signage/mesher";
import type { KitBuild, SiteContext } from "../types";
import { cafePanel, komBanner, observatoryPanel, summitPlate } from "./boards";
import { sampleAsh, type AshPath } from "./path";
import { ASH, boulder, cairn, gantryFrame, observatory, puffGeo, railing, summitCafe, summitStone } from "./props";

/**
 * The top of Mount Ashcrown: the KOM gantry where the climb tops out, the
 * summit stone, the paved plaza with the Crater Café and its viewpoint
 * railing, fans at the line, the observatory on the north-west rim, and the
 * crater itself — a boulder-strewn rim, sulphur-stained floor and steam vents
 * (animated puffs, one instanced mesh).
 */

export type AshSummitSpec = {
  path: AshPath;
  /** Crater centre and rim radius (m). */
  crater: { x: number; z: number; rim: number };
  plaza: { x: number; z: number; r: number };
  observatory: { x: number; z: number; r: number };
  clearance: (x: number, z: number) => number;
};

const PUFFS_PER_VENT = 7;
const PUFF_LIFE = 7;

export function buildAshcrownSummit(ctx: SiteContext, spec: AshSummitSpec): KitBuild {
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
  const put = (g: Geo, x: number, y: number, z: number, yaw: number, scale = 1, layer: "solid" | "detail" = "solid") => {
    m4.compose(pv.set(x, y, z), q.setFromAxisAngle(UP, yaw), sc.setScalar(scale));
    baker.geo(g, m4, layer);
  };
  const { crater, plaza } = spec;

  // --- The line: gantry over the road at the summit -----------------------------------------
  const top = sampleAsh(P, P.summitS);
  const across = Math.atan2(top.tx, top.tz); // local +Z along the road
  const gW = top.half * 2 + 2.6;
  const gH = 5.4;
  put(gantryFrame(gW, gH), top.x, top.y - 0.15, top.z, across);
  // Summit stone just past the line, on the crater side of the road.
  const rx = -top.tz;
  const rz = top.tx;
  const craterSide = Math.sign((crater.x - top.x) * rx + (crater.z - top.z) * rz) || 1;
  const stoneAt = { x: top.x + rx * craterSide * (top.half + 4.5) + top.tx * 6, z: top.z + rz * craterSide * (top.half + 4.5) + top.tz * 6 };
  const stoneYaw = Math.atan2(-rx * craterSide, -rz * craterSide); // faces the road
  put(summitStone(), stoneAt.x, H(stoneAt.x, stoneAt.z) - 0.1, stoneAt.z, stoneYaw);

  // --- Plaza: paving, café, railing, cairns ----------------------------------------------------
  {
    const paving: number[] = [];
    const colours: number[] = [];
    const c = new THREE.Color();
    const C = 2;
    const R = plaza.r - 1;
    for (let gx = -R; gx < R; gx += C) {
      for (let gz = -R; gz < R; gz += C) {
        const x0 = plaza.x + gx;
        const z0 = plaza.z + gz;
        if (Math.hypot(gx + C / 2, gz + C / 2) > R) continue;
        if (spec.clearance(x0 + C / 2, z0 + C / 2) < 0.6) continue;
        const ys = [H(x0, z0), H(x0 + C, z0), H(x0 + C, z0 + C), H(x0, z0 + C)].map((y) => y + 0.06);
        c.set((Math.floor(gx / C) + Math.floor(gz / C)) % 2 ? "#b9b0a2" : "#c8bfb0");
        const v = [
          [x0, ys[0], z0],
          [x0, ys[3], z0 + C],
          [x0 + C, ys[2], z0 + C],
          [x0, ys[0], z0],
          [x0 + C, ys[2], z0 + C],
          [x0 + C, ys[1], z0],
        ];
        for (const p of v) {
          paving.push(p[0], p[1], p[2]);
          colours.push(c.r, c.g, c.b);
        }
      }
    }
    if (paving.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(paving, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
      g.computeVertexNormals();
      baker.geo(g, undefined, "solid", undefined, false);
    }
  }
  // Café on the far side of the plaza from the road, its terrace towards the road.
  const toRoad = { x: top.x - plaza.x, z: top.z - plaza.z };
  const tl = Math.hypot(toRoad.x, toRoad.z) || 1;
  toRoad.x /= tl;
  toRoad.z /= tl;
  const cafe = { x: plaza.x - toRoad.x * 7, z: plaza.z - toRoad.z * 7 };
  const cafeYaw = Math.atan2(toRoad.x, toRoad.z);
  const cafeY = H(cafe.x, cafe.z);
  put(summitCafe(), cafe.x, cafeY - 0.2, cafe.z, cafeYaw);
  // Viewpoint railing: the plaza's outer edge (away from the crater).
  {
    const out = Math.atan2(plaza.z - crater.z, plaza.x - crater.x);
    const pts: THREE.Vector3[] = [];
    for (let a = -1.1; a <= 1.1001; a += 0.1) {
      const x = plaza.x + Math.cos(out + a) * (plaza.r - 0.5);
      const z = plaza.z + Math.sin(out + a) * (plaza.r - 0.5);
      if (spec.clearance(x, z) < 1) {
        if (pts.length > 1) baker.geo(railing(pts.splice(0)), undefined, "detail");
        pts.length = 0;
        continue;
      }
      pts.push(new THREE.Vector3(x, H(x, z), z));
    }
    if (pts.length > 1) baker.geo(railing(pts), undefined, "detail");
    // A viewing telescope on a post at the middle of the railing.
    const tx = plaza.x + Math.cos(out) * (plaza.r - 2);
    const tz = plaza.z + Math.sin(out) * (plaza.r - 2);
    const scope = new THREE.CylinderGeometry(0.12, 0.16, 0.7, 8).rotateX(Math.PI / 2 - 0.2).translate(0, 1.35, 0);
    const post = new THREE.CylinderGeometry(0.06, 0.08, 1.3, 6).translate(0, 0.65, 0);
    for (const [g, col] of [
      [scope, "#2c5e8f"],
      [post, "#555b63"],
    ] as const) {
      paintGeo(g, col);
      put(g, tx, H(tx, tz), tz, Math.atan2(Math.cos(out), Math.sin(out)), 1, "detail");
    }
  }
  // Cairns round the plaza edge.
  for (let k = 0; k < 5; k += 1) {
    const a = rng() * Math.PI * 2;
    const x = plaza.x + Math.cos(a) * (plaza.r + 3 + rng() * 6);
    const z = plaza.z + Math.sin(a) * (plaza.r + 3 + rng() * 6);
    if (spec.clearance(x, z) < 2) continue;
    put(cairn(rng), x, H(x, z) - 0.05, z, rng() * 6, 1.2 + rng() * 0.5, "detail");
  }

  // --- Observatory --------------------------------------------------------------------------------
  const obs = spec.observatory;
  const obsYaw = Math.atan2(top.x - obs.x, top.z - obs.z);
  put(observatory(), obs.x, H(obs.x, obs.z) - 0.3, obs.z, obsYaw);

  // --- Crater: rim boulders, sulphur, vents --------------------------------------------------------
  const rocks = Array.from({ length: 8 }, (_, k) => boulder(rng, 0.7 + (k % 4) * 0.5));
  const vents: { x: number; y: number; z: number; s: number; ph: number }[] = [];
  {
    for (let k = 0; k < 150; k += 1) {
      const a = rng() * Math.PI * 2;
      const r = crater.rim * (0.86 + rng() * 0.22);
      const x = crater.x + Math.cos(a) * r;
      const z = crater.z + Math.sin(a) * r;
      if (spec.clearance(x, z) < 3) continue;
      if (Math.hypot(x - plaza.x, z - plaza.z) < plaza.r + 3 || Math.hypot(x - obs.x, z - obs.z) < obs.r + 4) continue;
      const big = rng() < 0.3;
      put(rocks[k % rocks.length].clone(), x, H(x, z) - 0.3, z, rng() * 6.3, big ? 1.6 + rng() * 1.6 : 0.7 + rng() * 0.6, big ? "solid" : "detail");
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
  }

  // --- Signs: KOM banner (both faces), summit plate, café board, observatory board -------------
  const elev = Math.round(top.y);
  const atlas = new SignAtlas([], [], [komBanner("ash:kom", "ASHCROWN", elev), summitPlate("ash:plate", elev), cafePanel("ash:cafe"), observatoryPanel("ash:obs")]);
  const mesher = new Mesher();
  const one = new THREE.Vector3(1, 1, 1);
  const frame = (x: number, y: number, z: number, yaw: number) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, yaw), one);
  {
    const bw = gW - 0.4;
    const bh = Math.min(1.4, bw / 6.4);
    for (const flip of [0, Math.PI]) {
      // Gantry's local X is across the road (built with yaw = across, +Z along); the banner faces along ±Z.
      mesher.anchor.set(top.x, top.y, top.z);
      const mm = frame(top.x, top.y - 0.15, top.z, across + flip);
      mesher.quad(mm, 0, gH + 0.75, 0.21, bw, bh, atlas.panel("ash:kom"), "#ffffff");
    }
    const sm = frame(stoneAt.x, H(stoneAt.x, stoneAt.z) - 0.1, stoneAt.z, stoneYaw);
    mesher.anchor.set(stoneAt.x, top.y, stoneAt.z);
    mesher.quad(sm, 0, 1.25, 0.36, 1.25, 1.5, atlas.panel("ash:plate"), "#ffffff");
    const cm = frame(cafe.x, cafeY - 0.2, cafe.z, cafeYaw);
    mesher.anchor.set(cafe.x, cafeY, cafe.z);
    mesher.solid(new THREE.BoxGeometry(5, 1.15, 0.1).translate(0, 3.1, 4.56), "#3b2a1f", cm);
    mesher.quad(cm, 0, 3.1, 4.62, 4.6, 1.0, atlas.panel("ash:cafe"), "#ffffff");
    // Observatory board on two posts in front of the dome.
    const om = frame(obs.x + Math.sin(obsYaw) * 9, H(obs.x + Math.sin(obsYaw) * 9, obs.z + Math.cos(obsYaw) * 9), obs.z + Math.cos(obsYaw) * 9, obsYaw);
    mesher.anchor.set(obs.x, top.y, obs.z);
    for (const sx of [-1.6, 1.6]) mesher.solid(new THREE.CylinderGeometry(0.07, 0.07, 2.2, 6).translate(sx, 1.1 - 0.2, -0.06), "#6b6f75", om);
    mesher.solid(new THREE.BoxGeometry(4.0, 0.9, 0.08).translate(0, 1.75, -0.08), "#e9e4d8", om);
    mesher.quad(om, 0, 1.75, -0.03, 3.85, 0.82, atlas.panel("ash:obs"), "#ffffff");
  }
  const signCam = new THREE.Vector3(0, 1e6, 0);
  const mats = signMaterials(atlas.texture, signCam, 1500, 600);
  const geos = mesher.build();
  const signSolid = new THREE.Mesh(geos.solid, mats.solid);
  signSolid.castShadow = true;
  const signPrint = new THREE.Mesh(geos.print, mats.print);
  signPrint.renderOrder = 1;
  root.add(signSolid, signPrint);

  // --- Fans at the line ---------------------------------------------------------------------------
  {
    const folk: FolkSpec[] = [];
    for (let k = 0; k < 26; k += 1) {
      const s = P.summitS + (rng() - 0.55) * 90;
      const S = sampleAsh(P, s);
      const side = rng() < 0.5 ? 1 : -1;
      const o = S.half + 1.6 + rng() * 2.4;
      const x = S.x - S.tz * side * o;
      const z = S.z + S.tx * side * o;
      if (spec.clearance(x, z) < 0.8) continue;
      const r = rng();
      const anim = r < 0.3 ? CrowdAnim.Clap : r < 0.5 ? CrowdAnim.Flag : r < 0.65 ? CrowdAnim.Cowbell : r < 0.85 ? CrowdAnim.Wave : CrowdAnim.Jump;
      const item = anim === CrowdAnim.Flag ? Item.Flag : anim === CrowdAnim.Cowbell ? Item.Cowbell : Item.None;
      folk.push({ x, y: H(x, z), z, yaw: Math.atan2(S.tz * side, -S.tx * side), anim, item });
    }
    // A few on the café terrace.
    for (let k = 0; k < 8; k += 1) {
      const lx = (rng() - 0.5) * 12;
      const lz = 6 + rng() * 4;
      const c = Math.cos(cafeYaw);
      const s = Math.sin(cafeYaw);
      const x = cafe.x + lx * c + lz * s;
      const z = cafe.z - lx * s + lz * c;
      folk.push({ x, y: cafeY + 0.1, z, yaw: cafeYaw + (rng() - 0.5) * 2, anim: rng() < 0.5 ? CrowdAnim.Idle : CrowdAnim.Wave });
    }
    if (folk.length) root.add(createFolk(folk, rng));
  }

  // --- Steam (instanced puffs, animated) -------------------------------------------------------------
  const puffMat = new THREE.MeshLambertMaterial({ color: "#f3f1ec", transparent: true, opacity: 0.42, depthWrite: false });
  const puffGeom = puffGeo();
  const puffs = new THREE.InstancedMesh(puffGeom, puffMat, Math.max(1, vents.length * PUFFS_PER_VENT));
  puffs.count = vents.length * PUFFS_PER_VENT;
  puffs.frustumCulled = false;
  puffs.renderOrder = 2;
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

  const built = baker.build("ashcrown-summit");
  root.add(built.root);
  const lod = kitLod(built, 700, 1e9);
  const stats = meshStats(root);
  const centre = new THREE.Vector3(crater.x, top.y, crater.z);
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

function paintGeo(g: THREE.BufferGeometry, hex: string) {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
}

/** An irregular flat blob draped on the ground (sulphur / ash stains). */
function stain(H: (x: number, z: number) => number, cx: number, cz: number, r: number, hex: string, rng: () => number): Geo {
  const N = 12;
  const radii = Array.from({ length: N }, () => r * (0.6 + rng() * 0.5));
  const pos: number[] = [];
  const cy = H(cx, cz) + 0.08;
  for (let k = 0; k < N; k += 1) {
    const a0 = (k / N) * Math.PI * 2;
    const a1 = ((k + 1) / N) * Math.PI * 2;
    const r0 = radii[k];
    const r1 = radii[(k + 1) % N];
    const x0 = cx + Math.cos(a0) * r0;
    const z0 = cz + Math.sin(a0) * r0;
    const x1 = cx + Math.cos(a1) * r1;
    const z1 = cz + Math.sin(a1) * r1;
    // Counter-clockwise seen from above: centre, p1, p0.
    pos.push(cx, cy, cz, x1, H(x1, z1) + 0.08, z1, x0, H(x0, z0) + 0.08, z0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) {
    for (let i = 0; i < pos.length; i += 9) {
      for (let c = 0; c < 3; c += 1) {
        const t = pos[i + 3 + c];
        pos[i + 3 + c] = pos[i + 6 + c];
        pos[i + 6 + c] = t;
      }
    }
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
  }
  paintGeo(g, hex);
  return g;
}
