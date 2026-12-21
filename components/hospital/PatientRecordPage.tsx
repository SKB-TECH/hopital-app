"use client";

import { userErrorMessage } from "@/shared/lib/http/user-error";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2, Phone } from "lucide-react";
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
      <div className={`transition-[margin] duration-300 ease-out ${isCollapsed ? "lg:ml-0" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
        <DashboardNavbar />
        <main className="mx-auto max-w-[1680px] p-4 sm:p-5 lg:p-8">
          <PatientRecordHeader locale={locale} fullName={fullName} medicalRecordNumber={patient?.medicalRecordNumber} photoUrl={photoUrl} />
          {error && <div className="mb-6 border border-rose-200 bg-card p-4 text-sm font-bold text-rose-700">{String(error)}</div>}
          {loading ? (
            <div className="border border-border bg-card p-16 text-center text-muted-foreground">
              <Loader2 className="mx-auto mb-3 size-6 animate-spin" />
              {locale === "en" ? "Loading record..." : "Chargement du dossier..."}
            </div>
          ) : patient ? (
            <div className="grid items-start gap-6 xl:grid-cols-[300px_minmax(0,1fr)]">
              <PatientRecordNavigation active={active} sections={sections} data={data} locale={locale} fullName={fullName} phone={patient?.phone} photoUrl={photoUrl} onChange={setActive} />
              <section className="min-w-0 border border-border bg-card p-5 sm:p-6 lg:p-7">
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

function PatientRecordNavigation({ active, sections, data, locale, fullName, phone, photoUrl, onChange }: { active: PatientRecordSectionKey; sections: typeof patientRecordSections; data: Record<string, any>; locale: string; fullName: string; phone?: string; photoUrl?: string; onChange: (section: PatientRecordSectionKey) => void }) {
  const initials = fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "PT";
  return (
    <aside className="overflow-hidden border border-border bg-card xl:sticky xl:top-[calc(var(--workspace-header-height)+1.5rem)]">
      <div className="flex flex-col items-center border-b border-border bg-slate-50 p-6 text-center">
        {photoUrl ? (
          <img src={photoUrl} alt={fullName} className="mb-4 h-24 w-24 border border-border bg-slate-100 object-cover" />
        ) : (
          <div className="mb-4 grid h-24 w-24 place-items-center border border-border bg-white text-2xl font-black text-slate-700">{initials}</div>
        )}
        <h2 className="text-xl font-black text-slate-950">{fullName}</h2>
        <p className="mt-2 inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground"><Phone className="size-4" />{phone || (locale === "en" ? "Phone not provided" : "Téléphone non renseigné")}</p>
        <p className="mt-3 border-t border-slate-200 pt-3 text-xs font-semibold text-muted-foreground">{locale === "en" ? "Confidential medical record" : "Dossier médical confidentiel"}</p>
      </div>
      <nav className="grid gap-1 p-3 sm:grid-cols-2 xl:grid-cols-1">
        {sections.map((section) => {
          const Icon = section.icon;
          return (
            <button key={section.key} onClick={() => onChange(section.key)} aria-current={active === section.key ? "page" : undefined} className={`group flex w-full items-center gap-3 border-l-4 px-3 py-2.5 text-left text-sm font-bold transition ${active === section.key ? "border-blue-700 bg-slate-100 text-slate-950" : "border-transparent text-slate-700 hover:bg-muted/60"}`}>
              <Icon className={`size-5 shrink-0 ${active === section.key ? "text-blue-700" : "text-slate-500"}`} />
              <span className="min-w-0 flex-1 truncate">{section.label}</span>
              {section.key !== "summary" && Array.isArray(data[section.key]) ? <span className="text-xs font-semibold text-muted-foreground">{data[section.key].length}</span> : null}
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
