"use client";

import { useSelector } from "@xstate/react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppActor } from "@/machines/context";
import { selectCanControlTrainer, selectIsTestDevice } from "@/machines/devices";
import { selectErgEnabled, selectIsRunning, selectTargetPowerFromSnapshot } from "@/machines/workout";
import { loadEditorWorkout } from "@/machines/workoutEditor";
import type { RideTotals } from "@/game/core/recorder";
import type { GameAudio } from "@/game/audio/GameAudio";
import { AUDIO_CHANNELS, DEFAULT_AUDIO, loadAudioSettings, saveAudioSettings, type AudioSettings } from "@/game/audio/settings";
import { unlockAudio } from "@/game/audio/unlock";
import type { EngineIO, GameEngine, RiderSettings } from "@/game/engine";
import { CAMERA_MODES, type CameraMode } from "@/game/render/camera";
import { getWorld } from "@/game/world/island";
import { resolveRouteId } from "@/game/world/routes";
import { bikeById } from "@/game/render/bikes";
import { ElevationProfile, GradePanel, Minimap, NearbyRiders, PowerPanel, RideStats, SegmentBanner, glass } from "@/game/hud/Hud";
import { Lobby, type WorkoutOption } from "@/game/hud/Lobby";
import { Customiser } from "@/game/hud/customiser/Customiser";
import { Summary } from "@/game/hud/Summary";
import { WorkoutPanel } from "@/game/hud/WorkoutPanel";
import { useEngineHud } from "@/game/hud/useEngineHud";
import { Callouts, SpeedLines } from "@/game/hud/Callouts";
import { BOTS } from "@/game/world/riders";
import {
  DEFAULT_SETTINGS,
  appearanceFor,
  bikeColorsFor,
  loadFtp,
  loadRiderSettings,
  saveFtp,
  saveRiderSettings,
  type StoredRiderSettings,
} from "@/game/hud/settings";

type Phase = "lobby" | "riding" | "summary";

function toRiderSettings(s: StoredRiderSettings, ftp: number): RiderSettings {
  const bike = bikeById(s.bike);
  return {
    name: s.name || "You",
    weight: s.weight,
    height: s.height,
    ftp,
    appearance: appearanceFor(s.jersey, bike.id, bikeColorsFor(s, bike.id), s),
  };
}

