"use client";

import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { formatPatientValue, labelPatientColumn, readablePatientColumns } from "./helpers";
import { ResizableTable } from "@/components/ui/resizable-table";

export function PatientRecordTable({ title, rows, billing, unavailable, locale = "fr" }: { title: string; rows: any[]; billing?: boolean; unavailable?: boolean; locale?: string }) {
  const columns = readablePatientColumns(rows);

  return (
    <div>
      <h2 className="mb-5 text-2xl font-black text-slate-950">{title}</h2>
      {rows.length ? (
        <div className="overflow-x-auto">
          <ResizableTable storageKey={`patient-record:${title}`} className="w-full min-w-[900px]">
            <thead className="border-b border-border bg-muted">
              <tr>
                {columns.map((column) => (
                  <th key={column} className="border-b border-border px-4 py-3 text-left text-xs font-black uppercase text-muted-foreground">
                    {labelPatientColumn(column)}
                  </th>
                ))}
                {billing && <th className="border-b border-border px-4 py-3 text-right text-xs font-black uppercase text-muted-foreground">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  {columns.map((column) => (
                    <td key={column} className="whitespace-normal break-words px-4 py-3 text-sm font-semibold text-slate-700">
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
            </tbody>
          </ResizableTable>
        </div>
      ) : (
        <p className="border border-border bg-muted/55 p-8 text-center text-sm font-semibold text-muted-foreground">{unavailable ? (locale === "en" ? "This section is unavailable." : "Cette section est indisponible.") : (locale === "en" ? "No data." : "Aucune donnée.")}</p>
      )}
    </div>
  );
}
