import { notFound } from "next/navigation";
import CastleDev from "./CastleDev";

/** Dev-only: castle climb + market town kit review. /dev/mainland/castle?view=square&night=1 */
export default function CastleDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <CastleDev />;
}
