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
import type { OfflineDialysisMachine } from "./patient-record/OfflineSpecialtyCreate";
import { OfflineSpecialtyHistory, type OfflineSpecialtyEncounter, type OfflineSpecialtyPending, type OfflineSpecialtyFailure } from "./patient-record/OfflineSpecialtyHistory";
import { OfflineWalkInArrival, type LocalReception } from "./patient-record/OfflineWalkInArrival";
import { OfflineAdmission, type LocalAdmissionOptions, type LocalAdmissionPending } from "./patient-record/OfflineAdmission";
import { OfflineDischarge } from "./patient-record/OfflineDischarge";
import { OfflinePatientDocument } from "./patient-record/OfflinePatientDocument";
import { PatientRecordTable } from "@/components/hospital/patient-record/PatientRecordTable";
import { normalizeRows, patientFullName, patientPhotoUrl } from "@/components/hospital/patient-record/helpers";
import { patientRecordSections } from "@/components/hospital/patient-record/sections";
import type { PatientRecordSectionKey } from "@/components/hospital/patient-record/types";

function selectedPatientSection(): PatientRecordSectionKey | undefined {
  const key = new URLSearchParams(window.location.search).get("section");
  if (key === "specialties") return key;
  return patientRecordSections.find((section) => section.key === key)?.key;
}

function rememberPatientSection(section: PatientRecordSectionKey) {
  const url = new URL(window.location.href);
  if (section === "contacts") url.searchParams.delete("section");
  else url.searchParams.set("section", section);
  window.history.replaceState(null, "", url);
}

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

type LocalPatientStay = { id?: string; canDischargeOffline?: boolean; localDischarge?: { status: string; summary: string }; admittedAt?: string; facilityName?: string; wardName?: string; roomNumber?: string; bedCode?: string };
type LocalHistorySection = { rows: Record<string, unknown>[]; savedAt: number; partial: boolean; canAttachOffline?: boolean };

type LocalPatientRecord = {
  identity: { id: string; name: string; medicalRecordNumber?: string };
  summary: (Record<string, unknown> & {
    latestVitals?: { recordedAt: string; measurements?: Record<string, number | string> };
  }) | null;
  generatedAt?: string;
  stays: LocalPatientStay[] | null;
  staysGeneratedAt?: string;
  admissionOptions?: LocalAdmissionOptions;
  offlineReception?: LocalReception;
  pendingAdmission?: LocalAdmissionPending;
  consultations: { savedAt: number; rows: string[][] } | null;
  history?: Partial<Record<RelatedSection | "labResults", LocalHistorySection>> & {
    specialties?: { rows: OfflineSpecialtyEncounter[]; savedAt: number; partial: boolean; creatable?: string[]; dialysisMachines?: OfflineDialysisMachine[]; pendingCreates?: OfflineSpecialtyPending[]; failures?: OfflineSpecialtyFailure[] };
  };
};

