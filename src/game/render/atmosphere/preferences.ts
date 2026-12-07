/**
 * Player-facing atmosphere options (lobby) and a tiny live store the
 * atmosphere system reads every frame, so lobby changes apply immediately.
 */
export type TimeOfDayOption = "dynamic" | "morning" | "noon" | "golden" | "night";
export type WeatherOption = "clear" | "cloudy" | "rain" | "mist" | "random";
export type WeatherKind = Exclude<WeatherOption, "random">;

export const TIME_OF_DAY_OPTIONS: { id: TimeOfDayOption; label: string }[] = [
  { id: "dynamic", label: "Dynamic (cycle)" },
  { id: "morning", label: "Morning" },
  { id: "noon", label: "Noon" },
  { id: "golden", label: "Golden hour" },
  { id: "night", label: "Night" },
];

export const WEATHER_OPTIONS: { id: WeatherOption; label: string }[] = [
  { id: "clear", label: "Clear" },
  { id: "cloudy", label: "Cloudy" },
  { id: "rain", label: "Light rain" },
  { id: "mist", label: "Morning mist" },
  { id: "random", label: "Random" },
];

/** Fixed hours for the non-dynamic options. */
export const FIXED_HOURS: Record<Exclude<TimeOfDayOption, "dynamic">, number> = {
  morning: 8.2,
  noon: 12.5,
  golden: 18.55,
  night: 22.5,
};

export type AtmospherePreferences = {
  /** An option id, or an explicit hour 0..24 (dev tools). */
  time: TimeOfDayOption | number;
  weather: WeatherOption;
  /** Dynamic cycle speed multiplier (dev tools). */
  timeScale: number;
};

const prefs: AtmospherePreferences = { time: "dynamic", weather: "clear", timeScale: 1 };
let version = 0;

export function setAtmospherePreferences(p: Partial<AtmospherePreferences>) {
  Object.assign(prefs, p);
  version += 1;
}

export function getAtmospherePreferences(): Readonly<AtmospherePreferences> {
  return prefs;
}

export function atmospherePreferencesVersion() {
  return version;
}
