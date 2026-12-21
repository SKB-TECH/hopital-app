"use client";

import { useEffect, useMemo, useState } from "react";
import { type LucideIcon, Activity, AlertTriangle, Bed, CreditCard, Database, FileText, HeartPulse, Loader2, RefreshCcw, Stethoscope, TrendingUp, Users, WalletCards } from "lucide-react";
import DashboardNavbar from "@/components/dashboard/DashboardNavbar";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import { useSidebar } from "@/contexts/SidebarContext";
import { api } from "@/shared/lib/http/api";
import { useMe } from "@/shared/hooks/auth.hooks";
import { getUserRoles } from "@/shared/lib/auth/module-access";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";

export default function OverviewPage() {
  const { isCollapsed } = useSidebar();
  const router = useRouter();
  const locale = useLocale();
  const { data: user, isLoading: userLoading } = useMe();
  const isPlatformAdmin = getUserRoles(user).includes("SUPER_ADMIN");
  const [data, setData] = useState<any>(null);
  const [health, setHealth] = useState("checking");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [report, ready] = await Promise.allSettled([api.get("/reports/dashboard"), api.get("/health/ready", { skipAuth: true } as any)]);
      if (report.status === "fulfilled") setData(report.value.data);
      setHealth(ready.status === "fulfilled" ? "online" : "offline");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (userLoading || !user) return;
    if (isPlatformAdmin) {
      router.replace(`/${locale}/hospital/administration`);
      return;
    }
    void load();
  }, [isPlatformAdmin, locale, router, user, userLoading]);

  const kpis = useMemo(() => [
    { label: "Patients", value: n(data?.overview?.patients), detail: `+${n(data?.patientFlow?.newPatientsToday)} aujourd’hui`, icon: Users, tone: "blue" },
    { label: "Admissions actives", value: n(data?.overview?.currentAdmissions), detail: `${n(data?.bedOccupancy?.occupancyRate)}% occupation lits`, icon: Bed, tone: "indigo" },
    { label: "Consultations ouvertes", value: n(data?.overview?.openConsultations), detail: `${n(data?.patientFlow?.consultationsToday)} aujourd’hui`, icon: Stethoscope, tone: "emerald" },
    { label: "Recettes du mois", value: money(data?.finance?.revenueThisMonth), detail: `${money(data?.finance?.revenueToday)} aujourd’hui`, icon: WalletCards, tone: "amber" },
    { label: "Factures impayées", value: n(data?.finance?.outstandingInvoices), detail: money(data?.finance?.outstandingAmount), icon: CreditCard, tone: "rose" },
    { label: "Employés actifs", value: n(data?.workforce?.activeEmployees), detail: `${n(data?.workforce?.attendanceRate)}% présence`, icon: Activity, tone: "slate" },
    { label: "Lits disponibles", value: n(data?.bedOccupancy?.availableBeds), detail: `${n(data?.bedOccupancy?.totalBeds)} lits au total`, icon: Bed, tone: "indigo" },
    { label: "Examens labo en attente", value: n(data?.diagnostics?.labPending), detail: `${n(data?.diagnostics?.labCritical)} résultats critiques`, icon: Database, tone: "amber" },
  ], [data]);

  const flowBars = [
    { label: "Arrivées", value: n(data?.patientFlow?.arrivalsToday) },
    { label: "Consultations", value: n(data?.patientFlow?.consultationsToday) },
    { label: "Admissions", value: n(data?.patientFlow?.admissionsToday) },
    { label: "Sorties", value: n(data?.patientFlow?.dischargesToday) },
    { label: "Urgences attente", value: n(data?.patientFlow?.emergencyWaiting) },
  ];

  const alertItems = [
    { label: "Résultats labo critiques", value: n(data?.alerts?.criticalLabResults), tone: "rose" },
    { label: "Articles stock bas", value: n(data?.alerts?.lowStockItems), tone: "amber" },
    { label: "Demandes sang urgence", value: n(data?.alerts?.emergencyBloodRequests), tone: "rose" },
    { label: "Factures impayées", value: n(data?.alerts?.unpaidInvoices), tone: "blue" },
    { label: "Congés en attente", value: n(data?.alerts?.pendingLeaveApprovals), tone: "slate" },
  ];

  if (userLoading || isPlatformAdmin) return <div className="min-h-screen bg-background" />;

  return (
    <div className="min-h-screen bg-background">
      <DashboardSidebar />
      <div className={`transition-[margin] duration-300 ease-out ${isCollapsed ? "lg:ml-0" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
        <DashboardNavbar />
        <main className="p-4 sm:p-6 lg:p-6">
          <div className="mb-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-3">
                  <span className="flex size-10 items-center justify-center rounded-lg bg-[var(--navigation-active)] text-[var(--navigation-active-ink)]"><HeartPulse className="size-5" /></span>
                  <div>
                    <h1 className="text-[27px] font-bold leading-tight tracking-tight text-foreground">Tableau de bord hôpital</h1>
                  </div>
                </div>
                <p className="mt-2 max-w-3xl text-sm text-muted-foreground">Vue consolidée automatique : patients, soins, lits, diagnostics, pharmacie, banque de sang, facturation et ressources humaines.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <StatusPill health={health} />
                <button onClick={load} className="inline-flex h-11 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-black text-slate-800 hover:bg-slate-50"><RefreshCcw className="size-4" />Actualiser</button>
              </div>
            </div>
          </div>

          {!loading && !data ? (
            <p role="status" className="rounded-lg border border-border bg-card p-6 text-muted-foreground">Les données du tableau de bord ne sont pas disponibles. Réessaie avec le bouton Actualiser.</p>
          ) : <>
          <section aria-label="Indicateurs principaux" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {kpis.slice(0, 4).map((card) => <KpiCard key={card.label} {...card} loading={loading} featured />)}
          </section>
          <section aria-label="Indicateurs complémentaires" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {kpis.slice(4).map((card) => <KpiCard key={card.label} {...card} loading={loading} />)}
          </section>

          <div className="mb-6 grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Panel title="Flux patient aujourd’hui" subtitle="Réception, consultations, admissions et urgences." icon={TrendingUp}>
              <BarChart data={flowBars} loading={loading} />
            </Panel>
            <Panel title="Occupation des lits" subtitle="Capacité et disponibilité de l’hospitalisation." icon={Bed}>
              <div className="mb-5 grid grid-cols-3 gap-2 text-center">
                <SmallStat label="Total lits" value={loading ? "…" : n(data?.bedOccupancy?.totalBeds)} />
                <SmallStat label="Occupés" value={loading ? "…" : n(data?.bedOccupancy?.occupiedBeds)} />
                <SmallStat label="Disponibles" value={loading ? "…" : n(data?.bedOccupancy?.availableBeds)} />
              </div>
              <div className="border-t border-border pt-5">
                <Gauge value={n(data?.bedOccupancy?.occupancyRate)} label="Occupation" loading={loading} />
              </div>
            </Panel>
          </div>

          <div className="mb-6 grid gap-6 xl:grid-cols-3">
            <Panel title="Alertes opérationnelles" subtitle="Points critiques à traiter." icon={AlertTriangle}>
              <AlertList items={alertItems} loading={loading} />
            </Panel>
            <Panel title="Finance" subtitle="Recettes, impayés et charges non facturées." icon={FileText}>
              <StackedFinance data={data?.finance} loading={loading} />
            </Panel>
            <Panel title="Diagnostics & stock" subtitle="Labo, imagerie et pharmacie." icon={Database}>
              <div className="space-y-3">
                <MiniProgress label="Labo en attente" value={n(data?.diagnostics?.labPending)} max={Math.max(n(data?.diagnostics?.labPending) + n(data?.diagnostics?.labCritical), 1)} loading={loading} />
                <MiniProgress label="Imagerie en attente" value={n(data?.diagnostics?.imagingPending)} max={Math.max(n(data?.diagnostics?.imagingPending), 1)} loading={loading} />
                <MiniProgress label="Stock bas" value={n(data?.pharmacyStock?.lowStock)} max={Math.max(n(data?.pharmacyStock?.lowStock) + n(data?.pharmacyStock?.outOfStock), 1)} loading={loading} />
                <MiniProgress label="Lots expirés" value={n(data?.pharmacyStock?.expiredBatches)} max={Math.max(n(data?.pharmacyStock?.expiredBatches) + n(data?.pharmacyStock?.expiringSoon), 1)} loading={loading} />
              </div>
            </Panel>
          </div>

          <div className="mb-6 grid gap-6 xl:grid-cols-2">
            <Panel title="Actes facturables par module" subtitle="Montants ventilés par devise." icon={WalletCards}>
              <HorizontalRanking rows={data?.revenueByModule ?? []} labelKey="source_type" valueKey="total" loading={loading} moneyValues />
            </Panel>
            <Panel title="Utilisation des prestations" subtitle="Actes les plus utilisés ce mois-ci." icon={Activity}>
              <HorizontalRanking rows={data?.serviceUtilization ?? []} labelKey="description" valueKey="acts" loading={loading} />
            </Panel>
          </div>
          </>}

        </main>
      </div>
    </div>
  );
}

function StatusPill({ health }: { health: string }) {
  const online = health === "online";
  if (online) return null;
  return <span className="inline-flex h-11 items-center gap-2 border border-amber-300 bg-amber-50 px-4 text-sm font-black text-amber-700"><Activity className="size-4" />API indisponible</span>;
}

function KpiCard({ label, value, detail, icon: Icon, tone, loading, featured = false }: { label: string; value: string | number; detail: string; icon: LucideIcon; tone: string; loading: boolean; featured?: boolean }) {
  const colors: Record<string, string> = {
    blue: "bg-primary text-primary-foreground",
    indigo: "bg-[var(--navigation-active)] text-[var(--navigation-active-ink)]",
    emerald: "bg-[#0e766b] text-white",
    amber: "bg-[#9c451c] text-white",
    rose: "bg-card text-foreground",
    slate: "bg-card text-foreground",
  };

  if (!featured) return <article className="flex min-h-36 min-w-0 flex-col rounded-lg border border-border bg-card p-4 sm:p-5">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="break-words text-2xl font-bold tracking-tight tabular-nums">{loading ? "…" : value}</p>
        <h2 className="mt-1 text-sm text-muted-foreground">{label}</h2>
      </div>
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--navigation-active)] text-[var(--navigation-active-ink)]"><Icon aria-hidden="true" className="size-5" /></span>
    </div>
    <p className="mt-auto border-t border-border pt-3 text-xs text-muted-foreground">{loading ? "…" : detail}</p>
  </article>;

  return <article className={`flex min-h-28 min-w-0 items-center gap-3 rounded-lg border border-border p-4 sm:p-5 ${colors[tone] ?? colors.slate}`}>
    <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-white text-[var(--navigation-active-ink)]"><Icon aria-hidden="true" className="size-5" /></span>
    <div className="min-w-0">
      <h2 className="text-sm font-medium">{label}</h2>
      <p className="mt-1 break-words text-xl font-bold tracking-tight tabular-nums">{loading ? "…" : value}</p>
      <p className="mt-1 text-xs">{loading ? "…" : detail}</p>
    </div>
  </article>;
}

function Panel({ title, subtitle, icon: Icon, children }: { title: string; subtitle: string; icon: LucideIcon; children: React.ReactNode }) {
  return <section className="min-w-0 rounded-lg border border-border bg-card">
    <div className="flex min-h-[76px] items-center gap-3 border-b border-border px-5 py-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--navigation-active)] text-[var(--navigation-active-ink)]"><Icon className="size-5" /></span>
      <div><h2 className="text-base font-bold tracking-tight text-foreground">{title}</h2><p className="mt-1 text-sm font-medium text-muted-foreground">{subtitle}</p></div>
    </div>
    <div className="p-5">{children}</div>
  </section>;
}

function BarChart({ data, loading }: { data: { label: string; value: number }[]; loading: boolean }) {
  if (loading) return <SkeletonLines />;
  const step = Math.max(1, Math.ceil(Math.max(...data.map((item) => item.value), 0) / 4));
  const max = step * 4;
  return <div className="flex gap-3">
    <div aria-hidden="true" className="flex h-56 shrink-0 flex-col justify-between text-xs tabular-nums text-muted-foreground">
      {[4, 3, 2, 1, 0].map((tick) => <span key={tick}>{tick * step}</span>)}
    </div>
    <div className="relative min-w-0 flex-1">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 flex h-56 flex-col justify-between">
        {[4, 3, 2, 1, 0].map((tick) => <span key={tick} className="border-t border-dashed border-border" />)}
      </div>
      <ul className="relative grid grid-cols-5 gap-1 sm:gap-3">
        {data.map((item) => <li key={item.label} className="min-w-0 text-center">
          <div className="flex h-56 flex-col items-center justify-end">
            <span aria-hidden="true" className="w-3/5 max-w-16 rounded-t-lg bg-primary" style={{ height: `${(item.value / max) * 100}%` }} />
          </div>
          <span className="mt-2 block break-words text-xs text-muted-foreground">{item.label}</span>
          <span className="block text-xs font-semibold tabular-nums">{item.value}</span>
        </li>)}
      </ul>
    </div>
  </div>;
}

function AlertList({ items, loading }: { items: { label: string; value: number; tone: string }[]; loading: boolean }) {
  if (loading) return <SkeletonLines />;
  return <div className="space-y-3">{items.map((item) => <div key={item.label} className="flex items-center justify-between border border-border p-3">
    <div className="flex items-center gap-3"><span className={`size-3 ${item.value > 0 ? toneBg(item.tone) : "bg-emerald-500"}`} /><span className="text-sm font-bold text-slate-700">{item.label}</span></div>
    <span className="text-lg font-black text-slate-950">{item.value}</span>
  </div>)}</div>;
}

function Gauge({ value, label, loading }: { value: number; label: string; loading: boolean }) {
  const safe = Math.max(0, Math.min(value, 100));
  if (loading) return <div className="h-44 border border-border bg-muted/55" />;
  return <div className="flex items-center justify-center">
    <div className="relative size-44">
      <div aria-hidden="true" className="absolute inset-0 rounded-full" style={{ background: `conic-gradient(var(--primary) ${safe}%, var(--border) 0)` }} />
      <div className="absolute inset-4 flex flex-col items-center justify-center rounded-full bg-card text-center">
        <p className="text-4xl font-black text-slate-950">{safe}%</p>
        <p className="mt-1 text-xs font-black uppercase tracking-wide text-muted-foreground">{label}</p>
      </div>
    </div>
  </div>;
}

function SmallStat({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-lg border border-border bg-background px-1 py-3"><p className="text-xl font-bold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted-foreground">{label}</p></div>;
}

function StackedFinance({ data, loading }: { data: any; loading: boolean }) {
  if (loading) return <SkeletonLines />;
  return <div className="space-y-4">
    <SmallMoney label="Recettes aujourd’hui" value={data?.revenueToday} />
    <SmallMoney label="Recettes ce mois" value={data?.revenueThisMonth} strong />
    <SmallMoney label="Impayés" value={data?.outstandingAmount} danger />
    <SmallMoney label="Charges non facturées" value={n(data?.chargesNotInvoiced)} />
  </div>;
}

function SmallMoney({ label, value, strong, danger }: { label: string; value: any; strong?: boolean; danger?: boolean }) {
  return <div className="flex items-center justify-between border-b border-border pb-3 last:border-b-0"><span className="text-sm font-bold text-slate-600">{label}</span><span className={`font-black ${strong ? "text-2xl" : "text-lg"} ${danger ? "text-rose-700" : "text-slate-950"}`}>{typeof value === "number" ? value : money(value)}</span></div>;
}

function MiniProgress({ label, value, max, loading }: { label: string; value: number; max: number; loading: boolean }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  if (loading) return <div className="h-12 bg-slate-100" />;
  return <div>
    <div className="mb-1 flex justify-between text-sm"><span className="font-bold text-slate-700">{label}</span><span className="font-black">{value}</span></div>
    <div className="h-3 bg-slate-100"><div className="h-full rounded-sm bg-chart-1" style={{ width: `${pct}%` }} /></div>
  </div>;
}

function HorizontalRanking({ rows, labelKey, valueKey, loading, moneyValues }: { rows: any[]; labelKey: string; valueKey: string; loading: boolean; moneyValues?: boolean }) {
  if (loading) return <SkeletonLines />;
  if (moneyValues) {
    const currencies = [...new Set(rows.map((row) => String(row.currency ?? "")))];
    if (!currencies.length) return <p className="text-sm text-muted-foreground">Aucune donnée disponible.</p>;
    return <div className="space-y-5">{currencies.map((currency) => (
      <div key={currency} className="space-y-2">
        {currency && <h3 className="text-xs font-semibold text-muted-foreground">{currency}</h3>}
        <HorizontalRanking rows={rows.filter((row) => String(row.currency ?? "") === currency)} labelKey={labelKey} valueKey={valueKey} loading={false} />
      </div>
    ))}</div>;
  }
  const list = rows.slice(0, 8);
  const max = Math.max(...list.map((row) => Number(row[valueKey] ?? 0)), 1);
  if (!list.length) return <p className="border border-border bg-muted/55 p-4 text-sm font-semibold text-muted-foreground">Aucune donnée disponible.</p>;
  return <div className="space-y-3">{list.map((row, index) => {
    const value = Number(row[valueKey] ?? 0);
    return <div key={`${row[labelKey]}-${index}`}>
      <div className="mb-1 flex justify-between gap-4 text-sm"><span className="truncate font-bold text-slate-700">{formatLabel(row[labelKey])}</span><span className="font-black text-slate-950">{row.currency ? money(value) : value}</span></div>
      <div className="h-5 bg-slate-100"><div className="h-full rounded-sm bg-chart-4" style={{ width: `${Math.max((value / max) * 100, 4)}%` }} /></div>
    </div>;
  })}</div>;
}

function SkeletonLines() { return <div className="space-y-3">{[1, 2, 3, 4].map((item) => <div key={item} className="h-9 animate-pulse bg-slate-100" />)}</div>; }
function n(value: any) { const number = Number(value ?? 0); return Number.isFinite(number) ? number : 0; }
const moneyFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
function money(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map((entry) => `${money(entry.amount)} ${entry.currency}`).join(" · ") || "—";
  }
  if (value == null || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number) ? moneyFormatter.format(number) : "—";
}
function toneBg(tone: string) { return tone === "rose" ? "bg-rose-600" : tone === "amber" ? "bg-amber-500" : tone === "blue" ? "bg-blue-600" : "bg-slate-500"; }
function formatLabel(value: any) { return String(value ?? "-").replaceAll("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()); }
