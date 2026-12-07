import { BotController, LocalRiderController, type BotPersonality } from "../controllers";
import type { GameEvent } from "../events";
import { Peloton } from "../peloton";
import { Route } from "../route";
import type { SegmentDefinition } from "../segments";
import { RideSimulation } from "../simulation";
import { createRiderState, type RiderProfile } from "../types";
import { getWorld } from "../../world/island";

const look = { jersey: "#fff", accent: "#000", skin: "#000", bike: "#000" };
const profile = (id: string, weight = 70): RiderProfile => ({ id, name: id, kind: "bot", weight, height: 176, appearance: look });
const club = (wkg: number, extra: Partial<BotPersonality> = {}): BotPersonality => ({
  wkg,
  climbAggression: 0.02,
  coastBelow: -5,
  steady: false,
  ...extra,
});

/** 8 km flat loop — no climbs, no segments. */
const flat = new Route({ id: "flat", name: "flat", controlPoints: [[0, 0], [2000, 0], [2000, 2000], [0, 2000]] }, () => 0);

type Rig = { sim: RideSimulation; pel: Peloton; events: GameEvent[]; bots: BotController[]; run(seconds: number, each?: () => void): void };

function rig(route: Route, segments: SegmentDefinition[] = []): Rig {
  const sim = new RideSimulation(route);
  const pel = new Peloton(route.length, segments);
  const events: GameEvent[] = [];
  const bots: BotController[] = [];
  return {
    sim,
    pel,
    events,
    bots,
    run(seconds, each) {
      for (let i = 0; i < seconds * 60; i += 1) {
        sim.step(1 / 60);
        events.push(...pel.drain());
        each?.();
      }
    },
  };
}

function addBot(r: Rig, id: string, distance: number, p: BotPersonality, seed: number, lateral = 0, weight = 70) {
  const bot = new BotController(profile(id, weight), r.sim.route.id, distance, lateral, p, seed, r.pel);
  r.sim.add(bot);
  r.bots.push(bot);
  return bot;
}

describe("Peloton grouping", () => {
  it("clusters riders by gap, front to back, across the start/finish line", () => {
    const pel = new Peloton(1000);
    const riders = new Map(
      [
        ["a", 995],
        ["b", 1003], // just over the line, 8 m ahead of a
        ["c", 990],
        ["d", 500],
      ].map(([id, d]) => [id as string, createRiderState(id as string, "x", d as number)])
    );
    pel.sync(1, riders);
    expect(pel.groupOf("a")?.ids).toEqual(["b", "a", "c"]);
    expect(pel.groupSize("d")).toBe(1);
    expect(pel.positionInGroup("b")).toBe(0);
  });
});

