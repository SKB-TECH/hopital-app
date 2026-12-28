"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectOption } from "@/components/ui/select";

const findings = {
  HEALTHY: "Saine",
  CARIES: "Carie",
  FILLED: "Obturation",
  MISSING: "Absente",
  CROWN: "Couronne",
  IMPLANT: "Implant",
  OTHER: "Autre constat",
};

type Finding = keyof typeof findings;
type Chart = Record<string, { finding: Finding; notes?: string }>;

const quadrants = {
  permanent: [[1, 2], [4, 3]],
  primary: [[5, 6], [8, 7]],
} as const;

export function Odontogram({ value, onChange }: { value: Chart | undefined; onChange: (value: Chart) => void }) {
  const chart = value ?? {};
  const [dentition, setDentition] = useState<keyof typeof quadrants>("permanent");
  const [selected, setSelected] = useState<string>();
  const current = selected ? chart[selected] : undefined;
  const count = dentition === "permanent" ? 8 : 5;

  function recordFinding(finding: Finding, notes = current?.notes ?? "") {
    if (!selected) return;
    onChange({ ...chart, [selected]: { finding, ...(notes && { notes }) } });
  }

  return (
    <fieldset className="min-w-0 rounded-lg border border-border p-4 md:col-span-2">
      <legend className="px-2 text-sm font-semibold">Odontogramme FDI</legend>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant={dentition === "permanent" ? "default" : "outline"}
          aria-pressed={dentition === "permanent"} onClick={() => { setDentition("permanent"); setSelected(undefined); }}>
          Dents permanentes
        </Button>
        <Button type="button" size="sm" variant={dentition === "primary" ? "default" : "outline"}
          aria-pressed={dentition === "primary"} onClick={() => { setDentition("primary"); setSelected(undefined); }}>
          Dents temporaires
        </Button>
      </div>
      <div className="mt-4 overflow-x-auto">
        <div className="min-w-max">
          <div className="mb-2 flex justify-between text-xs text-muted-foreground">
            <span>Droite du patient</span><span>Gauche du patient</span>
          </div>
          {quadrants[dentition].map(([right, left], index) => (
            <div key={right} role="group" aria-label={index ? "Dents du bas" : "Dents du haut"} className="flex justify-center gap-3 border-t border-border py-3">
              {[right, left].map((quadrant, side) => (
                <div key={quadrant} className="flex gap-1">
                  {Array.from({ length: count }, (_, offset) => {
                    const tooth = String(quadrant * 10 + (side === 0 ? count - offset : offset + 1));
                    const entry = chart[tooth];
                    return (
                      <button key={tooth} type="button" aria-pressed={selected === tooth}
                        aria-label={entry ? `Dent ${tooth}, ${findings[entry.finding]}` : `Dent ${tooth}, aucun constat`}
                        onClick={() => setSelected(tooth)}
                        className={`h-10 w-8 rounded-md border text-xs font-semibold outline-offset-2 transition-colors focus-visible:outline-ring sm:w-10
                          ${selected === tooth ? "border-primary bg-primary text-primary-foreground" : entry ? "border-primary/50 bg-primary/10 text-foreground" : "border-border bg-card hover:bg-muted"}`}>
                        {tooth}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {selected ? (
        <div className="grid gap-3 rounded-lg border border-border bg-muted/40 p-3 sm:grid-cols-2">
          <label className="grid gap-2 text-sm font-medium">
            Constat · dent {selected}
            <Select aria-label={`Constat pour la dent ${selected}`} value={current?.finding ?? ""}
              onValueChange={(value) => recordFinding(value as Finding)} className="w-full rounded-md border border-input bg-card p-2">
              <SelectOption value="" disabled>Sélectionner un constat</SelectOption>
              {Object.entries(findings).map(([key, label]) => <SelectOption key={key} value={key}>{label}</SelectOption>)}
            </Select>
          </label>
          {current && <>
            <label className="grid gap-2 text-sm font-medium">
              Note
              <input className="w-full rounded-md border border-input bg-card p-2" value={current.notes ?? ""} maxLength={500}
                onChange={(event) => recordFinding(current.finding, event.target.value)} />
            </label>
            <Button type="button" size="sm" variant="outline" className="justify-self-start" onClick={() => {
              const next = { ...chart };
              delete next[selected];
              onChange(next);
            }}>Effacer le constat</Button>
          </>}
        </div>
      ) : <p className="text-sm text-muted-foreground">Sélectionnez une dent pour noter un constat.</p>}
      {Object.keys(chart).length > 0 && <div className="mt-4"><OdontogramSummary chart={chart} /></div>}
    </fieldset>
  );
}

export function OdontogramSummary({ chart }: { chart: Chart }) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border text-sm">
      {Object.entries(chart).map(([tooth, entry]) => (
        <li key={tooth} className="px-3 py-2">
          <span className="font-semibold">{tooth} · {findings[entry.finding]}</span>
          {entry.notes && <span className="ml-2 break-words text-muted-foreground">{entry.notes}</span>}
        </li>
      ))}
    </ul>
  );
}
