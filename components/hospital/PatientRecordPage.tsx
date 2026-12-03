"use client";

import { userErrorMessage } from "@/shared/lib/http/user-error";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import DashboardNavbar from "@/components/dashboard/DashboardNavbar";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import { useMe } from "@/shared/hooks/auth.hooks";
import { canAccessHospitalResource } from "@/shared/lib/auth/module-access";
import { useSidebar } from "@/contexts/SidebarContext";
import { api } from "@/shared/lib/http/api";
import { hospitalText } from "@/shared/config/hospital-i18n";
import { PatientRecordHeader } from "@/components/hospital/patient-record/PatientRecordHeader";
import { PatientRecordSummary } from "@/components/hospital/patient-record/PatientRecordSummary";
import { PatientRecordTable } from "@/components/hospital/patient-record/PatientRecordTable";
import { normalizeRows, patientFullName, patientPhotoUrl } from "@/components/hospital/patient-record/helpers";
import { patientRecordSections } from "@/components/hospital/patient-record/sections";
import type { PatientRecordSectionKey } from "@/components/hospital/patient-record/types";

const patientRelatedEndpoints = {
  appointments: ["/appointments", "appointments", "appointments"],
  consultations: ["/consultations", "consultations", "consultations"],
  prescriptions: ["/prescriptions", "consultations", "prescriptions"],
  admissions: ["/admissions", "admissions", "admissions"],
  lab: ["/laboratory/orders", "laboratory", "orders"],
  imaging: ["/imaging/orders", "imaging", "orders"],
  documents: ["/emr/documents", "emr", "documents"],
  billing: ["/billing/invoices", "billing", "invoices"],
} as const;

type RelatedSection = keyof typeof patientRelatedEndpoints;

export default function PatientRecordPage() {
  const params = useParams<{ locale: string; id: string }>();
  const { isCollapsed } = useSidebar();
  const { data: user, isLoading: userLoading } = useMe();
  const locale = params.locale || "fr";
  const [active, setActive] = useState<PatientRecordSectionKey>("summary");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<Record<string, any>>({});

  const availableSections = useMemo(() => (Object.keys(patientRelatedEndpoints) as RelatedSection[])
    .filter((key) => {
      const [, module, resource] = patientRelatedEndpoints[key];
      return canAccessHospitalResource(user, module, resource);
    }), [user]);

  useEffect(() => {
    if (userLoading) return;
    const controller = new AbortController();
    setLoading(true);
    setData({});
    setError("");
    setActive("summary");
    void loadPatientRecord(params.id, availableSections, controller.signal)
      .then((record) => { if (!controller.signal.aborted) setData(record); })
      .catch((err) => { if (!controller.signal.aborted) setError(readPatientRecordError(err, locale)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [availableSections, locale, params.id, userLoading]);

  const patient = data.patient;
  const fullName = patientFullName(patient);
  const photoUrl = patientPhotoUrl(patient);
  const sections = patientRecordSections.filter(({ key }) => key === "summary" || availableSections.includes(key))
    .map((section) => ({ ...section, label: hospitalText(section.label, locale) }));

  return (
    <div className="min-h-screen bg-muted/55">
      <DashboardSidebar />
      <div className={`transition-all duration-300 ${isCollapsed ? "lg:ml-[var(--workspace-sidebar-collapsed)]" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
        <DashboardNavbar />
        <main className="p-5 lg:p-8">
          <PatientRecordHeader locale={locale} fullName={fullName} medicalRecordNumber={patient?.medicalRecordNumber} photoUrl={photoUrl} />
          {error && <div className="mb-6 border border-rose-200 bg-card p-4 text-sm font-bold text-rose-700">{String(error)}</div>}
          {loading ? (
            <div className="border border-border bg-card p-16 text-center text-muted-foreground">
              <Loader2 className="mx-auto mb-3 size-6 animate-spin" />
              {locale === "en" ? "Loading record..." : "Chargement du dossier..."}
            </div>
          ) : patient ? (
            <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
              <PatientRecordNavigation active={active} sections={sections} locale={locale} fullName={fullName} phone={patient?.phone} photoUrl={photoUrl} onChange={setActive} />
              <section className="rounded-lg border border-border bg-card p-6">
                {active === "summary" ? (
                  <PatientRecordSummary patient={patient} data={data} locale={locale} />
                ) : (
                  <PatientRecordTable title={sections.find((section) => section.key === active)?.label || ""} rows={data[active] ?? []} unavailable={data[active] === null} billing={active === "billing"} locale={locale} />
                )}
              </section>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}

function PatientRecordNavigation({ active, sections, locale, fullName, phone, photoUrl, onChange }: { active: PatientRecordSectionKey; sections: typeof patientRecordSections; locale: string; fullName: string; phone?: string; photoUrl?: string; onChange: (section: PatientRecordSectionKey) => void }) {
  const initials = fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "PT";
  return (
    <aside className="border border-border bg-card">
      <div className="flex flex-col items-center border-b border-border p-6 text-center">
        {photoUrl ? (
          <img src={photoUrl} alt={fullName} className="mb-5 h-32 w-32 rounded-full border border-border bg-slate-100 object-cover" />
        ) : (
          <div className="mb-5 grid h-32 w-32 place-items-center rounded-full border border-border bg-blue-50 text-2xl font-black text-blue-800">{initials}</div>
        )}
        <h2 className="mt-2 text-2xl font-black text-slate-950">{fullName}</h2>
        <p className="mt-2 text-base font-semibold text-muted-foreground">{phone || (locale === "en" ? "Phone not provided" : "Téléphone non renseigné")}</p>
      </div>
      <nav className="p-3">
        {sections.map((section) => {
          const Icon = section.icon;
          return (
            <button key={section.key} onClick={() => onChange(section.key)} className={`mb-1 flex w-full items-center gap-3 border-l-4 px-4 py-3 text-left text-sm font-black ${active === section.key ? "border-blue-700 bg-blue-50 text-blue-800" : "border-transparent text-slate-700 hover:bg-slate-50"}`}>
              <Icon className="size-5" />
              {section.label}
            </button>
          );
        })}
      </nav>
    </aside>
  );
}

async function loadPatientRecord(patientId: string, sections: RelatedSection[], signal: AbortSignal) {
  const patient = await api.get(`/patients/${patientId}`, { signal });
  const entries = await Promise.all(sections.map(async (key) => {
    try {
      const [endpoint] = patientRelatedEndpoints[key];
      const rows: any[] = [];
      const limit = 100;
      for (let page = 1; !signal.aborted; page += 1) {
        const { data } = await api.get(endpoint, { params: { patientId, page, limit }, signal });
        const items = normalizeRows(data);
        rows.push(...items.filter((row) => (row.patientId ?? row.patient_id) === patientId));
        if (items.length < limit || (Number.isFinite(data?.meta?.pages) && page >= data.meta.pages)) break;
      }
      return [key, rows];
    } catch {
      return [key, null];
    }
  }));
  return { patient: patient.data, ...Object.fromEntries(entries) };
}

function readPatientRecordError(err: any, locale: string) {
  return userErrorMessage(err, { locale, fallback: locale === "en" ? "Patient record unavailable." : "Dossier patient indisponible." });
}
