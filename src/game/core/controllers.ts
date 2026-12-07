import { computeDraft } from "./drafting";
import { clamp, createRng, damp, loopDelta } from "./math";
import { GROUP_GAP, Peloton, type BotIntent } from "./peloton";
import { createPhysicsParams, powerForSpeed, stepSpeed, type PhysicsParams } from "./physics";
import type { Route } from "./route";
import {
  createRiderState,
  routePos,
  type RiderId,
  type RiderProfile,
  type RiderState,
  type SensorInput,
} from "./types";

export type SimulationContext = {
  /** Default route (and the fallback for unknown route ids). */
  route: Route;
  /** Every rider rides their own `routeId`; resolve it here. */
  routeOf(routeId: string): Route;
  /**
   * Distance (m, + = ahead) from `rider` to `other` when `other` rides the
   * same road the opposite way — i.e. is oncoming — else null. Optional:
   * without it nobody is ever oncoming.
   */
  oncomingGap?(rider: RiderState, other: RiderState): number | null;
  /** Simulation clock, ms */
  time: number;
  riders: ReadonlyMap<RiderId, RiderState>;
};

/**
 * Anything that moves a rider. The simulation doesn't care whether a rider
 * is driven by a smart trainer, an AI, or network snapshots — which is what
 * lets multiplayer slot in without touching rendering or physics.
 */
export interface RiderController {
  readonly profile: RiderProfile;
  readonly state: RiderState;
  update(dt: number, ctx: SimulationContext): void;
}

export const ROAD_HALF_WIDTH = 3;

/** Base class for riders whose speed is computed from power by physics. */
abstract class PhysicsRiderController implements RiderController {
  readonly state: RiderState;
  protected params: PhysicsParams;
  targetLateral: number;

  /** Rolling resistance on asphalt (the surface under the wheels scales it). */
  private baseCrr: number;

  /** Remaining forced braking (s) and its deceleration (m/s²) — see `brakeToStop`. */
  private brakeLeft = 0;
  private brakeDecel = 0;

  constructor(readonly profile: RiderProfile, routeId: string, distance: number, lateral: number) {
    this.state = createRiderState(profile.id, routeId, distance, lateral);
    this.params = createPhysicsParams(profile);
    this.baseCrr = this.params.crr;
    this.targetLateral = lateral;
  }

  /**
   * Bleed speed linearly to zero over `seconds` (U-turns). Power, cadence and
   * the rest keep flowing; only the speed is overridden while braking.
   */
  brakeToStop(seconds: number) {
    this.brakeLeft = Math.max(1e-3, seconds);
    this.brakeDecel = this.state.speed / this.brakeLeft;
  }

  get braking() {
    return this.brakeLeft > 0;
  }

  /**
   * Jump onto another route at `position` along it (unwrapped metres), keeping
   * `distance` (total ridden) monotonic.
   */
  moveToRoute(routeId: string, position: number, lateral: number, targetLateral = lateral) {
    const { state } = this;
    state.routeId = routeId;
    state.routeOffset = position - state.distance;
    state.lateral = lateral;
    this.targetLateral = targetLateral;
  }

  setBody(weight: number, height: number) {
    (this.profile as { weight: number }).weight = weight;
    (this.profile as { height: number }).height = height;
    this.params = createPhysicsParams(this.profile);
    this.baseCrr = this.params.crr;
  }

  protected abstract computeInput(dt: number, ctx: SimulationContext): SensorInput;

  update(dt: number, ctx: SimulationContext) {
    const { state } = this;
    const route = ctx.routeOf(state.routeId);
    // Gravel rolls slower (bots' power targets see it too).
    this.params.crr = this.baseCrr * route.rollingAt(routePos(state));
    const input = this.computeInput(dt, ctx);
    const grade = route.gradeAt(routePos(state));
    const draftTarget = computeDraft(state, ctx.riders.values(), route.length);
    // Draft builds/decays over ~1s rather than snapping.
    state.draft += (draftTarget - state.draft) * damp(2, dt);
    state.power = input.power;
    state.cadence = input.cadence;
    state.heartRate = input.heartRate;
    if (this.brakeLeft > 0) {
      this.brakeLeft -= dt;
      state.speed = this.brakeLeft > 0 ? Math.max(0, state.speed - this.brakeDecel * dt) : 0;
    } else {
      state.speed = stepSpeed(state.speed, input.power, grade, dt, this.params, state.draft);
    }
    state.distance += state.speed * dt;
    state.lateral += (this.targetLateral - state.lateral) * damp(0.8, dt);
    state.crank = (state.crank + (input.cadence / 60) * Math.PI * 2 * dt) % (Math.PI * 2);
    state.time = ctx.time;
  }
}

