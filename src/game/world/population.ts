import type { BotPersonality } from "../core/controllers";
import { createRng } from "../core/math";
import type { HairStyle, KitPattern, RiderProfile } from "../core/types";
import type { BotDefinition } from "./riders";

/**
 * The island's background population: AI riders out on their own rides, on
 * every route in both directions — solo riders, pairs and small club groups.
 * Generated deterministically from a seed, so a server restart brings back
 * the same people.
 */

const FIRST = [
  "Ada", "Bram", "Chiara", "Dev", "Elif", "Finn", "Greta", "Hugo", "Ines", "Jonas", "Kaia", "Luca", "Maren", "Nils",
  "Olu", "Pia", "Quinn", "Rosa", "Sami", "Tilde", "Umar", "Vera", "Wim", "Xenia", "Yara", "Zeno", "Aiko", "Bas",
  "Cleo", "Dario", "Esme", "Felix", "Gaia", "Hana", "Ivo", "Jade", "Kurt", "Lena", "Milo", "Noor", "Otto", "Priya",
  "Rafa", "Saoirse", "Teo", "Una", "Viggo", "Wren", "Yusuf", "Zoe",
];
const INITIALS = "ABCDEFGHIJKLMNOPRSTVWZ";
const KIT = ["#3b82f6", "#ef4444", "#22c55e", "#f59e0b", "#a855f7", "#ec4899", "#06b6d4", "#f8fafc", "#111827", "#84cc16", "#f97316", "#0ea5e9", "#facc15", "#14b8a6", "#e11d48", "#64748b"];
const SKIN = ["#f5d5bd", "#f1c7a5", "#e0b38f", "#d6a27a", "#c68e67", "#a86f4c", "#7a4b2a", "#5c3a21"];
const HAIR = ["#1f1a17", "#3b2a20", "#6b4423", "#a0522d", "#d9b26f", "#e8d8b0", "#9ca3af"];
const BIKE = ["#1f2937", "#f8fafc", "#b91c1c", "#1d4ed8", "#065f46", "#a16207", "#6b21a8", "#0f172a"];
const PATTERNS: KitPattern[] = ["solid", "solid", "stripes", "hoops", "sash", "polka", "gradient"];
const STYLES: HairStyle[] = ["short", "ponytail", "bun", "spiky"];

/** A deterministic stranger (`index` within the population of `seed`). */
export function ambientRider(index: number, seed = 1): BotDefinition {
  const rng = createRng(seed * 7919 + index * 104729);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rng() * list.length)];
  const small = rng() < 0.45;
  const weight = Math.round(small ? 52 + rng() * 14 : 64 + rng() * 26);
  const height = Math.round(small ? 156 + rng() * 16 : 168 + rng() * 22);
  // Most people out riding are 2–3.4 W/kg; a few strong ones, a few gentle.
  const wkg = Math.round((1.7 + rng() * 1.7 + (rng() < 0.12 ? 0.9 : 0)) * 10) / 10;
  const climber = rng();
  const personality: BotPersonality = {
    wkg,
    climbAggression: 0.005 + climber * 0.035,
    coastBelow: -4 - Math.round(rng() * 2),
    steady: false,
    attack: rng() < 0.3 ? rng() * 0.6 : 0,
    sprint: rng() * 0.8,
  };
  const jersey = pick(KIT);
  let accent = pick(KIT);
  if (accent === jersey) accent = KIT[(KIT.indexOf(jersey) + 5) % KIT.length];
  const profile: Omit<RiderProfile, "kind"> = {
    id: `amb-${seed}-${index}`,
    name: `${pick(FIRST)} ${INITIALS[Math.floor(rng() * INITIALS.length)]}.`,
    weight,
    height,
    appearance: {
      jersey,
      accent,
      skin: pick(SKIN),
      bike: pick(BIKE),
      kitPattern: pick(PATTERNS),
      hair: pick(HAIR),
      hairStyle: pick(STYLES),
      raceNumber: 100 + index,
    },
  };
  return { profile, personality };
}

export type AmbientSlot = { def: BotDefinition; routeId: string; position: number; lateral: number; seed: number };

/**
 * Where everyone starts: `density` riders per km of each route (both
 * directions are routes of their own), out in groups of 1–5 spread round the
 * loop. Routes that only exist to string others together can be given a
 * lower weight via `weightOf` (e.g. the whole-archipelago tour).
 */
export function ambientPopulation(
  routes: readonly { id: string; length: number }[],
  density: number,
  seed = 1,
  weightOf: (routeId: string) => number = () => 1
): AmbientSlot[] {
  const out: AmbientSlot[] = [];
  const rng = createRng(seed);
  for (const route of routes) {
    let left = Math.round((route.length / 1000) * density * weightOf(route.id));
    while (left > 0) {
      const r = rng();
      const size = Math.min(left, r < 0.45 ? 1 : r < 0.7 ? 2 : r < 0.85 ? 3 : r < 0.95 ? 4 : 5);
      const at = rng() * route.length;
      for (let k = 0; k < size; k += 1) {
        const index = out.length;
        out.push({
          def: ambientRider(index, seed),
          routeId: route.id,
          position: at - k * (2 + rng() * 2),
          lateral: (k % 2 ? -0.4 : 0.5) + (rng() - 0.5) * 0.6 + 0.6,
          seed: 5000 + index,
        });
      }
      left -= size;
    }
  }
  return out;
}
