"use client";

import { useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

export type LocalAdmissionOptions = {
  beds: Array<{ id: string; code: string; facilityName: string; ward?: string; room?: string }>;
  practitioners: Array<{ id: string; name: string }>;
  truncated: boolean;
};
export type LocalAdmissionPending = { status: string; reason: string; reviewReason?: string };

export function OfflineAdmission({ options, pending, hasStay }: {
  options?: LocalAdmissionOptions;
  pending?: LocalAdmissionPending;
  hasStay: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [bedId, setBedId] = useState("");
  const [practitionerId, setPractitionerId] = useState("");
  const [reason, setReason] = useState("");
  const [queued, setQueued] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  if (pending?.status === "failed") return <details className="text-sm">
    <summary className="cursor-pointer text-destructive">Admission à vérifier</summary>
    <p>{pending.reviewReason}</p>
    <p className="whitespace-pre-wrap">{pending.reason}</p>
  </details>;
  if (hasStay) return null;
  if (pending || queued) return <p role="status" className="text-sm text-muted-foreground">Admission en attente de confirmation du lit</p>;
  if (!options) return null;
  if (!options.beds.length || !options.practitioners.length) {
    return <p className="text-sm text-muted-foreground">Aucun lit ou médecin disponible dans la copie locale.</p>;
  }

  async function save() {
    const local = (window as Window & { doclynEmbedded?: {
      prepareAdmission(input: { bedId: string; practitionerId: string; reason: string }): Promise<boolean>;
    } }).doclynEmbedded;
    if (!local || saving || !bedId || !practitionerId || !reason.trim()) return;
    setSaving(true);
    setError("");
    try {
      if (!await local.prepareAdmission({ bedId, practitionerId, reason })) throw new Error();
      setQueued(true);
      setOpen(false);
    } catch {
      setError("L’admission n’a pas pu être enregistrée. Vérifiez le lit et le médecin sélectionnés.");
    } finally {
      setSaving(false);
    }
  }

  return <>
    <Button variant="outline" onClick={() => { setBedId(""); setPractitionerId(""); setReason(""); setError(""); setOpen(true); }}>Préparer une admission</Button>
    <AlertDialog open={open}>
      <AlertDialogContent data-doclyn-unsaved-input={open && (bedId || practitionerId || reason.trim() || saving) ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Préparer une admission</AlertDialogTitle>
          <AlertDialogDescription>Le lit sera attribué après vérification de sa disponibilité à la reconnexion.</AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-1 text-sm">Lit
          <select className="rounded-md border border-input bg-background p-2" value={bedId}
            onChange={(event) => setBedId(event.target.value)} disabled={saving}>
            <option value="">Sélectionner un lit</option>
            {options.beds.map((bed) => <option key={bed.id} value={bed.id}>
              {[bed.facilityName, bed.ward, bed.room, bed.code].filter(Boolean).join(" · ")}
            </option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Médecin responsable
          <select className="rounded-md border border-input bg-background p-2" value={practitionerId}
            onChange={(event) => setPractitionerId(event.target.value)} disabled={saving}>
            <option value="">Sélectionner un médecin</option>
            {options.practitioners.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Motif d’admission
          <textarea className="rounded-md border border-input bg-background p-2" value={reason}
            onChange={(event) => setReason(event.target.value)} rows={4} maxLength={8000} disabled={saving} />
        </label>
        {options.truncated && <p className="text-sm text-muted-foreground">La copie locale des options est partielle.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>Annuler</Button>
          <Button disabled={saving || !bedId || !practitionerId || !reason.trim()} onClick={() => void save()}>
            Enregistrer sur ce poste
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
