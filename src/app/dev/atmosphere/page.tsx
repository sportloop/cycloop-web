import { notFound } from "next/navigation";
import AtmosphereLab from "./AtmosphereLab";

/** Dev-only: time of day, weather and post-processing (ink outlines) lab. */
export default function AtmospherePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <AtmosphereLab />;
}
