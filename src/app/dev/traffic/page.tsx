import { notFound } from "next/navigation";
import TrafficDev from "./TrafficDev";

/** Dev-only: the traffic area (junction, live traffic, ferry, tractor, balloons) in isolation. */
export default function TrafficDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TrafficDev />;
}
