"use client";

import { memo, useMemo } from "react";
import type { Route } from "../core/route";
import type { SegmentDefinition } from "../core/segments";
import type { HudState } from "../engine";
import { formatDistance, formatDuration, gradeColor, zoneFor } from "./format";

export const glass =
  "bg-black/45 backdrop-blur-md border border-white/10 shadow-[0_8px_30px_rgba(0,0,0,0.25)]";

// ─── Small metric ─────────────────────────────────────────

function Stat({ label, value, unit, accent }: { label: string; value: string; unit?: string; accent?: string }) {
  return (
    <div className="min-w-[4.5rem]">
      <div className="text-[0.55rem] uppercase tracking-[0.2em] text-white/45 font-bold">{label}</div>
      <div className="flex items-baseline gap-1">
        <span className="text-2xl font-display font-bold tabular-nums leading-tight" style={{ color: accent }}>
          {value}
        </span>
        {unit && <span className="text-[0.65rem] text-white/45 font-bold">{unit}</span>}
      </div>
    </div>
  );
}

export function RideStats({ hud }: { hud: HudState }) {
  const d = formatDistance(hud.distance);
  return (
    <div className={`${glass} rounded-2xl px-4 py-3 grid grid-cols-2 gap-x-5 gap-y-2`}>
      <Stat label="Speed" value={hud.speed.toFixed(1)} unit="km/h" />
      <Stat label="Distance" value={d.value} unit={d.unit} />
      <Stat label="Time" value={formatDuration(hud.elapsed)} />
      <Stat label="Ascent" value={Math.round(hud.ascent).toString()} unit="m" />
    </div>
  );
}

// ─── Power hero ───────────────────────────────────────────

export function PowerPanel({ hud, ftp }: { hud: HudState; ftp: number }) {
  const zone = zoneFor(hud.power3s, ftp);
  return (
    <div className={`${glass} rounded-3xl px-6 py-3 flex items-center gap-6`}>
      <div className="flex flex-col items-center">
        <div className="flex items-baseline gap-1">
          <span
            className="text-6xl font-display font-black tabular-nums leading-none transition-colors duration-500"
            style={{ color: zone.color, textShadow: `0 0 30px ${zone.color}55` }}
          >
            {Math.round(hud.power)}
          </span>
          <span className="text-lg font-bold text-white/45">W</span>
        </div>
        <div className="mt-1 flex items-center gap-2 text-[0.6rem] uppercase tracking-[0.2em] font-bold">
          <span className="px-1.5 py-0.5 rounded" style={{ background: `${zone.color}30`, color: zone.color }}>
            {zone.id}
          </span>
          <span className="text-white/40">3s {Math.round(hud.power3s)}W</span>
        </div>
      </div>
      <div className="h-12 w-px bg-white/10" />
      <div className="grid grid-cols-3 gap-4">
        <Stat label="W/kg" value={hud.wkg.toFixed(1)} />
        <Stat label="Cadence" value={Math.round(hud.cadence).toString()} unit="rpm" />
        <Stat label="Heart" value={hud.heartRate > 0 ? Math.round(hud.heartRate).toString() : "—"} unit="bpm" accent={hud.heartRate > 0 ? "#fb7185" : undefined} />
      </div>
    </div>
  );
}

// ─── Gradient ─────────────────────────────────────────────

