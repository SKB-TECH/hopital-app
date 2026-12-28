"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Image, Search } from "lucide-react";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { formatPatientValue, labelPatientColumn, readablePatientColumns } from "./helpers";
import { ImagingImagePanel } from "@/components/hospital/resource-console/ImagingImagePanel";
import { ResizableTable } from "@/components/ui/resizable-table";
import { isStatusField, StatusIndicator } from "@/components/ui/status-indicator";

export function PatientRecordTable({ title, rows, billing, imaging, unavailable, locale = "fr" }: { title: string; rows: any[]; billing?: boolean; imaging?: boolean; unavailable?: boolean; locale?: string }) {
  const columns = readablePatientColumns(rows).filter((column) => column !== "hasExamImage");
  const [imageSelection, setImageSelection] = useState<string>();
  const [query, setQuery] = useState("");
  const [invoiceSelection, setInvoiceSelection] = useState<{ row: any; title: string } | null>(null);
  const [sortColumn, setSortColumn] = useState("");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const displayedRows = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(locale);
    const matchingRows = normalizedQuery
      ? rows.filter((row) => columns.some((column) => String(formatPatientValue(row[column]) ?? "").toLocaleLowerCase(locale).includes(normalizedQuery)))
      : rows;
    if (!sortColumn) return matchingRows;
    return [...matchingRows].sort((left, right) => formatPatientValue(left?.[sortColumn]).localeCompare(formatPatientValue(right?.[sortColumn]), locale, { numeric: true, sensitivity: "base" }) * (sortDirection === "asc" ? 1 : -1));
  }, [columns, locale, query, rows, sortColumn, sortDirection]);
  const invoice = billing && invoiceSelection?.title === title && displayedRows.includes(invoiceSelection.row) ? invoiceSelection.row : null;

  const exam = imaging ? displayedRows.find((row) => row.id === imageSelection) : undefined;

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
          {invoice && <div role="region" aria-label="Actions de la facture" className="flex flex-wrap items-center gap-3 border-b bg-muted/40 px-4 py-2 text-sm">
            <span className="font-semibold">{locale === "en" ? "1 invoice selected" : "1 facture sélectionnée"}</span>
            <button type="button" onClick={() => window.open(`/api/proxy/api/v1/billing/invoices/${invoice.id}/pdf`, "_blank", "noopener,noreferrer")} className="rounded-md border bg-card px-3 py-1.5 font-medium hover:bg-muted">PDF</button>
            <button type="button" onClick={() => setInvoiceSelection(null)} className="ml-auto rounded-md px-2 py-1 hover:bg-muted">{locale === "en" ? "Clear selection" : "Désélectionner"}</button>
          </div>}
          <ResizableTable storageKey={`patient-record:${billing ? "selection:" : ""}${title}`} className="w-full min-w-[900px]">
            <thead className="border-b border-border bg-muted">
              <tr>
                {billing && <th scope="col" className="w-12"><span className="sr-only">{locale === "en" ? "Selection" : "Sélection"}</span></th>}
                {imaging && <th scope="col">Image de l’examen</th>}
                {columns.map((column) => {
                  const active = sortColumn === column;
                  const SortIcon = active ? (sortDirection === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
                  return <th key={column} aria-sort={active ? (sortDirection === "asc" ? "ascending" : "descending") : "none"}>
                    <button type="button" onClick={() => { if (active) setSortDirection((value) => value === "asc" ? "desc" : "asc"); else { setSortColumn(column); setSortDirection("asc"); } }} className="flex w-full items-center justify-between gap-3 text-left">
                      <span>{labelPatientColumn(column)}</span><SortIcon className={`size-3.5 ${active ? "text-blue-700" : "text-slate-400"}`} />
                    </button>
                  </th>
                })}
              </tr>
            </thead>
            <tbody>
              {displayedRows.map((row, index) => (
                <tr key={row.id} className={invoice === row || exam === row ? "bg-primary/10" : undefined}>
                  {billing && <td className="text-center"><input type="checkbox" className="size-4 cursor-pointer accent-primary" aria-label={locale === "en" ? `Select invoice ${index + 1}` : `Sélectionner la facture ${index + 1}`} checked={invoice === row} onChange={(event) => setInvoiceSelection(event.target.checked ? { row, title } : null)} /></td>}
                  {imaging && <td>
                    {row.hasExamImage === false ? <span className="text-muted-foreground">Aucune image jointe</span> : (
                      <button type="button" aria-expanded={exam?.id === row.id}
                        onClick={() => setImageSelection(exam?.id === row.id ? undefined : row.id)}
                        className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 font-medium text-foreground hover:bg-muted">
                        <Image className="size-4 shrink-0" aria-hidden />{exam?.id === row.id ? "Fermer l’image" : "Voir l’image"}
                      </button>
                    )}
                  </td>}
                  {columns.map((column) => (
                    <td key={column} className="whitespace-normal break-words font-medium">
                      {typeof row[column] === "string" && isStatusField(column)
                        ? <StatusIndicator value={row[column]}>{hospitalValueLabel(row[column], locale)}</StatusIndicator>
                        : typeof row[column] === "string" && /^(type|gender|priority|method)$/.test(column) ? hospitalValueLabel(row[column], locale) : formatPatientValue(row[column])}
                    </td>
                  ))}
                </tr>
              ))}
              {!displayedRows.length && <tr><td colSpan={columns.length + (billing ? 1 : 0) + (imaging ? 1 : 0)} className="py-10 text-center text-slate-500">{locale === "en" ? "No matching data." : "Aucun résultat correspondant."}</td></tr>}
            </tbody>
          </ResizableTable>
        </div>
      ) : (
        <p className="border border-border bg-muted/55 p-8 text-center text-sm font-semibold text-muted-foreground">{unavailable ? (locale === "en" ? "This section is unavailable." : "Cette section est indisponible.") : (locale === "en" ? "No data." : "Aucune donnée.")}</p>
      )}
      {exam && <div className="mt-4">
        <ImagingImagePanel key={exam.id} orderId={exam.id} canUpload={false} expectedImage={exam.hasExamImage === true} />
      </div>}
    </div>
  );
}
