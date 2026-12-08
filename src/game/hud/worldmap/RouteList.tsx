"use client";

import { useMemo, useRef } from "react";
import { formatDistance } from "../format";
import { CATEGORY_LABEL, CATEGORY_ORDER, type MapRoute, type RouteCategory } from "./data";

/** Category accent (chip / rail colours). */
export const CATEGORY_COLOUR: Record<RouteCategory, string> = {
  starter: "#7dd3fc",
  flat: "#60a5fa",
  rolling: "#8ccf5e",
  mountain: "#ff6a3d",
  gravel: "#e7c08a",
  city: "#f04fa0",
};

/**
 * Courses grouped by type. One card per course (its forward route; the
 * direction is picked in the details). Hover / focus previews it on the
 * map; ↑ ↓ move between cards, Enter / Space pick.
 */
export function RouteList({
  routes,
  selectedId,
  onSelect,
  onHover,
}: {
  routes: MapRoute[];
  selectedId: string;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const byId = useMemo(() => new Map(routes.map((r) => [r.id, r])), [routes]);
  const selected = byId.get(selectedId);
  const groups = useMemo(() => {
    const courses = routes.filter((r) => r.courseId === r.id);
    return CATEGORY_ORDER.map((c) => ({ c, items: courses.filter((r) => r.category === c) })).filter((g) => g.items.length);
  }, [routes]);
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-course]") ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next = at;
    if (e.key === "ArrowDown") next = Math.min(buttons.length - 1, at + 1);
    else if (e.key === "ArrowUp") next = Math.max(0, at - 1);
    else if (e.key === "Home") next = 0;
    else next = buttons.length - 1;
    buttons[next]?.focus();
    e.preventDefault();
  };

  return (
    <div ref={listRef} className="space-y-3" onKeyDown={onKeyDown} onMouseLeave={() => onHover(null)}>
      {groups.map(({ c, items }) => (
        <div key={c} role="group" aria-label={CATEGORY_LABEL[c].title}>
          <div className="mb-1 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ background: CATEGORY_COLOUR[c] }} />
            <span className="text-[0.6rem] font-black uppercase tracking-[0.2em] text-white/70">{CATEGORY_LABEL[c].title}</span>
            <span className="text-[0.55rem] font-bold text-white/35">{CATEGORY_LABEL[c].blurb}</span>
            <span className="h-px flex-1 bg-white/10" />
          </div>
          <div className="space-y-1">
            {items.map((course) => {
              const active = selected?.courseId === course.id;
              // Show the chosen direction's numbers on the active card.
              const shown = active && selected ? selected : course;
              const r = shown.route;
              const len = formatDistance(r.length);
              const kom = r.segments.filter((s) => s.kind === "climb").length;
              const sprints = r.segments.length - kom;
              return (
                <button
                  key={course.id}
                  type="button"
                  data-course={course.id}
                  aria-pressed={active}
                  onClick={() => onSelect(active && selected ? selected.id : course.id)}
                  onMouseEnter={() => onHover(shown.id)}
                  onFocus={() => onHover(shown.id)}
                  onBlur={() => onHover(null)}
                  className={`group relative w-full overflow-hidden rounded-xl border py-1.5 pl-3 pr-2.5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                    active ? "border-white/45 bg-white/[0.13]" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]"
                  }`}
                >
                  <span
                    className={`absolute inset-y-0 left-0 w-1 transition-all ${active ? "w-1.5" : "opacity-60"}`}
                    style={{ background: CATEGORY_COLOUR[course.category] }}
                  />
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-black">{shown.route.name}</span>
                    <span className="shrink-0 text-[0.65rem] font-bold tabular-nums text-white/60">
                      {len.value} {len.unit} · {Math.round(r.totalAscent)} m ↑
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.58rem] font-bold text-white/45">
                    <span>{shown.regions.join(" → ")}</span>
                    {r.gravelShare > 0 && <span className="text-amber-200/90">gravel {Math.round(r.gravelShare * 100)}%</span>}
                    {kom > 0 && <span className="text-red-200/90">{kom} KOM</span>}
                    {sprints > 0 && <span className="text-green-200/90">{sprints} sprint{sprints > 1 ? "s" : ""}</span>}
                    {course.route.oppositeId && <span className="text-white/35">⇄ both ways</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
