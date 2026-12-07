import { notFound } from "next/navigation";
import EventDev from "./EventDev";

/** Dev-only: race-day dressing (crowds, superfans, barriers, arches, ads). Spectator close-ups: `/dev/event/people`. */
export default function EventDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <EventDev />;
}
