"use client";

import { memo } from "react";
import type { Callout } from "../engine";
import { CALLOUT_TTL } from "./format";

const TONES: Record<Callout["tone"], { accent: string; glyph: string }> = {
  pass: { accent: "#38bdf8", glyph: "»" },
  warn: { accent: "#fb7185", glyph: "!" },
  attack: { accent: "#f97316", glyph: "⚡" },
  group: { accent: "#a3e635", glyph: "≋" },
  gold: { accent: "#facc15", glyph: "★" },
  info: { accent: "#e2e8f0", glyph: "•" },
  trophy: { accent: "#f59e0b", glyph: "♛" },
};

const KEYFRAMES = `
@keyframes cyc-callout {
  0%   { opacity: 0; transform: translateY(-10px) skewX(-12deg) scale(0.92); }
  7%   { opacity: 1; transform: translateY(0) skewX(-12deg) scale(1.04); }
  12%  { transform: translateY(0) skewX(-12deg) scale(1); }
  85%  { opacity: 1; transform: translateY(0) skewX(-12deg) scale(1); }
  100% { opacity: 0; transform: translateY(-6px) skewX(-12deg) scale(0.97); }
}
@keyframes cyc-callout-sweep {
  0%   { transform: translateX(-120%); }
  100% { transform: translateX(220%); }
}`;

/**
 * Race "moments": short anime-style banners that slide in under the power
 * panel and fade out on their own. At most two are visible at once.
 */
export const Callouts = memo(function Callouts({ callouts }: { callouts: Callout[] }) {
  const visible = callouts.slice(-2);
  return (
    <div className="flex flex-col items-center gap-1.5 pointer-events-none min-h-0">
      <style>{KEYFRAMES}</style>
      {visible.map((c) => {
        const tone = TONES[c.tone];
        return (
          <div
            key={c.id}
            className="relative overflow-hidden rounded-lg bg-black/45 backdrop-blur-md border border-white/10 shadow-[0_8px_30px_rgba(0,0,0,0.25)] px-4 py-1.5 flex items-center gap-3"
            style={{
              animation: `cyc-callout ${CALLOUT_TTL}ms cubic-bezier(.2,.9,.25,1) forwards`,
              borderLeft: `3px solid ${tone.accent}`,
            }}
          >
            <span
              aria-hidden
              className="absolute inset-y-0 w-10 opacity-30"
              style={{
                background: `linear-gradient(90deg, transparent, ${tone.accent}, transparent)`,
                animation: "cyc-callout-sweep 700ms ease-out 80ms 1 both",
              }}
            />
            <span className="text-sm font-black leading-none" style={{ color: tone.accent, transform: "skewX(12deg)" }}>
              {tone.glyph}
            </span>
            <span className="flex items-baseline gap-2" style={{ transform: "skewX(12deg)" }}>
              <span
                className="font-display font-black uppercase tracking-[0.08em] text-base leading-tight text-white"
                style={{ textShadow: `0 0 18px ${tone.accent}66` }}
              >
                {c.title}
              </span>
              {c.detail && <span className="text-xs font-bold text-white/60 whitespace-nowrap">{c.detail}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
});

// ─── Anime speed lines ────────────────────────────────────

const SPEED_LINES = (() => {
  // Deterministic pseudo-random spread of thin wedges pointing at the centre.
  const lines: { d: string; group: number }[] = [];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const n = 64;
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.08;
    const half = 0.004 + rnd() * 0.006;
    const inner = 0.72 + rnd() * 0.2;
    // Distance to the edge of the [-100,100] box along this direction.
    const edge = 100 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    const outer = edge * 1.05;
    const tip = edge * inner;
    const p = (r: number, da: number) => `${(Math.cos(a + da) * r).toFixed(1)},${(Math.sin(a + da) * r).toFixed(1)}`;
    lines.push({ d: `M${p(outer, -half)} L${p(tip, 0)} L${p(outer, half)} Z`, group: i % 3 });
  }
  return lines;
})();

const SPEED_KEYFRAMES = `
@keyframes cyc-speed {
  0%, 100% { opacity: 0; }
  12% { opacity: 1; }
  45% { opacity: 0.15; }
  60% { opacity: 0.9; }
  80% { opacity: 0; }
}`;

/** Thin streaks flickering in from the screen edges above ~45 km/h. */
export const SpeedLines = memo(function SpeedLines({ speed }: { speed: number }) {
  const t = Math.min(1, Math.max(0, (speed - 43) / 23));
  const intensity = t * t * (3 - 2 * t);
  return (
    <svg
      viewBox="-100 -100 200 200"
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full pointer-events-none transition-opacity duration-500"
      style={{ opacity: intensity * 0.55 }}
      aria-hidden
    >
      <style>{SPEED_KEYFRAMES}</style>
      {[0, 1, 2].map((g) => (
        <g
          key={g}
          fill="#ffffff"
          style={{ animation: `cyc-speed ${0.42 + g * 0.11}s linear ${g * -0.17}s infinite` }}
        >
          {SPEED_LINES.filter((l) => l.group === g).map((l, i) => (
            <path key={i} d={l.d} />
          ))}
        </g>
      ))}
    </svg>
  );
});
