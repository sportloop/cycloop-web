import { notFound } from "next/navigation";
import VehiclesDev from "./VehiclesDev";

/** Dev-only: the shared vehicle line-up (render/props/cars.ts) and the Hollowpine forwarder. */
export default function VehiclesDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <VehiclesDev />;
}
