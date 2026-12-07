import * as THREE from "three";
import {
  buildTrafficSchedule,
  samplePath,
  vehicleS,
  VEHICLE_TYPES,
  type PathSample,
  type VehicleType,
} from "../../world/traffic";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { glowMaterial, toonVertexColors } from "../toon";
import { box, colorize, cyl, hullGeometry, instancedOutlineMaterial, merge, sphere, taper, usePaintMask, type Part } from "./kit";

/**
 * Live traffic on the dual carriageway: cars, hatchbacks, vans, buses, trucks
 * and scooters. One InstancedMesh per body type + one for all wheels + one
 * for lamps (+ night headlight beams). Positions are a pure function of world
 * time (see `vehicleS`), so every client sees the same traffic.
 */

const GLASS = "#2c3b5a";
const TRIM = "#dfe3ea";
const DARK = "#2a2c34";

type Model = {
  geometry: THREE.BufferGeometry;
  width: number;
  length: number;
  lampY: number;
  /** [x, z, radius, width] */
  wheels: [number, number, number, number][];
  palette: string[];
};

const CAR_COLOURS = ["#e8473b", "#f2b632", "#3aa0e8", "#f6f4ee", "#5cc98a", "#f27f3d", "#ef7fb0", "#2f4f8f", "#9b6be0", "#cfd5de", "#30333f", "#29c4c9"];

