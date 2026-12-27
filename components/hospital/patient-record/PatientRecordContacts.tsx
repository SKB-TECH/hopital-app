import { ContactRound, IdCard, Mail, MapPin, Phone, UserRound } from "lucide-react";
import { formatPatientValue } from "./helpers";
import type { PatientRecordData } from "./types";

export function PatientRecordContacts({ patient, locale }: { patient: PatientRecordData; locale: string }) {
  const en = locale === "en";
  const missing = en ? "Not provided" : "Non renseigné";
  const emergency = patient.emergencyContact;
  const contacts = (Array.isArray(emergency) ? emergency : [emergency]).filter(
    (contact): contact is Record<string, unknown> => Boolean(contact && typeof contact === "object" && Object.values(contact).some(Boolean)),
  );
  return <div className="space-y-5">
    <div>
      <h2 className="text-lg font-semibold">{en ? "Patient contacts" : "Proches et contacts"}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{en ? "Contact details recorded in the patient file." : "Coordonnées des personnes à contacter, enregistrées dans le dossier patient."}</p>
    </div>
    {contacts.length ? <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
      {contacts.map((contact, index) => {
        const fields = [
          { Icon: UserRound, label: en ? "Relationship" : "Lien", value: contact.relationship },
          { Icon: Phone, label: en ? "Phone" : "Téléphone", value: contact.phone },
          { Icon: Mail, label: en ? "Email" : "E-mail", value: contact.email },
          { Icon: IdCard, label: en ? "ID number" : "N° de pièce d’identité", value: contact.nationalId },
          { Icon: MapPin, label: en ? "Current address" : "Adresse actuelle", value: contact.currentAddress ?? contact.address },
          { Icon: MapPin, label: en ? "Permanent address" : "Adresse permanente", value: contact.permanentAddress },
        ];
        return <article key={index} className="min-w-0 rounded-lg border bg-card p-4">
          <header className="mb-3 flex items-start gap-3 border-b pb-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10"><ContactRound className="size-5" /></span>
            <div className="min-w-0 break-words">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{en ? "Emergency contact" : "Contact d’urgence"}</p>
              <h3 className="mt-1 font-semibold">{formatPatientValue(contact.name) || missing}</h3>
              {Boolean(contact.occupation) && <p className="text-sm text-muted-foreground">{formatPatientValue(contact.occupation)}</p>}
            </div>
          </header>
          <dl className="space-y-3 text-sm">{fields.map(({ Icon, label, value }) => <div key={label} className="grid grid-cols-2 gap-2">
            <dt className="flex items-start gap-2 text-muted-foreground"><Icon className="mt-0.5 size-4 shrink-0" />{label}</dt>
            <dd className={`min-w-0 break-words text-right ${value ? "font-medium" : "text-muted-foreground"}`}>{value ? formatPatientValue(value) : missing}</dd>
          </div>)}</dl>
        </article>;
      })}
    </div> : <p className="rounded-lg border bg-muted/35 px-4 py-5 text-sm text-muted-foreground">{en ? "No contact has been recorded." : "Aucun contact renseigné dans ce dossier."}</p>}
  </div>;
}
