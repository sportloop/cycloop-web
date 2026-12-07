"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { ToonPostPipeline } from "@/game/render/atmosphere/post";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createSpeciesMesh, type SpeciesId } from "@/game/render/fauna/species";
import { rigClock, type RigMesh } from "@/game/render/fauna/rig";
import { toonColor } from "@/game/render/toon";

type Pose = (rig: RigMesh, i: number, t: number) => void;
type Entry = { id: SpeciesId; scale: number; y?: number; poses: Pose[]; spacing: number };

const quadPoses: Pose[] = [
  (r, i, t) => r.setAnim(i, t * 4.5, 1, 0, 0),
  (r, i) => r.setAnim(i, 0, 0, 1.25, 0),
  (r, i, t) => r.setAnim(i, 0, 0, 0, Math.sin(t * 0.8) * 1.1),
];
const birdPoses: Pose[] = [
  (r, i) => r.setAnim(i, 0, 1, 0, 0),
  (r, i, t) => r.setAnim(i, 0, Math.max(0, Math.sin(t * 0.7)), 0, 0),
  (r, i, t) => r.setAnim(i, 0, 0, 1, Math.max(0, Math.sin(t * 3)) ** 6),
];

const ENTRIES: Entry[] = [
  { id: "cow", scale: 1, poses: quadPoses, spacing: 2.6 },
  { id: "sheep", scale: 1, poses: quadPoses, spacing: 1.6 },
  { id: "goat", scale: 1, poses: quadPoses, spacing: 1.6 },
  {
    id: "dog",
    scale: 1.4,
    spacing: 1.4,
    poses: [(r, i, t) => (r.setAnim(i, t * 14, 1, 0, 0), r.setAnim2(i, 0.3, 1, 0, 0)), (r, i, t) => (r.setAnim(i, 0, 0, 0, Math.sin(t) * 0.8), r.setAnim2(i, 0.3, 0.3, 0, 0))],
  },
  { id: "cat", scale: 2, spacing: 1.2, poses: [(r, i, t) => r.setAnim(i, 0, 0, 0, Math.sin(t * 0.6) * 0.9)] },
  { id: "gull", scale: 2, y: 1, poses: birdPoses, spacing: 2.2 },
  { id: "swallow", scale: 4, y: 1, poses: birdPoses, spacing: 1.8 },
  { id: "eagle", scale: 1.3, y: 1.5, poses: birdPoses.slice(0, 2), spacing: 3.6 },
  { id: "butterfly", scale: 8, y: 1, poses: birdPoses.slice(0, 2), spacing: 2.2 },
  { id: "dragonfly", scale: 8, y: 1, poses: [birdPoses[0]], spacing: 2.2 },
  { id: "fish", scale: 3, y: 1, poses: [(r, i) => r.setAnim(i, 0, 0.35, 0, 0), (r, i, t) => r.setAnim(i, 1, 0.2, Math.sin(t) * 0.4, 0)], spacing: 1.6 },
  { id: "whale", scale: 0.25, y: 1, poses: [(r, i, t) => r.setAnim(i, 0, 0.25, Math.sin(t * 0.5) * 0.3, 0)], spacing: 5 },
];

export default function FaunaDev() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current!;
    const params = new URLSearchParams(window.location.search);
    const focus = params.get("focus");
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    el.appendChild(renderer.domElement);
    const effect = new ToonPostPipeline(renderer, { atmosphere: false });
    effect.setSize(el.clientWidth, el.clientHeight);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#bfeaff");
    scene.add(new THREE.HemisphereLight("#d6efff", "#7fae4a", 1.6));
    const sun = new THREE.DirectionalLight("#fff4d8", 2.2);
    sun.position.set(-4.5, 7.2, 5.2);
    sun.castShadow = true;
    sun.shadow.camera.left = -30;
    sun.shadow.camera.right = 30;
    sun.shadow.camera.top = 10;
    sun.shadow.camera.bottom = -10;
    sun.shadow.mapSize.set(2048, 1024);
    scene.add(sun);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 20), toonColor("#8fdc55"));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const rigs: { rig: RigMesh; entry: Entry }[] = [];
    const entries = focus ? ENTRIES.filter((e) => e.id === focus) : ENTRIES;
    let x = 0;
    const centers: number[] = [];
    for (const entry of entries) {
      const rig = createSpeciesMesh(entry.id, entry.poses.length);
      rig.mesh.receiveShadow = true;
      const m = new THREE.Matrix4();
      const start = x;
      entry.poses.forEach((_, i) => {
        m.compose(
          new THREE.Vector3(x + i * entry.spacing, entry.y ?? 0, 0),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.9, 0)),
          new THREE.Vector3().setScalar(entry.scale)
        );
        rig.mesh.setMatrixAt(i, m);
        rig.setAnim2(i, i * 0.37, 0, 0, 0);
      });
      x += entry.poses.length * entry.spacing + 0.8;
      centers.push((start + x - entry.spacing - 0.8) / 2);
      scene.add(rig.mesh);
      rigs.push({ rig, entry });
    }
    const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 0.05, 500);
    const cx = focus ? centers[0] : x / 2;
    const dist = focus ? Math.max(3, x * 0.9) : x * 0.55;
    camera.position.set(cx + dist * 0.35, focus ? dist * 0.35 + 0.8 : dist * 0.3, dist);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(cx, 0.8, 0);
    controls.update();

    const clock = new THREE.Timer();
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      clock.update();
      const t = clock.getElapsed();
      rigClock.value = t;
      for (const { rig, entry } of rigs) {
        entry.poses.forEach((p, i) => p(rig, i, t));
        rig.anim.needsUpdate = true;
        rig.anim2.needsUpdate = true;
      }
      effect.render(scene, camera);
    };
    loop();
    (window as unknown as { __fauna: unknown }).__fauna = { camera, controls, scene };
    return () => {
      cancelAnimationFrame(raf);
      controls.dispose();
      effect.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={ref} className="fixed inset-0" />;
}
