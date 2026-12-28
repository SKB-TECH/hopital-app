"use client";

import { useEffect, useState } from "react";
import { Check, Circle, ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SpecialtyDocuments, type LinkedDocument } from "./SpecialtyDocuments";
import { Input } from "@/components/ui/input";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";

type Entry = { recordedAt: string; authorName: string; note: string };

type Workflow = {
  status: string;
  updatedAt: string;
  patientId: string;
  linkedDocuments?: LinkedDocument[];
  statusHistory?: (Entry & { status: string })[];
  linkedEncounters?: { id: string; title: string; scheduledAt: string; status: string; previous: boolean }[];
  workflowSteps: {
    key: string;
    label: string;
    entry: Entry | null;
    repeatable?: boolean;
    updates?: (Entry & { id: string })[];
  }[];
};

const followUpStatus: Record<string, string> = {
  SCHEDULED: "Planifié", IN_PROGRESS: "En cours", COMPLETED: "Terminé", CANCELLED: "Annulé",
};

const statusActions = {
  IN_PROGRESS: "Démarrer le suivi",
  COMPLETED: "Terminer le suivi",
  CANCELLED: "Annuler le suivi",
};

const dateFormat = new Intl.DateTimeFormat("fr", { dateStyle: "medium", timeStyle: "short" });

