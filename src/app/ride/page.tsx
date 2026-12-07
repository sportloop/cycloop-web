import fs from "fs";
import path from "path";
import type { Metadata } from "next";

import { woToWorkout } from "@/modules/workout/parser";
import { selectStats } from "@/machines/workoutEditor";
import RideClient from "./RideClient";

export const metadata: Metadata = {
  title: "Ride Cycloop Island",
  description:
    "Ride a 3D island loop with your smart trainer: gradient-following resistance, power-to-weight physics, drafting, KOM segments and structured workouts.",
};

export default function RidePage() {
  const workoutsDir = path.join(process.cwd(), "workouts");
  const workouts = fs
    .readdirSync(workoutsDir)
    .filter((f) => f.endsWith(".wo"))
    .map((file) => {
      const workout = woToWorkout(fs.readFileSync(path.join(workoutsDir, file), "utf-8"));
      return { id: file, workout, duration: selectStats(workout).duration };
    })
    .sort((a, b) => a.duration - b.duration);

  return <RideClient workouts={workouts} />;
}