/** The player: power, cadence and HR come straight from Bluetooth sensors. */
export class LocalRiderController extends PhysicsRiderController {
  private input: SensorInput = { power: 0, cadence: 0, heartRate: 0 };

  setInput(input: SensorInput) {
    this.input = input;
  }

  steer(lateral: number) {
    this.targetLateral = clamp(lateral, -ROAD_HALF_WIDTH + 0.5, ROAD_HALF_WIDTH - 0.5);
  }

  protected computeInput(): SensorInput {
    return this.input;
  }
}

export type BotPersonality = {
  /** Sustainable power in W/kg on flat roads */
  wkg: number;
  /** How much harder they push uphill (fraction per 1% grade) */
  climbAggression: number;
  /** Below this grade they soft-pedal descents */
  coastBelow: number;
  /** Pace partners hold a steady effort and never wander lanes */
  steady: boolean;
  /** 0..1 — how likely they are to attack on the KOM */
  attack?: number;
  /** 0..1 — finishing kick in the Harbour Sprint */
  sprint?: number;
};

/** Anaerobic work capacity (J) bots can spend above threshold. */
export const BOT_W_PRIME = 14000;
const ROAD_LIMIT = ROAD_HALF_WIDTH - 0.5;
/** Riders further ahead than this (m) aren't worth chasing. */
const WHEEL_RANGE = 40;
/** Oncoming riders closer than this (m) make bots keep to their own side. */
const ONCOMING_RANGE = 140;
/** Keep-right lane while riders come the other way: lateral ≥ this (m). */
const KEEP_RIGHT = 0.6;

/**
 * AI rider — a stand-in for other players, and a pace partner.
 *
 * Bots ride like a club bunch: they sit on wheels (slight echelon offsets),
 * take turns on the front then swing off and drift back, let other riders
 * (including you) sit in and occasionally pull through when you've been on
 * the front a while. On the KOM the punchy ones attack, weaker riders burn
 * their matches (W′) and get dropped; in the final metres of the Harbour
 * Sprint everyone still in contention opens up. Everything depends only on
 * rider states, the bot's seed and the simulation clock.
 */
export class BotController extends PhysicsRiderController {
  private rng: () => number;
  private surge = 0;
  private surgeTarget = 0;
  private nextSurgeAt = 0;
  private nextLaneCheckAt = 0;
  private heartRate = 95;
  private peloton: Peloton | null;

  /** Current tactic (mirrored into the shared peloton). */
  intent: BotIntent = "solo";
  private intentUntil = 0;
  /** Threshold power (W) */
  readonly ftp: number;
  /** Remaining anaerobic capacity, J */
  wBalance = BOT_W_PRIME;
  private echelon: number;
  private targetGap: number;
  private pullSpeed = 0;
  private boredFor = 0;
  private ignoreWheelsUntil = 0;
  private wheelFrontFor = 0;
  private pullThroughAfter: number;
  private pullThroughOf: RiderId | null = null;
  private nextTacticAt = 0;
  private sprintLaunch: number | null = null;
  private lastAttackAt = -Infinity;
  /** ms spent riding in a group of 3+ (attacks come from inside a bunch) */
  private groupedFor = 0;
  /** Rider whose wheel we're on, if any (exposed for tests/debug). */
  wheelId: RiderId | null = null;
  /** Riders are coming the other way nearby: stay on our side of the road. */
  keepRight = false;
  private nextOncomingCheckAt = 0;

  constructor(
    profile: RiderProfile,
    routeId: string,
    distance: number,
    lateral: number,
    readonly personality: BotPersonality,
    seed: number,
    peloton?: Peloton
  ) {
    super(profile, routeId, distance, lateral);
    this.rng = createRng(seed);
    this.peloton = peloton ?? null;
    this.ftp = personality.wkg * profile.weight * 1.15;
    this.echelon = (this.rng() - 0.5) * 0.8;
    this.targetGap = 1.2 + this.rng() * 0.6;
    this.pullThroughAfter = 12000 + this.rng() * 15000;
    // Start already rolling at roughly cruising speed.
    this.state.speed = 8;
  }

