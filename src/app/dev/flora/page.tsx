import { notFound } from "next/navigation";
import FloraShowcase from "./FloraShowcase";

/** Dev-only: every vegetation species, swaying in the wind, for art review. */
export default function FloraPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <FloraShowcase />;
}
