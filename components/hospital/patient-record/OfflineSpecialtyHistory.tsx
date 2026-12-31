"use client";

import { OfflineSpecialtyCreate, type OfflineDialysisMachine } from "./OfflineSpecialtyCreate";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { StatusIndicator } from "@/components/ui/status-indicator";
import { HOSPITAL_MODULES } from "@/shared/config/hospital-modules";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

const statuses: Record<string, string> = {
  SCHEDULED: "Planifié", IN_PROGRESS: "En cours", COMPLETED: "Terminé", CANCELLED: "Annulé",
};
type Note = { note: string; authorName?: string; recordedAt?: string };
type Step = { key: string; label: string; entry: Note | null; repeatable: boolean; updates: Note[] };
export type OfflineSpecialtyEncounter = {
  id: string; title: string; specialty: string; scheduledAt: string; status: string; canRecordStep: boolean; canChangeStatus?: boolean; pendingStatus?: string;
  steps: Step[]; pendingSteps: Array<{ stepKey: string; status: string; note: string }>;
};

export type OfflineSpecialtyPending = { id: string; title: string; specialty: string; scheduledAt: string; status: string };

export function OfflineSpecialtyHistory({ rows, creatable, pendingCreates, dialysisMachines, embedded }: {
  rows: OfflineSpecialtyEncounter[]; creatable?: string[]; dialysisMachines?: OfflineDialysisMachine[]; pendingCreates?: OfflineSpecialtyPending[]; embedded?: boolean;
}) {
  const [active, setActive] = useState("");
  const [form, setForm] = useState<{ encounterId: string; label: string; step: string }>();
  const [transition, setTransition] = useState<{ id: string; status: "IN_PROGRESS" | "COMPLETED" }>();
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const specialties = HOSPITAL_MODULES.filter(({ key }) => rows.some(({ specialty }) => specialty === key));
  const specialty = specialties.find(({ key }) => key === active) ?? specialties[0];

  async function submit() {
    const desktop = (window as Window & { doclynEmbedded?: {
      changeSpecialtyStatus(id: string, status: string): Promise<boolean>;
      saveSpecialtyStep(id: string, step: string, note: string): Promise<boolean>;
    } }).doclynEmbedded;
    if (!desktop || saving || (!transition && (!form || !note.trim()))) return;
    setSaving(true);
    setError("");
    try {
      const saved = transition ? await desktop.changeSpecialtyStatus(transition.id, transition.status)
        : form && await desktop.saveSpecialtyStep(form.encounterId, form.step, note);
      if (!saved) throw new Error();
      setTransition(undefined);
      setForm(undefined);
      setNote("");
      window.dispatchEvent(new Event("doclyn:patient-copy-updated"));
    } catch {
      setError("Vérifiez le suivi et les observations déjà enregistrées sur ce poste.");
    } finally {
      setSaving(false);
    }
  }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">Suivis spécialisés</h2>
      {embedded && <OfflineSpecialtyCreate creatable={creatable ?? []} machines={dialysisMachines ?? []} />}
      {!!specialties.length && <label className="grid gap-1 text-sm">Spécialité
        <select aria-label="Spécialité" className="rounded-md border border-input bg-background p-2"
          value={specialty?.key} onChange={(event) => setActive(event.target.value)}>
          {specialties.map(({ key, title }) => <option key={key} value={key}>{title}</option>)}
        </select>
      </label>}
    </div>
    {pendingCreates?.map((row) => <p key={row.id} className="rounded-md border border-border p-2 text-sm">
      {row.title} · {new Date(row.scheduledAt).toLocaleString("fr")} · {row.status === "failed" ? "Création à vérifier" : "Création en attente de transmission"}
    </p>)}
    {rows.filter((row) => row.specialty === specialty?.key).map((row) => <details key={row.id} className="rounded-lg border border-border bg-card p-3">
      <summary className="cursor-pointer text-sm">
        <strong>{row.title}</strong> · <time dateTime={row.scheduledAt}>{new Date(row.scheduledAt).toLocaleString("fr")}</time>
        {" · "}<StatusIndicator value={row.status}>{statuses[row.status] ?? row.status}</StatusIndicator>
      </summary>
      {row.pendingStatus ? <p className="mt-2 text-sm text-muted-foreground">
        {row.pendingStatus === "failed" ? "Statut à vérifier" : "Changement de statut en attente de transmission"}
      </p> : embedded && row.canChangeStatus && !row.pendingSteps?.length
        && (row.status === "SCHEDULED" || (row.status === "IN_PROGRESS" && row.steps?.length > 0 && row.steps.every(({ entry }) => entry))) && (
        <Button className="mt-2" type="button" variant="outline" size="sm" onClick={() => {
          setError("");
          setTransition({ id: row.id, status: row.status === "SCHEDULED" ? "IN_PROGRESS" : "COMPLETED" });
        }}>{row.status === "SCHEDULED" ? "Démarrer le suivi" : "Clôturer le suivi"}</Button>
      )}
      <ul className="mt-3 divide-y divide-border">{row.steps?.map((step) => {
        const pending = row.pendingSteps?.find(({ stepKey }) => stepKey === step.key);
        return <li key={step.key} className="space-y-2 py-3 text-sm">
          <h3 className="font-medium">{step.label}</h3>
          {[...(step.entry ? [step.entry] : []), ...step.updates].map((entry, index) => <div key={index}>
            <p className="whitespace-pre-wrap break-words">{entry.note}</p>
            <p className="text-muted-foreground">{entry.authorName}{entry.recordedAt && ` · ${new Date(entry.recordedAt).toLocaleString("fr")}`}</p>
          </div>)}
          {pending ? <div>
            <p className={pending.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
              {pending.status === "failed" ? "Observation à vérifier" : "Observation en attente de transmission"}
            </p>
            <p className="whitespace-pre-wrap break-words">{pending.note}</p>
          </div> : embedded && !row.pendingStatus && row.canRecordStep && (!step.entry || step.repeatable) && <Button type="button" size="sm" variant="outline"
            onClick={() => { setNote(""); setError(""); setForm({ encounterId: row.id, label: step.label, step: step.key }); }}>
            {step.entry ? "Ajouter une observation" : "Consigner l’étape"}
          </Button>}
        </li>;
      })}</ul>
    </details>)}
    {!specialties.length && <p className="text-sm text-muted-foreground">Aucun suivi spécialisé dans la copie locale.</p>}
    <AlertDialog open={Boolean(form || transition)}>
      <AlertDialogContent data-doclyn-unsaved-input={transition || (form && (note.trim() || saving)) ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{transition ? (transition.status === "IN_PROGRESS" ? "Démarrer le suivi" : "Clôturer le suivi") : form?.label}</AlertDialogTitle>
          <AlertDialogDescription>{transition ? "Le changement de statut sera transmis à la reconnexion." : "L’observation sera transmise automatiquement à la reconnexion."}</AlertDialogDescription>
        </AlertDialogHeader>
        {!transition && <label className="grid gap-2 text-sm">Observation
          <textarea className="rounded-md border border-input bg-background p-3" rows={5} maxLength={2000}
            value={note} disabled={saving} onChange={(event) => setNote(event.target.value)} />
        </label>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => { setForm(undefined); setTransition(undefined); }}>Annuler</Button>
          <Button disabled={saving || (!transition && !note.trim())} onClick={() => void submit()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
