import type { BotIntent } from "../core/peloton";
import type { RiderState } from "../core/types";

/**
 * Binary state frames, server → client. The bulk of the traffic: every
 * rider a client can see, 10× a second. JSON spends ~250 bytes a rider on
 * this; packed it's 29:
 *
 *   frame:  u8 kind (1) · f64 server time (ms) · u16 count · rider × count
 *   rider:  u16 handle · u8 route · u8 intent · f64 distance · f64 routeOffset
 *           · i16 lateral (mm) · u16 speed (cm/s) · u16 power (W)
 *           · u8 cadence · u8 heart rate · u8 draft (/255)
 *
 * Handles (u16) are given out with `join`; routes are indices into the
 * world's route list (identical on server and client — same deterministic
 * world build).
 */

export const FRAME_STATES = 1;
const HEADER = 11;
const RIDER = 29;

export const INTENTS: readonly BotIntent[] = ["solo", "follow", "pull", "drift", "pull-through", "attack", "sprint", "recover"];
const NO_INTENT = 255;

export type FrameRider = { handle: number; state: RiderState; intent: BotIntent | null };

export class StateCodec {
  private routeIndex = new Map<string, number>();

  constructor(private routeIds: readonly string[]) {
    if (routeIds.length > 255) throw new Error("StateCodec: more than 255 routes");
    routeIds.forEach((id, i) => this.routeIndex.set(id, i));
  }

  encode(time: number, riders: readonly { handle: number; state: RiderState; intent?: BotIntent | null }[]): Uint8Array {
    const buf = new ArrayBuffer(HEADER + riders.length * RIDER);
    const v = new DataView(buf);
    v.setUint8(0, FRAME_STATES);
    v.setFloat64(1, time, true);
    v.setUint16(9, riders.length, true);
    let o = HEADER;
    for (const { handle, state: s, intent } of riders) {
      v.setUint16(o, handle, true);
      v.setUint8(o + 2, this.routeIndex.get(s.routeId) ?? 0);
      v.setUint8(o + 3, intent ? INTENTS.indexOf(intent) : NO_INTENT);
      v.setFloat64(o + 4, s.distance, true);
      v.setFloat64(o + 12, s.routeOffset || 0, true);
      v.setInt16(o + 20, clampInt(Math.round(s.lateral * 1000), -32768, 32767), true);
      v.setUint16(o + 22, clampInt(Math.round(s.speed * 100), 0, 65535), true);
      v.setUint16(o + 24, clampInt(Math.round(s.power), 0, 65535), true);
      v.setUint8(o + 26, clampInt(Math.round(s.cadence), 0, 255));
      v.setUint8(o + 27, clampInt(Math.round(s.heartRate), 0, 255));
      v.setUint8(o + 28, clampInt(Math.round(s.draft * 255), 0, 255));
      o += RIDER;
    }
    return new Uint8Array(buf);
  }

  /**
   * Broadcast path: pack every rider once (`pack`), then cut a frame per
   * client from those records (`frame`) — encoding cost stops scaling with
   * clients × riders.
   */
  pack(riders: readonly { handle: number; state: RiderState; intent?: BotIntent | null }[]): Uint8Array {
    // Same layout as `encode`, minus the header.
    return this.encode(0, riders).subarray(HEADER);
  }

  /** A frame of the records at `indices` (into `pack`'s output). */
  frame(time: number, records: Uint8Array, indices: ArrayLike<number>, count = indices.length): Uint8Array {
    const out = new Uint8Array(HEADER + count * RIDER);
    const v = new DataView(out.buffer);
    v.setUint8(0, FRAME_STATES);
    v.setFloat64(1, time, true);
    v.setUint16(9, count, true);
    for (let k = 0; k < count; k += 1) {
      const i = indices[k] * RIDER;
      out.set(records.subarray(i, i + RIDER), HEADER + k * RIDER);
    }
    return out;
  }

  /** `idOf(handle)` names the rider (null: unknown handle, skipped). */
  decode(data: ArrayBuffer | Uint8Array, idOf: (handle: number) => string | null): { time: number; riders: FrameRider[] } | null {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.byteLength < HEADER || v.getUint8(0) !== FRAME_STATES) return null;
    const time = v.getFloat64(1, true);
    const count = v.getUint16(9, true);
    if (bytes.byteLength < HEADER + count * RIDER) return null;
    const riders: FrameRider[] = [];
    let o = HEADER;
    for (let i = 0; i < count; i += 1, o += RIDER) {
      const handle = v.getUint16(o, true);
      const id = idOf(handle);
      if (id === null) continue;
      const intent = v.getUint8(o + 3);
      riders.push({
        handle,
        intent: intent === NO_INTENT ? null : (INTENTS[intent] ?? null),
        state: {
          id,
          routeId: this.routeIds[v.getUint8(o + 2)] ?? this.routeIds[0],
          distance: v.getFloat64(o + 4, true),
          routeOffset: v.getFloat64(o + 12, true),
          lateral: v.getInt16(o + 20, true) / 1000,
          speed: v.getUint16(o + 22, true) / 100,
          power: v.getUint16(o + 24, true),
          cadence: v.getUint8(o + 26),
          heartRate: v.getUint8(o + 27),
          draft: v.getUint8(o + 28) / 255,
          crank: 0,
          time,
        },
      });
    }
    return { time, riders };
  }
}

function clampInt(v: number, min: number, max: number) {
  return v < min ? min : v > max ? max : v;
}
