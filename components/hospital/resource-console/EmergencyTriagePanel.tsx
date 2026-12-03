"use client";

import { Select, SelectOption } from "@/components/ui/select";

import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/shared/lib/http/api";
import { readError } from "./utils";

const measures = [
  ["temperatureC", "Température (°C)", "Temperature (°C)", "0.1"],
  ["systolicMmHg", "Tension systolique (mmHg)", "Systolic blood pressure (mmHg)", "1"],
  ["diastolicMmHg", "Tension diastolique (mmHg)", "Diastolic blood pressure (mmHg)", "1"],
  ["heartRate", "Fréquence cardiaque (bpm)", "Heart rate (bpm)", "1"],
  ["respiratoryRate", "Fréquence respiratoire (/min)", "Respiratory rate (/min)", "1"],
  ["oxygenSaturation", "Saturation en oxygène (%)", "Oxygen saturation (%)", "0.1"],
  ["glucoseMgDl", "Glycémie (mg/dL)", "Blood glucose (mg/dL)", "0.1"],
  ["painScore", "Douleur (0 à 10)", "Pain (0 to 10)", "1"],
] as const;
const notes = [
  ["consciousness", "Conscience", "Consciousness", 250],
  ["allergies", "Allergies", "Allergies", 1000],
  ["history", "Antécédents pertinents", "Relevant history", 1000],
  ["signs", "Signes cliniques", "Clinical signs", 1000],
  ["observations", "Observations", "Observations", 2000],
] as const;
const active = new Set(["WAITING", "WAITING_TRIAGE", "TRIAGED", "WAITING_CONSULTATION", "IN_CONSULTATION", "IN_TREATMENT", "UNDER_OBSERVATION", "AWAITING_RESULTS"]);
const input = "rounded-md border border-border bg-background px-3 py-2";
const button = "rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50";
type Visit = { id: string; version: number; triageLevel: number; status: string };
type HistoryItem = { id: string; previousLevel: number; priority: number; assessment: Record<string, string | number>; assessedAt: string; actorName: string };
const pageSize = 20;

export function EmergencyTriagePanel({ visit, canTriage, locale, onSave }: {
  visit: Visit; canTriage: boolean; locale: string; onSave: (visit: Visit) => void;
}) {
  const english = locale === "en";
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = `/emergencies/${visit.id}/triage`;
  const history = useQuery({
    queryKey: ["emergency-triage-history", visit.id, page],
    queryFn: async ({ signal }) => (await api.get<HistoryItem[]>(endpoint, { params: { page, limit: pageSize }, signal })).data,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const priority = Number(data.get("priority"));
    if (!Number.isInteger(priority) || priority < 1 || priority > 5) {
      setError(english ? "Select a priority." : "Sélectionnez une priorité.");
      return;
    }
    const payload: Record<string, string | number> = {
      expectedVersion: visit.version,
      priority,
    };
    for (const [name] of measures) {
      const value = String(data.get(name) ?? "").trim();
      if (value) payload[name] = Number(value);
    }
    for (const [name] of notes) {
      const value = String(data.get(name) ?? "").trim();
      if (value) payload[name] = value;
    }
    setBusy(true);
    setError("");
    try {
      const { data: saved } = await api.patch<Visit>(endpoint, payload);
      onSave(saved);
      form.reset();
      if (page === 1) void history.refetch();
      else setPage(1);
    } catch (failure) {
      setError(readError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-5 border-b border-border p-4 sm:p-7">
      <h3 className="text-lg font-semibold">{english ? "Manual triage" : "Triage clinique manuel"}</h3>
      {canTriage && active.has(visit.status) && (
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="grid gap-1 text-sm">
              {english ? "Assigned priority" : "Priorité attribuée"}
              <Select key={visit.triageLevel} name="priority" defaultValue={visit.triageLevel ?? ""} required className={input}>
                {[1, 2, 3, 4, 5].map((level) => <SelectOption key={level} value={level}>{level}</SelectOption>)}
              </Select>
            </label>
            {measures.map(([key, fr, en, step]) => (
              <label key={key} className="grid gap-1 text-sm">
                {english ? en : fr}
                <input type="number" name={key} min={0} max={key === "painScore" ? 10 : key === "oxygenSaturation" ? 100 : undefined} step={step} className={input} />
              </label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {notes.map(([key, fr, en, maxLength]) => (
              <label key={key} className="grid gap-1 text-sm">
                {english ? en : fr}
                <textarea name={key} rows={2} maxLength={maxLength} className={input} />
              </label>
            ))}
          </div>
          <button className={button} disabled={busy}>{english ? "Record triage" : "Enregistrer le triage"}</button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
      )}
      <div>
        <h4 className="mb-2 font-semibold">{english ? "Triage history" : "Historique du triage"}</h4>
        {history.isPending && <p className="text-sm">{english ? "Loading…" : "Chargement…"}</p>}
        {history.isError && <p role="alert" className="text-sm text-destructive">{readError(history.error)}</p>}
        {history.data?.length === 0 && <p className="text-sm text-muted-foreground">{english ? "No assessment recorded." : "Aucun triage enregistré."}</p>}
        {history.data?.map((entry) => (
          <details key={entry.id} className="border-b border-border py-3 text-sm">
            <summary className="cursor-pointer font-semibold">{new Date(entry.assessedAt).toLocaleString(locale)} · {entry.actorName} · {entry.previousLevel} → {entry.priority}</summary>
            <dl className="mt-2 grid gap-2 sm:grid-cols-2">
              {[...measures, ...notes].flatMap(([key, fr, en]) => entry.assessment[key] == null ? [] : [
                <div key={key}><dt className="text-muted-foreground">{english ? en : fr}</dt><dd>{entry.assessment[key]}</dd></div>,
              ])}
            </dl>
          </details>
        ))}
        {(page > 1 || history.data?.length === pageSize) && (
          <div className="mt-3 flex gap-3">
            <button type="button" disabled={page === 1} className={button} onClick={() => setPage(page - 1)}>{english ? "Previous" : "Précédent"}</button>
            <button type="button" disabled={history.data?.length !== pageSize} className={button} onClick={() => setPage(page + 1)}>{english ? "Next" : "Suivant"}</button>
          </div>
        )}
      </div>
    </section>
  );
}
