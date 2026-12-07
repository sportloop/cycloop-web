"use client";

import { useEffect, useRef, useState } from "react";
import type { GameEngine } from "@/game/engine";
import type { CameraMode } from "@/game/render/camera";
import { setAtmospherePreferences, WEATHER_OPTIONS, type WeatherOption } from "@/game/render/atmosphere/preferences";

const CAMS: CameraMode[] = ["chase", "close", "side", "front", "aerial"];
const DEBUG = ["final", "ink only", "depth", "ink mask", "bloom"];

/**
 * Runs the real game engine (no lobby, no devices) with live controls for
 * the atmosphere: hour / dynamic cycle, weather, camera, post debug views.
 * URL: /dev/atmosphere?at=300&q=high
 */
export default function AtmosphereLab() {
  const ref = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<GameEngine | null>(null);
  const [hour, setHour] = useState(12.5);
  const [dynamic, setDynamic] = useState(false);
  const [weather, setWeather] = useState<WeatherOption>("clear");
  const [cam, setCam] = useState<CameraMode>(() =>
    typeof window === "undefined" ? "chase" : ((new URLSearchParams(window.location.search).get("cam") as CameraMode) ?? "chase")
  );
  const [debug, setDebug] = useState(0);
  const [outline, setOutline] = useState(true);
  const [stats, setStats] = useState("");

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setAtmospherePreferences({ time: Number(q.get("tod") ?? 12.5), weather: (q.get("weather") as WeatherOption) ?? "clear" });
    let disposed = false;
    let instance: GameEngine | null = null;
    import("@/game/engine").then(({ GameEngine: Engine }) => {
      if (disposed || !ref.current) return;
      instance = new Engine(
        ref.current,
        {
          readSensors: () => ({ power: 0, cadence: 0, heartRate: 0 }),
          canControlTrainer: () => false,
          sendTrainerCommand: () => undefined,
          readWorkout: () => ({ active: false, erg: false, targetPower: null }),
        },
        { name: "Lab", weight: 72, height: 178, ftp: 250, appearance: { jersey: "#3b82f6", accent: "#f8fafc", skin: "#e0b38f", bike: "#0f172a", bikeModel: "road-endurance" } },
        {},
        { bots: Number(q.get("bots") ?? 4), quality: q.get("q") === "low" ? "low" : "high" }
      );
      instance.run();
      instance.start();
      instance.devTeleport(Number(q.get("at") ?? 300));
      instance.devPower = Number(q.get("power") ?? 200);
      (window as unknown as { __cycloop: GameEngine }).__cycloop = instance;
      setEngine(instance);
    });
    return () => {
      disposed = true;
      instance?.dispose();
    };
  }, []);

  useEffect(() => {
    setAtmospherePreferences({ time: dynamic ? "dynamic" : hour, timeScale: dynamic ? 20 : 1 });
  }, [hour, dynamic]);
  useEffect(() => setAtmospherePreferences({ weather }), [weather]);
  useEffect(() => engine?.setCameraMode(cam), [engine, cam]);
  useEffect(() => {
    if (!engine) return;
    engine.renderer.post.settings.debug = debug;
    engine.renderer.post.settings.outline = outline;
  }, [engine, debug, outline]);
  useEffect(() => {
    if (!engine) return undefined;
    const id = setInterval(() => {
      const i = engine.renderer.renderer.info.render;
      const env = engine.renderer.env;
      setStats(`${i.calls} calls · ${(i.triangles / 1000).toFixed(0)}k tris · ${env.timeOfDay.toFixed(2)}h · wet ${env.wetness.toFixed(2)} · wind ${env.wind.strength.toFixed(2)}`);
    }, 500);
    return () => clearInterval(id);
  }, [engine]);

  const btn = "px-2 py-1 rounded text-xs font-bold";
  return (
    <div className="fixed inset-0 bg-black">
      <div ref={ref} className="absolute inset-0" />
      <div className="absolute top-2 left-2 p-3 rounded-xl bg-black/70 text-white space-y-2 w-80 text-xs">
        <div className="font-bold">Atmosphere lab</div>
        <label className="block">
          Hour {hour.toFixed(1)}
          <input type="range" min={0} max={24} step={0.1} value={hour} onChange={(e) => setHour(Number(e.target.value))} className="w-full" disabled={dynamic} />
        </label>
        <label className="flex gap-2 items-center">
          <input type="checkbox" checked={dynamic} onChange={(e) => setDynamic(e.target.checked)} /> Dynamic cycle (20× speed)
        </label>
        <div className="flex flex-wrap gap-1">
          {WEATHER_OPTIONS.map((w) => (
            <button key={w.id} className={`${btn} ${weather === w.id ? "bg-white text-black" : "bg-white/10"}`} onClick={() => setWeather(w.id)}>
              {w.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          {CAMS.map((c) => (
            <button key={c} className={`${btn} ${cam === c ? "bg-white text-black" : "bg-white/10"}`} onClick={() => setCam(c)}>
              {c}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          {DEBUG.map((d, i) => (
            <button key={d} className={`${btn} ${debug === i ? "bg-white text-black" : "bg-white/10"}`} onClick={() => setDebug(i)}>
              {d}
            </button>
          ))}
          <button className={`${btn} ${outline ? "bg-amber-400 text-black" : "bg-white/10"}`} onClick={() => setOutline(!outline)}>
            ink {outline ? "on" : "off"}
          </button>
        </div>
        <div className="text-white/60 tabular-nums">{stats}</div>
      </div>
    </div>
  );
}
