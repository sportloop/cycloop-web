import * as THREE from "three";
import { createRng } from "../../core/math";
import type { WeatherKind } from "../environment";
import { createClouds, createSky } from "../sky";
import type { FrameContext, SystemInit, WorldSystem } from "../systems";
import { applyAtmosphere, applyInkMask } from "../toon";
import { createCycleSample, dynamicHour, moonDirectionAt, sampleCycle, sunDirectionAt } from "./cycle";
import {
  FIXED_HOURS,
  atmospherePreferencesVersion,
  getAtmospherePreferences,
  setAtmospherePreferences,
  type TimeOfDayOption,
  type WeatherOption,
} from "./preferences";
import { installShadowConditioning, snapToShadowTexels } from "./shadows";
import { ATMO_UNIFORMS } from "./uniforms";

// Before any program compiles: grazing-angle / box-edge shadow fade (see ./shadows).
installShadowConditioning();

/** Things built outside the atmosphere area that it needs to drive. */
export type AtmosphereTargets = { water?: THREE.ShaderMaterial };

type WeatherLook = {
  cover: number;
  shadow: number;
  overcast: number;
  rain: number;
  mist: number;
  wind: number;
  fogNear: number;
  fogFar: number;
};

const WEATHER: Record<WeatherKind, WeatherLook> = {
  clear: { cover: 0.32, shadow: 0.42, overcast: 0, rain: 0, mist: 0, wind: 0.3, fogNear: 350, fogFar: 3800 },
  cloudy: { cover: 0.85, shadow: 0.5, overcast: 0.35, rain: 0, mist: 0.05, wind: 0.45, fogNear: 280, fogFar: 3000 },
  rain: { cover: 1, shadow: 0.25, overcast: 0.72, rain: 0.85, mist: 0.25, wind: 0.6, fogNear: 90, fogFar: 1400 },
  mist: { cover: 0.45, shadow: 0.3, overcast: 0.2, rain: 0, mist: 1, wind: 0.08, fogNear: 140, fogFar: 2200 },
};

function readStoredPreferences() {
  try {
    const raw = JSON.parse(localStorage.getItem("cycloop:rider") || "{}") as { timeOfDay?: TimeOfDayOption; weather?: WeatherOption };
    setAtmospherePreferences({ time: raw.timeOfDay ?? "dynamic", weather: raw.weather ?? "clear" });
  } catch {
    // storage unavailable
  }
}

function readUrlOverrides() {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return;
  const q = new URLSearchParams(window.location.search);
  const tod = q.get("tod");
  if (tod) setAtmospherePreferences({ time: Number.isFinite(Number(tod)) ? Number(tod) : (tod as TimeOfDayOption) });
  const weather = q.get("weather");
  if (weather) setAtmospherePreferences({ weather: weather as WeatherOption });
  const ts = q.get("timescale");
  if (ts) setAtmospherePreferences({ timeScale: Number(ts) || 1 });
}

const lerp = THREE.MathUtils.lerp;
/** Frame-rate independent approach. */
const approach = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

/**
 * Time of day + weather: advances `env`, drives sky, sun/moon light, fog,
 * clouds (+ their shadows), water colours and the post grade.
 */
