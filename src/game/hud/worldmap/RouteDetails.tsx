"use client";

import { useMemo } from "react";
import { formatDistance } from "../format";
import { CATEGORY_LABEL, type MapRoute } from "./data";
import { CATEGORY_COLOUR } from "./RouteList";
import { ROUTE_COLOUR } from "./theme";

/** Mini elevation profile: filled silhouette, KOM / sprint bands, start/finish heights. */
export function ElevationMini({ route, className = "" }: { route: MapRoute; className?: string }) {
  const r = route.route;
  const W = 300;
  const H = 56;
  const { area, line, lo, hi } = useMemo(() => {
    const lo = r.minElevation;
    const hi = Math.max(r.maxElevation, lo + 40);
    const n = Math.min(240, r.count);
    const pts: string[] = [];
    for (let k = 0; k <= n; k += 1) {
      const d = (k / n) * r.length;
      const y = H - 4 - ((r.elevationAt(d) - lo) / (hi - lo)) * (H - 12);
      pts.push(`${((k / n) * W).toFixed(1)},${y.toFixed(1)}`);
    }
    return { line: `M${pts.join("L")}`, area: `M0,${H}L${pts.join("L")}L${W},${H}Z`, lo, hi };
  }, [r]);
  const bands = r.segments.flatMap((s) => {
    const a = s.start / r.length;
    const b = s.end / r.length;
    const parts = b >= a ? [[a, b]] : [[a, 1], [0, b]];
    return parts.map(([x0, x1], i) => ({ key: `${s.id}-${i}`, kind: s.kind, x0, x1 }));
  });
  return (
    <div className={`relative overflow-hidden ${className}`}>
      {/* Segment bands as HTML (the polka-dots must not stretch with the profile). */}
      {bands.map((b) => (
        <div
          key={b.key}
          className="absolute inset-y-0"
          style={{
            left: `${b.x0 * 100}%`,
            width: `${Math.max(0.3, (b.x1 - b.x0) * 100)}%`,
            ...(b.kind === "climb"
              ? { background: "radial-gradient(#ef4444 1.6px, transparent 1.9px) 0 0 / 7px 7px, rgba(255,255,255,0.16)" }
              : { background: "rgba(34,197,94,0.32)" }),
          }}
        />
      ))}
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" role="img" aria-label={`Elevation profile, ${Math.round(lo)} to ${Math.round(hi)} m`}>
        <defs>
          <linearGradient id="wm-prof" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={ROUTE_COLOUR} stopOpacity={0.55} />
            <stop offset="1" stopColor={ROUTE_COLOUR} stopOpacity={0.05} />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#wm-prof)" />
        <path d={line} fill="none" stroke="#fff" strokeWidth={1.6} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      <span className="pointer-events-none absolute right-1.5 top-1 text-[0.5rem] font-black tabular-nums text-white/50">{Math.round(hi)} m</span>
      <span className="pointer-events-none absolute right-1.5 bottom-1 text-[0.5rem] font-black tabular-nums text-white/40">{Math.round(lo)} m</span>
    </div>
  );
}

/** The chosen route: blurb, numbers, direction toggle, segments and profile. */
export function RouteDetails({ route, reverse, onSelect }: { route: MapRoute; reverse: MapRoute | null; onSelect: (id: string) => void }) {
  const r = route.route;
  const len = formatDistance(r.length);
  const forward = route.route.reverse && reverse ? reverse : route;
  const backward = route.route.reverse ? route : reverse;
  let maxGrade = 0;
  for (let i = 0; i < r.count; i += 4) maxGrade = Math.max(maxGrade, r.grades[i]);
  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="rounded px-1.5 py-0.5 text-[0.5rem] font-black uppercase tracking-[0.15em] text-black" style={{ background: CATEGORY_COLOUR[route.category] }}>
              {CATEGORY_LABEL[route.category].title}
            </span>
            <span className="truncate text-[0.6rem] font-bold text-white/45">{route.regions.join(" → ")}</span>
          </div>
          <div className="mt-0.5 truncate font-display text-lg font-black leading-tight">{r.name}</div>
        </div>
        {backward && (
          <div className="grid shrink-0 grid-cols-2 gap-0.5 rounded-lg bg-white/[0.07] p-0.5" role="radiogroup" aria-label="Direction">
            {[
              { label: "Forward", id: forward.id },
              { label: "Reverse", id: backward.id },
            ].map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={route.id === o.id}
                onClick={() => onSelect(o.id)}
                className={`rounded-md px-2 py-1 text-[0.65rem] font-black transition focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                  route.id === o.id ? "bg-white text-black" : "text-white/60 hover:text-white"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="text-[0.65rem] leading-snug text-white/55">{r.description}</div>
      <div className="grid grid-cols-4 gap-1 text-center">
        {[
          { k: "Distance", v: `${len.value}`, u: len.unit },
          { k: "Climbing", v: `${Math.round(r.totalAscent)}`, u: "m" },
          { k: "Max grade", v: `${Math.round(maxGrade * 100)}`, u: "%" },
          { k: "Gravel", v: `${Math.round(r.gravelShare * 100)}`, u: "%" },
        ].map((s) => (
          <div key={s.k} className="rounded-lg bg-white/[0.05] py-1">
            <div className="text-sm font-black tabular-nums leading-tight">
              {s.v}
              <span className="ml-0.5 text-[0.55rem] text-white/45">{s.u}</span>
            </div>
            <div className="text-[0.48rem] font-bold uppercase tracking-[0.14em] text-white/40">{s.k}</div>
          </div>
        ))}
      </div>
      <ElevationMini route={route} className="h-12 w-full rounded-lg bg-white/[0.04]" />
      {route.segments.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {route.segments.map((s) => (
            <span
              key={s.id}
              className={`inline-flex items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-2 text-[0.55rem] font-black uppercase tracking-wider ${
                s.kind === "climb" ? "bg-white text-red-600" : "bg-green-500 text-white"
              }`}
            >
              {s.kind === "climb" ? (
                <span className="h-3.5 w-3.5 rounded-full bg-white ring-1 ring-red-500/60" style={{ background: "radial-gradient(#ef4444 1.1px, #fff 1.4px) 0 0 / 4.5px 4.5px" }} />
              ) : (
                <svg viewBox="-7 -7 14 14" className="h-3.5 w-3.5" aria-hidden>
                  <circle r="7" fill="rgba(255,255,255,0.25)" />
                  <path d="M-1.5 -4 l-2 4.5 h3.5 l-1.5 4 l5 -5.5 h-3.5 l1.5 -3 z" fill="#fff" />
                </svg>
              )}
              {s.name}
              <span className={`font-bold normal-case tracking-normal ${s.kind === "climb" ? "text-red-400" : "text-white/75"}`}>
                {(s.length / 1000).toFixed(1)} km{s.kind === "climb" && s.length > 0 ? ` · ${((s.rise / s.length) * 100).toFixed(1)}%` : ""}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