export function GradePanel({ hud, difficulty }: { hud: HudState; difficulty: number }) {
  const color = gradeColor(hud.grade);
  const modeLabel =
    hud.trainerMode === "sim"
      ? `Trainer ${hud.trainerGrade.toFixed(1)}% · ${Math.round(difficulty * 100)}% difficulty`
      : hud.trainerMode === "erg"
        ? "Trainer in ERG mode"
        : "No trainer control";
  return (
    <div className={`${glass} rounded-2xl px-4 py-3 flex items-center gap-4`}>
      <div className="flex flex-col items-center">
        <div className="text-[0.55rem] uppercase tracking-[0.2em] text-white/45 font-bold">Grade</div>
        <div
          className="text-4xl font-display font-black tabular-nums leading-none transition-colors duration-500"
          style={{ color }}
        >
          {hud.grade >= 0 ? "" : "−"}
          {Math.abs(hud.grade).toFixed(1)}
          <span className="text-lg">%</span>
        </div>
      </div>
      <div className="flex flex-col gap-1 text-xs">
        <div className="text-white/55 tabular-nums">
          Next 400m{" "}
          <span className="font-bold" style={{ color: gradeColor(hud.upcomingGrade) }}>
            {hud.upcomingGrade.toFixed(1)}%
          </span>
        </div>
        <div className="text-white/40">{modeLabel}</div>
        {hud.draft > 0.04 && (
          <div className="text-sky-300 font-bold tracking-wide flex items-center gap-1">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M3 8h11a3 3 0 1 0-3-3M3 16h15a3 3 0 1 1-3 3M3 12h18" />
            </svg>
            Drafting {Math.round(hud.draft * 100)}%
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Minimap ──────────────────────────────────────────────

export const Minimap = memo(function Minimap({
  route,
  segments,
  positions,
}: {
  route: Route;
  segments: SegmentDefinition[];
  positions: HudState["positions"];
}) {
  const geo = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < route.count; i += 1) {
      minX = Math.min(minX, route.xs[i]);
      maxX = Math.max(maxX, route.xs[i]);
      minZ = Math.min(minZ, route.zs[i]);
      maxZ = Math.max(maxZ, route.zs[i]);
    }
    const pad = 80;
    const path = (from: number, to: number) => {
      const pts: string[] = [];
      for (let d = from; d <= to; d += 20) {
        const s = route.sample(d);
        pts.push(`${s.x.toFixed(0)},${s.z.toFixed(0)}`);
      }
      return pts.join(" ");
    };
    return {
      viewBox: `${minX - pad} ${minZ - pad} ${maxX - minX + pad * 2} ${maxZ - minZ + pad * 2}`,
      loop: path(0, route.length),
      segs: segments.map((s) => ({ id: s.id, kind: s.kind, pts: path(s.start, s.end) })),
      start: route.sample(0),
    };
  }, [route, segments]);

  return (
    <div className={`${glass} rounded-2xl p-2 w-48 h-48`}>
      <svg viewBox={geo.viewBox} className="w-full h-full">
        <polyline points={geo.loop} fill="none" stroke="rgba(0,0,0,0.5)" strokeWidth={46} strokeLinejoin="round" />
        <polyline points={geo.loop} fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth={22} strokeLinejoin="round" />
        {geo.segs.map((s) => (
          <polyline
            key={s.id}
            points={s.pts}
            fill="none"
            stroke={s.kind === "climb" ? "#ef4444" : "#22c55e"}
            strokeWidth={22}
            strokeDasharray={s.kind === "climb" ? "30 24" : undefined}
            strokeLinejoin="round"
          />
        ))}
        <rect x={geo.start.x - 22} y={geo.start.z - 22} width={44} height={44} fill="#111" stroke="#fff" strokeWidth={8} />
        {positions
          .filter((p) => !p.isLocal)
          .map((p) => {
            const s = route.sample(p.distance);
            // Riders coming the other way: ringed in white.
            return <circle key={p.id} cx={s.x} cy={s.z} r={26} fill={p.color} stroke={p.oncoming ? "#fff" : "#000"} strokeWidth={8} />;
          })}
        {positions
          .filter((p) => p.isLocal)
          .map((p) => {
            const s = route.sample(p.distance);
            return (
              <g key={p.id}>
                <circle cx={s.x} cy={s.z} r={70} fill="rgba(250,204,21,0.25)">
                  <animate attributeName="r" values="45;95;45" dur="2s" repeatCount="indefinite" />
                </circle>
                <circle cx={s.x} cy={s.z} r={40} fill="#facc15" stroke="#000" strokeWidth={10} />
              </g>
            );
          })}
      </svg>
    </div>
  );
});

// ─── Elevation profile ────────────────────────────────────

const PROFILE_W = 1000;
const PROFILE_H = 100;

export const ElevationProfile = memo(function ElevationProfile({
  route,
  segments,
  positions,
}: {
  route: Route;
  segments: SegmentDefinition[];
  positions: HudState["positions"];
}) {
  const geo = useMemo(() => {
    const min = route.minElevation - 5;
    const max = route.maxElevation + 10;
    const x = (d: number) => (d / route.length) * PROFILE_W;
    const y = (e: number) => PROFILE_H - ((e - min) / (max - min)) * (PROFILE_H - 10);
    const chunk = 40;
    // One path per run of same-coloured bars (a long route has thousands of bars).
    const bars: { d: string; color: string }[] = [];
    for (let d = 0; d < route.length; d += chunk) {
      const e0 = route.elevationAt(d);
      const e1 = route.elevationAt(Math.min(d + chunk, route.length));
      const grade = ((e1 - e0) / chunk) * 100;
      const color = gradeColor(grade);
      const part = `M${x(d)},${PROFILE_H} L${x(d)},${y(e0)} L${x(d + chunk)},${y(e1)} L${x(d + chunk)},${PROFILE_H} Z`;
      const last = bars[bars.length - 1];
      if (last && last.color === color) last.d += part;
      else bars.push({ d: part, color });
    }
    return { x, y, bars, segs: segments.map((s) => ({ ...s, x0: x(s.start), x1: x(s.end) })) };
  }, [route, segments]);

  // The static part is one memoised element: HUD ticks only re-render the markers.
  const backdrop = useMemo(
    () => (
      <g>
        {geo.bars.map((b, i) => (
          <path key={i} d={b.d} fill={b.color} fillOpacity={0.55} />
        ))}
        {geo.segs.map((s) => (
          <rect key={s.id} x={s.x0} y={0} width={s.x1 - s.x0} height={4} fill={s.kind === "climb" ? "#ef4444" : "#22c55e"} />
        ))}
      </g>
    ),
    [geo]
  );
  const local = positions.find((p) => p.isLocal);

  return (
    <div className={`${glass} rounded-2xl px-3 pt-2 pb-1 w-full`}>
      <svg viewBox={`0 0 ${PROFILE_W} ${PROFILE_H}`} preserveAspectRatio="none" className="w-full h-16">
        {backdrop}
        {local && (
          <rect x={0} y={0} width={geo.x(local.distance)} height={PROFILE_H} fill="rgba(0,0,0,0.35)" />
        )}
        {positions.map((p) => (
          <line
            key={p.id}
            x1={geo.x(p.distance)}
            x2={geo.x(p.distance)}
            y1={geo.y(route.elevationAt(p.distance)) - (p.isLocal ? 14 : 6)}
            y2={geo.y(route.elevationAt(p.distance)) + 2}
            stroke={p.isLocal ? "#facc15" : p.color}
            strokeWidth={p.isLocal ? 4 : 2.5}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
    </div>
  );
});

// ─── Nearby riders ────────────────────────────────────────

export function NearbyRiders({ hud }: { hud: HudState }) {
  const localIndex = hud.nearby.findIndex((r) => r.isLocal);
  const visible = hud.nearby.slice(Math.max(0, localIndex - 4), localIndex + 5);
  return (
    <div className={`${glass} rounded-2xl py-2 w-60`}>
      <div className="px-3 pb-1 text-[0.55rem] uppercase tracking-[0.2em] text-white/40 font-bold">Nearby</div>
      <ul>
        {visible.map((r) => (
          <li
            key={r.id}
            className={`flex items-center gap-2 px-3 py-1 text-xs ${r.isLocal ? "bg-yellow-400/15" : ""}`}
          >
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: r.color }} />
            <span className={`flex-1 truncate font-bold ${r.isLocal ? "text-yellow-300" : "text-white/80"}`}>
              {r.name}
              {r.isPacer && <span className="ml-1 text-[0.55rem] text-emerald-300/80">PACER</span>}
            </span>
            <span className="tabular-nums text-white/45 w-10 text-right">{r.wkg.toFixed(1)}</span>
            <span className="tabular-nums w-12 text-right text-white/70">
              {r.isLocal ? "" : `${r.timeGap > 0 ? "+" : "−"}${Math.abs(Math.round(r.timeGap))}s`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── Segments ─────────────────────────────────────────────

export function SegmentBanner({ hud }: { hud: HudState }) {
  if (hud.lastEffort) {
    const e = hud.lastEffort;
    const delta = e.previousBest !== null ? e.elapsed - e.previousBest : null;
    return (
      <div className={`${glass} rounded-2xl px-5 py-3 text-center`}>
        <div className="text-[0.6rem] uppercase tracking-[0.25em] font-bold text-white/50">{e.name} complete</div>
        <div className="text-3xl font-display font-black tabular-nums">{formatDuration(e.elapsed)}</div>
        <div className={`text-xs font-bold ${e.isPersonalBest ? "text-yellow-300" : "text-white/50"}`}>
          {e.isPersonalBest
            ? delta !== null
              ? `New PB! ${formatDuration(-delta)} faster`
              : "First effort — PB set"
            : `${formatDuration(delta ?? 0)} off your PB`}
        </div>
      </div>
    );
  }
  if (!hud.segment) return null;
  const s = hud.segment;
  const d = formatDistance(s.remaining);
  const color = s.kind === "climb" ? "#ef4444" : "#22c55e";
  return (
    <div className={`${glass} rounded-2xl px-4 py-2 flex items-center gap-4`} style={{ borderColor: `${color}66` }}>
      <span className="text-[0.6rem] uppercase tracking-[0.2em] font-black px-2 py-1 rounded" style={{ background: color }}>
        {s.kind === "climb" ? "KOM" : "Sprint"}
      </span>
      <div className="text-sm font-bold">{s.name}</div>
      <div className="text-sm tabular-nums text-white/70">
        {d.value}
        {d.unit} to go
      </div>
      <div className="text-lg font-display font-bold tabular-nums">{formatDuration(s.elapsed)}</div>
      {s.best !== null && <div className="text-xs text-white/45 tabular-nums">PB {formatDuration(s.best)}</div>}
    </div>
  );
}
