"use client";

import { useEffect, useState } from "react";
import * as THREE from "three";
import { ToonPostPipeline } from "../../render/atmosphere/post";
import { bikeById, disposeBikeBuild } from "../../render/bikes";
import type { BikeColors } from "../../render/bikes/types";

/**
 * Side-on bike thumbnails for garage cards, rendered once per (design, paint)
 * with a single shared offscreen WebGL renderer and cached as data URLs.
 * Requests are queued and rendered one per frame so opening the garage never
 * blocks. "Coming soon" cards reuse the archetype's thumbnail (styled as a
 * silhouette in CSS), so planned models cost nothing extra.
 */

const W = 360;
const H = 220;
const cache = new Map<string, string>();
const listeners = new Map<string, Set<(url: string) => void>>();
const queue: { key: string; designId: string; colors: BikeColors }[] = [];
let pump = 0;
let ctx: { renderer: THREE.WebGLRenderer; post: ToonPostPipeline; scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function context() {
  if (ctx) return ctx;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const post = new ToonPostPipeline(renderer, { transparent: true, atmosphere: false, bloom: false });
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight("#eef6ff", "#8aa0b0", 2.1));
  const sun = new THREE.DirectionalLight("#fff4d8", 2.0);
  sun.position.set(3, 4, 1.5);
  scene.add(sun);
  // Side view from the drive side; bikes span roughly z ±0.9, y 0..1.15.
  // (Perspective with a narrow FOV: the ink pass assumes perspective depth.)
  const fov = 18;
  const camera = new THREE.PerspectiveCamera(fov, W / H, 0.5, 20);
  const dist = 1.0 / (Math.tan(THREE.MathUtils.degToRad(fov / 2)) * (W / H));
  camera.position.set(dist, 0.56, 0);
  camera.lookAt(0, 0.56, 0);
  ctx = { renderer, post, scene, camera };
  return ctx;
}

/** Free the thumbnail renderer when the garage closes (cache is kept). */
function scheduleRelease() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (queue.length || !ctx) return;
    ctx.post.dispose();
    ctx.renderer.dispose();
    ctx.renderer.forceContextLoss();
    ctx = null;
  }, 4000);
}

function renderOne(designId: string, colors: BikeColors): string {
  const { renderer, post, scene, camera } = context();
  const build = bikeById(designId).build(colors);
  const group = new THREE.Group();
  group.add(build.frame, build.rearWheel, build.frontWheel, ...build.cranks);
  // Pedals level, wheels static.
  build.cranks[0].rotation.x = Math.PI / 2;
  build.cranks[1].rotation.x = -Math.PI / 2;
  scene.add(group);
  post.render(scene, camera);
  const url = renderer.domElement.toDataURL("image/png");
  scene.remove(group);
  disposeBikeBuild(build);
  return url;
}

function step() {
  pump = 0;
  const job = queue.shift();
  if (!job) {
    scheduleRelease();
    return;
  }
  if (!cache.has(job.key)) {
    try {
      cache.set(job.key, renderOne(job.designId, job.colors));
    } catch {
      cache.set(job.key, "");
    }
  }
  const url = cache.get(job.key)!;
  listeners.get(job.key)?.forEach((fn) => fn(url));
  listeners.delete(job.key);
  pump = requestAnimationFrame(step);
}

export function thumbKey(designId: string, colors: BikeColors) {
  return `${designId}|${colors.frame}|${colors.accent}`;
}

function request(designId: string, colors: BikeColors, onReady: (url: string) => void): () => void {
  const key = thumbKey(designId, colors);
  const hit = cache.get(key);
  if (hit !== undefined) {
    onReady(hit);
    return () => {};
  }
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
    queue.push({ key, designId, colors });
  }
  set.add(onReady);
  if (!pump) pump = requestAnimationFrame(step);
  const s = set;
  return () => {
    s.delete(onReady);
    if (!s.size) {
      listeners.delete(key);
      const i = queue.findIndex((q) => q.key === key);
      if (i >= 0) queue.splice(i, 1);
    }
  };
}

/** Data URL of a bike thumbnail (null while rendering). */
export function useBikeThumb(designId: string, colors: BikeColors): string | null {
  const key = thumbKey(designId, colors);
  const [url, setUrl] = useState<string | null>(() => cache.get(key) ?? null);
  useEffect(() => {
    setUrl(cache.get(key) ?? null);
    return request(designId, colors, setUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return url;
}
