"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

type PaidRequest = { id: string; patientName: string; medicalRecordNumber: string; invoiceNumber: string; quantity: string; serviceName: string };
const empty = { bloodGroup: "", componentType: "", indication: "", emergency: false };
type Queue = {
  copy: { rows: PaidRequest[]; savedAt: number; truncated: boolean } | null;
  pending: { id: string; chargeId: string; patientName: string; status: string; indication: string }[];
};

function bridge() {
  return (window as Window & { doclynEmbedded?: {
    readBloodRequests(): Promise<Queue | null>;
    queueBloodRequest(id: string, input: typeof empty): Promise<Queue>;
  } }).doclynEmbedded;
}

export function EmbeddedBloodRequests() {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [selected, setSelected] = useState<PaidRequest>();
  const [draft, setDraft] = useState(empty);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (saving) return;
    let active = true;
    async function read() {
      const value = await bridge()?.readBloodRequests()?.catch(() => null);
      if (active) setQueue(value ?? null);
    }
    void read();
    const timer = window.setInterval(read, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [saving]);

  if (!queue) return null;
  const ready = draft.bloodGroup && draft.componentType.trim() && draft.indication.trim();
  const rows = queue.copy?.rows.filter((row) => !queue.pending.some(({ chargeId }) => chargeId === row.id)
    && [row.patientName, row.medicalRecordNumber, row.invoiceNumber].join(" ").toLocaleLowerCase("fr").includes(filter.trim().toLocaleLowerCase("fr"))) ?? [];

  async function save() {
    const local = bridge();
    if (!local || !selected || !ready || saving) return;
    setSaving(true);
    setError("");
    try {
      setQueue(await local.queueBloodRequest(selected.id, draft));
      setSelected(undefined);
    } catch {
      setError("Vérifiez les informations et la disponibilité de la demande dans la copie locale.");
    } finally {
      setSaving(false);
    }
  }

  return <section className="space-y-3 rounded-lg border border-border bg-card p-4">
    <h2 className="font-semibold">Banque de sang · Demandes payées</h2>
    {queue.copy && <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">Copie du {new Date(queue.copy.savedAt).toLocaleString("fr")}{queue.copy.truncated && " · Copie partielle"}</p>
      <input type="search" aria-label="Rechercher une demande" placeholder="Patient, dossier ou facture"
        value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded-md border border-input bg-background px-3 py-2 text-sm" />
    </div>}
    {rows.length ? <ul className="divide-y divide-border">{rows.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <div><p className="font-medium">{row.patientName} · {row.medicalRecordNumber}</p>
        <p className="text-muted-foreground">{row.serviceName} · {row.invoiceNumber} · Quantité payée {row.quantity}</p></div>
      <Button size="sm" variant="outline" onClick={() => { setSelected(row); setDraft(empty); setError(""); }}>Préparer la demande</Button>
    </li>)}</ul> : <p className="text-sm text-muted-foreground">Aucune demande à préparer dans cette copie.</p>}
    {queue.pending.map((row) => <details className="border-t border-border py-2 text-sm" key={row.id}>
      <summary className={row.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
        {row.patientName} · {row.status === "failed" ? "Demande à vérifier" : "Demande en attente de transmission"}
      </summary>
      <p className="whitespace-pre-wrap break-words">{row.indication}</p>
    </details>)}
    <AlertDialog open={Boolean(selected)}>
      <AlertDialogContent data-doclyn-unsaved-input={selected ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Préparer une demande de produit sanguin</AlertDialogTitle>
          <AlertDialogDescription>{selected?.patientName} · Facture {selected?.invoiceNumber}</AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-1 text-sm">Groupe sanguin
          <select className="rounded-md border border-input bg-background p-2" value={draft.bloodGroup}
            onChange={(event) => setDraft({ ...draft, bloodGroup: event.target.value })} disabled={saving}>
            <option value="">Sélectionner un groupe</option>
            {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((group) => <option key={group}>{group}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Composant sanguin
          <input className="rounded-md border border-input bg-background p-2" maxLength={180} disabled={saving}
            value={draft.componentType} onChange={(event) => setDraft({ ...draft, componentType: event.target.value })} />
        </label>
        <label className="grid gap-1 text-sm">Indication clinique
          <textarea className="rounded-md border border-input bg-background p-2" rows={4} maxLength={8000} disabled={saving}
            value={draft.indication} onChange={(event) => setDraft({ ...draft, indication: event.target.value })} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.emergency} disabled={saving}
            onChange={(event) => setDraft({ ...draft, emergency: event.target.checked })} />Demande urgente
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setSelected(undefined)}>Annuler</Button>
          <Button disabled={!ready || saving} onClick={() => void save()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
