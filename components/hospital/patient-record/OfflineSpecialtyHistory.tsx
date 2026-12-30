"use client";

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
  id: string; title: string; specialty: string; scheduledAt: string; status: string; canRecordStep: boolean;
  steps: Step[]; pendingSteps: Array<{ stepKey: string; status: string; note: string }>;
};

export function OfflineSpecialtyHistory({ rows, embedded }: { rows: OfflineSpecialtyEncounter[]; embedded?: boolean }) {
  const [active, setActive] = useState("");
  const [form, setForm] = useState<{ encounterId: string; label: string; step: string }>();
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const specialties = HOSPITAL_MODULES.filter(({ key }) => rows.some(({ specialty }) => specialty === key));
  const specialty = specialties.find(({ key }) => key === active) ?? specialties[0];

  async function submit() {
    const desktop = (window as Window & { doclynEmbedded?: {
      saveSpecialtyStep(id: string, step: string, note: string): Promise<boolean>;
    } }).doclynEmbedded;
    if (!form || !desktop || saving || !note.trim()) return;
    setSaving(true);
    setError("");
    try {
      if (!await desktop.saveSpecialtyStep(form.encounterId, form.step, note)) throw new Error();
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
      {!!specialties.length && <label className="grid gap-1 text-sm">Spécialité
        <select aria-label="Spécialité" className="rounded-md border border-input bg-background p-2"
          value={specialty?.key} onChange={(event) => setActive(event.target.value)}>
          {specialties.map(({ key, title }) => <option key={key} value={key}>{title}</option>)}
        </select>
      </label>}
    </div>
    {rows.filter((row) => row.specialty === specialty?.key).map((row) => <details key={row.id} className="rounded-lg border border-border bg-card p-3">
      <summary className="cursor-pointer text-sm">
        <strong>{row.title}</strong> · <time dateTime={row.scheduledAt}>{new Date(row.scheduledAt).toLocaleString("fr")}</time>
        {" · "}<StatusIndicator value={row.status}>{statuses[row.status] ?? row.status}</StatusIndicator>
      </summary>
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
          </div> : embedded && row.canRecordStep && (!step.entry || step.repeatable) && <Button type="button" size="sm" variant="outline"
            onClick={() => { setNote(""); setError(""); setForm({ encounterId: row.id, label: step.label, step: step.key }); }}>
            {step.entry ? "Ajouter une observation" : "Consigner l’étape"}
          </Button>}
        </li>;
      })}</ul>
    </details>)}
    {!specialties.length && <p className="text-sm text-muted-foreground">Aucun suivi spécialisé dans la copie locale.</p>}
    <AlertDialog open={Boolean(form)}>
      <AlertDialogContent data-doclyn-unsaved-input={form && (note.trim() || saving) ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{form?.label}</AlertDialogTitle>
          <AlertDialogDescription>L’observation sera transmise automatiquement à la reconnexion.</AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-2 text-sm">Observation
          <textarea className="rounded-md border border-input bg-background p-3" rows={5} maxLength={2000}
            value={note} disabled={saving} onChange={(event) => setNote(event.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setForm(undefined)}>Annuler</Button>
          <Button disabled={saving || !note.trim()} onClick={() => void submit()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
