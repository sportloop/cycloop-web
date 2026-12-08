import { notFound } from "next/navigation";
import SignageDev from "./SignageDev";

/** Dev-only: road signage + segment furniture on a fake little road network. `?v=<preset>` or `?view=x,y,z,yaw,pitch`. */
export default function SignageDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <SignageDev />;
}
