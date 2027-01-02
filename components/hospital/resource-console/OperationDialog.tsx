"use client";

import { Button } from "@/components/ui/button";

import { Select, SelectOption } from "@/components/ui/select";

import { userErrorMessage } from "@/shared/lib/http/user-error";

import { useEffect, useState, type ReactNode } from "react";
import { Activity, Baby, CalendarRange, CheckCircle2, CreditCard, Loader2, Pill, Plus, Receipt, Search, Send, Trash2, UserRound, WalletCards, X } from "lucide-react";
import { hospitalText, hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { api } from "@/shared/lib/http/api";
import { examServiceType } from "@/shared/lib/pricing-catalog";
import RichTextEditor from "@/components/forms/RichTextEditor";
import type { OperationState } from "./types";
import { formatValue, invoiceApiPayload, invoiceBalance, isTechnicalKey, isUuid, nextStatuses, nextSurgeryStatuses, normalizeRows } from "./utils";
import { operationTitle } from "./operation-utils";
import { ReferenceField, SelectField, TextAreaField, TextField } from "./ResourceFields";

const PAYMENT_CURRENCIES = ["CDF", "USD", "EUR"];

export function OperationDialog({ operation, form, setForm, posting, locale = "fr", onClose, onSubmit }: { operation: OperationState; form: Record<string, any>; setForm: (form: Record<string, any>) => void; posting: boolean; locale?: string; onClose: () => void; onSubmit: () => void }) {
  const [cashRates, setCashRates] = useState<{ usdToCdf: number; eurToCdf: number } | null>(null);
  const title = hospitalText(operationTitle(operation.kind), locale);
  const [refundPreview, setRefundPreview] = useState<{ amount: string; currency: string } | null>(null);
  const [refundError, setRefundError] = useState("");
  const refundingTransfusionInvoice = operation.kind === "refund-transfusion-invoice";
  const voidingTransfusionInvoice = operation.kind === "void-transfusion-invoice";
  const cancellingReservation = operation.kind === "cancel-transfusion-reservation";
  const cancellationBlocked = cancellingReservation && !operation.row?.canCancelReservation;
  const isInvoiceFlow = operation.kind === "preview-invoice" || operation.kind === "generate-invoice";
  const isRoutedInvoice = isInvoiceFlow && operation.endpoint === "/billing/invoices/route";
  const isPharmacySale = isInvoiceFlow && form.sourceType === "DISPENSATION" && form.sourceId;
  const isPharmacyPayment = operation.kind === "pay-invoice" && operation.endpoint === "/pharmacy/sales";
  const isWideDialog = isInvoiceFlow || operation.kind === "request-patient-service";
  const paymentDocumentNumber = operation.row?.invoiceNumber ?? operation.row?.saleNumber ?? operation.row?.documentNumber ?? "Document caisse";
  const invoiceCurrency = normalizePaymentCurrency(operation.row?.currency) || "CDF";
  const paymentCurrency = normalizePaymentCurrency(form.paymentCurrency);
  const requiredPayment = invoiceBalance(operation.row);
  const convertedInvoiceAmount = paymentCurrency === invoiceCurrency
    ? requiredPayment
    : cashRates && paymentCurrency ? convertPaymentAmount(requiredPayment, invoiceCurrency, paymentCurrency, cashRates) : null;
  const receivedEquivalent = paymentCurrency === invoiceCurrency
    ? Number(form.amount || 0)
    : cashRates && paymentCurrency ? convertPaymentAmount(Number(form.amount || 0), paymentCurrency, invoiceCurrency, cashRates) : null;
  const paymentTolerance = paymentCurrency === invoiceCurrency
    ? 0.01
    : cashRates && paymentCurrency ? Math.max(0.01, convertPaymentAmount(0.01, paymentCurrency, invoiceCurrency, cashRates) ?? 0.01) : 0.01;
  const paymentAmountValid = operation.kind !== "pay-invoice" || Boolean(
    paymentCurrency && form.method && Number(form.amount) > 0 && receivedEquivalent != null && Math.abs(receivedEquivalent - requiredPayment) <= paymentTolerance,
  );

  useEffect(() => {
    if (operation.kind !== "pay-invoice") return;
    let active = true;
    api.get("/billing/cash-sessions/current").then((response) => {
      if (!active || !response.data) return;
      setCashRates({ usdToCdf: Number(response.data.usdToCdf), eurToCdf: Number(response.data.eurToCdf) });
    }).catch(() => { if (active) setCashRates(null); });
    return () => { active = false; };
  }, [operation.kind]);

  useEffect(() => {
    if (!refundingTransfusionInvoice || !operation.row?.id) return;
    const controller = new AbortController();
    setRefundPreview(null);
    setRefundError("");
    api.get(`/billing/invoices/${operation.row.id}/refund-transfusion`, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setRefundPreview(data); })
      .catch((error) => {
        if (!controller.signal.aborted) setRefundError(userErrorMessage(error, { fallback: "Impossible de vérifier votre caisse." }));
      });
    return () => controller.abort();
  }, [refundingTransfusionInvoice, operation.row?.id]);

  const selectPaymentCurrency = (currency: string) => {
    const normalized = normalizePaymentCurrency(currency);
    const converted = cashRates ? convertPaymentAmount(invoiceBalance(operation.row), invoiceCurrency, normalized, cashRates) : null;
    setForm({ ...form, paymentCurrency: normalized, amount: converted == null ? "" : roundMoney(converted) });
  };

  return (
    <div className="fixed inset-0 z-[80] bg-slate-950/40">
      <div className={`ml-auto h-full w-full overflow-x-hidden overflow-y-auto border-l border-border bg-card shadow-2xl dark:border-slate-700 dark:bg-slate-900 ${isInvoiceFlow ? "max-w-none" : isWideDialog ? "max-w-5xl" : "max-w-2xl"}`}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-border bg-white px-7 py-5 dark:border-slate-700 dark:bg-slate-900">
          <div>
            <h2 className="text-2xl font-black text-slate-950 dark:text-white">{isPharmacySale ? "Vente pharmacie" : title}</h2>
            <p className="mt-1 text-sm font-semibold text-muted-foreground dark:text-slate-300">{isPharmacySale ? "Médicaments délivrés, montant et encaissement" : isInvoiceFlow ? "Facturation patient, prestations et encaissement" : "Action métier sécurisée"}</p>
          </div>
          <button onClick={onClose} className="rounded-lg border border-slate-300 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"><X className="size-5" /></button>
        </div>
        <div className="space-y-5 p-4 sm:p-6 lg:p-7">
          {isRoutedInvoice ? <RoutedInvoicePreview form={form} row={operation.row} setForm={setForm} /> :
            isInvoiceFlow ? <InvoiceWorkflow operationKind={operation.kind} form={form} setForm={setForm} /> : null}
          {operation.kind === "close-cash-session" ? <>
            <p className="text-sm text-muted-foreground">Confirmez la fermeture de la caisse de {operation.row?.cashierName} pour le {formatValue(operation.row?.businessDate)}.</p>
            <TextAreaField label="Note de clôture (facultative)" value={form.closingNote ?? ""} onChange={(value) => setForm({ ...form, closingNote: value })} />
          </> : null}
          {operation.kind === "pay-invoice" ? <>
            <div className="border border-border bg-slate-950 p-5 text-white">
              <p className="text-xs font-black uppercase tracking-wide text-blue-200">{isPharmacyPayment ? "Vente pharmacie à encaisser" : "Facture à encaisser"}</p>
              <p className="mt-2 text-2xl font-black">{formatMoney(invoiceBalance(operation.row), operation.row?.currency ?? "USD")}</p>
              <p className="mt-1 text-sm font-semibold text-slate-300">{paymentDocumentNumber}</p>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <TextField type="number" label="Montant encaissé" value={form.amount} onChange={(value) => setForm({ ...form, amount: Number(value) })} />
              <SelectField label="Devise reçue" value={form.paymentCurrency ?? ""} onChange={selectPaymentCurrency} options={PAYMENT_CURRENCIES} />
              <SelectField label="Méthode" value={form.method} onChange={(value) => setForm({ ...form, method: value })} options={["CASH", "CARD", "MOBILE_MONEY", "BANK_TRANSFER"]} />
            </div>
            {!isPharmacyPayment && <TextField label="Nom du payeur (facultatif)" value={form.payerName ?? ""}
              onChange={(value) => setForm({ ...form, payerName: String(value).slice(0, 120) })} />}
            {paymentCurrency && paymentCurrency !== invoiceCurrency ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Calcul automatique de change</p>
                {cashRates && convertedInvoiceAmount != null ? <>
                  <p className="mt-2 text-lg font-semibold">{formatMoney(invoiceBalance(operation.row), invoiceCurrency)} = {formatMoney(roundMoney(convertedInvoiceAmount), paymentCurrency)}</p>
                  <p className="mt-1 text-sm">Taux de la caisse : 1 USD = {cashRates.usdToCdf} CDF · 1 EUR = {cashRates.eurToCdf} CDF</p>
                  <p className="mt-2 text-sm font-semibold">Montant saisi équivalent à {formatMoney(roundMoney(receivedEquivalent ?? 0), invoiceCurrency)}</p>
                </> : <p className="mt-2 text-sm font-semibold text-amber-800">Les taux de change de la caisse ouverte sont indisponibles.</p>}
              </div>
            ) : null}
            {!paymentAmountValid ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">Le bouton restera désactivé jusqu’à ce que le montant reçu corresponde exactement au montant à encaisser.</p> : null}
            <div className="border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-900 dark:border-slate-700 dark:bg-slate-950 dark:text-blue-100">
              La référence du reçu est générée automatiquement par la caisse. Pour carte ou mobile money, elle peut être ajoutée depuis le reçu opérateur si nécessaire.
            </div>
          </> : null}
          {operation.kind === "discharge" ? <>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-semibold">Contrôle médical et financier obligatoire</p>
              <p className="mt-1">La confirmation calcule les dernières nuitées et vérifie toutes les prestations du séjour. Si un montant reste à facturer ou à payer, la sortie sera mise en attente de la caisse et aucun billet de sortie ne pourra être remis.</p>
            </div>
            <RichTextField label="Diagnostic principal et diagnostics associés" value={form.diagnosis} onChange={(value) => setForm({ ...form, diagnosis: value })} />
            <RichTextField label="Résumé de sortie" value={form.summary} onChange={(value) => setForm({ ...form, summary: value })} />
            <SelectField label="État du patient à la sortie" value={form.conditionAtDischarge} onChange={(value) => setForm({ ...form, conditionAtDischarge: value })} options={["STABLE", "AMELIORE", "GUERI", "A_SURVEILLER", "TRANSFERE", "SORTIE_CONTRE_AVIS"]} />
            <RichTextField label="Traitements et actes réalisés pendant le séjour" value={form.treatment} onChange={(value) => setForm({ ...form, treatment: value })} />
            <RichTextField label="Médicaments et ordonnance de sortie" value={form.medications} onChange={(value) => setForm({ ...form, medications: value })} />
            <RichTextField label="Suivi et prochains rendez-vous" value={form.followUp} onChange={(value) => setForm({ ...form, followUp: value })} />
            <RichTextField label="Consignes, régime, soins et signes d’alerte" value={form.recommendations} onChange={(value) => setForm({ ...form, recommendations: value })} />
            <SelectField label="Destination" value={form.destination} onChange={(value) => setForm({ ...form, destination: value })} options={["DOMICILE", "TRANSFERT_AUTRE_STRUCTURE", "CENTRE_REEDUCATION", "SOINS_DOMICILE", "AUTRE"]} />
          </> : null}
          {operation.kind === "complete-consultation" ? <>
            <RichTextField label="Évaluation / diagnostic" value={form.assessment} onChange={(value) => setForm({ ...form, assessment: value })} />
            <RichTextField label="Plan de traitement" value={form.plan} onChange={(value) => setForm({ ...form, plan: value })} />
            <RichTextField label="Notes finales" value={form.notes} onChange={(value) => setForm({ ...form, notes: value })} />
          </> : null}
          {operation.kind === "request-exams" ? <ExamRequestWorkflow form={form} setForm={setForm} row={operation.row} /> : null}
          {operation.kind === "request-patient-service" ? <PatientServiceRequestWorkflow form={form} setForm={setForm} row={operation.row} /> : null}
          {operation.kind === "confirm-birth" ? <BirthConfirmationWorkflow form={form} setForm={setForm} row={operation.row} /> : null}
          {operation.kind === "send-to-surgery" ? <SendToSurgeryWorkflow form={form} setForm={setForm} row={operation.row} /> : null}
          {operation.kind === "surgery-status" ? <>
            <div className="border border-border bg-muted/55 p-4">
              <p className="text-xs font-black uppercase tracking-wide text-muted-foreground">Intervention</p>
              <p className="mt-1 text-lg font-black text-slate-950">{operation.row?.procedureName ?? operation.row?.roomName ?? "Bloc opératoire"}</p>
              <p className="mt-1 text-sm font-semibold text-muted-foreground">Statut actuel: {hospitalValueLabel(String(operation.row?.status ?? operation.row?.result ?? "-"))}</p>
            </div>
            <SelectField label="Nouveau statut de salle" value={form.status} onChange={(value) => setForm({ ...form, status: value })} options={nextSurgeryStatuses(operation.row?.status)} />
            <p className="border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-900">Validez la check-list OMS à chaque étape requise. La clôture exige aussi un comptage matériel conforme.</p>
          </> : null}
          {operation.kind === "validate-oms-step" ? <>
            <div className="border border-blue-200 bg-blue-50 p-4 text-sm font-bold text-blue-900">Validation nominative et horodatée de la check-list OMS. L’incision ne sera autorisée qu’après validation de l’induction.</div>
            <SelectField label="Étape OMS" value={form.step} onChange={(value) => setForm({ ...form, step: value })} options={["before-induction", "before-incision", "before-exit"]} />
          </> : null}
          {operation.kind === "validate-material-count" ? <p className="border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-900">Confirmer le comptage opératoire. Si une compresse, aiguille ou instrument manque, le système bloquera la clôture.</p> : null}
          {operation.kind === "administer-medication" ? <>
            {form.resumedScan && <p role="status" className="rounded-md border border-amber-300 bg-muted p-3 text-sm">
              Scan repris depuis ce poste. Vérifiez les informations et validez le lot en ligne.
            </p>}
            <div className="border border-border bg-slate-950 p-4 text-white">
              <p className="text-xs font-black uppercase tracking-wide text-blue-200">Validation au lit du patient</p>
              <p className="mt-1 text-lg font-black">{operation.row?.medicine ?? "Médicament"}</p>
              <p className="mt-1 text-sm font-semibold text-slate-300">{operation.row?.dose ? `Dose: ${operation.row.dose}` : "Dose prescrite"} · {operation.row?.patientName ?? operation.row?.medicalRecordNumber ?? "Patient"}</p>
            </div>
            <TextField label="Code-barres scanné" value={form.scannedBarcode} onChange={(value) => setForm({ ...form, scannedBarcode: value })} />
            <TextField type="datetime-local" label="Administré le" value={form.administeredAt} onChange={(value) => setForm({ ...form, administeredAt: value })} />
            <TextAreaField label="Note infirmière" value={form.notes} onChange={(value) => setForm({ ...form, notes: value })} />
          </> : null}
          {operation.kind === "complete-nursing-task" ? <>
            <div className="border border-border bg-muted/55 p-4">
              <p className="text-xs font-black uppercase tracking-wide text-muted-foreground">Soin / tâche</p>
              <p className="mt-1 text-lg font-black text-slate-950">{operation.row?.description ?? operation.row?.type ?? "Tâche infirmière"}</p>
              <p className="mt-1 text-sm font-semibold text-muted-foreground">Statut actuel: {operation.row?.status ?? "-"}</p>
            </div>
            <SelectField translate label={operation.endpoint === "/blood-bank/crossmatches" ? "Résultat constaté" : "Nouveau statut"} value={form.status} onChange={(value) => setForm({ ...form, status: value })} options={["DONE", "IN_PROGRESS", "POSTPONED", "MISSED", "CANCELLED"]} />
            <TextField type="datetime-local" label="Exécuté le" value={form.executedAt} onChange={(value) => setForm({ ...form, executedAt: value })} />
            <TextAreaField label="Transmission / note" value={form.notes} onChange={(value) => setForm({ ...form, notes: value })} />
          </> : null}
          {operation.kind === "resend-user-invitation" ? (
            <div className="border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-900">
              Un nouveau mot de passe temporaire sera généré et envoyé uniquement à {operation.row?.email ?? "l’utilisateur"}. Il ne sera pas affiché à l’écran.
            </div>
          ) : null}
          {operation.kind === "stock-movement" ? <>
            <ReferenceField referenceKey="stockItemId" label="Article stock" value={form.stockItemId} onChange={(value) => setForm({ ...form, stockItemId: value })} />
            <SelectField label="Type" value={form.type} onChange={(value) => setForm({ ...form, type: value })} options={["RECEIPT", "ISSUE", "ADJUSTMENT"]} />
            <p className="text-sm text-muted-foreground">Pour déplacer du stock entre deux réserves, utilisez le transfert du module Logistique.</p>
            <TextField type="number" label="Quantité" value={form.quantity} onChange={(value) => setForm({ ...form, quantity: Number(value) })} />
            <TextField label="Référence" value={form.reference} onChange={(value) => setForm({ ...form, reference: value })} />
          </> : null}
          {operation.kind === "start-paid-blood-request" ? <>
            <div className="rounded-lg border border-border bg-muted/55 p-4 text-sm">
              <p className="font-semibold">{operation.row?.patientName} · {operation.row?.medicalRecordNumber}</p>
              <p className="mt-1 text-muted-foreground">{operation.row?.serviceName} · Facture {operation.row?.invoiceNumber}</p>
              <p className="mt-1 text-muted-foreground">Quantité payée · {operation.row?.quantity}</p>
            </div>
            <SelectField label="Groupe sanguin" value={form.bloodGroup}
              onChange={(value) => setForm({ ...form, bloodGroup: value })}
              options={["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]} />
            <TextField label="Composant sanguin" value={form.componentType}
              onChange={(value) => setForm({ ...form, componentType: value })} />
            <div>
              <p className="mb-2 text-sm font-semibold">Indication clinique</p>
              <RichTextEditor value={form.indication ?? ""} onChange={(value) => setForm({ ...form, indication: value })} minHeight="min-h-40" />
            </div>
            <label className="flex items-center gap-3 text-sm font-medium">
              <input type="checkbox" className="size-4 accent-primary" checked={form.emergency === true}
                onChange={(event) => setForm({ ...form, emergency: event.target.checked })} />
              Demande urgente
            </label>
          </> : null}
          {refundingTransfusionInvoice ? <>
            <div className="rounded-lg border border-border bg-muted/55 p-4 text-sm">
              <p className="font-semibold">{operation.row?.invoiceNumber} · {operation.row?.patientName}</p>
              {refundPreview ? <>
                <p className="mt-2 text-lg font-semibold tabular-nums">
                  {new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2 }).format(Number(refundPreview.amount))} {refundPreview.currency}
                </p>
                <p className="mt-1 text-muted-foreground">Le remboursement sera inscrit comme sortie dans votre caisse ouverte.</p>
              </> : <p role={refundError ? "alert" : "status"} className="mt-2 text-muted-foreground">{refundError || "Vérification de votre caisse…"}</p>}
            </div>
            <TextAreaField label="Motif du remboursement" value={form.notes} onChange={(value) => setForm({ ...form, notes: value })} />
            <label className="flex items-center gap-3 text-sm font-medium">
              <input type="checkbox" className="size-4 accent-primary" disabled={!refundPreview} checked={form.confirmed === true}
                onChange={(event) => setForm({ ...form, confirmed: event.target.checked })} />
              Je confirme la sortie de caisse avant de remettre les espèces au patient.
            </label>
          </> : null}
          {voidingTransfusionInvoice ? <>
            <div className="rounded-lg border border-border bg-muted/55 p-4 text-sm">
              <p className="font-semibold">{operation.row?.invoiceNumber} · {operation.row?.patientName}</p>
              <p className="mt-1 text-muted-foreground">Cette facture couvre une poche encore réservée. Après l’annulation, la banque de sang pourra libérer la poche.</p>
            </div>
            <TextAreaField label="Motif de l’annulation" value={form.notes} onChange={(value) => setForm({ ...form, notes: value })} />
          </> : null}
          {cancellingReservation ? <>
            <div className="rounded-lg border border-border bg-muted/55 p-4 text-sm">
              <p className="font-semibold">{operation.row?.patientName} · Poche {operation.row?.bagNumber}</p>
              <p className="mt-1 text-muted-foreground">{cancellationBlocked
                ? operation.row?.invoiceNumber
                  ? `La caisse doit régulariser la facture ${operation.row.invoiceNumber} avant la libération de la poche.`
                  : "La caisse doit vérifier la charge associée à cette réservation."
                : operation.row?.prepaid
                  ? "La poche sera libérée selon sa date de péremption. Le paiement restera lié à la demande."
                  : "La charge ne sera plus facturable et la poche sera libérée selon sa date de péremption."}</p>
            </div>
            {!cancellationBlocked && <TextAreaField label="Motif de l’annulation" value={form.notes} onChange={(value) => setForm({ ...form, notes: value })} />}
          </> : null}
          {operation.kind === "change-status" ? <>
            {form.preparedBagNumber && <p role="status" className="rounded-md border border-amber-300 bg-muted p-3 text-sm">
              {form.preparedTransfusionStatus === "ADMINISTERED" ? "Administration préparée" : "Délivrance préparée"} sur ce poste pour la poche {form.preparedBagNumber}. Vérifiez la poche avant de confirmer.
            </p>}
            <div className="border border-border bg-muted/55 p-4">
              <p className="text-xs font-black uppercase tracking-wide text-muted-foreground">Statut actuel</p>
              <p className="mt-1 text-lg font-black text-slate-950">{operation.row?.status ?? "-"}</p>
            </div>
            <SelectField label="Nouveau statut" value={form.status} onChange={(value) => setForm({ ...form, status: value })} options={nextStatuses(operation.endpoint ?? "", operation.row?.status ?? operation.row?.result)} />
            {(operation.endpoint === "/nursing/medications"
              || (operation.endpoint === "/blood-bank/transfusions" && form.preparedTransfusionStatus === "ADMINISTERED"))
              && form.status === "ADMINISTERED" ? <TextField type="datetime-local" label="Administré le" value={form.administeredAt} onChange={(value) => setForm({ ...form, administeredAt: value })} /> : null}
            {operation.endpoint !== "/blood-bank/transfusions" || form.status === "REACTION" ? (
              <TextAreaField label={operation.endpoint === "/blood-bank/transfusions" ? "Réaction observée" : "Notes / justification"} value={form.notes} onChange={(value) => setForm({ ...form, notes: value })} />
            ) : null}
          </> : null}
          {operation.kind === "recycle-claim" || operation.kind === "transfer-claim-to-patient" ? (
            <div className="rounded border border-border p-4">
              <p className="font-semibold">{operation.row?.claimNumber} · {operation.row?.invoiceNumber}</p>
              <p className="mt-2 text-sm">{operation.kind === "recycle-claim"
                ? "Confirmez la remise du dossier dans la file de télétransmission."
                : "Confirmez le transfert de la part rejetée vers le solde de la facture patient."}</p>
            </div>
          ) : null}
          {operation.kind === "ack-diagnostic-alert" ? <div className="rounded border border-border p-4">
            <p className="font-semibold">{operation.row?.patientName}</p>
            <p className="mt-2 text-sm">{operation.row?.message}</p>
            <p className="mt-3 text-sm text-muted-foreground">Confirmez que vous avez pris connaissance de cette alerte.</p>
          </div> : null}
          {operation.kind === "sign-imaging-study" ? <>
            {form.rejectedPacsReport && (
              <details className="space-y-2 rounded-md border border-border p-3 text-sm">
                <summary className="cursor-pointer font-medium">Comparer avec la saisie locale refusée</summary>
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <p className="font-medium">Version actuelle</p>
                    <p className="max-h-60 overflow-auto whitespace-pre-wrap break-words">{operation.row?.finalReport || "Aucun texte dans la version actuelle."}</p>
                  </div>
                  <div>
                    <p className="font-medium">Saisie locale refusée</p>
                    <p className="max-h-60 overflow-auto whitespace-pre-wrap break-words">{form.rejectedPacsReport.finalReport}</p>
                  </div>
                </div>
                <Button type="button" variant="outline" size="sm" disabled={posting}
                  onClick={() => setForm({ ...form, finalReport: form.rejectedPacsReport.finalReport, reusedPacsReportId: form.rejectedPacsReport.id })}>
                  Reprendre le texte local
                </Button>
              </details>
            )}
            <TextAreaField label="Compte rendu à signer" value={form.finalReport} onChange={(value) => setForm({ ...form, finalReport: value })} />
          </> : null}
          {operation.kind === "validate-lab" ? <p className="border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-800">Confirmer la validation biologique de ce résultat. Cette action engage le validateur.</p> : null}
          {operation.kind === "receive-purchase-order" && <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Saisissez les quantités livrées aujourd’hui. Laissez les lignes non livrées vides.</p>
            {(Array.isArray(operation.row?.items) ? operation.row.items : []).map((line: { description?: string; itemId?: string; quantity: number; receivedQuantity?: number }, index: number) => {
              const received = Number(line.receivedQuantity ?? 0);
              const remaining = Math.max(0, Number((Number(line.quantity) - received).toPrecision(15)));
              return <div key={index} className="grid items-center gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
                <div>
                  <p className="font-semibold">{line.description || `Article ${index + 1}`}</p>
                  <p className="text-sm text-muted-foreground">{received} déjà reçu · {remaining} restant</p>
                  {!line.itemId && <p className="text-sm text-destructive">Associez cette ligne à un article de stock dans la commande.</p>}
                </div>
                <label className="text-sm font-medium">
                  Quantité livrée
                  <input type="number" min="0" max={remaining} step="any" disabled={!line.itemId || remaining === 0} value={form.receiptQuantities[index] ?? ""} onChange={(event) => setForm({ ...form, receiptQuantities: form.receiptQuantities.map((value: string, row: number) => row === index ? event.target.value : value) })} className="mt-1 block w-full rounded-md border border-input bg-card px-3 py-2" />
                </label>
              </div>;
            })}
          </div>}
          <div className="flex justify-end gap-3 border-t border-border pt-5 dark:border-slate-700">
            <button onClick={onClose} className="h-12 rounded-lg border border-slate-300 bg-white px-5 text-sm font-black text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800">Annuler</button>
            <button disabled={posting || (refundingTransfusionInvoice && (!refundPreview || !form.confirmed || !String(form.notes ?? "").trim())) || cancellationBlocked || ((voidingTransfusionInvoice || cancellingReservation) && !String(form.notes ?? "").trim()) || (isRoutedInvoice && !form.preview) || !paymentAmountValid} onClick={onSubmit} className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-primary px-6 text-sm font-black text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">{posting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}{isPharmacySale ? "Valider la vente" : isInvoiceFlow ? operation.kind === "generate-invoice" ? "Générer la facture" : "Calculer l’aperçu" : "Confirmer"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PatientServiceRequestWorkflow({ form, setForm, row }: { form: Record<string, any>; setForm: (value: Record<string, any>) => void; row: any }) {
  const [services, setServices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [search, setSearch] = useState("");
  useEffect(() => {
    let mounted = true;
    api.get("/pricing/catalog").then((response) => {
      if (mounted) setServices(normalizeRows(response.data).filter((service) => service.active !== false));
    }).catch(() => { if (mounted) setCatalogError(true); }).finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, []);
  const selected = Array.isArray(form.services) ? form.services : [];
  const filteredServices = services.filter((service) => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return [service.name, service.code, service.category, hospitalValueLabel(String(service.category ?? "").toUpperCase())].some((value) => String(value ?? "").toLowerCase().includes(query));
  });
  const toggle = (service: any) => {
    if (service.unitPrice === null || service.unitPrice === undefined || service.unitPrice === "") return;
    const exists = selected.some((item: any) => item.code === service.code);
    setForm({ ...form, services: exists ? selected.filter((item: any) => item.code !== service.code) : [...selected, { code: service.code, name: service.name, quantity: 1, unitPrice: service.unitPrice, currency: service.currency }] });
  };
  const totalByCurrency = selected.reduce((totals: Record<string, number>, item: any) => {
    const currency = item.currency || "CDF";
    totals[currency] = (totals[currency] || 0) + Number(item.unitPrice || 0) * Number(item.quantity || 1);
    return totals;
  }, {});
  return <div className="space-y-4">
    <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
      <p className="font-black">Patient : {row?.firstName} {row?.lastName}</p>
      <p className="mt-1">Sélectionnez les prestations à payer. La demande sera immédiatement visible à la caisse.</p>
    </div>
    <div className="flex h-12 items-center gap-3 rounded-lg border border-border bg-card px-4">
      <Search className="size-5 shrink-0 text-muted-foreground" />
      <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Rechercher une prestation par nom, code ou catégorie..." className="h-full w-full bg-transparent text-sm font-semibold outline-none placeholder:text-muted-foreground" />
      {search ? <button type="button" onClick={() => setSearch("")} className="text-xs font-black text-blue-700">Effacer</button> : null}
    </div>
    <div className="max-h-[60vh] overflow-y-auto rounded-lg border border-border">
      {loading ? <p className="p-5 text-sm text-muted-foreground">Chargement des prestations...</p> : catalogError ? <p role="alert" className="p-5 text-sm text-destructive">Le catalogue est indisponible. Rouvrez le formulaire pour réessayer.</p> : !filteredServices.length ? <p className="p-5 text-sm text-muted-foreground">Aucune prestation ne correspond à la recherche.</p> : filteredServices.map((service) => {
        const item = selected.find((entry: any) => entry.code === service.code);
        return <div key={service.id || service.code} className={`grid gap-3 border-b border-border p-4 last:border-0 md:grid-cols-[1fr_110px_150px] ${item ? "bg-blue-50/70" : "bg-card"}`}>
          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" checked={Boolean(item)} disabled={service.unitPrice === null || service.unitPrice === undefined || service.unitPrice === ""} onChange={() => toggle(service)} className="mt-1 size-4 disabled:cursor-not-allowed" />
            <span><span className="block font-black text-slate-950">{service.name}</span><span className="text-xs font-semibold text-muted-foreground">{hospitalValueLabel(String(service.category ?? "").toUpperCase())} · {service.code}</span></span>
          </label>
          {item ? <input type="number" min="1" value={item.quantity} onChange={(event) => setForm({ ...form, services: selected.map((entry: any) => entry.code === service.code ? { ...entry, quantity: Math.max(1, Number(event.target.value)) } : entry) })} className="h-10 rounded-md border border-border px-3 text-center font-bold" /> : <span />}
          <span className={`flex h-10 items-center justify-end px-3 font-black ${service.unitPrice ? "bg-slate-950 text-white" : "bg-amber-100 text-amber-900"}`}>{service.unitPrice ? formatMoney(Number(service.unitPrice), service.currency || "CDF") : "Tarif manquant"}</span>
        </div>;
      })}
      {!loading && !filteredServices.length ? <p className="p-8 text-center text-sm font-semibold text-muted-foreground">Aucune prestation ne correspond à cette recherche.</p> : null}
    </div>
    {selected.length ? <div className="flex flex-wrap justify-end gap-3">{Object.entries(totalByCurrency).map(([currency, amount]) => <span key={currency} className="rounded-md bg-slate-950 px-4 py-2 font-black text-white">Total : {formatMoney(amount, currency)}</span>)}</div> : null}
    <RichTextField label="Motif ou indication (facultatif)" value={form.reason || ""} onChange={(value) => setForm({ ...form, reason: value })} />
  </div>;
}

function ExamRequestWorkflow({ form, setForm, row }: { form: Record<string, any>; setForm: (form: Record<string, any>) => void; row?: any }) {
  const [services, setServices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  useEffect(() => {
    let active = true;
    api.get("/pricing/catalog").then((response) => {
      if (!active) return;
      setServices(normalizeRows(response.data).filter((service) => Boolean(examServiceType(service))));
    }).catch(() => { if (active) setCatalogError(true); }).finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);
  const exams = Array.isArray(form.exams) ? form.exams : [];
  const update = (index: number, patch: Record<string, unknown>) => setForm({ ...form, exams: exams.map((exam: any, rowIndex: number) => rowIndex === index ? { ...exam, ...patch } : exam) });
  const add = () => setForm({ ...form, exams: [...exams, { serviceCode: "", requestType: "", label: "", bodyPart: "" }] });
  const remove = (index: number) => setForm({ ...form, exams: exams.filter((_: any, rowIndex: number) => rowIndex !== index) });
  return <div className="space-y-5">
    <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
      <p className="font-semibold">Patient : {row?.patientName ?? row?.medicalRecordNumber ?? "Patient"}</p>
      <p className="mt-1">Sélectionnez un ou plusieurs examens. Chaque prestation sera envoyée à la caisse et restera bloquée jusqu’au paiement.</p>
    </div>
    <SelectField label="Niveau d’urgence" value={form.urgencyLevel} onChange={(value) => setForm({ ...form, urgencyLevel: value })} options={["ROUTINE", "URGENT", "CRITICAL"]} />
    <RichTextField label="Indication clinique" value={form.clinicalIndication} onChange={(value) => setForm({ ...form, clinicalIndication: value })} />
    <div className="space-y-3">
      {exams.map((exam: any, index: number) => <div key={index} className="grid gap-3 rounded-lg border border-border p-4 md:grid-cols-[minmax(0,1fr)_180px_44px]">
        <label className="text-sm font-medium">Prestation
          <Select value={exam.serviceCode ?? ""} onValueChange={(code) => {
            const service = services.find((item) => item.code === code);
            update(index, { serviceCode: code, label: service?.name ?? code, requestType: service ? examServiceType(service) : "" });
          }} className="mt-2 w-full">
            <SelectOption value="">{loading ? "Chargement des prestations…" : "Choisir une prestation"}</SelectOption>
            {services.map((service) => <SelectOption key={service.id} value={service.code}>{service.name} · {service.code}</SelectOption>)}
          </Select>
        </label>
        {exam.requestType === "IMAGING" ? <SelectField label="Zone du corps" value={exam.bodyPart ?? ""} onChange={(value) => update(index, { bodyPart: value })} options={["HEAD", "CHEST", "ABDOMEN", "PELVIS", "SPINE", "UPPER_LIMB", "LOWER_LIMB", "WHOLE_BODY", "OTHER"]} /> : <div className="self-end pb-3 text-sm text-muted-foreground">{exam.requestType === "LABORATORY" ? "Laboratoire" : "Type automatique"}</div>}
        <button type="button" onClick={() => remove(index)} disabled={exams.length === 1} className="mt-7 flex size-10 items-center justify-center rounded-md border border-border text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-30" title="Retirer"><Trash2 className="size-4" /></button>
      </div>)}
    </div>
    {catalogError ? <p role="alert" className="text-sm text-destructive">Le catalogue est indisponible. Rouvrez le formulaire pour réessayer.</p> : !loading && !services.length ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900">Aucune prestation active de laboratoire ou d’imagerie. Vérifiez la catégorie dans Tarification → Prestations.</p> : null}
    <button type="button" onClick={add} className="inline-flex h-10 items-center gap-2 rounded-md border border-blue-300 bg-white px-4 text-sm font-semibold text-blue-800 hover:bg-blue-50"><Plus className="size-4" />Ajouter un examen</button>
  </div>;
}

function SendToSurgeryWorkflow({ form, setForm, row }: { form: Record<string, any>; setForm: (form: Record<string, any>) => void; row?: any }) {
  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-border bg-slate-950 p-5 text-white">
        <div className="flex items-start gap-3">
          <div className="flex size-11 items-center justify-center bg-rose-600"><Activity className="size-5" /></div>
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-rose-100">Passerelle maternité → bloc opératoire</p>
            <h3 className="mt-1 text-xl font-black">Envoyer au bloc</h3>
            <p className="mt-1 text-sm font-semibold text-slate-300">{row?.patientName ?? "Patiente"} · {row?.medicalRecordNumber ?? "Dossier grossesse"}</p>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-card">
        <div className="border-b border-border bg-muted/55 px-5 py-4">
          <h3 className="font-black text-slate-950">Planification opératoire</h3>
          <p className="mt-1 text-xs font-semibold text-muted-foreground">Le bloc recevra automatiquement l’intervention et la checklist OMS sera créée.</p>
        </div>
        <div className="grid gap-4 p-5 md:grid-cols-2">
          <ReferenceField referenceKey="operatingRoomId" label="Salle de bloc" value={form.operatingRoomId} onChange={(value) => setForm({ ...form, operatingRoomId: value })} />
          <ReferenceField referenceKey="surgeonId" label="Chirurgien / gynécologue" value={form.surgeonId} onChange={(value) => setForm({ ...form, surgeonId: value })} />
          <ReferenceField referenceKey="anesthesiologistId" label="Anesthésiste" value={form.anesthesiologistId} onChange={(value) => setForm({ ...form, anesthesiologistId: value })} />
          <SelectField label="Priorité" value={form.priority} onChange={(value) => setForm({ ...form, priority: value })} options={["SCHEDULED", "URGENT", "EMERGENCY"]} />
          <TextField type="datetime-local" label="Début prévu" value={form.estimatedStartAt} onChange={(value) => setForm({ ...form, estimatedStartAt: value })} />
          <TextField type="datetime-local" label="Fin prévue" value={form.estimatedEndAt} onChange={(value) => setForm({ ...form, estimatedEndAt: value })} />
          <TextField label="Procédure" value={form.procedureName} onChange={(value) => setForm({ ...form, procedureName: value })} />
          <TextField label="Code procédure" value={form.procedureCode} onChange={(value) => setForm({ ...form, procedureCode: value })} />
        </div>
      </section>

      <TextAreaField label="Motif opératoire / contexte obstétrical" value={form.reason} onChange={(value) => setForm({ ...form, reason: value })} />

      <div className="border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-900">
        Cette action crée un créneau au bloc, relie le dossier grossesse à l’intervention et rend la patiente visible dans la tour de contrôle chirurgie.
      </div>
    </div>
  );
}

function BirthConfirmationWorkflow({ form, setForm, row }: { form: Record<string, any>; setForm: (form: Record<string, any>) => void; row?: any }) {
  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-border bg-slate-950 p-5 text-white">
        <div className="flex items-start gap-3">
          <div className="flex size-11 items-center justify-center bg-blue-700"><Baby className="size-5" /></div>
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-blue-200">Naissance et identitovigilance</p>
            <h3 className="mt-1 text-xl font-black">Confirmer la naissance</h3>
            <p className="mt-1 text-sm font-semibold text-slate-300">{row?.patientName ?? "Mère"} · {row?.medicalRecordNumber ?? "Dossier grossesse"}</p>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-card">
        <div className="border-b border-border bg-muted/55 px-5 py-4">
          <h3 className="font-black text-slate-950">Données de naissance</h3>
          <p className="mt-1 text-xs font-semibold text-muted-foreground">Le système créera le dossier nouveau-né, le lien mère-enfant et le constat imprimable.</p>
        </div>
        <div className="grid gap-4 p-5 md:grid-cols-2">
          <TextField type="datetime-local" label="Date et heure naissance" value={form.deliveryAt} onChange={(value) => setForm({ ...form, deliveryAt: value })} />
          <SelectField label="Type de délivrance" value={form.deliveryType} onChange={(value) => setForm({ ...form, deliveryType: value })} options={["VAGINAL", "CESAREAN", "ASSISTED", "EMERGENCY_CESAREAN"]} />
          <TextField label="Prénom nouveau-né" value={form.firstName} onChange={(value) => setForm({ ...form, firstName: value })} />
          <TextField label="Nom nouveau-né" value={form.lastName} onChange={(value) => setForm({ ...form, lastName: value })} />
          <SelectField label="Sexe" value={form.gender} onChange={(value) => setForm({ ...form, gender: value })} options={["FEMALE", "MALE", "UNKNOWN"]} />
          <TextField type="number" label="Poids naissance g" value={form.birthWeightGrams} onChange={(value) => setForm({ ...form, birthWeightGrams: value })} />
        </div>
      </section>

      <section className="rounded-lg border border-border bg-card">
        <div className="border-b border-border bg-muted/55 px-5 py-4">
          <h3 className="font-black text-slate-950">Évaluation néonatale</h3>
          <p className="mt-1 text-xs font-semibold text-muted-foreground">Apgar et pH cordon seront imprimés sur le constat.</p>
        </div>
        <div className="grid gap-4 p-5 md:grid-cols-4">
          <TextField type="number" label="Apgar 1 min" value={form.apgar1} onChange={(value) => setForm({ ...form, apgar1: value })} />
          <TextField type="number" label="Apgar 5 min" value={form.apgar5} onChange={(value) => setForm({ ...form, apgar5: value })} />
          <TextField type="number" label="Apgar 10 min" value={form.apgar10} onChange={(value) => setForm({ ...form, apgar10: value })} />
          <TextField type="number" label="pH cordon" value={form.cordPh} onChange={(value) => setForm({ ...form, cordPh: value })} />
        </div>
      </section>

      <div className="border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">
        Après confirmation, le dossier obstétrique sera verrouillé comme accouché et le constat de naissance sera imprimé automatiquement.
      </div>
    </div>
  );
}

function RichTextField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div>
      <span className="mb-2 block text-sm font-semibold text-foreground">{label}</span>
      <RichTextEditor value={value ?? ""} onChange={onChange} minHeight="min-h-40" />
    </div>
  );
}

function RoutedInvoicePreview({ form, row, setForm }: {
  form: Record<string, any>;
  row: OperationState["row"];
  setForm: (form: Record<string, any>) => void;
}) {
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { patientId, admissionId, encounterId } = form;
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api.post("/billing/invoices/route", { patientId, admissionId: admissionId || undefined, encounterId, previewOnly: true }, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setForm({ ...form, preview: data });
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(userErrorMessage(failure, { fallback: "Impossible de calculer la facture." }));
      });
    return () => controller.abort();
  }, [patientId, admissionId, encounterId, attempt]);

  return (
    <div className="space-y-4">
      <InvoicePanel icon={<UserRound className="size-5" />} title="Patient à facturer" subtitle={row?.medicalRecordNumber || "Dossier patient"}>
        <p className="font-semibold">{row?.patientName || "Identité indisponible"}</p>
      </InvoicePanel>
      {error ? (
        <div role="alert" className="rounded-md border border-border p-4">
          <p>{error}</p>
          <button type="button" className="mt-2 font-semibold underline" onClick={() => setAttempt(attempt + 1)}>Réessayer</button>
        </div>
      ) : form.preview ? (
        <>
          <InvoicePreview value={form.preview} />
          <dl className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
            <div><dt>Part patient</dt><dd className="font-semibold">{formatMoney(form.preview.patientAmount, form.preview.currency)}</dd></div>
            <div><dt>Part assurance</dt><dd className="font-semibold">{formatMoney(form.preview.insuranceAmount, form.preview.currency)}</dd></div>
          </dl>
        </>
      ) : <p role="status">Calcul de la facture…</p>}
    </div>
  );
}