export function createSkySystem(init: SystemInit): WorldSystem {
  const { env, scene, quality } = init;
  if (atmospherePreferencesVersion() === 0) readStoredPreferences();
  readUrlOverrides();

  const group = new THREE.Group();
  group.name = "atmosphere-sky";

  const sky = createSky(env.sunDirection);
  group.add(sky.mesh);
  const clouds = createClouds(createRng(77), 44);
  group.add(clouds.mesh);

  const hemi = new THREE.HemisphereLight("#d6efff", "#7fae4a", 1.6);
  const key = new THREE.DirectionalLight("#fff4d8", 2.2);
  key.castShadow = true;
  const shadowSize = quality === "high" ? 2048 : 1024;
  key.shadow.mapSize.set(shadowSize, shadowSize);
  const sc = key.shadow.camera;
  sc.left = -70;
  sc.right = 70;
  sc.top = 70;
  sc.bottom = -70;
  sc.near = 1;
  sc.far = 600;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.6;
  group.add(hemi, key, key.target);

  if (!(scene.fog instanceof THREE.Fog)) scene.fog = new THREE.Fog("#c9ecff", 350, 3800);
  const fog = scene.fog as THREE.Fog;
  if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color();
  const background = scene.background as THREE.Color;

  const targets = (scene.userData.atmosphere ?? {}) as AtmosphereTargets;
  const look = createCycleSample();
  const moon = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const grey = new THREE.Color();
  const tmpColor = new THREE.Color();
  const drift = new THREE.Vector2();

  let hour = -1;
  let resolvedWeather: WeatherKind = "clear";
  let weatherFor = "";
  let overcast = 0;
  let cover = env.cloudCover;
  let shadowStrength = 0.4;
  let windBase = 0.3;
  let fogNear = 350;
  let fogFar = 3800;
  let frame = 0;
  let lastPatch = 0;
  const patched = new WeakSet<THREE.Material>();

  const resolveWeather = (w: WeatherOption): WeatherKind => {
    if (w !== "random") return w;
    if (weatherFor !== "random") {
      // Cosmetic but stable for everyone within the same hour of the day.
      const rng = createRng(Math.floor(Date.now() / 3.6e6));
      const kinds: WeatherKind[] = ["clear", "clear", "cloudy", "rain", "mist"];
      resolvedWeather = kinds[Math.floor(rng() * kinds.length) % kinds.length];
    }
    return resolvedWeather;
  };

  /** Give lit/opt-out materials built outside toon.ts their atmosphere patches. */
  const patchScene = () => {
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh && !(o as THREE.Points).isPoints && !(o as THREE.Line).isLine) return;
      const meshOptOut = (o.userData.outlineParameters as { visible?: boolean } | undefined)?.visible === false;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m || patched.has(m)) continue;
        patched.add(m);
        applyAtmosphere(m);
        const optOut = meshOptOut || (m.userData.outlineParameters as { visible?: boolean } | undefined)?.visible === false;
        // Sky and water write their own (zero) ink mask.
        if (optOut && m !== sky.material && m !== targets.water) applyInkMask(m);
      }
    });
  };

  return {
    name: "atmosphere-sky",
    object: group,
    update(ctx: FrameContext) {
      const dt = Math.min(ctx.dt, 0.25);
      const prefs = getAtmospherePreferences();
      frame += 1;
      // Patch materials once everything exists, then occasionally for late arrivals.
      if (frame === 1 || ctx.time - lastPatch > 4) {
        lastPatch = ctx.time;
        patchScene();
      }

      // --- Time of day -------------------------------------------------------
      const targetHour =
        typeof prefs.time === "number"
          ? prefs.time
          : prefs.time === "dynamic"
            ? dynamicHour(ctx.time * prefs.timeScale)
            : FIXED_HOURS[prefs.time];
      if (hour < 0 || prefs.time === "dynamic" || typeof prefs.time === "number") hour = targetHour;
      else {
        let delta = targetHour - hour;
        delta = ((delta + 36) % 24) - 12;
        hour = Math.abs(delta) < 0.02 ? targetHour : (hour + Math.sign(delta) * Math.min(Math.abs(delta), 6 * dt) + 24) % 24;
      }
      env.timeOfDay = hour;
      sunDirectionAt(hour, env.sunDirection);
      moonDirectionAt(env.sunDirection, moon);
      const sunY = env.sunDirection.y;
      env.daylight = THREE.MathUtils.smoothstep(sunY, -0.1, 0.2);
      const night = 1 - env.daylight;
      const sunIsKey = sunY > -0.04;
      env.keyLightDirection.copy(sunIsKey ? env.sunDirection : moon);
      const keyFade = sunIsKey ? THREE.MathUtils.smoothstep(sunY, -0.04, 0.1) : THREE.MathUtils.smoothstep(-sunY, 0.04, 0.16);

      // --- Weather -------------------------------------------------------------
      const kind = resolveWeather(prefs.weather);
      weatherFor = prefs.weather;
      env.weather = kind;
      const w = WEATHER[kind];
      const first = frame === 1;
      const r = (cur: number, target: number, rate: number) => (first ? target : approach(cur, target, rate, dt));
      cover = r(cover, w.cover, 0.15);
      overcast = r(overcast, w.overcast, 0.15);
      shadowStrength = r(shadowStrength, w.shadow, 0.3);
      windBase = r(windBase, w.wind, 0.1);
      fogNear = r(fogNear, w.fogNear, 0.2);
      fogFar = r(fogFar, w.fogFar, 0.2);
      env.rain = r(env.rain, w.rain, 0.08);
      env.mist = r(env.mist, w.mist * (0.6 + 0.4 * night + 0.4 * (1 - THREE.MathUtils.smoothstep(hour, 7, 11))), 0.1);
      env.cloudCover = cover;
      // Wet quickly while raining, dry slowly afterwards.
      if (env.rain > 0.15) env.wetness = Math.min(1, env.wetness + (dt / 40) * env.rain);
      else env.wetness = Math.max(0, env.wetness - dt / 200);

      // Wind: slowly veering direction, layered gusts.
      const t = ctx.time;
      const ang = 0.64 + 0.35 * Math.sin(t * 0.013) + 0.1 * Math.sin(t * 0.07);
      env.wind.x = Math.cos(ang);
      env.wind.z = Math.sin(ang);
      const gust = Math.max(0, Math.sin(t * 0.37) * Math.sin(t * 0.113 + 1.3)) * 0.45 + 0.12 * Math.sin(t * 1.7) * Math.sin(t * 0.53);
      env.wind.strength = THREE.MathUtils.clamp(windBase * (0.8 + gust), 0, 1);

      // --- Look ------------------------------------------------------------------
      sampleCycle(hour, look);
      // Overcast: greyer, flatter sky and light.
      const oc = overcast;
      for (const c of [look.skyTop, look.skyMid, look.horizon, look.fog, look.cloud]) {
        const l = c.r * 0.3 + c.g * 0.55 + c.b * 0.15;
        grey.setRGB(l, l, l * 1.06);
        c.lerp(grey, oc * 0.75);
      }
      look.skyTop.lerp(look.skyMid, oc * 0.5);

      // Lights.
      key.color.copy(look.key);
      key.intensity = look.keyI * keyFade * (1 - oc * 0.6);
      hemi.color.copy(look.hemiSky);
      hemi.groundColor.copy(look.hemiGround);
      hemi.intensity = look.hemiI * (1 + oc * 0.15);
      key.castShadow = key.intensity > 0.05;
      ctx.camera.getWorldDirection(forward);
      key.target.position.copy(ctx.cameraPosition).addScaledVector(forward, 25);
      // Whole shadow texels only: shadow edges stay put instead of crawling as the camera moves.
      snapToShadowTexels(key.target.position, env.keyLightDirection, (sc.right - sc.left) / key.shadow.mapSize.x);
      key.position.copy(key.target.position).addScaledVector(env.keyLightDirection, 300);
      key.target.updateMatrixWorld();

      // Fog / background.
      fog.color.copy(look.fog);
      fog.near = fogNear;
      fog.far = fogFar;
      background.copy(look.horizon);

      // Sky dome.
      const su = sky.material.uniforms;
      sky.mesh.position.copy(ctx.cameraPosition);
      su.top.value.copy(look.skyTop);
      su.mid.value.copy(look.skyMid);
      su.horizon.value.copy(look.horizon);
      su.sunColor.value.copy(look.key).lerp(tmpColor.setRGB(1, 0.95, 0.85), sunIsKey ? 0 : 1);
      su.sunDir.value.copy(env.sunDirection);
      su.moonDir.value.copy(moon);
      su.night.value = THREE.MathUtils.smoothstep(night, 0.3, 0.9);
      su.overcast.value = oc;
      su.time.value = t;

      // Clouds drift with the wind (cosmetic) and their shadows follow.
      drift.x += env.wind.x * (3 + env.wind.strength * 8) * dt;
      drift.y += env.wind.z * (3 + env.wind.strength * 8) * dt;
      clouds.uniforms.cloudDrift.value.copy(drift);
      clouds.uniforms.cloudCam.value.set(ctx.cameraPosition.x, ctx.cameraPosition.z);
      clouds.uniforms.cloudCover.value = cover;
      clouds.material.emissive.copy(look.cloud);
      clouds.material.color.setRGB(1, 1, 1).lerp(tmpColor.setRGB(0.62, 0.64, 0.7), oc);

      // Shared toon uniforms.
      const U = ATMO_UNIFORMS;
      U.atmoTime.value = t;
      U.atmoCloud.value.set(-drift.x, -drift.y, cover, shadowStrength * keyFade);
      U.atmoWet.value = env.wetness;
      U.atmoSky.value.copy(look.horizon);
      U.atmoKeyDir.value.copy(env.keyLightDirection);
      U.atmoKeyColor.value.copy(look.key).multiplyScalar(key.intensity * 0.9);
      U.atmoGlow.value = 1 + 2.2 * THREE.MathUtils.smoothstep(night, 0.15, 0.8);

      // Water.
      const water = targets.water;
      if (water) {
        const wu = water.uniforms;
        wu.sky.value.copy(look.horizon);
        wu.sunDir.value.copy(env.keyLightDirection);
        wu.tint.value.copy(look.water).lerp(grey.setRGB(0.75, 0.78, 0.82), oc * 0.5);
        wu.sparkle.value.copy(look.key).multiplyScalar(lerp(1.2, 2.4, keyFade) * (1 - oc * 0.7));
        wu.rain.value = env.rain;
      }

      // Post grade.
      const p = env.post;
      p.exposure = look.exposure * (1 + oc * 0.06);
      p.saturation = look.saturation * (1 - oc * 0.2);
      p.contrast = look.contrast;
      p.lift.copy(look.lift);
      p.gain.copy(look.gain);
      p.bloom = lerp(0.45, 0.85, night) * (1 - oc * 0.3);
      const mistCol = tmpColor.copy(look.fog).lerp(grey.setRGB(1, 1, 1), 0.25 * env.daylight);
      p.mistColor.copy(mistCol);
      p.mistDensity = 0.0012 + env.mist * 0.03 + env.rain * 0.004;
      p.mistFalloff = lerp(60, 14, env.mist);
    },
    dispose() {
      sky.mesh.geometry.dispose();
      sky.material.dispose();
      clouds.mesh.geometry.dispose();
      clouds.material.dispose();
      key.dispose();
      key.shadow.map?.dispose();
    },
  };
}
