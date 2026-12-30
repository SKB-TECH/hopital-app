import { notFound } from "next/navigation";
import { EmbeddedPatientDirectory } from "@/components/hospital/EmbeddedPatientDirectory";

export const dynamic = "force-dynamic";

export default function Page() {
  if (!process.env.DOCLYN_DESKTOP_RUNTIME_PROOF) notFound();
  return <EmbeddedPatientDirectory />;
}
