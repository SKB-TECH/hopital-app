"use client";

import { useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

const fields = [
  ["value", "Valeur", 2000],
  ["text", "Résultat textuel", 2000],
  ["unit", "Unité", 2000],
  ["referenceRange", "Valeurs de référence", 255],
] as const;
const empty = { value: "", text: "", unit: "", referenceRange: "" };
type Draft = typeof empty;
type Test = { code: string; name?: string };
type Pending = { testCode: string; status: string; result: Omit<Draft, "referenceRange">; referenceRange: string };

export function OfflineLabResult({ order }: { order: {
  id: string; canEnterOfflineResult?: boolean; tests?: Test[]; recordedTestCodes?: string[]; localLabResults?: Pending[];
} }) {
  const [draft, setDraft] = useState(empty);
  const [testCode, setTestCode] = useState("");
  const [submitted, setSubmitted] = useState<Pending[]>([]);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const pending = new Map(submitted.map((entry) => [entry.testCode, entry]));
  for (const code of order.recordedTestCodes ?? []) pending.delete(code);
  for (const entry of order.localLabResults ?? []) pending.set(entry.testCode, entry);
  const available = (order.tests ?? []).filter(({ code }) => code && !order.recordedTestCodes?.includes(code) && !pending.has(code));

  async function save() {
    const bridge = (window as Window & { doclynEmbedded?: { saveLabResult(id: string, input: Draft & { testCode: string }): Promise<boolean> } }).doclynEmbedded;
    if (!bridge || saving || !testCode || (!draft.value.trim() && !draft.text.trim())) return;
    setSaving(true);
    setError("");
    try {
      if (!await bridge.saveLabResult(order.id, { ...draft, testCode })) throw new Error();
      const { referenceRange, ...result } = draft;
      setSubmitted((previous) => [...previous, { testCode, status: "pending", result, referenceRange }]);
      setOpen(false);
    } catch {
      setError("Impossible d’enregistrer ce résultat. Vérifiez la disponibilité de l’analyse.");
    } finally {
      setSaving(false);
    }
  }

  return <>
    {[...pending.values()].map(({ testCode, status, result, referenceRange }) => (
      <details key={testCode} className="mt-2">
        <summary className="cursor-pointer font-medium">
          {order.tests?.find(({ code }) => code === testCode)?.name ?? testCode} · {status === "failed" ? "À vérifier" : "En attente de transmission"}
        </summary>
        <p className="whitespace-pre-wrap break-words">{[result.value, result.unit, result.text].filter(Boolean).join(" · ")}</p>
        {referenceRange && <p>Référence {referenceRange}</p>}
      </details>
    ))}
    {order.canEnterOfflineResult && available.length > 0 && <Button type="button" variant="outline" size="sm" className="mt-2"
      onClick={() => { setDraft(empty); setTestCode(available[0].code); setError(""); setOpen(true); }}>Saisir un résultat</Button>}
    <AlertDialog open={open}>
      <AlertDialogContent data-doclyn-unsaved-input={open && (saving || Object.values(draft).some(Boolean)) ? "" : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>Résultat de laboratoire</AlertDialogTitle>
          <AlertDialogDescription>Saisissez une valeur ou un résultat textuel. Le résultat sera transmis pour validation.</AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-1 text-sm">Analyse
          <select value={testCode} disabled={saving} onChange={(event) => setTestCode(event.target.value)}
            className="rounded-md border border-input bg-background p-2">
            {available.map(({ code, name }) => <option key={code} value={code}>{name ?? code}</option>)}
          </select>
        </label>
        {fields.map(([key, label, limit]) => <label key={key} className="grid gap-1 text-sm">{label}
          <input value={draft[key]} maxLength={limit} disabled={saving}
            onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
            className="rounded-md border border-input bg-background p-2" />
        </label>)}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>Annuler</Button>
          <Button disabled={saving || (!draft.value.trim() && !draft.text.trim())} onClick={() => void save()}>Enregistrer sur ce poste</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