  private setIntent(intent: BotIntent, until = 0) {
    this.intent = intent;
    this.intentUntil = until;
  }

  /** Power needed to reach `desired` m/s soon, capped at `limit`. */
  private speedControl(desired: number, grade: number, limit: number) {
    const { state } = this;
    const v = Math.max(0, desired);
    const steady = powerForSpeed(v, grade, this.params, state.draft);
    const accel = this.params.mass * (v - state.speed) * 1.2 * Math.max(state.speed, 2);
    return clamp(steady + accel, 0, limit);
  }

  protected computeInput(dt: number, ctx: SimulationContext): SensorInput {
    const { personality: p, state } = this;
    const pel = (this.peloton ??= new Peloton(ctx.route.length));
    pel.sync(ctx.time, ctx.riders);
    const now = ctx.time;
    const route = ctx.routeOf(state.routeId);
    const pos = routePos(state);
    const gradeAhead = route.gradeAt(pos + 15) * 100;
    const grade = route.gradeAt(pos);
    const weight = this.profile.weight;

    if (!p.steady && now >= this.nextSurgeAt) {
      this.surgeTarget = (this.rng() - 0.45) * 0.25;
      this.nextSurgeAt = now + 8000 + this.rng() * 20000;
    }
    this.surge += (this.surgeTarget - this.surge) * damp(0.5, dt);

    const coasting = gradeAhead < p.coastBelow;
    const climb = gradeAhead > 0 ? Math.min(gradeAhead, 10) * p.climbAggression : 0;
    const cruise = p.wkg * weight * (1 + climb);
    let power: number;

    if (p.steady) {
      // Pace partners: metronomic, never react to anyone.
      power = cruise * (1 + this.surge) * (coasting ? 0.25 : 1);
      this.setIntent("solo");
    } else {
      power = this.tactics(dt, ctx, pel, { cruise, coasting, grade, gradeAhead });
    }
    pel.intents.set(state.id, this.intent);
    this.keepToOwnSide(ctx);

    // Anaerobic battery: drains above threshold, refills below it.
    if (power > this.ftp) this.wBalance -= (power - this.ftp) * dt;
    else this.wBalance += (this.ftp - power) * dt * 0.7;
    this.wBalance = clamp(this.wBalance, 0, BOT_W_PRIME);

    const kick = this.intent === "sprint" ? 14 : this.intent === "attack" ? 6 : 0;
    const cadence = power < 30 ? 0 : clamp(88 - gradeAhead * 1.5 + this.surge * 30 + kick, 65, 110);
    const hrTarget = 90 + (power / (p.wkg * weight)) * 70;
    this.heartRate += (hrTarget - this.heartRate) * damp(0.08, dt);
    return { power: Math.max(0, power), cadence, heartRate: Math.round(this.heartRate) };
  }

