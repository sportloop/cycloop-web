"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import { CROWD_UNIFORMS, CrowdAnim, SIGN_TEXTS, crowdGeometry, crowdMaterials } from "@/game/render/event/people";
import { Bottom, Hair, Hat, Item, Top } from "@/game/render/event/person";
import { buildSuperfan } from "@/game/render/event/superfans";
import { PALETTE } from "@/game/render/palette";
import { createSignAtlas } from "@/game/render/textures";

/**
 * Close-up spectator lineup: front row detailed LOD, back row far LOD, each
 * with the same looks. A fake rider loops past in front (excitement ramps up
 * and fades), unless `?e=` pins the hype. `window.__peopleDev.setTime(t)`
 * freezes the clock for frame-by-frame motion checks.
 */

type Look = { anim: CrowdAnim; item: Item; hair: Hair; hat: Hat; top: Top; bottom: Bottom; girth: number; scale: number; head: number; skin: number; shirt: string };

const LOOKS: Look[] = [
  { anim: CrowdAnim.Idle, item: Item.None, hair: Hair.Short, hat: Hat.None, top: Top.Tee, bottom: Bottom.Shorts, girth: 1, scale: 1, head: 1, skin: 1, shirt: "#ff4d6d" },
  { anim: CrowdAnim.Clap, item: Item.None, hair: Hair.Long, hat: Hat.None, top: Top.Tank, bottom: Bottom.Skirt, girth: 0.9, scale: 0.94, head: 1, skin: 3, shirt: "#3a86ff" },
  { anim: CrowdAnim.Wave, item: Item.None, hair: Hair.Spiky, hat: Hat.None, top: Top.Hoodie, bottom: Bottom.Trousers, girth: 1.05, scale: 1.02, head: 1, skin: 0, shirt: "#06d6a0" },
  { anim: CrowdAnim.Jump, item: Item.None, hair: Hair.Ponytail, hat: Hat.Cap, top: Top.Tee, bottom: Bottom.LongShorts, girth: 0.92, scale: 0.96, head: 1, skin: 2, shirt: "#ffbe0b" },
  { anim: CrowdAnim.Flag, item: Item.Flag, hair: Hair.Bun, hat: Hat.None, top: Top.Jacket, bottom: Bottom.Trousers, girth: 1, scale: 0.97, head: 1, skin: 4, shirt: "#8338ec" },
  { anim: CrowdAnim.Sign, item: Item.Sign, hair: Hair.Bob, hat: Hat.SunHat, top: Top.Tee, bottom: Bottom.Shorts, girth: 0.95, scale: 0.95, head: 1, skin: 1, shirt: "#ffffff" },
  { anim: CrowdAnim.Cowbell, item: Item.Cowbell, hair: Hair.Short, hat: Hat.Cap, top: Top.Tee, bottom: Bottom.LongShorts, girth: 1.25, scale: 1.04, head: 1, skin: 5, shirt: "#e63946" },
  { anim: CrowdAnim.Idle, item: Item.None, hair: Hair.Short, hat: Hat.None, top: Top.Tee, bottom: Bottom.Shorts, girth: 0.9, scale: 0.64, head: 1.22, skin: 2, shirt: "#00bbf9" },
  { anim: CrowdAnim.Idle, item: Item.None, hair: Hair.Long, hat: Hat.SunHat, top: Top.Jacket, bottom: Bottom.Trousers, girth: 1.1, scale: 0.95, head: 1, skin: 0, shirt: "#2b2d42" },
  { anim: CrowdAnim.Clap, item: Item.None, hair: Hair.Short, hat: Hat.None, top: Top.Hoodie, bottom: Bottom.Shorts, girth: 1.15, scale: 1.0, head: 1, skin: 3, shirt: "#118ab2" },
  { anim: CrowdAnim.Sit, item: Item.None, hair: Hair.Bob, hat: Hat.None, top: Top.Jacket, bottom: Bottom.Skirt, girth: 0.92, scale: 0.95, head: 1, skin: 2, shirt: "#f15bb5" },
  { anim: CrowdAnim.Marshal, item: Item.Flag, hair: Hair.Short, hat: Hat.Cap, top: Top.Tee, bottom: Bottom.Trousers, girth: 1.05, scale: 1.0, head: 1, skin: 4, shirt: "#d9ff3a" },
];

