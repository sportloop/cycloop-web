import { MusicDirector, nextAdaptiveSection, nextSongSection, STEADY_BPM } from "../director";
import { SONG } from "../score/hooks";
import type { AudioFrame } from "../types";

const frame = (over: Partial<AudioFrame> = {}): AudioFrame => ({
  riding: true,
  paused: false,
  cadence: 90,
  power3s: 150,
  ftp: 200,
  speed: 32,
  grade: 0,
  groupSize: 1,
  segment: null,
  breakaway: false,
  routeId: "island-loop",
  arrangement: "base",
  water: 0,
  inTunnel: false,
  altitude: 0,
  surface: 0,
  ...over,
});

/** Feed the same frame for `seconds` at 10 Hz. */
function ride(d: MusicDirector, f: AudioFrame, seconds: number, from = 0) {
  let intent = d.update(f, from);
  for (let t = from + 0.1; t <= from + seconds + 1e-9; t += 0.1) intent = d.update(f, t);
  return intent;
}

describe("MusicDirector", () => {
  it("maps sustained effort to zones", () => {
    const d = new MusicDirector();
    expect(ride(d, frame({ power3s: 80 }), 60).zone).toBe(1); // 40 % FTP
    expect(ride(d, frame({ power3s: 170 }), 60, 60).zone).toBe(3); // 85 %
    expect(ride(d, frame({ power3s: 240 }), 60, 120).zone).toBe(5); // 120 %
  });

  it("doesn't flap on a zone boundary", () => {
    const d = new MusicDirector();
    ride(d, frame({ power3s: 140 }), 60); // 70 %: zone 2
    // Wobble right around the 75 % line.
    const zones = new Set<number>();
    for (let t = 60; t < 120; t += 0.1) zones.add(d.update(frame({ power3s: t % 2 < 1 ? 146 : 154 }), t).zone);
    expect([...zones]).toEqual([2]);
  });

  it("a 3 s sprint burst doesn't jump the music to zone 5", () => {
    const d = new MusicDirector();
    ride(d, frame({ power3s: 140 }), 60);
    expect(ride(d, frame({ power3s: 500 }), 3, 60).zone).toBeLessThan(5);
  });

  it("tempo follows cadence, clamped, and holds while coasting", () => {
    const d = new MusicDirector();
    expect(ride(d, frame({ cadence: 100 }), 20).bpm).toBe(100);
    expect(ride(d, frame({ cadence: 0 }), 10, 20).bpm).toBe(100);
    expect(ride(d, frame({ cadence: 130 }), 20, 30).bpm).toBe(108);
    d.settings = { cadenceTempo: false };
    expect(d.update(frame({ cadence: 130 }), 51).bpm).toBe(STEADY_BPM);
  });

  it("changes arrangement only after you've stayed somewhere new", () => {
    const d = new MusicDirector();
    ride(d, frame(), 5);
    expect(ride(d, frame({ arrangement: "coast" }), 3, 5).arrangement).toBe("base");
    expect(ride(d, frame({ arrangement: "coast" }), 4, 8.1).arrangement).toBe("coast");
  });

  it("builds towards the KOM in the last kilometre of a climb", () => {
    const d = new MusicDirector();
    expect(d.update(frame({ segment: { kind: "climb", remaining: 1500 } }), 0).situation).toBe("normal");
    const early = d.update(frame({ segment: { kind: "climb", remaining: 900 } }), 1);
    const late = d.update(frame({ segment: { kind: "climb", remaining: 50 } }), 2);
    expect(early.situation).toBe("kom");
    expect(late.komStep).toBeGreaterThan(early.komStep);
    expect(late.komStep).toBeLessThanOrEqual(6);
    expect(late.amb.crowd).toBeGreaterThan(early.amb.crowd);
  });

  it("situations: tunnel beats everything, descent needs speed, dropped wears off when you regroup", () => {
    const d = new MusicDirector();
    expect(d.update(frame({ inTunnel: true, segment: { kind: "sprint", remaining: 100 } }), 0).situation).toBe("tunnel");
    expect(d.update(frame({ grade: -6, speed: 25 }), 1).situation).toBe("normal");
    expect(d.update(frame({ grade: -6, speed: 50 }), 2).situation).toBe("descent");
    expect(d.update(frame({ grade: -3, speed: 45 }), 3).situation).toBe("descent"); // hysteresis
    expect(d.update(frame({ grade: -1, speed: 45 }), 4).situation).toBe("normal");
    d.cue("dropped", 5);
    expect(d.update(frame(), 6).situation).toBe("dropped");
    d.cue("regrouped", 7);
    expect(d.update(frame(), 8).situation).toBe("normal");
  });

  it("ambience levels stay within 0..1, even flat out down a mountain", () => {
    const d = new MusicDirector();
    const i = ride(d, frame({ grade: -9, speed: 75, altitude: 1, arrangement: "snow", segment: { kind: "sprint", remaining: 50 } }), 10);
    for (const v of Object.values(i.amb)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(d.update(frame({ grade: -9, speed: 75, altitude: 1 }), 11).amb.wind).toBeLessThanOrEqual(1);
  });

  it("group size sets the harmony", () => {
    const d = new MusicDirector();
    expect(d.update(frame({ groupSize: 1 }), 0).group).toBe("solo");
    expect(d.update(frame({ groupSize: 4 }), 1).group).toBe("small");
    expect(d.update(frame({ groupSize: 12 }), 2).group).toBe("bunch");
  });

  it("stingers: KOM always lands, others keep a gap, new roads are rare", () => {
    const d = new MusicDirector();
    expect(d.cue("pb", 0)).toBe("pb");
    expect(d.cue("lap", 1)).toBeNull();
    expect(d.cue("kom", 1.5)).toBe("kom");
    expect(d.cue("interval-up", 10)).toBe("interval-start");
    expect(d.cue("new-road", 20)).toBe("bell");
    expect(d.cue("new-road", 40)).toBeNull();
    expect(d.cue("new-road", 70)).toBe("bell");
  });

  it("paused: quiet road, lowest layer", () => {
    const d = new MusicDirector();
    ride(d, frame({ power3s: 240 }), 60);
    const i = d.update(frame({ paused: true, riding: false, power3s: 0 }), 61);
    expect(i.zone).toBe(1);
    expect(i.amb.road).toBe(0);
  });
});

describe("sections", () => {
  it("the linear song runs every section in order and loops", () => {
    let id = SONG[0].id;
    const seen = [id];
    for (let i = 1; i < SONG.length; i += 1) seen.push((id = nextSongSection(id)));
    expect(seen).toEqual(SONG.map((s) => s.id));
    expect(nextSongSection(id)).toBe(SONG[0].id);
  });

  it("adaptive: effort picks the section, staying promotes it", () => {
    expect(nextAdaptiveSection("intro", 0, 3, "normal")).toBe("v1");
    expect(nextAdaptiveSection("v1", 0, 3, "normal")).toBe("v1");
    expect(nextAdaptiveSection("v1", 1, 3, "normal")).toBe("v2");
    expect(nextAdaptiveSection("v2", 0, 4, "normal")).toBe("c1");
    expect(nextAdaptiveSection("c1", 1, 4, "normal")).toBe("c2");
    expect(nextAdaptiveSection("c2", 1, 4, "normal")).toBe("f");
    expect(nextAdaptiveSection("f", 0, 4, "normal")).toBe("c1");
    expect(nextAdaptiveSection("c1", 0, 2, "normal")).toBe("b1");
    expect(nextAdaptiveSection("b1", 3, 2, "normal")).toBe("b1"); // easy riding doesn't build
    expect(nextAdaptiveSection("v1", 0, 3, "sprint")).toBe("f");
    expect(nextAdaptiveSection("b1", 0, 2, "kom")).toBe("c1");
  });
});