  private tactics(
    dt: number,
    ctx: SimulationContext,
    pel: Peloton,
    env: { cruise: number; coasting: boolean; grade: number; gradeAhead: number }
  ): number {
    const { personality: p, state } = this;
    const { cruise, coasting, grade, gradeAhead } = env;
    const now = ctx.time;
    const L = ctx.routeOf(state.routeId).length;
    const pos = routePos(state);
    const wFrac = this.wBalance / BOT_W_PRIME;

    // --- Look around: nearest wheel ahead, nearest rider behind (same route only).
    let wheel: RiderState | null = null;
    let wheelGap = Infinity;
    let behindGap = Infinity;
    for (const other of ctx.riders.values()) {
      if (other.id === state.id || other.routeId !== state.routeId) continue;
      const gap = loopDelta(pos, routePos(other), L);
      if (gap > 0.4 && gap < WHEEL_RANGE && gap < wheelGap && pel.intents.get(other.id) !== "drift") {
        wheel = other;
        wheelGap = gap;
      } else if (gap <= 0.4 && -gap < behindGap) {
        behindGap = -gap;
      }
    }
    this.wheelId = wheel?.id ?? null;

    // --- Harbour Sprint: in contention + inside our launch distance → go.
    const toLine = pel.toSprintLine(pos, 420, state.routeId);
    if (toLine === null) this.sprintLaunch = null;
    else if (toLine > 0 && this.sprintLaunch === null) this.sprintLaunch = 110 + this.rng() * 150;
    if (
      this.intent !== "sprint" &&
      this.intent !== "recover" &&
      toLine !== null &&
      toLine > 0 &&
      toLine <= (this.sprintLaunch ?? 0) &&
      wFrac > 0.2 &&
      (pel.groupSize(state.id) >= 2 || wheelGap < 25)
    ) {
      this.setIntent("sprint");
      if (wheelGap < 3) this.targetLateral = this.sideStep(1.1);
    }
    if (this.intent === "sprint" && (toLine === null || toLine <= -15)) this.setIntent("recover", now + 8000);

    // --- Expire timed tactics.
    if (this.intent === "attack" && (now > this.intentUntil || wFrac < 0.08)) this.setIntent("solo");
    if (this.intent === "recover" && now > this.intentUntil) this.setIntent("solo");
    if (this.intent === "drift" && (behindGap > 8 || now > this.intentUntil)) this.setIntent("follow");
    if (this.intent === "pull-through") {
      const found = this.pullThroughOf ? ctx.riders.get(this.pullThroughOf) : undefined;
      const other = found && found.routeId === state.routeId ? found : undefined;
      if (!other || now > this.intentUntil) this.setIntent("follow");
      else if (loopDelta(pos, routePos(other), L) < -2.5) {
        this.setIntent("pull", now + 8000 + this.rng() * 12000);
        this.pullSpeed = other.speed;
        this.targetLateral = clamp(other.lateral, -ROAD_LIMIT, ROAD_LIMIT);
      }
    }

    // --- Pick a role: wheel-sucker, puller or solo.
    const free = this.intent === "solo" || this.intent === "follow" || this.intent === "pull";
    if (free) {
      if (wheel && now >= this.ignoreWheelsUntil) {
        if (this.intent !== "follow") this.boredFor = 0;
        this.intent = "follow";
      } else if (behindGap < GROUP_GAP) {
        if (this.intent !== "pull") {
          this.setIntent("pull", now + 10000 + this.rng() * 20000);
          this.pullSpeed = state.speed;
        }
      } else {
        this.intent = "solo";
      }
    }
    if (this.intent === "pull" && now > this.intentUntil) {
      if (behindGap < 4) {
        // Swing off and let the line come through.
        this.setIntent("drift", now + 25000);
        this.targetLateral = this.sideStep(1.4);
      } else {
        this.intentUntil = now + 5000;
      }
    }

    // --- Slower decisions, once a second.
    if (now >= this.nextTacticAt) {
      this.nextTacticAt = now + 1000;
      this.decide(ctx, pel, wheel, wheelGap, cruise, gradeAhead, wFrac);
    }

    // --- Turn the role into watts and a line on the road.
    const fresh = this.ftp * (1 + 0.7 * wFrac);
    switch (this.intent) {
      case "follow": {
        const w = wheel;
        if (!w) return cruise;
        const err = wheelGap - this.targetGap;
        const desired = w.speed + clamp(err * 0.4, -1.5, 2.2);
        this.targetLateral = clamp(w.lateral * 0.85 + this.echelon, -ROAD_LIMIT, ROAD_LIMIT);
        let power = this.speedControl(desired, grade, coasting ? this.ftp : fresh);
        if (coasting) power = Math.min(power, cruise * 0.6);
        return power;
      }
      case "pull": {
        this.pullSpeed += (state.speed - this.pullSpeed) * damp(0.05, dt);
        if (coasting) return Math.min(cruise * 0.3, powerForSpeed(this.pullSpeed, grade, this.params, state.draft));
        if (gradeAhead > 2) return cruise;
        // Soft-pedal a touch if the wheel behind is losing contact.
        const wait = behindGap > 3 && behindGap < GROUP_GAP ? Math.min(0.6, (behindGap - 3) * 0.08) : 0;
        return Math.max(cruise * 0.5, this.speedControl(this.pullSpeed - wait, grade, cruise * 1.08));
      }
      case "drift":
        return this.speedControl(this.pullSpeed - 0.7, grade, fresh);
      case "pull-through": {
        const other = ctx.riders.get(this.pullThroughOf!);
        return this.speedControl((other?.speed ?? state.speed) + 1.0, grade, fresh);
      }
      case "attack":
        return this.ftp * 1.3;
      case "sprint":
        return this.ftp * (2 + 0.9 * (p.sprint ?? 0.4));
      case "recover":
        return cruise * 0.55;
      case "solo":
      default:
        if (now >= this.nextLaneCheckAt) {
          this.nextLaneCheckAt = now + 1500 + this.rng() * 1500;
          this.chooseLane(ctx);
        }
        return coasting ? cruise * 0.25 : cruise * (1 + this.surge);
    }
  }

