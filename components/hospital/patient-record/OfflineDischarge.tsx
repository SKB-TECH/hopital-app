"use client";

import { useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

const conditions = {
  STABLE: "Stable", AMELIORE: "Amélioré", GUERI: "Guéri", A_SURVEILLER: "À surveiller",
  TRANSFERE: "Transféré", SORTIE_CONTRE_AVIS: "Sortie contre avis médical",
};
const destinations = {
  DOMICILE: "Domicile", TRANSFERT_AUTRE_STRUCTURE: "Autre établissement", CENTRE_REEDUCATION: "Centre de rééducation",
  SOINS_DOMICILE: "Soins à domicile", AUTRE: "Autre",
};
const initial = { summary: "", diagnosis: "", conditionAtDischarge: "", treatment: "", medications: "", followUp: "", recommendations: "", destination: "" };
const notes = [
  ["diagnosis", "Diagnostic de sortie", true], ["summary", "Résumé de sortie", true],
  ["treatment", "Traitements et actes réalisés", false], ["medications", "Médicaments à la sortie", false],
  ["followUp", "Suivi et rendez-vous", false], ["recommendations", "Consignes", false],
] as const;

export function OfflineDischarge({ stay }: { stay: {
  id?: string; canDischargeOffline?: boolean; localDischarge?: { status: string; summary: string };
} }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState(false);
  const [error, setError] = useState("");
  const complete = draft.summary.trim() && draft.diagnosis.trim() && draft.conditionAtDischarge;
  if (stay.localDischarge?.status === "failed") return <details className="text-sm">
    <summary className="cursor-pointer text-destructive">Sortie à vérifier</summary>
    <p className="whitespace-pre-wrap">{stay.localDischarge.summary}</p>
  </details>;
  if (queued || stay.localDischarge) return <p role="status" className="text-sm">Sortie en attente de contrôle serveur</p>;
  if (!stay.canDischargeOffline || !stay.id) return null;

  async function save() {
    const desktop = (window as Window & { doclynEmbedded?: {
      prepareAdmissionDischarge(id: string, input: typeof initial): Promise<boolean>;
    } }).doclynEmbedded;
    if (!desktop || !stay.id || !complete || saving) return;
    setSaving(true);
    setError("");
    try {
      if (!await desktop.prepareAdmissionDischarge(stay.id, draft)) throw new Error();
      setQueued(true);
      setOpen(false);
    } catch {
      setError("La sortie n’a pas pu être enregistrée sur ce poste.");
    } finally {
      setSaving(false);
    }
  }

  return <>
    <Button variant="outline" type="button" onClick={() => { setDraft(initial); setError(""); setOpen(true); }}>Préparer la sortie</Button>
    <AlertDialog open={open}>
      <AlertDialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
        data-doclyn-unsaved-input={open && (saving || Object.values(draft).some(Boolean)) ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Préparer la sortie du patient</AlertDialogTitle>
          <AlertDialogDescription>Le séjour et le lit seront mis à jour après contrôle du paiement à la reconnexion.</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {notes.map(([key, label, required]) => <label key={key} className="grid gap-1 text-sm">{label}{required && " *"}
            <textarea rows={3} maxLength={8000} disabled={saving} value={draft[key]}
              onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
              className="rounded-md border border-input bg-background p-2" />
          </label>)}
          {([["conditionAtDischarge", "État à la sortie *", conditions], ["destination", "Destination", destinations]] as const).map(([key, label, options]) =>
            <label key={key} className="grid gap-1 text-sm">{label}
              <select value={draft[key]} disabled={saving} onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
                className="rounded-md border border-input bg-background p-2">
                <option value="">Sélectionner</option>
                {Object.entries(options).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>)}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>Annuler</Button>
          <Button disabled={!complete || saving} onClick={() => void save()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