function models(): Record<VehicleType, Model> {
  const car: Part[] = [
    box(1.8, 0.62, 4.3, 0, 0.64, 0, "#ffffff", 1),
    taper(1.72, 2.5, 1.42, 1.6, 0.6, 0, 0.94, -0.25, GLASS, 0, -0.1),
    box(1.46, 0.1, 1.66, 0, 1.58, -0.35, "#ffffff", 1),
    box(1.84, 0.24, 0.22, 0, 0.44, 2.17, TRIM),
    box(1.84, 0.24, 0.22, 0, 0.44, -2.17, TRIM),
    box(1.82, 0.1, 4.0, 0, 0.36, 0, DARK),
  ];
  const hatch: Part[] = [
    box(1.68, 0.66, 3.6, 0, 0.66, 0, "#ffffff", 1),
    taper(1.62, 2.5, 1.38, 1.9, 0.66, 0, 0.98, -0.3, GLASS, 0, -0.18),
    box(1.42, 0.12, 1.95, 0, 1.68, -0.48, "#ffffff", 1),
    box(1.72, 0.24, 0.2, 0, 0.44, 1.82, TRIM),
    box(1.72, 0.24, 0.2, 0, 0.44, -1.82, TRIM),
  ];
  const van: Part[] = [
    box(1.98, 1.75, 3.9, 0, 1.33, -0.55, "#ffffff", 1),
    taper(1.98, 1.25, 1.9, 0.7, 1.0, 0, 0.45, 1.97, "#ffffff", 1, -0.2),
    taper(1.9, 0.1, 1.86, 0.1, 0.72, 0, 1.45, 2.1, GLASS, 0, -0.32),
    box(2.0, 0.52, 1.0, 0, 1.78, 1.5, GLASS),
    box(2.02, 0.26, 5.1, 0, 0.42, -0.05, TRIM),
    box(2.0, 0.08, 3.9, 0, 2.24, -0.55, "#f6f6f6"),
  ];
  const bus: Part[] = [
    box(2.5, 2.55, 11.2, 0, 1.62, 0, "#ffffff", 1),
    box(2.54, 0.95, 10.2, 0, 2.15, 0.15, GLASS),
    box(2.3, 1.25, 0.08, 0, 2.0, 5.6, GLASS),
    box(2.52, 0.22, 11.24, 0, 1.15, 0, "#f6f6f6"),
    box(2.3, 0.28, 8.5, 0, 3.0, -0.6, "#f2f2f2"),
    box(1.6, 0.3, 0.06, 0, 2.85, 5.62, "#ffcf3d"),
  ];
  const truck: Part[] = [
    box(2.36, 1.9, 2.0, 0, 1.75, 4.05, "#ffffff", 1),
    box(2.38, 0.85, 0.08, 0, 2.15, 5.06, GLASS),
    taper(2.3, 1.6, 2.0, 1.2, 0.5, 0, 2.7, 3.95, "#ffffff", 1),
    box(2.5, 2.9, 7.7, 0, 2.3, -1.05, "#f3efe6"),
    box(2.53, 0.55, 7.72, 0, 1.55, -1.05, "#ffffff", 1),
    box(2.0, 0.4, 10.2, 0, 0.72, 0, DARK),
    box(2.4, 0.3, 0.2, 0, 0.7, 5.1, TRIM),
  ];
  const scooter: Part[] = [
    box(0.5, 0.42, 1.25, 0, 0.5, 0, "#ffffff", 1),
    taper(0.52, 0.3, 0.42, 0.2, 0.75, 0, 0.45, 0.55, "#ffffff", 1, 0.1),
    box(0.4, 0.14, 0.72, 0, 0.8, -0.25, DARK),
    cyl(0.03, 0.03, 0.5, 0, 1.1, 0.68, DARK, 5),
    box(0.62, 0.05, 0.05, 0, 1.33, 0.66, DARK),
    box(0.42, 0.62, 0.3, 0, 1.2, -0.22, "#3b5f9a"),
    box(0.16, 0.5, 0.16, 0.16, 0.65, 0.05, "#3b5f9a"),
    box(0.16, 0.5, 0.16, -0.16, 0.65, 0.05, "#3b5f9a"),
    box(0.1, 0.1, 0.55, 0.22, 1.32, 0.15, "#3b5f9a"),
    box(0.1, 0.1, 0.55, -0.22, 1.32, 0.15, "#3b5f9a"),
    sphere(0.2, 0, 1.68, -0.15, "#ffffff", 1),
    box(0.3, 0.1, 0.06, 0, 1.68, 0.05, GLASS),
  ];
  return {
    car: { geometry: merge(car), width: 1.8, length: 4.4, lampY: 0.72, wheels: quad(0.82, 1.38, -1.38, 0.36), palette: CAR_COLOURS },
    hatch: { geometry: merge(hatch), width: 1.7, length: 3.7, lampY: 0.75, wheels: quad(0.78, 1.15, -1.15, 0.35), palette: CAR_COLOURS },
    van: { geometry: merge(van), width: 2.0, length: 5.1, lampY: 0.8, wheels: quad(0.88, 1.75, -1.75, 0.4), palette: ["#f6f6f2", "#f6f6f2", "#e8473b", "#3aa0e8", "#f2b632", "#5cc98a"] },
    bus: { geometry: merge(bus), width: 2.5, length: 11.3, lampY: 0.85, wheels: quad(1.08, 3.6, -3.3, 0.52), palette: ["#f2c12e", "#2fb3a8", "#e8473b", "#3a7fe0"] },
    truck: {
      geometry: merge(truck),
      width: 2.5,
      length: 10.3,
      lampY: 0.9,
      wheels: [...quad(1.05, 4.0, -2.7, 0.52), ...quad(1.05, -4.0, -4.0, 0.52).slice(0, 2)],
      palette: ["#e8473b", "#3a7fe0", "#2fa860", "#f27f3d", "#7c4fd6", "#f2c12e"],
    },
    scooter: {
      geometry: merge(scooter),
      width: 0.5,
      length: 1.6,
      lampY: 0.85,
      wheels: [
        [0, 0.62, 0.26, 0.14],
        [0, -0.6, 0.26, 0.14],
      ],
      palette: ["#e8473b", "#f2b632", "#3aa0e8", "#5cc98a", "#ef7fb0", "#f6f4ee"],
    },
  };
}

function quad(x: number, zf: number, zr: number, r: number): [number, number, number, number][] {
  const w = r * 0.62;
  return [
    [x, zf, r, w],
    [-x, zf, r, w],
    [x, zr, r, w],
    [-x, zr, r, w],
  ];
}

function wheelGeometry() {
  const tyre = new THREE.CylinderGeometry(1, 1, 1, 12);
  tyre.rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.55, 0.55, 1.06, 6);
  hub.rotateZ(Math.PI / 2);
  return merge([colorize(tyre, "#24252c"), colorize(hub, "#c9cfd8")]);
}

