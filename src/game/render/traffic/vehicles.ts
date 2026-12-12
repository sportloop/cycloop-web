import * as THREE from "three";
import {
  buildTrafficSchedule,
  samplePath,
  vehicleS,
  type PathSample,
  type VehicleType,
} from "../../world/traffic";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { glowMaterial, toonVertexColors } from "../toon";
import { carModel, unitWheelGeometry, type CarKind } from "../props/cars";
import { box, colorize, cyl, hullGeometry, instancedOutlineMaterial, merge, sphere, taper, usePaintMask, type Part } from "./kit";

/**
 * Live traffic on the dual carriageway: saloons, estates, SUVs, pickups,
 * hatchbacks, city cars, vans, campervans (the shared models,
 * render/props/cars.ts), buses, trucks and scooters. Per body model an
 * InstancedMesh + its ink hull + its lamp lenses (all three sharing one
 * instance buffer); one for all wheels (+ night headlight beams). Positions are a pure function of world
 * time (see `vehicleS`), so every client sees the same traffic.
 */

const GLASS = "#2c3b5a";
const TRIM = "#dfe3ea";
const DARK = "#2a2c34";

type Model = {
  geometry: THREE.BufferGeometry;
  width: number;
  length: number;
  /** Lamp lenses (absolute, local): head / tail centres [x (±), y, z]. */
  head: [number, number, number];
  tail: [number, number, number];
  /** [x, z, radius, width] */
  wheels: [number, number, number, number][];
  palette: string[];
};

const CAR_COLOURS = ["#e8473b", "#f2b632", "#3aa0e8", "#f6f4ee", "#5cc98a", "#f27f3d", "#ef7fb0", "#2f4f8f", "#9b6be0", "#cfd5de", "#30333f", "#29c4c9"];
const VAN_COLOURS = ["#f6f6f2", "#f6f6f2", "#e8473b", "#3aa0e8", "#f2b632", "#5cc98a"];

/**
 * Body models per schedule type. Cars, hatches and vans come in several
 * shapes (the shared parked-car models, render/props/cars.ts), picked per
 * vehicle (`variantOf`) so the schedule — and every client's traffic — is
 * unchanged.
 */
const VARIANTS: Record<VehicleType, string[]> = {
  car: ["car", "estate", "suv", "car", "pickup", "estate"],
  hatch: ["hatch", "cinquecento", "hatch"],
  van: ["van", "campervan", "van"],
  bus: ["bus"],
  truck: ["truck"],
  scooter: ["scooter"],
};
const variantOf = (v: { type: VehicleType; colour: number }) => {
  const list = VARIANTS[v.type];
  return list[Math.floor(v.colour / 7) % list.length];
};

function shared(kind: CarKind, palette: string[]): Model {
  const m = carModel(kind);
  return { geometry: m.geometry, width: m.width, length: m.length, head: m.head, tail: m.tail, wheels: m.wheels, palette };
}

