#!/usr/bin/env node
/**
 * Fetch and prepare the soundtrack's recorded assets (scripts/audio/sources.mjs):
 *
 *   ambience → trim to `seconds`, loudness-normalise, crossfade the tail into
 *              the head so it loops seamlessly, encode Opus (.webm) + AAC (.m4a)
 *   instruments → per note: trim leading silence, normalise peak, fade the
 *              tail, encode Opus + AAC (mono)
 *
 * Downloads are cached (each source in its own folder) under .cache/audio-src/
 * and treated as data only — ffmpeg reads them, nothing executes them.
 * Writes public/audio/** and public/audio/CREDITS.md.
 *
 *   node scripts/audio/import.mjs            # everything
 *   node scripts/audio/import.mjs wind birds # just these ids
 *
 * Needs ffmpeg with libopus.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AMBIENCE, INSTRUMENTS } from "./sources.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CACHE = join(ROOT, ".cache/audio-src");
const OUT = join(ROOT, "public/audio");
/** Ambience loudness target (LUFS). Beds are mixed relative to each other in src/game/audio/engine/ambience.ts. */
const AMBIENCE_LUFS = -20;
/** Crossfade at the loop point (s). */
const LOOP_FADE = 3;

const only = new Set(process.argv.slice(2));
const wanted = (id) => only.size === 0 || only.has(id);

const ffmpeg = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
const ffprobeDuration = (file) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());

