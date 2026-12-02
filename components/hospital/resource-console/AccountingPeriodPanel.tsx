"use client";

import { useState } from "react";
import { api } from "@/shared/lib/http/api";
import { readError } from "./utils";

type Period = { id: string; status: string };

export function AccountingPeriodPanel({ period, locale, onClosePeriod }: {
  period: Period; locale: string; onClosePeriod: (period: Period) => void;
}) {
  const english = locale === "en";
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (period.status !== "OPEN") return null;

  async function close() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post<Period>(`/accounting/periods/${period.id}/close`, {});
      onClosePeriod(data);
    } catch (failure) {
      setError(readError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 border-b border-border p-4 sm:p-7">
      {confirm && <p className="text-sm">{english ? "Closing locks the accounting dates in this period." : "La clôture verrouille les dates comptables de cette période."}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={confirm ? close : () => setConfirm(true)} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {confirm ? (english ? "Confirm closing" : "Confirmer la clôture") : (english ? "Close period" : "Clôturer la période")}
        </button>
        {confirm && <button type="button" disabled={busy} onClick={() => { setConfirm(false); setError(""); }} className="rounded-md border border-border px-4 py-2 text-sm">{english ? "Cancel" : "Annuler"}</button>}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
