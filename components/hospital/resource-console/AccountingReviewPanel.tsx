"use client";

import { useState } from "react";
import { api } from "@/shared/lib/http/api";
import { readError } from "./utils";

type Entry = { id: string; version: number; status: string; preparedBy?: string | null; reviewNote?: string | null };
type Review = "submit" | "validate" | "return" | "post";

export function AccountingReviewPanel({ entry, actor, canSubmit, canValidate, locale, onSave }: {
  entry: Entry; actor: string; canSubmit: boolean; canValidate: boolean; locale: string; onSave: (entry: Entry) => void;
}) {
  const english = locale === "en";
  const [operation, setOperation] = useState<Review>();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const button = "rounded-md border border-border px-4 py-2 text-sm font-semibold disabled:opacity-50";

  async function confirm() {
    if (!operation || busy) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post<Entry>(`/accounting/entries/${entry.id}/${operation}`, {
        expectedVersion: entry.version, ...((operation === "return" || operation === "validate") && { note }),
      });
      onSave(data);
      setOperation(undefined);
      setNote("");
    } catch (failure) {
      setError(readError(failure));
    } finally {
      setBusy(false);
    }
  }

  const submit = canSubmit && entry.status === "DRAFT" && (!entry.preparedBy || entry.preparedBy === actor);
  const review = canValidate && entry.status === "SUBMITTED" && !!entry.preparedBy && entry.preparedBy !== actor;
  const post = canValidate && entry.status === "VALIDATED" && !!entry.preparedBy && entry.preparedBy !== actor;
  const titles = english
    ? { submit: "Submit for review", validate: "Validate", return: "Return to preparer", post: "Post entry" }
    : { submit: "Soumettre pour revue", validate: "Valider", return: "Renvoyer au préparateur", post: "Comptabiliser" };

  return (
    <section className="space-y-3 border-b border-border p-4 sm:p-7">
      <h3 className="text-lg font-semibold">{english ? "Accounting review" : "Revue comptable"}</h3>
      {entry.status === "VALIDATED" && <p className="text-sm text-muted-foreground">{english ? "Validated. Posting is still pending." : "Écriture validée. La comptabilisation reste en attente."}</p>}
      {entry.status === "SUBMITTED" && entry.preparedBy === actor && <p className="text-sm text-muted-foreground">{english ? "Waiting for another authorized reviewer." : "En attente d’un autre validateur habilité."}</p>}
      {entry.reviewNote && <p className="whitespace-pre-wrap text-sm">{entry.reviewNote}</p>}
      <div className="flex flex-wrap gap-2">
        {(submit ? ["submit"] as const : review ? ["validate", "return"] as const : post ? ["post"] as const : []).map((action) => (
          <button type="button" key={action} className={button} disabled={busy} onClick={() => { setOperation(action); setNote(""); setError(""); }}>{titles[action]}</button>
        ))}
      </div>
      {operation && (
        <div className="space-y-3 rounded-md border border-border p-3">
          {(operation === "return" || operation === "validate") && (
            <label className="grid gap-2 text-sm">
              {operation === "return" ? (english ? "Reason for return" : "Motif du retour") : (english ? "Note (optional)" : "Note facultative")}
              <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} className="rounded-md border border-border bg-background p-2" />
            </label>
          )}
          {operation === "post" && <p className="text-sm">{english ? "The entry will be posted permanently in an open period." : "L’écriture sera comptabilisée définitivement dans une période ouverte."}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy || (operation === "return" && !note.trim())} onClick={confirm}>{english ? "Confirm" : "Confirmer"}</button>
            <button type="button" className={button} disabled={busy} onClick={() => { setOperation(undefined); setError(""); }}>{english ? "Cancel" : "Annuler"}</button>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
      )}
    </section>
  );
}