function patientDesktopBridge() {
  return (window as Window & { doclynDesktop?: {
    connectionStatus?: () => Promise<{ online: boolean }>;
    saveTable?: (input: {
      automatic: true; userId: string; key: string; title: string;
      page: number; pageSize: number; columns: string[]; rows: string[][];
    }) => Promise<void>;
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
    const section = selectedPatientSection();
    if (section) setActive(section);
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
      setActive((current) => availableSections.some((section) => section === current) ? current : "summary");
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
      window.addEventListener("doclyn:patient-copy-updated", readLocal);
      const timer = window.setInterval(readLocal, 30000);
      return () => {
        controller.abort();
        window.clearInterval(timer);
        window.removeEventListener("doclyn:patient-copy-updated", readLocal);
      };
    }
    setActive((current) => current === "summary" || (current === "specialties" && specialties.length > 0)
      || availableSections.some((section) => section === current) ? current : "contacts");
    void loadPatientRecord(params.id, availableSections, controller.signal)
      .then((record) => {
        if (controller.signal.aborted) return;
        setData(record);
        const desktop = patientDesktopBridge();
        if (desktop?.saveTable && user?.id && Array.isArray(record.consultations)) {
          const columns = ["Créé le", "Praticien", "Statut"];
          const rows = record.consultations.slice(0, 100).map((row: Record<string, unknown>) =>
            [row.createdAt, row.practitionerName ?? row.doctorName, row.status]
              .map((value) => typeof value === "string" ? value.slice(0, 500) : ""));
          void desktop.saveTable({
            automatic: true, userId: user.id, key: `patient-consultations:${params.id}`,
            title: "Consultations du patient", page: 1, pageSize: 100, columns, rows,
          }).catch(() => {});
        }
      })
      .catch((err) => { if (!controller.signal.aborted) setError(readPatientRecordError(err, locale)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [availableSections, canReadLocal, locale, offline, params.id, specialties.length, user?.id, userLoading]);

  const patient = offline ? localRecord && { ...localRecord.summary, ...localRecord.identity, firstName: localRecord.identity.name } : data.patient;
  const displayedData = offline ? {} : data;
  const fullName = patientFullName(patient);
  const photoUrl = patientPhotoUrl(patient);
  const sections = patientRecordSections.filter(({ key }) => key === "summary" || (key !== "contacts" && key !== "specialties" && availableSections.includes(key)))
    .map((section) => ({ ...section, label: hospitalText(section.label, locale) }));
  if (specialties.length > 0) sections.push({ key: "specialties", label: "Spécialités", icon: Stethoscope });
  sections.unshift({ key: "contacts", label: locale === "en" ? "Contacts" : "Proches et contacts", icon: ContactRound });

  function changeSection(section: PatientRecordSectionKey) {
    setActive(section);
    if (desktopSupported) rememberPatientSection(section);
  }

  const localSections = sections.filter(({ key }) => key !== "contacts" && (key !== "specialties" || Boolean(localRecord?.history?.specialties?.rows.length || localRecord?.history?.specialties?.failures?.length)));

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
              <PreparedPatientContent record={localRecord} locale={locale} sections={localSections}
                active={active} onChange={changeSection} offlineUserId={user?.id} />
            ) : <p role="status" className="rounded-lg border bg-card p-5 text-sm">Ce dossier ne dispose pas d’une copie locale accessible.</p>
          ) : patient ? (
            <div className="min-w-0 rounded-xl border border-border bg-card">
              <PatientRecordNavigation active={active} sections={sections} onChange={changeSection} />
              <section className="min-w-0 p-5 sm:p-6">
                {active === "contacts" ? <PatientRecordContacts patient={patient} locale={locale} /> : active === "summary" ? (
                  <PatientRecordSummary patient={patient} data={data} locale={locale} onNavigate={setActive} />
                ) : active === "specialties" ? (
                  <PatientSpecialtyHistory key={params.id} patientId={params.id} locale={locale} specialties={specialties} />
                ) : (
                  <PatientRecordTable title={sections.find((section) => section.key === active)?.label || ""} rows={data[active] ?? []} unavailable={data[active] === null} billing={active === "billing"} imaging={active === "imaging"} documentAttachments={active === "documents"} locale={locale} />
                )}
              </section>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}

function PreparedPatientContent({ record: localRecord, locale, sections: localSections, active, onChange, offlineUserId, embedded }: {
  record: LocalPatientRecord;
  locale: string;
  sections: typeof patientRecordSections;
  active: PatientRecordSectionKey;
  onChange: (section: PatientRecordSectionKey) => void;
  offlineUserId?: string;
  embedded?: boolean;
}) {
  const patient = { ...localRecord.summary, ...localRecord.identity, firstName: localRecord.identity.name };
  const activeLocalSection = localSections.some(({ key }) => key === active) ? active : "summary";
  const historySection = activeLocalSection !== "summary" && activeLocalSection !== "contacts" && activeLocalSection !== "specialties"
    ? localRecord.history?.[activeLocalSection] : undefined;

  return (
      <div className="min-w-0 rounded-xl border border-border bg-card">
        <PatientRecordNavigation active={activeLocalSection} sections={localSections} onChange={onChange} />
        <section className="min-w-0 space-y-5 p-5 sm:p-6">
          {activeLocalSection === "lab" && localRecord.history?.labResults && (
            <div>
              <p role="status" className="mb-3 text-sm text-muted-foreground">
                Résultats · Copie du {new Date(localRecord.history.labResults.savedAt).toLocaleString(locale)}
                {localRecord.history.labResults.partial && " · Copie partielle"}
              </p>
              <PatientRecordTable title="Résultats du laboratoire" rows={localRecord.history.labResults.rows.filter((row) => Boolean(row.validatedAt))} locale={locale} />
              {embedded && localRecord.history.labResults.rows.some((row) => row.canValidateOffline === true && !row.validatedAt) && (
                <PatientRecordTable title="Résultats à valider" labValidation rows={localRecord.history.labResults.rows.filter((row) =>
                  row.canValidateOffline === true && !row.validatedAt)} locale={locale} />
              )}
            </div>
          )}
          {(embedded || offlineUserId) && activeLocalSection === "documents" && historySection?.canAttachOffline && <OfflinePatientDocument userId={offlineUserId} />}
          {embedded && activeLocalSection === "appointments" && localRecord.offlineReception && <OfflineWalkInArrival reception={localRecord.offlineReception} />}
          {embedded && activeLocalSection === "admissions" && (
            <OfflineAdmission options={localRecord.admissionOptions} pending={localRecord.pendingAdmission} hasStay={Boolean(localRecord.stays?.length)} />
          )}
          {embedded && activeLocalSection === "admissions" && localRecord.stays?.some((stay) => stay.canDischargeOffline || stay.localDischarge) &&
            <div className="space-y-2">{localRecord.stays.map((stay, index) => <OfflineDischarge key={stay.id ?? index} stay={stay} />)}</div>}
          {activeLocalSection === "specialties" ? (
            <OfflineSpecialtyHistory failures={localRecord.history?.specialties?.failures ?? []} rows={localRecord.history?.specialties?.rows ?? []} documents={localRecord.history?.documents?.rows ?? []}
              creatable={localRecord.history?.specialties?.creatable} dialysisMachines={localRecord.history?.specialties?.dialysisMachines} pendingCreates={localRecord.history?.specialties?.pendingCreates} embedded={embedded} />
          ) : historySection ? (
            <>
              <p role="status" className="text-sm text-muted-foreground">
                Copie locale du {new Date(historySection.savedAt).toLocaleString(locale)}
                {historySection.partial && " · Copie partielle"}
              </p>
              <PatientRecordTable title={localSections.find(({ key }) => key === activeLocalSection)?.label ?? ""}
                rows={historySection.rows} locale={locale} appointments={activeLocalSection === "appointments" && embedded} imaging={activeLocalSection === "imaging"} laboratory={activeLocalSection === "lab"} billing={activeLocalSection === "billing"} documentAttachments={activeLocalSection === "documents"} offlineUserId={offlineUserId} embedded={embedded} />
            </>
          ) : activeLocalSection === "admissions" ? (
            <LocalPatientAdmissions stays={localRecord.stays} generatedAt={localRecord.staysGeneratedAt} locale={locale} />
          ) : activeLocalSection === "consultations" ? (
            <>
              <p role="status" className="text-sm text-muted-foreground">
                {localRecord.consultations
                  ? `Copie locale du ${new Date(localRecord.consultations.savedAt).toLocaleString(locale)} · Jusqu’à 100 consultations · Lecture seule`
                  : "Aucune copie locale des consultations disponible."}
              </p>
              <PatientRecordTable title="Consultations" locale={locale} unavailable={!localRecord.consultations}
                rows={(localRecord.consultations?.rows ?? []).map(([createdAt, practitionerName, status], index) =>
                  ({ id: index, createdAt, practitionerName, status }))} />
            </>
          ) : activeLocalSection !== "summary" ? (
            <p role="status" className="text-sm text-muted-foreground">Aucune copie locale disponible pour cette section.</p>
          ) : <>
            <p role="status" className="text-sm text-muted-foreground">
              {localRecord.generatedAt
                ? `Synthèse locale du ${new Date(localRecord.generatedAt).toLocaleString(locale)} · Lecture seule`
                : "Identité locale · Lecture seule"}
            </p>
            {localRecord.summary && <PatientRecordSummary patient={patient} data={{}} locale={locale} onNavigate={onChange} />}
            <LocalPatientVitals reading={localRecord.summary?.latestVitals} locale={locale} />
          </>}
        </section>
      </div>
  );
}

export function EmbeddedPatientRecord() {
  const params = useParams<{ locale: string; id: string }>();
  const locale = params.locale || "fr";
  const [copy, setCopy] = useState<{ id: string; record: LocalPatientRecord | null }>();
  const [active, setActive] = useState<PatientRecordSectionKey>("summary");
  useEffect(() => {
    setActive(selectedPatientSection() ?? "summary");
    const bridge = (window as Window & { doclynEmbedded?: { readPatient(): Promise<LocalPatientRecord | null> } }).doclynEmbedded;
    let current = true;
    async function read() {
      const record = await bridge?.readPatient().catch(() => null);
      if (current) setCopy({ id: params.id, record: record ?? null });
    }
    void read();
    const timer = window.setInterval(read, 30000);
    window.addEventListener("doclyn:patient-copy-updated", read);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.removeEventListener("doclyn:patient-copy-updated", read);
    };
  }, [params.id]);

  const localRecord = copy?.id === params.id ? copy.record : undefined;
  const patient = localRecord ? { ...localRecord.summary, ...localRecord.identity, firstName: localRecord.identity.name } : undefined;
  const specialtyCopy = localRecord?.history?.specialties;
  const hasSpecialties = Boolean(specialtyCopy?.rows.length || specialtyCopy?.creatable?.length || specialtyCopy?.pendingCreates?.length || specialtyCopy?.failures?.length);
  const sections = patientRecordSections.filter(({ key }) => key === "summary"
    || (key !== "contacts" && (
      (key === "specialties" ? hasSpecialties : Boolean(localRecord?.history?.[key])) || key === "admissions" && (localRecord?.stays != null || Boolean(localRecord?.admissionOptions || localRecord?.pendingAdmission))
      || key === "appointments" && Boolean(localRecord?.offlineReception) || key === "consultations" && Boolean(localRecord?.consultations) || key === "lab" && Boolean(localRecord?.history?.labResults)
    )));
  if (hasSpecialties && !sections.some(({ key }) => key === "specialties")) {
    sections.push({ key: "specialties", label: "Spécialités", icon: Stethoscope });
  }
  return (
    <main className="mx-auto max-w-[1680px] p-4 sm:p-5 lg:p-8">
      <p role="status" className="mb-4 text-sm font-semibold text-muted-foreground">Mode hors connexion</p>
      <PatientRecordHeader locale={locale} fullName={patientFullName(patient)} patient={patient} data={{}} onBack={() => {
        void (window as Window & { doclynEmbedded?: { back(): Promise<void> } }).doclynEmbedded?.back().catch(() => {});
      }} />
      {localRecord
        ? <PreparedPatientContent record={localRecord} locale={locale} sections={sections} active={active} onChange={(section) => {
            setActive(section);
            rememberPatientSection(section);
          }} embedded />
        : <p role="status" className="rounded-lg border bg-card p-5 text-sm">
            {localRecord === undefined ? "Chargement du dossier local…" : "Ce dossier ne dispose pas d’une copie locale accessible."}
          </p>}
    </main>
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
