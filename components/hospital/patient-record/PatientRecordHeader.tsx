"use client";

import { ArrowLeft, BedDouble, CalendarDays, Droplets, Mail, MapPin, Phone, Stethoscope, UserRound, Wallet } from "lucide-react";
import { HospitalPrintIdentity } from "@/components/hospital/HospitalPrintIdentity";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { formatPatientValue } from "./helpers";
import type { PatientRecordData } from "./types";

export function PatientRecordHeader({ locale, patient, data, fullName, photoUrl, onBack }: {
  locale: string; patient?: PatientRecordData; data: PatientRecordData; fullName: string; photoUrl?: string; onBack?: () => void;
}) {
  const en = locale === "en";
  const missing = en ? "Not provided" : "Non renseigné";
  const initials = fullName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const balances = new Map<string, number>();
  for (const invoice of Array.isArray(data.billing) ? data.billing : []) {
    const amount = Number(invoice.balanceDue ?? invoice.balance_due);
    const currency = invoice.currency;
    if (typeof currency === "string" && Number.isFinite(amount) && amount > 0 && !["CANCELLED", "VOID", "PAID"].includes(invoice.status)) balances.set(currency, (balances.get(currency) ?? 0) + amount);
  }
  const balance = Array.isArray(data.billing) ? [...balances].map(([currency, amount]) => `${amount.toLocaleString(locale)} ${currency}`).join(" · ") || "0" : "—";
  const tiles = [
    { label: en ? "Appointments" : "Rendez-vous", value: data.appointments?.length ?? "—", Icon: CalendarDays, color: "bg-sky-500/10 text-sky-700 dark:text-sky-300" },
    { label: en ? "Admissions" : "Hospitalisations", value: data.admissions?.length ?? "—", Icon: BedDouble, color: "bg-violet-500/10 text-violet-700 dark:text-violet-300" },
    { label: en ? "Blood group" : "Groupe sanguin", value: patient?.bloodGroup || "—", Icon: Droplets, color: "bg-rose-500/10 text-rose-700 dark:text-rose-300" },
    { label: en ? "Outstanding balance" : "Solde à payer", value: balance, Icon: Wallet, color: "bg-primary/10 text-foreground" },
  ];
  return <>
    {!onBack && <HospitalPrintIdentity />}
    <div className="mb-4 flex items-center gap-3">
      {onBack ? <button type="button" onClick={onBack} aria-label="Retour aux patients"
        className="grid size-9 shrink-0 place-items-center rounded-md border bg-card hover:bg-muted"><ArrowLeft className="size-4" /></button> : (
      <a href={`/${locale}/hospital/patients`} className="print:hidden grid size-9 shrink-0 place-items-center rounded-md border bg-card hover:bg-muted" aria-label={en ? "Back to patients" : "Retour aux patients"}><ArrowLeft className="size-4" /></a>
      )}
      <h1 className="text-xl font-semibold">{en ? "Patient record" : "Dossier patient"}</h1>
    </div>
    {patient && <section className="mb-5 grid overflow-hidden rounded-xl border bg-card xl:grid-cols-[1.1fr_1fr]">
      <div className="flex flex-wrap items-center gap-5 p-5 sm:flex-nowrap sm:p-6">
        {photoUrl ? <img src={photoUrl} alt={fullName} className="h-40 w-28 shrink-0 rounded-lg object-cover sm:h-48 sm:w-36" />
          : <span className="grid h-40 w-28 shrink-0 place-items-center rounded-lg bg-muted text-3xl font-semibold text-muted-foreground sm:h-48 sm:w-36">{initials || <UserRound />}</span>}
        <div className="min-w-0 space-y-3">
          <div><div className="flex flex-wrap items-center gap-2"><h2 className="break-words text-2xl font-semibold">{fullName}</h2>
          {typeof patient.active === "boolean" && <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground"><span className={`size-1.5 rounded-full ${patient.active ? "bg-emerald-500" : "bg-muted-foreground"}`} />{patient.active ? (en ? "Active" : "Actif") : (en ? "Inactive" : "Inactif")}</span>}</div>
          <p className="text-sm text-muted-foreground">{en ? "Record no." : "N° dossier"} · {patient.medicalRecordNumber || missing}</p></div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-muted-foreground">
            {patient.gender && <span className="inline-flex items-center gap-1"><UserRound className="size-3.5" />{hospitalValueLabel(patient.gender, locale)}</span>}
            {patient.dateOfBirth && <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" />{formatPatientValue(patient.dateOfBirth)}</span>}
            {patient.nationality && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{patient.nationality}</span>}
          </div>
          <div className="space-y-1.5 text-sm text-muted-foreground">
            {[[Phone, patient.phone], [Mail, patient.email], [MapPin, patient.address]].map(([Icon, value], index) => {
              const ContactIcon = Icon as typeof Phone;
              return <p key={index} className="flex items-start gap-2 break-words"><ContactIcon className="mt-0.5 size-4 shrink-0" /><span className="min-w-0">{value ? formatPatientValue(value) : missing}</span></p>;
            })}
          </div>
        </div>
      </div>
      <div className="border-t p-5 sm:p-6 xl:border-l xl:border-t-0">
        <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Stethoscope className="size-4" />{en ? "Patient overview" : "Aperçu du dossier"}</h3>
        <div className="grid grid-cols-2 gap-3">{tiles.map(({ label, value, Icon, color }) => <div key={label} className={`flex min-w-0 items-center gap-3 rounded-lg p-3 ${color}`}><Icon className="size-6 shrink-0" /><div className="min-w-0"><p className="text-xs font-medium">{label}</p><p className="break-words text-lg font-semibold text-foreground">{value}</p></div></div>)}</div>
      </div>
    </section>}
  </>;
}
