import * as THREE from "three";

/**
 * Day-cycle look table. Colours are authored in sRGB hex and interpolated in
 * linear space. Night stays a readable blue/purple — never black.
 */
type Key = {
  h: number;
  skyTop: string;
  skyMid: string;
  horizon: string;
  fog: string;
  key: string;
  keyI: number;
  hemiSky: string;
  hemiGround: string;
  hemiI: number;
  cloud: string;
  water: string;
  exposure: number;
  saturation: number;
  contrast: number;
  lift: string;
  gain: string;
};

const KEYS: Key[] = [
  { h: 0, skyTop: "#121a52", skyMid: "#25307a", horizon: "#4a4a96", fog: "#343a66", key: "#c8d2f0", keyI: 1.25, hemiSky: "#8e96c4", hemiGround: "#3a4050", hemiI: 1.25, cloud: "#4a4f8e", water: "#6a78c8", exposure: 1.3, saturation: 0.9, contrast: 1.04, lift: "#0c0c24", gain: "#dfe3f6" },
  { h: 4.6, skyTop: "#141c58", skyMid: "#2a347e", horizon: "#56509c", fog: "#343a66", key: "#c8d2f0", keyI: 1.2, hemiSky: "#8e96c4", hemiGround: "#3a4050", hemiI: 1.2, cloud: "#4f5492", water: "#6a78c8", exposure: 1.3, saturation: 0.9, contrast: 1.04, lift: "#0c0c24", gain: "#dfe3f6" },
  { h: 5.6, skyTop: "#2b3a8a", skyMid: "#6a64b4", horizon: "#f0a0a8", fog: "#9a8cc0", key: "#ffb08a", keyI: 0.6, hemiSky: "#b0a0d8", hemiGround: "#4a5060", hemiI: 1.25, cloud: "#c09ac0", water: "#9a9ad8", exposure: 1.15, saturation: 1.05, contrast: 1.03, lift: "#160c30", gain: "#f2dcff" },
  { h: 6.6, skyTop: "#3c6cd0", skyMid: "#8fa8e8", horizon: "#ffc89c", fog: "#f2d0bc", key: "#ffc08a", keyI: 1.7, hemiSky: "#f0d6e4", hemiGround: "#6a8a50", hemiI: 1.35, cloud: "#ffd2c4", water: "#d8d8f0", exposure: 1.05, saturation: 1.08, contrast: 1.03, lift: "#0e0618", gain: "#fff0e6" },
  { h: 8.5, skyTop: "#2a70e0", skyMid: "#62ace8", horizon: "#cdeaff", fog: "#d2ecff", key: "#fff0d8", keyI: 2.1, hemiSky: "#d8eeff", hemiGround: "#7fae4a", hemiI: 1.55, cloud: "#a8c8ee", water: "#ffffff", exposure: 1.0, saturation: 1.06, contrast: 1.02, lift: "#000008", gain: "#fbfdff" },
  { h: 12.5, skyTop: "#1f6fe0", skyMid: "#55a8f5", horizon: "#bfeaff", fog: "#c9ecff", key: "#fff4d8", keyI: 2.2, hemiSky: "#d6efff", hemiGround: "#7fae4a", hemiI: 1.6, cloud: "#9fc4ec", water: "#ffffff", exposure: 1.0, saturation: 1.05, contrast: 1.02, lift: "#000000", gain: "#ffffff" },
  { h: 16.5, skyTop: "#1f6ad8", skyMid: "#5ca6f0", horizon: "#d4ecff", fog: "#d4ecfa", key: "#fff0cc", keyI: 2.2, hemiSky: "#e0efff", hemiGround: "#84ac48", hemiI: 1.55, cloud: "#a8c4e8", water: "#ffffff", exposure: 1.0, saturation: 1.06, contrast: 1.02, lift: "#040000", gain: "#fffaf0" },
  { h: 18.3, skyTop: "#2f6ad0", skyMid: "#9fb2e4", horizon: "#ffd49a", fog: "#f4dcc4", key: "#ffbc6c", keyI: 2.5, hemiSky: "#f0e0d4", hemiGround: "#86a044", hemiI: 1.45, cloud: "#ffc8a8", water: "#fff0dc", exposure: 1.02, saturation: 1.08, contrast: 1.04, lift: "#100400", gain: "#fff0d8" },
  { h: 19.3, skyTop: "#2c3a8c", skyMid: "#9a78b8", horizon: "#ff8c6c", fog: "#c4949c", key: "#ff7c56", keyI: 1.3, hemiSky: "#c4aed4", hemiGround: "#4a4a48", hemiI: 1.25, cloud: "#e0a0a8", water: "#e0b0d0", exposure: 1.08, saturation: 1.02, contrast: 1.04, lift: "#180828", gain: "#fff0ee" },
  { h: 20.4, skyTop: "#18205e", skyMid: "#3a3a8a", horizon: "#7a5aa0", fog: "#343a66", key: "#c8d2f0", keyI: 1.1, hemiSky: "#8e96c4", hemiGround: "#3a4050", hemiI: 1.2, cloud: "#5a5a98", water: "#7a7ac8", exposure: 1.25, saturation: 0.9, contrast: 1.04, lift: "#0c0c24", gain: "#dfe3f6" },
];

