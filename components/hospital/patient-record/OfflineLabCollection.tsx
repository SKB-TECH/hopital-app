"use client";

import { useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

const sampleTypes = { BLOOD: "Sang", URINE: "Urine", STOOL: "Selles", SALIVA: "Salive", TISSUE: "Tissu", OTHER: "Autre" };

export function OfflineLabCollection({ order }: { order: { id: string; status?: string; canCollectOffline?: boolean; localLabCollection?: string } }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState("");
  const [barcode, setBarcode] = useState("");
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    const local = (window as Window & { doclynEmbedded?: {
      collectLabSample(id: string, type: string, barcode: string): Promise<boolean>;
    } }).doclynEmbedded;
    if (!local || saving || !type) return;
    setSaving(true);
    setError("");
    try {
      if (!await local.collectLabSample(order.id, type, barcode)) throw new Error();
      setQueued(true);
      setOpen(false);
    } catch {
      setError("Impossible d’enregistrer le prélèvement. Vérifiez la demande et le code-barres.");
    } finally {
      setSaving(false);
    }
  }

  if (order.localLabCollection === "failed") return <p className="text-sm text-destructive">Prélèvement à vérifier</p>;
  if (order.status !== "ORDERED") return null;
  if (order.localLabCollection || queued) return <p className="text-sm text-muted-foreground">Prélèvement en attente de transmission</p>;
  if (!order.canCollectOffline) return null;

  return <>
    <Button type="button" variant="outline" size="sm" className="mt-2"
      onClick={() => { setType(""); setBarcode(""); setError(""); setOpen(true); }}>Enregistrer un prélèvement</Button>
    <AlertDialog open={open}>
      <AlertDialogContent data-doclyn-unsaved-input={open && (type || barcode || saving) ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Prélèvement de laboratoire</AlertDialogTitle>
          <AlertDialogDescription>Doclyn utilisera l’heure de ce poste et transmettra le prélèvement à la reconnexion.</AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-2 text-sm font-medium">Type d’échantillon
          <select className="rounded-md border border-input bg-background p-2" value={type} disabled={saving}
            onChange={(event) => setType(event.target.value)}>
            <option value="">Sélectionner un type</option>
            {Object.entries(sampleTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-2 text-sm font-medium">Code-barres de l’échantillon (facultatif)
          <input className="rounded-md border border-input bg-background p-2" value={barcode} maxLength={80} disabled={saving}
            onChange={(event) => setBarcode(event.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>Annuler</Button>
          <Button disabled={!type || saving} onClick={() => void save()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
