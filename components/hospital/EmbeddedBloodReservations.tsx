"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

type Bag = { id: string; bagNumber: string; expiresAt: string };
type Request = { id: string; patientName: string; medicalRecordNumber: string; bags: Bag[] };
type Confirmed = {
  id: string; version: number; status: "ORDERED" | "ISSUED"; cancellationStatus?: string; needsRefresh?: boolean; transfusionPrepared?: boolean; patientName: string; medicalRecordNumber: string;
  bagNumber: string; expiresAt: string; issuedAt?: string;
};
type Queue = {
  copy: { rows: Request[]; canReserve?: boolean; canCancel?: boolean; confirmed?: Confirmed[]; confirmedTruncated?: boolean; truncated: boolean; savedAt: number } | null;
  pending: { id: string; patientName: string; bagNumber: string; status: string }[];
  confirmations?: { id: string; transfusionId: string; bagNumber: string; nextStatus: string; status: string }[];
  cancellationReviews?: { id: string; bagNumber: string; reviewReason: string }[];
};

function bridge() {
  return (window as Window & { doclynEmbedded?: {
    readBloodReservations(): Promise<Queue | null>;
    queueBloodReservation(requestId: string, bagId: string): Promise<Queue>;
    queueBloodTransfusionConfirmation?(id: string, version: number): Promise<Queue | null>;
    clearBloodTransfusionDraft?(id: string, version: number): Promise<Queue | null>;
    saveBloodTransfusionDraft?(id: string, version: number, bagNumber: string, administeredAt?: string): Promise<Queue>;
    dismissBloodCancellationReview?(id: string): Promise<Queue | null>;
    queueBloodReservationCancellation?(id: string, version: number, reason: string): Promise<Queue>;
  } }).doclynEmbedded;
}

