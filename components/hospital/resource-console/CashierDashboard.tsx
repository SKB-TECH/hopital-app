import { CircleDollarSign, ReceiptText, Shield, Wallet } from "lucide-react";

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

export function CashierDashboard({ data }: { data: {
  totalDue?: string;
  insuranceShare?: string;
  patientShare?: string;
  balanceDue?: string;
  documents?: CashDocument[];
  invoices?: CashDocument[];
} }) {
  const documents = Array.isArray(data.documents) ? data.documents : Array.isArray(data.invoices) ? data.invoices : [];
  const metrics = [
    { title: "Montant des documents", value: data.totalDue, icon: ReceiptText },
    { title: "Part assurance", value: data.insuranceShare, icon: Shield },
    { title: "Part patient", value: data.patientShare, icon: Wallet },
    { title: "Reste à encaisser", value: data.balanceDue, icon: CircleDollarSign },
  ];

  return (
    <div className="space-y-5">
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
            <table className="w-full min-w-[680px] text-left text-sm">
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
            </table>
          </div>
        ) : <p className="px-4 py-8 text-sm text-muted-foreground">Aucune facture ou vente à afficher.</p>}
      </section>
    </div>
  );
}
