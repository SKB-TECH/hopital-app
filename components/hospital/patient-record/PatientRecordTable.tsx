"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ArrowUpDown, Image, Search } from "lucide-react";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { formatPatientValue, labelPatientColumn, readablePatientColumns } from "./helpers";
import { ImagingImagePanel } from "@/components/hospital/resource-console/ImagingImagePanel";
import { ResizableTable } from "@/components/ui/resizable-table";
import { isStatusField, StatusIndicator } from "@/components/ui/status-indicator";

export function PatientRecordTable({ title, rows, billing, imaging, laboratory, unavailable, offlineUserId, documentAttachments, embedded, locale = "fr" }: { title: string; rows: any[]; billing?: boolean; imaging?: boolean; laboratory?: boolean; unavailable?: boolean; offlineUserId?: string; documentAttachments?: boolean; embedded?: boolean; locale?: string }) {
  const columns = readablePatientColumns(rows).filter((column) => column !== "hasExamImage" && column !== "contentType" && !["localFileStatus", "localExamStart", "canStartOffline"].includes(column));
  const [examsQueued, setExamsQueued] = useState<string[]>([]);
  const [examSaving, setExamSaving] = useState<string>();
  async function startExam(id: string) {
    const local = (window as Window & { doclynEmbedded?: { startExam(id: string, section: "lab" | "imaging"): Promise<boolean> } }).doclynEmbedded;
    if (!local || examSaving) return;
    setExamSaving(id);
    try {
      if (!await local.startExam(id, laboratory ? "lab" : "imaging")) throw new Error();
      setExamsQueued((queued) => [...queued, id]);
    } catch {
      toast.error("Impossible d’enregistrer la prise en charge sur ce poste.");
    } finally {
      setExamSaving(undefined);
    }
  }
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

  async function downloadFile(row: { id: string; invoiceNumber?: string; title?: string }, isDocument = false) {
    if (!offlineUserId && !embedded) {
      window.open(`/api/proxy/api/v1/billing/invoices/${row.id}/pdf`, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      const desktop = (window as Window & { doclynDesktop?: {
        readDocumentAttachment?: (input: { userId: string; documentId: string }) => Promise<{ type: string; data: string } | null>;
        readInvoicePdf?: (input: { userId: string; invoiceId: string }) => Promise<{ type: string; data: string } | null>;
      } }).doclynDesktop;
      const local = (window as Window & { doclynEmbedded?: {
        documentAttachment(id: string): Promise<{ type: string; data: string } | null>;
        invoicePdf(id: string): Promise<{ type: string; data: string } | null>;
      } }).doclynEmbedded;
      const copy = embedded
        ? await (isDocument ? local?.documentAttachment(row.id) : local?.invoicePdf(row.id))
        : offlineUserId
          ? await (isDocument ? desktop?.readDocumentAttachment?.({ userId: offlineUserId, documentId: row.id })
            : desktop?.readInvoicePdf?.({ userId: offlineUserId, invoiceId: row.id }))
          : null;
      if (!copy) {
        toast.info("Aucune copie locale de ce fichier.");
        return;
      }
      const bytes = Uint8Array.from(atob(copy.data), (character) => character.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: copy.type }));
      const link = document.createElement("a");
      link.href = url;
      const reference = String(isDocument ? row.title ?? "" : row.invoiceNumber ?? "").replace(/[^a-z0-9_-]/gi, "-").slice(0, 80);
      const prefix = isDocument ? "Document" : "Facture";
      const extension = new Map([
        ["application/pdf", "pdf"], ["image/png", "png"], ["image/jpeg", "jpg"],
        ["image/webp", "webp"], ["text/plain", "txt"], ["application/dicom", "dcm"],
      ]).get(copy.type);
      if (!extension) { URL.revokeObjectURL(url); return; }
      link.download = reference ? `${prefix}-${reference}.${extension}` : `${prefix}.${extension}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      toast.error("Impossible de lire ce fichier local.");
    }
  }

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
            {invoice.localFileStatus === "missing" ? <span className="text-muted-foreground">PDF indisponible hors connexion</span>
              : invoice.localFileStatus === "none" ? <span className="text-muted-foreground">Aucun PDF disponible</span>
              : <button type="button" onClick={() => void downloadFile(invoice)} className="rounded-md border bg-card px-3 py-1.5 font-medium hover:bg-muted">
                {invoice.localFileStatus === "available" ? "Télécharger le PDF local" : "PDF"}
              </button>}
            <button type="button" onClick={() => setInvoiceSelection(null)} className="ml-auto rounded-md px-2 py-1 hover:bg-muted">{locale === "en" ? "Clear selection" : "Désélectionner"}</button>
          </div>}
          <ResizableTable storageKey={`patient-record:${billing ? "selection:" : ""}${title}`} className="w-full min-w-[900px]">
            <thead className="border-b border-border bg-muted">
              <tr>
                {billing && <th scope="col" className="w-12"><span className="sr-only">{locale === "en" ? "Selection" : "Sélection"}</span></th>}
                {imaging && <th scope="col">Image de l’examen</th>}
                {(imaging || laboratory) && embedded && <th scope="col">Prise en charge</th>}
                {documentAttachments && <th scope="col">Pièce jointe</th>}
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
                    {row.hasExamImage === false ? <span className="text-muted-foreground">Aucune image jointe</span>
                      : row.localFileStatus === "missing" || row.localFileStatus === "none" ? <span className="text-muted-foreground">Image indisponible hors connexion</span> : (
                      <button type="button" aria-expanded={exam?.id === row.id}
                        onClick={() => setImageSelection(exam?.id === row.id ? undefined : row.id)}
                        className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 font-medium text-foreground hover:bg-muted">
                        <Image className="size-4 shrink-0" aria-hidden />{exam?.id === row.id ? "Fermer l’image" : "Voir l’image"}
                      </button>
                    )}
                  </td>}
                  {(imaging || laboratory) && embedded && <td>
                    {row.localExamStart === "failed" ? <span className="text-destructive">Synchronisation à vérifier</span>
                      : row.status === "IN_PROGRESS" ? <span className="text-muted-foreground">En cours</span>
                      : row.localExamStart || examsQueued.includes(row.id) ? <span className="text-muted-foreground">En attente de transmission</span>
                      : row.canStartOffline === true && <button type="button" disabled={Boolean(examSaving)}
                        onClick={() => void startExam(row.id)} className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-muted">{laboratory ? "Démarrer l’analyse" : "Démarrer l’examen"}</button>}
                  </td>}
                  {documentAttachments && <td>{!row.fileId ? <span className="text-muted-foreground">Aucun fichier joint</span>
                    : row.localFileStatus === "missing" ? <span className="text-muted-foreground">Fichier indisponible hors connexion</span>
                    : <button type="button" onClick={() => void downloadFile(row, true)}
                      className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-muted">Télécharger</button>}</td>}
                  {columns.map((column) => (
                    <td key={column} className="whitespace-normal break-words font-medium">
                      {typeof row[column] === "string" && isStatusField(column)
                        ? <StatusIndicator value={row[column]}>{hospitalValueLabel(row[column], locale)}</StatusIndicator>
                        : typeof row[column] === "string" && /^(type|gender|priority|method)$/.test(column) ? hospitalValueLabel(row[column], locale) : formatPatientValue(row[column])}
                    </td>
                  ))}
                </tr>
              ))}
              {!displayedRows.length && <tr><td colSpan={columns.length + (billing ? 1 : 0) + (imaging ? 1 : 0) + ((imaging || laboratory) && embedded ? 1 : 0) + (documentAttachments ? 1 : 0)} className="py-10 text-center text-slate-500">{locale === "en" ? "No matching data." : "Aucun résultat correspondant."}</td></tr>}
            </tbody>
          </ResizableTable>
        </div>
      ) : (
        <p className="border border-border bg-muted/55 p-8 text-center text-sm font-semibold text-muted-foreground">{unavailable ? (locale === "en" ? "This section is unavailable." : "Cette section est indisponible.") : (locale === "en" ? "No data." : "Aucune donnée.")}</p>
      )}
      {exam && <div className="mt-4">
        <ImagingImagePanel key={exam.id} orderId={exam.id} canUpload={false} offlineUserId={offlineUserId} embedded={embedded} expectedImage={exam.hasExamImage === true} />
      </div>}
    </div>
  );
}
