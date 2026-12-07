import { uid } from "uid";
import type { Workout, Point } from "@/machines/types";

/**
 * Creates a ramp test workout.
 * Designed to be used with FTP set to 100 so percentage targets equal watts directly.
 *
 * Protocol:
 * - 5 min warmup at 50W
 * - 26 x 1 min steps: 100W → 600W (increasing by 20W)
 * - 5 min cooldown at 40W
 */
export function createRampTestWorkout(): Workout {
  const intervalsById: Workout["intervalsById"] = {};
  const intervalIds: string[] = [];
  const instructions: Workout["instructions"] = [];

  function addInterval(durationMs: number, power: number) {
    const id = uid();
    intervalsById[id] = { id, duration: durationMs, targets: { power: [power, power] } };
    intervalIds.push(id);
    return id;
  }

  // Warmup: 5 minutes at 50W
  addInterval(5 * 60 * 1000, 50);

  // 26 x 1-min steps: 100W → 600W
  let runningTime = 5 * 60 * 1000;
  for (let i = 0; i < 26; i++) {
    const watts = 100 + i * 20;
    addInterval(60 * 1000, watts);

    if (i === 0) {
      instructions.push({
        id: uid(),
        text: "Ramp test starting — hold each step for 1 minute",
        startAt: runningTime,
        duration: 8000,
      });
    } else if (watts === 200) {
      instructions.push({
        id: uid(),
        text: "200W — stay smooth",
        startAt: runningTime,
        duration: 5000,
      });
    } else if (watts === 300) {
      instructions.push({
        id: uid(),
        text: "300W — keep pushing!",
        startAt: runningTime,
        duration: 5000,
      });
    } else if (watts === 400) {
      instructions.push({
        id: uid(),
        text: "400W — dig deep!",
        startAt: runningTime,
        duration: 5000,
      });
    }

    runningTime += 60 * 1000;
  }

  // Cooldown: 5 minutes at 40W
  addInterval(5 * 60 * 1000, 40);

  instructions.push({
    id: uid(),
    text: "Warmup — easy spinning",
    startAt: 0,
    duration: 8000,
  });

  return {
    name: "FTP Ramp Test",
    intervalsById,
    intervalIds,
    instructions,
  };
}

/**
 * Scans recorded points and finds the best 1-minute rolling average power.
 * Returns FTP = 75% of that value.
 */
export function calculateFtpFromRampTest(points: Point[]): number {
  if (points.length === 0) return 0;

  const WINDOW_MS = 60_000;
  let bestAvg = 0;

  for (let i = 0; i < points.length; i++) {
    const windowEnd = points[i].elapsedTime;
    const windowStart = windowEnd - WINDOW_MS;

    // Collect points within the 1-minute window ending at this point
    let sum = 0;
    let count = 0;
    for (let j = i; j >= 0; j--) {
      if (points[j].elapsedTime < windowStart) break;
      sum += points[j].power;
      count++;
    }

    if (count > 0) {
      const avg = sum / count;
      if (avg > bestAvg) bestAvg = avg;
    }
  }

  return Math.round(bestAvg * 0.75);
}