  private decide(
    ctx: SimulationContext,
    pel: Peloton,
    wheel: RiderState | null,
    wheelGap: number,
    cruise: number,
    gradeAhead: number,
    wFrac: number
  ) {
    const { personality: p, state } = this;
    const now = ctx.time;

    if (this.intent === "follow" && wheel) {
      const wheelIsBot = pel.isBot(wheel.id);
      // Sat behind a rider who's been on the front a while → come through.
      if (!wheelIsBot && wheelGap < 4 && pel.positionInGroup(wheel.id) === 0 && gradeAhead < 6) {
        this.wheelFrontFor += 1000;
        if (this.wheelFrontFor > this.pullThroughAfter && wFrac > 0.4) {
          this.wheelFrontFor = 0;
          this.pullThroughAfter = 12000 + this.rng() * 15000;
          this.pullThroughOf = wheel.id;
          this.setIntent("pull-through", now + 15000);
          this.targetLateral = clamp(wheel.lateral + (wheel.lateral > 0.3 ? -1.3 : 1.3), -ROAD_LIMIT, ROAD_LIMIT);
          return;
        }
      } else {
        this.wheelFrontFor = 0;
      }

      // Stuck behind a much slower bot → get bored and ride our own pace.
      if (wheelIsBot && gradeAhead > -1 && state.power < cruise * 0.6) {
        this.boredFor += 1000;
        if (this.boredFor > 12000) {
          this.boredFor = 0;
          this.ignoreWheelsUntil = now + 30000;
          this.setIntent("solo");
          this.targetLateral = this.sideStep(1.2);
          return;
        }
      } else {
        this.boredFor = Math.max(0, this.boredFor - 1000);
      }
    }

    // KOM attacks from inside a group.
    const keen = p.attack ?? 0;
    this.groupedFor = pel.groupSize(state.id) >= 3 ? this.groupedFor + 1000 : 0;
    if (
      keen > 0 &&
      (this.intent === "follow" || this.intent === "pull") &&
      pel.onKom(routePos(state), 150, 300, state.routeId) &&
      gradeAhead > 3 &&
      wFrac > 0.85 &&
      this.groupedFor >= 15000 &&
      now - pel.lastAttackAt > 60000 &&
      now - this.lastAttackAt > 150000 &&
      this.rng() < 0.01 + 0.05 * keen
    ) {
      this.lastAttackAt = now;
      pel.lastAttackAt = now;
      this.setIntent("attack", now + 20000 + this.rng() * 20000);
      this.targetLateral = this.sideStep(1.2);
      pel.emit({ type: "attack", riderId: state.id });
    }
  }

  /**
   * Two-way road etiquette: with riders coming the other way nearby, hold a
   * line right of centre (they do the same on their side), so oncoming
   * bunches pass each other instead of through each other.
   */
  private keepToOwnSide(ctx: SimulationContext) {
    const { state } = this;
    if (ctx.oncomingGap && ctx.time >= this.nextOncomingCheckAt) {
      this.nextOncomingCheckAt = ctx.time + 400;
      let near = false;
      for (const other of ctx.riders.values()) {
        if (other.routeId === state.routeId) continue;
        const gap = ctx.oncomingGap(state, other);
        if (gap !== null && gap > -15 && gap < ONCOMING_RANGE) {
          near = true;
          break;
        }
      }
      this.keepRight = near;
    }
    if (this.keepRight) this.targetLateral = clamp(this.targetLateral, KEEP_RIGHT, ROAD_LIMIT);
  }

