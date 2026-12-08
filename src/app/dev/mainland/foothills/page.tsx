import { notFound } from "next/navigation";
import FoothillsDev from "./FoothillsDev";

/** Dev-only: the foothills scenery kit on a fabricated hillside. */
export default function FoothillsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <FoothillsDev />;
}
