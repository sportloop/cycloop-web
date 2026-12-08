"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import { ATMO_UNIFORMS } from "@/game/render/atmosphere/uniforms";
import { PALETTE } from "@/game/render/palette";
import { bakedMaterial, tickPropTime } from "@/game/render/props/kit";
import { applyNightLight, lampLights } from "@/game/render/night/lightField";
import { createHaloBatch } from "@/game/render/night/glow";
import { toonGradient, setOutline } from "@/game/render/toon";
import { buildCastleClimb, buildMarketTown, cobbleRoadMaterial, type KitLamp } from "@/game/render/mainland/castle";
import type { PathXZ } from "@/game/render/mainland/types";
import { BOUNDS, CLIMB, LOOP, ROAD_TOWN, SITE, SQUARE, SUMMIT } from "./site";

type View = "overview" | "square" | "street" | "gate" | "climb" | "castle" | "ride";
const VIEWS: View[] = ["overview", "square", "street", "gate", "climb", "castle", "ride"];

function param(name: string) {
  return typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(name);
}

/** Cobbled ribbon for a path: u = lateral metres, v = along metres (the kit's UV convention). */
function roadRibbon(path: PathXZ, width: number, mat: THREE.Material, closed = false) {
  const pts = closed ? [...path, path[0]] : path.slice();
  const pos: number[] = [];
  const uv: number[] = [];
  const sh: number[] = [];
  let along = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    if (i > 0) along += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    const rx = -tz;
    const rz = tx;
    const y = (p.y ?? 0) + 0.06;
    pos.push(p.x - rx * width / 2, y, p.z - rz * width / 2, p.x + rx * width / 2, y, p.z + rz * width / 2);
    uv.push(0, along, width, along);
    const o = width / 2 + 1.4;
    sh.push(p.x - rx * o, y - 0.45, p.z - rz * o, p.x - rx * width / 2, y - 0.01, p.z - rz * width / 2, p.x + rx * width / 2, y - 0.01, p.z + rz * width / 2, p.x + rx * o, y - 0.45, p.z + rz * o);
  }
  const idx: number[] = [];
  const sidx: number[] = [];
  for (let r = 0; r + 1 < pts.length; r++) {
    const a = r * 2;
    const b = (r + 1) * 2;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
    const s = r * 4;
    const t = (r + 1) * 4;
    sidx.push(s, s + 1, t, s + 1, t + 1, t, s + 2, s + 3, t + 2, s + 3, t + 3, t + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const road = new THREE.Mesh(g, mat);
  road.receiveShadow = true;
  const sg = new THREE.BufferGeometry();
  sg.setAttribute("position", new THREE.Float32BufferAttribute(sh, 3));
  sg.setIndex(sidx);
  sg.computeVertexNormals();
  const shMat = setOutline(new THREE.MeshToonMaterial({ color: PALETTE.gravel, side: THREE.DoubleSide, gradientMap: toonGradient() }), { thickness: 0 });
  applyNightLight(shMat);
  const shoulders = new THREE.Mesh(sg, shMat);
  shoulders.receiveShadow = true;
  return [road, shoulders];
}

function terrainMesh() {
  const step = 4;
  const nx = Math.floor((BOUNDS.x1 - BOUNDS.x0) / step);
  const nz = Math.floor((BOUNDS.z1 - BOUNDS.z0) / step);
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  const col = new Float32Array((nx + 1) * (nz + 1) * 3);
  const lo = new THREE.Color(PALETTE.grassLow);
  const hi = new THREE.Color(PALETTE.grassHigh);
  const dry = new THREE.Color(PALETTE.grassDry);
  const c = new THREE.Color();
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = BOUNDS.x0 + i * step;
      const z = BOUNDS.z0 + j * step;
      const y = SITE.heightAt(x, z);
      const k = (j * (nx + 1) + i) * 3;
      pos[k] = x;
      pos[k + 1] = y;
      pos[k + 2] = z;
      const n = 0.5 + 0.5 * Math.sin(x * 0.031 + Math.sin(z * 0.023) * 2.1);
      c.copy(lo).lerp(hi, Math.min(1, y / 90)).lerp(dry, n * 0.3);
      col.set([c.r, c.g, c.b], k);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = setOutline(new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() }), { thickness: 0 });
  applyNightLight(m);
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  // Skirt plane for the horizon.
  const farMat = setOutline(new THREE.MeshToonMaterial({ color: PALETTE.grassLow, gradientMap: toonGradient() }), { thickness: 0 });
  applyNightLight(farMat);
  const far = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), farMat);
  far.position.y = 2;
  const grp = new THREE.Group();
  grp.add(mesh, far);
  return grp;
}

const at = (p: PathXZ, f: number) => p[Math.min(p.length - 1, Math.floor(p.length * f))];