export function EmbeddedBloodReservations() {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [selected, setSelected] = useState<{ request: Request; bag: Bag }>();
  const [cancelling, setCancelling] = useState<Confirmed>();
  const [reason, setReason] = useState("");
  const [preparation, setPreparation] = useState<Confirmed>();
  const [bagNumber, setBagNumber] = useState("");
  const [administeredAt, setAdministeredAt] = useState("");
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

  async function saveCancellation() {
    const cancel = bridge()?.queueBloodReservationCancellation;
    if (!cancel || !cancelling || !reason.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      setQueue(await cancel(cancelling.id, cancelling.version, reason));
      setCancelling(undefined);
    } catch {
      setError("Impossible de préparer l’annulation. Vérifiez la réservation et le motif.");
    } finally {
      setSaving(false);
    }
  }

  async function dismissCancellation(id: string) {
    const dismiss = bridge()?.dismissBloodCancellationReview;
    if (!dismiss || saving) return;
    setSaving(true);
    setError("");
    try {
      setQueue(await dismiss(id));
    } catch {
      setError("Impossible de marquer cette action comme lue.");
    } finally {
      setSaving(false);
    }
  }

  async function discardTransfusionPreparation(row: Confirmed) {
    const clearDraft = bridge()?.clearBloodTransfusionDraft;
    if (!clearDraft || saving) return;
    setSaving(true);
    setError("");
    try {
      setQueue(await clearDraft(row.id, row.version));
    } catch {
      setError("Impossible de retirer la préparation de cette poche.");
    } finally {
      setSaving(false);
    }
  }

  async function transmitPreparation(row: Confirmed) {
    const queueConfirmation = bridge()?.queueBloodTransfusionConfirmation;
    if (!queueConfirmation || saving) return;
    setSaving(true);
    setError("");
    try {
      setQueue(await queueConfirmation(row.id, row.version));
    } catch {
      setError("Vérifiez la préparation et renseignez la date d’administration avant l’envoi.");
    } finally {
      setSaving(false);
    }
  }

  async function prepareTransfusion() {
    const saveDraft = bridge()?.saveBloodTransfusionDraft;
    if (!saveDraft || !preparation || !bagNumber.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      setQueue(await saveDraft(preparation.id, preparation.version, bagNumber,
        preparation.status === "ISSUED" && administeredAt ? new Date(administeredAt).toISOString() : undefined));
      setPreparation(undefined);
    } catch {
      setError("Vérifiez que le numéro saisi correspond à la poche réservée.");
    } finally {
      setSaving(false);
    }
  }

  if (!queue && !selected && !cancelling && !preparation) return null;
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
        La confirmation de la délivrance ou de l’administration nécessite une connexion.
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
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-muted px-2 py-1 text-xs font-medium">
              {row.cancellationStatus === "pending" ? "Annulation à synchroniser"
                : row.cancellationStatus === "failed" ? "Annulation refusée" : row.status === "ISSUED" ? "Délivrée" : "Réservée"}
            </span>
            {row.transfusionPrepared && <span className="text-xs font-medium text-muted-foreground">{row.status === "ISSUED" ? "Administration préparée" : "Délivrance préparée"}</span>}
            {row.transfusionPrepared && <Button size="sm" disabled={saving}
              onClick={() => void transmitPreparation(row)}>Transmettre à la reconnexion</Button>}
            {row.transfusionPrepared && <Button size="sm" variant="outline" disabled={saving}
              onClick={() => void discardTransfusionPreparation(row)}>Retirer la préparation</Button>}
            {queue.copy?.canCancel && !queue.confirmations?.some((item) => item.transfusionId === row.id) && !row.transfusionPrepared && !row.cancellationStatus
              && !row.needsRefresh && Number.isSafeInteger(row.version) && Date.parse(row.expiresAt) > Date.now() &&
              <Button size="sm" variant="outline" onClick={() => { setError(""); setBagNumber(""); setAdministeredAt(""); setPreparation(row); }}>
                {row.status === "ISSUED" ? "Préparer l’administration" : "Préparer la délivrance"}
              </Button>}
            {queue.copy?.canCancel && !queue.confirmations?.some((item) => item.transfusionId === row.id) && row.status === "ORDERED" && !row.cancellationStatus && !row.needsRefresh && Number.isSafeInteger(row.version) &&
              <Button size="sm" variant="outline" onClick={() => { setError(""); setReason(""); setCancelling(row); }}>
                Préparer l’annulation
              </Button>}
          </div>
        </li>)}
      </ul> : <p className="text-sm text-muted-foreground">Aucune réservation confirmée dans cette copie.</p>}
    </div>}
    {queue?.confirmations?.map((item) => <p key={item.id} role="status" className="text-sm">
      Poche {item.bagNumber} · {item.nextStatus === "ISSUED" ? "Délivrance" : "Administration"} · {item.status === "failed" ? "Confirmation refusée, à vérifier" : "En attente du serveur"}
    </p>)}
    {error && !selected && !cancelling && !preparation && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {queue?.cancellationReviews?.map((review) => <div key={review.id} className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-destructive">Poche {review.bagNumber} · {review.reviewReason}</p>
      <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void dismissCancellation(review.id)}>Marquer comme lu</Button>
    </div>)}
    <AlertDialog open={Boolean(preparation)}>
      <AlertDialogContent data-doclyn-unsaved-input={preparation ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{preparation?.status === "ISSUED" ? "Préparer l’administration" : "Préparer la délivrance"}</AlertDialogTitle>
          <AlertDialogDescription>
            Poche {preparation?.bagNumber}. Retrouvez cette préparation dans Doclyn à la reconnexion pour confirmer l’action.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-2 text-sm">
          Numéro de la poche
          <input className="rounded-md border border-border bg-card p-2" required autoComplete="off" maxLength={200}
            value={bagNumber} onChange={(event) => setBagNumber(event.target.value)} />
          {preparation?.status === "ISSUED" && <label className="block space-y-1">
            <span className="text-sm">Date et heure de l’administration</span>
            <input type="datetime-local" className="w-full rounded-md border border-input bg-background p-2" value={administeredAt} onChange={(event) => setAdministeredAt(event.target.value)} />
          </label>}
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={() => setPreparation(undefined)}>Fermer</Button>
          <Button type="button" disabled={saving || !bagNumber.trim()} onClick={() => void prepareTransfusion()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <AlertDialog open={Boolean(cancelling)}>
      <AlertDialogContent data-doclyn-unsaved-input={cancelling ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Préparer l’annulation</AlertDialogTitle>
          <AlertDialogDescription>
            Poche {cancelling?.bagNumber}. La libération de la poche dépend de la confirmation du serveur.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-2 text-sm">
          Motif de l’annulation
          <textarea className="min-h-24 rounded-md border border-border bg-card p-2" required maxLength={2000}
            value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={() => setCancelling(undefined)}>Fermer</Button>
          <Button type="button" disabled={saving || !reason.trim()} onClick={() => void saveCancellation()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
