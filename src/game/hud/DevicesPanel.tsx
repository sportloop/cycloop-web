"use client";

import { useSelector } from "@xstate/react";
import { useAppActor } from "@/machines/context";
import {
  selectCanControlTrainer,
  selectDevices,
  selectIsSearching,
  selectSavedDevices,
  selectShowTestDevice,
} from "@/machines/devices";

/** Compact device manager for the ride lobby. */
export function DevicesPanel() {
  const appActor = useAppActor();
  const devicesActor = appActor.system.get("devices");
  const devices = useSelector(devicesActor, selectDevices);
  const saved = useSelector(devicesActor, selectSavedDevices);
  const showTest = useSelector(devicesActor, selectShowTestDevice);
  const searching = useSelector(devicesActor, selectIsSearching);
  const canControl = useSelector(devicesActor, selectCanControlTrainer);

  return (
    <div className="space-y-2">
      {devices.map((d) => (
        <div key={d.id} className="rounded-xl bg-white/[0.06] px-3 py-2 flex items-center justify-between">
          <div>
            <div className="text-sm font-bold text-white/85">{d.name}</div>
            <div className="text-[0.65rem] text-white/45 tabular-nums">
              {Object.entries(d.values)
                .map(([k, v]) => `${k} ${Math.round(v)}`)
                .join(" · ") || "connecting…"}
            </div>
          </div>
          <button
            onClick={() => devicesActor.send({ type: "DISCONNECT" })}
            className="text-xs text-white/40 hover:text-red-300"
          >
            Disconnect
          </button>
        </div>
      ))}
      {devices.length > 0 && (
        <div className={`text-[0.65rem] font-bold ${canControl ? "text-emerald-300" : "text-amber-300"}`}>
          {canControl
            ? "Smart trainer control available — gradients will be felt."
            : "No trainer control — speed still follows your power."}
        </div>
      )}
      {saved.map((d) => (
        <button
          key={d.id}
          onClick={() => devicesActor.send({ type: "RECONNECT", deviceId: d.id })}
          className="w-full rounded-xl bg-white/[0.04] hover:bg-white/[0.08] px-3 py-2 text-left text-sm text-white/70"
        >
          Reconnect <span className="font-bold">{d.name}</span>
        </button>
      ))}
      {devices.length === 0 && (
        <div className="flex gap-2">
          <button
            onClick={() => devicesActor.send({ type: "SEARCH_FTMS" })}
            disabled={searching}
            className="flex-1 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] px-3 py-2.5 text-sm font-bold text-white/85 disabled:opacity-50"
          >
            {searching ? "Searching…" : "Pair trainer"}
          </button>
          <button
            onClick={() => devicesActor.send({ type: "SEARCH_HRM" })}
            disabled={searching}
            className="rounded-xl bg-white/[0.05] hover:bg-white/[0.1] px-3 py-2.5 text-sm font-bold text-white/60 disabled:opacity-50"
          >
            Heart rate
          </button>
        </div>
      )}
      {showTest && devices.length === 0 && (
        <button
          onClick={() => devicesActor.send({ type: "CONNECT_TEST" })}
          className="w-full rounded-xl border border-yellow-400/20 bg-yellow-400/[0.06] hover:bg-yellow-400/[0.12] px-3 py-2 text-sm font-bold text-yellow-300/90"
        >
          Use simulated trainer (dev)
        </button>
      )}
    </div>
  );
}
