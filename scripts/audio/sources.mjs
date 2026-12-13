/**
 * Where every recorded sound in public/audio comes from. All CC0 (public
 * domain) — licences verified on each source's own page; see
 * docs/cycloopia-audio.md. Re-run `node scripts/audio/import.mjs` after
 * editing; it regenerates public/audio/** and public/audio/CREDITS.md.
 *
 * Freesound originals need a login, so entries use the HQ preview (lossy MP3,
 * same CC0 licence). To upgrade, download the original WAV while logged in,
 * drop it at `.cache/audio-src/<id>/original.<ext>` and set `local`.
 */

/** Ambience beds: seamless loops. `seconds` caps the loop length (download size). */
export const AMBIENCE = [
  {
    id: "road",
    title: "Bike on a road (MTB)",
    author: "Joseph Sardin (BigSoundBank)",
    page: "https://bigsoundbank.com/bike-on-a-road-mtb-s1282.html",
    url: "https://bigsoundbank.com/UPLOAD/bwf-en/1282.wav",
    licence: "CC0 1.0",
    seconds: 50,
  },
  {
    id: "gravel",
    title: "bicycle tires on dirt road or gravel",
    author: "Garuda1982 (Freesound)",
    page: "https://freesound.org/people/Garuda1982/sounds/524115/",
    url: "https://cdn.freesound.org/previews/524/524115_2061858-hq.mp3",
    licence: "CC0 1.0",
    seconds: 75,
  },
  {
    id: "wind",
    title: "Wind in tall grass",
    author: "Joseph Sardin (BigSoundBank)",
    page: "https://bigsoundbank.com/wind-in-tall-grass-s0908.html",
    url: "https://bigsoundbank.com/UPLOAD/bwf-en/0908.wav",
    licence: "CC0 1.0",
    seconds: 80,
  },
  {
    id: "water",
    title: "Small waves and beach #1",
    author: "Joseph Sardin (BigSoundBank)",
    page: "https://bigsoundbank.com/small-waves-and-beach-1-s1446.html",
    url: "https://bigsoundbank.com/UPLOAD/bwf-en/1446.wav",
    licence: "CC0 1.0",
    seconds: 75,
  },
  {
    id: "birds",
    title: "Forest #3",
    author: "Joseph Sardin (BigSoundBank)",
    page: "https://bigsoundbank.com/forest-3-s2715.html",
    url: "https://bigsoundbank.com/UPLOAD/bwf-en/2715.wav",
    licence: "CC0 1.0",
    seconds: 75,
  },
  {
    id: "crowd",
    title: "SimSon_Marathon2014_005",
    author: "simonlgr (Freesound)",
    page: "https://freesound.org/people/simonlgr/sounds/517484/",
    url: "https://cdn.freesound.org/previews/517/517484_537037-hq.mp3",
    licence: "CC0 1.0",
    seconds: 75,
  },
];

// ---------------------------------------------------------------- instruments

const raw = (repo, branch, path) => `https://raw.githubusercontent.com/${repo}/${branch}/${path.split("/").map(encodeURIComponent).join("/")}`;
const VSCO = (path) => raw("sgossner/VSCO-2-CE", "master", path);
const VCSL = (path) => raw("sgossner/VCSL", "master", path);

/** Shift a note name by octaves ("A3", +1 → "A4"). VSCO names some instruments an octave below what they sound. */
const up = (note, octaves) => note.replace(/(-?\d+)$/, (o) => String(Number(o) + octaves));

/** { ourNote: url } from source note names. */
const map = (names, url, octaves = 0) => Object.fromEntries(names.map((n) => [up(n, octaves), url(n)]));

/**
 * Instruments: one file per note (`notes`: our note name → source URL).
 * `seconds` caps each note; `id` matches samples.ts InstrumentId.
 * Kept to a single velocity layer and round robin (small downloads).
 */
