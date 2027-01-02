"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

type Study = {
  id: string;
  version: number;
  patientName: string;
  medicalRecordNumber: string;
  requestNumber: string;
  finalReport: string | null;
};

type Queue = {
  copy: { rows: Study[]; savedAt: number; truncated: boolean } | null;
  pending: { id: string; studyId: string; patientName: string; requestNumber: string; finalReport: string; status: string; canWithdraw?: boolean; reviewReason?: string }[];
};

function bridge() {
  return (window as Window & { doclynEmbedded?: {
    readPacsSignatures(): Promise<Queue | null>;
    withdrawPacsSignature?(id: string): Promise<Queue>;
    queuePacsSignature(id: string, report: string, version: number): Promise<Queue>;
  } }).doclynEmbedded;
}

export function EmbeddedPacsSignatures() {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [study, setStudy] = useState<Study>();
  const [report, setReport] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (saving) return;
    let active = true;
    async function refresh() {
      const copy = await bridge()?.readPacsSignatures().catch(() => null);
      if (active) setQueue(copy ?? null);
    }
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [saving]);

  async function submit() {
    const local = bridge();
    if (!local || !study || !report.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      setQueue(await local.queuePacsSignature(study.id, report, study.version));
      setStudy(undefined);
    } catch {
      setError("La copie locale a changé ou n’est plus disponible. Votre saisie est toujours affichée.");
    } finally {
      setSaving(false);
    }
  }

  async function withdraw(id: string) {
    const remove = bridge()?.withdrawPacsSignature;
    if (!remove || saving) return;
    setSaving(true);
    setError("");
    try {
      setQueue(await remove(id));
    } catch {
      setError("La signature ne peut plus être retirée. Vérifiez son état après synchronisation.");
    } finally {
      setSaving(false);
    }
  }

  if (!queue && !study) return null;
  return <section className="space-y-3 rounded-lg border border-border bg-card p-4">
    <h2 className="font-semibold">PACS · Comptes rendus à signer</h2>
    {queue?.copy && <p className="text-sm text-muted-foreground">
      Copie du {new Date(queue.copy.savedAt).toLocaleString("fr")}{queue.copy.truncated && " · Copie partielle"}
    </p>}
    {queue?.copy?.rows.length ? <ul className="divide-y divide-border">
      {queue.copy.rows.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
        <div><p className="font-medium">{row.patientName} · {row.medicalRecordNumber}</p>
          <p className="text-muted-foreground">Demande {row.requestNumber}</p></div>
        <Button size="sm" variant="outline" onClick={() => {
          setStudy(row);
          setReport(row.finalReport ?? "");
          setError("");
        }}>Préparer la signature</Button>
      </li>)}
    </ul> : <p className="text-sm text-muted-foreground">Aucun compte rendu à signer dans cette copie.</p>}
    {queue?.pending.map((item) => <details key={item.id} className="border-t border-border py-2 text-sm">
      <summary className={item.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
        {item.patientName} · {item.requestNumber} · {item.status === "failed" ? "Signature à vérifier" : "Signature en attente de confirmation"}
      </summary>
      {item.reviewReason && <p className="mt-1 text-destructive">{item.reviewReason}</p>}
      <p className="whitespace-pre-wrap break-words">{item.finalReport}</p>
      {item.canWithdraw && <Button size="sm" variant="outline" disabled={saving} onClick={() => void withdraw(item.id)}>
        Retirer la signature préparée
      </Button>}
    </details>)}
    {error && !study && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <AlertDialog open={Boolean(study)}>
      <AlertDialogContent data-doclyn-unsaved-input={study ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Préparer la signature du compte rendu</AlertDialogTitle>
          <AlertDialogDescription>
            {study?.patientName} · Demande {study?.requestNumber}. La signature sera confirmée par le serveur à la reconnexion.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-1 text-sm">Compte rendu à signer
          <textarea className="rounded-md border border-input bg-background p-2" rows={8} maxLength={50000}
            value={report} onChange={(event) => setReport(event.target.value)} disabled={saving} />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setStudy(undefined)}>Annuler</Button>
          <Button disabled={saving || !report.trim()} onClick={() => void submit()}>Enregistrer pour signature</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
