import { notFound } from "next/navigation";
import { EmbeddedPatientRecord } from "@/components/hospital/PatientRecordPage";

export const dynamic = "force-dynamic";

export default function Page() {
  if (!process.env.DOCLYN_DESKTOP_RUNTIME_PROOF) notFound();
  return <EmbeddedPatientRecord />;
}
