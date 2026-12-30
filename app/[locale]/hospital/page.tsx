import { redirect } from "next/navigation";
export default async function HospitalPage({ params }: { params: Promise<{ locale: string }> }) {
  const resolved = await params;
  redirect(`/${resolved.locale}/overview`);
}
