import { BIKES, bikeById, isRegistered } from "../render/bikes";
import type { BikeColors, BikeDesign } from "../render/bikes/types";
import { BRANDS, CUSTOM_PAINT, MODELS, brandById, modelById, type BikeModel, type Brand, type Colorway } from "./data";

/**
 * Bike catalog (registry-aware). UI code should import from here.
 * Everything exported is free of internal licensing fields (see ./data.ts).
 */
export * from "./data";

/** Display order for category filters. */
export const CATEGORY_ORDER = [
  "road",
  "aero",
  "tt",
  "gravel",
  "cyclocross",
  "mtb",
  "classic",
  "track",
  "touring",
  "city",
  "fat",
  "e-bike",
] as const;

export const CATEGORY_LABEL: Record<string, string> = {
  road: "Road",
  aero: "Aero",
  tt: "Time trial",
  gravel: "Gravel",
  cyclocross: "Cyclocross",
  mtb: "Mountain",
  classic: "Classic",
  track: "Track",
  touring: "Touring",
  city: "City",
  fat: "Fat",
  "e-bike": "E-bike",
};

/** Built = catalog status "built" AND a design with that id is registered. */
export function isBuilt(id: string | undefined): boolean {
  return modelById(id)?.status === "built" && isRegistered(id);
}

/** Brands that have at least one model, house brand first, then catalog order. */
export function catalogBrands(): Brand[] {
  return BRANDS.filter((b) => MODELS.some((m) => m.brand === b.id));
}

/** A brand's models: built first, then by priority, then catalog order. */
export function modelsByBrand(brandId: string): BikeModel[] {
  return sortModels(MODELS.filter((m) => m.brand === brandId));
}

export function modelsByCategory(category: string): BikeModel[] {
  return sortModels(MODELS.filter((m) => m.category === category));
}

/** Every model (built first, then by priority). */
export function allModels(): BikeModel[] {
  return sortModels([...MODELS]);
}

export function builtModels(): BikeModel[] {
  return MODELS.filter((m) => isBuilt(m.id));
}

/** Categories that have at least one model, in display order. */
export function catalogCategories(): string[] {
  const used = new Set(MODELS.map((m) => m.category));
  return CATEGORY_ORDER.filter((c) => used.has(c));
}

function sortModels(list: BikeModel[]) {
  const index = new Map(MODELS.map((m, i) => [m.id, i]));
  return list.sort(
    (a, b) => +isBuilt(b.id) - +isBuilt(a.id) || a.priority - b.priority || index.get(a.id)! - index.get(b.id)!
  );
}

/** The design that renders a model: itself when built, otherwise its archetype. */
export function designFor(id: string): BikeDesign {
  if (isRegistered(id)) return bikeById(id);
  return bikeById(modelById(id)?.archetype);
}

/** Preset paints; falls back to the design's `defaultColors` if the catalog list is empty. */
export function colorwaysFor(id: string): Colorway[] {
  const ways = modelById(id)?.colorways ?? [];
  if (ways.length) return ways;
  const d = designFor(id);
  return [{ id: "factory", name: "Factory", ...d.defaultColors }];
}

export function colorwayById(bikeId: string, colorwayId: string | undefined): Colorway {
  const ways = colorwaysFor(bikeId);
  return ways.find((c) => c.id === colorwayId) ?? ways[0];
}

export function colorsOf(c: Colorway): BikeColors {
  return { frame: c.frame, accent: c.accent };
}

/** Brand display name for a model (house bikes show the house brand). */
export function brandOf(model: BikeModel): Brand | undefined {
  return brandById(model.brand);
}

export function customPaintConfig() {
  return CUSTOM_PAINT;
}

/** Registered design ids (for consistency checks). */
export function registeredDesignIds(): string[] {
  return BIKES.map((b) => b.id);
}
