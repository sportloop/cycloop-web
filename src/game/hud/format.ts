/** How long a race callout lives (ms); the HUD animates it out just before. */
export const CALLOUT_TTL = 4200;

export type Zone = { id: string; name: string; color: string };

const ZONES: { max: number; zone: Zone }[] = [
  { max: 0.55, zone: { id: "Z1", name: "Recovery", color: "#94a3b8" } },
  { max: 0.75, zone: { id: "Z2", name: "Endurance", color: "#60a5fa" } },
  { max: 0.9, zone: { id: "Z3", name: "Tempo", color: "#34d399" } },
  { max: 1.05, zone: { id: "Z4", name: "Threshold", color: "#fbbf24" } },
  { max: 1.2, zone: { id: "Z5", name: "VO2 Max", color: "#f97316" } },
  { max: 1.5, zone: { id: "Z6", name: "Anaerobic", color: "#ef4444" } },
  { max: Infinity, zone: { id: "Z7", name: "Neuromuscular", color: "#c084fc" } },
];

export function zoneFor(power: number, ftp: number): Zone {
  if (power <= 0 || ftp <= 0) return { id: "—", name: "Coasting", color: "#64748b" };
  const ratio = power / ftp;
  return ZONES.find((z) => ratio <= z.max)!.zone;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

export function formatDistance(m: number): { value: string; unit: string } {
  if (Math.abs(m) < 1000) return { value: Math.round(m).toString(), unit: "m" };
  return { value: (m / 1000).toFixed(m < 10000 ? 2 : 1), unit: "km" };
}

/** Classic gradient colour ramp: green → yellow → orange → red → purple. */
export function gradeColor(grade: number): string {
  if (grade < -2) return "#38bdf8";
  if (grade < 2) return "#a3e635";
  if (grade < 5) return "#facc15";
  if (grade < 8) return "#fb923c";
  if (grade < 11) return "#ef4444";
  return "#a855f7";
}

/** 1 → "1st", 2 → "2nd", 11 → "11th" … */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}
