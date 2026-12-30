import { notFound } from "next/navigation";
import { EmbeddedConsultationQueue } from "@/components/hospital/EmbeddedConsultationQueue";

export const dynamic = "force-dynamic";

export default function Page() {
  if (!process.env.DOCLYN_DESKTOP_RUNTIME_PROOF) notFound();
  return <EmbeddedConsultationQueue />;
}
