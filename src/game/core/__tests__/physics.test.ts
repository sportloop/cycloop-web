import { createPhysicsParams, powerForSpeed, speedForPower, stepSpeed } from "../physics";

const rider = (weight: number, height = 178) => createPhysicsParams({ weight, height });

describe("physics", () => {
  it("200 W on the flat is a realistic ~30-34 km/h for a 75 kg rider", () => {
    const v = speedForPower(200, 0, rider(75)) * 3.6;
    expect(v).toBeGreaterThan(29);
    expect(v).toBeLessThan(34.5);
  });

  it("power and speed solvers are inverses", () => {
    const p = rider(70);
    const v = speedForPower(250, 0.04, p);
    expect(powerForSpeed(v, 0.04, p)).toBeCloseTo(250, 1);
  });

  it("lighter riders climb much faster at equal watts", () => {
    const light = speedForPower(250, 0.08, rider(60, 170));
    const heavy = speedForPower(250, 0.08, rider(90, 188));
    expect(light).toBeGreaterThan(heavy * 1.3);
  });

  it("heavier riders descend faster", () => {
    const light = speedForPower(0, -0.06, rider(60, 170));
    const heavy = speedForPower(0, -0.06, rider(90, 188));
    expect(heavy).toBeGreaterThan(light);
  });

  it("drafting increases speed for the same power", () => {
    const p = rider(75);
    expect(speedForPower(200, 0, p, 0.3)).toBeGreaterThan(speedForPower(200, 0, p) * 1.08);
  });

  it("integration converges to the steady-state speed with inertia", () => {
    const p = rider(75);
    let v = 0;
    let t = 0;
    while (t < 120) {
      v = stepSpeed(v, 200, 0, 1 / 60, p);
      t += 1 / 60;
    }
    expect(v).toBeCloseTo(speedForPower(200, 0, p), 1);
  });

  it("never rolls backwards on a climb with no power", () => {
    let v = 2;
    for (let i = 0; i < 600; i += 1) v = stepSpeed(v, 0, 0.1, 1 / 60, rider(75));
    expect(v).toBe(0);
  });

  it("crawls up steep climbs at low power instead of stalling (110 W, 115 kg, 13.8%)", () => {
    const p = rider(115);
    const steady = speedForPower(110, 0.138, p);
    expect(steady * 3.6).toBeGreaterThan(2);
    expect(steady * 3.6).toBeLessThan(2.6);
    // From a standstill and from cruising speed, integration must converge on it.
    for (const start of [0, 5]) {
      let v = start;
      for (let i = 0; i < 60 * 60; i += 1) v = stepSpeed(v, 110, 0.138, 1 / 60, p);
      expect(v).toBeCloseTo(steady, 2);
    }
  });

  it("any positive power eventually moves the rider", () => {
    let v = 0;
    for (let i = 0; i < 60 * 30; i += 1) v = stepSpeed(v, 40, 0.14, 1 / 60, rider(120));
    expect(v).toBeGreaterThan(0.1);
  });
});
