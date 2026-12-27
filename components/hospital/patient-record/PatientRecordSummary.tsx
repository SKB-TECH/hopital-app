"use client";

import { Activity, ArrowUpRight, BedDouble, CalendarDays, Droplets, FlaskConical, MapPin, Phone, Receipt, ShieldAlert, UserRound } from "lucide-react";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { formatPatientValue } from "./helpers";
import type { PatientRecordData, PatientRecordSectionKey } from "./types";

export function PatientRecordSummary({ patient, data, locale = "fr", onNavigate }: {
  patient: PatientRecordData;
  data: PatientRecordData;
  locale?: string;
  onNavigate: (section: PatientRecordSectionKey) => void;
}) {
  const en = locale === "en";
  const label = (fr: string, english: string) => en ? english : fr;
  const missing = label("Non renseigné", "Not recorded");
  const readable = (value: unknown) => {
    const formatted = formatPatientValue(value);
    return formatted && formatted !== "-" ? formatted : missing;
  };
  const allergyText = formatPatientValue(patient.allergies);
  const hasAllergies = Boolean(allergyText && allergyText !== "-");
  const activity = [
    { key: "consultations", title: label("Consultations", "Consultations"), Icon: Activity },
    { key: "admissions", title: label("Hospitalisations", "Admissions"), Icon: BedDouble },
    { key: "lab", title: label("Demandes de laboratoire", "Lab requests"), Icon: FlaskConical },
    { key: "billing", title: label("Factures", "Invoices"), Icon: Receipt },
  ] as const;
  const visibleActivity = activity.filter(({ key }) => Array.isArray(data[key]));
  const contact = patient.emergencyContact;
  const emergency = contact && !Array.isArray(contact) && typeof contact === "object" ? contact : null;

  return (
    <section className="space-y-5">
      <h2 className="text-xl font-semibold tracking-tight">{label("Synthèse du patient", "Patient summary")}</h2>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <section className="overflow-hidden rounded-xl border bg-card">
            <h3 className="border-b px-4 py-3 text-sm font-semibold sm:px-5">{label("Repères cliniques", "Clinical information")}</h3>
            <div className="grid divide-y sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] sm:divide-x sm:divide-y-0">
              <div className={`flex items-start gap-3 px-4 py-4 sm:px-5 ${hasAllergies ? "bg-destructive/5" : ""}`}>
                <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${hasAllergies ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}`}><ShieldAlert className="size-5" /></span>
                <div className="min-w-0"><p className="text-sm font-medium">{label("Allergies", "Allergies")}</p><p className={`mt-1 break-words text-sm ${hasAllergies ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{hasAllergies ? allergyText : label("Aucune information renseignée", "No information recorded")}</p></div>
              </div>
              <div className="flex items-start gap-3 px-4 py-4 sm:px-5">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10"><Droplets className="size-5" /></span>
                <div><p className="text-sm font-medium">{label("Groupe sanguin", "Blood group")}</p><p className={`mt-1 ${patient.bloodGroup ? "text-xl font-semibold leading-none" : "text-sm text-muted-foreground"}`}>{patient.bloodGroup || missing}</p></div>
              </div>
            </div>
          </section>

          {visibleActivity.length > 0 && <section className="overflow-hidden rounded-xl border bg-card">
            <h3 className="border-b px-4 py-3 text-sm font-semibold sm:px-5">{label("Activité du dossier", "Record activity")}</h3>
            <div className="grid grid-cols-1 gap-px bg-border sm:grid-cols-2">
              {visibleActivity.map(({ key, title, Icon }) => <button type="button" key={key} onClick={() => onNavigate(key)} className="group flex items-center gap-3 bg-card px-4 py-4 text-left hover:bg-muted/55 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-ring sm:px-5">
                <Icon className="size-5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 text-sm font-medium">{title}</span>
                <span className="text-xl font-semibold tabular-nums">{data[key].length}</span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
              </button>)}
            </div>
          </section>}
        </div>

        <section className="self-start overflow-hidden rounded-xl border bg-muted/25">
          <h3 className="border-b px-4 py-3 text-sm font-semibold sm:px-5">{label("Identité et coordonnées", "Identity and contact details")}</h3>
          <dl className="divide-y px-4 sm:px-5">
            {[
              { Icon: UserRound, name: label("Nom complet", "Full name"), value: readable([patient.firstName, patient.lastName].filter(Boolean).join(" ")) },
              { Icon: UserRound, name: label("Genre", "Gender"), value: patient.gender ? hospitalValueLabel(patient.gender, locale) : missing },
              { Icon: CalendarDays, name: label("Date de naissance", "Date of birth"), value: readable(patient.dateOfBirth) },
              { Icon: MapPin, name: label("Adresse", "Address"), value: readable(patient.address) },
              { Icon: Phone, name: label("Contact d’urgence", "Emergency contact"), value: readable(emergency ? [emergency.name, emergency.phone].filter(Boolean).join(" · ") || emergency.relationship : contact) },
            ].map(({ Icon, name, value }) => <div key={name} className="grid gap-1.5 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:gap-3">
              <dt className="flex items-start gap-2 text-sm text-muted-foreground"><Icon className="mt-0.5 size-4 shrink-0" />{name}</dt>
              <dd className="min-w-0 break-words text-sm font-medium sm:text-right">{value}</dd>
            </div>)}
          </dl>
        </section>
      </div>
    </section>
  );
}
