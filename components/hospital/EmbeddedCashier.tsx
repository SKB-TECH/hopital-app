"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableTable } from "@/components/ui/resizable-table";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

type Invoice = { id: string; invoiceNumber: string; patientName: string; currency: string; balanceDue: string };
type Cashier = {
  copy: { rows: Invoice[]; savedAt: number; session: { businessDate: string; cashierName: string } | null } | null;
  pending: { id: string; invoiceNumber: string; payment: { invoiceId: string; amount: number; paymentCurrency: string }; status: string; reviewReason?: string }[];
  receipts: { id: string; invoiceId: string; invoiceNumber: string; reference?: string }[];
};
type Bridge = { cashier(): Promise<Cashier | null>; queueCashPayment(id: string): Promise<Cashier>; back(): Promise<void> };

function bridge() {
  return (window as Window & { doclynEmbedded?: Bridge }).doclynEmbedded;
}

function money(amount: string | number, currency: string) {
  return `${Number(amount).toLocaleString("fr", { maximumFractionDigits: 2 })} ${currency}`;
}

export function EmbeddedCashier() {
  const [state, setState] = useState<Cashier | null>();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Invoice>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (saving) return;
    let active = true;
    async function read() {
      const cashier = await bridge()?.cashier().catch(() => null);
      if (active) setState(cashier ?? null);
    }
    void read();
    const timer = window.setInterval(read, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [saving]);

  const session = state?.copy?.session;
  const search = query.trim().toLocaleLowerCase("fr");
  const pendingByInvoice = new Map(state?.pending.map((item) => [item.payment.invoiceId, item]));
  const confirmedIds = new Set(state?.receipts.map(({ invoiceId }) => invoiceId));
  const rows = state?.copy?.rows.filter((invoice) => `${invoice.invoiceNumber} ${invoice.patientName}`.toLocaleLowerCase("fr").includes(search)) ?? [];

  async function queuePayment() {
    if (!selected || saving) return;
    setSaving(true);
    setMessage("");
    try {
      const desktop = bridge();
      if (!desktop) throw new Error("Caisse locale indisponible.");
      setState(await desktop.queueCashPayment(selected.id));
      setSelected(undefined);
      setMessage("Encaissement enregistré sur ce poste. Confirmation du serveur en attente.");
    } catch {
      setMessage("Enregistrement impossible. Vérifiez la facture et la session de caisse.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto max-w-[1680px] space-y-5 p-4 sm:p-5 lg:p-8">
      <header className="flex items-center gap-3">
        <Button size="icon" variant="outline" aria-label="Retour au menu local"
          onClick={() => void bridge()?.back().catch(() => {})}><ArrowLeft aria-hidden /></Button>
        <div><h1 className="text-xl font-semibold">Ma caisse</h1><p className="text-sm text-muted-foreground">Mode hors connexion</p></div>
      </header>
      <p className="rounded-lg border border-border bg-card p-4 text-sm" role="status">
        {state === undefined ? "Chargement de la caisse locale…" : session
          ? `Session préparée du ${session.businessDate} · ${session.cashierName ?? "Caissier connecté"}`
          : "Aucune session de caisse ouverte disponible sur ce poste."}
      </p>
      {message && <p role="status" className="text-sm font-medium">{message}</p>}
      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <h2 className="font-semibold">Factures préparées</h2>
          <label className="flex h-10 items-center gap-2 rounded-md border border-input px-3">
            <Search className="size-4 text-muted-foreground" aria-hidden />
            <input type="search" placeholder="Patient ou numéro de facture" aria-label="Rechercher une facture"
              value={query} onChange={(event) => setQuery(event.target.value)} className="bg-transparent text-sm outline-none" />
          </label>
        </div>
        {rows.length ? <div className="overflow-x-auto">
          <ResizableTable className="w-full min-w-[38rem] text-sm" storageKey="embedded:cashier">
            <thead className="bg-muted/55"><tr><th scope="col">Facture</th><th scope="col">Patient</th><th scope="col">Solde de la copie</th><th scope="col">Action</th></tr></thead>
            <tbody>{rows.map((invoice) => {
              const pending = pendingByInvoice.get(invoice.id);
              return <tr key={invoice.id} className="border-t border-border">
                <td>{invoice.invoiceNumber}</td><td>{invoice.patientName}</td><td>{money(invoice.balanceDue, invoice.currency)}</td>
                <td>{confirmedIds.has(invoice.id) ? <span className="font-medium text-emerald-700">Payée</span>
                  : pending ? <span className="font-medium text-amber-800">{pending.status === "failed" ? "À vérifier" : "En attente de confirmation"}</span>
                  : <Button size="sm" variant="outline" disabled={!session} onClick={() => { setMessage(""); setSelected(invoice); }}>Encaisser</Button>}</td>
              </tr>;
            })}</tbody>
          </ResizableTable>
        </div> : <p className="p-5 text-sm text-muted-foreground">{search ? "Aucune facture correspondante." : "Aucune facture disponible dans la copie locale."}</p>}
      </section>
      {!!state?.pending.length && <section className="rounded-lg border border-border bg-card p-4">
        <h2 className="mb-2 font-semibold">Encaissements en attente</h2>
        <ul className="divide-y divide-border text-sm">
          {state.pending.map((item) => <li key={item.id} className="py-2">
            {item.invoiceNumber} · {money(item.payment.amount, item.payment.paymentCurrency)} · {item.reviewReason ?? "En attente de confirmation"}
          </li>)}
        </ul>
      </section>}
      <AlertDialog open={Boolean(selected)} onOpenChange={(open) => { if (!open && !saving) setSelected(undefined); }}>
        <AlertDialogContent data-doclyn-unsaved-input={selected ? "" : undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>Enregistrer l’encaissement en espèces</AlertDialogTitle>
            <AlertDialogDescription>
              {selected && `Facture ${selected.invoiceNumber} · ${selected.patientName} · ${money(selected.balanceDue, selected.currency)}.`}
              {" Confirmez que vous avez reçu le montant intégral dans la devise de la facture. Le reçu et le statut payé seront disponibles après confirmation du serveur."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Annuler</AlertDialogCancel>
            <Button disabled={saving} onClick={() => void queuePayment()}>{saving ? "Enregistrement…" : "Enregistrer sur ce poste"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