export type CycleSample = {
  skyTop: THREE.Color;
  skyMid: THREE.Color;
  horizon: THREE.Color;
  fog: THREE.Color;
  key: THREE.Color;
  keyI: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiI: number;
  cloud: THREE.Color;
  water: THREE.Color;
  exposure: number;
  saturation: number;
  contrast: number;
  lift: THREE.Color;
  gain: THREE.Color;
};

const COLOR_FIELDS = ["skyTop", "skyMid", "horizon", "fog", "key", "hemiSky", "hemiGround", "cloud", "water", "lift", "gain"] as const;
const NUM_FIELDS = ["keyI", "hemiI", "exposure", "saturation", "contrast"] as const;

// Pre-convert to linear colours once.
const LINEAR = KEYS.map((k) => {
  const c: Record<string, THREE.Color> = {};
  for (const f of COLOR_FIELDS) c[f] = new THREE.Color(k[f]);
  return c;
});

export function createCycleSample(): CycleSample {
  const s = {} as CycleSample;
  for (const f of COLOR_FIELDS) s[f] = new THREE.Color();
  for (const f of NUM_FIELDS) s[f] = 0;
  return s;
}

/** Interpolate the look table at `hour` (wraps around midnight). */
export function sampleCycle(hour: number, out: CycleSample) {
  const h = ((hour % 24) + 24) % 24;
  let i = KEYS.length - 1;
  for (let k = 0; k < KEYS.length; k += 1) if (KEYS[k].h <= h) i = k;
  const j = (i + 1) % KEYS.length;
  const h0 = KEYS[i].h;
  const h1 = j === 0 ? KEYS[0].h + 24 : KEYS[j].h;
  const t = THREE.MathUtils.smoothstep(h, h0, h1);
  for (const f of COLOR_FIELDS) out[f].copy(LINEAR[i][f]).lerp(LINEAR[j][f], t);
  for (const f of NUM_FIELDS) out[f] = KEYS[i][f] + (KEYS[j][f] - KEYS[i][f]) * t;
  return out;
}

/** Direction towards the sun at `hour` (sunrise ≈ 6.2, sunset ≈ 19.3). */
export function sunDirectionAt(hour: number, out: THREE.Vector3) {
  const a = ((hour - 12.75) / 24) * Math.PI * 2;
  const y = 0.72 * (Math.cos(a) + 0.139);
  return out.set(Math.sin(a) * 0.9, y, 0.45 + 0.35 * Math.cos(a)).normalize();
}

/** Moon: roughly opposite the sun, always reasonably high while it's night. */
export function moonDirectionAt(sun: THREE.Vector3, out: THREE.Vector3) {
  return out.set(-sun.x * 0.8 + 0.25, Math.max(0.35, -sun.y * 0.9 + 0.15), -sun.z * 0.6 + 0.3).normalize();
}

/**
 * Dynamic cycle: world seconds → hour. ~1 game hour per real minute in the
 * day, nights pass three times faster. Pure function of world time.
 */
export function dynamicHour(seconds: number, startHour = 9.5) {
  // Integrate a piecewise rate over one 24h loop.
  const dayRate = 1 / 60; // hours per second
  const nightRate = 3 / 60;
  const isNight = (h: number) => h >= 20.6 || h < 5.2;
  // Total loop length in seconds.
  const nightHours = 24 - 20.6 + 5.2;
  const loop = (24 - nightHours) / dayRate + nightHours / nightRate;
  let t = ((seconds % loop) + loop) % loop;
  let h = startHour;
  // Walk in at most a few steps (segments of the day).
  for (let guard = 0; guard < 6 && t > 0; guard += 1) {
    const night = isNight(h);
    const rate = night ? nightRate : dayRate;
    const boundary = night ? (h >= 20.6 ? 24 + 5.2 : 5.2) : 20.6;
    const hoursLeft = (boundary - h + 24) % 24 || 24;
    const need = hoursLeft / rate;
    if (t <= need) {
      h += t * rate;
      t = 0;
    } else {
      h += hoursLeft;
      t -= need;
    }
    h %= 24;
  }
  return h;
}
