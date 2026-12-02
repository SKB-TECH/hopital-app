"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/shared/lib/http/api";
import { readError } from "./utils";

type Reversal = { id: string; entryNumber: string; status: string };

export function AccountingReversalPanel({ entryId, locale, onOpen }: {
  entryId: string;
  locale: string;
  onOpen: (reversal: Reversal) => void;
}) {
  const english = locale === "en";
  const [expanded, setExpanded] = useState(false);
  const [reversal, setReversal] = useState<Reversal>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const button = "rounded-md border border-border px-4 py-2 text-sm font-semibold disabled:opacity-50";
  const field = "rounded-md border border-border bg-background px-3 py-2";

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post<Reversal>(`/accounting/entries/${entryId}/reversal`, {
        date: String(form.get("date") ?? ""),
        reason: String(form.get("reason") ?? "").trim(),
      });
      setReversal(data);
    } catch (failure) {
      setError(readError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 border-b border-border p-4 sm:p-7">
      {reversal ? (
        <button type="button" onClick={() => onOpen(reversal)} className={button}>
          {english ? "Open reversal" : "Ouvrir la contrepassation"} · {reversal.entryNumber}
        </button>
      ) : (
        <>
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className={button}>
            {english ? "Prepare reversal" : "Préparer une contrepassation"}
          </button>
          {expanded && (
            <form onSubmit={prepare} className="grid gap-3">
              <p className="text-sm text-muted-foreground">
                {english ? "A linked draft reverses the original debits and credits. It follows the usual independent review." : "Un brouillon lié inverse les débits et crédits d’origine et suit le circuit de validation indépendante."}
              </p>
              <label className="grid gap-1 text-sm">
                {english ? "Reversal date in an open period" : "Date de contrepassation dans une période ouverte"}
                <input name="date" type="date" required className={field} />
              </label>
              <label className="grid gap-1 text-sm">
                {english ? "Reason" : "Motif"}
                <textarea name="reason" required maxLength={1000} rows={3} className={field} />
              </label>
              <button disabled={busy} className={`${button} justify-self-start`}>{english ? "Confirm draft" : "Confirmer le brouillon"}</button>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </form>
          )}
        </>
      )}
    </section>
  );
}
