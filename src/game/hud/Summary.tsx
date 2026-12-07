"use client";

import type { RideTotals } from "../core/recorder";
import { formatDistance, formatDuration } from "./format";
import { glass } from "./Hud";

export function Summary({
  totals,
  onDownload,
  onAgain,
}: {
  totals: RideTotals;
  onDownload: (() => void) | null;
  onAgain: () => void;
}) {
  const d = formatDistance(totals.distance);
  const items: [string, string][] = [
    ["Distance", `${d.value} ${d.unit}`],
    ["Moving time", formatDuration(totals.movingTime)],
    ["Ascent", `${Math.round(totals.ascent)} m`],
    ["Avg speed", `${(totals.avgSpeed * 3.6).toFixed(1)} km/h`],
    ["Avg power", `${Math.round(totals.avgPower)} W`],
    ["Normalized", totals.normalizedPower ? `${Math.round(totals.normalizedPower)} W` : "—"],
    ["Max power", `${Math.round(totals.maxPower)} W`],
    ["Energy", `${Math.round(totals.kilojoules)} kJ`],
    ["Avg HR", totals.avgHeartRate ? `${Math.round(totals.avgHeartRate)} bpm` : "—"],
  ];
  return (
    <div className="absolute inset-0 flex items-center justify-center p-4 bg-black/30">
      <div className={`${glass} rounded-3xl w-full max-w-lg p-6 text-white`}>
        <div className="text-[0.6rem] uppercase tracking-[0.3em] text-white/45 font-bold">Ride complete</div>
        <h2 className="text-3xl font-display font-black">Nice work.</h2>
        <div className="grid grid-cols-3 gap-4 mt-5">
          {items.map(([label, value]) => (
            <div key={label}>
              <div className="text-[0.55rem] uppercase tracking-[0.2em] text-white/45 font-bold">{label}</div>
              <div className="text-lg font-display font-bold tabular-nums">{value}</div>
            </div>
          ))}
        </div>
        <div className="flex gap-3 mt-6">
          {onDownload && (
            <button onClick={onDownload} className="flex-1 rounded-2xl bg-white text-black py-3 font-display font-black">
              Download .tcx
            </button>
          )}
          <button onClick={onAgain} className="flex-1 rounded-2xl bg-white/[0.08] py-3 font-bold text-white/80">
            Back to lobby
          </button>
        </div>
      </div>
    </div>
  );
}
