import { notFound } from "next/navigation";
import Showcase from "./Showcase";

/** Dev-only: renders every bike and prop for art review. */
export default function ShowcasePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Showcase />;
}
