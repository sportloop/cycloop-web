"use client";

import { useEffect, useMemo, useState } from "react";

import type { Workout } from "@/machines/types";
import WorkoutPreview from "@/modules/workout/WorkoutPreview";
import type { Route } from "../core/route";
import { TIME_OF_DAY_OPTIONS, WEATHER_OPTIONS, setAtmospherePreferences } from "../render/atmosphere/preferences";
import { BikeSummary } from "./customiser/Customiser";
import { DevicesPanel } from "./DevicesPanel";
import { formatDuration, formatDistance } from "./format";
import { glass } from "./Hud";
import type { StoredRiderSettings } from "./settings";
import { RouteDetails, RouteList, useMediaQuery, useWorldMap, WorldMap } from "./worldmap";
import { ROUTE_COLOUR } from "./worldmap/theme";
import { getWorld } from "../world/island";
import { ACHIEVEMENTS, loadCoverage } from "../world/roadCoverage";

/** Ride-every-road progress from this browser's saved rides (read on mount: localStorage). */
function useRoadProgress() {
  const [progress, setProgress] = useState<{ ridden: number; total: number; tour: boolean } | null>(null);
  useEffect(() => {
    const c = loadCoverage(getWorld().roads);
    setProgress({ ...c.progress(), tour: c.hasAward(ACHIEVEMENTS.tour.id) });
  }, []);
  return progress;
}

/** "Roads ridden 37 / 52" with a bar, and the Tour of Cycloopia badge once earned. */
function RoadProgress({ progress }: { progress: { ridden: number; total: number; tour: boolean } }) {
  const share = progress.total ? progress.ridden / progress.total : 0;
  return (
    <div
      className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[0.65rem] font-bold text-white/70"
      title={progress.tour ? `${ACHIEVEMENTS.tour.name}: ${ACHIEVEMENTS.tour.detail}` : "Ride every road in Cycloopia for the Tour of Cycloopia achievement"}
    >
      <span className="uppercase tracking-[0.16em] text-white/45">Roads ridden</span>
      <span className="tabular-nums text-white">
        {progress.ridden} / {progress.total}
      </span>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-white/10" aria-hidden>
        <span className="block h-full rounded-full bg-amber-400" style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
      {progress.tour && <span className="rounded-full bg-amber-400/90 px-2 py-0.5 text-[0.6rem] font-black text-black">♛ {ACHIEVEMENTS.tour.name}</span>}
    </div>
  );
}

