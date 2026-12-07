"use client";

import type { HairStyle, KitPattern } from "../core/types";
import { ACCENT_COLORS, HAIR_COLORS, HAIR_STYLES, HELMET_COLORS, KIT_PATTERNS, SKIN_TONES, SOCK_COLORS } from "../render/rider/look";
import { DEFAULT_SETTINGS, type StoredRiderSettings } from "./settings";

// The full-screen turntable now lives in ./customiser (Customiser / CustomiserStage).

function patternBackground(p: KitPattern, j: string, a: string) {
  switch (p) {
    case "stripes":
      return `repeating-linear-gradient(90deg, ${j} 0 4px, ${a} 4px 7px)`;
    case "hoops":
      return `repeating-linear-gradient(0deg, ${j} 0 4px, ${a} 4px 7px)`;
    case "sash":
      return `linear-gradient(135deg, ${j} 38%, ${a} 38% 62%, ${j} 62%)`;
    case "polka":
      return `radial-gradient(${a} 28%, transparent 30%) 0 0 / 7px 7px, ${j}`;
    case "gradient":
      return `linear-gradient(180deg, ${j}, ${a})`;
    default:
      return j;
  }
}

const HAIR_LABEL: Record<HairStyle, string> = { short: "Short", ponytail: "Tail", bun: "Bun", spiky: "Spiky" };

/** Compact kit customisation rows (pattern, accent, helmet, socks, skin, hair). */
export function KitPicker({ settings, onChange }: { settings: StoredRiderSettings; onChange: (s: StoredRiderSettings) => void }) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const set = <K extends keyof StoredRiderSettings>(k: K, v: StoredRiderSettings[K]) => onChange({ ...settings, [k]: v });
  const dot = (active: boolean) =>
    `w-5 h-5 rounded-full border-2 shrink-0 transition-transform ${active ? "border-white scale-110" : "border-white/10"}`;
  const row = (label: string, children: React.ReactNode) => (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-[0.55rem] uppercase tracking-[0.15em] text-white/45 font-bold">{label}</span>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
  const swatches = (key: "accent" | "helmet" | "socks" | "skin" | "hair", colors: string[]) =>
    colors.map((c) => (
      <button key={c} type="button" onClick={() => set(key, c)} className={dot(s[key] === c)} style={{ background: c }} aria-label={`${key} ${c}`} />
    ));
  return (
    <div className="space-y-1.5">
      {row(
        "Kit",
        KIT_PATTERNS.map((p) => (
          <button
            key={p}
            type="button"
            title={p}
            onClick={() => set("kitPattern", p)}
            className={`w-7 h-5 rounded-md border-2 transition-transform ${s.kitPattern === p ? "border-white scale-110" : "border-white/10"}`}
            style={{ background: patternBackground(p, s.jersey, s.accent) }}
            aria-label={`Pattern ${p}`}
          />
        ))
      )}
      {row("Accent", swatches("accent", ACCENT_COLORS))}
      {row("Helmet", swatches("helmet", HELMET_COLORS))}
      {row("Socks", swatches("socks", SOCK_COLORS))}
      {row("Skin", swatches("skin", SKIN_TONES))}
      {row("Hair", swatches("hair", HAIR_COLORS))}
      {row(
        "Style",
        HAIR_STYLES.map((h) => (
          <button
            key={h}
            type="button"
            onClick={() => set("hairStyle", h)}
            className={`px-1.5 h-5 rounded-md text-[0.6rem] font-bold border ${s.hairStyle === h ? "border-white text-white" : "border-white/10 text-white/50"}`}
          >
            {HAIR_LABEL[h]}
          </button>
        ))
      )}
    </div>
  );
}
