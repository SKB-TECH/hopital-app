type Line = { account: string; debit: string | number; credit: string | number };

export function AccountingLinesField({ value, onChange, locale }: {
  value: Line[];
  onChange: (lines: Line[]) => void;
  locale: string;
}) {
  const english = locale === "en";
  const lines = Array.isArray(value) ? value : [];
  const headings = { account: english ? "Account" : "Compte", debit: english ? "Debit" : "Débit", credit: english ? "Credit" : "Crédit" };
  return (
    <div className="space-y-3">
      {lines.map((line, index) => (
        <div key={index} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
          {(["account", "debit", "credit"] as const).map((field) => (
            <label key={field} className="grid gap-1 text-sm">
              {headings[field]}
              <input
                aria-label={`${headings[field]} ${index + 1}`}
                className="h-10 min-w-0 rounded-md border border-border bg-background px-3"
                inputMode={field === "account" ? "text" : "decimal"}
                value={line[field] ?? ""}
                onChange={(event) => onChange(lines.map((item, position) => position === index ? { ...item, [field]: event.target.value } : item))}
              />
            </label>
          ))}
          <button type="button" className="h-10 px-3 text-sm text-destructive disabled:opacity-40" disabled={lines.length <= 2} onClick={() => onChange(lines.filter((_, position) => position !== index))}>
            {english ? "Remove" : "Retirer"}
          </button>
        </div>
      ))}
      <button type="button" className="rounded-md border border-border px-3 py-2 text-sm" disabled={lines.length >= 200} onClick={() => onChange([...lines, { account: "", debit: "", credit: "" }])}>
        {english ? "Add a line" : "Ajouter une ligne"}
      </button>
    </div>
  );
}