  /** A lateral `amount` m towards whichever side of us has more road. */
  private sideStep(amount: number) {
    const dir = this.state.lateral > 0.3 ? -1 : 1;
    return clamp(this.state.lateral + dir * amount, -ROAD_LIMIT, ROAD_LIMIT);
  }

  /** Move out to overtake slower riders directly ahead, drift back otherwise. */
  private chooseLane(ctx: SimulationContext) {
    const { state } = this;
    let blocked = false;
    const L = ctx.routeOf(state.routeId).length;
    const pos = routePos(state);
    for (const other of ctx.riders.values()) {
      if (other.id === state.id || other.routeId !== state.routeId) continue;
      const gap = loopDelta(pos, routePos(other), L);
      if (gap > 0 && gap < 6 && Math.abs(other.lateral - this.targetLateral) < 0.9 && other.speed < state.speed - 0.2) {
        blocked = true;
        break;
      }
    }
    if (blocked) {
      const dir = this.targetLateral > 0 ? -1 : 1;
      this.targetLateral = clamp(this.targetLateral + dir * 1.1, -ROAD_LIMIT, ROAD_LIMIT);
    } else if (this.rng() < 0.15) {
      this.targetLateral = clamp(this.targetLateral + (this.rng() - 0.5) * 1.2, -ROAD_LIMIT, ROAD_LIMIT);
    }
  }
}

type Snapshot = { receivedAt: number; state: RiderState };

/**
 * A rider controlled by another client. Snapshots arrive irregularly over
 * the network; we render slightly in the past and interpolate between them,
 * falling back to short dead-reckoning when packets are late.
 */
export class RemoteRiderController implements RiderController {
  readonly state: RiderState;
  private buffer: Snapshot[] = [];

  static INTERPOLATION_DELAY = 350; // ms
  static MAX_EXTRAPOLATION = 1000; // ms

  constructor(readonly profile: RiderProfile, routeId: string) {
    this.state = createRiderState(profile.id, routeId);
  }

  get lastHeardAt() {
    return this.buffer.length ? this.buffer[this.buffer.length - 1].receivedAt : -Infinity;
  }

  push(state: RiderState, receivedAt: number) {
    const last = this.buffer[this.buffer.length - 1];
    if (last && state.time <= last.state.time) return; // out of order / duplicate
    this.buffer.push({ receivedAt, state: { ...state } });
    if (this.buffer.length > 30) this.buffer.shift();
    if (this.buffer.length === 1) Object.assign(this.state, state);
  }

  update(_dt: number, ctx: SimulationContext) {
    this.sampleAt(ctx.time - RemoteRiderController.INTERPOLATION_DELAY);
  }

  sampleAt(renderTime: number) {
    const { buffer, state } = this;
    if (!buffer.length) return;
    while (buffer.length >= 2 && buffer[1].receivedAt <= renderTime) buffer.shift();

    const a = buffer[0];
    const b = buffer[1];
    if (b && renderTime >= a.receivedAt) {
      const t = clamp((renderTime - a.receivedAt) / (b.receivedAt - a.receivedAt || 1), 0, 1);
      const lerp = (x: number, y: number) => x + (y - x) * t;
      // Route switches (U-turns) apply when the newer snapshot takes over.
      state.routeId = a.state.routeId;
      state.routeOffset = a.state.routeOffset;
      state.distance = lerp(a.state.distance, b.state.distance);
      state.lateral = lerp(a.state.lateral, b.state.lateral);
      state.speed = lerp(a.state.speed, b.state.speed);
      state.power = b.state.power;
      state.cadence = b.state.cadence;
      state.heartRate = b.state.heartRate;
      state.draft = lerp(a.state.draft, b.state.draft);
    } else {
      // Only one snapshot (or render time before it): dead-reckon.
      const ahead = clamp(renderTime - a.receivedAt, 0, RemoteRiderController.MAX_EXTRAPOLATION) / 1000;
      Object.assign(state, a.state);
      state.distance = a.state.distance + a.state.speed * ahead;
    }
    state.crank = (state.crank + 0.02 * state.cadence) % (Math.PI * 2);
    state.time = renderTime;
  }
}