function models(): Record<string, Model> {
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
  // Lamps at the old normalised spots (±0.34 W, lampY, ±0.505 L).
  const lamps = (w: number, l: number, y: number) => ({ head: [0.34 * w, y, 0.505 * l] as [number, number, number], tail: [0.36 * w, y, -0.505 * l] as [number, number, number] });
  return {
    car: shared("car", CAR_COLOURS),
    estate: shared("estate", CAR_COLOURS),
    suv: shared("suv", CAR_COLOURS),
    pickup: shared("pickup", ["#e8473b", "#3a7fe0", "#f6f4ee", "#2f7fd1", "#30333f", "#5fae4a"]),
    hatch: shared("hatch", CAR_COLOURS),
    cinquecento: shared("cinquecento", ["#f2b632", "#9ad1c4", "#e8473b", "#f6f4ee", "#7fb2e8", "#5cc98a"]),
    van: shared("van", VAN_COLOURS),
    campervan: shared("campervan", ["#e8473b", "#3aa0e8", "#f2b632", "#5cc98a", "#f27f3d", "#9b6be0"]),
    bus: { geometry: merge(bus), width: 2.5, length: 11.3, ...lamps(2.5, 11.3, 0.85), wheels: quad(1.08, 3.6, -3.3, 0.52), palette: ["#f2c12e", "#2fb3a8", "#e8473b", "#3a7fe0"] },
    truck: {
      geometry: merge(truck),
      width: 2.5,
      length: 10.3,
      ...lamps(2.5, 10.3, 0.9),
      wheels: [...quad(1.05, 4.0, -2.7, 0.52), ...quad(1.05, -4.0, -4.0, 0.52).slice(0, 2)],
      palette: ["#e8473b", "#3a7fe0", "#2fa860", "#f27f3d", "#7c4fd6", "#f2c12e"],
    },
    scooter: {
      geometry: merge(scooter),
      width: 0.5,
      length: 1.6,
      head: [0.0, 0.85, 0.81],
      tail: [0.0, 0.85, -0.81],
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

/** Head + tail lenses for one model (absolute positions; one pair when x = 0). */
function lampGeometry(m: Model) {
  const parts: Part[] = [];
  for (const s of m.head[0] ? [-1, 1] : [0]) {
    const head = new THREE.PlaneGeometry(0.24, 0.14);
    head.translate(s * m.head[0], m.head[1], m.head[2]);
    parts.push(colorize(head, "#fff6d6"));
  }
  for (const s of m.tail[0] ? [-1, 1] : [0]) {
    const tail = new THREE.PlaneGeometry(0.16, 0.16);
    tail.rotateY(Math.PI);
    tail.translate(s * m.tail[0], m.tail[1], m.tail[2]);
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
  const keys = Object.keys(M);
  const keyOf = sched.vehicles.map((v) => keys.indexOf(variantOf(v)));
  const bodies: THREE.InstancedMesh[] = [];
  const hulls: THREE.InstancedMesh[] = [];
  const lampMeshes: THREE.InstancedMesh[] = [];
  const lampMat = glowMaterial("#ffffff");
  lampMat.vertexColors = true;
  lampMat.side = THREE.DoubleSide;
  lampMat.toneMapped = false;
  let wheelCap = 0;
  let total = 0;
  keys.forEach((key, ki) => {
    const n = Math.max(1, keyOf.filter((k) => k === ki).length);
    total += n;
    wheelCap += n * M[key].wheels.length;
    const mesh = new THREE.InstancedMesh(M[key].geometry, bodyMat, n);
    mesh.name = `traffic-${key}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    // Allocate instanceColor up-front.
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    bodies.push(mesh);
    root.add(mesh);
    // Ink hull and lamp lenses share the body's instance matrices.
    const hull = new THREE.InstancedMesh(hullGeometry(M[key].geometry), hullMat, n);
    hull.instanceMatrix = mesh.instanceMatrix;
    hull.frustumCulled = false;
    hull.count = 0;
    hulls.push(hull);
    root.add(hull);
    const lamp = new THREE.InstancedMesh(lampGeometry(M[key]), lampMat, n);
    lamp.instanceMatrix = mesh.instanceMatrix;
    lamp.frustumCulled = false;
    lamp.count = 0;
    lampMeshes.push(lamp);
    root.add(lamp);
  });
  const wheels = new THREE.InstancedMesh(unitWheelGeometry(), toonVertexColors({ thickness: 0 }), wheelCap);
  wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wheels.frustumCulled = false;
  wheels.count = 0;
  root.add(wheels);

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
  const colours = sched.vehicles.map((v, k) => {
    const pal = M[keys[keyOf[k]]].palette;
    return new THREE.Color(pal[v.colour % pal.length]);
  });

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

  const counts = new Int32Array(keys.length);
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
        const ki = keyOf[k];
        const model = M[keys[ki]];
        const yaw = Math.atan2(smp.tx * lane.dir, smp.tz * lane.dir);
        const pitch = -Math.atan(smp.grade * lane.dir);
        // tiny body bounce
        const bob = Math.sin(ctx.time * 9 + k) * 0.015;
        e.set(pitch, yaw, 0);
        q.setFromEuler(e);
        p.set(x, smp.y + 0.06 + bob, z);
        vm.compose(p, q, one);
        const mesh = bodies[ki];
        const idx = counts[ki]++;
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
        if (night > 0.25) {
          tm.makeTranslation(0, 0.05 - bob, model.length / 2);
          wm.multiplyMatrices(vm, tm);
          beams.setMatrixAt(lc, wm);
        }
        lc += 1;
      }
      for (let ki = 0; ki < keys.length; ki += 1) {
        const mesh = bodies[ki];
        mesh.count = counts[ki];
        hulls[ki].count = counts[ki];
        lampMeshes[ki].count = counts[ki];
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      wheels.count = wc;
      wheels.instanceMatrix.needsUpdate = true;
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
