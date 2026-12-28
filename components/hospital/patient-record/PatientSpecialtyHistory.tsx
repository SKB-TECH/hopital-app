"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusIndicator } from "@/components/ui/status-indicator";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";
import type { HospitalModule } from "@/shared/types/hospital.types";

type Encounter = {
  id: string;
  patientId: string;
  title: string;
  scheduledAt: string;
  status: string;
  workflowProgress?: string;
};

type HistoryPage = { data: Encounter[]; meta: { pages: number } };

const labels: Record<string, string> = {
  SCHEDULED: "Planifié", IN_PROGRESS: "En cours", COMPLETED: "Terminé", CANCELLED: "Annulé",
};

export function PatientSpecialtyHistory({ patientId, locale, specialties }: {
  patientId: string;
  locale: string;
  specialties: HospitalModule[];
}) {
  const [selected, setSelected] = useState(specialties[0]?.key);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<HistoryPage>();
  const [error, setError] = useState("");
  const specialty = specialties.find(({ key }) => key === selected) ?? specialties[0];
  const endpoint = specialty?.resources.find(({ key }) => key === "encounters")?.endpoint;
  const formatter = new Intl.DateTimeFormat("fr", { dateStyle: "medium", timeStyle: "short" });

  useEffect(() => {
    if (!endpoint) return;
    const request = new AbortController();
    setResult(undefined);
    setError("");
    api.get<HistoryPage>(endpoint, { params: { patientId, page, limit: 20 }, signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setResult(data); })
      .catch((failure) => { if (!request.signal.aborted) setError(userErrorMessage(failure)); });
    return () => request.abort();
  }, [endpoint, page, patientId, retry]);

  if (!specialty) return null;
  const rows = result?.data.filter((row) => row.patientId === patientId) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-xl font-semibold">Suivis spécialisés</h2>
        <label className="grid gap-1 text-sm font-medium">
          Spécialité
          <select className="h-10 rounded-md border border-input bg-card px-3"
            value={specialty.key} onChange={(event) => { setResult(undefined); setError(""); setPage(1); setSelected(event.target.value); }}>
            {specialties.map(({ key, title }) => <option key={key} value={key}>{title}</option>)}
          </select>
        </label>
      </div>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-border p-4">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={() => setRetry((current) => current + 1)}>Réessayer</Button>
        </div>
      ) : !result ? (
        <p role="status" className="p-4 text-sm text-muted-foreground">Chargement des suivis…</p>
      ) : rows.length === 0 ? (
        <p className="rounded-md border border-border p-4 text-sm text-muted-foreground">Aucun suivi pour ce patient dans cette spécialité.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/60 text-muted-foreground">
              <tr>{["Motif du suivi", "Date prévue", "Statut", "Étapes consignées", "Fiche"].map((label) =>
                <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-3 font-medium">{row.title}</td>
                  <td className="px-4 py-3"><time dateTime={row.scheduledAt}>{formatter.format(new Date(row.scheduledAt))}</time></td>
                  <td className="px-4 py-3"><StatusIndicator value={row.status}>{labels[row.status] ?? "Non renseigné"}</StatusIndicator></td>
                  <td className="px-4 py-3 tabular-nums">{row.workflowProgress ?? "Non renseigné"}</td>
                  <td className="px-4 py-3"><Link className="inline-flex items-center gap-2 font-medium text-primary hover:underline"
                    href={`/${locale}/hospital/${specialty.key}?resource=encounters&suivi=${encodeURIComponent(row.id)}`}
                    aria-label={`Ouvrir le suivi ${row.title}`}><FolderOpen className="size-4" aria-hidden /> Ouvrir</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {result && result.meta.pages > 1 && <nav aria-label="Pages des suivis" className="flex flex-wrap items-center justify-end gap-3 text-sm">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Précédent</Button>
        <span>Page {page} / {result.meta.pages}</span>
        <Button variant="outline" size="sm" disabled={page >= result.meta.pages} onClick={() => setPage(page + 1)}>Suivant</Button>
      </nav>}
    </div>
  );
}
