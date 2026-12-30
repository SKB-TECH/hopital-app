import { notFound } from "next/navigation";
import { EmbeddedResourceLists } from "@/components/hospital/EmbeddedResourceLists";

export const dynamic = "force-dynamic";

export default function Page() {
  if (!process.env.DOCLYN_DESKTOP_RUNTIME_PROOF) notFound();
  return <EmbeddedResourceLists />;
}
