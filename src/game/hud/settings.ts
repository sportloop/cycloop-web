import { colorwayById, colorwaysFor, customPaintConfig, isBuilt } from "../catalog";
import type { HairStyle, KitPattern, RiderAppearance } from "../core/types";
import type { BikeColors } from "../render/bikes/types";
import type { TimeOfDayOption, WeatherOption } from "../render/atmosphere/preferences";

/**
 * Paint choice for one bike: a catalog colourway, or (once the paint shop is
 * live, see `customPaint` in bikes.json) a custom frame/accent pair.
 */
export type BikePaint = { colorway: string } | { custom: BikeColors };

/**
 * A custom paint the player owns. Hook for the future paint shop: purchases
 * append here (no currency system yet, so this stays empty).
 */
export type OwnedPaint = { id: string; frame: string; accent: string; bike?: string };

export type StoredRiderSettings = {
  name: string;
  weight: number;
  height: number;
  jersey: string;
  /** Kit customisation (older saves fall back to DEFAULT_SETTINGS) */
  accent: string;
  kitPattern: KitPattern;
  helmet: string;
  socks: string;
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  /** Bike design id (must be a built catalog model) */
  bike: string;
  /** Chosen paint per bike id, remembered when switching bikes. Missing = first colourway. */
  bikePaints: Record<string, BikePaint>;
  /** Custom paints owned (future paint shop) */
  ownedPaints: OwnedPaint[];
  /** 0..1 */
  difficulty: number;
  bots: number;
  quality: "high" | "low";
  /** Atmosphere: day cycle or a fixed time. */
  timeOfDay: TimeOfDayOption;
  weather: WeatherOption;
  /** Route (and so direction) to ride — see world/routes.ts. */
  routeId: string;
};

const KEY = "cycloop:rider";
const FTP_KEY = "cycloop:ftp";

export const DEFAULT_SETTINGS: StoredRiderSettings = {
  name: "You",
  weight: 75,
  height: 178,
  jersey: "#3b82f6",
  accent: "#f8fafc",
  kitPattern: "solid",
  helmet: "#f8fafc",
  socks: "#f8fafc",
  skin: "#e0b38f",
  hair: "#2a1d17",
  hairStyle: "short",
  bike: "road-endurance",
  bikePaints: {},
  ownedPaints: [],
  difficulty: 0.5,
  bots: 6,
  quality: "high",
  timeOfDay: "dynamic",
  weather: "clear",
  routeId: "island-loop",
};

/**
 * Normalise stored settings: fill defaults, drop unknown/unbuilt bikes and
 * migrate the legacy single `bikeColor` (a frame hex) to a per-bike colourway
 * when it matches one (otherwise the bike's default colourway is used).
 */
export function migrateRiderSettings(raw: Record<string, unknown>): StoredRiderSettings {
  const { bikeColor, ...rest } = raw as Partial<StoredRiderSettings> & { bikeColor?: unknown };
  const s: StoredRiderSettings = {
    ...DEFAULT_SETTINGS,
    ...rest,
    bikePaints: { ...(rest.bikePaints && typeof rest.bikePaints === "object" ? rest.bikePaints : {}) },
    ownedPaints: Array.isArray(rest.ownedPaints) ? rest.ownedPaints : [],
  };
  if (!isBuilt(s.bike)) s.bike = DEFAULT_SETTINGS.bike;
  if (typeof bikeColor === "string" && !s.bikePaints[s.bike]) {
    const match = colorwaysFor(s.bike).find((c) => c.frame.toLowerCase() === bikeColor.toLowerCase());
    if (match) s.bikePaints[s.bike] = { colorway: match.id };
  }
  return s;
}

export function loadRiderSettings(): StoredRiderSettings {
  try {
    return migrateRiderSettings(JSON.parse(localStorage.getItem(KEY) || "{}"));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Is this custom paint usable (shop enabled and the paint owned)? */
export function ownsCustomPaint(s: StoredRiderSettings, paint: BikeColors): boolean {
  if (!customPaintConfig().enabled) return false;
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  return s.ownedPaints.some((p) => eq(p.frame, paint.frame) && eq(p.accent, paint.accent));
}

/** Selected colourway id for a bike ("" when a custom paint is active). */
export function selectedColorwayId(s: StoredRiderSettings, bikeId: string): string {
  const p = s.bikePaints?.[bikeId];
  if (p && "custom" in p && ownsCustomPaint(s, p.custom)) return "";
  return colorwayById(bikeId, p && "colorway" in p ? p.colorway : undefined).id;
}

/** Resolve the frame/accent colours for the selected (or given) bike. */
export function bikeColorsFor(s: StoredRiderSettings, bikeId = s.bike): BikeColors {
  const p = s.bikePaints?.[bikeId];
  if (p && "custom" in p && ownsCustomPaint(s, p.custom)) return { ...p.custom };
  const c = colorwayById(bikeId, p && "colorway" in p ? p.colorway : undefined);
  return { frame: c.frame, accent: c.accent };
}

export function withColorway(s: StoredRiderSettings, bikeId: string, colorway: string): StoredRiderSettings {
  return { ...s, bikePaints: { ...s.bikePaints, [bikeId]: { colorway } } };
}

export function saveRiderSettings(s: StoredRiderSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // storage unavailable
  }
}

/** Shares the FTP set on the /workout page. */
export function loadFtp(): number {
  try {
    const n = Number(localStorage.getItem(FTP_KEY));
    return Number.isFinite(n) && n > 0 ? n : 200;
  } catch {
    return 200;
  }
}

export function saveFtp(ftp: number) {
  try {
    localStorage.setItem(FTP_KEY, String(ftp));
  } catch {
    // storage unavailable
  }
}

export function appearanceFor(
  jersey: string,
  bikeModel: string,
  bikeColor?: string | BikeColors,
  look: Partial<StoredRiderSettings> = {}
): RiderAppearance {
  const k = { ...DEFAULT_SETTINGS, ...look };
  const paint = typeof bikeColor === "string" ? { frame: bikeColor, accent: undefined } : bikeColor;
  return {
    jersey,
    accent: k.accent,
    skin: k.skin,
    bike: paint?.frame ?? "#0f172a",
    ...(paint?.accent ? { bikeAccent: paint.accent } : {}),
    bikeModel,
    kitPattern: k.kitPattern,
    helmet: k.helmet,
    socks: k.socks,
    hair: k.hair,
    hairStyle: k.hairStyle,
  };
}
