"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { formatPatientValue, labelPatientColumn, readablePatientColumns } from "./helpers";
import { ResizableTable } from "@/components/ui/resizable-table";

export function PatientRecordTable({ title, rows, billing, unavailable, locale = "fr" }: { title: string; rows: any[]; billing?: boolean; unavailable?: boolean; locale?: string }) {
  const columns = readablePatientColumns(rows);
  const [query, setQuery] = useState("");
  const [sortColumn, setSortColumn] = useState("");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const displayedRows = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(locale);
    const matchingRows = normalizedQuery
      ? rows.filter((row) => columns.some((column) => String(formatPatientValue(row[column]) ?? "").toLocaleLowerCase(locale).includes(normalizedQuery)))
      : rows;
    if (!sortColumn) return matchingRows;
    return [...matchingRows].sort((left, right) => String(left?.[sortColumn] ?? "").localeCompare(String(right?.[sortColumn] ?? ""), locale, { numeric: true, sensitivity: "base" }) * (sortDirection === "asc" ? 1 : -1));
  }, [columns, locale, query, rows, sortColumn, sortDirection]);

  return (
    <div>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-xl font-semibold text-slate-950">{title}</h2>
        {rows.length ? <label className="flex h-10 w-full max-w-xs items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 focus-within:border-blue-500">
          <Search className="size-4 text-slate-400" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={locale === "en" ? "Search" : "Rechercher"} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
        </label> : null}
      </div>
      {rows.length ? (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <ResizableTable storageKey={`patient-record:${title}`} className="w-full min-w-[900px]">
            <thead className="border-b border-border bg-muted">
              <tr>
                {columns.map((column) => {
                  const active = sortColumn === column;
                  const SortIcon = active ? (sortDirection === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
                  return <th key={column} aria-sort={active ? (sortDirection === "asc" ? "ascending" : "descending") : "none"}>
                    <button type="button" onClick={() => { if (active) setSortDirection((value) => value === "asc" ? "desc" : "asc"); else { setSortColumn(column); setSortDirection("asc"); } }} className="flex w-full items-center justify-between gap-3 text-left">
                      <span>{labelPatientColumn(column)}</span><SortIcon className={`size-3.5 ${active ? "text-blue-700" : "text-slate-400"}`} />
                    </button>
                  </th>
                })}
                {billing && <th className="text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {displayedRows.map((row) => (
                <tr key={row.id}>
                  {columns.map((column) => (
                    <td key={column} className="whitespace-normal break-words font-medium">
                      {typeof row[column] === "string" && /^(status|type|gender|priority|method)$/.test(column) ? hospitalValueLabel(row[column], locale) : formatPatientValue(row[column])}
                    </td>
                  ))}
                  {billing && (
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => window.open(`/api/proxy/api/v1/billing/invoices/${row.id}/pdf`, "_blank")} className="border border-slate-300 px-3 py-2 text-xs font-black">
                        PDF
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {!displayedRows.length && <tr><td colSpan={columns.length + (billing ? 1 : 0)} className="py-10 text-center text-slate-500">{locale === "en" ? "No matching data." : "Aucun résultat correspondant."}</td></tr>}
            </tbody>
          </ResizableTable>
        </div>
      ) : (
        <p className="border border-border bg-muted/55 p-8 text-center text-sm font-semibold text-muted-foreground">{unavailable ? (locale === "en" ? "This section is unavailable." : "Cette section est indisponible.") : (locale === "en" ? "No data." : "Aucune donnée.")}</p>
      )}
    </div>
  );
}