describe("Bot group riding", () => {
  it("bunches into a paceline, drafts, and rotates turns on the front", () => {
    const r = rig(flat);
    const wkgs = [3.0, 3.1, 2.9, 3.2, 3.0];
    wkgs.forEach((w, i) => addBot(r, `b${i}`, 100 + i * 14, club(w), 10 + i, (i % 3) - 1));
    const pullers = new Set<string>();
    let drifted = 0;
    r.run(240, () => {
      for (const b of r.bots) {
        if (b.intent === "pull") pullers.add(b.profile.id);
        if (b.intent === "drift") drifted += 1;
      }
    });
    expect(r.pel.groupSize("b0")).toBeGreaterThanOrEqual(4);
    expect(pullers.size).toBeGreaterThanOrEqual(3);
    expect(drifted).toBeGreaterThan(0);
    const sheltered = r.bots.filter((b) => b.state.draft > 0.15).length;
    expect(sheltered).toBeGreaterThanOrEqual(3);
    // Echelon: followers aren't all stacked on one line.
    const laterals = new Set(r.bots.map((b) => b.state.lateral.toFixed(1)));
    expect(laterals.size).toBeGreaterThan(1);
    expect(r.events.some((e) => e.type === "group-formed")).toBe(true);
  });

  it("lets you sit in, and pulls through when you've done a long turn", () => {
    const r = rig(flat);
    const me = new LocalRiderController({ ...profile("me", 75), kind: "local" }, "flat", 200, 0);
    me.state.speed = 9;
    r.sim.add(me);
    addBot(r, "b0", 196, club(3.0), 1);
    addBot(r, "b1", 192, club(3.0), 2);
    // Ride on the front at a sensible tempo.
    me.setInput({ power: 230, cadence: 90, heartRate: 0 });
    let cameThrough = false;
    r.run(90, () => {
      if (r.bots.some((b) => b.intent === "pull-through")) cameThrough = true;
    });
    expect(cameThrough).toBe(true);
    // Bots now share the work with you: you spend part of the time sheltered.
    let sheltered = 0;
    r.run(60, () => {
      if (me.state.draft > 0.12) sheltered += 1;
    });
    expect(r.pel.groupSize("me")).toBeGreaterThanOrEqual(3);
    expect(sheltered / (60 * 60)).toBeGreaterThan(0.15);
  });

  it("is deterministic for the same seeds and inputs", () => {
    const run = () => {
      const r = rig(flat);
      [3.0, 2.6, 3.4, 2.9].forEach((w, i) => addBot(r, `b${i}`, 50 + i * 9, club(w), 77 + i));
      r.run(120);
      return r.bots.map((b) => [b.state.distance, b.state.lateral, b.intent]);
    };
    expect(run()).toEqual(run());
  });
});

describe("Race tactics on the island", () => {
  const { route, segments } = getWorld();
  const kom = segments.find((s) => s.kind === "climb")!;
  const sprint = segments.find((s) => s.kind === "sprint")!;

  it("climbers attack on the KOM and weaker riders get dropped", () => {
    const r = rig(route, segments);
    const start = kom.start + 100;
    addBot(r, "climber", start, club(3.8, { climbAggression: 0.035, attack: 1 }), 5, 0, 60);
    addBot(r, "steady", start - 6, club(3.4, { climbAggression: 0.02, attack: 0 }), 6, 0.5, 68);
    addBot(r, "rouleur", start - 12, club(3.3, { climbAggression: 0.02, attack: 0.2 }), 7, -0.5, 72);
    addBot(r, "weak", start - 18, club(2.2, { climbAggression: 0.01 }), 8, 0, 80);
    r.run(600);
    const attacks = r.events.filter((e) => e.type === "attack");
    expect(attacks.length).toBeGreaterThan(0);
    expect(r.events).toContainEqual(expect.objectContaining({ type: "dropped", riderId: "weak" }));
    // Attacks are rate-limited.
    expect(attacks.length).toBeLessThan(8);
  });

  it("riders in contention sprint for the Harbour Sprint line", () => {
    const r = rig(route, segments);
    const start = sprint.end - 700;
    ["a", "b", "c", "d"].forEach((id, i) => addBot(r, id, start - i * 3, club(3.2, { sprint: 0.3 * i }), 40 + i, (i % 2) - 0.5));
    // A dropped straggler far behind isn't in contention.
    const straggler = addBot(r, "z", start - 400, club(2.2), 99);
    const peak = new Map<string, number>();
    const sprinted = new Set<string>();
    r.run(90, () => {
      for (const b of r.bots) {
        if (b.intent === "sprint") sprinted.add(b.profile.id);
        peak.set(b.profile.id, Math.max(peak.get(b.profile.id) ?? 0, b.state.power));
      }
    });
    expect(sprinted.size).toBeGreaterThanOrEqual(3);
    expect(sprinted.has(straggler.profile.id)).toBe(false);
    const a = r.bots[0];
    expect(peak.get("a")!).toBeGreaterThan(a.ftp * 1.9);
    // After the line they sit up and recover.
    expect(r.bots.slice(0, 4).every((b) => b.intent !== "sprint")).toBe(true);
  });
});
