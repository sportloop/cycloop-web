import { notFound } from "next/navigation";
import RiderLab from "./RiderLab";

/** Dev-only: rider poses, gestures and kits side by side for art review. */
export default function RiderLabPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <RiderLab />;
}