export const INSTRUMENTS = [
  {
    id: "flute",
    title: "Flute (sustain, no vibrato)",
    author: "Versilian Studios — VSCO 2 CE",
    page: "https://github.com/sgossner/VSCO-2-CE",
    licence: "CC0 1.0",
    seconds: 3.5,
    // File names sound an octave higher (SFZ: LDFlute_susNV_A3 → key 69).
    notes: map(["C3", "E3", "A3", "C4", "E4", "A4", "C5"], (n) => VSCO(`Woodwinds/Flute/susNV/LDFlute_susNV_${n}_v1_1.wav`), 1),
  },
  {
    id: "brass",
    title: "Trumpet (sustain)",
    author: "Versilian Studios — VSCO 2 CE",
    page: "https://github.com/sgossner/VSCO-2-CE",
    licence: "CC0 1.0",
    seconds: 3,
    notes: map(["F2", "A2", "C3", "D#3", "G3", "A#3", "D4", "F4"], (n) => VSCO(`Brass/Trumpet/sus/Sum_SHTrumpet_sus_${n}_v1_rr1.wav`), 1),
  },
  {
    id: "pad-brass",
    title: "French horn (sustain)",
    author: "Versilian Studios — VSCO 2 CE",
    page: "https://github.com/sgossner/VSCO-2-CE",
    licence: "CC0 1.0",
    seconds: 4,
    notes: map(["G1", "A#1", "D2", "F2", "A2", "C3"], (n) => VSCO(`Brass/F Horn/sus/MOHorn_sus_${n}_v2_1.wav`), 1),
  },
  {
    id: "pad-strings",
    title: "Violin section (sustain, vibrato)",
    author: "Versilian Studios — VSCO 2 CE",
    page: "https://github.com/sgossner/VSCO-2-CE",
    licence: "CC0 1.0",
    seconds: 4,
    notes: map(["A2", "D3", "F#3", "A3", "C4", "E4"], (n) => VSCO(`Strings/Violin Section/susVib/VlnEns_susVib_${n}_v1.wav`), 1),
  },
  {
    id: "harp",
    title: "Concert harp",
    author: "Versilian Studios — VCSL",
    page: "https://github.com/sgossner/VCSL",
    licence: "CC0 1.0",
    seconds: 3,
    notes: map(["F2", "A2", "E3", "G3", "B3", "D4", "F4", "A4", "C5", "E5", "G5"], (n) =>
      VCSL(`Chordophones/Composite Chordophones/Concert Harp/KSHarp_${n}_mf1.wav`)
    ),
  },
  {
    id: "bell",
    title: "Glockenspiel",
    author: "Versilian Studios — VCSL",
    page: "https://github.com/sgossner/VCSL",
    licence: "CC0 1.0",
    seconds: 2.5,
    // Files sound an octave above their names (measured: strongest partial +12 st).
    notes: map(["G4", "C5", "G5", "C6", "G6"], (n) => VCSL(`Idiophones/Struck Idiophones/Glockenspiel/glock_medium_${n}_01.wav`), 1),
  },
  {
    id: "pluck",
    title: "Archtop guitar (acoustic mic)",
    author: "Karoryfer Samples — Shiny Guitar",
    page: "https://github.com/sfzinstruments/karoryfer.shinyguitar",
    licence: "CC0 1.0",
    seconds: 3,
    notes: Object.fromEntries(
      [["E2", "e2"], ["A2", "a2"], ["C3", "c3"], ["D#3", "eb3"], ["F#3", "gb3"], ["A3", "a3"], ["C4", "c4"], ["D#4", "eb4"], ["F#4", "gb4"], ["A4", "a4"], ["C5", "c5"], ["D#5", "eb5"]].map(
        ([ours, file]) => [ours, raw("sfzinstruments/karoryfer.shinyguitar", "master", `Samples/acoustic/${file}_vl2_rr1_1.wav`)]
      )
    ),
  },
  {
    id: "steelpan",
    title: "Steel drum",
    author: "John Learman — jlearman.SteelDrum",
    page: "https://github.com/sfzinstruments/jlearman.SteelDrum",
    licence: "Unlicense (public domain)",
    seconds: 2.5,
    notes: Object.fromEntries(
      // No F#4: that file measures an octave high (D#4 and A4 cover it).
      [["C4", "060__C4"], ["D#4", "063_Eb4"], ["A4", "069__A4"], ["C5", "072__C5"], ["D#5", "075_Eb5"], ["F#5", "078_Gb5"], ["A5", "081__A5"]].map(
        ([ours, file]) => [ours, raw("sfzinstruments/jlearman.SteelDrum", "main", `flac/SteelDrum_${file}_4.flac`)]
      )
    ),
  },
  {
    id: "bass",
    title: "Double bass (pizzicato)",
    author: "Karoryfer Samples — Sneaky Bass",
    page: "https://github.com/sfzinstruments/karoryfer.sneakybass",
    licence: "CC0 1.0",
    seconds: 2.5,
    notes: Object.fromEntries(
      // Named at written pitch; a double bass sounds an octave lower (measured). ab4 skipped: it measures oddly.
      [["D2", "d3"], ["F2", "f3"], ["G#2", "ab3"], ["B2", "b3"], ["D3", "d4"], ["F3", "f4"], ["B3", "b4"], ["C4", "c5"]].map(([ours, file]) => [
        ours,
        raw("sfzinstruments/karoryfer.sneakybass", "main", `Samples/pluck/sneakybass_${file}_pluck_rr1.wav`),
      ])
    ),
  },
];
