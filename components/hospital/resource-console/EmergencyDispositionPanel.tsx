"use client";

import { Select, SelectOption } from "@/components/ui/select";

import { useState, type FormEvent } from "react";
import { api } from "@/shared/lib/http/api";
import { readError } from "./utils";

const outcomes = [
  ["DISCHARGED", "Sortie", "Discharged"],
  ["ADMITTED", "Hospitalisation", "Admitted"],
  ["TRANSFERRED", "Transfert réalisé", "Transferred"],
  ["LEFT_WITHOUT_BEING_SEEN", "Départ avant consultation", "Left without being seen"],
  ["LEFT_AGAINST_MEDICAL_ADVICE", "Départ contre avis médical", "Left against medical advice"],
  ["DECEASED", "Décès constaté", "Death recorded"],
] as const;
type Outcome = typeof outcomes[number][0];
const closed = new Set<string>([...outcomes.map(([value]) => value), "CLOSED"]);
type Visit = { id: string; version: number; status: string; disposition?: { summary: string; recordedAt: string } };
const field = "rounded-md border border-border bg-background px-3 py-2";

export function EmergencyDispositionPanel({ visit, locale, onSave }: {
  visit: Visit; locale: string; onSave: (visit: Visit) => void;
}) {
  const english = locale === "en";
  const [expanded, setExpanded] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>("DISCHARGED");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (visit.disposition || closed.has(visit.status)) return null;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const { data } = await api.patch<Visit>(`/emergencies/${visit.id}/disposition`, {
        expectedVersion: visit.version,
        status: outcome,
        summary: String(form.get("summary") ?? "").trim(),
        ...(outcome === "ADMITTED" && { admissionId: String(form.get("admissionId") ?? "").trim() }),
        ...(outcome === "TRANSFERRED" && { destination: String(form.get("destination") ?? "").trim() }),
      });
      onSave(data);
      setExpanded(false);
    } catch (failure) {
      setError(readError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 border-b border-border p-4 sm:p-7">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="rounded-md border border-border px-4 py-2 font-semibold">
        {english ? "Medical outcome" : "Conclusion médicale"}
      </button>
      {expanded && (
        <form onSubmit={save} className="grid gap-3">
          <label className="grid gap-1 text-sm">{english ? "Outcome" : "Issue du passage"}
            <Select value={outcome} onValueChange={(selection) => setOutcome(selection as Outcome)} className={field}>
              {outcomes.map(([value, fr, en]) => <SelectOption key={value} value={value}>{english ? en : fr}</SelectOption>)}
            </Select>
          </label>
          {outcome === "ADMITTED" && <label className="grid gap-1 text-sm">{english ? "Existing active admission ID" : "Identifiant du séjour hospitalier actif"}<input required name="admissionId" className={field} /></label>}
          {outcome === "TRANSFERRED" && <label className="grid gap-1 text-sm">{english ? "Receiving facility" : "Établissement de destination"}<input required maxLength={200} name="destination" className={field} /></label>}
          <label className="grid gap-1 text-sm">{english ? "Final clinical summary" : "Conclusion clinique"}<textarea required maxLength={4000} name="summary" rows={4} className={field} /></label>
          <button disabled={busy} className="justify-self-start rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50">
            {english ? "Record and close visit" : "Enregistrer et terminer le passage"}
          </button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
      )}
    </section>
  );
}
