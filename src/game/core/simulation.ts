import type { RiderController, SimulationContext } from "./controllers";
import type { Route } from "./route";
import type { RiderId, RiderState } from "./types";

export const FIXED_DT = 1 / 60;
const MAX_FRAME = 0.25;

/**
 * Fixed-timestep simulation of every rider on a route. Rendering reads
 * `controller.state` between steps; physics never depends on frame rate.
 */
export class RideSimulation {
  readonly controllers = new Map<RiderId, RiderController>();
  /** Simulation clock in ms */
  time = 0;
  private accumulator = 0;
  private stateView = new Map<RiderId, RiderState>();
  private ctx: SimulationContext;

  /**
   * `route` is the default route; `routes` resolves any other route id riders
   * may be on (unknown ids fall back to the default). `oncomingGap` lets bots
   * see riders coming the other way on shared roads.
   */
  constructor(
    readonly route: Route,
    routes?: (id: string) => Route | undefined,
    oncomingGap?: SimulationContext["oncomingGap"]
  ) {
    const routeOf = (id: string) => (id === route.id ? route : (routes?.(id) ?? route));
    this.ctx = { route, routeOf, oncomingGap, time: 0, riders: this.stateView };
  }

  routeOf(id: string): Route {
    return this.ctx.routeOf(id);
  }

  add(controller: RiderController) {
    this.controllers.set(controller.profile.id, controller);
    this.stateView.set(controller.profile.id, controller.state);
  }

  remove(id: RiderId) {
    this.controllers.delete(id);
    this.stateView.delete(id);
  }

  get riders(): ReadonlyMap<RiderId, RiderState> {
    return this.stateView;
  }

  /**
   * Advance by real elapsed seconds in steps of at most FIXED_DT. The final
   * partial step keeps motion smooth on high refresh-rate displays.
   */
  advance(seconds: number) {
    this.accumulator += Math.min(seconds, MAX_FRAME);
    while (this.accumulator >= FIXED_DT) {
      this.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }
    if (this.accumulator > 1e-4) {
      this.step(this.accumulator);
      this.accumulator = 0;
    }
  }

  step(dt: number) {
    this.time += dt * 1000;
    this.ctx.time = this.time;
    for (const controller of this.controllers.values()) {
      controller.update(dt, this.ctx);
    }
  }
}
