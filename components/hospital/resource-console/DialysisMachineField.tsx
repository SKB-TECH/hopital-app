"use client";

import { useEffect, useState } from "react";
import { Select, SelectOption } from "@/components/ui/select";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";

type Machine = { id: string; code: string; name: string; availabilityStatus: string };
const availability: Record<string, string> = {
  OCCUPIED: "Réservée sur ce créneau", MAINTENANCE: "En maintenance", INACTIVE: "Inactive",
};

export function DialysisMachineField({ value, onChange, scheduledAt, plannedMinutes, encounterId }: {
  value?: string;
  onChange: (id: string) => void;
  scheduledAt?: string;
  plannedMinutes?: number | string;
  encounterId?: string;
}) {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const minutes = Number(plannedMinutes);
  const start = scheduledAt ? new Date(scheduledAt) : null;
  const date = start && Number.isFinite(start.getTime()) && Number.isInteger(minutes) && minutes > 0 && minutes <= 1440
    ? start.toISOString() : undefined;

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setLoading(true);
    api.get("/specialties/dialysis/encounters/machine-options", {
      params: { date, duration: date ? minutes : undefined, encounterId },
      signal: controller.signal,
    }).then(({ data }) => {
      if (!controller.signal.aborted) setMachines(Array.isArray(data) ? data : []);
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        setMachines([]);
        setError(userErrorMessage(failure, { fallback: "Impossible de consulter les machines." }));
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [date, minutes, encounterId]);

  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">Machine de dialyse</p>
      <Select aria-label="Machine de dialyse" value={value ?? ""} onValueChange={onChange} disabled={loading}
        className="w-full rounded-md border border-input bg-card p-3 text-sm">
        <SelectOption value="" disabled>Sélectionner une machine</SelectOption>
        {machines.map((machine) => (
          <SelectOption key={machine.id} value={machine.id}
            disabled={machine.availabilityStatus !== "AVAILABLE" && machine.id !== value}>
            {machine.code} · {machine.name}{availability[machine.availabilityStatus] ? ` · ${availability[machine.availabilityStatus]}` : ""}
          </SelectOption>
        ))}
      </Select>
      {loading ? <p role="status" className="text-xs text-muted-foreground">Vérification des machines…</p>
        : error ? <p role="alert" className="text-xs text-destructive">{error}</p>
        : !date ? <p className="text-xs text-muted-foreground">Saisissez la date et la durée pour vérifier la disponibilité du créneau.</p>
        : !machines.length ? <p className="text-xs text-muted-foreground">Aucune machine enregistrée.</p> : null}
    </div>
  );
}
