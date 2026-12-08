import { notFound } from "next/navigation";
import PlateauDev from "./PlateauDev";

/**
 * Dev-only: plateau scenery kit (strade sector, village chain, airfield,
 * level crossing, stadium) on a fake rolling plateau.
 * `?site=strade|village|airfield|crossing|stadium&night=1&t=<hour>`
 */
export default function PlateauDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <PlateauDev />;
}
