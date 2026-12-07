import { notFound } from "next/navigation";
import FaunaDev from "./FaunaDev";

/** Dev-only: animated close-ups of every fauna species. */
export default function FaunaPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <FaunaDev />;
}
