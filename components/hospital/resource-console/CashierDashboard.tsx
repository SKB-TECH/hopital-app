import { AlertTriangle, ArrowRight, CircleDollarSign, ReceiptText, Shield, Wallet } from "lucide-react";
import { ResizableTable } from "@/components/ui/resizable-table";

type CashDocument = {
  id?: string;
  documentNumber?: string;
  invoiceNumber?: string;
  patientName?: string;
  sourceType?: string;
  status?: string;
  total?: string | number;
  balanceDue?: string | number;
  currency?: string;
};

const statuses: Record<string, string> = {
  DRAFT: "Brouillon",
  ISSUED: "Émise",
  PAID: "Réglée",
  PARTIALLY_PAID: "Partiellement réglée",
  PARTIAL: "Partiellement réglée",
  CANCELLED: "Annulée",
  VOID: "Annulée",
  REFUNDED: "Remboursée",
};

const money = new Intl.NumberFormat("fr-CD", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function formatAmount(value: unknown, currency = "") {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "—";
  return [money.format(Number(value)), currency].filter(Boolean).join(" ");
}

export function CashierDashboard({ data, onOpenPendingCharges }: { data: {
  totalDue?: string;
  insuranceShare?: string;
  patientShare?: string;
  balanceDue?: string;
  pendingInvoiceCandidates?: number;
  documents?: CashDocument[];
  invoices?: CashDocument[];
}; onOpenPendingCharges?: () => void }) {
  const documents = Array.isArray(data.documents) ? data.documents : Array.isArray(data.invoices) ? data.invoices : [];
  const pendingInvoiceCandidates = Number(data.pendingInvoiceCandidates ?? 0);
  const metrics = [
    { title: "Montant des documents", value: data.totalDue, icon: ReceiptText },
    { title: "Part assurance", value: data.insuranceShare, icon: Shield },
    { title: "Part patient", value: data.patientShare, icon: Wallet },
    { title: "Reste à encaisser", value: data.balanceDue, icon: CircleDollarSign },
  ];

  return (
    <div className="space-y-5">
      {pendingInvoiceCandidates > 0 && (
        <section role="alert" className="flex flex-col gap-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900 dark:bg-amber-950/35 dark:text-amber-100">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-300" />
            <div>
              <h3 className="font-semibold">Actes en attente de facturation</h3>
              <p className="mt-1 text-sm">
                {pendingInvoiceCandidates} dossier{pendingInvoiceCandidates > 1 ? "s" : ""} avec des actes réalisés attend{pendingInvoiceCandidates > 1 ? "ent" : ""} une facture.
              </p>
            </div>
          </div>
          <button type="button" onClick={onOpenPendingCharges} className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-amber-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-amber-900 dark:bg-amber-200 dark:text-amber-950 dark:hover:bg-amber-100">
            Voir les actes à facturer <ArrowRight className="size-4" />
          </button>
        </section>
      )}
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(({ title, value, icon: Icon }, index) => (
          <div key={title} className={`rounded-xl border p-4 ${index === 3 ? "border-orange-200 bg-orange-50 dark:border-orange-900 dark:bg-orange-950/35" : "border-border bg-card"}`}>
            <dt className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon className="size-4 shrink-0 text-orange-700 dark:text-orange-300" /> {title}
            </dt>
            <dd className="mt-3 text-lg font-semibold tabular-nums text-foreground">{value || "—"}</dd>
          </div>
        ))}
      </dl>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <h3 className="border-b border-border px-4 py-4 text-base font-semibold">Factures et ventes récentes</h3>
        {documents.length ? (
          <div className="overflow-x-auto">
            <ResizableTable storageKey="cashier-documents" className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-muted/60 text-muted-foreground">
                <tr>
                  {["Document", "Patient / client", "Statut", "Montant", "Reste à encaisser"].map((label, index) => (
                    <th key={label} scope="col" className={`px-4 py-3 font-medium ${index >= 3 ? "text-right" : ""}`}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {documents.map((document, index) => (
                  <tr key={`${document.sourceType}-${document.id ?? index}`}>
                    <td className="px-4 py-3 font-medium">
                      {document.documentNumber || document.invoiceNumber || "—"}
                      <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{document.sourceType === "PHARMACIE" ? "Pharmacie" : "Hôpital"}</span>
                    </td>
                    <td className="px-4 py-3">{document.patientName || "—"}</td>
                    <td className="px-4 py-3">{statuses[document.status ?? ""] || "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{formatAmount(document.total, document.currency)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{formatAmount(document.balanceDue, document.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </ResizableTable>
          </div>
        ) : <p className="px-4 py-8 text-sm text-muted-foreground">Aucune facture ou vente à afficher.</p>}
      </section>
    </div>
  );
}
