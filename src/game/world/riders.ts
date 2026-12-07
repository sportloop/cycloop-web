import type { BotPersonality } from "../core/controllers";
import type { RiderAppearance, RiderProfile } from "../core/types";

export type BotDefinition = {
  profile: Omit<RiderProfile, "kind">;
  personality: BotPersonality;
};

const look = (jersey: string, accent: string, skin = "#e0b38f", bike = "#1f2937"): RiderAppearance => ({
  jersey,
  accent,
  skin,
  bike,
});

/**
 * AI riders that populate the island. The first two are pace partners that
 * hold a steady W/kg; the rest are a club bunch with distinct characters —
 * climbers who attack on the KOM, heavier sprinters, diesels and strugglers.
 * Spawned in order, so the most interesting riders come first.
 */
export const BOTS: BotDefinition[] = [
  {
    profile: { id: "bot-pace-2", name: "Pace · 2.0 W/kg", weight: 72, height: 178, appearance: look("#22c55e", "#f8fafc", "#c68e67") },
    personality: { wkg: 2.0, climbAggression: 0, coastBelow: -6, steady: true },
  },
  {
    profile: { id: "bot-pace-3", name: "Pace · 3.0 W/kg", weight: 68, height: 175, appearance: look("#ef4444", "#111827", "#f1c7a5") },
    personality: { wkg: 3.0, climbAggression: 0, coastBelow: -6, steady: true },
  },
  {
    // Pure climber: light, punchy, loves to go on the KOM.
    profile: { id: "bot-kenji", name: "Kenji T.", weight: 60, height: 170, appearance: look("#0ea5e9", "#fde047", "#e8c09a") },
    personality: { wkg: 3.7, climbAggression: 0.035, coastBelow: -5, steady: false, attack: 0.9, sprint: 0.2 },
  },
  {
    // Sprinter: big engine on the flat, suffers uphill, devastating kick.
    profile: { id: "bot-tomas", name: "Tomás V.", weight: 79, height: 183, appearance: look("#f97316", "#1e3a8a", "#d6a27a") },
    personality: { wkg: 3.2, climbAggression: 0.008, coastBelow: -4, steady: false, attack: 0.05, sprint: 1 },
  },
  {
    profile: { id: "bot-mia", name: "Mia R.", weight: 57, height: 166, appearance: look("#ec4899", "#f8fafc", "#f1c7a5") },
    personality: { wkg: 3.0, climbAggression: 0.03, coastBelow: -5, steady: false, attack: 0.4, sprint: 0.4 },
  },
  {
    profile: { id: "bot-kofi", name: "Kofi A.", weight: 70, height: 180, appearance: look("#facc15", "#0f172a", "#7a4b2a") },
    personality: { wkg: 3.3, climbAggression: 0.025, coastBelow: -5, steady: false, attack: 0.3, sprint: 0.6 },
  },
  {
    profile: { id: "bot-ana", name: "Ana M.", weight: 58, height: 165, appearance: look("#a855f7", "#fde047", "#d9a37c") },
    personality: { wkg: 2.9, climbAggression: 0.03, coastBelow: -5, steady: false, attack: 0.2, sprint: 0.3 },
  },
  {
    // Diesel: rides the front forever, never attacks.
    profile: { id: "bot-lars", name: "Lars B.", weight: 78, height: 185, appearance: look("#e5e7eb", "#dc2626", "#f5d5bd") },
    personality: { wkg: 3.6, climbAggression: 0.012, coastBelow: -4, steady: false, attack: 0, sprint: 0.7 },
  },
  {
    profile: { id: "bot-tom", name: "Tom K.", weight: 84, height: 188, appearance: look("#fb923c", "#065f46", "#f3d0b5") },
    personality: { wkg: 2.4, climbAggression: 0.01, coastBelow: -4, steady: false, attack: 0, sprint: 0.8 },
  },
  {
    profile: { id: "bot-yui", name: "Yui S.", weight: 54, height: 160, appearance: look("#06b6d4", "#f472b6", "#efc9a8") },
    personality: { wkg: 2.6, climbAggression: 0.04, coastBelow: -5, steady: false, attack: 0.3, sprint: 0.2 },
  },
  {
    // The strongest rider on the island — rarely seen for long.
    profile: { id: "bot-sofia", name: "Sofia L.", weight: 55, height: 168, appearance: look("#111827", "#22d3ee", "#e0b38f") },
    personality: { wkg: 4.2, climbAggression: 0.03, coastBelow: -5, steady: false, attack: 0.7, sprint: 0.5 },
  },
  {
    profile: { id: "bot-maria", name: "María G.", weight: 61, height: 168, appearance: look("#84cc16", "#111827", "#d8a07a") },
    personality: { wkg: 2.2, climbAggression: 0.03, coastBelow: -5, steady: false, attack: 0, sprint: 0.3 },
  },
];

/** Short display name for callouts ("Kenji T." → "Kenji"). */
export function shortName(name: string): string {
  if (name.startsWith("Pace")) return `${name.replace(/[^0-9.]/g, "")} pacer`;
  return name.split(" ")[0];
}

export const JERSEY_COLORS = [
  "#3b82f6",
  "#ef4444",
  "#22c55e",
  "#f59e0b",
  "#a855f7",
  "#ec4899",
  "#06b6d4",
  "#f8fafc",
  "#111827",
];
