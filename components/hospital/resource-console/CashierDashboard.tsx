"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, LockKeyhole } from "lucide-react";
import RichTextEditor from "@/components/forms/RichTextEditor";
import { api } from "@/shared/lib/http/api";
import { useMe } from "@/shared/hooks/auth.hooks";
import { readError } from "./utils";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

type LocalCashPayment = { id: string; invoiceNumber: string; status: string; reviewReason?: string;
  payment: { amount: number; paymentCurrency: string };
};

type CashSession = {
  id: string;
  businessDate: string;
  status: string;
  usdToCdf: string;
  eurToCdf: string;
  openedAt?: string;
  openSessionCount?: number;
};

export function CashierDashboard({ data, onOpenPendingCharges, onOpenInvoices, onRefresh }: { data: {
  totalDue?: string;
  insuranceShare?: string;
  patientShare?: string;
  balanceDue?: string;
  pendingInvoiceCandidates?: number;
}; onOpenPendingCharges?: () => void; onOpenInvoices?: () => void; onRefresh?: () => void }) {
  const [session, setSession] = useState<CashSession | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [usdToCdf, setUsdToCdf] = useState("");
  const [eurToCdf, setEurToCdf] = useState("");
  const [note, setNote] = useState("");
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);

  const { data: user } = useMe();
  const [localPayments, setLocalPayments] = useState<{ userId: string; rows: LocalCashPayment[] }>();
  const pendingLocal = localPayments && localPayments.userId === user?.id ? localPayments.rows : [];

  useEffect(() => {
    const userId = user?.id;
    const desktop = (window as Window & { doclynDesktop?: {
      pendingCashPayments?: (id: string) => Promise<LocalCashPayment[]>;
    } }).doclynDesktop;
    if (!userId || !desktop?.pendingCashPayments) return;
    const pending = desktop.pendingCashPayments;
    let active = true;
    const read = async () => {
      try {
        const rows = await pending(userId);
        if (active) setLocalPayments({ userId, rows });
      } catch {
        if (active) setLocalPayments(undefined);
      }
    };
    void read();
    const timer = window.setInterval(read, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [user?.id]);

  const loadSession = async () => {
    setSessionLoading(true);
    try {
      const response = await api.get("/billing/cash-sessions/current");
      setSession(response.data ?? null);
    } catch (error) {
      toast.error(readError(error));
    } finally {
      setSessionLoading(false);
    }
  };

  useEffect(() => { void loadSession(); }, []);

  const submitSession = async () => {
    setSaving(true);
    try {
      if (session) {
        await api.patch(`/billing/cash-sessions/${session.id}/close`, { closingNote: note || undefined });
        toast.success("Caisse clôturée avec succès.");
      } else {
        if (!(Number(usdToCdf) > 0) || !(Number(eurToCdf) > 0)) throw new Error("Renseignez des taux USD/CDF et EUR/CDF valides.");
        await api.post("/billing/cash-sessions", { usdToCdf: Number(usdToCdf), eurToCdf: Number(eurToCdf), openingNote: note || undefined });
        toast.success("Caisse ouverte. Vous pouvez commencer les encaissements.");
      }
      setNote("");
      await loadSession();
      onRefresh?.();
      return true;
    } catch (error) {
      toast.error(readError(error));
      return false;
    } finally {
      setSaving(false);
    }
  };
  const pendingInvoiceCandidates = Number(data.pendingInvoiceCandidates ?? 0);
  return (
    <div className="space-y-5">
      {!!pendingLocal.length && <section className="rounded-lg border border-amber-300 bg-card p-4" aria-label="Encaissements locaux en attente">
        <h2 className="font-semibold">Encaissements locaux en attente</h2>
        <ul className="mt-2 divide-y divide-border text-sm">
          {pendingLocal.map(({ id, invoiceNumber, payment, reviewReason }) => <li key={id} className="py-2">
            {invoiceNumber} · {payment.amount.toLocaleString("fr")} {payment.paymentCurrency} · {reviewReason ?? "En attente de confirmation"}
          </li>)}
        </ul>
      </section>}
      <section className={`rounded-xl border p-5 ${session ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30" : "border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30"}`}>
        {sessionLoading ? <div className="flex min-h-24 items-center justify-center"><Loader2 className="size-5 animate-spin" /></div> : (
          session ? (
            <div className="space-y-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-start gap-3">
                  <div className="rounded-lg bg-emerald-100 p-2 text-emerald-800"><CheckCircle2 className="size-5" /></div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold text-foreground">Caisse en cours d’utilisation</h3><span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">Ouverte</span></div>
                    <p className="mt-1 text-sm text-muted-foreground">Session {session.id?.slice(0, 8).toUpperCase() || "en cours"} · ouverte le {new Date(session.openedAt ?? session.businessDate).toLocaleString("fr-CD")}</p>
                    {Number(session.openSessionCount ?? 0) > 1 && <p className="mt-2 text-sm font-semibold text-red-700">{session.openSessionCount} sessions sont encore ouvertes à votre nom. Fermez celle-ci, puis la précédente.</p>}
                  </div>
                </div>
                <button type="button" disabled={saving} onClick={() => setCloseDialogOpen(true)} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-red-700 px-5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{saving ? <Loader2 className="size-4 animate-spin" /> : <LockKeyhole className="size-4" />}Fermer la caisse</button>
              </div>
              <dl className="grid gap-3 border-t border-emerald-200 pt-4 sm:grid-cols-3">
                <div><dt className="text-xs font-semibold uppercase text-emerald-700">Date de caisse</dt><dd className="mt-1 font-semibold text-foreground">{new Date(session.businessDate).toLocaleDateString("fr-CD")}</dd></div>
                <div><dt className="text-xs font-semibold uppercase text-emerald-700">Taux USD → CDF</dt><dd className="mt-1 font-semibold text-foreground">{session.usdToCdf}</dd></div>
                <div><dt className="text-xs font-semibold uppercase text-emerald-700">Taux EUR → CDF</dt><dd className="mt-1 font-semibold text-foreground">{session.eurToCdf}</dd></div>
              </dl>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex items-start gap-3"><div className="rounded-lg bg-amber-100 p-2 text-amber-800"><LockKeyhole className="size-5" /></div><div><h3 className="font-semibold text-foreground">Aucune caisse ouverte aujourd’hui</h3><p className="mt-1 text-sm text-muted-foreground">Renseignez les taux puis ouvrez votre caisse avant le premier encaissement.</p></div></div>
              <div className="grid gap-4 md:grid-cols-2">
                <label><span className="mb-2 block text-sm font-semibold">Taux USD → CDF</span><input type="number" min="0" value={usdToCdf} onChange={(event) => setUsdToCdf(event.target.value)} className="h-11 w-full rounded-lg border border-input bg-card px-3 outline-none" /></label>
                <label><span className="mb-2 block text-sm font-semibold">Taux EUR → CDF</span><input type="number" min="0" value={eurToCdf} onChange={(event) => setEurToCdf(event.target.value)} className="h-11 w-full rounded-lg border border-input bg-card px-3 outline-none" /></label>
              </div>
              <div><span className="mb-2 block text-sm font-semibold">Note d’ouverture (facultative)</span><RichTextEditor value={note} onChange={setNote} minHeight="min-h-24" /></div>
              <div className="flex justify-end"><button type="button" disabled={saving} onClick={() => void submitSession()} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}Ouvrir la caisse</button></div>
            </div>
          )
        )}
      </section>

      <AlertDialog open={closeDialogOpen} onOpenChange={setCloseDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Fermer la caisse en cours ?</AlertDialogTitle><AlertDialogDescription>Cette action clôture la session {session?.id?.slice(0, 8).toUpperCase() || "en cours"}. Vérifiez que tous les encaissements de la journée sont terminés.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel disabled={saving}>Annuler</AlertDialogCancel><AlertDialogAction disabled={saving} onClick={(event) => { event.preventDefault(); void submitSession().then((closed) => { if (closed) setCloseDialogOpen(false); }); }} className="bg-red-700 text-white hover:bg-red-800">{saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}Confirmer la fermeture</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="grid gap-3 sm:grid-cols-2">
        <button type="button" onClick={onOpenPendingCharges} className="flex min-h-12 items-center justify-between rounded-lg border border-border bg-card px-4 text-sm font-semibold hover:bg-muted"><span>Actes à facturer</span><ArrowRight className="size-4" /></button>
        <button type="button" onClick={onOpenInvoices} className="flex min-h-12 items-center justify-between rounded-lg border border-border bg-card px-4 text-sm font-semibold hover:bg-muted"><span>Factures à encaisser</span><ArrowRight className="size-4" /></button>
      </div>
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
    </div>
  );
}