export default function PeopleDev() {
  const ref = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const pinned = q.get("e");
    /** `?run=<m/s>`: superfans run on the spot at this ground speed (gait check). */
    const runSpeed = Number(q.get("run") ?? 0);
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    el.appendChild(renderer.domElement);
    const post = new ToonPostPipeline(renderer, { quality: "high" });
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PALETTE.skyHorizon);
    scene.add(new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, 1.6));
    const sun = new THREE.DirectionalLight(PALETTE.sun, 2.2);
    sun.position.set(-6, 12, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 60 });
    scene.add(sun);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshToonMaterial({ color: "#8fce5a" }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const atlas = createSignAtlas(SIGN_TEXTS, 4);
    const mats = crowdMaterials(atlas.texture);
    const rows: THREE.InstancedMesh[] = [];
    for (const lod of [0, 1, 2] as const) {
      const base = crowdGeometry(lod);
      const g = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(base.attributes)) g.setAttribute(name, attr);
      const n = LOOKS.length;
      const arr = (size: number) => new Float32Array(n * size);
      const shirt = arr(3);
      const hair = arr(3);
      const accent = arr(3);
      const anim = arr(4);
      const look = arr(4);
      const mesh = new THREE.InstancedMesh(g, lod ? mats.far : mats.near, n);
      LOOKS.forEach((l, i) => {
        const c = new THREE.Color(l.shirt);
        shirt.set([c.r, c.g, c.b], i * 3);
        const h = new THREE.Color(["#2e1d14", "#d9a441", "#1d1a22", "#b5452b", "#7a4a26"][i % 5]);
        hair.set([h.r, h.g, h.b], i * 3);
        const a = new THREE.Color(["#e63946", "#ffd60a", "#1d4ed8", "#ffffff", "#2dc653"][i % 5]);
        accent.set([a.r, a.g, a.b], i * 3);
        anim.set([l.anim, i * 1.37, 0.3, l.skin + 8 * (i % 8) + 64 * (i % 8)], i * 4);
        look.set([l.hair + 8 * l.hat + 32 * l.item, l.top + 4 * l.bottom + 16 * (i % 6), l.girth, l.head], i * 4);
        mesh.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3((i - (n - 1) / 2) * 1.05, 0, -2.5 * lod), new THREE.Quaternion(), new THREE.Vector3().setScalar(l.scale)));
      });
      g.setAttribute("aShirt", new THREE.InstancedBufferAttribute(shirt, 3));
      g.setAttribute("aHair", new THREE.InstancedBufferAttribute(hair, 3));
      g.setAttribute("aAccent", new THREE.InstancedBufferAttribute(accent, 3));
      g.setAttribute("aAnim", new THREE.InstancedBufferAttribute(anim, 4));
      g.setAttribute("aLook", new THREE.InstancedBufferAttribute(look, 4));
      g.setAttribute("aLod", new THREE.InstancedBufferAttribute(arr(1), 1));
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.customDepthMaterial = mats.depth;
      scene.add(mesh);
      rows.push(mesh);
    }
    const fans = (["devil", "flag"] as const).map((kind, i) => {
      const f = buildSuperfan(kind);
      f.root.position.set(-7.5 + i * 15, 0, -1);
      scene.add(f.root);
      return f;
    });

    const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 0.1, 500);
    camera.position.set(0, 1.7, 11);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.1, 0);
    const view = q.get("view");
    if (view) {
      const [x, y, z, tx, ty, tz] = view.split(",").map(Number);
      camera.position.set(x, y, z);
      controls.target.set(tx, ty, tz);
    }
    controls.update();

    let time = 0;
    let frozen: number | null = null;
    let raf = 0;
    let last = performance.now();
    let tick = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      time = frozen ?? time + dt;
      CROWD_UNIFORMS.uCrowdTime.value = time;
      CROWD_UNIFORMS.uCrowdCam.value.set(0, 50, 400);
      const riders = CROWD_UNIFORMS.uCrowdRiders.value;
      riders.forEach((r) => (r.w = 0));
      if (pinned !== null) {
        CROWD_UNIFORMS.uCrowdHype.value = Number(pinned);
        riders[0].set(0, 0, 40, 1.4);
      } else {
        CROWD_UNIFORMS.uCrowdHype.value = 0;
        const x = ((time * 7) % 120) - 60;
        riders[0].set(x, 0, 4, 1.4);
        CROWD_UNIFORMS.uCrowdRiderVel.value[0].set(1, 0, 0, 7);
      }
      for (const f of fans) f.animate(time, dt, pinned !== null ? Number(pinned) : 0.5, runSpeed);
      controls.update();
      post.render(scene, camera);
      tick -= dt;
      if (tick <= 0) {
        tick = 1;
        const tri = (m: THREE.InstancedMesh) => m.geometry.attributes.position.count / 3;
        setInfo(`tris/person near ${tri(rows[0])} · mid ${tri(rows[1])} · far ${tri(rows[2])} · t ${time.toFixed(1)}`);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    (window as unknown as { __peopleDev?: unknown }).__peopleDev = {
      setTime: (t: number | null) => (frozen = t),
      fans,
      tris: () => rows.map((m) => m.geometry.attributes.position.count / 3),
      /** Triangles per "part:feature" for a LOD. */
      breakdown: (lod: 0 | 1 | 2) => {
        const rig = crowdGeometry(lod).getAttribute("aRig");
        const out: Record<string, number> = {};
        for (let i = 0; i < rig.count; i += 3) {
          const k = `${rig.getY(i)}:${rig.getZ(i)}`;
          out[k] = (out[k] ?? 0) + 1;
        }
        return out;
      },
      camera,
      controls,
    };
    return () => {
      cancelAnimationFrame(raf);
      controls.dispose();
      post.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);
  return (
    <div className="fixed inset-0">
      <div ref={ref} className="absolute inset-0" />
      <div className="absolute bottom-2 left-2 text-[11px] font-mono bg-black/60 text-white px-2 py-1 rounded">{info}</div>
    </div>
  );
}
