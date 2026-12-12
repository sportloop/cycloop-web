"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OutlineEffect } from "three/examples/jsm/effects/OutlineEffect.js";
import { CAR_KINDS, buildCarGeometry, carModel } from "@/game/render/props/cars";
import { forwarderParts } from "@/game/render/mainland/hollowpine/logging";
import { mergeParts } from "@/game/render/props/countryside-geo";
import { toonVertexColors } from "@/game/render/toon";
import { PALETTE } from "@/game/render/palette";

const COLOURS = ["#e8473b", "#3aa0e8", "#f2b632", "#5cc98a", "#f6f4ee", "#2f4f8f", "#ef7fb0", "#9b6be0"];

/**
 * Query params: set=cars|forwarder  view=<yaw deg>  pitch=<deg>  dist=<m>  tris=1 (log triangle counts)
 * Cars stand in a row along X, 6 m apart, nose towards +Z.
 */
export default function VehiclesDev() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const q = new URLSearchParams(window.location.search);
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
    scene.add(new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, 1.6));
    const sun = new THREE.DirectionalLight(PALETTE.sun, 2.2);
    sun.position.set(-30, 60, 40);
    sun.castShadow = true;
    sun.shadow.camera.left = sun.shadow.camera.bottom = -40;
    sun.shadow.camera.right = sun.shadow.camera.top = 40;
    sun.shadow.mapSize.set(2048, 2048);
    scene.add(sun);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshToonMaterial({ color: "#9fb58a" }));
    ground.receiveShadow = true;
    scene.add(ground);
    const mat = toonVertexColors({ thickness: 0.003 });
    const set = q.get("set") ?? "cars";
    const tris: Record<string, number> = {};
    const add = (g: THREE.BufferGeometry, x: number, z = 0, yaw = 0) => {
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, 0, z);
      m.rotation.y = yaw;
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
    };
    let span = 0;
    if (set === "cars") {
      CAR_KINDS.forEach((k, i) => {
        const g = buildCarGeometry(k, COLOURS[i % COLOURS.length]);
        tris[k] = g.attributes.position.count / 3;
        tris[`${k} (traffic body)`] = carModel(k).geometry.attributes.position.count / 3;
        add(g, (i - (CAR_KINDS.length - 1) / 2) * 6);
      });
      span = CAR_KINDS.length * 6;
    } else {
      let s = 7;
      const rng = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      const a = mergeParts(forwarderParts("parked", rng));
      const b = mergeParts(forwarderParts("working", rng));
      tris.parked = a.attributes.position.count / 3;
      tris.working = b.attributes.position.count / 3;
      add(a, -5);
      add(b, 5);
      span = 22;
    }
    if (q.get("tris")) console.log("tris", JSON.stringify(tris));
    (window as unknown as { __tris: unknown }).__tris = tris;
    const yaw = (Number(q.get("view") ?? 35) * Math.PI) / 180;
    const pitch = (Number(q.get("pitch") ?? 18) * Math.PI) / 180;
    const dist = Number(q.get("dist") ?? span * 0.95);
    const camera = new THREE.PerspectiveCamera(Number(q.get("fov") ?? 40), el.clientWidth / el.clientHeight, 0.1, 1000);
    const look = new THREE.Vector3(Number(q.get("lx") ?? 0), Number(q.get("ly") ?? 0.9), 0);
    camera.position.set(look.x + Math.sin(yaw) * Math.cos(pitch) * dist, look.y + Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist);
    camera.lookAt(look);
    let raf = 0;
    const loop = () => {
      effect.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
      el.innerHTML = "";
    };
  }, []);
  return <div ref={ref} style={{ position: "fixed", inset: 0 }} />;
}