export default function RideClient({ workouts }: { workouts: WorkoutOption[] }) {
  const appActor = useAppActor();
  const devicesActor = appActor.system.get("devices");
  const workoutActor = appActor.system.get("workout");
  const isTestDevice = useSelector(devicesActor, selectIsTestDevice);
  const canControl = useSelector(devicesActor, selectCanControlTrainer);

  const containerRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<GameEngine | null>(null);
  const [phase, setPhase] = useState<Phase>("lobby");
  const [settings, setSettings] = useState<StoredRiderSettings>(DEFAULT_SETTINGS);
  const [ftp, setFtp] = useState(200);
  const [loaded, setLoaded] = useState(false);
  const [selectedWorkout, setSelectedWorkout] = useState("");
  const [camera, setCamera] = useState<CameraMode>("chase");
  const [paused, setPaused] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  // Garage overlay (lobby or mid-ride; the ride keeps running underneath).
  const [customising, setCustomising] = useState(false);
  const closeCustomiser = useCallback(() => setCustomising(false), []);
  const [testEffort, setTestEffort] = useState(200);
  const [totals, setTotals] = useState<RideTotals | null>(null);
  const [tcx, setTcx] = useState<string | null>(null);
  const [session, setSession] = useState(0);
  const hud = useEngineHud(engine);
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(DEFAULT_AUDIO);
  const [audio, setAudio] = useState<GameAudio | null>(null);
  const world = useMemo(() => getWorld(), []);
  // The route being ridden (changes on a U-turn); the lobby previews the chosen one.
  const activeRoute = useMemo(() => world.routeById(hud?.routeId ?? settings.routeId), [world, hud?.routeId, settings.routeId]);

  const allWorkouts = useMemo(() => {
    const fromEditor = loaded ? loadEditorWorkout() : null;
    if (!fromEditor || fromEditor.intervalIds.length === 0) return workouts;
    const duration = fromEditor.intervalIds.reduce((a, id) => a + fromEditor.intervalsById[id].duration, 0);
    return [{ id: "__editor", workout: { ...fromEditor, name: `${fromEditor.name || "Untitled"} (editor)` }, duration }, ...workouts];
  }, [workouts, loaded]);

  // Load persisted settings on the client only. `?route=<id>&dir=reverse` pick the route.
  useEffect(() => {
    const stored = loadRiderSettings();
    const q = new URLSearchParams(window.location.search);
    const w = getWorld();
    const routeId = resolveRouteId(w, q.get("route") ?? stored.routeId, q.get("dir"));
    setSettings({ ...stored, routeId });
    setFtp(loadFtp());
    setAudioSettings(loadAudioSettings());
    setLoaded(true);
  }, []);

  // --- Soundtrack -----------------------------------------------------------
  // Browsers only start audio from a gesture: the first click / key on this
  // page unlocks the shared context, then the soundtrack (and Tone.js) loads.
  const audioSettingsRef = useRef(audioSettings);
  audioSettingsRef.current = audioSettings;
  useEffect(() => {
    if (!loaded) return undefined;
    let created: GameAudio | null = null;
    let disposed = false;
    const unlock = () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      const context = unlockAudio();
      import("@/game/audio/GameAudio").then(({ GameAudio: Audio }) => {
        if (disposed) return;
        created = new Audio(context, audioSettingsRef.current);
        setAudio(created);
        if (process.env.NODE_ENV !== "production") (window as unknown as { __cycloopAudio: unknown }).__cycloopAudio = () => created?.now;
      });
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    return () => {
      disposed = true;
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      created?.dispose();
      setAudio(null);
    };
  }, [loaded]);

  useEffect(() => {
    if (!engine || !audio) return undefined;
    engine.setAudio(audio);
    return () => engine.setAudio(null);
  }, [engine, audio]);

  useEffect(() => {
    audio?.setPhase(phase);
  }, [audio, phase]);

  useEffect(() => {
    audio?.setSettings(audioSettings);
    if (loaded) saveAudioSettings(audioSettings);
  }, [audio, audioSettings, loaded]);

  // Latest values for the engine's IO callbacks without re-creating it.
  const settingsRef = useRef({ settings, ftp });
  settingsRef.current = { settings, ftp };

  // --- Engine lifecycle -----------------------------------------------------
  useEffect(() => {
    if (!loaded || !containerRef.current) return undefined;
    let disposed = false;
    let instance: GameEngine | null = null;

    const io: EngineIO = {
      readSensors() {
        const ctx = devicesActor.getSnapshot().context;
        const read = (key: "power" | "cadence" | "heartRate") => {
          const id = ctx.valueToDeviceId[key];
          return (id && ctx.devicesById[id]?.values?.[key]) || 0;
        };
        return { power: read("power"), cadence: read("cadence"), heartRate: read("heartRate") };
      },
      canControlTrainer: () => selectCanControlTrainer(devicesActor.getSnapshot()),
      sendTrainerCommand(command) {
        if (command.type === "simulation") {
          const { grade, windSpeed, crr, cw } = command;
          devicesActor.send({ type: "SET_SIMULATION", grade, windSpeed, crr, cw });
        } else {
          devicesActor.send({ type: "SET_TARGET_POWER", watts: command.watts });
        }
      },
      readWorkout() {
        const snap = workoutActor.getSnapshot();
        return {
          active: selectIsRunning(snap),
          erg: selectErgEnabled(snap),
          targetPower: selectTargetPowerFromSnapshot(snap),
        };
      },
    };

    import("@/game/engine").then(({ GameEngine: Engine }) => {
      if (disposed || !containerRef.current) return;
      const { settings: s, ftp: f } = settingsRef.current;
      const q = new URLSearchParams(window.location.search);
      instance = new Engine(containerRef.current, io, toRiderSettings(s, f), { difficulty: s.difficulty }, {
        bots: s.bots,
        quality: s.quality,
        routeId: s.routeId,
        // Multiplayer: `&server=ws://host:8787`, else NEXT_PUBLIC_CYCLOOP_SERVER, else the hosted
        // server in production builds. `&server=off` (or no URL in dev) = offline.
        server: serverUrl(q.get("server")),
      });
      instance.run();
      if (process.env.NODE_ENV !== "production") {
        (window as unknown as { __cycloop: GameEngine }).__cycloop = instance;
        (window as unknown as { __cycloopAudit: unknown }).__cycloopAudit = (filter?: string) => import("../../game/dev/worldAudit").then((m) => m.auditWorld(filter));
        (window as unknown as { __cycloopPropAudit: unknown }).__cycloopPropAudit = (filter?: string) => import("../../game/dev/propAudit").then((m) => m.auditProps(filter));
        (window as unknown as { __cycloopMark: unknown }).__cycloopMark = (boxes: [number, number, number, number, number, number][]) =>
          import("../../game/dev/propAudit").then((m) => m.markBoxes(instance!.renderer.scene, boxes));
        (window as unknown as { __cycloopBuildingAudit: unknown }).__cycloopBuildingAudit = (filter?: string) => import("../../game/dev/buildingAudit").then((m) => m.auditBuildings(filter));
        (window as unknown as { __cycloopCoplanarAudit: unknown }).__cycloopCoplanarAudit = (filter?: string, opts?: object) => import("../../game/dev/coplanarAudit").then((m) => m.auditCoplanar(filter, opts));
        (window as unknown as { __cycloopHardscape: unknown }).__cycloopHardscape = (cadence?: boolean) =>
          import("../../game/dev/hardscapeAudit").then((m) => m.auditHardscapes(undefined, { cadence }));
        (window as unknown as { __cycloopFeet: unknown }).__cycloopFeet = (radius?: number) =>
          import("../../game/dev/feetAudit").then((m) => m.auditFeet(instance!.renderer.scene, instance!.renderer.camera.position, radius));
        (window as unknown as { __cycloopCarAudit: unknown }).__cycloopCarAudit = (filter?: string) => import("../../game/dev/carAudit").then((m) => m.auditCars(filter));
      }
      setEngine(instance);
    });

    return () => {
      disposed = true;
      instance?.dispose();
      setEngine(null);
    };
    // Re-create only for things that need a fresh scene.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, settings.quality, session, devicesActor, workoutActor]);

  // Push settings changes into the running engine.
  useEffect(() => {
    if (!engine) return;
    engine.updateSettings(toRiderSettings(settings, ftp));
    engine.updateTrainerSettings({ difficulty: settings.difficulty });
    engine.setBotCount(settings.bots);
    if (loaded) {
      saveRiderSettings(settings);
      saveFtp(ftp);
    }
  }, [engine, settings, ftp, loaded]);

  useEffect(() => {
    if (engine && phase === "riding") engine.setCameraMode(camera);
  }, [engine, camera, phase]);

  // Route picked in the lobby: move the start line there (before the ride starts).
  useEffect(() => {
    if (engine && phase === "lobby") engine.selectRoute(settings.routeId);
  }, [engine, phase, settings.routeId]);

  const uTurn = useCallback(() => {
    engine?.uTurn();
  }, [engine]);

  // --- Actions --------------------------------------------------------------
  const onStart = useCallback(() => {
    if (!engine) return;
    const option = allWorkouts.find((w) => w.id === selectedWorkout);
    if (option) {
      workoutActor.send({ type: "RESET" });
      workoutActor.send({ type: "SET_FTP", ftp });
      workoutActor.send({ type: "LOAD_PRESET", workout: option.workout });
      workoutActor.send({ type: "SET_ERG", enabled: canControl });
      workoutActor.send({ type: "START" });
    }
    engine.start();
    setPaused(false);
    setPhase("riding");
  }, [engine, allWorkouts, selectedWorkout, workoutActor, ftp, canControl]);

  // Dev only: /ride?autostart=1&at=2400&power=250&cam=side&bots=8 skips the lobby
  // (&route=grand-cycloop&at=15000 rides the mainland; &eye=…&look=… fixes the camera)
  // (used by screenshot tooling and for quickly jumping around the map).
  useEffect(() => {
    if (process.env.NODE_ENV === "production" || !engine || phase !== "lobby") return;
    const q = new URLSearchParams(window.location.search);
    if (!q.has("autostart")) return;
    onStart();
    if (q.has("at")) engine.devTeleport(Number(q.get("at")));
    if (q.has("bots")) engine.setBotCount(Number(q.get("bots")));
    if (q.has("power")) engine.devPower = Number(q.get("power"));
    if (q.has("garage")) setCustomising(true);
    const cam = q.get("cam") as CameraMode | null;
    if (cam) setCamera(cam);
    // `&eye=x,y,z&look=x,y,z`: fixed camera (world metres) for screenshots / flying round the archipelago.
    const eye = q.get("eye")?.split(",").map(Number);
    const look = q.get("look")?.split(",").map(Number);
    if (eye?.length === 3 && look?.length === 3) engine.renderer.rig.devView = { eye: [eye[0], eye[1], eye[2]], at: [look[0], look[1], look[2]] };
  }, [engine, phase, onStart]);

  const togglePause = useCallback(() => {
    if (!engine) return;
    const next = !paused;
    engine.setPaused(next);
    workoutActor.send({ type: next ? "PAUSE" : "RESUME" });
    setPaused(next);
  }, [engine, paused, workoutActor]);

  const onFinish = useCallback(() => {
    if (!engine) return;
    if (selectIsRunning(workoutActor.getSnapshot())) workoutActor.send({ type: "FINISH" });
    engine.setPaused(true);
    setTotals(engine.totals());
    setTcx(engine.recorder.isEmpty ? null : engine.recorder.toTcx());
    setPhase("summary");
  }, [engine, workoutActor]);

  const onAgain = useCallback(() => {
    workoutActor.send({ type: "RESET" });
    setTotals(null);
    setTcx(null);
    setPhase("lobby");
    setSession((n) => n + 1);
  }, [workoutActor]);

  const onDownload = useCallback(() => {
    if (!tcx) return;
    const url = URL.createObjectURL(new Blob([tcx], { type: "application/vnd.garmin.tcx+xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `cycloop-island-${new Date().toISOString().slice(0, 10)}.tcx`;
    a.click();
    URL.revokeObjectURL(url);
  }, [tcx]);

  const cycleCamera = useCallback(() => {
    setCamera((c) => CAMERA_MODES[(CAMERA_MODES.findIndex((m) => m.id === c) + 1) % CAMERA_MODES.length].id);
  }, []);

  const adjustTestEffort = useCallback(
    (delta: number) => {
      setTestEffort((e) => {
        const next = Math.max(0, Math.min(1000, e + delta));
        devicesActor.send({ type: "TEST_SET_EFFORT", watts: next });
        return next;
      });
    },
    [devicesActor]
  );

  // --- Keyboard -------------------------------------------------------------
  useEffect(() => {
    if (phase !== "riding" || !engine) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "g" || e.key === "G") {
        setCustomising((v) => !v);
        return;
      }
      if (customising) return; // Esc / Done close the overlay; keep other keys off while it's up
      if (e.key === "ArrowLeft") engine.steer(-0.8);
      else if (e.key === "ArrowRight") engine.steer(0.8);
      else if (e.key === "u" || e.key === "U") engine.uTurn();
      else if (e.key === "c" || e.key === "C") cycleCamera();
      else if (e.key >= "1" && e.key <= "5") setCamera(CAMERA_MODES[Number(e.key) - 1].id);
      else if (e.key === " ") {
        e.preventDefault();
        togglePause();
      } else if (isTestDevice && e.key === "ArrowUp") {
        e.preventDefault();
        adjustTestEffort(10);
      } else if (isTestDevice && e.key === "ArrowDown") {
        e.preventDefault();
        adjustTestEffort(-10);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, engine, cycleCamera, togglePause, isTestDevice, adjustTestEffort, customising]);

  // --- Render ---------------------------------------------------------------
  return (
    <div className="fixed inset-0 overflow-hidden bg-sky-200 text-white select-none">
      <div ref={containerRef} className="absolute inset-0" />

      {!engine && (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-sky-400 to-sky-200">
          <div className="text-white/90 font-display font-black text-2xl animate-pulse">Building Cycloop Island…</div>
        </div>
      )}

      <Link
        href="/"
        className={`${glass} absolute top-3 right-3 md:top-4 md:right-4 z-20 rounded-full px-3 py-1.5 text-xs font-bold text-white/80 hover:text-white ${phase === "riding" ? "hidden" : ""}`}
      >
        Exit
      </Link>

      {phase === "lobby" && engine && !customising && (
        <Lobby
          routes={world.routes}
          settings={settings}
          ftp={ftp}
          workouts={allWorkouts}
          selectedWorkout={selectedWorkout}
          onSelectWorkout={setSelectedWorkout}
          onChange={setSettings}
          onChangeFtp={setFtp}
          onStart={onStart}
          onCustomise={() => setCustomising(true)}
        />
      )}

      {customising && engine && phase !== "summary" && (
        <Customiser settings={settings} onChange={setSettings} onClose={closeCustomiser} overlay={phase === "riding"} />
      )}

      {phase === "riding" && hud && (
        <>
          {camera !== "aerial" && <SpeedLines speed={hud.speed} />}
          {/* Top row */}
          <div className="absolute top-3 left-3 right-3 md:top-4 md:left-4 md:right-4 flex items-start justify-between gap-3 pointer-events-none">
            <div className="flex flex-col gap-3 pointer-events-auto">
              <RideStats hud={hud} />
              <div className="hidden md:block">
                <WorkoutPanel ftp={ftp} power={hud.power3s} />
              </div>
            </div>
            <div className="flex flex-col items-center gap-3">
              <PowerPanel hud={hud} ftp={ftp} />
              <Callouts callouts={hud.callouts} />
              <SegmentBanner hud={hud} />
              {paused && (
                <div className={`${glass} rounded-2xl px-5 py-2 text-sm font-black uppercase tracking-[0.25em]`}>Paused</div>
              )}
              {hud.connection === "reconnecting" && (
                <div className={`${glass} rounded-xl px-3 py-1.5 text-xs font-bold text-amber-300`} title="Riders keep their last effort until the server is back">
                  Reconnecting…
                </div>
              )}
            </div>
            <div className="hidden lg:flex flex-col items-end gap-3">
              <Minimap route={activeRoute} segments={activeRoute.segments} positions={hud.positions} />
              <NearbyRiders hud={hud} />
            </div>
          </div>

          {/* Bottom row */}
          <div className="absolute bottom-3 left-3 right-3 md:bottom-4 md:left-4 md:right-4 flex items-end gap-3">
            <GradePanel hud={hud} difficulty={settings.difficulty} />
            <div className="flex-1 hidden md:block">
              <ElevationProfile route={activeRoute} segments={activeRoute.segments} positions={hud.positions} />
            </div>
            <div className="flex flex-col items-end gap-2">
              {showSettings && (
                <div className={`${glass} rounded-2xl p-3 w-64 space-y-3`}>
                  <label className="block text-xs font-bold text-white/70">
                    Trainer difficulty · {Math.round(settings.difficulty * 100)}%
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(settings.difficulty * 100)}
                      onChange={(e) => setSettings({ ...settings, difficulty: Number(e.target.value) / 100 })}
                      className="w-full accent-amber-400"
                    />
                  </label>
                  <label className="block text-xs font-bold text-white/70">
                    AI riders · {settings.bots}
                    <input
                      type="range"
                      min={0}
                      max={BOTS.length}
                      value={settings.bots}
                      onChange={(e) => setSettings({ ...settings, bots: Number(e.target.value) })}
                      className="w-full accent-sky-400"
                    />
                  </label>
                  <div className="space-y-1.5 border-t border-white/10 pt-2">
                    <div className="text-[10px] font-black uppercase tracking-[0.2em] text-white/50">Sound</div>
                    {AUDIO_CHANNELS.map(({ id, label }) => (
                      <label key={id} className="flex items-center gap-2 text-xs font-bold text-white/70">
                        <span className="w-24 shrink-0">{label}</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={Math.round(audioSettings[id] * 100)}
                          onChange={(e) => setAudioSettings({ ...audioSettings, [id]: Number(e.target.value) / 100 })}
                          className="min-w-0 flex-1 accent-emerald-400"
                        />
                        <span className="w-8 text-right tabular-nums text-white/50">{Math.round(audioSettings[id] * 100)}</span>
                      </label>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-xs font-bold text-white/70">
                    <input
                      type="checkbox"
                      checked={audioSettings.cadenceTempo}
                      onChange={(e) => setAudioSettings({ ...audioSettings, cadenceTempo: e.target.checked })}
                      className="accent-emerald-400"
                    />
                    Music tempo follows cadence
                  </label>
                  {isTestDevice && (
                    <div className="text-xs text-yellow-300/90 font-bold">
                      Simulated rider: {testEffort}W base (↑/↓)
                    </div>
                  )}
                </div>
              )}
              <div className="flex gap-2">
                <button
                  onClick={uTurn}
                  disabled={!hud.canUTurn}
                  className={`${glass} rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-40 ${hud.turning ? "text-amber-300" : ""}`}
                  title="U-turn: ride the loop the other way (U)"
                >
                  U-turn
                </button>
                <button onClick={cycleCamera} className={`${glass} rounded-xl px-3 py-2 text-xs font-bold`} title="Camera (C, 1-5)">
                  {CAMERA_MODES.find((m) => m.id === camera)?.label}
                </button>
                <button onClick={() => setCustomising(true)} className={`${glass} rounded-xl px-3 py-2 text-xs font-bold`} title="Customise rider and bike (G)">
                  Customise
                </button>
                <button onClick={() => setShowSettings((v) => !v)} className={`${glass} rounded-xl px-3 py-2 text-xs font-bold`}>
                  Settings
                </button>
                <button onClick={togglePause} className={`${glass} rounded-xl px-3 py-2 text-xs font-bold`}>
                  {paused ? "Resume" : "Pause"}
                </button>
                <button onClick={onFinish} className="rounded-xl px-3 py-2 text-xs font-black bg-red-500/90 hover:bg-red-500">
                  Finish
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {phase === "summary" && totals && <Summary totals={totals} onDownload={tcx ? onDownload : null} onAgain={onAgain} />}
    </div>
  );
}

const HOSTED_SERVER = "wss://ws.cycloop.bike";

function serverUrl(param: string | null): string | undefined {
  if (param === "off") return undefined;
  return param || process.env.NEXT_PUBLIC_CYCLOOP_SERVER || (process.env.NODE_ENV === "production" ? HOSTED_SERVER : undefined);
}