export function SpecialtyWorkflowPanel({ endpoint, locale, canReadDocuments, canUpdate, onSaved, onPlan, onOpenLinked }: {
  endpoint: string;
  locale: string;
  canReadDocuments: boolean;
  canUpdate: boolean;
  onSaved: (status?: string) => void;
  onPlan?: () => void;
  onOpenLinked: (id: string) => Promise<void>;
}) {
  const [workflow, setWorkflow] = useState<Workflow>();
  const [transition, setTransition] = useState<keyof typeof statusActions>();
  const [statusNote, setStatusNote] = useState("");
  const [draft, setDraft] = useState<{ key: string; updateId?: string }>();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    api.get<Workflow>(endpoint, { signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setWorkflow(data); })
      .catch((failure) => { if (!request.signal.aborted) setError(userErrorMessage(failure)); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [endpoint, revision]);

  function refresh() {
    setError("");
    setLoading(true);
    setRevision((current) => current + 1);
  }

  async function saveStep() {
    if (!draft || (draft.updateId && !note.trim())) return;
    setSaving(true);
    setError("");
    try {
      await api.patch(`${endpoint}/steps/${draft.key}`, { note, updateId: draft.updateId });
      clearNote();
      onSaved();
      refresh();
    } catch (failure) {
      setError(userErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  async function saveStatus() {
    if (!workflow || !transition || (transition === "CANCELLED" && !statusNote.trim())) return;
    setSaving(true);
    setError("");
    try {
      await api.patch(endpoint, { status: transition, statusNote, expectedUpdatedAt: workflow.updatedAt });
      onSaved(transition);
      setTransition(undefined);
      setStatusNote("");
      refresh();
    } catch (failure) {
      setError(userErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  async function openLinked(id: string) {
    setLoading(true);
    setError("");
    try {
      await onOpenLinked(id);
    } catch (failure) {
      setError(userErrorMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  function clearNote() {
    setDraft(undefined);
    setNote("");
  }

  const links = workflow?.linkedEncounters ?? [];

  return (
    <section className="mx-4 mt-5 overflow-hidden rounded-xl border border-border sm:mx-7" aria-label="Étapes du suivi">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-3">
        <h3 className="flex items-center gap-2 font-semibold text-foreground">
          <ClipboardList className="size-4 text-muted-foreground" aria-hidden /> Étapes du suivi
        </h3>
        {workflow && <span className="text-sm tabular-nums text-muted-foreground">
          {workflow.workflowSteps.filter((step) => step.entry).length} / {workflow.workflowSteps.length} consignées
        </span>}
      </header>
      {loading && <p className="px-4 py-3 text-sm text-muted-foreground" role="status">Chargement des étapes…</p>}
      {error && <div className="flex flex-wrap items-center gap-2 px-4 py-3" role="alert">
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" size="sm" type="button" onClick={refresh}>Actualiser</Button>
      </div>}
      {workflow && <div className="space-y-3 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p>Statut du suivi · <strong>{followUpStatus[workflow.status]}</strong></p>
          {canUpdate && !transition && ["SCHEDULED", "IN_PROGRESS"].includes(workflow.status) && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" type="button" disabled={loading || Boolean(draft)} onClick={() => setTransition(workflow.status === "SCHEDULED" ? "IN_PROGRESS" : "COMPLETED")}>
                {workflow.status === "SCHEDULED" ? statusActions.IN_PROGRESS : statusActions.COMPLETED}
              </Button>
              <Button size="sm" variant="outline" type="button" disabled={loading || Boolean(draft)} onClick={() => setTransition("CANCELLED")}>
                {statusActions.CANCELLED}
              </Button>
            </div>
          )}
        </div>
        {transition && <form className="space-y-2 rounded-lg border border-border bg-muted/40 p-3"
          onSubmit={(event) => { event.preventDefault(); if (!saving && !loading) void saveStatus(); }}>
          <p className="text-sm font-semibold">{statusActions[transition]}</p>
          {transition === "COMPLETED" && <p className="text-sm text-muted-foreground">La clôture termine la saisie des étapes pour ce suivi.</p>}
          {transition !== "IN_PROGRESS" && <label className="block space-y-1 text-sm">
            <span>{transition === "CANCELLED" ? "Motif de l’annulation" : "Note de clôture (facultative)"}</span>
            <Input value={statusNote} onChange={(event) => setStatusNote(event.target.value)} maxLength={2000}
              required={transition === "CANCELLED"} disabled={saving} />
          </label>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="outline" disabled={saving}
              onClick={() => { setTransition(undefined); setStatusNote(""); }}>Retour</Button>
            <Button type="submit" size="sm" disabled={loading || saving || (transition === "CANCELLED" && !statusNote.trim())}>
              {saving ? "Enregistrement…" : "Confirmer"}
            </Button>
          </div>
        </form>}
        {Boolean(workflow.statusHistory?.length) && <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Historique des statuts</summary>
          <ol className="mt-2 space-y-2 border-l border-border pl-3">
            {workflow.statusHistory?.map((entry) => (
              <li key={entry.status}>
                <strong>{followUpStatus[entry.status]}</strong>
                <p className="text-muted-foreground">{entry.authorName} · <time dateTime={entry.recordedAt}>{dateFormat.format(new Date(entry.recordedAt))}</time></p>
                {entry.note && <p className="break-words">{entry.note}</p>}
              </li>
            ))}
          </ol>
        </details>}
      </div>}
      {workflow && <ol className="divide-y divide-border">
        {workflow.workflowSteps.map(({ key, label, entry, repeatable, updates = [] }) => (
          <li key={key} className="flex items-start gap-3 px-4 py-3">
            {entry ? <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Consignée" />
              : <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label="À consigner" />}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">{label}</p>
              {entry && <p className="mt-1 text-sm text-muted-foreground">
                {entry.authorName} · <time dateTime={entry.recordedAt}>{dateFormat.format(new Date(entry.recordedAt))}</time>
              </p>}
              {entry?.note && <p className="mt-1 break-words text-sm text-foreground">{entry.note}</p>}
              {updates.length > 0 && <ul className="mt-3 space-y-2 border-l border-border pl-3">
                {updates.map((item) => <li key={item.id} className="text-sm">
                  <p className="text-muted-foreground">{item.authorName} · <time dateTime={item.recordedAt}>{dateFormat.format(new Date(item.recordedAt))}</time></p>
                  <p className="break-words">{item.note}</p>
                </li>)}
              </ul>}
              {draft?.key === key && (!entry || draft.updateId) && workflow.status === "IN_PROGRESS" && canUpdate && <form
                className="mt-2 flex flex-wrap gap-2"
                onSubmit={(event) => { event.preventDefault(); if (!saving && !loading) void saveStep(); }}
              >
                <Input className="min-w-48 flex-1" aria-label={`Commentaire pour ${label}`} placeholder={draft.updateId ? "Saisir une observation" : "Commentaire facultatif"}
                  value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} disabled={saving} />
                <Button size="sm" variant="outline" type="button" disabled={saving} onClick={clearNote}>Annuler</Button>
                <Button size="sm" type="submit" disabled={saving || loading || Boolean(draft.updateId && !note.trim())}>{saving ? "Enregistrement…" : "Enregistrer"}</Button>
              </form>}
            </div>
            {(!entry || repeatable) && !draft && !transition && workflow.status === "IN_PROGRESS" && canUpdate && <Button
              size="sm" variant="outline" type="button" disabled={loading} aria-label={`${entry ? "Ajouter une observation" : "Consigner"} · ${label}`}
              onClick={() => setDraft({ key, updateId: entry ? newObservationId() : undefined })}
            >{entry ? "Ajouter une observation" : "Consigner"}</Button>}
          </li>
        ))}
      </ol>}
      {workflow && canReadDocuments && workflow.linkedDocuments && <SpecialtyDocuments
        endpoint={endpoint} locale={locale} patientId={workflow.patientId} documents={workflow.linkedDocuments}
        editable={canUpdate && ["SCHEDULED", "IN_PROGRESS"].includes(workflow.status)}
        onLinked={() => { onSaved(); refresh(); }} />}
      {workflow && (links.length > 0 || (workflow.status === "COMPLETED" && onPlan)) && (
        <div className="space-y-3 border-t border-border px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-foreground">Continuité du suivi</h4>
            {workflow.status === "COMPLETED" && onPlan &&
              !links.some((link) => !link.previous && ["SCHEDULED", "IN_PROGRESS"].includes(link.status)) &&
              <Button type="button" size="sm" onClick={onPlan}>Planifier le prochain suivi</Button>}
          </div>
          {links.map((link) => (
            <button key={link.id} type="button" disabled={loading || saving} onClick={() => void openLinked(link.id)}
              className="block w-full rounded-md border border-border px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50">
              <span className="block font-medium">{link.title}</span>
              <span className="text-muted-foreground">{link.previous ? "Suivi précédent" : "Suivi suivant"} · {dateFormat.format(new Date(link.scheduledAt))} · {followUpStatus[link.status] ?? "Statut indisponible"}</span>
            </button>
          ))}
        </div>
      )}
      {workflow?.status === "SCHEDULED" && canUpdate && <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
        Passez le suivi en cours pour consigner une étape.
      </p>}
    </section>
  );
}

function newObservationId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
