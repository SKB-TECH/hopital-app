"use client";

import { HospitalPrintIdentity } from "@/components/hospital/HospitalPrintIdentity";

import { ArrowLeft, FileHeart } from "lucide-react";
import { hospitalText } from "@/shared/config/hospital-i18n";

export function PatientRecordHeader({ locale, patientId, fullName, medicalRecordNumber, photoUrl }: { locale: string; patientId?: string; fullName: string; medicalRecordNumber?: string; photoUrl?: string }) {
  return (
    <>
    <HospitalPrintIdentity />
    <div className="mb-6 border border-border bg-card">
      <div className="flex flex-col gap-5 px-5 py-5 sm:flex-row sm:items-center sm:justify-between lg:px-7">
      <div className="flex min-w-0 items-center gap-4">
        <a href={`/${locale}/hospital/patients`} className="print:hidden inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-slate-600 transition hover:bg-muted hover:text-slate-950" aria-label={locale === "en" ? "Back" : "Retour"}>
          <ArrowLeft className="size-5" />
        </a>
        <PatientPhoto fullName={fullName} photoUrl={photoUrl} />
        <div className="min-w-0">
          <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
            <FileHeart className="size-4" />
            {hospitalText("Dossier patient", locale)}
          </div>
          <h1 className="truncate text-2xl font-black text-slate-950 sm:text-3xl">{fullName}</h1>
          <p className="mt-2 text-sm font-semibold text-muted-foreground">{locale === "en" ? "Medical record number" : "Numéro du dossier"} : <span className="text-foreground">{medicalRecordNumber || (locale === "en" ? "Not provided" : "Non renseigné")}</span></p>
        </div>
      </div>
      </div>
    </div>
    </>
  );
}

function PatientPhoto({ fullName, photoUrl }: { fullName: string; photoUrl?: string }) {
  const initials = fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "PT";
  if (photoUrl) {
    return <img src={photoUrl} alt={fullName} className="h-16 w-16 shrink-0 border border-border bg-slate-100 object-cover" />;
  }
  return <div className="grid h-16 w-16 shrink-0 place-items-center border border-border bg-slate-100 text-lg font-black text-slate-700">{initials}</div>;
}
