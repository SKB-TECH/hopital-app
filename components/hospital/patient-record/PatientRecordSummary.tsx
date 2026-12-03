"use client";

import { hospitalText, hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { formatPatientValue } from "./helpers";

export function PatientRecordSummary({ patient, data, locale = "fr" }: { patient: any; data: any; locale?: string }) {
  return (
    <div>
      <h2 className="mb-5 text-2xl font-black text-slate-950">
        {locale === "en" ? "Patient summary" : "Synthèse du patient"}
      </h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Info label={hospitalText("Nom", locale)} value={[patient?.firstName, patient?.lastName].filter(Boolean).join(" ")} />
        <Info label={hospitalText("Genre", locale)} value={hospitalValueLabel(patient?.gender ?? "", locale)} />
        <Info label={hospitalText("Naissance", locale)} value={patient?.dateOfBirth} />
        <Info label={hospitalText("Groupe sanguin", locale)} value={patient?.bloodGroup} />
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {Array.isArray(data.consultations) && <Info label={hospitalText("Consultations", locale)} value={String(data.consultations.length)} />}
        {Array.isArray(data.admissions) && <Info label={hospitalText("Hospitalisations", locale)} value={String(data.admissions.length)} />}
        {Array.isArray(data.lab) && <Info label={locale === "en" ? "Lab tests" : "Examens labo"} value={String(data.lab.length)} />}
        {Array.isArray(data.billing) && <Info label={hospitalText("Factures", locale)} value={String(data.billing.length)} />}
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        <Info label={locale === "en" ? "Allergies" : "Allergies"} value={formatPatientValue(patient?.allergies)} />
        <Info label={locale === "en" ? "Address" : "Adresse"} value={formatPatientValue(patient?.address)} />
        <Info label={locale === "en" ? "Emergency contact" : "Contact urgence"} value={formatPatientValue(patient?.emergencyContact)} />
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: any }) {
  return (
    <div className="border border-border bg-muted/55 p-4">
      <p className="text-xs font-black uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-2 text-lg font-black text-slate-950">{value || "-"}</p>
    </div>
  );
}