export default function CastleDev() {
  const ref = useRef<HTMLDivElement>(null);
  const [night, setNight] = useState(false);
  const [view, setView] = useState<View>("overview");
  const [info, setInfo] = useState("");
  const api = useRef<{ setNight: (n: boolean) => void; setView: (v: View) => void } | null>(null);

  useEffect(() => {
    const v = param("view") as View | null;
    if (v && VIEWS.includes(v)) setView(v);
    if (param("night") === "1") setNight(true);
  }, []);

  useEffect(() => {
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.info.autoReset = false;
    el.appendChild(renderer.domElement);
    const post = new ToonPostPipeline(renderer, { quality: "high" });
    const scene = new THREE.Scene();
    const fog = new THREE.Fog(PALETTE.fog, 450, 4200);
    scene.fog = fog;
    const hemi = new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, 1.6);
    const sun = new THREE.DirectionalLight(PALETTE.sun, 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, near: 1, far: 900 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.6;
    scene.add(hemi, sun, sun.target);
    const sunDir = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();

    const aniso = renderer.capabilities.getMaxAnisotropy();
    applyNightLight(bakedMaterial());
    const cobble = cobbleRoadMaterial({ anisotropy: aniso });
    applyNightLight(cobble);
    scene.add(terrainMesh());
    scene.add(...roadRibbon(ROAD_TOWN, 8, cobble), ...roadRibbon(CLIMB, 8, cobble), ...roadRibbon(LOOP, 8, cobble, true));

    const t0 = performance.now();
    const town = buildMarketTown(SITE, { center: SQUARE, size: { w: 60, d: 44 }, yaw: 0, roads: [ROAD_TOWN, CLIMB], anisotropy: aniso });
    const t1 = performance.now();
    const castle = buildCastleClimb(SITE, { climb: CLIMB, summitLoop: LOOP, gateAt: 230, housesFrom: 165, housesTo: 330, anisotropy: aniso });
    const t2 = performance.now();
    for (const m of [town.object, castle.object])
      m.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (mat && (mat as THREE.MeshToonMaterial).isMeshToonMaterial && mat.userData.nightLit) applyNightLight(mat);
      });
    scene.add(town.object, castle.object);
    const lamps: KitLamp[] = [...town.lamps, ...castle.lamps];
    const halos = createHaloBatch(lamps.length, "dev-halos", 600, 1.2);
    lamps.forEach((l, i) => {
      halos.center.setXYZ(i, l.head.x, l.head.y, l.head.z);
      halos.size.setXY(i, 1.1, 0.6);
      halos.color.setXYZ(i, 0.22, 0.14, 0.07);
    });
    halos.geometry.instanceCount = lamps.length;
    scene.add(halos.mesh);
    const ts = town.stats!;
    const cs = castle.stats!;
    setInfo(
      `town ${ts.drawCalls} draws · ${(ts.triangles / 1000).toFixed(0)}k tris · ${(t1 - t0).toFixed(0)} ms | castle+climb ${cs.drawCalls} draws · ${(cs.triangles / 1000).toFixed(0)}k tris · ${(t2 - t1).toFixed(0)} ms | ${lamps.length} lamps`
    );

    const camera = new THREE.PerspectiveCamera(55, el.clientWidth / el.clientHeight, 0.5, 6000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    let riding = false;
    let rideD = 0;
    const climbLen = (() => {
      let l = 0;
      for (let i = 1; i < CLIMB.length; i++) l += Math.hypot(CLIMB[i].x - CLIMB[i - 1].x, CLIMB[i].z - CLIMB[i - 1].z);
      return l;
    })();
    const climbAt = (d: number) => {
      let acc = 0;
      for (let i = 1; i < CLIMB.length; i++) {
        const a = CLIMB[i - 1];
        const b = CLIMB[i];
        const l = Math.hypot(b.x - a.x, b.z - a.z);
        if (acc + l >= d) {
          const t = (d - acc) / l;
          return { x: a.x + (b.x - a.x) * t, y: a.y! + (b.y! - a.y!) * t, z: a.z + (b.z - a.z) * t, tx: (b.x - a.x) / l, tz: (b.z - a.z) / l };
        }
        acc += l;
      }
      const e = CLIMB[CLIMB.length - 1];
      return { x: e.x, y: e.y!, z: e.z, tx: 0, tz: -1 };
    };
    const look = (p: [number, number, number], t: [number, number, number]) => {
      camera.position.set(...p);
      controls.target.set(...t);
      controls.update();
    };
    const sy = SITE.heightAt(SQUARE.x, SQUARE.z);
    const g = castle.gates[0];
    const top = SITE.heightAt(SUMMIT.x, SUMMIT.z);
    const doView = (v: View) => {
      riding = v === "ride";
      if (v === "overview") look([380, 260, 620], [20, 40, -60]);
      else if (v === "square") {
        const lm = town.landmark;
        const ox = SQUARE.x - lm.x;
        const oz = SQUARE.z - lm.z;
        const ol = Math.hypot(ox, oz) || 1;
        look([SQUARE.x + (ox / ol) * 16 - (oz / ol) * 16, sy + 4, SQUARE.z + (oz / ol) * 16 + (ox / ol) * 16], [lm.x, sy + 13, lm.z]);
      }
      else if (v === "street") {
        const p = at(ROAD_TOWN, 0.36);
        look([p.x - 4, (p.y ?? 0) + 2.2, p.z - 1], [p.x + 40, (p.y ?? 0) + 3, p.z - 6]);
      } else if (v === "gate") {
        const s = climbAt(205);
        look([s.x - s.tx * 10 + 4, s.y + 5, s.z - s.tz * 10], [g.x, g.y + 6, g.z]);
      } else if (v === "climb") {
        const s = climbAt(520);
        look([s.x + 70, s.y + 45, s.z + 90], [s.x, s.y, s.z - 60]);
      } else if (v === "castle") look([SUMMIT.x + 120, top + 50, SUMMIT.z + 150], [SUMMIT.x, top + 10, SUMMIT.z]);
      else rideD = Number(param("d") ?? 120);
    };
    const doNight = (n: boolean) => {
      ATMO_UNIFORMS.atmoGlow.value = n ? 3.2 : 1;
      scene.background = new THREE.Color(n ? "#121a3a" : PALETTE.skyHorizon);
      fog.color.set(n ? "#1a2448" : PALETTE.fog);
      hemi.color.set(n ? "#4a5a9a" : PALETTE.hemiSky);
      hemi.groundColor.set(n ? "#1c2430" : PALETTE.hemiGround);
      hemi.intensity = n ? 0.55 : 1.6;
      sun.color.set(n ? "#9fb4ff" : PALETTE.sun);
      sun.intensity = n ? 0.35 : 2.2;
      halos.mesh.visible = n;
      ATMO_UNIFORMS.atmoKeyColor.value.set(n ? "#9fb4ff" : "#fff4d8");
    };
    api.current = { setNight: doNight, setView: doView };
    doNight(param("night") === "1");
    doView((param("view") as View) ?? "overview");

    let raf = 0;
    const start = performance.now();
    const loop = () => {
      const t = (performance.now() - start) / 1000;
      tickPropTime(t);
      if (riding) {
        rideD = (rideD + 0.22) % climbLen;
        const s = climbAt(rideD);
        const ahead = climbAt(rideD + 14);
        camera.position.set(s.x + s.tz * 1.2, s.y + 1.9, s.z - s.tx * 1.2);
        controls.target.set(ahead.x, ahead.y + 1.2, ahead.z);
        camera.lookAt(controls.target);
      } else controls.update();
      town.update?.(t, camera.position);
      castle.update?.(t, camera.position);
      // Night pools: the 20 lamps nearest the camera.
      lampLights.begin();
      if (ATMO_UNIFORMS.atmoGlow.value > 1.5) {
        const near = lamps
          .map((l) => ({ l, d: (l.head.x - camera.position.x) ** 2 + (l.head.z - camera.position.z) ** 2 }))
          .sort((a, b) => a.d - b.d)
          .slice(0, 20);
        for (const { l } of near) lampLights.pushPoint(l.head.x, l.head.y, l.head.z, l.range, 1.0 * l.intensity, 0.64 * l.intensity, 0.32 * l.intensity, 0.07);
      }
      lampLights.end();
      sun.target.position.copy(controls.target);
      sun.position.copy(controls.target).addScaledVector(sunDir, 400);
      renderer.info.reset();
      post.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    const onResize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);
    (window as unknown as { __castle: unknown }).__castle = { town, castle, renderer, camera, controls, scene };
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      controls.dispose();
      town.dispose();
      castle.dispose();
      post.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      ATMO_UNIFORMS.atmoGlow.value = 1;
    };
  }, []);

  useEffect(() => api.current?.setNight(night), [night]);
  useEffect(() => api.current?.setView(view), [view]);

  const btn = "px-2 py-1 rounded text-xs font-bold";
  return (
    <div className="fixed inset-0 bg-black">
      <div ref={ref} className="absolute inset-0" />
      <div className="absolute top-2 left-2 p-3 rounded-xl bg-black/70 text-white space-y-2 text-xs max-w-[46rem]">
        <div className="font-bold">Mainland · castle &amp; market town kit</div>
        <div className="flex flex-wrap gap-1">
          {VIEWS.map((v) => (
            <button key={v} className={`${btn} ${view === v ? "bg-white text-black" : "bg-white/10"}`} onClick={() => setView(v)}>
              {v}
            </button>
          ))}
          <button className={`${btn} ${night ? "bg-indigo-400 text-black" : "bg-amber-300 text-black"}`} onClick={() => setNight(!night)}>
            {night ? "night" : "day"}
          </button>
        </div>
        <div className="text-white/60 tabular-nums">{info}</div>
      </div>
    </div>
  );
}
