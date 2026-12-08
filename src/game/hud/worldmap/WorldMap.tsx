"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { distanceToRoute, type Landmark, type MapBounds, type MapRoad, type MapRoute, type WorldMapData } from "./data";
import type { BandId, TerrainPaths } from "./terrain";
import { INK, ROUTE_COLOUR, SEGMENT_STYLE } from "./theme";

/**
 * Illustrated, zoomable map of Cycloopia: real terrain bands and roads, the
 * planned (not yet built) areas hatched, landmarks, and the selected /
 * hovered route with direction chevrons, start line and segments. Click (or
 * tap) a route to pick it; clicking where several routes share a road cycles
 * through them. Wheel / pinch-less drag to explore; the view flies to the
 * selected route.
 */

type View = { x: number; y: number; w: number; h: number };

const NS = "non-scaling-stroke" as const;
const BAND_FILL: Record<BandId, string> = {
  shallows: "#8fe0e8",
  beach: "#f3e2a9",
  lowland: "#8ccf5e",
  hills: "#79bd52",
  uplands: "#62a44a",
  highlands: "#9a9468",
  rock: "#7a6a5e",
  summit: "#4a3c3a",
};

/** Road look per edge kind: casing width, fill, width, dash (px). */
const ROAD_LOOK: Record<string, { fill: string; w: number; dash?: string; casing?: string; cw?: number }> = {
  route: { fill: "#ffffff", w: 2.6 },
  road: { fill: "#ffffff", w: 2.6 },
  lane: { fill: "#fffaf0", w: 1.8 },
  highway: { fill: "#ffd98a", w: 3.4 },
  gravel: { fill: "#e7c08a", w: 2.4, dash: "5 3.5" },
  strade: { fill: "#f6f1e4", w: 2.4, dash: "5 3.5" },
  towpath: { fill: "#d9b98c", w: 2, dash: "3 3" },
  cobble: { fill: "#d6ccbb", w: 2.6, dash: "1.5 1.5" },
  causeway: { fill: "#ffffff", w: 2.4, casing: "#d9c99a", cw: 9 },
  "bridge-wood": { fill: "#d9a066", w: 2.4, dash: "2 2", casing: "#8a5a34", cw: 6 },
  "bridge-stone": { fill: "#ffffff", w: 2.4, casing: "#8d8f98", cw: 6.5 },
};