function InvoiceWorkflow({ operationKind, form, setForm }: { operationKind: string; form: Record<string, any>; setForm: (form: Record<string, any>) => void }) {
  const previewTotal = Number(form.preview?.subtotal ?? 0);
  const estimatedManualTotal = invoiceItemsTotal(form.invoiceItems);
  const displayTotal = previewTotal || estimatedManualTotal;
  const displayCurrency = form.preview?.currency ?? invoiceItemsCurrency(form.invoiceItems) ?? "CDF";
  const isPharmacyDispensation = form.sourceType === "DISPENSATION" && form.sourceId;
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    if (!isPharmacyDispensation || !form.patientId || form.preview) return;
    let mounted = true;
    setPreviewLoading(true);
    setPreviewError("");
    api.post("/billing/invoices/preview", invoiceApiPayload(form))
      .then((response) => {
        if (!mounted) return;
        const total = Number(response.data?.subtotal ?? 0);
        setForm({
          ...form,
          preview: response.data,
          paymentAmount: form.paymentAmount || (total > 0 ? String(total) : ""),
        });
      })
      .catch((error) => mounted && setPreviewError(userErrorMessage(error, { fallback: "Impossible de charger les médicaments délivrés." })))
      .finally(() => mounted && setPreviewLoading(false));
    return () => { mounted = false; };
  }, [isPharmacyDispensation, form.patientId, form.sourceId]);

  useEffect(() => {
    if (operationKind !== "generate-invoice" || !form.collectNow) return;
    if (displayTotal > 0 && Number(form.paymentAmount || 0) !== displayTotal) {
      setForm({ ...form, paymentAmount: String(displayTotal) });
    }
  }, [operationKind, form.collectNow, displayTotal]);

  useEffect(() => {
    if (isPharmacyDispensation || operationKind !== "generate-invoice" || !form.collectNow || !form.patientId || form.preview || estimatedManualTotal > 0) return;
    let mounted = true;
    setPreviewLoading(true);
    setPreviewError("");
    api.post("/billing/invoices/preview", invoiceApiPayload(form))
      .then((response) => {
        if (!mounted) return;
        const total = Number(response.data?.subtotal ?? 0);
        setForm({ ...form, preview: response.data, paymentAmount: form.paymentAmount || (total > 0 ? String(total) : "") });
      })
      .catch((error) => mounted && setPreviewError(userErrorMessage(error, { fallback: "Impossible de calculer les frais à encaisser." })))
      .finally(() => mounted && setPreviewLoading(false));
    return () => { mounted = false; };
  }, [isPharmacyDispensation, operationKind, form.collectNow, form.patientId, form.admissionId, form.from, form.to, estimatedManualTotal]);

  if (isPharmacyDispensation) {
    return <PharmacySaleWorkflow operationKind={operationKind} form={form} setForm={setForm} previewLoading={previewLoading} previewError={previewError} />;
  }

  return (
    <div className="grid w-full gap-5 xl:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="space-y-5">
        <InvoicePanel icon={<UserRound className="size-5" />} title="Patient et séjour" subtitle="Sélectionnez le dossier à facturer">
          <div className="grid gap-4 md:grid-cols-2">
            <ReferenceField referenceKey="patientId" label="Patient" value={form.patientId} onChange={(value) => setForm({ ...form, patientId: value })} />
            <ReferenceField referenceKey="admissionId" label="Admission" value={form.admissionId} onChange={(value) => setForm({ ...form, admissionId: value })} />
          </div>
        </InvoicePanel>

        <InvoicePanel icon={<Receipt className="size-5" />} title="Prestations facturées" subtitle="Table de caisse, quantités, prix et total instantané">
          <InvoiceItemsField value={form.invoiceItems} onChange={(value) => setForm({ ...form, invoiceItems: value, preview: undefined })} currency={displayCurrency} />
        </InvoicePanel>

        {isPharmacyDispensation ? (
          <InvoicePanel icon={<Receipt className="size-5" />} title="Délivrance pharmacie" subtitle="La facture reprend uniquement les médicaments délivrés sur cette ordonnance">
            <div className="border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">
              Les dates ne sont pas demandées pour la pharmacie: les lignes sont liées directement à la délivrance sélectionnée.
            </div>
          </InvoicePanel>
        ) : (
          <InvoicePanel icon={<CalendarRange className="size-5" />} title="Période de facturation" subtitle="Filtre optionnel pour limiter les frais repris">
            <div className="grid gap-4 md:grid-cols-2">
              <TextField type="datetime-local" label="Du" value={form.from} onChange={(value) => setForm({ ...form, from: value })} />
              <TextField type="datetime-local" label="Au" value={form.to} onChange={(value) => setForm({ ...form, to: value })} />
            </div>
          </InvoicePanel>
        )}

        {form.preview ? <InvoicePreview value={form.preview} /> : null}
      </div>

      <aside className="space-y-5">
        <div className="border border-border bg-slate-950 p-5 text-white">
          <p className="text-xs font-black uppercase tracking-wide text-blue-200">Résumé caisse</p>
          <p className="mt-3 text-3xl font-black">{formatMoney(displayTotal, displayCurrency)}</p>
          <div className="mt-4 grid grid-cols-2 gap-2 text-xs font-bold text-slate-300">
            <span>Prestations</span><span className="text-right text-white">{invoiceItemsCount(form.invoiceItems, form.preview)}</span>
            <span>Mode</span><span className="text-right text-white">{operationKind === "generate-invoice" ? "Création" : "Aperçu"}</span>
          </div>
        </div>

        {operationKind === "generate-invoice" ? (
          <div className="border border-blue-200 bg-blue-50 p-5 dark:border-slate-700 dark:bg-slate-950">
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" checked={Boolean(form.collectNow)} onChange={(event) => setForm({ ...form, collectNow: event.target.checked, paymentAmount: event.target.checked ? form.paymentAmount || (displayTotal > 0 ? String(displayTotal) : "") : form.paymentAmount })} className="mt-1 size-4 rounded border-slate-300" />
              <span>
                <span className="flex items-center gap-2 text-sm font-black text-slate-950 dark:text-white"><WalletCards className="size-4 text-blue-700 dark:text-blue-300" />Encaisser immédiatement</span>
                <span className="mt-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">Le montant dû est repris automatiquement dès qu’il est calculé.</span>
              </span>
            </label>
            {form.collectNow ? (
              <div className="mt-4 space-y-4 border-t border-blue-100 pt-4 dark:border-slate-700">
                {previewLoading ? <div className="flex items-center gap-2 border border-blue-200 bg-white px-3 py-2 text-xs font-black text-blue-800 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-200"><Loader2 className="size-4 animate-spin" />Calcul du montant à encaisser...</div> : null}
                {previewError ? <div className="border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-black text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">{previewError}</div> : null}
                <TextField type="number" label="Montant à encaisser" value={form.paymentAmount} onChange={(value) => setForm({ ...form, paymentAmount: Number(value) })} />
                <SelectField label="Devise reçue" value={form.paymentCurrency ?? ""} onChange={(value) => setForm({ ...form, paymentCurrency: value })} options={PAYMENT_CURRENCIES} />
                <SelectField label="Méthode" value={form.paymentMethod} onChange={(value) => setForm({ ...form, paymentMethod: value })} options={["CASH", "CARD", "MOBILE_MONEY", "BANK_TRANSFER"]} />
                <TextField label="Nom du payeur (facultatif)" value={form.payerName ?? ""}
                  onChange={(value) => setForm({ ...form, payerName: String(value).slice(0, 120) })} />
                <div className="flex items-center gap-2 bg-white px-3 py-2 text-xs font-bold text-emerald-700 dark:bg-slate-900 dark:text-emerald-300">
                  <CheckCircle2 className="size-4" />La référence caisse sera générée automatiquement au moment du paiement.
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="border border-border bg-muted/55 p-5 text-sm font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
            <CreditCard className="mb-3 size-5 text-muted-foreground dark:text-slate-300" />
            L’aperçu calcule les frais sans créer de facture. Utilisez-le pour vérifier les lignes avant validation.
          </div>
        )}
      </aside>
    </div>
  );
}

function InvoicePanel({ icon, title, subtitle, children }: { icon: ReactNode; title: string; subtitle: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-white dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-start gap-3 border-b border-border bg-muted/55 px-5 py-4 dark:border-slate-700 dark:bg-slate-950">
        <div className="flex size-10 items-center justify-center bg-blue-700 text-white">{icon}</div>
        <div>
          <h3 className="font-black text-slate-950 dark:text-white">{title}</h3>
          <p className="mt-1 text-xs font-semibold text-muted-foreground dark:text-slate-300">{subtitle}</p>
        </div>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function PharmacySaleWorkflow({ operationKind, form, setForm, previewLoading, previewError }: { operationKind: string; form: Record<string, any>; setForm: (form: Record<string, any>) => void; previewLoading: boolean; previewError: string }) {
  const charges = normalizeRows(form.preview?.charges);
  const total = Number(form.preview?.subtotal ?? 0);
  const currency = form.preview?.currency ?? charges[0]?.currency ?? "USD";
  const itemCount = charges.reduce((sum, charge: any) => sum + Number(charge.quantity || 0), 0);

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
      <div className="space-y-5">
        <section className="rounded-lg border border-border bg-card">
          <div className="flex items-start gap-3 border-b border-border bg-muted/55 px-5 py-4">
            <div className="flex size-10 items-center justify-center bg-blue-700 text-white"><Pill className="size-5" /></div>
            <div>
              <h3 className="font-black text-slate-950">Médicaments vendus</h3>
              <p className="mt-1 text-xs font-semibold text-muted-foreground">Lignes reprises depuis la délivrance sélectionnée.</p>
            </div>
          </div>

          <div className="p-5">
            {previewLoading ? (
              <div className="flex h-40 items-center justify-center border border-border bg-muted/55 text-sm font-bold text-muted-foreground">
                <Loader2 className="mr-2 size-5 animate-spin text-blue-700" />Chargement des médicaments délivrés...
              </div>
            ) : previewError ? (
              <div className="border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800">{previewError}</div>
            ) : charges.length ? (
              <div className="border border-border">
                <div className="hidden grid-cols-[minmax(0,1fr)_80px_130px_130px] bg-muted/55 px-4 py-3 text-xs font-black uppercase tracking-wide text-muted-foreground md:grid">
                  <span>Médicament</span>
                  <span className="text-right">Qté</span>
                  <span className="text-right">Prix unitaire</span>
                  <span className="text-right">Montant</span>
                </div>
                <div className="divide-y divide-slate-100">
                  {charges.map((charge: any, index: number) => (
                    <div key={charge.id ?? index} className="grid gap-3 px-4 py-4 text-sm md:grid-cols-[minmax(0,1fr)_80px_130px_130px] md:items-center">
                      <div className="min-w-0">
                        <p className="break-words font-black leading-5 text-slate-900">{charge.description ?? charge.serviceCode ?? "Médicament"}</p>
                      </div>
                      <div className="flex items-center justify-between gap-3 md:block md:text-right">
                        <span className="text-xs font-black uppercase text-slate-400 md:hidden">Qté</span>
                        <span className="font-bold text-slate-700">{formatValue(charge.quantity)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-3 md:block md:text-right">
                        <span className="text-xs font-black uppercase text-slate-400 md:hidden">Prix unitaire</span>
                        <span className="font-bold text-slate-700">{formatMoney(Number(charge.unitPrice ?? 0), charge.currency ?? currency)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-3 border-t border-border pt-3 md:block md:border-t-0 md:pt-0 md:text-right">
                        <span className="text-xs font-black uppercase text-slate-400 md:hidden">Montant</span>
                        <span className="font-black text-slate-950">{formatMoney(Number(charge.total ?? 0), charge.currency ?? currency)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">Aucun médicament facturable trouvé pour cette délivrance.</div>
            )}
          </div>
        </section>
      </div>

      <aside className="space-y-5">
        <div className="border border-border bg-slate-950 p-5 text-white">
          <p className="text-xs font-black uppercase tracking-wide text-blue-200">Total à payer</p>
          <p className="mt-3 text-4xl font-black">{formatMoney(total, currency)}</p>
          <div className="mt-4 grid grid-cols-2 gap-2 text-xs font-bold text-slate-300">
            <span>Lignes</span><span className="text-right text-white">{charges.length}</span>
            <span>Unités</span><span className="text-right text-white">{formatValue(itemCount)}</span>
            <span>Mode</span><span className="text-right text-white">{operationKind === "generate-invoice" ? "Vente" : "Aperçu"}</span>
          </div>
        </div>

        {operationKind === "generate-invoice" ? (
          <div className="border border-blue-200 bg-blue-50 p-5">
            <div className="mb-4 flex items-center gap-2 text-sm font-black text-slate-950"><WalletCards className="size-4 text-blue-700" />Paiement pharmacie</div>
            <div className="space-y-4">
              <TextField type="number" label="Montant encaissé" value={form.paymentAmount} onChange={(value) => setForm({ ...form, paymentAmount: Number(value), collectNow: true })} />
              <SelectField label="Devise reçue" value={form.paymentCurrency ?? ""} onChange={(value) => setForm({ ...form, paymentCurrency: value, collectNow: true })} options={PAYMENT_CURRENCIES} />
              <SelectField label="Méthode" value={form.paymentMethod} onChange={(value) => setForm({ ...form, paymentMethod: value, collectNow: true })} options={["CASH", "CARD", "MOBILE_MONEY", "BANK_TRANSFER"]} />
              <TextField label="Nom du payeur (facultatif)" value={form.payerName ?? ""}
                onChange={(value) => setForm({ ...form, payerName: String(value).slice(0, 120) })} />
              <div className="flex items-center gap-2 bg-card px-3 py-2 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="size-4" />La vente sera facturée et encaissée en une seule action.
              </div>
            </div>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function InvoicePreview({ value }: { value: any }) {
  const charges = normalizeRows(value?.charges);
  const unpriced = normalizeRows(value?.unpriced);
  return (
    <div className="border border-border bg-white dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/55 px-4 py-3 dark:border-slate-700 dark:bg-slate-950">
        <div>
          <p className="text-xs font-black uppercase tracking-wide text-muted-foreground dark:text-slate-300">Aperçu facture</p>
          <p className="mt-1 text-sm font-black text-slate-950 dark:text-white">{formatValue(value?.subtotal)} {value?.currency ?? ""}</p>
        </div>
        {unpriced.length ? <span className="bg-amber-100 px-3 py-1 text-xs font-black text-amber-800">Tarifs à compléter</span> : null}
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {charges.map((charge: any, index: number) => (
          <div key={index} className="grid gap-2 px-4 py-3 text-sm md:grid-cols-[1fr_90px_120px]">
            <div className="font-bold text-slate-800 dark:text-slate-100">{charge.description ?? charge.serviceCode ?? "Prestation"}</div>
            <div className="font-semibold text-muted-foreground dark:text-slate-300">Qté {formatValue(charge.quantity)}</div>
            <div className="font-black text-slate-950 dark:text-white md:text-right">{formatValue(charge.total ?? charge.unitPrice)} {charge.currency ?? value?.currency ?? ""}</div>
          </div>
        ))}
        {!charges.length ? <p className="px-4 py-4 text-sm font-semibold text-muted-foreground dark:text-slate-300">Aucune ligne à afficher.</p> : null}
      </div>
      {unpriced.length ? (
        <div className="border-t border-amber-100 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
          {unpriced.map((item: any) => cleanPreviewText(item.description ?? item.serviceCode)).join(" · ")}
        </div>
      ) : null}
    </div>
  );
}

function cleanPreviewText(value: any): string {
  if (isUuid(value)) return "Référence interne";
  if (Array.isArray(value)) return value.filter((item) => !isUuid(item)).map(cleanPreviewText).join(" · ");
  if (value && typeof value === "object") {
    return Object.entries(value).filter(([key]) => !isTechnicalKey(key)).map(([, item]) => cleanPreviewText(item)).filter(Boolean).join(" · ");
  }
  return formatValue(value);
}

function invoiceItemsTotal(value: any) {
  const rows = Array.isArray(value) ? value : [];
  return rows.reduce((sum, row) => {
    const quantity = Number(row.quantity || 0);
    const unitPrice = Number(row.unitPrice ?? row.unit_price ?? 0);
    const amount = Number(row.amount ?? row.total ?? NaN);
    return sum + (Number.isFinite(amount) && amount > 0 ? amount : quantity * unitPrice);
  }, 0);
}

function invoiceItemsCurrency(value: any) {
  const rows = Array.isArray(value) ? value : [];
  return rows.map((row) => row?.currency).find(Boolean);
}

function invoiceItemsCount(value: any, preview: any) {
  const rows = Array.isArray(value) ? value.filter((row) => row?.serviceCode || row?.description) : [];
  if (rows.length) return rows.length;
  return normalizeRows(preview?.charges).length;
}

function normalizePaymentCurrency(value: unknown): "CDF" | "USD" | "EUR" | "" {
  const currency = String(value ?? "").trim().toUpperCase();
  return currency === "CDF" || currency === "USD" || currency === "EUR" ? currency : "";
}

function convertPaymentAmount(amount: number, from: string, to: string, rates: { usdToCdf: number; eurToCdf: number }) {
  if (!Number.isFinite(amount) || amount < 0) return null;
  const rate = (currency: string) => currency === "USD" ? rates.usdToCdf : currency === "EUR" ? rates.eurToCdf : currency === "CDF" ? 1 : 0;
  const fromRate = rate(from);
  const toRate = rate(to);
  if (!(fromRate > 0) || !(toRate > 0)) return null;
  return amount * fromRate / toRate;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatMoney(value: number, currency: string) {
  const amount = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(Number.isFinite(value) ? value : 0).replace(/[\u202f\u00a0]/g, " ");
  return `${amount} ${currency}`;
}

function InvoiceItemsField({ value, onChange, currency }: { value: any; onChange: (value: any[]) => void; currency: string }) {
  const rows = Array.isArray(value) ? value : [];
  const [services, setServices] = useState<Array<{ code: string; label: string; name: string; category: string; unitPrice?: number; currency?: string }>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    api.get("/pricing/catalog")
      .then((response) => mounted && setServices(normalizeRows(response.data).map((service) => ({
        code: String(service.code ?? ""),
        name: String(service.name ?? service.code ?? ""),
        category: String(service.category ?? ""),
        unitPrice: service.unitPrice === null || service.unitPrice === undefined || service.unitPrice === "" ? undefined : Number(service.unitPrice),
        currency: service.currency ? String(service.currency) : undefined,
        label: [service.name, service.code].filter(Boolean).join(" · "),
      })).filter((service) => service.code)))
      .catch(() => mounted && setServices([]))
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, []);

  const serviceByCode = new Map(services.map((service) => [service.code, service]));

  useEffect(() => {
    if (!services.length || !rows.length) return;
    let changed = false;
    const hydrated = rows.map((row) => {
      if (row?.mode === "manual" || !row?.serviceCode) return row;
      const service = serviceByCode.get(String(row.serviceCode));
      if (!service || service.unitPrice === undefined) return row;
      if (Number(row.unitPrice ?? NaN) === service.unitPrice && row.currency === service.currency) return row;
      changed = true;
      return { ...row, unitPrice: service.unitPrice, currency: service.currency };
    });
    if (changed) onChange(hydrated);
  }, [services, rows]);

  const updateRow = (index: number, patch: Record<string, any>) => onChange(rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  const addTariffRow = () => onChange([...rows, { serviceCode: "", quantity: 1, mode: "tariff" }]);
  const addManualRow = () => onChange([...rows, { serviceCode: "", description: "", quantity: 1, unitPrice: 0, mode: "manual" }]);
  const removeRow = (index: number) => onChange(rows.filter((_, rowIndex) => rowIndex !== index));
  const total = invoiceItemsTotal(rows);
  const missingPrices = rows.filter((row) => row?.mode !== "manual" && row?.serviceCode && Number(row.unitPrice ?? serviceByCode.get(String(row.serviceCode))?.unitPrice ?? 0) <= 0).length;

  return (
    <div className="overflow-hidden border border-border bg-white dark:border-slate-700 dark:bg-slate-950">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 dark:border-slate-700">
        <div className="flex items-baseline gap-3">
          <p className="text-sm font-black text-slate-950 dark:text-white">Panier de facturation</p>
          <p className="text-xs font-bold text-muted-foreground dark:text-slate-300">{rows.length ? `${rows.length} ligne(s)` : "Aucune ligne ajoutée"}</p>
        </div>
        {missingPrices ? <span className="border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-black text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">{missingPrices} tarif(s) à configurer</span> : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={addTariffRow} className="inline-flex items-center gap-2 border border-blue-700 bg-white px-3 py-2 text-xs font-black text-blue-800 hover:bg-blue-50 dark:bg-slate-900 dark:text-blue-200 dark:hover:bg-slate-800"><Plus className="size-4" />Prestation tarifée</button>
          <button type="button" onClick={addManualRow} className="inline-flex items-center gap-2 border border-slate-300 bg-white px-3 py-2 text-xs font-black text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"><Plus className="size-4" />Ligne libre</button>
        </div>
      </div>
      {rows.length ? (
        <div className="hidden grid-cols-[minmax(420px,1fr)_96px_150px_170px_48px] border-b border-border bg-muted/55 px-4 py-2 text-[10px] font-black uppercase tracking-wide text-muted-foreground dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 lg:grid">
          <span>Prestation</span>
          <span className="text-right">Qté</span>
          <span className="text-right">Prix</span>
          <span className="text-right">Montant</span>
          <span />
        </div>
      ) : null}
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((row, index) => {
          const isManual = row.mode === "manual" || (!row.serviceCode && row.unitPrice !== undefined);
          const selectedService = serviceByCode.get(String(row.serviceCode ?? ""));
          const rowCurrency = row.currency ?? selectedService?.currency ?? currency;
          const unitPrice = Number(row.unitPrice ?? selectedService?.unitPrice ?? 0);
          const lineTotal = Number(row.quantity || 0) * unitPrice;
          return (
            <div key={index} className="grid gap-3 p-4 lg:grid-cols-[minmax(420px,1fr)_96px_150px_170px_48px] lg:items-start">
              <div className="space-y-2">
                <Select
                  value={isManual ? "__manual__" : row.serviceCode ?? ""}
                  onValueChange={(selection) => {
                    if (selection === "__manual__") updateRow(index, { mode: "manual", serviceCode: "", description: row.description ?? "", unitPrice: row.unitPrice ?? 0 });
                    else {
                      const service = serviceByCode.get(selection);
                      updateRow(index, {
                        mode: "tariff",
                        serviceCode: selection,
                        description: "",
                        unitPrice: service?.unitPrice,
                        currency: service?.currency,
                      });
                    }
                  }}
                  className="h-11 w-full min-w-0 border border-border bg-white px-3 text-sm font-black text-slate-900 outline-none focus:border-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-blue-400"
                >
                  <SelectOption value="">{loading ? "Chargement..." : "Choisir une prestation tarifée"}</SelectOption>
                  {services.map((service) => <SelectOption key={service.code} value={service.code}>{service.label}</SelectOption>)}
                  <SelectOption value="__manual__">Service non configuré / ligne libre</SelectOption>
                </Select>
                {isManual ? (
                  <input
                    value={row.description ?? ""}
                    onChange={(event) => updateRow(index, { description: event.target.value })}
                    placeholder="Libellé visible sur la facture"
                    className="h-11 w-full min-w-0 border border-border bg-white px-3 text-sm font-semibold text-slate-900 outline-none focus:border-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-blue-400"
                  />
                ) : null}
              </div>
              <label className="block">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-muted-foreground dark:text-slate-300 lg:hidden">Qté</span>
                <input type="number" min="1" step="1" value={row.quantity ?? 1} onChange={(event) => updateRow(index, { quantity: Number(event.target.value) })} className="rounded-md h-11 w-full border border-border bg-white px-3 text-right text-sm font-black text-slate-950 outline-none focus:border-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-blue-400" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-muted-foreground dark:text-slate-300 lg:hidden">Prix</span>
                {isManual ? (
                  <input type="number" min="0" step="0.01" value={row.unitPrice ?? 0} onChange={(event) => updateRow(index, { unitPrice: Number(event.target.value) })} className="rounded-md h-11 w-full border border-border bg-white px-3 text-right text-sm font-black text-slate-950 outline-none focus:border-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-blue-400" />
                ) : (
                <div className={`flex h-11 items-center justify-end border px-3 text-sm font-black ${unitPrice > 0 ? "border-border bg-white text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-white" : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"}`}>
                    {unitPrice > 0 ? formatMoney(unitPrice, rowCurrency) : "À tarifer"}
                  </div>
                )}
              </label>
              <div>
                <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-muted-foreground dark:text-slate-300 lg:hidden">Montant</span>
                <div className="flex h-11 items-center justify-end bg-slate-950 px-3 text-sm font-black text-white dark:bg-slate-800">{formatMoney(lineTotal, rowCurrency)}</div>
              </div>
              <button type="button" onClick={() => removeRow(index)} className="flex h-11 items-center justify-center border border-border text-muted-foreground hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-rose-950 dark:hover:text-rose-200"><Trash2 className="size-4" /></button>
            </div>
          );
        })}
        {!rows.length ? <p className="px-4 py-5 text-sm font-semibold text-muted-foreground dark:text-slate-300">Aucun motif ajouté. La facture reprendra les frais déjà générés pour ce patient.</p> : null}
      </div>
      {rows.length ? (
        <div className="flex items-center justify-between border-t border-border bg-muted/55 px-4 py-4 dark:border-slate-700 dark:bg-slate-900">
          <span className="text-xs font-black uppercase tracking-wide text-muted-foreground dark:text-slate-300">Total</span>
          <span className="text-xl font-black text-slate-950 dark:text-white">{formatMoney(total, currency)}</span>
        </div>
      ) : null}
    </div>
  );
}
