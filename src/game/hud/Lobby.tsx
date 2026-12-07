"use client";

import type { Workout } from "@/machines/types";
import WorkoutPreview from "@/modules/workout/WorkoutPreview";
import type { Route } from "../core/route";
import { TIME_OF_DAY_OPTIONS, WEATHER_OPTIONS, setAtmospherePreferences } from "../render/atmosphere/preferences";
import { BikeSummary } from "./customiser/Customiser";
import { DevicesPanel } from "./DevicesPanel";
import { formatDuration, formatDistance } from "./format";
import { glass } from "./Hud";
import type { StoredRiderSettings } from "./settings";

export type WorkoutOption = { id: string; workout: Workout; duration: number };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[0.55rem] uppercase tracking-[0.2em] text-white/45 font-bold">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

/** Pick a course and which way round to ride it. */
function RoutePicker({ routes, value, onChange }: { routes: Route[]; value: string; onChange: (id: string) => void }) {
  const byId = new Map(routes.map((r) => [r.id, r]));
  const selected = byId.get(value) ?? routes[0];
  // One card per course (its forward route); direction is a toggle.
  const courses = routes.filter((r) => !r.reverse || !r.oppositeId || !byId.has(r.oppositeId));
  const courseOf = (r: Route) => (r.reverse && r.oppositeId && byId.has(r.oppositeId) ? byId.get(r.oppositeId)! : r);
  const current = courseOf(selected);
  const reverse = current.oppositeId ? byId.get(current.oppositeId) : undefined;
  return (
    <div className="space-y-2">
      {courses.map((course) => {
        const active = course.id === current.id;
        const shown = active ? selected : course;
        const len = formatDistance(shown.length);
        return (
          <button
            key={course.id}
            type="button"
            onClick={() => onChange(active ? selected.id : course.id)}
            className={`w-full text-left rounded-xl border px-3 py-2 transition ${
              active ? "border-white/40 bg-white/[0.1]" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
            }`}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-black">{shown.name}</span>
              <span className="text-[0.65rem] font-bold text-white/50 tabular-nums">
                {len.value} {len.unit} · {Math.round(shown.totalAscent)} m ↑
              </span>
            </div>
            <div className="mt-0.5 text-[0.65rem] text-white/45 leading-snug">{shown.description}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {shown.gravelShare > 0 && (
                <span className="rounded px-1.5 py-0.5 text-[0.55rem] font-black uppercase tracking-wider bg-amber-500/25 text-amber-200">
                  Gravel {Math.round(shown.gravelShare * 100)}%
                </span>
              )}
              {shown.segments.map((seg) => (
                <span
                  key={seg.id}
                  className={`rounded px-1.5 py-0.5 text-[0.55rem] font-black uppercase tracking-wider ${
                    seg.kind === "climb" ? "bg-red-500/25 text-red-200" : "bg-green-500/25 text-green-200"
                  }`}
                >
                  {seg.name}
                </span>
              ))}
            </div>
          </button>
        );
      })}
      {reverse && (
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.05] p-1" role="radiogroup" aria-label="Direction">
          {[
            { label: "Forward", route: current },
            { label: "Reverse", route: reverse },
          ].map((o) => (
            <button
              key={o.route.id}
              type="button"
              role="radio"
              aria-checked={selected.id === o.route.id}
              onClick={() => onChange(o.route.id)}
              className={`rounded-lg py-1.5 text-xs font-black transition ${
                selected.id === o.route.id ? "bg-white text-black" : "text-white/60 hover:text-white"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const input =
  "w-full rounded-lg bg-white/[0.07] border border-white/10 px-2.5 py-1.5 text-sm font-bold tabular-nums text-white focus:outline-none focus:border-white/30";

export function Lobby({
  routes,
  settings,
  ftp,
  workouts,
  selectedWorkout,
  onSelectWorkout,
  onChange,
  onChangeFtp,
  onStart,
  onCustomise,
}: {
  routes: Route[];
  settings: StoredRiderSettings;
  ftp: number;
  workouts: WorkoutOption[];
  selectedWorkout: string;
  onSelectWorkout: (id: string) => void;
  onChange: (s: StoredRiderSettings) => void;
  onChangeFtp: (ftp: number) => void;
  onStart: () => void;
  /** Open the full-screen garage */
  onCustomise: () => void;
}) {
  const set = <K extends keyof StoredRiderSettings>(k: K, v: StoredRiderSettings[K]) => onChange({ ...settings, [k]: v });
  const route = routes.find((r) => r.id === settings.routeId) ?? routes[0];
  const length = formatDistance(route.length);
  const climb = route.segments.find((s) => s.kind === "climb");
  const chosen = workouts.find((w) => w.id === selectedWorkout);

  return (
    <div className="absolute inset-0 flex items-start justify-start p-3 md:p-6 pointer-events-none">
      <div className={`${glass} pointer-events-auto rounded-3xl w-full max-w-md p-5 md:p-6 space-y-5 text-white max-h-full overflow-y-auto`}>
        <div>
          <div className="text-[0.6rem] uppercase tracking-[0.3em] text-white/45 font-bold">Cycloop World</div>
          <h1 className="text-3xl font-display font-black leading-tight">Cycloop Island</h1>
          <div className="flex gap-3 mt-1 text-xs text-white/60 font-bold">
            <span>
              {length.value} {length.unit} loop
            </span>
            <span>·</span>
            <span>{Math.round(route.totalAscent)} m ascent</span>
            {climb && (
              <>
                <span>·</span>
                <span className="text-red-300">{climb.name}</span>
              </>
            )}
          </div>
        </div>

        {/* Not a <Field> (a <label>): it holds several buttons. */}
        <section>
          <span className="text-[0.55rem] uppercase tracking-[0.2em] text-white/45 font-bold">Route</span>
          <div className="mt-1">
            <RoutePicker routes={routes} value={route.id} onChange={(id) => set("routeId", id)} />
          </div>
        </section>

        <section className="space-y-2">
          <div className="text-xs font-bold text-white/70">Devices</div>
          <DevicesPanel />
        </section>

        <section className="grid grid-cols-4 gap-2">
          <div className="col-span-4">
            <Field label="Name">
              <input className={input} value={settings.name} maxLength={20} onChange={(e) => set("name", e.target.value)} />
            </Field>
          </div>
          <Field label="Weight kg">
            <input className={input} type="number" min={30} max={200} value={settings.weight} onChange={(e) => set("weight", Number(e.target.value) || 75)} />
          </Field>
          <Field label="Height cm">
            <input className={input} type="number" min={120} max={220} value={settings.height} onChange={(e) => set("height", Number(e.target.value) || 178)} />
          </Field>
          <Field label="FTP W">
            <input className={input} type="number" min={50} max={600} value={ftp} onChange={(e) => onChangeFtp(Number(e.target.value) || 200)} />
          </Field>
          <Field label="W/kg">
            <div className="px-2.5 py-1.5 text-sm font-bold tabular-nums text-white/60">{(ftp / settings.weight).toFixed(2)}</div>
          </Field>
        </section>

        <section>
          <Field label="Rider & bike">
            <BikeSummary settings={settings} onCustomise={onCustomise} />
          </Field>
        </section>

        <section className="space-y-3">
          <Field label={`Trainer difficulty · ${Math.round(settings.difficulty * 100)}%`}>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(settings.difficulty * 100)}
              onChange={(e) => set("difficulty", Number(e.target.value) / 100)}
              className="w-full accent-amber-400"
            />
            <div className="text-[0.65rem] text-white/40 leading-snug">
              How much of each gradient you feel in your legs. Your speed is always computed from your real power and weight.
            </div>
          </Field>
          <Field label={`AI riders · ${settings.bots}`}>
            <input type="range" min={0} max={12} value={settings.bots} onChange={(e) => set("bots", Number(e.target.value))} className="w-full accent-sky-400" />
          </Field>
        </section>

        <section className="grid grid-cols-2 gap-2">
          <Field label="Time of day">
            <select
              className={input}
              value={settings.timeOfDay ?? "dynamic"}
              onChange={(e) => {
                const v = e.target.value as StoredRiderSettings["timeOfDay"];
                setAtmospherePreferences({ time: v });
                set("timeOfDay", v);
              }}
            >
              {TIME_OF_DAY_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Weather">
            <select
              className={input}
              value={settings.weather ?? "clear"}
              onChange={(e) => {
                const v = e.target.value as StoredRiderSettings["weather"];
                setAtmospherePreferences({ weather: v });
                set("weather", v);
              }}
            >
              {WEATHER_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
        </section>

        <section>
          <Field label="Workout">
            <select className={input} value={selectedWorkout} onChange={(e) => onSelectWorkout(e.target.value)}>
              <option value="">Free ride</option>
              {workouts.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.workout.name} · {formatDuration(w.duration)}
                </option>
              ))}
            </select>
          </Field>
          {chosen && (
            <div className="mt-2 h-12 rounded-lg bg-white/[0.03] overflow-hidden">
              <WorkoutPreview workout={chosen.workout} className="w-full h-full" />
            </div>
          )}
        </section>

        <div className="flex items-center gap-3">
          <button
            onClick={onStart}
            className="flex-1 rounded-2xl bg-white text-black py-3.5 text-lg font-display font-black hover:bg-white/90 active:scale-[0.99] transition"
          >
            Start ride
          </button>
          <button
            onClick={() => set("quality", settings.quality === "high" ? "low" : "high")}
            className="rounded-2xl bg-white/[0.07] px-3 py-3.5 text-xs font-bold text-white/60"
            title="Graphics quality"
          >
            {settings.quality === "high" ? "HQ" : "LQ"}
          </button>
        </div>
        <div className="text-[0.65rem] text-white/35 leading-relaxed">
          ← → change lane · U U-turn · C cycle camera · G customise · Space pause
        </div>
      </div>
    </div>
  );
}