function lampGeometry() {
  // Normalised: x scaled by vehicle width, z by length. Quads 0.16 m tall.
  const parts: Part[] = [];
  for (const s of [-1, 1]) {
    const head = new THREE.PlaneGeometry(0.22, 0.18);
    head.translate(s * 0.34, 0, 0.505);
    parts.push(colorize(head, "#fff6d6"));
    const tail = new THREE.PlaneGeometry(0.2, 0.16);
    tail.rotateY(Math.PI);
    tail.translate(s * 0.36, 0, -0.505);
    parts.push(colorize(tail, "#ff3030"));
  }
  return merge(parts);
}

function beamGeometry() {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array([-0.8, 0, 0, 0.8, 0, 0, -3.2, 0, 14, 3.2, 0, 14]);
  const col = new Float32Array([1, 0.95, 0.8, 0.85, 1, 0.95, 0.8, 0.85, 1, 0.95, 0.8, 0, 1, 0.95, 0.8, 0]);
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 4));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  return g;
}

const VIEW_DISTANCE = 850;

export function createVehicleSystem(init: SystemInit): WorldSystem | null {
  const net = init.world.traffic;
  if (!net) return null;
  const sched = buildTrafficSchedule(net);
  const hw = net.highway;
  const L = hw.length;
  const M = models();
  const root = new THREE.Group();
  root.name = "traffic-vehicles";

  const bodyMat = usePaintMask(toonVertexColors({ thickness: 0 }));
  const hullMat = instancedOutlineMaterial(0.045);
  const hulls = {} as Record<VehicleType, THREE.InstancedMesh>;
  const bodies = {} as Record<VehicleType, THREE.InstancedMesh>;
  let wheelCap = 0;
  let total = 0;
  for (const type of VEHICLE_TYPES) {
    const n = Math.max(1, sched.vehicles.filter((v) => v.type === type).length);
    total += n;
    wheelCap += n * M[type].wheels.length;
    const mesh = new THREE.InstancedMesh(M[type].geometry, bodyMat, n);
    mesh.name = `traffic-${type}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    // Allocate instanceColor up-front.
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    bodies[type] = mesh;
    root.add(mesh);
    const hull = new THREE.InstancedMesh(hullGeometry(M[type].geometry), hullMat, n);
    hull.instanceMatrix = mesh.instanceMatrix; // share the same buffer
    hull.frustumCulled = false;
    hull.count = 0;
    hulls[type] = hull;
    root.add(hull);
  }
  const wheels = new THREE.InstancedMesh(wheelGeometry(), toonVertexColors({ thickness: 0 }), wheelCap);
  wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wheels.frustumCulled = false;
  wheels.count = 0;
  root.add(wheels);

  const lampMat = glowMaterial("#ffffff");
  lampMat.vertexColors = true;
  lampMat.side = THREE.DoubleSide;
  lampMat.toneMapped = false;
  const lamps = new THREE.InstancedMesh(lampGeometry(), lampMat, total);
  lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  lamps.frustumCulled = false;
  lamps.count = 0;
  root.add(lamps);

  const beamMat = glowMaterial("#ffffff");
  beamMat.vertexColors = true;
  beamMat.transparent = true;
  beamMat.depthWrite = false;
  beamMat.blending = THREE.AdditiveBlending;
  const beams = new THREE.InstancedMesh(beamGeometry(), beamMat, total);
  beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  beams.frustumCulled = false;
  beams.count = 0;
  beams.renderOrder = 2;
  root.add(beams);

  // Per-vehicle constant colour.
  const colours = sched.vehicles.map((v) => new THREE.Color(M[v.type].palette[v.colour % M[v.type].palette.length]));

  // Hidden inside the tunnels beyond the dark end caps.
  const sMin = net.portals[0].pathS - 55;
  const sMax = net.portals[1].pathS + 55;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < hw.count; i += 1) {
    minX = Math.min(minX, hw.xs[i]);
    maxX = Math.max(maxX, hw.xs[i]);
    minZ = Math.min(minZ, hw.zs[i]);
    maxZ = Math.max(maxZ, hw.zs[i]);
  }

  const counts = new Int32Array(VEHICLE_TYPES.length);
  const typeIndex = sched.vehicles.map((v) => VEHICLE_TYPES.indexOf(v.type));
  const smp: PathSample = { x: 0, y: 0, z: 0, tx: 0, tz: 1, grade: 0 };
  const vm = new THREE.Matrix4();
  const tm = new THREE.Matrix4();
  const wm = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler(0, 0, 0, "YXZ");
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const lampColor = new THREE.Color();

  return {
    name: "traffic-vehicles",
    object: root,
    update(ctx: FrameContext) {
      const cam = ctx.cameraPosition;
      const dx = Math.max(minX - cam.x, 0, cam.x - maxX);
      const dz = Math.max(minZ - cam.z, 0, cam.z - maxZ);
      const far = Math.hypot(dx, dz) > VIEW_DISTANCE;
      root.visible = !far;
      if (far) return;
      const night = 1 - ctx.env.daylight;
      counts.fill(0);
      let wc = 0;
      let lc = 0;
      for (let k = 0; k < sched.vehicles.length; k += 1) {
        const v = sched.vehicles[k];
        const s = vehicleS(sched, v, ctx.time);
        if (s < sMin || s > sMax || s < 0 || s > L) continue;
        const lane = sched.lanes[v.lane];
        samplePath(hw, s, smp);
        const x = smp.x - smp.tz * lane.offset;
        const z = smp.z + smp.tx * lane.offset;
        const ddx = x - cam.x;
        const ddz = z - cam.z;
        if (ddx * ddx + ddz * ddz > VIEW_DISTANCE * VIEW_DISTANCE) continue;
        const model = M[v.type];
        const yaw = Math.atan2(smp.tx * lane.dir, smp.tz * lane.dir);
        const pitch = -Math.atan(smp.grade * lane.dir);
        // tiny body bounce
        const bob = Math.sin(ctx.time * 9 + k) * 0.015;
        e.set(pitch, yaw, 0);
        q.setFromEuler(e);
        p.set(x, smp.y + 0.06 + bob, z);
        vm.compose(p, q, one);
        const mesh = bodies[v.type];
        const idx = counts[typeIndex[k]]++;
        mesh.setMatrixAt(idx, vm);
        mesh.setColorAt(idx, colours[k]);

        const spin = ((ctx.time * lane.speed) / model.wheels[0][2]) % (Math.PI * 2);
        for (let wi = 0; wi < model.wheels.length; wi += 1) {
          const wh = model.wheels[wi];
          const wx = wh[0];
          const wz = wh[1];
          const r = wh[2];
          const w = wh[3];
          tm.makeRotationX(spin);
          sc.set(w, r, r);
          wm.makeScale(sc.x, sc.y, sc.z);
          tm.multiply(wm);
          tm.setPosition(wx, r - bob, wz);
          wm.multiplyMatrices(vm, tm);
          wheels.setMatrixAt(wc++, wm);
        }
        tm.makeScale(model.width, 1, model.length);
        tm.setPosition(0, model.lampY, 0);
        wm.multiplyMatrices(vm, tm);
        lamps.setMatrixAt(lc, wm);
        if (night > 0.25) {
          tm.makeTranslation(0, 0.05 - bob, model.length / 2);
          wm.multiplyMatrices(vm, tm);
          beams.setMatrixAt(lc, wm);
        }
        lc += 1;
      }
      for (let ti = 0; ti < VEHICLE_TYPES.length; ti += 1) {
        const t = VEHICLE_TYPES[ti];
        const mesh = bodies[t];
        mesh.count = counts[ti];
        hulls[t].count = counts[ti];
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      wheels.count = wc;
      wheels.instanceMatrix.needsUpdate = true;
      lamps.count = lc;
      lamps.instanceMatrix.needsUpdate = true;
      // Lamps: pale lenses by day, glowing at night.
      const glow = 0.85 + night * 1.6;
      lampColor.setRGB(glow, glow, glow);
      lampMat.color.copy(lampColor);
      beams.visible = night > 0.25;
      beams.count = night > 0.25 ? lc : 0;
      beams.instanceMatrix.needsUpdate = true;
      beamMat.opacity = Math.min(1, (night - 0.25) * 1.2);
    },
    dispose() {
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    },
  };
}
