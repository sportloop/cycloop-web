/**
 * One AudioContext for the whole app (soundtrack and UI beeps). Browsers
 * only let audio start from a user gesture — iOS Safari only *inside* the
 * handler — so call `unlockAudio()` synchronously from a click / key handler
 * before any async work. No Tone.js here: this stays out of the audio chunk.
 */

let ctx: AudioContext | null = null;

export function sharedAudioContext(): AudioContext {
  if (!ctx) ctx = new AudioContext({ latencyHint: "playback" });
  return ctx;
}

/** Create / resume the shared context. Safe to call on every gesture. */
export function unlockAudio(): AudioContext {
  const c = sharedAudioContext();
  if (c.state !== "running") void c.resume();
  return c;
}
