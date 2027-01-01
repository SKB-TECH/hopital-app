"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

type Bag = { id: string; bagNumber: string; expiresAt: string };
type Request = { id: string; patientName: string; medicalRecordNumber: string; bags: Bag[] };
type Confirmed = {
  id: string; status: "ORDERED" | "ISSUED"; patientName: string; medicalRecordNumber: string;
  bagNumber: string; expiresAt: string; issuedAt?: string;
};
type Queue = {
  copy: { rows: Request[]; canReserve?: boolean; confirmed?: Confirmed[]; confirmedTruncated?: boolean; truncated: boolean; savedAt: number } | null;
  pending: { id: string; patientName: string; bagNumber: string; status: string }[];
};

function bridge() {
  return (window as Window & { doclynEmbedded?: {
    readBloodReservations(): Promise<Queue | null>;
    queueBloodReservation(requestId: string, bagId: string): Promise<Queue>;
  } }).doclynEmbedded;
}

export function EmbeddedBloodReservations() {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [selected, setSelected] = useState<{ request: Request; bag: Bag }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (saving) return;
    let active = true;
    async function refresh() {
      const copy = await bridge()?.readBloodReservations().catch(() => null);
      if (active) setQueue(copy ?? null);
    }
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [saving]);

  async function save() {
    const local = bridge();
    if (!local || !selected || saving) return;
    setSaving(true);
    setError("");
    try {
      setQueue(await local.queueBloodReservation(selected.request.id, selected.bag.id));
      setSelected(undefined);
    } catch {
      setError("Cette poche est indisponible dans la copie locale.");
    } finally {
      setSaving(false);
    }
  }

  if (!queue && !selected) return null;
  return <section className="space-y-3 rounded-lg border border-border bg-card p-4">
    <h2 className="font-semibold">Banque de sang · Réservations</h2>
    {queue?.copy && <p className="text-sm text-muted-foreground">
      Copie du {new Date(queue.copy.savedAt).toLocaleString("fr")}{queue.copy.truncated && " · Copie partielle"}
    </p>}
    {queue?.copy?.canReserve !== false && (queue?.copy?.rows.length ? <ul className="divide-y divide-border">
      {queue.copy.rows.map((request) => <li key={request.id} className="space-y-2 py-3 text-sm">
        <p className="font-medium">{request.patientName} · {request.medicalRecordNumber}</p>
        {request.bags.map((bag) => <div key={bag.id} className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground">Poche {bag.bagNumber} · Expire le {new Date(bag.expiresAt).toLocaleString("fr")}</p>
          <Button size="sm" variant="outline" onClick={() => { setError(""); setSelected({ request, bag }); }}>Préparer la réservation</Button>
        </div>)}
      </li>)}
    </ul> : <p className="text-sm text-muted-foreground">Aucune poche à réserver dans cette copie.</p>)}
    {queue?.pending.map((row) => <p key={row.id} className={row.status === "failed" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
      {row.patientName} · Poche {row.bagNumber} · {row.status === "failed" ? "Réservation à vérifier" : "En attente de confirmation"}
    </p>)}
    {queue?.copy?.confirmed && <div className="space-y-2 border-t border-border pt-4">
      <h3 className="font-semibold">Réservations confirmées et poches délivrées</h3>
      <p className="text-sm text-muted-foreground">
        La délivrance et l’administration nécessitent une connexion.
        {queue.copy.confirmedTruncated && " La copie est partielle."}
      </p>
      {queue.copy.confirmed.length ? <ul className="divide-y divide-border">
        {queue.copy.confirmed.map((row) => <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
          <div>
            <p className="font-medium">{[row.patientName, row.medicalRecordNumber].filter(Boolean).join(" · ")}</p>
            <p className="text-muted-foreground">
              Poche {row.bagNumber} · Expire le {new Date(row.expiresAt).toLocaleString("fr")}
              {row.issuedAt && ` · Délivrée le ${new Date(row.issuedAt).toLocaleString("fr")}`}
            </p>
          </div>
          <span className="rounded-full bg-muted px-2 py-1 text-xs font-medium">{row.status === "ISSUED" ? "Délivrée" : "Réservée"}</span>
        </li>)}
      </ul> : <p className="text-sm text-muted-foreground">Aucune réservation confirmée dans cette copie.</p>}
    </div>}
    <AlertDialog open={Boolean(selected)}>
      <AlertDialogContent data-doclyn-unsaved-input={selected ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Préparer la réservation</AlertDialogTitle>
          <AlertDialogDescription>
            {selected?.request.patientName} · Poche {selected?.bag.bagNumber}. La réservation prend effet après confirmation par le serveur.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setSelected(undefined)}>Annuler</Button>
          <Button disabled={saving} onClick={() => void save()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