function fitView(target: MapBounds, aspect: number, minSpan: number, pad = 0.14): View {
  let w = (target.maxX - target.minX) * (1 + pad * 2);
  let h = (target.maxZ - target.minZ) * (1 + pad * 2);
  w = Math.max(w, minSpan);
  h = Math.max(h, minSpan / Math.max(aspect, 1));
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  const cx = (target.minX + target.maxX) / 2;
  const cy = (target.minZ + target.maxZ) / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

const union = (a: MapBounds, b: MapBounds): MapBounds => ({
  minX: Math.min(a.minX, b.minX),
  maxX: Math.max(a.maxX, b.maxX),
  minZ: Math.min(a.minZ, b.minZ),
  maxZ: Math.max(a.maxZ, b.maxZ),
});

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// ---------------------------------------------------------------------------
// Static layers (memoised: they only change with data / terrain)
// ---------------------------------------------------------------------------

const Terrain = memo(function Terrain({ terrain }: { terrain: TerrainPaths | null }) {
  if (!terrain) return null;
  return (
    <g>
      {terrain.bands.map((b) => {
        if (b.id === "shallows") return <path key={b.id} d={b.d} fill={BAND_FILL.shallows} fillOpacity={0.5} fillRule="evenodd" />;
        if (b.id === "beach")
          return (
            <g key={b.id}>
              <path d={b.d} fill="none" stroke="#f3e2a9" strokeWidth={5} vectorEffect={NS} strokeLinejoin="round" />
              <path d={b.d} fill={BAND_FILL.beach} fillRule="evenodd" stroke={INK} strokeOpacity={0.55} strokeWidth={1.4} vectorEffect={NS} strokeLinejoin="round" />
            </g>
          );
        const contour = b.id !== "lowland";
        return (
          <path
            key={b.id}
            d={b.d}
            fill={BAND_FILL[b.id]}
            fillRule="evenodd"
            stroke={contour ? "#2c2420" : "none"}
            strokeOpacity={0.18}
            strokeWidth={1}
            vectorEffect={NS}
            strokeLinejoin="round"
          />
        );
      })}
    </g>
  );
});

const Roads = memo(function Roads({ roads, river }: { roads: MapRoad[]; river: string }) {
  return (
    <g strokeLinecap="round" strokeLinejoin="round" fill="none">
      {river && (
        <>
          <path d={river} stroke="#2f8fbf" strokeOpacity={0.35} strokeWidth={4.5} vectorEffect={NS} />
          <path d={river} stroke="#5ec0e6" strokeWidth={3} vectorEffect={NS} />
        </>
      )}
      {roads.map((r) => {
        const look = ROAD_LOOK[r.kind] ?? ROAD_LOOK.road;
        return look.casing ? <path key={`c2-${r.id}`} d={r.d} stroke={look.casing} strokeWidth={look.cw} vectorEffect={NS} /> : null;
      })}
      {roads.map((r) => {
        const look = ROAD_LOOK[r.kind] ?? ROAD_LOOK.road;
        return <path key={`c-${r.id}`} d={r.d} stroke="#2c3440" strokeOpacity={0.5} strokeWidth={look.w + 2.2} vectorEffect={NS} />;
      })}
      {roads.map((r) => {
        const look = ROAD_LOOK[r.kind] ?? ROAD_LOOK.road;
        return (
          <path
            key={r.id}
            d={r.d}
            stroke={look.fill}
            strokeWidth={look.w}
            strokeDasharray={r.provisional ? "4 4" : look.dash}
            strokeLinecap={look.dash ? "butt" : "round"}
            vectorEffect={NS}
          />
        );
      })}
    </g>
  );
});

const Planned = memo(function Planned({ data }: { data: WorldMapData }) {
  if (!data.planned.length) return null;
  return (
    <g>
      {data.planned.map((p) => (
        <g key={p.id}>
          <path d={p.islands} fill="#8fe0e8" fillOpacity={0.4} stroke="#8fe0e8" strokeOpacity={0.5} strokeWidth={14} vectorEffect={NS} />
          <path d={p.islands} fill="url(#wm-hatch)" stroke="#ffffff" strokeOpacity={0.9} strokeWidth={2} strokeDasharray="7 5" vectorEffect={NS} />
          {p.roads.map((d, i) => (
            <path key={i} d={d} fill="none" stroke={INK} strokeOpacity={0.55} strokeWidth={2} strokeDasharray="5 4" vectorEffect={NS} />
          ))}
          {p.bridges.map((d, i) => (
            <path key={`b${i}`} d={d} fill="none" stroke="#ffffff" strokeOpacity={0.6} strokeWidth={2} strokeDasharray="2 6" strokeLinecap="round" vectorEffect={NS} />
          ))}
        </g>
      ))}
    </g>
  );
});

// ---------------------------------------------------------------------------
// Icons (drawn in screen pixels around 0,0)
// ---------------------------------------------------------------------------

function Icon({ kind, planned }: { kind: Landmark["kind"]; planned?: boolean }) {
  const o = planned ? 0.75 : 1;
  switch (kind) {
    case "volcano":
      return (
        <g opacity={o}>
          <path d="M-13 9 L-4 -7 h8 L13 9 Z" fill="#6b5a50" stroke={INK} strokeWidth={1.6} strokeLinejoin="round" />
          <path d="M-4 -7 Q0 -3 4 -7" fill="#ff7a3d" stroke={INK} strokeWidth={1.2} />
          <path d="M-2 -10 q-3 -5 1 -9 M3 -11 q3 -4 0 -8" fill="none" stroke="#e8e2da" strokeWidth={2} strokeLinecap="round" />
        </g>
      );
    case "castle":
      return (
        <g stroke={INK} strokeWidth={1.5} strokeLinejoin="round">
          <path d="M-11 9 V-5 h4 v3 h3 v-3 h8 v3 h3 v-3 h4 V9 Z" fill="#d8cbb8" />
          <path d="M-3 9 v-6 a3 3 0 0 1 6 0 v6" fill="#7a5a3a" />
          <path d="M0 -5 V-14 l6 2.5 l-6 2.5" fill="#e85d3a" />
        </g>
      );
    case "city":
      return (
        <g stroke={INK} strokeWidth={1.4} strokeLinejoin="round">
          <rect x={-12} y={-4} width={7} height={13} fill="#a29fae" />
          <rect x={-5} y={-12} width={8} height={21} fill="#c9c6d6" />
          <rect x={3} y={-7} width={9} height={16} fill="#a29fae" />
          <path d="M-3 -9 h4 M-3 -5 h4 M-3 -1 h4" stroke="#ffd34a" strokeWidth={1.6} />
        </g>
      );
    case "velodrome":
      return (
        <g>
          <ellipse rx={12} ry={7.5} fill="#e6e1d6" stroke={INK} strokeWidth={1.5} />
          <ellipse rx={7} ry={3.5} fill="#8ccf5e" stroke="#f04fa0" strokeWidth={1.4} />
        </g>
      );
    case "causeway":
      return (
        <g stroke={INK} strokeWidth={1.4}>
          <path d="M-12 4 Q0 -8 12 4" fill="none" stroke="#d9c99a" strokeWidth={6} strokeLinecap="round" />
          <path d="M-12 4 Q0 -8 12 4" fill="none" stroke="#fff" strokeWidth={1.6} />
          <path d="M-14 9 q3.5 -3 7 0 t7 0 t7 0 t7 0" fill="none" stroke="#2a7fb5" strokeWidth={1.5} />
        </g>
      );
    case "lighthouse":
      return (
        <g opacity={o} stroke={INK} strokeWidth={1.4} strokeLinejoin="round">
          <path d="M-4.5 10 L-2.5 -8 h5 L4.5 10 Z" fill="#fff" />
          <path d="M-3.6 2 h7.2 l.6 4 h-8.4 Z M-3 -3.5 h6 l.4 3 h-6.8 Z" fill="#d64545" strokeWidth={0} />
          <circle cy={-10.5} r={3} fill="#ffd34a" />
          <path d="M5 -11 l7 -3 M5 -10 l7 2" stroke="#ffd34a" strokeWidth={1.6} strokeLinecap="round" />
        </g>
      );
    case "town":
      return (
        <g stroke={INK} strokeWidth={1.3} strokeLinejoin="round">
          <path d="M-9 8 V0 l4.5 -4 l4.5 4 V8 Z" fill="#f2d6a2" />
          <path d="M0 8 V-6 l4 -6 l4 6 V8 Z" fill="#e8c48a" />
        </g>
      );
    case "village":
      return <circle r={4} fill="#fff6e0" stroke={INK} strokeWidth={1.4} />;
    case "winery":
      return (
        <g stroke={INK} strokeWidth={1.2}>
          <circle cx={-3} cy={0} r={3.2} fill="#7a3f86" />
          <circle cx={3} cy={0} r={3.2} fill="#7a3f86" />
          <circle cx={0} cy={5} r={3.2} fill="#7a3f86" />
          <path d="M0 -3 v-5" stroke="#4f8a3a" strokeWidth={1.8} />
        </g>
      );
    case "springs":
      return (
        <g>
          <ellipse cy={5} rx={9} ry={4} fill="#6fd0e8" stroke={INK} strokeWidth={1.3} />
          <path d="M-4 1 q-3 -4 0 -8 M1 0 q-3 -4 0 -9 M6 1 q-3 -4 0 -8" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" />
        </g>
      );
  }
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

export type WorldMapProps = {
  data: WorldMapData;
  terrain: TerrainPaths | null;
  selectedId: string;
  hoverId: string | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  className?: string;
};

export function WorldMap({ data, terrain, selectedId, hoverId, onSelect, onHover, className = "" }: WorldMapProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  /** The pointer is over the map itself (don't re-frame under the user's cursor). */
  const mapHovering = useRef(false);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [follow, setFollow] = useState(true);
  const byId = useMemo(() => new Map(data.routes.map((r) => [r.id, r])), [data]);
  const selected = byId.get(selectedId) ?? data.routes[0];
  const hovered = hoverId && hoverId !== selected?.id ? byId.get(hoverId) ?? null : null;
  const [tip, setTip] = useState<{ x: number; y: number; name: string } | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(1, e.contentRect.width), h: Math.max(1, e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const aspect = size.w / size.h;
  // A new pick (from the list or the map) flies back to following the route.
  useEffect(() => setFollow(true), [selectedId]);
  const worldView = useMemo(() => fitView(data.bounds, aspect, 0, 0), [data.bounds, aspect]);
  // Hovering a route elsewhere (list or map) widens the view to show both, after a beat.
  const [peek, setPeek] = useState<MapRoute | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setPeek(hovered), hovered ? 260 : 500);
    return () => clearTimeout(t);
  }, [hovered]);
  const target = useMemo(() => {
    if (!follow || !selected) return worldView;
    const b = peek && !mapHovering.current ? union(selected.bbox, peek.bbox) : selected.bbox;
    return fitView(b, aspect, 4200, 0.16);
  }, [follow, selected, peek, aspect, worldView]);

  // Animated view: fly to the target, or follow the user's pan / zoom.
  const [view, setView] = useState<View>(target);
  const viewRef = useRef(view);
  viewRef.current = view;
  const anim = useRef(0);
  const flyTo = useCallback((to: View, ms = 650) => {
    cancelAnimationFrame(anim.current);
    const from = viewRef.current;
    // Keep the aspect consistent (container resizes).
    const t0 = performance.now();
    const tick = () => {
      const t = Math.min(1, (performance.now() - t0) / ms);
      const k = ease(t);
      const v = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, w: from.w + (to.w - from.w) * k, h: from.h + (to.h - from.h) * k };
      viewRef.current = v;
      setView(v);
      if (t < 1) anim.current = requestAnimationFrame(tick);
    };
    anim.current = requestAnimationFrame(tick);
  }, []);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      setView(target);
      return;
    }
    const reduce = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    flyTo(target, reduce ? 1 : 650);
  }, [target, flyTo]);
  useEffect(() => () => cancelAnimationFrame(anim.current), []);

  // Normalise the view's aspect to the box (between flights).
  const v = useMemo(() => {
    const cx = view.x + view.w / 2;
    const cy = view.y + view.h / 2;
    let w = view.w;
    let h = view.h;
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  }, [view, aspect]);
  const upp = v.w / size.w;
  /** Labels / icons shrink a little on small maps. */
  const ui = Math.max(0.68, Math.min(1, size.w / 720));

  const toWorld = (clientX: number, clientY: number) => {
    const r = boxRef.current!.getBoundingClientRect();
    return [v.x + ((clientX - r.left) / r.width) * v.w, v.y + ((clientY - r.top) / r.height) * v.h] as const;
  };

  // --- Hit testing (forward courses, plus whatever is selected) -------------
  const candidates = useMemo(() => data.routes.filter((r) => r.courseId === r.id || r.id === selected?.id), [data.routes, selected]);
  const routesAt = (x: number, z: number) => {
    const tol = (14 * upp) ** 2;
    return candidates
      .map((r) => ({ r, d: distanceToRoute(r, x, z) }))
      .filter((c) => c.d < tol)
      .sort((a, b) => a.d - b.d)
      .map((c) => c.r)
      // One entry per course (the selected direction wins).
      .filter((r, i, arr) => arr.findIndex((o) => o.courseId === r.courseId) === i);
  };

  // --- Pointer: drag to pan, click to pick, hover to preview ---------------
  const drag = useRef<{ id: number; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    cancelAnimationFrame(anim.current);
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: v.x, vy: v.y, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d && d.id === e.pointerId) {
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      if (!d.moved && Math.hypot(dx, dy) > 5) {
        d.moved = true;
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        setFollow(false);
        setTip(null);
      }
      if (d.moved) setView({ ...v, x: d.vx - dx * upp, y: d.vy - dy * upp });
      return;
    }
    if (e.pointerType !== "mouse") return;
    mapHovering.current = true;
    const [x, z] = toWorld(e.clientX, e.clientY);
    const hit = routesAt(x, z)[0] ?? null;
    const r = boxRef.current!.getBoundingClientRect();
    setTip(hit ? { x: e.clientX - r.left, y: e.clientY - r.top, name: hit.route.name } : null);
    onHover(hit ? hit.id : null);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const [x, z] = toWorld(e.clientX, e.clientY);
    const hits = routesAt(x, z);
    if (!hits.length) return;
    const at = selected ? hits.findIndex((h) => h.courseId === selected.courseId) : -1;
    const pick = at >= 0 && hits.length > 1 ? hits[(at + 1) % hits.length] : hits[0];
    if (pick.courseId !== selected?.courseId) onSelect(pick.id);
    setFollow(true);
  };
  const onPointerLeave = () => {
    mapHovering.current = false;
    setTip(null);
    onHover(null);
  };

  // Wheel zoom about the cursor.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(anim.current);
      setFollow(false);
      const cur = viewRef.current;
      const r = el.getBoundingClientRect();
      const fx = (e.clientX - r.left) / r.width;
      const fy = (e.clientY - r.top) / r.height;
      zoomAt(cur, Math.exp(e.deltaY * 0.0015), fx, fy);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });
  const maxW = (data.bounds.maxX - data.bounds.minX) * 1.4;
  const zoomAt = (cur: View, k: number, fx = 0.5, fy = 0.5) => {
    const w = Math.max(1200, Math.min(maxW, cur.w * k));
    const s = w / cur.w;
    const h = cur.h * s;
    const nv = { x: cur.x + (cur.w - w) * fx, y: cur.y + (cur.h - h) * fy, w, h };
    viewRef.current = nv;
    setView(nv);
  };
  const zoomButton = (k: number) => {
    setFollow(false);
    const w = Math.max(1200, Math.min(maxW, v.w * k));
    const h = w / aspect;
    flyTo({ x: v.x + (v.w - w) / 2, y: v.y + (v.h - h) / 2, w, h }, 300);
  };

  // Keyboard: arrows pan, +/- zoom, 0 / Escape = fit the selected route, W = whole world.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const pan = 0.18;
    const k = e.key;
    if (k === "+" || k === "=") zoomButton(0.7);
    else if (k === "-" || k === "_") zoomButton(1.4);
    else if (k === "0" || k === "Escape" || k === "f") {
      setFollow(true);
      flyTo(selected ? fitView(selected.bbox, aspect, 4200, 0.16) : worldView);
    } else if (k === "w") {
      setFollow(false);
      flyTo(worldView);
    } else if (k.startsWith("Arrow")) {
      setFollow(false);
      const dx = k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0;
      const dy = k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0;
      flyTo({ ...v, x: v.x + dx * v.w * pan, y: v.y + dy * v.h * pan }, 200);
    } else return;
    e.preventDefault();
  };

  // --- Route overlays -------------------------------------------------------
  // Chevrons at least ~80 px apart on screen.
  const arrows = useMemo(() => {
    if (!selected) return [];
    const spacing = 80 * upp;
    const out: MapRoute["arrows"] = [];
    let last: { x: number; z: number } | null = null;
    for (const a of selected.arrows) {
      if (last && Math.hypot(a.x - last.x, a.z - last.z) < spacing) continue;
      out.push(a);
      last = a;
    }
    return out;
  }, [selected, upp]);

  const tierMax = upp < 9 ? 2 : upp < 22 ? 1 : 0;
  const S = (x: number, z: number, extra = "") => `translate(${x} ${z}) scale(${upp * ui})${extra}`;
  const startLabel = selected?.route.reverse ? "Start · reverse" : "Start / finish";

  return (
    <div
      ref={boxRef}
      className={`relative overflow-hidden select-none touch-none outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${className}`}
      style={{ background: "radial-gradient(120% 90% at 45% 40%, #5cc4e0 0%, #3a98c6 55%, #2a7fb5 100%)" }}
      tabIndex={0}
      role="application"
      aria-roledescription="map"
      aria-label={`Map of Cycloopia${selected ? `, showing ${selected.route.name}` : ""}. Arrow keys pan, plus and minus zoom, F fits the route, W shows the whole world.`}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onPointerCancel={() => (drag.current = null)}
    >
      <svg
        className="absolute inset-0 w-full h-full"
        viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden
        style={{ fontFamily: "var(--font-rubik), ui-rounded, system-ui, sans-serif", cursor: tip ? "pointer" : drag.current?.moved ? "grabbing" : "grab" }}
      >
        <defs>
          <pattern id="wm-waves" width={60 * upp} height={30 * upp} patternUnits="userSpaceOnUse">
            <path d={`M0 ${15 * upp} q${7.5 * upp} ${-6 * upp} ${15 * upp} 0 t${15 * upp} 0`} fill="none" stroke="#fff" strokeOpacity={0.13} strokeWidth={1.5} vectorEffect={NS} />
          </pattern>
          <pattern id="wm-hatch" width={9 * upp} height={9 * upp} patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
            <rect width={9 * upp} height={9 * upp} fill="#a9d79a" fillOpacity={0.55} />
            <path d={`M0 0 V${9 * upp}`} stroke="#ffffff" strokeOpacity={0.55} strokeWidth={3 * upp} />
          </pattern>
        </defs>
        <rect x={v.x - v.w} y={v.y - v.h} width={v.w * 3} height={v.h * 3} fill="url(#wm-waves)" />

        <Planned data={data} />
        <Terrain terrain={terrain} />
        <Roads roads={data.roads} river={data.river} />

        {/* Hovered (preview) route */}
        {hovered && (
          <g fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
            <path d={hovered.d} stroke={INK} strokeOpacity={0.6} strokeWidth={8} vectorEffect={NS} />
            <path d={hovered.d} stroke="#7dd3fc" strokeWidth={5} vectorEffect={NS} />
          </g>
        )}

        {/* Selected route */}
        {selected && (
          <g fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" key={selected.id}>
            <path d={selected.d} stroke={INK} strokeWidth={10} vectorEffect={NS} />
            <path d={selected.d} stroke={ROUTE_COLOUR} strokeWidth={6} vectorEffect={NS} />
            {selected.loose && <path d={selected.loose} stroke="#ffe2b8" strokeWidth={2.2} strokeDasharray="4 4" strokeLinecap="butt" vectorEffect={NS} />}
            {selected.segments.map((s) => {
              const st = SEGMENT_STYLE[s.kind];
              return (
                <g key={s.id}>
                  <path d={s.d} stroke={st.base} strokeWidth={6} vectorEffect={NS} />
                  <path d={s.d} stroke={st.dot} strokeWidth={st.dotWidth} strokeDasharray={st.dash} strokeLinecap={st.cap} vectorEffect={NS} />
                </g>
              );
            })}
            {arrows.map((a, i) => (
              <path key={i} transform={S(a.x, a.z, ` rotate(${a.a})`)} d="M-3.5 -4 L2.5 0 L-3.5 4" stroke="#fff" strokeWidth={2.2} />
            ))}
          </g>
        )}

        {/* Landmarks */}
        <g pointerEvents="none">
          {data.landmarks
            .filter((l) => l.tier <= tierMax)
            // Don't hide under the start marker.
            .filter((l) => !selected || Math.hypot(l.at[0] - selected.start[0], l.at[1] - selected.start[1]) > 34 * upp)
            .map((l) => (
              <g key={l.id} transform={S(l.at[0], l.at[1])}>
                <Icon kind={l.kind} planned={l.planned} />
                {l.kind !== "volcano" && l.name && (
                  <text
                    y={l.kind === "village" ? 15 : 22}
                    textAnchor="middle"
                    fontSize={l.tier === 2 ? 10 : 11}
                    fontWeight={700}
                    fill={INK}
                    stroke="#fff"
                    strokeWidth={3}
                    strokeOpacity={0.85}
                    paintOrder="stroke"
                  >
                    {l.name}
                  </text>
                )}
              </g>
            ))}
        </g>

        {/* Segment badges + start line */}
        {selected && (
          <g pointerEvents="none">
            {selected.segments.map((s) => (
              <g key={s.id} transform={S(s.start[0], s.start[1])}>
                {s.kind === "climb" ? (
                  <g>
                    <circle r={7} fill="#fff" stroke={INK} strokeWidth={1.6} />
                    <circle cx={-2.5} cy={-2} r={1.7} fill="#e5383b" />
                    <circle cx={2.6} cy={-1} r={1.7} fill="#e5383b" />
                    <circle cx={-0.5} cy={3} r={1.7} fill="#e5383b" />
                  </g>
                ) : (
                  <g>
                    <circle r={7} fill="#22c55e" stroke={INK} strokeWidth={1.6} />
                    <path d="M-1.5 -4 l-2 4.5 h3.5 l-1.5 4 l5 -5.5 h-3.5 l1.5 -3 z" fill="#fff" />
                  </g>
                )}
              </g>
            ))}
            <g transform={S(selected.start[0], selected.start[1], ` rotate(${selected.startHeading + 90})`)}>
              <rect x={-9} y={-3.5} width={18} height={7} fill="#fff" stroke={INK} strokeWidth={1.6} rx={1} />
              {[0, 1, 2, 3, 4, 5].map((k) => (
                <rect key={k} x={-9 + k * 3} y={k % 2 ? 0 : -3.5} width={3} height={3.5} fill={INK} />
              ))}
            </g>
            <g transform={S(selected.start[0], selected.start[1])}>
              <g transform="translate(0 -20)">
                <rect x={-36} y={-9} width={72} height={16} rx={8} fill={INK} />
                <text y={3} textAnchor="middle" fontSize={9} fontWeight={800} fill="#fff" letterSpacing={0.6}>
                  {startLabel.toUpperCase()}
                </text>
              </g>
            </g>
          </g>
        )}

        {/* Region names */}
        <g pointerEvents="none" textAnchor="middle">
          {data.labels.map((l) => {
            const big = l.size === "xl" ? 22 : l.size === "lg" ? 16 : 13;
            return (
              <g key={l.id} transform={S(l.at[0], l.at[1], l.rotate ? ` rotate(${l.rotate})` : "")} opacity={l.planned ? 0.95 : 1}>
                <text fontSize={big} fontWeight={900} letterSpacing={big * 0.06} fill={l.planned ? "#ffffff" : INK} stroke={l.planned ? INK : "#fff"} strokeWidth={big * 0.3} strokeOpacity={l.planned ? 0.55 : 0.9} paintOrder="stroke" strokeLinejoin="round">
                  {l.name.toUpperCase()}
                </text>
                {l.sub && (
                  <text y={big * 0.85} fontSize={10.5} fontWeight={700} fill={l.planned ? "#fff" : "#1e4a66"} stroke={l.planned ? INK : "#fff"} strokeOpacity={l.planned ? 0.45 : 0.85} strokeWidth={3} paintOrder="stroke">
                    {l.sub}
                  </text>
                )}
                {l.planned && (
                  <g transform={`translate(0 ${big * 0.85 + 16})`}>
                    <rect x={-40} y={-9} width={80} height={16} rx={8} fill="#ffd34a" stroke={INK} strokeWidth={1.5} />
                    <text y={3} fontSize={8.5} fontWeight={900} letterSpacing={1} fill={INK}>
                      COMING SOON
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {!terrain && (
        <div className="absolute inset-x-0 top-3 flex justify-center pointer-events-none">
          <span className="rounded-full bg-[#123047]/80 px-3 py-1 text-[0.6rem] font-black uppercase tracking-[0.2em] text-white/80 animate-pulse">
            Surveying the coastline…
          </span>
        </div>
      )}

      {tip && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg bg-[#123047] px-2 py-1 text-[0.65rem] font-black text-white shadow-lg whitespace-nowrap"
          style={{ left: tip.x, top: tip.y - 12 }}
        >
          {tip.name}
        </div>
      )}

      {/* Controls */}
      <div className="absolute right-2 top-2 flex flex-col gap-1" onPointerDown={(e) => e.stopPropagation()}>
        <MapButton label="Zoom in" onClick={() => zoomButton(0.7)}>
          +
        </MapButton>
        <MapButton label="Zoom out" onClick={() => zoomButton(1.4)}>
          −
        </MapButton>
        <MapButton
          label={follow ? "Show the whole world" : "Fit the selected route"}
          onClick={() => {
            if (follow) {
              setFollow(false);
              flyTo(worldView);
            } else setFollow(true);
          }}
        >
          {follow ? (
            <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" aria-hidden>
              <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M2 8h12M8 2c-3 3.5-3 8.5 0 12M8 2c3 3.5 3 8.5 0 12" fill="none" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          ) : (
            <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" aria-hidden>
              <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" strokeWidth="1.8" />
            </svg>
          )}
        </MapButton>
      </div>

      {/* Compass + scale */}
      <div className="pointer-events-none absolute left-2 top-2 flex h-9 w-9 flex-col items-center justify-center rounded-full bg-white/85 shadow">
        <svg viewBox="-10 -12 20 22" className="h-5 w-5" aria-hidden>
          <path d="M0 -10 L5 6 L0 2.5 L-5 6Z" fill="#d64545" />
        </svg>
        <span className="-mt-1 text-[0.5rem] font-black text-[#123047]">N</span>
      </div>
      <ScaleBar upp={upp} />
    </div>
  );
}

function MapButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/90 text-base font-black leading-none text-[#123047] shadow hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
    >
      {children}
    </button>
  );
}

function ScaleBar({ upp }: { upp: number }) {
  // A round distance ~90 px long.
  const target = upp * 90;
  const steps = [100, 200, 500, 1000, 2000, 5000, 10000];
  const m = steps.find((s) => s >= target) ?? 10000;
  const px = m / upp;
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 text-[0.55rem] font-black text-white drop-shadow">
      <div className="mb-0.5">{m >= 1000 ? `${m / 1000} km` : `${m} m`}</div>
      <div className="flex h-1.5 overflow-hidden rounded-sm ring-1 ring-[#123047]/60" style={{ width: px }}>
        <div className="flex-1 bg-[#123047]" />
        <div className="flex-1 bg-white" />
      </div>
    </div>
  );
}
