"use client";

import { PrintReceptionTicket } from "./PrintReceptionTicket";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

export type LocalReception = {
  facilities: { id: string; name: string }[];
  pending?: { facilityName: string; status: string; reason?: string };
  ticket?: { facilityName: string; queueNumber: string; savedAt: number };
};

export function OfflineWalkInArrival({ reception }: { reception: LocalReception }) {
  const [site, setSite] = useState("");
  const [action, setAction] = useState<"queue" | "discard">();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    const desktop = (window as Window & { doclynEmbedded?: {
      queueWalkInArrival(site: string): Promise<boolean>;
      discardWalkInArrival(): Promise<boolean>;
    } }).doclynEmbedded;
    if (!desktop || !action || saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = action === "discard" ? await desktop.discardWalkInArrival() : await desktop.queueWalkInArrival(site);
      if (!saved) throw new Error();
      setAction(undefined);
      window.dispatchEvent(new Event("doclyn:patient-copy-updated"));
    } catch {
      setError("Vérifiez le site et les arrivées déjà enregistrées.");
    } finally {
      setSaving(false);
    }
  }

  return <section className="space-y-3 rounded-lg border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Accueil sans rendez-vous</h2>
      {reception.pending?.status === "failed" ? (
        <Button size="sm" variant="outline" onClick={() => { setError(""); setAction("discard"); }}>Retirer la demande refusée</Button>
      ) : !reception.pending && reception.facilities.length > 0 && (
        <Button size="sm" variant="outline" onClick={() => {
          setError("");
          setSite(reception.facilities.length === 1 ? reception.facilities[0].id : "");
          setAction("queue");
        }}>Préparer l’arrivée</Button>
      )}
    </div>
    {reception.pending && <p role="status" className={reception.pending.status === "failed" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
      {reception.pending.facilityName} · {reception.pending.reason ?? "Inscription en attente de confirmation"}
    </p>}
    {reception.ticket && <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm">Dernier ticket confirmé · <strong>{reception.ticket.queueNumber}</strong> · {reception.ticket.facilityName}</p>
      <PrintReceptionTicket />
    </div>}
    <AlertDialog open={Boolean(action)}>
      <AlertDialogContent data-doclyn-unsaved-input={action ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{action === "discard" ? "Retirer la demande locale ?" : "Préparer l’accueil sans rendez-vous"}</AlertDialogTitle>
          <AlertDialogDescription>{action === "discard"
            ? "La demande refusée sera supprimée de la file de ce poste."
            : "Le patient sera inscrit à l’orientation et recevra un numéro de ticket après confirmation du serveur."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {action === "queue" && <label className="grid gap-1 text-sm">Site de réception
          <select className="rounded-md border border-input bg-background p-2" value={site} disabled={saving} onChange={(event) => setSite(event.target.value)}>
            <option value="">Choisir un site</option>
            {reception.facilities.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setAction(undefined)}>Annuler</Button>
          <Button variant={action === "discard" ? "destructive" : "default"} disabled={saving || (action === "queue" && !site)} onClick={() => void submit()}>
            {action === "discard" ? "Retirer de la file" : "Enregistrer sur ce poste"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
