/**
 * Cycling physics. Speed is derived purely from rider power output, total
 * mass, aerodynamic drag, rolling resistance and road gradient — the same
 * model used by modern virtual cycling platforms.
 *
 * Kept free of any rendering/framework dependencies so it can run unchanged
 * on a server for multiplayer validation.
 */

export const GRAVITY = 9.80665;

export type BodyProfile = {
  /** Rider mass in kg */
  weight: number;
  /** Rider height in cm */
  height: number;
};

export type PhysicsParams = {
  /** Combined rider + bike mass, kg */
  mass: number;
  /** Drag coefficient × frontal area, m² */
  cda: number;
  /** Coefficient of rolling resistance */
  crr: number;
  /** Air density, kg/m³ */
  airDensity: number;
  /** Fraction of power lost in the drivetrain */
  drivetrainLoss: number;
};

export const BIKE_MASS = 8;
export const DEFAULT_CRR = 0.004;
export const AIR_DENSITY = 1.225;
export const DRIVETRAIN_LOSS = 0.025;
/** Equivalent mass of rotating wheels, adds to inertia but not to gravity. */
const WHEEL_INERTIA_MASS = 1.2;
/** Riders don't pedal backwards: hard cap on speed sanity. */
const MAX_SPEED = 33; // ~120 km/h

/**
 * Frontal area estimate from rider anthropometrics (Bassett et al. 1999),
 * multiplied by a drag coefficient for a road position on the hoods.
 * Heavier/taller riders get more drag, but less per kg — so they are faster
 * on the flat and slower uphill, just like real life.
 */
export function estimateCdA({ weight, height }: BodyProfile): number {
  const h = height / 100;
  const frontalArea = 0.0293 * h ** 0.725 * weight ** 0.425 + 0.0604;
  return 0.95 * frontalArea;
}

export function createPhysicsParams(
  body: BodyProfile,
  overrides: Partial<PhysicsParams> = {}
): PhysicsParams {
  return {
    mass: body.weight + BIKE_MASS,
    cda: estimateCdA(body),
    crr: DEFAULT_CRR,
    airDensity: AIR_DENSITY,
    drivetrainLoss: DRIVETRAIN_LOSS,
    ...overrides,
  };
}

/**
 * Total resistive force (N) acting against the rider.
 * @param grade rise/run, e.g. 0.05 for 5%
 * @param draft fraction of aero drag removed by drafting, 0..1
 */
export function resistiveForce(
  speed: number,
  grade: number,
  p: PhysicsParams,
  draft = 0
): number {
  const theta = Math.atan(grade);
  const gravity = p.mass * GRAVITY * Math.sin(theta);
  const rolling = p.mass * GRAVITY * Math.cos(theta) * p.crr;
  const aero = 0.5 * p.airDensity * p.cda * (1 - draft) * speed * speed;
  return gravity + rolling + aero;
}

/** Power (W) required to hold a steady `speed` (m/s). */
export function powerForSpeed(
  speed: number,
  grade: number,
  p: PhysicsParams,
  draft = 0
): number {
  return (resistiveForce(speed, grade, p, draft) * speed) / (1 - p.drivetrainLoss);
}

/** Steady-state speed (m/s) for a constant power output. */
export function speedForPower(
  power: number,
  grade: number,
  p: PhysicsParams,
  draft = 0
): number {
  let lo = 0;
  let hi = MAX_SPEED;
  if (powerForSpeed(hi, grade, p, draft) < power) return hi;
  for (let i = 0; i < 50; i += 1) {
    const mid = (lo + hi) / 2;
    if (powerForSpeed(mid, grade, p, draft) > power) hi = mid;
    else lo = mid;
  }
  // On steep descents even 0 W can exceed rolling losses — find terminal speed.
  return (lo + hi) / 2;
}

/**
 * Integrate speed forward by `dt` seconds using the work–energy theorem:
 *   ΔKE = (P_wheel − F_resist · v) · dt
 * Working in energy rather than force (F = P / v) avoids the singularity at
 * v = 0 without needing a minimum-speed hack — so a rider putting out any
 * power on any gradient always gets moving and settles at the true
 * steady-state speed, however slow (e.g. ~2 km/h for 110 W / 115 kg at 14%).
 * Inertia still matters: you carry momentum into a climb.
 */
export function stepSpeed(
  speed: number,
  power: number,
  grade: number,
  dt: number,
  p: PhysicsParams,
  draft = 0
): number {
  const inertialMass = p.mass + WHEEL_INERTIA_MASS;
  const wheelPower = Math.max(0, power) * (1 - p.drivetrainLoss);
  // Midpoint estimate of resistance over the step keeps this stable at 60 Hz.
  const kinetic = 0.5 * inertialMass * speed * speed;
  const first = kinetic + (wheelPower - resistiveForce(speed, grade, p, draft) * speed) * dt;
  const mid = Math.sqrt(Math.max(0, (2 * first) / inertialMass) + speed * speed) / Math.SQRT2;
  const energy = kinetic + (wheelPower - resistiveForce(mid, grade, p, draft) * mid) * dt;
  if (energy <= 0) return 0;
  const next = Math.sqrt((2 * energy) / inertialMass);
  return next > MAX_SPEED ? MAX_SPEED : next;
}
