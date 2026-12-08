import * as THREE from "three";
import { bakedGlowMaterial } from "../../props/kit";
import { toonColor, toonVertexColors } from "../../toon";
import { CAR_LEN, carGeometry, locoGeometry, tenderGeometry } from "../foothills/railway";
import { mergeVC } from "../foothills/common";
import type { KitBuild, SiteContext } from "../types";
import { trainAt, type Timetable, type TrainState } from "./timetable";

/**
 * The line's steam shuttle: one train, top-and-tailed (a loco at each end,
 * chimneys outward), working the whole line on its timetable — it stands at
 * the termini, runs through the tunnels (the hills hide it) and over the
 * viaducts, and never pops in or out of existence in the open.
 *
 * Draw calls: locos (2 instances), carriages, carriage windows, steam (4).
 */

export type SteamShuttleSpec = {
  /** Rail top at line distance `s` (and the line's unit tangent there). */
  at: (s: number) => { x: number; y: number; z: number };
  timetable: Timetable;
  /** Carriages between the locos (must match the timetable's train length). */
  cars: number;
  /** Tunnel spans (line distance): no steam drifts up through the hill from inside them. */
  tunnels?: ReadonlyArray<readonly [number, number]>;
};

/** Consist length for `cars` carriages (buffer to buffer, m). */
export function shuttleLength(cars: number) {
  return lastCarBack(cars) + 0.4 + 11.7 + 6.2;
}
const firstCar = 23.7;
const lastCarBack = (cars: number) => firstCar + (cars - 1) * (CAR_LEN + 0.6) + CAR_LEN / 2;

export function buildSteamShuttle(ctx: SiteContext, spec: SteamShuttleSpec): KitBuild {
  void ctx;
  const nCars = spec.cars;
  const tt = spec.timetable;
  const L = tt.trainLength;
  const group = new THREE.Group();
  group.name = "steam-shuttle";
  const mat = toonVertexColors();
  const locoGeo = locoGeometry();
  const tenderGeo = tenderGeometry().translate(-8.8, 0, 0);
  const locoMerged = mergeVC([locoGeo, tenderGeo]);
  locoGeo.dispose();
  tenderGeo.dispose();
  const locos = new THREE.InstancedMesh(locoMerged, mat, 2);
  const car = carGeometry();
  const cars = new THREE.InstancedMesh(car.body, mat, nCars);
  const carWin = new THREE.InstancedMesh(car.windows, bakedGlowMaterial(), nCars);
  for (const m of [locos, cars, carWin]) {
    m.frustumCulled = false;
    m.castShadow = m !== carWin;
    m.receiveShadow = m !== carWin;
  }
  group.add(locos, cars, carWin);

  // Vehicle centres measured from the consist's west (+s) end; `flip` = loco facing east (−s).
  const back = lastCarBack(nCars);
  const vehicles = [
    { off: 5.6, half: 5, flip: false },
    { off: back + 0.4 + 11.7, half: 5, flip: true },
  ];
  const carOff = Array.from({ length: nCars }, (_, i) => firstCar + i * (CAR_LEN + 0.6));

  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  const ex = new THREE.Vector3();
  const ey = new THREE.Vector3();
  const ez = new THREE.Vector3();
  const tmpM = new THREE.Matrix4();
  const flipY = new THREE.Matrix4().makeRotationY(Math.PI);
  /** Vehicle frame centred at line distance `s` (+X along +s), bogies `half` m either side. */
  const place = (s: number, half: number, out: THREE.Matrix4) => {
    const f = spec.at(Math.min(tt.length, s + half));
    const b = spec.at(Math.max(0, s - half));
    pa.set(f.x, f.y, f.z);
    pb.set(b.x, b.y, b.z);
    ex.subVectors(pa, pb).normalize();
    ez.crossVectors(ex, ey.set(0, 1, 0)).normalize();
    ey.crossVectors(ez, ex);
    out.makeBasis(ex, ey, ez);
    out.setPosition((pa.x + pb.x) / 2, (pa.y + pb.y) / 2, (pa.z + pb.z) / 2);
    return out;
  };

  // Steam: toon puffs from the leading loco's chimney, replayed from the analytic motion.
  const PUFFS = 10;
  const DT = 0.45;
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const puffMat = toonColor("#f4f1ec", { thickness: 0.0025 });
  const puffs = new THREE.InstancedMesh(puffGeo, puffMat, PUFFS);
  puffs.frustumCulled = false;
  puffs.castShadow = false;
  group.add(puffs);
  const chimney = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const st: TrainState = { c: 0, dir: 1, v: 0, standing: true };
  const tunnels = spec.tunnels ?? [];
  let leadS = 0;
  const leadFrame = (time: number, out: THREE.Matrix4) => {
    trainAt(tt, time, st);
    const west = st.c + L / 2;
    const v = st.dir > 0 ? vehicles[0] : vehicles[1];
    leadS = west - v.off;
    place(leadS, v.half, out);
    if (v.flip) out.multiply(flipY);
    return st;
  };
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  const update = (time: number) => {
    trainAt(tt, time, st);
    const west = st.c + L / 2;
    vehicles.forEach((v, i) => {
      place(west - v.off, v.half, tmpM);
      if (v.flip) tmpM.multiply(flipY);
      locos.setMatrixAt(i, tmpM);
    });
    locos.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < nCars; i += 1) {
      place(west - carOff[i], CAR_LEN / 2 - 1, tmpM);
      cars.setMatrixAt(i, tmpM);
      carWin.setMatrixAt(i, tmpM);
    }
    cars.instanceMatrix.needsUpdate = true;
    carWin.instanceMatrix.needsUpdate = true;
    // Puffs born every DT at the leading chimney; standing, the loco simmers (smaller, slower puffs).
    const slot = Math.floor(time / DT);
    for (let k = 0; k < PUFFS; k += 1) {
      const born = (slot - k) * DT;
      const age = time - born;
      const s = leadFrame(born, tmpM);
      if (tunnels.some(([a, b]) => leadS > a + 4 && leadS < b - 4)) {
        puffs.setMatrixAt(k, hidden);
        continue;
      }
      chimney.set(4.5, 4.4, 0).applyMatrix4(tmpM);
      const life = age / (PUFFS * DT);
      const big = s.standing ? 0.45 : 1;
      const r = (0.45 + 1.25 * Math.sqrt(age)) * big;
      chimney.y += age * (s.standing ? 1.4 : 2.6);
      chimney.x += age * 1.1;
      chimney.z += age * 0.5;
      const shrink = life > 0.75 ? 1 - (life - 0.75) / 0.25 : 1;
      scale.setScalar(Math.max(0.001, r * shrink));
      tmpQ.identity();
      puffs.setMatrixAt(k, tmpM.compose(chimney, tmpQ, scale));
    }
    puffs.instanceMatrix.needsUpdate = true;
  };
  update(0);

  const owned: { dispose(): void }[] = [mat];
  return {
    object: group,
    update: (time) => update(time),
    dispose: () => {
      group.removeFromParent();
      for (const m of [locos, cars, carWin, puffs]) {
        m.geometry.dispose();
        m.dispose();
      }
      for (const d of owned) d.dispose();
    },
    stats: { drawCalls: 4, triangles: 0 },
  };
}
