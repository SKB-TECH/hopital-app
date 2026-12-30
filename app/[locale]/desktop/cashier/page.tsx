import { notFound } from "next/navigation";
import { EmbeddedCashier } from "@/components/hospital/EmbeddedCashier";

export const dynamic = "force-dynamic";

export default function Page() {
  if (!process.env.DOCLYN_DESKTOP_RUNTIME_PROOF) notFound();
  return <EmbeddedCashier />;
}
