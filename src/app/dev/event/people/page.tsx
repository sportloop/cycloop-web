import { notFound } from "next/navigation";
import PeopleDev from "./PeopleDev";

/** Dev-only: spectator lineup (detailed + far LOD, superfans). `?e=<0..1.3>` pins excitement. */
export default function PeopleDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <PeopleDev />;
}
