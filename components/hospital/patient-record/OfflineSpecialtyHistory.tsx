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
  id: string; title: string; specialty: string; previousEncounterId?: string; scheduledAt: string; status: string; canRecordStep: boolean; canChangeStatus?: boolean; pendingStatus?: string; pendingStatusNote?: string; dialysisMachineId?: string | null; plannedMinutes?: number | null; pendingSchedule?: { title: string; scheduledAt: string; plannedMinutes?: number };
  canLinkDocument?: boolean; documentIds?: string[]; pendingDocuments?: { documentId: string; title: string; status: string }[];
  steps: Step[]; pendingSteps: Array<{ stepKey: string; status: string; note: string }>;
};

export type OfflineSpecialtyPending = { id: string; title: string; specialty: string; scheduledAt: string; status: string; previousEncounterId?: string };

export type OfflineSpecialtyFailure = { id: string; kind: string; title?: string; reason?: string; note?: string; scheduledAt?: string };
const operationLabels: Record<string, string> = {
  "specialty-create": "Création", "specialty-status": "Modification du suivi",
  "specialty-step": "Observation", "specialty-document": "Rattachement de document",
};

export function OfflineSpecialtyHistory({ rows, failures, documents, creatable, pendingCreates, dialysisMachines, embedded }: {
  rows: OfflineSpecialtyEncounter[]; failures: OfflineSpecialtyFailure[]; documents: Record<string, unknown>[]; creatable?: string[]; dialysisMachines?: OfflineDialysisMachine[]; pendingCreates?: OfflineSpecialtyPending[]; embedded?: boolean;
}) {
  const [active, setActive] = useState("");
  const [form, setForm] = useState<{ encounterId: string; label: string; step: string }>();
  const [transition, setTransition] = useState<{ id: string; status: "IN_PROGRESS" | "COMPLETED" | "CANCELLED" }>();
  const [discard, setDiscard] = useState<OfflineSpecialtyFailure>();
  const [discardError, setDiscardError] = useState("");
  const [schedule, setSchedule] = useState<{ id: string; title: string; date: string; dialysis?: boolean; machineId: string; originalMachineId?: string | null; minutes: string }>();
  const scheduleMinutes = Number(schedule?.minutes);
  const scheduleReady = Boolean(schedule?.title.trim() && schedule.date &&
    (!schedule.dialysis || (schedule.machineId && Number.isInteger(scheduleMinutes) && scheduleMinutes >= 1 && scheduleMinutes <= 1440)));
  const [link, setLink] = useState<OfflineSpecialtyEncounter>();
  const [documentId, setDocumentId] = useState("");
  const availableDocuments = documents.filter((document) =>
    typeof document.id === "string" && !document.localDocumentStatus);
  function unlinkedDocuments(encounter: OfflineSpecialtyEncounter) {
    return availableDocuments.filter((document) => !encounter.documentIds?.includes(String(document.id))
      && !encounter.pendingDocuments?.some((pending) => pending.documentId === document.id));
  }

  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const specialties = HOSPITAL_MODULES.filter(({ key }) => rows.some(({ specialty }) => specialty === key));
  const specialty = specialties.find(({ key }) => key === active) ?? specialties[0];

  async function submit() {
    const desktop = (window as Window & { doclynEmbedded?: {
      rescheduleSpecialty(id: string, input: { title: string; scheduledAt: string; dialysisMachineId?: string; plannedMinutes?: number }): Promise<boolean>;
      linkSpecialtyDocument(id: string, documentId: string): Promise<boolean>;
      changeSpecialtyStatus(id: string, status: string, note?: string): Promise<boolean>;
      saveSpecialtyStep(id: string, step: string, note: string): Promise<boolean>;
    } }).doclynEmbedded;
    if (!desktop || saving || (!transition && !link && !schedule && (!form || !note.trim())) || (schedule && !scheduleReady) || (link && !documentId) || (transition?.status === "CANCELLED" && !note.trim())) return;
    setSaving(true);
    setError("");
    try {
      const saved = transition ? await desktop.changeSpecialtyStatus(transition.id, transition.status, transition.status === "CANCELLED" ? note : undefined)
        : schedule ? await desktop.rescheduleSpecialty(schedule.id, {
          title: schedule.title, scheduledAt: new Date(schedule.date).toISOString(),
          ...(schedule.dialysis && { dialysisMachineId: schedule.machineId, plannedMinutes: scheduleMinutes }),
        })
        : link ? await desktop.linkSpecialtyDocument(link.id, documentId)
        : form && await desktop.saveSpecialtyStep(form.encounterId, form.step, note);
      if (!saved) throw new Error();
      setTransition(undefined);
      setSchedule(undefined);
      setLink(undefined);
      setDocumentId("");
      setForm(undefined);
      setNote("");
      window.dispatchEvent(new Event("doclyn:patient-copy-updated"));
    } catch {
      setError(link ? "Vérifiez le suivi et le document disponible sur ce poste." : "Vérifiez le suivi et les observations déjà enregistrées sur ce poste.");
    } finally {
      setSaving(false);
    }
  }

  async function discardFailure() {
    const desktop = (window as Window & { doclynEmbedded?: {
      discardSpecialtyOperation(id: string): Promise<boolean>;
    } }).doclynEmbedded;
    if (!desktop || !discard || saving) return;
    setSaving(true);
    setDiscardError("");
    try {
      if (!await desktop.discardSpecialtyOperation(discard.id)) throw new Error();
      setDiscard(undefined);
      window.dispatchEvent(new Event("doclyn:patient-copy-updated"));
    } catch {
      setDiscardError("Ce retrait est indisponible. Actualisez le dossier.");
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
    {failures.length > 0 && <section className="space-y-2 rounded-lg border border-border p-3" aria-label="Opérations à vérifier">
      <h3 className="font-semibold">Opérations à vérifier</h3>
      {failures.map((item) => <div key={item.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-border pt-2 text-sm">
        <div className="min-w-0 space-y-1">
          <p className="font-medium">{operationLabels[item.kind]}{item.title && ` · ${item.title}`}</p>
          <p className="text-destructive">{item.reason ?? "Le serveur a refusé cette opération."}</p>
          {item.scheduledAt && <p>{new Date(item.scheduledAt).toLocaleString("fr")}</p>}
          {item.note && <p className="whitespace-pre-wrap break-words">{item.note}</p>}
        </div>
        {embedded && <Button size="sm" variant="outline" onClick={() => { setDiscardError(""); setDiscard(item); }}>Retirer de la file</Button>}
      </div>)}
    </section>}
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
        {row.pendingSchedule && <span className="mt-1 block">{row.pendingSchedule.title} · {new Date(row.pendingSchedule.scheduledAt).toLocaleString("fr")}</span>}
        {row.pendingStatusNote && <span className="mt-1 block whitespace-pre-wrap">{row.pendingStatusNote}</span>}
      </p> : embedded && row.canChangeStatus && !row.pendingSteps?.length && !row.pendingDocuments?.length
        && (row.status === "SCHEDULED" || (row.status === "IN_PROGRESS" && row.steps?.length > 0 && row.steps.every(({ entry }) => entry))) && (
        <Button className="mt-2" type="button" variant="outline" size="sm" onClick={() => {
          setError("");
          setTransition({ id: row.id, status: row.status === "SCHEDULED" ? "IN_PROGRESS" : "COMPLETED" });
        }}>{row.status === "SCHEDULED" ? "Démarrer le suivi" : "Clôturer le suivi"}</Button>
      )}
      {embedded && row.canChangeStatus && row.status === "SCHEDULED" && !row.pendingStatus && !row.pendingDocuments?.length && (
        <Button className="mt-2 ml-2" type="button" size="sm" variant="outline" onClick={() => {
          const date = new Date(row.scheduledAt);
          setError("");
          setSchedule({ id: row.id, title: row.title, dialysis: row.specialty === "dialysis",
            originalMachineId: row.dialysisMachineId, machineId: row.dialysisMachineId ?? "", minutes: String(row.plannedMinutes ?? ""), date: Number.isFinite(date.getTime())
            ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "" });
        }}>Replanifier</Button>
      )}
      {embedded && row.canChangeStatus && ["SCHEDULED", "IN_PROGRESS"].includes(row.status)
        && !row.pendingStatus && !row.pendingSteps?.length && !row.pendingDocuments?.length && (
        <Button className="mt-2 ml-2" type="button" size="sm" variant="outline" onClick={() => {
          setNote("");
          setError("");
          setTransition({ id: row.id, status: "CANCELLED" });
        }}>Annuler le suivi</Button>
      )}
      {row.previousEncounterId && rows.some(({ id }) => id === row.previousEncounterId) && (
        <p className="mt-2 text-sm text-muted-foreground">Suivi précédent · {rows.find(({ id }) => id === row.previousEncounterId)?.title}</p>
      )}
      {embedded && row.status === "COMPLETED" && !pendingCreates?.some(({ previousEncounterId }) => previousEncounterId === row.id)
        && !rows.some((next) => next.previousEncounterId === row.id && ["SCHEDULED", "IN_PROGRESS"].includes(next.status)) && (
        <div className="mt-2"><OfflineSpecialtyCreate creatable={creatable ?? []} machines={dialysisMachines ?? []} previous={row} /></div>
      )}
      {availableDocuments.filter((document) => row.documentIds?.includes(String(document.id))).map((document) => (
        <p key={String(document.id)} className="mt-2 text-sm text-muted-foreground">Document lié · {String(document.title ?? "Document médical")}</p>
      ))}
      {row.pendingDocuments?.map((document) => (
        <p key={document.documentId} className={document.status === "failed" ? "mt-2 text-sm text-destructive" : "mt-2 text-sm text-muted-foreground"}>
          {document.title} · {document.status === "failed" ? "Rattachement à vérifier" : "Rattachement en attente"}
        </p>
      ))}
      {embedded && row.canLinkDocument && ["SCHEDULED", "IN_PROGRESS"].includes(row.status) && !row.pendingStatus && unlinkedDocuments(row).length > 0 && (
        <Button className="mt-2" variant="outline" size="sm" onClick={() => { setError(""); setLink(row); setDocumentId(""); }}>
          Lier un document
        </Button>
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
    <AlertDialog open={Boolean(discard)}>
      <AlertDialogContent data-doclyn-unsaved-input={discard ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Retirer cette opération locale ?</AlertDialogTitle>
          <AlertDialogDescription>La saisie sera supprimée de la file SQLite de ce poste.</AlertDialogDescription>
        </AlertDialogHeader>
        {discardError && <p role="alert" className="text-sm text-destructive">{discardError}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setDiscard(undefined)}>Conserver</Button>
          <Button variant="destructive" disabled={saving} onClick={() => void discardFailure()}>Retirer de la file</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <AlertDialog open={Boolean(form || transition || link || schedule)}>
      <AlertDialogContent data-doclyn-unsaved-input={transition || link || schedule || (form && (note.trim() || saving)) ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{transition ? (transition.status === "CANCELLED" ? "Annuler le suivi" : transition.status === "IN_PROGRESS" ? "Démarrer le suivi" : "Clôturer le suivi") : schedule ? "Replanifier le suivi" : link ? "Lier un document au suivi" : form?.label}</AlertDialogTitle>
          <AlertDialogDescription>{transition ? "Le changement de statut sera transmis à la reconnexion." : schedule ? "Le nouveau créneau sera vérifié à la reconnexion." : link ? "Le rattachement sera transmis à la reconnexion." : "L’observation sera transmise automatiquement à la reconnexion."}</AlertDialogDescription>
        </AlertDialogHeader>
        {schedule && <>
          <label className="grid gap-2 text-sm">Motif du suivi
            <input className="rounded-md border border-input bg-background p-2" value={schedule.title} maxLength={200}
              onChange={(event) => setSchedule({ ...schedule, title: event.target.value })} disabled={saving} />
          </label>
          <label className="grid gap-2 text-sm">Date et heure du nouveau créneau
            <input className="rounded-md border border-input bg-background p-2" type="datetime-local" value={schedule.date}
              onChange={(event) => setSchedule({ ...schedule, date: event.target.value })} disabled={saving} />
          </label>
          {schedule.dialysis && <>
            <label className="grid gap-2 text-sm">Machine de dialyse
              <select className="rounded-md border border-input bg-background p-2" value={schedule.machineId} disabled={saving}
                onChange={(event) => setSchedule({ ...schedule, machineId: event.target.value })}>
                <option value="">Choisir une machine</option>
                {schedule.originalMachineId && !dialysisMachines?.some(({ id }) => id === schedule.originalMachineId) &&
                  <option value={schedule.originalMachineId}>Machine actuelle</option>}
                {dialysisMachines?.map(({ id, code, name }) => <option key={id} value={id}>{code} · {name}</option>)}
              </select>
            </label>
            <label className="grid gap-2 text-sm">Durée du créneau en minutes
              <input className="rounded-md border border-input bg-background p-2" type="number" min={1} max={1440}
                value={schedule.minutes} onChange={(event) => setSchedule({ ...schedule, minutes: event.target.value })} disabled={saving} />
            </label>
          </>}
        </>}
        {link && <label className="grid gap-2 text-sm">Document du patient
          <select className="rounded-md border border-input bg-background p-2" value={documentId}
            onChange={(event) => setDocumentId(event.target.value)} disabled={saving}>
            <option value="">Choisir un document</option>
            {unlinkedDocuments(link).map((document) => <option key={String(document.id)} value={String(document.id)}>
              {String(document.title ?? "Document médical")}
            </option>)}
          </select>
        </label>}
        {(!transition || transition.status === "CANCELLED") && !link && !schedule && <label className="grid gap-2 text-sm">{transition ? "Motif de l’annulation" : "Observation"}
          <textarea className="rounded-md border border-input bg-background p-3" rows={5} maxLength={2000}
            value={note} disabled={saving} onChange={(event) => setNote(event.target.value)} />
        </label>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => { setForm(undefined); setTransition(undefined); setLink(undefined); setSchedule(undefined); }}>Annuler</Button>
          <Button disabled={saving || (schedule ? !scheduleReady : link ? !documentId : (!transition || transition.status === "CANCELLED") && !note.trim())} onClick={() => void submit()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
