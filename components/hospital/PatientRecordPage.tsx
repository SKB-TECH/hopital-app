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

type LocalPatientStay = { admittedAt?: string; facilityName?: string; wardName?: string; roomNumber?: string; bedCode?: string };
type LocalPatientRecord = {
  identity: { id: string; name: string; medicalRecordNumber?: string };
  summary: (Record<string, unknown> & {
    latestVitals?: { recordedAt: string; measurements?: Record<string, number | string> };
  }) | null;
  generatedAt?: string;
  stays: LocalPatientStay[] | null;
  staysGeneratedAt?: string;
};

function patientDesktopBridge() {
  return (window as Window & { doclynDesktop?: {
    connectionStatus?: () => Promise<{ online: boolean }>;
    readPatient?: (input: { userId: string }) => Promise<LocalPatientRecord | null>;
  } }).doclynDesktop;
}

export default function PatientRecordPage() {
  const params = useParams<{ locale: string; id: string }>();
  const { isCollapsed } = useSidebar();
  const { data: user, isLoading: userLoading } = useMe();
  const locale = params.locale || "fr";
  const [active, setActive] = useState<PatientRecordSectionKey>("contacts");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<Record<string, any>>({});
  const [desktopSupported, setDesktopSupported] = useState(false);
  const [offline, setOffline] = useState(false);
  const [localResult, setLocalResult] = useState<{ patientId: string; userId: string; record: LocalPatientRecord }>();
  const canReadLocal = desktopSupported && canAccessHospitalResource(user, "patients", "patients");
  const localRecord = localResult?.patientId === params.id && localResult.userId === user?.id ? localResult.record : undefined;

  useEffect(() => {
    const desktop = patientDesktopBridge();
    if (!desktop?.readPatient || !desktop.connectionStatus) return;
    setDesktopSupported(true);
    let active = true;
    const lost = () => setOffline(true);
    const restored = () => setOffline(false);
    window.addEventListener("doclyn:connection-lost", lost);
    window.addEventListener("doclyn:connection-restored", restored);
    void desktop.connectionStatus().then(({ online }) => {
      if (active) setOffline(!online);
    }).catch(() => {});
    return () => {
      active = false;
      window.removeEventListener("doclyn:connection-lost", lost);
      window.removeEventListener("doclyn:connection-restored", restored);
    };
  }, []);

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
    setLocalResult(undefined);
    if (offline) {
      setActive((current) => current === "admissions" && availableSections.includes("admissions") ? current : "summary");
      const desktop = patientDesktopBridge();
      if (!canReadLocal || !user?.id || !desktop?.readPatient) {
        setLoading(false);
        return;
      }
      const userId = user.id;
      const readPatient = desktop.readPatient;
      const readLocal = async () => {
        try {
          const record = await readPatient({ userId });
          if (!controller.signal.aborted) setLocalResult(record ? { patientId: params.id, userId, record } : undefined);
        } catch (err) {
          if (!controller.signal.aborted) {
            setLocalResult(undefined);
            setError(readPatientRecordError(err, locale));
          }
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      };
      void readLocal();
      const timer = window.setInterval(readLocal, 30000);
      return () => {
        controller.abort();
        window.clearInterval(timer);
      };
    }
    setActive((current) => current === "admissions" && availableSections.includes("admissions") ? current : "contacts");
    void loadPatientRecord(params.id, availableSections, controller.signal)
      .then((record) => { if (!controller.signal.aborted) setData(record); })
      .catch((err) => { if (!controller.signal.aborted) setError(readPatientRecordError(err, locale)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [availableSections, canReadLocal, locale, offline, params.id, user?.id, userLoading]);

  const patient = offline ? localRecord && { ...localRecord.summary, ...localRecord.identity, firstName: localRecord.identity.name } : data.patient;
  const displayedData = offline ? {} : data;
  const fullName = patientFullName(patient);
  const photoUrl = patientPhotoUrl(patient);
  const sections = patientRecordSections.filter(({ key }) => key === "summary" || (key !== "contacts" && key !== "specialties" && availableSections.includes(key)))
    .map((section) => ({ ...section, label: hospitalText(section.label, locale) }));
  if (specialties.length > 0) sections.push({ key: "specialties", label: "Spécialités", icon: Stethoscope });
  sections.unshift({ key: "contacts", label: locale === "en" ? "Contacts" : "Proches et contacts", icon: ContactRound });

  const localSections = sections.filter(({ key }) => key === "summary" || key === "admissions");
  const activeLocalSection = localSections.some(({ key }) => key === active) ? active : "summary";

  return (
    <div className="min-h-screen bg-muted/55">
      <DashboardSidebar />
      <div className={`transition-[margin] duration-300 ease-out ${isCollapsed ? "lg:ml-0" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
        <DashboardNavbar />
        <main className="mx-auto max-w-[1680px] p-4 sm:p-5 lg:p-8" data-doclyn-offline-list={canReadLocal ? "" : undefined}>
          <PatientRecordHeader locale={locale} fullName={fullName} patient={patient} data={displayedData} photoUrl={photoUrl} />
          {error && <div className="mb-6 border border-rose-200 bg-card p-4 text-sm font-bold text-rose-700">{String(error)}</div>}
          {loading ? (
            <div className="border border-border bg-card p-16 text-center text-muted-foreground">
              <Loader2 className="mx-auto mb-3 size-6 animate-spin" />
              {locale === "en" ? "Loading record..." : "Chargement du dossier..."}
            </div>
          ) : offline ? (
            localRecord && patient ? (
              <div className="min-w-0 rounded-xl border border-border bg-card">
                <PatientRecordNavigation active={activeLocalSection} sections={localSections} onChange={setActive} />
                <section className="min-w-0 space-y-5 p-5 sm:p-6">
                  {activeLocalSection === "admissions" ? (
                    <LocalPatientAdmissions stays={localRecord.stays} generatedAt={localRecord.staysGeneratedAt} locale={locale} />
                  ) : <>
                    <p role="status" className="text-sm text-muted-foreground">
                      {localRecord.generatedAt
                        ? `Synthèse locale du ${new Date(localRecord.generatedAt).toLocaleString(locale)} · Lecture seule`
                        : "Identité locale · Lecture seule"}
                    </p>
                    {localRecord.summary && <PatientRecordSummary patient={patient} data={displayedData} locale={locale} onNavigate={setActive} />}
                    <LocalPatientVitals reading={localRecord.summary?.latestVitals} locale={locale} />
                  </>}
                </section>
              </div>
            ) : <p role="status" className="rounded-lg border bg-card p-5 text-sm">Ce dossier ne dispose pas d’une copie locale accessible.</p>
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

function LocalPatientAdmissions({ stays, generatedAt, locale }: {
  stays: LocalPatientStay[] | null;
  generatedAt?: string;
  locale: string;
}) {
  return (
    <>
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Séjours en cours au téléchargement</h2>
        <p role="status" className="text-sm text-muted-foreground">
          {generatedAt && Number.isFinite(Date.parse(generatedAt))
            ? `Copie locale du ${new Date(generatedAt).toLocaleString(locale)} · Lecture seule`
            : "Lecture seule"}
        </p>
      </div>
      {stays?.length ? (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/55">
              <tr>{["Admission", "Site", "Service", "Chambre", "Lit"].map((label) =>
                <th className="px-4 py-3" key={label} scope="col">{label}</th>
              )}</tr>
            </thead>
            <tbody>{stays.map((stay, index) => <tr key={index} className="border-t border-border">
              {[
                stay.admittedAt && Number.isFinite(Date.parse(stay.admittedAt)) ? new Date(stay.admittedAt).toLocaleString(locale) : undefined,
                stay.facilityName, stay.wardName, stay.roomNumber, stay.bedCode,
              ].map((value, column) => <td className="px-4 py-3" key={column}>{value || "Non renseigné"}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      ) : <p className="text-sm text-muted-foreground">
        {stays === null ? "Aucune copie locale des hospitalisations disponible." : "Aucun séjour en cours dans cette copie."}
      </p>}
    </>
  );
}

const localVitalFields = [
  ["temperature", "Température", "°C"],
  ["heartRate", "Pouls", "/min"],
  ["respiratoryRate", "Respiration", "/min"],
  ["spo2", "Saturation SpO₂", "%"],
  ["systolicBloodPressure", "Tension systolique", "mmHg"],
  ["diastolicBloodPressure", "Tension diastolique", "mmHg"],
  ["painScale", "Douleur", "/10"],
] as const;

function LocalPatientVitals({ reading, locale }: {
  reading?: NonNullable<LocalPatientRecord["summary"]>["latestVitals"];
  locale: string;
}) {
  if (!reading || !Number.isFinite(Date.parse(reading.recordedAt))) return null;
  const values = localVitalFields.flatMap(([key, label, unit]) => {
    const value = reading.measurements?.[key];
    if (value == null || (typeof value === "string" && !value.trim()) || !Number.isFinite(Number(value))) return [];
    return [{ key, label, value: Number(value).toLocaleString(locale, { maximumFractionDigits: 10 }), unit }];
  });
  if (!values.length) return null;
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-sm font-semibold">Dernières constantes infirmières</h2>
        <p className="mt-1 text-sm text-muted-foreground">Relevé du {new Date(reading.recordedAt).toLocaleString(locale)}</p>
      </div>
      <dl className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-4">
        {values.map(({ key, label, value, unit }) => (
          <div key={key} className="bg-card px-4 py-3 sm:px-5">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-semibold tabular-nums">{value} {unit}</dd>
          </div>
        ))}
      </dl>
    </section>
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
