"use client";

import { useState } from "react";
import { api } from "@/shared/lib/http/api";
import { readError } from "./utils";

const labels = {
  AWAITING_IDENTITY: ["Identité à confirmer", "Identity pending"],
  PENDING_CAPTURE: ["Prestation à enregistrer", "Charge capture pending"],
  UNPRICED: ["Tarif à régulariser", "Missing tariff"],
  CAPTURED: ["Prestation enregistrée", "Charge recorded"],
  INVOICED: ["Facturée", "Invoiced"],
  VOID: ["Prestation annulée", "Charge voided"],
} as const;

export function emergencyBillingLabel(state: string, locale = "fr") {
  return Object.hasOwn(labels, state) ? labels[state as keyof typeof labels][locale === "en" ? 1 : 0] : "—";
}

export function EmergencyBillingPanel({ visit, canRetry, locale, onSave }: {
  visit: { id: string; billingState?: string };
  canRetry: boolean;
  locale: string;
  onSave: (row: { id: string; billingState: string }) => void;
}) {
  const english = locale === "en";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!visit.billingState) return null;

  async function retry() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.patch<{ id: string; billingState: string }>(`/emergencies/${visit.id}/retry-billing`, {});
      onSave(data);
    } catch (failure) {
      setError(readError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 border-b border-border p-4 sm:p-7">
      <h3 className="text-lg font-semibold">{english ? "Billing follow-up" : "Suivi de la facturation"}</h3>
      <p className="text-sm">{emergencyBillingLabel(visit.billingState, locale)}</p>
      {visit.billingState === "UNPRICED" && (
        <p className="text-sm text-muted-foreground">
          {english ? "The charge exists. Complete its tariff in the billing workflow." : "La prestation existe. Complétez son tarif dans le circuit de facturation."}
        </p>
      )}
      {visit.billingState === "PENDING_CAPTURE" && canRetry && (
        <button type="button" disabled={busy} onClick={retry} className="rounded-md border border-border px-4 py-2 text-sm font-semibold disabled:opacity-50">
          {english ? "Retry charge capture" : "Relancer l’enregistrement de la prestation"}
        </button>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
