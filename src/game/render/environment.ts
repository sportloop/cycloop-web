import * as THREE from "three";

export type WeatherKind = "clear" | "cloudy" | "rain" | "mist";

/** Post-processing / grading parameters written by the atmosphere system. */
export type AtmospherePost = {
  exposure: number;
  saturation: number;
  contrast: number;
  lift: THREE.Color;
  gain: THREE.Color;
  bloom: number;
  mistDensity: number;
  mistFalloff: number;
  mistColor: THREE.Color;
};

/**
 * Shared, per-frame environment state (time of day, weather, wind). Owned and
 * advanced by the atmosphere system; read by everything else (flora sway,
 * fauna behaviour, lamps, particles). Mutated in place — don't hold copies.
 */
export type EnvironmentState = {
  /** Hours, 0..24. */
  timeOfDay: number;
  /** 0 = night, 1 = full day. Smooth. */
  daylight: number;
  /** Unit vector pointing *towards* the sun (below the horizon at night). */
  sunDirection: THREE.Vector3;
  /** 0 = dry, 1 = soaked. Can feed rolling resistance later. */
  wetness: number;
  /** 0..1 rain intensity. */
  rain: number;
  /** 0..1 low mist / haze. */
  mist: number;
  /** Wind direction (unit, XZ) and strength 0..1 (gusts included). */
  wind: { x: number; z: number; strength: number };
  /** Direction towards the dominant light (sun by day, moon by night). Shadows follow it. */
  keyLightDirection: THREE.Vector3;
  /** 0..1 sky cloud cover. */
  cloudCover: number;
  /** Current (resolved) weather. */
  weather: WeatherKind;
  /** Colour grade / mist for the post pipeline. */
  post: AtmospherePost;
};

export function createEnvironmentState(): EnvironmentState {
  const sun = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();
  return {
    timeOfDay: 11,
    daylight: 1,
    sunDirection: sun,
    wetness: 0,
    rain: 0,
    mist: 0,
    wind: { x: 0.8, z: 0.6, strength: 0.35 },
    keyLightDirection: sun.clone(),
    cloudCover: 0.3,
    weather: "clear",
    post: {
      exposure: 1,
      saturation: 1.05,
      contrast: 1.02,
      lift: new THREE.Color(0, 0, 0),
      gain: new THREE.Color(1, 1, 1),
      bloom: 0.5,
      mistDensity: 0,
      mistFalloff: 40,
      mistColor: new THREE.Color(0.8, 0.85, 0.95),
    },
  };
}
