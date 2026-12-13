# Cycloopia soundtrack

Adaptive theme music plus world ambience for the ride, in `src/game/audio/`.

## Theme

Three hooks in D over shared chords, four bars each. A **The Loop** is the verse, B **Peloton**
the chorus, C **Postcard** the bridge. The song is intro → verse ×2 → chorus ×2 → bridge ×2 →
final chorus (all three stacked, up a tone) → outro. The F#→D bike bell is the sonic logo.
The Loop has counter-melody versions (`loopP`, `loopC`) so it can stack over the other two;
`__tests__/score.test.ts` fails if any stacked lines clash.

## How it works

```
engine.ts ──frame (10 Hz) / cue──▶ GameAudio ──▶ MusicDirector ──intent──▶ MusicEngine (Tone.js)
             AudioSink (types.ts)   (GameAudio.ts)   (director.ts, pure)      sequencer, voices, ambience
```

- **The engine only reports.** `AudioFrame` (cadence, power/FTP, speed, grade, group size,
  segment, breakaway, place) and `MusicCue`s (KOM, sprint, PB, achievement, lap, new road,
  workout interval up/down, dropped/regrouped). It doesn't depend on Tone.js.
- **`place.ts`** works out where you are musically: the arrangement (island, Port Cadence, night
  crit, Ashcrown, snow line, Hollowpine, castle, coast, velodrome), how much open water is around
  you, and whether you're in a tunnel.
- **`director.ts`** turns frames into intent, with smoothing so nothing flaps:
  - zone from smoothed power/FTP (with a margin, a minimum hold, and spikes capped)
  - tempo from cadence, clamped to 72–108 bpm (or a steady 92)
  - arrangement changes after 6 s somewhere new
  - situation: tunnel > KOM (last km of a climb) > sprint > descent > breakaway > dropped
  - ambience levels
  - stinger rate limits

  It's covered by `__tests__/director.test.ts`.
- **`engine/MusicEngine.ts`** plays the intent. Each 4-bar pass is a section: the linear song in
  the lobby and summary, picked by effort while riding (Z1 intro, Z2 bridge, Z3 verse, Z4 chorus,
  Z5 stacked chorus; staying put builds to the fuller version). Arrangements switch on pass
  boundaries, layers and situations on bar lines, and stingers wait for the next bar.
- **Loading.** Tone.js (~72 KB gzipped) loads only after the first click or key on `/ride`
  (`audio/unlock.ts` resumes the shared AudioContext inside the gesture; `utils/beep.ts` uses the
  same context).
- **Settings** (ride → Settings → Sound): a mixer with master, music, road & bike (incl. freewheel), wind, water, birds & nature and spectators (crowd bed, cheers, claps, chant), plus "Music tempo follows cadence".
  Stored in `localStorage` under `cycloop:audio`.
- **Dev:** `__cycloopAudio()` in the console shows the current section, arrangement and intent.

## Assets (the hybrid part)

Recordings replace synths and generated noise wherever we have them; anything missing falls
back, so the game always has sound. Everything shipped is CC0 or public domain (no credits
required; `public/audio/CREDITS.md` lists them anyway).

**Workflow:** edit `scripts/audio/sources.mjs`, then run `node scripts/audio/import.mjs [ids…]`
(needs ffmpeg with libopus). It downloads into `.cache/audio-src/` (gitignored), prepares and
encodes to `public/audio/**` as Opus `.webm` plus AAC `.m4a`, and regenerates
`src/game/audio/samples.generated.ts` (the game's manifest) and `public/audio/CREDITS.md`.
The browser picks Opus where it can decode it, else AAC.

- **Ambience:** trimmed, loudness-normalised to −20 LUFS, and the tail crossfaded into the head
  (3 s) so each file loops seamlessly. 50–80 s each, ~8.6 MB for both formats; a browser fetches
  one format.
- **Instruments:** one velocity layer and one round robin per note, leading silence trimmed,
  peak-normalised (the synth's level carries over to its sampler), mono, ≤ 4 s. ~4.8 MB for both
  formats. Fetched when an arrangement first needs them.

| Bed / voice | Source | Licence |
|---|---|---|
| road | BigSoundBank #1282 "Bike on a road (MTB)" | CC0 |
| gravel | Freesound 524115 (Garuda1982) "bicycle tires on dirt road or gravel" — HQ preview | CC0 |
| wind | BigSoundBank #0908 "Wind in tall grass" | CC0 |
| water | BigSoundBank #1446 "Small waves and beach #1" | CC0 |
| birds | BigSoundBank #2715 "Forest #3" | CC0 |
| crowd | Freesound 517484 (simonlgr) Montreal Marathon roadside — HQ preview | CC0 |
| flute, brass (trumpet), pad-brass (horn), pad-strings (violins) | VSCO 2 CE | CC0 |
| harp, bell (glockenspiel) | VCSL | CC0 |
| pluck (archtop guitar) | Karoryfer Shiny Guitar | CC0 |
| steelpan | jlearman.SteelDrum | Unlicense (public domain) |
| bass (double bass pizzicato) | Karoryfer Sneaky Bass | CC0 |

**Pitch labels were measured, not assumed.** Some libraries name files an octave away from the
pitch you hear: VSCO's flute, trumpet, horn and violins sound an octave above their names, the
glockenspiel files an octave above, and the double bass an octave below (written pitch). Two
detectors were used (YIN autocorrelation and the strongest spectral peak). Two samples that
measured ambiguously were dropped (steel drum F#4, bass G#3).

**Still synth:** `synth`, `saw` (deliberately electronic), `whistle` (no CC0 multisampled
whistle exists; record one), `rhodes`. The best Rhodes is jRhodes3c, but it's CC-BY 4.0 and
requires an in-app credit. Also still synth: the warm, synthwave and glass pads, arps, choir and
drums.

**Upgrades:**
- Freesound originals (gravel, crowd) need a login. Download the WAV, put it at
  `.cache/audio-src/<id>/`, and set `local` in `sources.mjs` to replace the lossy preview.
- Sonniss GDC bundles are royalty-free and usable, but only come as multi-GB zips.

Avoid shipping AI-generated music for the theme: MusicGen weights are non-commercial, and
Suno/Udio ownership is unclear. A produced version of the theme (lobby, trailer) should be
work-for-hire; export the score as MIDI as the brief. The **crowd chant** of the Peloton hook
should be recorded with real voices.

## Open

- **Levels need a listen.** Bed gains (`BED_GAIN` in `engine/ambience.ts`) were set for the
  generated noise. Sampler levels follow the synths they replace, but timbres differ.
- **The crowd recording has shouts** that may be intelligible. Audition it; jusufa's "Marathon
  Germany" (Freesound 198942, CC0) is the backup.
- Crowd level is a heuristic (segment endings, velodrome, crit, city). It could read the event
  crowd layout (`render/event/layout.ts`) instead.
- Lobby volume / mute control (the lobby plays the theme once audio is unlocked; volumes are only
  in the ride Settings panel).
