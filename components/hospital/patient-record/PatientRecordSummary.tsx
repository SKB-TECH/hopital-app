"use client";

import { hospitalText, hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { formatPatientValue } from "./helpers";
import { Activity, Ambulance, Bed, CalendarDays, Droplets, FileText, FlaskConical, HeartPulse, MapPin, Receipt, UserRound } from "lucide-react";

export function PatientRecordSummary({ patient, data, locale = "fr" }: { patient: any; data: any; locale?: string }) {
  return (
    <div>
      <div className="mb-6 flex items-center gap-3 border-b border-border pb-5">
        <Activity className="size-6 text-blue-700" />
        <div><h2 className="text-2xl font-black text-slate-950">{locale === "en" ? "Patient summary" : "Synthèse du patient"}</h2><p className="text-sm font-medium text-muted-foreground">{locale === "en" ? "Identity and clinical activity overview" : "Identité et aperçu de l’activité clinique"}</p></div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Info icon={UserRound} label={hospitalText("Nom", locale)} value={[patient?.firstName, patient?.lastName].filter(Boolean).join(" ")} />
        <Info icon={HeartPulse} label={hospitalText("Genre", locale)} value={hospitalValueLabel(patient?.gender ?? "", locale)} />
        <Info icon={CalendarDays} label={hospitalText("Naissance", locale)} value={patient?.dateOfBirth} />
        <Info icon={Droplets} label={hospitalText("Groupe sanguin", locale)} value={patient?.bloodGroup} />
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {Array.isArray(data.consultations) && <Info icon={Activity} label={hospitalText("Consultations", locale)} value={String(data.consultations.length)} />}
        {Array.isArray(data.admissions) && <Info icon={Bed} label={hospitalText("Hospitalisations", locale)} value={String(data.admissions.length)} />}
        {Array.isArray(data.lab) && <Info icon={FlaskConical} label={locale === "en" ? "Lab tests" : "Examens labo"} value={String(data.lab.length)} />}
        {Array.isArray(data.billing) && <Info icon={Receipt} label={hospitalText("Factures", locale)} value={String(data.billing.length)} />}
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        <Info icon={FileText} label={locale === "en" ? "Allergies" : "Allergies"} value={formatPatientValue(patient?.allergies)} />
        <Info icon={MapPin} label={locale === "en" ? "Address" : "Adresse"} value={formatPatientValue(patient?.address)} />
        <Info icon={Ambulance} label={locale === "en" ? "Emergency contact" : "Contact urgence"} value={formatPatientValue(patient?.emergencyContact)} />
      </div>
    </div>
  );
}

function Info({ icon: Icon, label, value }: { icon: any; label: string; value: any }) {
  return (
    <div className="border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0 text-blue-700" />
        <div className="min-w-0"><p className="text-[11px] font-black uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-1 break-words text-base font-black text-slate-950">{value || "-"}</p></div>
      </div>
    </div>
  );
}
