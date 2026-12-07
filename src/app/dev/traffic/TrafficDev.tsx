"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OutlineEffect } from "three/examples/jsm/effects/OutlineEffect.js";
import { getWorld } from "@/game/world/island";
import { createTerrain } from "@/game/render/terrain";
import { createWater } from "@/game/render/water";
import { createRoadNetwork } from "@/game/render/roads";
import { createEnvironmentState } from "@/game/render/environment";
import { createTrafficSystems } from "@/game/render/traffic";
import type { FrameContext, WorldSystem } from "@/game/render/systems";
import { PALETTE } from "@/game/render/palette";

/**
 * Query params: cam=x,y,z  look=x,y,z  t=<world seconds>  night=1  speed=<time scale>
 */
export default function TrafficDev() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const q = new URLSearchParams(window.location.search);
    const vec = (k: string, d: number[]) => (q.get(k) ?? d.join(",")).split(",").map(Number);
    const world = getWorld();
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(1);
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    el.appendChild(renderer.domElement);
    const effect = new OutlineEffect(renderer, { defaultThickness: 0.003, defaultColor: [0.08, 0.06, 0.1] });
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PALETTE.skyHorizon);
    scene.fog = new THREE.Fog(PALETTE.fog, 350, 3800);
    const night = q.get("night") === "1";
    scene.add(new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, night ? 0.35 : 1.6));
    const sunDir = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();
    const sun = new THREE.DirectionalLight(PALETTE.sun, night ? 0.2 : 2.2);
    sun.position.copy(sunDir).multiplyScalar(100);
    scene.add(sun);
    if (night) scene.background = new THREE.Color("#1b2140");
    const terrain = createTerrain(world, 360);
    scene.add(terrain.mesh);
    const water = createWater(sunDir, terrain.heightMap);
    scene.add(water.mesh);
    scene.add(createRoadNetwork(world, 4, 360));
    const env = createEnvironmentState();
    if (night) env.daylight = 0;
    const camera = new THREE.PerspectiveCamera(55, el.clientWidth / el.clientHeight, 0.5, 12000);
    const [cx, cy, cz] = vec("cam", [-560, 70, -150]);
    const [lx, ly, lz] = vec("look", [-694, 10, -260]);
    camera.position.set(cx, cy, cz);
    camera.lookAt(lx, ly, lz);
    const systems: WorldSystem[] = [];
    for (const f of createTrafficSystems()) {
      const s = f({ world, segments: world.segments, quality: "high", env, renderer, scene });
      if (s) {
        systems.push(s);
        scene.add(s.object);
      }
    }
    const t0 = Number(q.get("t") ?? 100);
    const speed = Number(q.get("speed") ?? 1);
    const ctx: FrameContext = { time: t0, dt: 0, camera, cameraPosition: camera.position, focus: null, riders: [], events: [], env, world };
    const start = performance.now();
    let raf = 0;
    const loop = () => {
      ctx.time = t0 + ((performance.now() - start) / 1000) * speed;
      for (const s of systems) s.update(ctx);
      effect.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    (window as unknown as { __trafficDev: unknown }).__trafficDev = { camera, renderer, scene, ctx };
    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
      el.innerHTML = "";
    };
  }, []);
  return <div ref={ref} style={{ position: "fixed", inset: 0 }} />;
}
