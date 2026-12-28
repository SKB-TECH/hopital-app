"use client";

import { userErrorMessage } from "@/shared/lib/http/user-error";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2, ContactRound, Stethoscope } from "lucide-react";
import DashboardNavbar from "@/components/dashboard/DashboardNavbar";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import { useMe } from "@/shared/hooks/auth.hooks";
import { canAccessHospitalResource } from "@/shared/lib/auth/module-access";
import { useSidebar } from "@/contexts/SidebarContext";
import { api } from "@/shared/lib/http/api";
import { hospitalText } from "@/shared/config/hospital-i18n";
import { PatientRecordHeader } from "@/components/hospital/patient-record/PatientRecordHeader";
import { PatientRecordSummary } from "@/components/hospital/patient-record/PatientRecordSummary";
import { PatientRecordContacts } from "@/components/hospital/patient-record/PatientRecordContacts";
import { findHospitalModule, HOSPITAL_SPECIALTY_KEYS } from "@/shared/config/hospital-modules";
import { PatientSpecialtyHistory } from "@/components/hospital/patient-record/PatientSpecialtyHistory";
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
  const [active, setActive] = useState<PatientRecordSectionKey>("contacts");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<Record<string, any>>({});

  const availableSections = useMemo(() => (Object.keys(patientRelatedEndpoints) as RelatedSection[])
    .filter((key) => {
      const [, module, resource] = patientRelatedEndpoints[key];
      return canAccessHospitalResource(user, module, resource);
    }), [user]);

  const specialties = useMemo(() => Array.from(HOSPITAL_SPECIALTY_KEYS)
    .filter((key) => canAccessHospitalResource(user, key, "encounters"))
    .map((key) => findHospitalModule(key)), [user]);

  useEffect(() => {
    if (userLoading) return;
    const controller = new AbortController();
    setLoading(true);
    setData({});
    setError("");
    setActive("contacts");
    void loadPatientRecord(params.id, availableSections, controller.signal)
      .then((record) => { if (!controller.signal.aborted) setData(record); })
      .catch((err) => { if (!controller.signal.aborted) setError(readPatientRecordError(err, locale)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [availableSections, locale, params.id, userLoading]);

  const patient = data.patient;
  const fullName = patientFullName(patient);
  const photoUrl = patientPhotoUrl(patient);
  const sections = patientRecordSections.filter(({ key }) => key === "summary" || (key !== "contacts" && key !== "specialties" && availableSections.includes(key)))
    .map((section) => ({ ...section, label: hospitalText(section.label, locale) }));
  if (specialties.length > 0) sections.push({ key: "specialties", label: "Spécialités", icon: Stethoscope });
  sections.unshift({ key: "contacts", label: locale === "en" ? "Contacts" : "Proches et contacts", icon: ContactRound });

  return (
    <div className="min-h-screen bg-muted/55">
      <DashboardSidebar />
      <div className={`transition-[margin] duration-300 ease-out ${isCollapsed ? "lg:ml-0" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
        <DashboardNavbar />
        <main className="mx-auto max-w-[1680px] p-4 sm:p-5 lg:p-8">
          <PatientRecordHeader locale={locale} fullName={fullName} patient={patient} data={data} photoUrl={photoUrl} />
          {error && <div className="mb-6 border border-rose-200 bg-card p-4 text-sm font-bold text-rose-700">{String(error)}</div>}
          {loading ? (
            <div className="border border-border bg-card p-16 text-center text-muted-foreground">
              <Loader2 className="mx-auto mb-3 size-6 animate-spin" />
              {locale === "en" ? "Loading record..." : "Chargement du dossier..."}
            </div>
          ) : patient ? (
            <div className="min-w-0 rounded-xl border border-border bg-card">
              <PatientRecordNavigation active={active} sections={sections} onChange={setActive} />
              <section className="min-w-0 p-5 sm:p-6">
                {active === "contacts" ? <PatientRecordContacts patient={patient} locale={locale} /> : active === "summary" ? (
                  <PatientRecordSummary patient={patient} data={data} locale={locale} onNavigate={setActive} />
                ) : active === "specialties" ? (
                  <PatientSpecialtyHistory key={params.id} patientId={params.id} locale={locale} specialties={specialties} />
                ) : (
                  <PatientRecordTable title={sections.find((section) => section.key === active)?.label || ""} rows={data[active] ?? []} unavailable={data[active] === null} billing={active === "billing"} imaging={active === "imaging"} locale={locale} />
                )}
              </section>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}

function PatientRecordNavigation({ active, sections, onChange }: { active: PatientRecordSectionKey; sections: typeof patientRecordSections; onChange: (section: PatientRecordSectionKey) => void }) {
  return (
    <nav aria-label="Sections du dossier patient" className="flex items-stretch gap-2 overflow-x-auto border-b px-3 sm:px-5">
      {sections.map(({ key, label, icon: Icon }) => (
        <button type="button" key={key} onClick={() => onChange(key)} aria-current={active === key ? "page" : undefined}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-3.5 text-sm font-medium ${active === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
          <Icon className="size-4" />{label}
        </button>
      ))}
    </nav>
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
