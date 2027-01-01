"use client";

import { useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

const types = {
  OTHER: "Autre", CERTIFICATE: "Certificat", PRESCRIPTION: "Ordonnance", LAB_RESULT: "Résultat de laboratoire",
  IMAGING_REPORT: "Compte rendu d’imagerie", SURGERY_REPORT: "Compte rendu opératoire",
  DISCHARGE_SUMMARY: "Résumé de sortie", REFERRAL: "Orientation", CONSENT: "Consentement",
};

export function OfflinePatientDocument({ userId }: { userId?: string }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [type, setType] = useState("OTHER");
  const [file, setFile] = useState<File>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function queue() {
    const desktop = (window as Window & { doclynEmbedded?: { attachPatientDocument(title: string, type: string, data: string): Promise<string> } }).doclynEmbedded;
    const portal = (window as Window & { doclynDesktop?: {
      queuePatientDocument?(input: { userId: string; title: string; type: string; data: string }): Promise<string>;
    } }).doclynDesktop;
    if ((!desktop && !(userId && portal?.queuePatientDocument)) || !file || !title.trim() || saving) return;
    setSaving(true);
    setMessage("");
    try {
      if (file.size > 8_000_000) throw new Error();
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.readAsDataURL(file);
      });
      if (desktop) await desktop.attachPatientDocument(title, type, data);
      else if (userId) await portal?.queuePatientDocument?.({ userId, title, type, data });
      setOpen(false);
      setMessage("Pièce enregistrée sur ce poste, en attente de transmission.");
      window.dispatchEvent(new Event("doclyn:patient-copy-updated"));
    } catch {
      setMessage("Impossible d’enregistrer la pièce. Vérifiez le format, la taille et l’espace de la file locale.");
    } finally {
      setSaving(false);
    }
  }

  return <div className="flex flex-wrap items-center gap-3">
    <Button type="button" variant="outline" onClick={() => { setTitle(""); setType("OTHER"); setFile(undefined); setMessage(""); setOpen(true); }}>Joindre une pièce</Button>
    {!open && message && <span role="status" className="text-sm text-muted-foreground">{message}</span>}
    <AlertDialog open={open}>
      <AlertDialogContent data-doclyn-unsaved-input={open && (title.trim() || file || saving) ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Joindre un document au dossier patient</AlertDialogTitle>
          <AlertDialogDescription>PDF, JPEG, PNG, WebP ou DICOM de 8 Mo maximum. Le document sera transmis automatiquement à la reconnexion.</AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-2 text-sm font-medium">Titre du document
          <input value={title} maxLength={180} disabled={saving} onChange={(event) => setTitle(event.target.value)}
            className="rounded-md border border-input bg-background p-2" />
        </label>
        <label className="grid gap-2 text-sm font-medium">Type de document
          <select value={type} disabled={saving} onChange={(event) => setType(event.target.value)}
            className="rounded-md border border-input bg-background p-2">
            {Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-2 text-sm font-medium">Fichier
          <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.dcm,.dicom,application/dicom" disabled={saving} onChange={(event) => setFile(event.target.files?.[0])} />
        </label>
        {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => { setOpen(false); setMessage(""); }}>Annuler</Button>
          <Button disabled={saving || !title.trim() || !file} onClick={() => void queue()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
