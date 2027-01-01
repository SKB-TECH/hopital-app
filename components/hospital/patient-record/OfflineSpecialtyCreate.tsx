"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { HOSPITAL_MODULES } from "@/shared/config/hospital-modules";

export type OfflineDialysisMachine = { id: string; code: string; name: string };

export function OfflineSpecialtyCreate({ creatable, machines, previous }: { creatable: string[]; machines: OfflineDialysisMachine[]; previous?: { id: string; specialty: string; title: string; scheduledAt: string } }) {
  const specialties = HOSPITAL_MODULES.filter(({ key }) => creatable.includes(key) && (!previous || previous.specialty === key) && (key !== "dialysis" || machines.length > 0));
  const [open, setOpen] = useState(false);
  const [specialty, setSpecialty] = useState("");
  const [title, setTitle] = useState("");
  const [machineId, setMachineId] = useState("");
  const [minutes, setMinutes] = useState("");
  const [date, setDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const dialysis = specialty === "dialysis";
  const duration = Number(minutes);
  const ready = Boolean(title.trim() && date && specialty &&
    (!dialysis || (machineId && Number.isInteger(duration) && duration >= 1 && duration <= 1440)));

  async function save() {
    const bridge = (window as Window & { doclynEmbedded?: {
      createSpecialtyEncounter(input: { specialty: string; title: string; scheduledAt: string; dialysisMachineId?: string; plannedMinutes?: number; previousEncounterId?: string }): Promise<boolean>;
    } }).doclynEmbedded;
    if (!bridge || saving || !ready) return;
    const scheduledAt = new Date(date);
    if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
      setError("Choisissez une date et une heure à venir.");
      return;
    }
    if (previous && scheduledAt.getTime() <= Date.parse(previous.scheduledAt)) {
      setError("Le nouveau créneau doit suivre la date du suivi précédent.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (!await bridge.createSpecialtyEncounter({ specialty, title, scheduledAt: scheduledAt.toISOString(), previousEncounterId: previous?.id,
        ...(dialysis && { dialysisMachineId: machineId, plannedMinutes: duration }) })) throw new Error();
      setOpen(false);
      window.dispatchEvent(new Event("doclyn:patient-copy-updated"));
    } catch {
      setError("Impossible d’enregistrer ce suivi sur le poste. Vérifiez la spécialité, la date et les suivis en attente.");
    } finally {
      setSaving(false);
    }
  }

  if (!specialties.length) return null;
  return <>
    <Button variant="outline" onClick={() => {
      setSpecialty(specialties[0].key);
      setMachineId("");
      setMinutes("");
      setTitle("");
      setDate("");
      setError("");
      setOpen(true);
    }}>{previous ? "Planifier le prochain suivi" : "Planifier un suivi"}</Button>
    <AlertDialog open={open}>
      <AlertDialogContent data-doclyn-unsaved-input={open && (title.trim() || date || saving) ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{previous ? "Planifier le prochain suivi" : "Planifier un suivi spécialisé"}</AlertDialogTitle>
          <AlertDialogDescription>{dialysis ? "La machine et le créneau seront confirmés à la reconnexion." : "Le suivi sera transmis automatiquement à la reconnexion."}</AlertDialogDescription>
        </AlertDialogHeader>
        {previous && <p className="text-sm text-muted-foreground">Suivi précédent · {previous.title}</p>}
        <label className="grid gap-1 text-sm">Spécialité
          <select className="rounded-md border border-input bg-card p-2" value={specialty} disabled={saving}
            onChange={(event) => setSpecialty(event.target.value)}>
            {specialties.map(({ key, title }) => <option key={key} value={key}>{title}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Motif du suivi
          <input className="rounded-md border border-input bg-card p-2" value={title} maxLength={200} disabled={saving}
            onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">Date et heure
          <input className="rounded-md border border-input bg-card p-2" type="datetime-local" value={date} disabled={saving}
            onChange={(event) => setDate(event.target.value)} />
        </label>
        {dialysis && <>
          <label className="grid gap-1 text-sm">Machine de dialyse
            <select className="rounded-md border border-input bg-card p-2" value={machineId} disabled={saving}
              onChange={(event) => setMachineId(event.target.value)}>
              <option value="">Choisir une machine</option>
              {machines.map(({ id, code, name }) => <option key={id} value={id}>{code} · {name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Durée du créneau en minutes
            <input className="rounded-md border border-input bg-card p-2" type="number" min={1} max={1440}
              value={minutes} disabled={saving} onChange={(event) => setMinutes(event.target.value)} />
          </label>
        </>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>Annuler</Button>
          <Button disabled={saving || !ready} onClick={() => void save()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