export type WorkoutOption = { id: string; workout: Workout; duration: number };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[0.55rem] uppercase tracking-[0.2em] text-white/45 font-bold">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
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

  // World map: data-driven from the live world (new routes / roads / regions appear on their own).
  const { data, terrain } = useWorldMap();
  const offered = useMemo(() => {
    const ids = new Set(routes.map((r) => r.id));
    return data.routes.filter((r) => ids.has(r.id));
  }, [data, routes]);
  const mapRoute = offered.find((r) => r.id === route.id) ?? offered[0];
  const opposite = mapRoute?.route.oppositeId ? offered.find((r) => r.id === mapRoute.route.oppositeId) ?? null : null;
  const [hover, setHover] = useState<string | null>(null);
  const [showMap, setShowMap] = useState(true);
  const wide = useMediaQuery("(min-width: 1024px)");
  const pick = (id: string) => set("routeId", id);
  const mapData = useMemo(() => ({ ...data, routes: offered }), [data, offered]);
  const roadProgress = useRoadProgress();

  const map = (cls: string) => (
    <WorldMap data={mapData} terrain={terrain} selectedId={route.id} hoverId={hover} onSelect={pick} onHover={setHover} className={cls} />
  );
  const details = mapRoute && <RouteDetails route={mapRoute} reverse={opposite} onSelect={pick} />;

  return (
    <div className="absolute inset-0 flex items-start justify-start gap-4 p-3 md:p-6 pointer-events-none">
      <div className={`${glass} pointer-events-auto rounded-3xl w-full max-w-md shrink-0 p-5 md:p-6 space-y-5 text-white max-h-full overflow-y-auto`}>
        <div>
          <div className="text-[0.6rem] uppercase tracking-[0.3em] text-white/45 font-bold">Cycloopia</div>
          <h1 className="text-3xl font-display font-black leading-tight">{mapRoute?.regions[mapRoute.regions.length - 1] ?? "Cycloop Island"}</h1>
          <div className="flex flex-wrap gap-x-3 mt-1 text-xs text-white/60 font-bold">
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
          {roadProgress && (!wide || !showMap) && (
            <div className="mt-2">
              <RoadProgress progress={roadProgress} />
            </div>
          )}
        </div>

        {/* Narrow screens: the map lives in the panel. Wide: in its own card (details move here when it's hidden). */}
        {(!wide || !showMap) && mapRoute && (
          <section className="space-y-3">
            {!wide && map("h-64 sm:h-80 w-full rounded-2xl ring-1 ring-white/15")}
            {details}
          </section>
        )}

        {/* Not a <Field> (a <label>): it holds several buttons. */}
        <section>
          <span className="text-[0.55rem] uppercase tracking-[0.2em] text-white/45 font-bold">Where to ride</span>
          <div className="mt-1.5">
            <RouteList routes={offered} selectedId={route.id} onSelect={pick} onHover={setHover} />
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

      {wide && mapRoute && showMap && (
        <div className={`${glass} pointer-events-auto mt-10 flex h-[calc(100%-2.5rem)] min-w-0 max-w-[1100px] flex-1 flex-col overflow-hidden rounded-3xl text-white`}>
          <div className="flex items-center justify-between gap-3 px-5 pt-3 pb-2">
            <div className="flex items-baseline gap-3">
              <span className="font-display text-lg font-black tracking-tight">World map</span>
              <span className="hidden 2xl:inline text-[0.6rem] font-bold text-white/40">Click a route to pick it · drag to explore · scroll to zoom</span>
            </div>
            {roadProgress && <RoadProgress progress={roadProgress} />}
            <div className="flex items-center gap-3">
              <Legend />
              <button
                type="button"
                onClick={() => setShowMap(false)}
                className="rounded-full bg-white/[0.08] px-3 py-1 text-[0.65rem] font-black text-white/70 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                3D preview
              </button>
            </div>
          </div>
          {map("min-h-0 flex-1 mx-3 rounded-2xl ring-1 ring-white/15")}
          <div className="px-5 py-3">{details}</div>
        </div>
      )}
      {wide && !showMap && (
        <button
          type="button"
          onClick={() => setShowMap(true)}
          className={`${glass} pointer-events-auto ml-auto mt-10 rounded-full px-4 py-2 text-xs font-black text-white/80 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300`}
        >
          Show world map
        </button>
      )}
    </div>
  );
}

function Legend() {
  return (
    <div className="hidden lg:flex items-center gap-3 text-[0.58rem] font-bold text-white/55" aria-hidden>
      <span className="flex items-center gap-1">
        <span className="h-1.5 w-5 rounded-full" style={{ background: ROUTE_COLOUR }} />
        Route
      </span>
      <span className="flex items-center gap-1">
        <span className="h-2.5 w-2.5 rounded-full bg-white" style={{ backgroundImage: "radial-gradient(#ef4444 1px, transparent 1.3px)", backgroundSize: "4px 4px" }} />
        KOM
      </span>
      <span className="flex items-center gap-1">
        <span className="h-2.5 w-2.5 rounded-full bg-green-500" />
        Sprint
      </span>
      <span className="flex items-center gap-1">
        <span className="h-1 w-5 rounded-full" style={{ background: "repeating-linear-gradient(90deg,#e7c08a 0 4px,transparent 4px 7px)" }} />
        Gravel
      </span>
      <span className="flex items-center gap-1">
        <span className="h-2.5 w-4 rounded-sm" style={{ background: "repeating-linear-gradient(35deg,#a9d79a 0 3px,#fff 3px 5px)" }} />
        Coming soon
      </span>
    </div>
  );
}
