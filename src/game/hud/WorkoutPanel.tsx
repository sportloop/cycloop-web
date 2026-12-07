"use client";

import { useSelector } from "@xstate/react";
import { useAppActor } from "@/machines/context";
import {
  selectCurrentTextBlocks,
  selectElapsedTime,
  selectErgEnabled,
  selectFinishedAt,
  selectIsCountdown,
  selectIsPaused,
  selectIsRunning,
  selectNextTargetPower,
  selectTargetPowerFromSnapshot,
  selectTimeUntilNextIntervalFromSnapshot,
  selectTimeUntilWorkoutEnd,
  selectWorkout,
} from "@/machines/workout";
import WorkoutPreview from "@/modules/workout/WorkoutPreview";
import { formatDuration, zoneFor } from "./format";
import { glass } from "./Hud";

/** Structured workout overlaid on the ride: targets, progress and ERG toggle. */
export function WorkoutPanel({ ftp, power }: { ftp: number; power: number }) {
  const appActor = useAppActor();
  const workoutActor = appActor.system.get("workout");
  const workout = useSelector(workoutActor, selectWorkout);
  const running = useSelector(workoutActor, selectIsRunning);
  const finishedAt = useSelector(workoutActor, selectFinishedAt);
  const elapsed = useSelector(workoutActor, selectElapsedTime);
  const remaining = useSelector(workoutActor, selectTimeUntilWorkoutEnd);
  const target = useSelector(workoutActor, selectTargetPowerFromSnapshot);
  const nextTarget = useSelector(workoutActor, selectNextTargetPower);
  const untilNext = useSelector(workoutActor, selectTimeUntilNextIntervalFromSnapshot);
  const erg = useSelector(workoutActor, selectErgEnabled);
  const paused = useSelector(workoutActor, selectIsPaused);
  const countdown = useSelector(workoutActor, selectIsCountdown);
  const texts = useSelector(workoutActor, selectCurrentTextBlocks);

  if (!workout || (!running && !finishedAt)) return null;

  if (finishedAt) {
    return (
      <div className={`${glass} rounded-2xl px-4 py-3 w-72`}>
        <div className="text-[0.55rem] uppercase tracking-[0.2em] text-emerald-300 font-bold">Workout complete</div>
        <div className="text-sm font-bold text-white/80 mt-0.5">{workout.name}</div>
        <div className="text-xs text-white/45 mt-1">Free riding — resistance follows the road.</div>
      </div>
    );
  }

  const total = elapsed + (remaining ?? 0);
  const progress = total > 0 ? elapsed / total : 0;
  const zone = zoneFor(target ?? 0, ftp);
  const delta = target ? power - target : 0;
  const onTarget = target ? Math.abs(delta) <= Math.max(10, target * 0.05) : true;

  return (
    <div className={`${glass} rounded-2xl p-3 w-72`}>
      <div className="flex items-center justify-between">
        <div className="text-xs font-bold text-white/70 truncate">{workout.name}</div>
        <button
          onClick={() => workoutActor.send({ type: "SET_ERG", enabled: !erg })}
          className={`text-[0.6rem] font-black uppercase tracking-[0.15em] px-2 py-1 rounded-md transition-colors ${
            erg ? "bg-amber-400 text-black" : "bg-white/10 text-white/60"
          }`}
          title="ERG: trainer holds the target power. Off: resistance follows the road."
        >
          ERG {erg ? "on" : "off"}
        </button>
      </div>

      <div className="flex items-end justify-between mt-2">
        <div>
          <div className="text-[0.55rem] uppercase tracking-[0.2em] text-white/45 font-bold">Target</div>
          <div className="text-4xl font-display font-black tabular-nums leading-none" style={{ color: zone.color }}>
            {target ? Math.round(target) : "—"}
            <span className="text-base text-white/40 ml-0.5">W</span>
          </div>
          {target && !erg && (
            <div className={`text-xs font-bold tabular-nums mt-0.5 ${onTarget ? "text-emerald-300" : delta > 0 ? "text-orange-300" : "text-sky-300"}`}>
              {onTarget ? "On target" : `${delta > 0 ? "+" : "−"}${Math.abs(Math.round(delta))}W`}
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-[0.55rem] uppercase tracking-[0.2em] text-white/45 font-bold">Interval</div>
          <div className="text-2xl font-display font-bold tabular-nums leading-none">
            {untilNext !== null ? formatDuration(untilNext) : "—"}
          </div>
          {nextTarget !== null && (
            <div className="text-xs text-white/45 tabular-nums mt-0.5">next {Math.round(nextTarget)}W</div>
          )}
        </div>
      </div>

      <div className="relative h-12 mt-3 rounded-lg overflow-hidden bg-white/[0.03]">
        <WorkoutPreview workout={workout} className="absolute inset-0 w-full h-full opacity-90" />
        <div className="absolute inset-y-0 left-0 bg-black/40" style={{ width: `${progress * 100}%` }} />
        <div className="absolute inset-y-0 w-0.5 bg-yellow-300" style={{ left: `${progress * 100}%` }} />
      </div>
      <div className="flex justify-between text-[0.6rem] text-white/40 tabular-nums mt-1">
        <span>{formatDuration(elapsed)}</span>
        <span>−{formatDuration(remaining ?? 0)}</span>
      </div>

      {texts.map((t) => (
        <div key={t.id} className="mt-2 text-sm font-bold text-white/90 leading-snug">
          {t.text}
        </div>
      ))}

      {(paused || countdown) && (
        <div className="mt-2 flex items-center justify-between rounded-lg bg-white/[0.06] px-3 py-2">
          <span className="text-xs font-bold text-white/70">{countdown ? "Resuming…" : "Workout paused"}</span>
          {paused && (
            <button
              onClick={() => workoutActor.send({ type: "RESUME" })}
              className="text-xs font-black uppercase tracking-wider px-3 py-1 rounded-md bg-white text-black"
            >
              Resume
            </button>
          )}
        </div>
      )}
    </div>
  );
}
