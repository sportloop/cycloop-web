import * as THREE from "three";
import { paint, type Geo } from "../../props/countryside-geo";
import { glowMaterial, toonVertexColors } from "../../toon";
import type { KitBuild, PathXZ, SiteContext } from "../types";
import { cumulative, finish, mergeVC, nightness, rngFor, samplePath } from "./common";

/**
 * Wind farm along a ridge: big white three-blade turbines. Towers + nacelles
 * are one static InstancedMesh; rotors are two InstancedMeshes (detailed
 * near, flat silhouette far) re-assigned per frame by distance; red
 * aviation lights blink (one instanced glow mesh, bright at night).
 * 4 draw calls.
 */
export type WindFarmSpec = {
  ridge: PathXZ;
  count: number;
  /** Hub height (m). Default 78. */
  hubHeight?: number;
  /** Blade length (m). Default 38. */
  rotorRadius?: number;
  /** Direction the rotors face (radians, 0 = +z). Default: facing across the ridge. */
  facing?: number;
  /** Rotor revolutions per minute. Default 14. */
  rpm?: number;
  /** Detailed rotor within this distance (m). Default 900. */
  lodDistance?: number;
  /** Explicit turbine bases (world XZ); overrides `count` spacing along the ridge. */
  positions?: ReadonlyArray<{ x: number; z: number }>;
};

function towerGeometry(hub: number): Geo {
  const P: Geo[] = [];
  const tower = new THREE.CylinderGeometry(1.25, 2.4, hub, 16, 6);
  tower.translate(0, hub / 2, 0);
  P.push(paint(tower, "#f3f5f7"));
  // Base plinth + door + green bands.
  P.push(paint(new THREE.CylinderGeometry(3.4, 3.6, 1.2, 16).translate(0, 0.2, 0), "#c9c4ba"));
  P.push(paint(new THREE.CylinderGeometry(2.43, 2.43, 2.2, 16, 1, true).translate(0, 1.9, 0), "#6fae5a"));
  P.push(paint(new THREE.BoxGeometry(1.0, 2.1, 0.3).translate(0, 1.8, 2.3), "#8b96a3"));
  // Nacelle (along +z = facing), hub-side at +z.
  const nac = new THREE.BoxGeometry(3.4, 3.4, 10, 1, 1, 1);
  nac.translate(0, hub + 0.4, -1.8);
  P.push(paint(nac, "#eef1f4"));
  P.push(paint(new THREE.CylinderGeometry(1.7, 1.7, 0.4, 12).rotateX(Math.PI / 2).translate(0, hub + 0.4, -6.9), "#dfe3e8"));
  P.push(paint(new THREE.BoxGeometry(3.5, 0.5, 6).translate(0, hub + 2.3, -2.5), "#e5e9ee"));
  return mergeVC(P);
}

function rotorGeometry(R: number, detailed: boolean): Geo {
  const P: Geo[] = [];
  // Spinner (nose cone) pointing +z.
  if (detailed) {
    const sp = new THREE.SphereGeometry(1.9, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    sp.scale(1, 1.5, 1).rotateX(Math.PI / 2);
    P.push(paint(sp, "#f7f8fa"));
  } else {
    P.push(paint(new THREE.ConeGeometry(1.9, 2.6, 6).rotateX(Math.PI / 2).translate(0, 0, 1.3), "#f7f8fa"));
  }
  for (let b = 0; b < 3; b++) {
    const a = (b / 3) * Math.PI * 2;
    let blade: THREE.BufferGeometry;
    if (detailed) {
      // Tapered, slightly twisted airfoil-ish blade along +y.
      const s = new THREE.Shape();
      const prof: [number, number][] = [
        [0, 0.9], [0.12, 1.9], [0.3, 1.6], [0.55, 1.15], [0.8, 0.75], [1, 0.25],
      ];
      s.moveTo(-0.45, 0);
      for (const [t, w] of prof) s.lineTo(-w * 0.35, t * R);
      for (const [t, w] of [...prof].reverse()) s.lineTo(w * 0.65, t * R);
      s.lineTo(0.45, 0);
      s.closePath();
      blade = new THREE.ExtrudeGeometry(s, { depth: 0.35, bevelEnabled: false });
      blade.translate(0, 0, -0.17);
      const pos = blade.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const t = pos.getY(i) / R;
        const tw = (1 - t) * 0.35;
        const x = pos.getX(i);
        const z = pos.getZ(i);
        pos.setX(i, x * Math.cos(tw) - z * Math.sin(tw));
        pos.setZ(i, x * Math.sin(tw) + z * Math.cos(tw));
      }
      blade.computeVertexNormals();
    } else {
      const pos = [-0.6, 0, 0, 0.9, 0, 0, 0.1, R, 0, -0.6, 0, 0, 0.1, R, 0, 0.9, 0, 0];
      blade = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      blade.computeVertexNormals();
    }
    // Red tip band (detailed only via vertex colour by height).
    const g = paint(blade, "#f3f5f7");
    const p = g.attributes.position;
    const c = g.attributes.color;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > R * 0.88) c.setXYZ(i, 0.85, 0.2, 0.18);
    g.translate(0, 1.2, 0.3);
    g.rotateZ(a);
    P.push(g);
  }
  return mergeVC(P);
}