/** Peak level (dBFS) of `file` after `filter`. */
function maxVolume(file, filter) {
  // volumedetect reports on stderr.
  const out = spawnSync("ffmpeg", ["-hide_banner", "-i", file, "-af", `${filter},volumedetect`, "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const m = /max_volume: (-?[\d.]+) dB/.exec(out);
  if (!m) throw new Error(`volumedetect failed for ${file}`);
  return Number(m[1]);
}

async function download(id, url, name = "original") {
  const dir = join(CACHE, id);
  mkdirSync(dir, { recursive: true });
  const ext = (new URL(url).pathname.match(/\.(\w+)$/) ?? [, "bin"])[1];
  const file = join(dir, `${name}.${ext}`);
  if (existsSync(file) && statSync(file).size > 0) return file;
  const res = await fetch(url, { headers: { "User-Agent": "cycloop-audio-import/1.0" } });
  if (!res.ok) throw new Error(`${id}: ${res.status} ${res.statusText} for ${url}`);
  const type = res.headers.get("content-type") ?? "";
  if (!/audio|octet-stream|mpeg|wav/.test(type)) throw new Error(`${id}: unexpected content-type ${type} for ${url}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

function encode(wav, outBase, { mono = false, opusKbps = 64, aacKbps = 96 } = {}) {
  const ch = mono ? ["-ac", "1"] : ["-ac", "2"];
  ffmpeg(["-i", wav, ...ch, "-c:a", "libopus", "-b:a", `${opusKbps}k`, `${outBase}.webm`]);
  ffmpeg(["-i", wav, ...ch, "-c:a", "aac", "-b:a", `${aacKbps}k`, "-movflags", "+faststart", `${outBase}.m4a`]);
}

async function ambience(src) {
  const input = await download(src.id, src.local ?? src.url);
  const dir = join(CACHE, src.id);
  const length = Math.min(src.seconds + LOOP_FADE, ffprobeDuration(input) - (src.skip ?? 0));
  const X = LOOP_FADE;
  // body = [X, length], head = [0, X]; crossfading body's end into head makes
  // the file end exactly where it starts (at X): a seamless loop of length − X.
  const loop = join(dir, "loop.wav");
  ffmpeg([
    "-ss", String(src.skip ?? 0), "-t", String(length), "-i", input,
    "-filter_complex",
    [
      `[0:a]aresample=48000,loudnorm=I=${AMBIENCE_LUFS}:TP=-2:LRA=11,asplit=2[a][b]`,
      `[a]atrim=start=${X},asetpts=PTS-STARTPTS[body]`,
      `[b]atrim=end=${X},asetpts=PTS-STARTPTS[head]`,
      `[body][head]acrossfade=d=${X}:c1=qsin:c2=qsin[out]`,
    ].join(";"),
    "-map", "[out]", "-c:a", "pcm_s16le", loop,
  ]);
  mkdirSync(join(OUT, "ambience"), { recursive: true });
  encode(loop, join(OUT, "ambience", src.id), { opusKbps: 64, aacKbps: 96 });
  console.log(`ambience/${src.id}: ${ffprobeDuration(loop).toFixed(1)} s loop`);
}

async function instrument(inst) {
  mkdirSync(join(OUT, "instruments", inst.id), { recursive: true });
  for (const [note, url] of Object.entries(inst.notes)) {
    const input = await download(inst.id, url, note.replace("#", "s"));
    const wav = join(CACHE, inst.id, `${note.replace("#", "s")}.prepared.wav`);
    const max = inst.seconds ?? 4;
    const shape = `silenceremove=start_periods=1:start_threshold=-50dB,atrim=end=${max},afade=t=out:st=${Math.max(0, max - 0.4)}:d=0.4`;
    // Two passes: measure the peak, then lift every note to the same peak (keeps each note's natural decay).
    const peak = maxVolume(input, shape);
    ffmpeg(["-i", input, "-af", `${shape},volume=${(-1 - peak).toFixed(2)}dB,aresample=48000`, "-c:a", "pcm_s16le", wav]);
    encode(wav, join(OUT, "instruments", inst.id, note.replace("#", "s")), { mono: true, opusKbps: 64, aacKbps: 96 });
  }
  console.log(`instruments/${inst.id}: ${Object.keys(inst.notes).length} notes`);
}

function credits() {
  const lines = [
    "# Audio credits",
    "",
    "Recorded sounds used by the Cycloopia soundtrack. All are CC0 1.0 (public domain); credit is a courtesy.",
    "Generated by scripts/audio/import.mjs from scripts/audio/sources.mjs.",
    "",
    "| File | Sound | By | Source | Licence |",
    "|---|---|---|---|---|",
    ...AMBIENCE.map((s) => `| ambience/${s.id} | ${s.title} | ${s.author} | ${s.page} | ${s.licence} |`),
    ...INSTRUMENTS.map((s) => `| instruments/${s.id}/ | ${s.title} | ${s.author} | ${s.page} | ${s.licence} |`),
    "",
  ];
  writeFileSync(join(OUT, "CREDITS.md"), lines.join("\n"));
}

/** What's actually on disk → src/game/audio/samples.generated.ts (the game's manifest). */
function manifest() {
  const has = (path) => existsSync(join(OUT, path));
  const ambience = AMBIENCE.filter((a) => has(`ambience/${a.id}.webm`) && has(`ambience/${a.id}.m4a`)).map((a) => a.id);
  const instruments = Object.fromEntries(
    INSTRUMENTS.map((i) => [i.id, Object.keys(i.notes).filter((n) => has(`instruments/${i.id}/${n.replace("#", "s")}.webm`))]).filter(([, notes]) => notes.length)
  );
  const file = join(ROOT, "src/game/audio/samples.generated.ts");
  writeFileSync(
    file,
    [
      "// Generated by scripts/audio/import.mjs from scripts/audio/sources.mjs — do not edit.",
      "// Files: public/audio/ambience/<id>.{webm,m4a}, public/audio/instruments/<id>/<note>.{webm,m4a} (# → s).",
      "",
      `export const RECORDED_AMBIENCE = ${JSON.stringify(ambience)} as const;`,
      "",
      `export const RECORDED_INSTRUMENTS: Record<string, readonly string[]> = ${JSON.stringify(instruments, null, 2)};`,
      "",
    ].join("\n")
  );
}

for (const src of AMBIENCE) if (wanted(src.id)) await ambience(src);
for (const inst of INSTRUMENTS) if (wanted(inst.id)) await instrument(inst);
credits();
manifest();
