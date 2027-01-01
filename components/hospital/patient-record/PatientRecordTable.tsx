"use client";

import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ArrowUpDown, Image, Search } from "lucide-react";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { formatPatientValue, labelPatientColumn, readablePatientColumns } from "./helpers";
import { ImagingImagePanel } from "@/components/hospital/resource-console/ImagingImagePanel";
import { ResizableTable } from "@/components/ui/resizable-table";
import { PrintReceptionTicket } from "./PrintReceptionTicket";
import { OfflineLabCollection } from "./OfflineLabCollection";
import { OfflineLabResult } from "./OfflineLabResult";
import { isStatusField, StatusIndicator } from "@/components/ui/status-indicator";

export function PatientRecordTable({ title, rows, billing, appointments, imaging, laboratory, labValidation, unavailable, offlineUserId, documentAttachments, embedded, locale = "fr" }: { title: string; rows: any[]; billing?: boolean; appointments?: boolean; imaging?: boolean; laboratory?: boolean; labValidation?: boolean; unavailable?: boolean; offlineUserId?: string; documentAttachments?: boolean; embedded?: boolean; locale?: string }) {
  const columns = readablePatientColumns(rows).filter((column) => column !== "hasExamImage" && column !== "contentType" && !["localFileStatus", "localExamStart", "canStartOffline", "canReportOffline", "localExamReport", "canEnterOfflineResult", "canCollectOffline", "localLabCollection", "recordedTestCodes", "localLabResults", "canValidateOffline", "localValidation", "canAttachOfflineImage", "localExamImage", "storage", "localDocumentStatus", "revision", "canCancelOffline", "canCheckInOffline", "localCheckIn", "queueNumber", "checkedInAt", "localCancellation", "localReschedule", "localChangeReason"].includes(column));
  const [appointmentId, setAppointmentId] = useState<string>();
  const [appointmentAction, setAppointmentAction] = useState<"cancel" | "reschedule" | "check-in" | "discard">();
  const [newDate, setNewDate] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const selectedAppointment = appointments ? rows.find((row) => row.id === appointmentId) : undefined;

  async function saveAppointmentChange() {
    const desktop = (window as Window & { doclynEmbedded?: {
      discardAppointmentChange(id: string): Promise<boolean>;
      checkInAppointment(id: string): Promise<boolean>;
      cancelAppointment(id: string): Promise<boolean>;
      rescheduleAppointment(id: string, date: string): Promise<boolean>;
    } }).doclynEmbedded;
    if (!desktop || !appointmentId || !appointmentAction || cancelling) return;
    setCancelling(true);
    try {
      const date = new Date(newDate);
      if (appointmentAction === "reschedule" && !(date.getTime() > Date.now())) {
        toast.error("Choisissez un nouveau créneau à venir.");
        return;
      }
      const saved = appointmentAction === "reschedule" ? await desktop.rescheduleAppointment(appointmentId, date.toISOString())
        : appointmentAction === "discard" ? await desktop.discardAppointmentChange(appointmentId)
        : appointmentAction === "check-in" ? await desktop.checkInAppointment(appointmentId) : await desktop.cancelAppointment(appointmentId);
      if (!saved) throw new Error();
      setAppointmentAction(undefined);
      setAppointmentId(undefined);
      window.dispatchEvent(new Event("doclyn:patient-copy-updated"));
    } catch {
      toast.error(appointmentAction === "discard" ? "Cette demande peut avoir déjà été retirée." : "Ce rendez-vous ne peut plus être modifié depuis sa copie locale.");
    } finally {
      setCancelling(false);
    }
  }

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
  const [validationId, setValidationId] = useState<string>();
  const [validationSaving, setValidationSaving] = useState(false);
  const [validationsQueued, setValidationsQueued] = useState<string[]>([]);
  async function queueValidation() {
    const local = (window as Window & { doclynEmbedded?: { validateLabResult(id: string): Promise<boolean>; validateImagingExam(id: string): Promise<boolean> } }).doclynEmbedded;
    if (!local || !validationId || validationSaving) return;
    setValidationSaving(true);
    try {
      if (!await (imaging ? local.validateImagingExam(validationId) : local.validateLabResult(validationId))) throw new Error();
      setValidationsQueued((queued) => [...queued, validationId]);
      setValidationId(undefined);
    } catch {
      toast.error("Impossible d’enregistrer la validation sur ce poste.");
    } finally {
      setValidationSaving(false);
    }
  }

  const [reportOrderId, setReportOrderId] = useState<string>();
  const [reportText, setReportText] = useState("");
  const [reportSaving, setReportSaving] = useState(false);
  const [queuedReports, setQueuedReports] = useState<Record<string, string>>({});

  async function saveReport() {
    const local = (window as Window & { doclynEmbedded?: { saveImagingReport(id: string, text: string): Promise<boolean> } }).doclynEmbedded;
    if (!reportOrderId || !local || !reportText.trim() || reportSaving) return;
    setReportSaving(true);
    try {
      if (!await local.saveImagingReport(reportOrderId, reportText)) throw new Error();
      setQueuedReports((reports) => ({ ...reports, [reportOrderId]: reportText.trim() }));
      setReportOrderId(undefined);
      setReportText("");
    } catch {
      toast.error("Impossible d’enregistrer le compte rendu sur ce poste.");
    } finally {
      setReportSaving(false);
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
      const path = isDocument ? `emr/documents/${row.id}/attachment` : `billing/invoices/${row.id}/pdf`;
      window.open(`/api/proxy/api/v1/${path}`, "_blank", "noopener,noreferrer");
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
          {selectedAppointment && <div className="flex items-center gap-3 border-b px-4 py-2 text-sm">
            <span>1 rendez-vous sélectionné</span>
            {selectedAppointment.localCheckIn === "failed" || selectedAppointment.localCancellation === "failed" || selectedAppointment.localReschedule?.status === "failed"
              ? <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setAppointmentAction("discard")}>
                Retirer la demande refusée
              </button>
              : <>
            {selectedAppointment.canCheckInOffline && <button type="button" className="rounded-md border px-3 py-1.5"
              onClick={() => setAppointmentAction("check-in")}>Pointer l’arrivée</button>}
            {selectedAppointment.canCancelOffline && Date.parse(selectedAppointment.scheduledAt) > Date.now() && <>
            <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setAppointmentAction("cancel")}>
              Préparer l’annulation
            </button>
            <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => { setNewDate(""); setAppointmentAction("reschedule"); }}>
              Reporter le rendez-vous
            </button>
            </>}
              </>}
            <button type="button" className="ml-auto" onClick={() => setAppointmentId(undefined)}>Désélectionner</button>
          </div>}
          <ResizableTable storageKey={`patient-record:${billing ? "selection:" : ""}${title}`} className="w-full min-w-[900px]">
            <thead className="border-b border-border bg-muted">
              <tr>
                {appointments && <th scope="col">Suivi local</th>}
                {billing && <th scope="col" className="w-12"><span className="sr-only">{locale === "en" ? "Selection" : "Sélection"}</span></th>}
                {imaging && <th scope="col">Image de l’examen</th>}
                {(imaging || laboratory) && embedded && <th scope="col">Prise en charge</th>}
                {labValidation && <th scope="col">Validation biologique</th>}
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
                  {appointments && <td>
                    {(row.localCheckIn === "failed" || row.localCancellation === "failed" || row.localReschedule?.status === "failed") &&
                      <input type="checkbox" checked={selectedAppointment === row} className="mr-2 size-4 accent-primary"
                        aria-label={`Sélectionner la demande à vérifier du rendez-vous ${index + 1}`}
                        onChange={(event) => setAppointmentId(event.target.checked ? row.id : undefined)} />}
                    {row.localCheckIn ? <span className={row.localCheckIn === "failed" ? "text-destructive" : "text-muted-foreground"}>
                      {row.localCheckIn === "failed" ? "Pointage à vérifier" : "Pointage en attente"}
                    </span> : row.localReschedule ? <span className={row.localReschedule.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
                      {row.localReschedule.status === "failed" ? "Report à vérifier" : "Report en attente"}
                      {" · "}{new Date(row.localReschedule.scheduledAt).toLocaleString("fr")}
                    </span> : row.localCancellation ? <span className={row.localCancellation === "failed" ? "text-destructive" : "text-muted-foreground"}>
                      {row.localCancellation === "failed" ? "Annulation à vérifier" : "Annulation en attente"}
                    </span> : (row.canCheckInOffline === true || (row.canCancelOffline === true && row.status !== "CANCELLED" && Date.parse(row.scheduledAt) > Date.now())) &&
                      <input type="checkbox" checked={selectedAppointment === row} className="size-4 accent-primary"
                        aria-label={`Sélectionner le rendez-vous ${index + 1}`} onChange={(event) => setAppointmentId(event.target.checked ? row.id : undefined)} />}
                    {row.queueNumber && <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm">Ticket {row.queueNumber}</p>
                      {["CHECKED_IN", "IN_PROGRESS"].includes(row.status) && row.checkedInAt && <PrintReceptionTicket appointmentId={row.id} />}
                    </div>}
                    {row.localChangeReason && <p className="mt-1 text-sm text-muted-foreground">{row.localChangeReason}</p>}
                  </td>}
                  {billing && <td className="text-center"><input type="checkbox" className="size-4 cursor-pointer accent-primary" aria-label={locale === "en" ? `Select invoice ${index + 1}` : `Sélectionner la facture ${index + 1}`} checked={invoice === row} onChange={(event) => setInvoiceSelection(event.target.checked ? { row, title } : null)} /></td>}
                  {imaging && <td>
                    {(row.localExamImage || (embedded && row.canAttachOfflineImage === true)) ? (
                      <button type="button" aria-expanded={exam?.id === row.id} onClick={() => setImageSelection(exam?.id === row.id ? undefined : row.id)}
                        className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-muted">
                        {row.localExamImage ? "Voir l’image locale" : "Joindre une image"}
                      </button>
                    ) : row.hasExamImage === false ? <span className="text-muted-foreground">Aucune image jointe</span>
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
                    {imaging && row.status !== "VALIDATED" && (row.localValidation || validationsQueued.includes(row.id) ? (
                      <p className="mt-2 text-sm text-muted-foreground">
                        {row.localValidation === "failed" ? "Validation à vérifier" : "Validation en attente de transmission"}
                      </p>
                    ) : row.canValidateOffline === true && (
                      <button type="button" onClick={() => setValidationId(row.id)}
                        className="mt-2 block rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-muted">Valider la demande</button>
                    ))}
                    {imaging && (row.localExamReport || (queuedReports[row.id] && row.canReportOffline === true)) ? (
                      <details className="mt-2">
                        <summary className="cursor-pointer font-medium">{row.localExamReport?.status === "failed"
                          ? "Compte rendu à vérifier" : "Compte rendu en attente de transmission"}</summary>
                        <p className="whitespace-pre-wrap break-words">{row.localExamReport?.text ?? queuedReports[row.id]}</p>
                      </details>
                    ) : imaging && row.canReportOffline === true && (
                      <button type="button" onClick={() => { setReportOrderId(row.id); setReportText(""); }}
                        className="mt-2 block rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-muted">Rédiger le compte rendu</button>
                    )}
                    {laboratory && <><OfflineLabCollection order={row} /><OfflineLabResult order={row} /></>}
                  </td>}
                  {labValidation && <td>
                    {row.localValidation === "failed" ? <span className="text-destructive">À vérifier</span>
                      : row.localValidation || validationsQueued.includes(row.id) ? <span>En attente de transmission</span>
                      : <button type="button" className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-muted"
                        onClick={() => setValidationId(row.id)}>Valider le résultat</button>}
                  </td>}
                  {documentAttachments && <td>{row.localDocumentStatus && <p className="mb-1 text-sm text-muted-foreground">
                    {row.localDocumentStatus === "failed" ? "Transmission à vérifier" : "En attente de transmission"}
                  </p>}
                    {!row.fileId && row.content?.storage !== "doclyn" ? <span className="text-muted-foreground">{row.content?.fileId ? "Disponible dans Documents médicaux" : "Aucun fichier joint"}</span>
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
              {!displayedRows.length && <tr><td colSpan={columns.length + (billing ? 1 : 0) + (imaging ? 1 : 0) + ((imaging || laboratory) && embedded ? 1 : 0) + (documentAttachments ? 1 : 0) + (labValidation ? 1 : 0)} className="py-10 text-center text-slate-500">{locale === "en" ? "No matching data." : "Aucun résultat correspondant."}</td></tr>}
            </tbody>
          </ResizableTable>
        </div>
      ) : (
        <p className="border border-border bg-muted/55 p-8 text-center text-sm font-semibold text-muted-foreground">{unavailable ? (locale === "en" ? "This section is unavailable." : "Cette section est indisponible.") : (locale === "en" ? "No data." : "Aucune donnée.")}</p>
      )}
      <AlertDialog open={Boolean(appointmentAction)}>
        <AlertDialogContent data-doclyn-unsaved-input={appointmentAction ? "" : undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>{appointmentAction === "discard" ? "Retirer la demande locale ?" : appointmentAction === "reschedule" ? "Reporter le rendez-vous" : appointmentAction === "check-in" ? "Pointer l’arrivée du patient" : "Préparer l’annulation du rendez-vous"}</AlertDialogTitle>
            <AlertDialogDescription>{appointmentAction === "discard"
              ? "La demande refusée sera supprimée de la file de ce poste."
              : appointmentAction === "check-in" ? "Le ticket et l’inscription dans la file seront confirmés à la reconnexion." : "Le créneau actuel reste en vigueur jusqu’à la confirmation du serveur."}</AlertDialogDescription>
          </AlertDialogHeader>
          {appointmentAction === "reschedule" && <label className="grid gap-1 text-sm">Nouveau créneau
            <input type="datetime-local" className="rounded-md border border-input bg-background p-2" value={newDate}
              disabled={cancelling} onChange={(event) => setNewDate(event.target.value)} />
          </label>}
          <AlertDialogFooter>
            <button type="button" disabled={cancelling} className="rounded-md border px-3 py-2" onClick={() => setAppointmentAction(undefined)}>Conserver</button>
            <button type="button" disabled={cancelling || (appointmentAction === "reschedule" && !newDate)} className="rounded-md border px-3 py-2" onClick={() => void saveAppointmentChange()}>{appointmentAction === "discard" ? "Retirer de la file" : "Enregistrer sur ce poste"}</button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={Boolean(validationId)}>
        <AlertDialogContent data-doclyn-unsaved-input={validationId ? "" : undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>{imaging ? "Confirmer la validation d’imagerie" : "Confirmer la validation biologique"}</AlertDialogTitle>
            <AlertDialogDescription>
              La validation sera transmise à la reconnexion et prendra effet après les contrôles du serveur.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <button type="button" disabled={validationSaving} onClick={() => setValidationId(undefined)}
              className="rounded-md border border-input px-3 py-2 text-sm">Annuler</button>
            <button type="button" disabled={validationSaving} onClick={() => void queueValidation()}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Confirmer la validation</button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={Boolean(reportOrderId)}>
        <AlertDialogContent data-doclyn-unsaved-input={reportOrderId && (reportText.trim() || reportSaving) ? "" : undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>Compte rendu d’imagerie</AlertDialogTitle>
            <AlertDialogDescription>Le compte rendu sera transmis automatiquement à la reconnexion.</AlertDialogDescription>
          </AlertDialogHeader>
          <label className="grid gap-2 text-sm font-medium">
            Compte rendu
            <textarea autoFocus rows={8} maxLength={8000} disabled={reportSaving} value={reportText}
              onChange={(event) => setReportText(event.target.value)} className="rounded-md border border-input bg-background p-3" />
          </label>
          <AlertDialogFooter>
            <button type="button" disabled={reportSaving} onClick={() => { setReportOrderId(undefined); setReportText(""); }}
              className="rounded-md border border-input px-3 py-2 text-sm">Annuler</button>
            <button type="button" disabled={reportSaving || !reportText.trim()} onClick={() => void saveReport()}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Enregistrer sur ce poste</button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {exam && <div className="mt-4">
        <ImagingImagePanel key={exam.id} orderId={exam.id} canUpload={embedded === true && exam.canAttachOfflineImage === true && !exam.localExamImage}
          offlineUserId={offlineUserId} embedded={embedded} expectedImage={exam.hasExamImage === true || Boolean(exam.localExamImage)}
          queuedStatus={exam.localExamImage} />
      </div>}
    </div>
  );
}
