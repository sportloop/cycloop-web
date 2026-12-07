import raw from "./bikes.json";

/**
 * Pure catalog data (no renderer imports) — safe to import from anywhere,
 * including `render/bikes/*`. Registry-aware helpers live in `./index.ts`.
 *
 * `realBrand` / `realModel` in bikes.json are INTERNAL (licensing swap) and are
 * stripped here: nothing exported from this module carries them.
 */

export type WordmarkSpec = {
  case: "upper" | "lower" | "title";
  weight: number;
  italic: boolean;
  /** Letter spacing in em */
  tracking: number;
  /** Free-text design intent, mapped to a font stack by `wordmarkFont` */
  feel: string;
};

export type Brand = {
  id: string;
  name: string;
  wordmark: WordmarkSpec;
  signature: string[];
};

export type Colorway = {
  id: string;
  name: string;
  frame: string;
  accent: string;
};

export type BikeStatus = "built" | "planned";

export type BikeModel = {
  id: string;
  brand: string;
  name: string;
  category: string;
  role?: string;
  /** Id of an existing design whose silhouette stands in for this model */
  archetype: string;
  status: BikeStatus;
  priority: number;
  signature: string[];
  colorways: Colorway[];
};

export type CustomPaintConfig = {
  enabled: boolean;
  currency: string;
  price: number;
};

type RawBrand = Brand & { realBrand?: string };
type RawModel = Omit<BikeModel, "signature"> & { realModel?: string; signature?: string[] };
type RawCatalog = { version: number; customPaint: CustomPaintConfig; brands: RawBrand[]; models: RawModel[] };

const RAW = raw as unknown as RawCatalog;

function cleanBrand(b: RawBrand): Brand {
  return {
    id: b.id,
    name: b.name,
    wordmark: { ...b.wordmark },
    signature: [...(b.signature ?? [])],
  };
}

function cleanModel(m: RawModel): BikeModel {
  return {
    id: m.id,
    brand: m.brand,
    name: m.name,
    category: m.category,
    ...(m.role ? { role: m.role } : {}),
    archetype: m.archetype,
    status: m.status,
    priority: m.priority,
    signature: [...(m.signature ?? [])],
    colorways: (m.colorways ?? []).map((c) => ({ id: c.id, name: c.name, frame: c.frame, accent: c.accent })),
  };
}

export const CATALOG_VERSION: number = RAW.version;
export const BRANDS: readonly Brand[] = RAW.brands.map(cleanBrand);
export const MODELS: readonly BikeModel[] = RAW.models.map(cleanModel);
export const CUSTOM_PAINT: CustomPaintConfig = { ...RAW.customPaint };

const brandMap = new Map(BRANDS.map((b) => [b.id, b]));
const modelMap = new Map(MODELS.map((m) => [m.id, m]));

export function brandById(id: string | undefined): Brand | undefined {
  return id ? brandMap.get(id) : undefined;
}

export function modelById(id: string | undefined): BikeModel | undefined {
  return id ? modelMap.get(id) : undefined;
}

/** CSS / canvas font stack that echoes a wordmark's `feel` (system fonts only). */
export function wordmarkFont(spec: WordmarkSpec): string {
  const f = spec.feel.toLowerCase();
  if (f.includes("serif") && !f.includes("sans")) return "Didot, 'Bodoni 72', Georgia, 'Times New Roman', serif";
  if (f.includes("rounded") || f.includes("round"))
    return "'Arial Rounded MT Bold', 'Nunito', 'Varela Round', 'Trebuchet MS', sans-serif";
  if (f.includes("squared") || f.includes("industrial") || f.includes("technical") || f.includes("block"))
    return "'Arial Black', 'Helvetica Neue', Impact, Arial, sans-serif";
  if (f.includes("geometric") || f.includes("wide")) return "Futura, 'Century Gothic', Avenir, 'Trebuchet MS', sans-serif";
  return "'Helvetica Neue', Helvetica, Arial, sans-serif";
}

/** Apply the spec's letter case to a display name. */
export function wordmarkText(name: string, spec: WordmarkSpec): string {
  let t = name;
  if (spec.case === "upper") t = name.toUpperCase();
  else if (spec.case === "lower") t = name.toLowerCase();
  // "with an accent mark": put an acute on the last e (cortex -> cortéx)
  if (/accent mark/i.test(spec.feel)) {
    const i = t.toLowerCase().lastIndexOf("e");
    if (i >= 0) t = t.slice(0, i) + (t[i] === "E" ? "\u00c9" : "\u00e9") + t.slice(i + 1);
  }
  return t;
}
