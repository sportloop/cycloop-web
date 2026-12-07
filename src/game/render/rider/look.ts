import type { HairStyle, KitPattern, RiderProfile } from "../../core/types";

/**
 * Rider kit / look resolution. Every optional appearance field falls back to a
 * deterministic pick from the rider id, so AI riders get varied kits and
 * remote riders look the same on every client.
 */

export const KIT_PATTERNS: KitPattern[] = ["solid", "stripes", "hoops", "sash", "polka", "gradient"];
export const HAIR_STYLES: HairStyle[] = ["short", "ponytail", "bun", "spiky"];

export const ACCENT_COLORS = ["#f8fafc", "#111827", "#facc15", "#ef4444", "#22d3ee", "#a3e635", "#f472b6", "#1e3a8a"];
export const HELMET_COLORS = ["#f8fafc", "#111827", "#ef4444", "#facc15", "#3b82f6", "#22c55e", "#f472b6", "#f97316"];
export const SOCK_COLORS = ["#f8fafc", "#111827", "#facc15", "#ef4444", "#22d3ee", "#f472b6"];
export const HAIR_COLORS = ["#2a1d17", "#6b3e22", "#c98a3b", "#f2d27a", "#b23a1e", "#1f2937", "#e5e7eb", "#ec4899"];
export const SKIN_TONES = ["#f5d5bd", "#efc9a8", "#e0b38f", "#c68e67", "#9a6440", "#6b4226"];

export type RiderLook = {
  jersey: string;
  accent: string;
  pattern: KitPattern;
  shorts: string;
  skin: string;
  helmet: string;
  helmetStripe: string;
  socks: string;
  shoes: string;
  gloves: string;
  hair: string;
  hairStyle: HairStyle;
  number: number;
};

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pick<T>(list: readonly T[], h: number, salt: number): T {
  const x = Math.imul(h ^ (salt * 0x9e3779b1), 0x85ebca6b) >>> 0;
  return list[(x >>> 7) % list.length];
}

export function resolveLook(profile: Pick<RiderProfile, "id" | "appearance">): RiderLook {
  const a = profile.appearance;
  const h = hashString(profile.id);
  const jersey = a.jersey;
  const accent = a.accent;
  const helmet = a.helmet ?? pick([accent, jersey, "#f8fafc", "#111827", jersey], h, 2);
  return {
    jersey,
    accent,
    pattern: a.kitPattern ?? pick(KIT_PATTERNS, h, 1),
    shorts: "#17181f",
    skin: a.skin,
    helmet,
    helmetStripe: helmet.toLowerCase() === jersey.toLowerCase() ? accent : jersey,
    socks: a.socks ?? pick(["#f8fafc", "#f8fafc", "#111827", accent, jersey], h, 3),
    shoes: a.shoes ?? pick(["#f8fafc", "#111827", accent], h, 4),
    gloves: a.gloves ?? pick(["#1f2937", accent, jersey], h, 5),
    hair: a.hair ?? pick(HAIR_COLORS, h, 6),
    hairStyle: a.hairStyle ?? pick(HAIR_STYLES, h, 7),
    number: Math.max(1, Math.min(999, Math.round(a.raceNumber ?? 1 + (h % 199)))),
  };
}
