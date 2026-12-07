// three is ESM-only; bike designs only touch it inside build(), so a stub is enough.
jest.mock("three", () => require("../testing/threeStub").default);
jest.mock("three/examples/jsm/utils/BufferGeometryUtils.js", () => require("../testing/threeStub").default);

import raw from "../bikes.json";
import * as catalog from "../index";
import { BIKES, BUILT_BIKES, bikeForRider, colorsForRider } from "../../render/bikes";
import { migrateRiderSettings, bikeColorsFor, selectedColorwayId, withColorway } from "../../hud/settings";

type RawModel = { id: string; brand: string; status: string; archetype: string; colorways: { id: string; frame: string; accent: string; name: string }[] };
const RAW = raw as unknown as { brands: { id: string; wordmark: Record<string, unknown> }[]; models: RawModel[]; customPaint: unknown };

const HEX = /^#[0-9a-f]{6}$/i;
const FORBIDDEN = ["realBrand", "realModel"];

function findForbidden(value: unknown, path = "$", seen = new Set<unknown>()): string[] {
  if (value === null || typeof value !== "object" || seen.has(value)) return [];
  seen.add(value);
  const hits: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN.includes(k)) hits.push(`${path}.${k}`);
    hits.push(...findForbidden(v, `${path}.${k}`, seen));
  }
  return hits;
}

describe("bike catalog JSON", () => {
  it("has unique brand and model ids", () => {
    const brandIds = RAW.brands.map((b) => b.id);
    const modelIds = RAW.models.map((m) => m.id);
    expect(new Set(brandIds).size).toBe(brandIds.length);
    expect(new Set(modelIds).size).toBe(modelIds.length);
  });

  it("references valid brands, archetypes and statuses", () => {
    const brands = new Set(RAW.brands.map((b) => b.id));
    const designs = new Set(BIKES.map((b) => b.id));
    for (const m of RAW.models) {
      expect([m.id, brands.has(m.brand)]).toEqual([m.id, true]);
      expect([m.id, designs.has(m.archetype)]).toEqual([m.id, true]);
      expect(["built", "planned"]).toContain(m.status);
    }
  });

  it("every built model has a registered design", () => {
    const designs = new Set(BIKES.map((b) => b.id));
    const missing = RAW.models.filter((m) => m.status === "built" && !designs.has(m.id)).map((m) => m.id);
    expect(missing).toEqual([]);
  });

  it("every registered design is in the catalog", () => {
    const ids = new Set(RAW.models.map((m) => m.id));
    expect(BIKES.map((b) => b.id).filter((id) => !ids.has(id))).toEqual([]);
  });

  it("colourways have unique ids, names and valid hex colours", () => {
    for (const m of RAW.models) {
      const ids = m.colorways.map((c) => c.id);
      expect([m.id, new Set(ids).size]).toEqual([m.id, ids.length]);
      for (const c of m.colorways) {
        expect(typeof c.name).toBe("string");
        expect([m.id, c.id, HEX.test(c.frame), HEX.test(c.accent)]).toEqual([m.id, c.id, true, true]);
      }
    }
  });

  it("built models have at least one colourway (house bikes 3-5)", () => {
    for (const m of RAW.models.filter((x) => x.status === "built")) {
      expect([m.id, m.colorways.length > 0]).toEqual([m.id, true]);
      if (m.brand === "cycloop") {
        expect(m.colorways.length).toBeGreaterThanOrEqual(3);
        expect(m.colorways.length).toBeLessThanOrEqual(5);
      }
    }
  });

  it("brands have a wordmark spec", () => {
    for (const b of RAW.brands) {
      expect(["upper", "lower", "title"]).toContain(b.wordmark.case);
      expect(typeof b.wordmark.weight).toBe("number");
    }
  });
});

describe("catalog module", () => {
  it("never exposes internal real-name fields", () => {
    const exposed = {
      BRANDS: catalog.BRANDS,
      MODELS: catalog.MODELS,
      brands: catalog.catalogBrands(),
      all: catalog.allModels(),
      built: catalog.builtModels(),
      byBrand: catalog.catalogBrands().map((b) => catalog.modelsByBrand(b.id)),
      byCategory: catalog.catalogCategories().map((c) => catalog.modelsByCategory(c)),
      models: RAW.models.map((m) => catalog.modelById(m.id)),
      brandLookups: RAW.brands.map((b) => catalog.brandById(b.id)),
      colorways: RAW.models.map((m) => catalog.colorwaysFor(m.id)),
      customPaint: catalog.customPaintConfig(),
    };
    expect(findForbidden(exposed)).toEqual([]);
    expect(JSON.stringify(exposed)).not.toMatch(/realBrand|realModel/);
  });

  it("isBuilt trusts both status and the registry", () => {
    for (const m of RAW.models) {
      const registered = BIKES.some((b) => b.id === m.id);
      expect([m.id, catalog.isBuilt(m.id)]).toEqual([m.id, m.status === "built" && registered]);
    }
    expect(catalog.isBuilt("nope")).toBe(false);
  });

  it("colorwaysFor falls back to the design default", () => {
    const planned = RAW.models.find((m) => m.colorways.length === 0);
    if (planned) {
      const ways = catalog.colorwaysFor(planned.id);
      expect(ways).toHaveLength(1);
      expect(HEX.test(ways[0].frame)).toBe(true);
    }
    expect(catalog.colorwaysFor("road-endurance")[0].id).toBe(RAW.models.find((m) => m.id === "road-endurance")!.colorways[0].id);
  });
});

describe("bots and settings", () => {
  it("bots get deterministic built bikes and catalog colourways", () => {
    for (let i = 0; i < 40; i += 1) {
      const id = `bot-${i}`;
      const d = bikeForRider(id);
      expect(BUILT_BIKES).toContain(d);
      expect(catalog.isBuilt(d.id)).toBe(true);
      expect(bikeForRider(id)).toBe(d);
      const c = colorsForRider(id, d);
      expect(colorsForRider(id, d)).toEqual(c);
      const frames = catalog.colorwaysFor(d.id).map((w) => w.frame);
      expect(frames).toContain(c.frame);
    }
  });

  it("migrates legacy bikeColor and unknown bikes", () => {
    const legacy = migrateRiderSettings({ bike: "aero-slipstream", bikeColor: "#22252B" });
    expect(legacy.bikePaints["aero-slipstream"]).toEqual({ colorway: "stealth" });
    expect("bikeColor" in legacy).toBe(false);
    expect(bikeColorsFor(legacy)).toEqual({ frame: "#22252b", accent: "#ef4444" });

    const unknown = migrateRiderSettings({ bike: "canopy-nonexistent" });
    expect(unknown.bike).toBe("road-endurance");
    expect(selectedColorwayId(unknown, unknown.bike)).toBe(catalog.colorwaysFor("road-endurance")[0].id);

    const next = withColorway(unknown, "road-endurance", "midnight");
    expect(bikeColorsFor(next).frame).toBe("#1e2235");
  });

  it("ignores custom paints while the paint shop is disabled", () => {
    const s = migrateRiderSettings({ bike: "road-endurance", bikePaints: { "road-endurance": { custom: { frame: "#123456", accent: "#654321" } } } });
    expect(bikeColorsFor(s)).toEqual(catalog.colorsOf(catalog.colorwaysFor("road-endurance")[0]));
  });
});
