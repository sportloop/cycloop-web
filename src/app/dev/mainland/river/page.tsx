import { notFound } from "next/navigation";
import RiverDev from "./RiverDev";

/** Dev-only: the mainland river-valley kit (river, bridges, towpath + locks, watermill + weir) in a fabricated valley. */
export default function RiverDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <RiverDev />;
}
