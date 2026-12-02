"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/shared/lib/http/api";
import { readError } from "./utils";

type Visit = { id: string; version: number; emergencyIdentityPending: boolean; billingPending?: boolean };

export function EmergencyIdentityPanel({ visit, locale, onSave }: {
  visit: Visit; locale: string; onSave: (visit: Visit) => void;
}) {
  const english = locale === "en";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = "w-full rounded-md border border-border bg-background px-3 py-2";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const { data } = await api.patch<Visit>(`/emergencies/${visit.id}/identify`, {
        expectedVersion: visit.version,
        firstName: String(fields.get("firstName") ?? "").trim(),
        lastName: String(fields.get("lastName") ?? "").trim(),
        ...(fields.get("dateOfBirth") && { dateOfBirth: fields.get("dateOfBirth") }),
      });
      onSave(data);
    } catch (failure) {
      setError(readError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 border-b border-border p-4 sm:p-7">
      <h3 className="text-lg font-semibold">{english ? "Confirm provisional identity" : "Régulariser l’identité provisoire"}</h3>
      <p className="text-sm text-muted-foreground">
        {english ? "Confirm the verified identity for this chart. If a registered chart already exists, request a supervised reconciliation." : "Saisissez l’identité vérifiée pour ce dossier. Si un dossier existe déjà, demandez un rapprochement supervisé."}
      </p>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-sm">{english ? "First name" : "Prénom"}<input required name="firstName" maxLength={100} className={input} /></label>
          <label className="grid gap-1 text-sm">{english ? "Last name" : "Nom"}<input required name="lastName" maxLength={100} className={input} /></label>
          <label className="grid gap-1 text-sm">{english ? "Date of birth" : "Date de naissance"}<input name="dateOfBirth" type="date" className={input} /></label>
        </div>
        <button disabled={busy} className="rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50">
          {english ? "Confirm identity" : "Confirmer l’identité"}
        </button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>
    </section>
  );
}
