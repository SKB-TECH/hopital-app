import { notFound } from "next/navigation";
import HospitalResourceConsole from "@/components/hospital/HospitalResourceConsole";

export default async function HospitalModulePage({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  if (module.toLowerCase() === "pharmacy") notFound();
  return <HospitalResourceConsole />;
}