export function buildWindFarm(ctx: SiteContext, spec: WindFarmSpec): KitBuild {
  const rng = rngFor(ctx.seed, 61);
  const hub = spec.hubHeight ?? 78;
  const R = spec.rotorRadius ?? 38;
  const rpm = spec.rpm ?? 14;
  const lod = spec.lodDistance ?? 900;
  const root = new THREE.Group();
  root.name = "wind-farm";
  const cum = cumulative(spec.ridge);
  const total = cum[cum.length - 1];
  const n = spec.positions?.length || Math.max(1, spec.count);
  const sites: { x: number; y: number; z: number; yaw: number; phase: number; speed: number }[] = [];
  for (let i = 0; i < n; i++) {
    const s = n === 1 ? total / 2 : (i / (n - 1)) * total * 0.94 + total * 0.03 + (rng() - 0.5) * (total / n) * 0.25;
    const q = samplePath(spec.ridge, s, cum);
    const fixed = spec.positions?.[i];
    if (fixed) {
      q.x = fixed.x;
      q.z = fixed.z;
    }
    // Face across the ridge (perpendicular to it) unless told otherwise; all turbines face the same way.
    const ridgeYaw = Math.atan2(q.tx, q.tz) - Math.PI / 2;
    sites.push({ x: q.x, y: ctx.heightAt(q.x, q.z) - 0.4, z: q.z, yaw: spec.facing ?? ridgeYaw, phase: rng() * Math.PI * 2, speed: 0.9 + rng() * 0.2 });
  }
  if (spec.facing === undefined) {
    // Same facing for the whole farm (wind direction), from the ridge's overall direction.
    const a = spec.ridge[0];
    const b = spec.ridge[spec.ridge.length - 1];
    const yaw = Math.atan2(b.x - a.x, b.z - a.z) - Math.PI / 2;
    for (const s of sites) s.yaw = yaw;
  }

  const mat = toonVertexColors();
  const towers = new THREE.InstancedMesh(towerGeometry(hub), mat, n);
  const rotHi = new THREE.InstancedMesh(rotorGeometry(R, true), mat, n);
  const rotLo = new THREE.InstancedMesh(rotorGeometry(R, false), toonVertexColors({ thickness: 0.002 }), n);
  const lightMat = glowMaterial("#ff2a1f");
  const lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.55, 8, 6), lightMat, n * 2);
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const m = new THREE.Matrix4();
  sites.forEach((s, i) => {
    q.setFromAxisAngle(up, s.yaw);
    towers.setMatrixAt(i, m.compose(new THREE.Vector3(s.x, s.y, s.z), q, one));
  });
  towers.castShadow = true;
  towers.receiveShadow = true;
  towers.computeBoundingSphere();
  for (const r of [rotHi, rotLo]) {
    r.castShadow = true;
    r.frustumCulled = false;
  }
  lights.frustumCulled = false;
  towers.name = "wind-towers";
  rotHi.name = "wind-rotors";
  rotLo.name = "wind-rotors-lo";
  lights.name = "wind-aviation-lights";
  root.add(towers, rotHi, rotLo, lights);

  const hubPos = (s: (typeof sites)[number], out: THREE.Vector3) => out.set(s.x, s.y + hub + 0.4, s.z).addScaledVector(new THREE.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw)), 3.9);
  const hp = new THREE.Vector3();
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const sc = new THREE.Vector3();
  const update = (time: number, camera: THREE.Vector3) => {
    let hi = 0;
    let lo = 0;
    const night = nightness();
    // Synchronised aviation blink (as on real farms): 1 s on, 1 s off.
    const blink = Math.floor(time) % 2 === 0 ? 1 : 0;
    sites.forEach((s, i) => {
      hubPos(s, hp);
      qa.setFromAxisAngle(up, s.yaw);
      qb.setFromAxisAngle(zAxis, -(time * (rpm / 60) * Math.PI * 2 * s.speed + s.phase));
      qa.multiply(qb);
      m.compose(hp, qa, one);
      if (hp.distanceTo(camera) < lod) rotHi.setMatrixAt(hi++, m);
      else rotLo.setMatrixAt(lo++, m);
      // Lights: nacelle roof + mid-tower; larger at night so they read from far.
      const k = blink * (0.5 + 2.2 * night);
      sc.setScalar(Math.max(0.0001, k * (1 + hp.distanceTo(camera) / 600)));
      lights.setMatrixAt(i * 2, m.compose(new THREE.Vector3(s.x, s.y + hub + 2.9, s.z), q.identity(), sc));
      sc.multiplyScalar(0.7);
      lights.setMatrixAt(i * 2 + 1, m.compose(new THREE.Vector3(s.x, s.y + hub * 0.5, s.z), q.identity(), night > 0.2 ? sc : sc.setScalar(0.0001)));
    });
    rotHi.count = hi;
    rotLo.count = lo;
    rotHi.instanceMatrix.needsUpdate = true;
    rotLo.instanceMatrix.needsUpdate = true;
    lights.instanceMatrix.needsUpdate = true;
  };
  update(0, new THREE.Vector3(Infinity, 0, 0));
  const build = finish(root, update, [mat, rotLo.material as THREE.Material, lightMat]);
  return build;
}
