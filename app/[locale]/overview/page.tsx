"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, BedDouble, CalendarDays,
  CircleCheck, Clock3, FlaskConical, HeartPulse, Pill, Receipt, RefreshCcw, Search, Stethoscope, UserRound, Users, Wallet,
  type LucideIcon,
} from "lucide-react";
import { CategoryScale, Chart as ChartJS, Filler, LinearScale, LineElement, PointElement, Tooltip } from "chart.js";
import { Line } from "react-chartjs-2";
import { MonthCalendar } from "@/components/dashboard/MonthCalendar";
import DashboardNavbar from "@/components/dashboard/DashboardNavbar";
import { OverviewOperations, type HospitalOverview } from "@/components/dashboard/OverviewOperations";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import { ContentTabs } from "@/components/ui/section-tabs";
import { Button } from "@/components/ui/button";
import { StatusIndicator } from "@/components/ui/status-indicator";
import { useSidebar } from "@/contexts/SidebarContext";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { useMe } from "@/shared/hooks/auth.hooks";
import { canAccessHospitalResource, usesPlatformNavigation } from "@/shared/lib/auth/module-access";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Tooltip, Filler);

type Amount = { currency: string; amount: string };
type DayTotal = { day: string; total: number; completed: number; upcoming: number };
type Layout = {
  zone: string;
  encashments: (Amount & { day: string })[];
  billed: (Amount & { category: string; previous: boolean })[];
  balances: (Amount & { invoices: number })[];
  calendar: DayTotal[];
  schedule: { id: string; scheduledAt: string; status: string; type: string; practitionerName?: string; department?: string }[];
  practitioners: { id: string; name: string; department?: string; patients: number }[];
  departments: { name: string; patients: number; previous: number }[];
  practitionerCount: number;
  labCount: number;
  pharmacySalesThisMonth: string | null;
};

const shortcuts = [
  { label: "Patients", module: "patients", resource: "patients" },
  { label: "Rendez-vous", module: "appointments", resource: "appointments" },
  { label: "Praticiens", module: "appointments", resource: "practitioner-schedules" },
  { label: "Rapports", module: "reports", resource: "clinical" },
  { label: "Finance", module: "billing", resource: "invoices" },
  { label: "Pharmacie", module: "pharmacy", resource: "sales-report" },
  { label: "Laboratoire", module: "laboratory", resource: "orders" },
  { label: "Personnel", module: "hr", resource: "employees" },
  { label: "Hospitalisation", module: "admissions", resource: "beds" },
];
const integers = new Intl.NumberFormat("fr");
const dateShort = new Intl.DateTimeFormat("fr", { day: "numeric", month: "short", timeZone: "UTC" });
const tones = [
  "bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-100",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100",
  "bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-100",
  "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-100",
  "bg-rose-100 text-rose-800 dark:bg-rose-900 dark:text-rose-100",
];
const iso = (date: Date) => date.toISOString().slice(0, 10);
const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const addDays = (day: string, delta: number) => iso(new Date(dateOf(day).getTime() + delta * 86400000));
const localToday = () => new Intl.DateTimeFormat("fr-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const formatMoney = (amount: number, currency: string) => `${new Intl.NumberFormat("fr", { maximumFractionDigits: 2 }).format(amount)} ${currency}`;
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();

function sumAmounts(rows: Amount[]) {
  const totals = new Map<string, number>();
  for (const { currency, amount } of rows) totals.set(currency, (totals.get(currency) ?? 0) + Number(amount));
  return totals;
}

export default function OverviewPage() {
  const { isCollapsed } = useSidebar();
  const router = useRouter();
  const locale = useLocale();
  const { data: user, isLoading: userLoading } = useMe();
  const platform = usesPlatformNavigation(user);
  const [today] = useState(localToday);
  const [selectedDay, setSelectedDay] = useState(today);
  const [period, setPeriod] = useState({ from: addDays(today, -6), to: today });
  const [draft, setDraft] = useState(period);
  const [revision, setRevision] = useState(0);
  const [layout, setLayout] = useState<Layout>();
  const [overview, setOverview] = useState<HospitalOverview>();
  const [error, setError] = useState("");
  const [overviewError, setOverviewError] = useState("");
  const [periodError, setPeriodError] = useState("");
  const [currency, setCurrency] = useState("");
  const [search, setSearch] = useState("");
  const [section, setSection] = useState<"overview" | "operations">("overview");
  const visibleShortcuts = shortcuts.filter(({ module, resource }) => canAccessHospitalResource(user, module, resource));
  const linkFor = (module: string, resource: string) => canAccessHospitalResource(user, module, resource)
    ? `/${locale}/hospital/${module}?resource=${resource}` : undefined;
  const agendaLink = linkFor("appointments", "appointments");
  const cliniciansLink = linkFor("appointments", "practitioner-schedules");
  const clinicalReportLink = linkFor("reports", "clinical");

  useEffect(() => {
    if (platform) router.replace(`/${locale}/hospital/administration`);
  }, [platform, router, locale]);

  useEffect(() => {
    if (userLoading || !user?.id || platform) return;
    const controller = new AbortController();
    setLayout(undefined);
    setError("");
    api.get<Layout>("/reports/dashboard/layout", { params: { ...period, day: selectedDay }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setLayout(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(userErrorMessage(failure)); });
    return () => controller.abort();
  }, [userLoading, user?.id, platform, period, selectedDay, revision]);

  useEffect(() => {
    if (userLoading || !user?.id || platform) return;
    const controller = new AbortController();
    setOverviewError("");
    api.get<HospitalOverview>("/reports/dashboard", { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setOverview(data); })
      .catch((failure) => { if (!controller.signal.aborted) setOverviewError(userErrorMessage(failure)); });
    return () => controller.abort();
  }, [userLoading, user?.id, platform, revision]);

  if (userLoading || platform) return <div className="min-h-screen bg-background" />;

  const currentCash = layout?.encashments.filter((row) => row.day >= period.from) ?? [];
  const priorCash = layout?.encashments.filter((row) => row.day < period.from) ?? [];
  const billedBy = (category: string, previous: boolean) => layout?.billed.filter((row) => row.category === category && row.previous === previous) ?? [];
  const currencies = [...new Set(layout?.encashments.map((row) => row.currency) ?? [])].sort();
  const chartCurrency = currencies.includes(currency) ? currency : currencies[0];
  const rangeDays = Array.from({ length: Math.round((Date.parse(period.to) - Date.parse(period.from)) / 86400000) + 1 }, (_, index) => addDays(period.from, index));
  const plotByDay = new Map(currentCash.filter((row) => row.currency === chartCurrency).map((row) => [row.day, Number(row.amount)]));
  const daily = layout?.calendar.find((entry) => entry.day === selectedDay);
  const searchMatches = visibleShortcuts.filter(({ label }) => label.toLocaleLowerCase("fr").includes(search.trim().toLocaleLowerCase("fr")));
  const dateFormatter = new Intl.DateTimeFormat("fr", { hour: "2-digit", minute: "2-digit", timeZone: layout?.zone ?? "Africa/Kinshasa" });

  return (
    <div className="min-h-screen bg-muted/45">
      <DashboardSidebar />
      <div className={`transition-[margin] duration-300 ease-out ${isCollapsed ? "lg:ml-0" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
        <DashboardNavbar />
        <main id="vue-globale" className="mx-auto max-w-[1680px] scroll-mt-24 space-y-5 px-4 py-5 sm:px-6 lg:px-8">
          <header className="border-b border-border">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pb-2">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[27px]">Tableau de bord</h1>
              <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
                {visibleShortcuts.length > 0 && <div className="relative min-w-0 flex-1 sm:w-60">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Rechercher un module"
                    placeholder="Rechercher un module" className="h-9 w-full rounded-lg border border-border bg-card pl-9 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
                  {search.trim() && <div className="absolute inset-x-0 top-full z-20 mt-1 rounded-lg border border-border bg-card p-1 shadow-lg">
                    {searchMatches.length ? searchMatches.map(({ label, module, resource }) =>
                      <Link key={`${module}/${resource}`} className="block rounded px-3 py-2 text-sm hover:bg-muted"
                        href={`/${locale}/hospital/${module}?resource=${resource}`}>{label}</Link>)
                      : <p className="px-3 py-2 text-sm text-muted-foreground">Aucun module trouvé.</p>}
                  </div>}
                </div>}
                <Button variant="ghost" size="icon" className="size-9 shrink-0 text-muted-foreground hover:text-foreground" aria-label="Actualiser le tableau de bord" onClick={() => setRevision((value) => value + 1)}>
                  <RefreshCcw className="size-4" />
                </Button>
              </div>
            </div>
            <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-4 gap-y-1">
              <ContentTabs id="overview-tabs" className="-mx-2 w-full rounded-none px-2 pb-0 pt-0 sm:w-auto sm:min-w-80 sm:px-2" label="Navigation du tableau de bord" active={section} onChange={setSection} items={[
                { key: "overview", label: "Vue globale" },
                { key: "operations", label: "Suivi hospitalier" },
              ]} />
              {section === "overview" && <details className="relative mb-1.5 shrink-0">
                <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                  <CalendarDays className="size-4" aria-hidden />{dateShort.format(dateOf(period.from))} – {dateShort.format(dateOf(period.to))}
                </summary>
                <form className="absolute right-0 top-full z-10 mt-2 grid w-64 gap-3 rounded-lg border border-border bg-card p-4 shadow-lg"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (draft.to < draft.from || Date.parse(draft.to) - Date.parse(draft.from) > 30 * 86400000) {
                      setPeriodError("Sélectionnez une période de 31 jours maximum.");
                      return;
                    }
                    setPeriodError("");
                    setPeriod(draft);
                    event.currentTarget.closest("details")?.removeAttribute("open");
                  }}>
                  <label className="grid gap-1 text-sm">Du<input type="date" required value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} className="rounded border border-input bg-card p-2" /></label>
                  <label className="grid gap-1 text-sm">Au<input type="date" required value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} className="rounded border border-input bg-card p-2" /></label>
                  {periodError && <p role="alert" className="text-xs text-destructive">{periodError}</p>}
                  <Button size="sm" type="submit">Appliquer</Button>
                </form>
              </details>}
            </div>
          </header>

          <div id="overview-tabs-panel" role="tabpanel" aria-labelledby={`overview-tabs-${section}`} tabIndex={0} className="min-w-0 space-y-5">
          {section === "overview" ? <>
          {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-card p-3 text-sm text-destructive">{error}</p>}
          {!layout && !error && <p role="status" className="sr-only">Chargement du tableau de bord…</p>}

          <section aria-label="Indicateurs financiers" className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            <MoneyCard title="Encaissements des factures" icon={Wallet} tone={0} current={layout && currentCash} previous={priorCash} />
            <MoneyCard title="Consultations facturées" icon={Stethoscope} tone={1} current={layout && billedBy("consultation", false)} previous={billedBy("consultation", true)} />
            <MoneyCard title="Hospitalisation facturée" icon={BedDouble} tone={2} current={layout && billedBy("hospitalization", false)} previous={billedBy("hospitalization", true)} />
            <MoneyCard title="Reste à encaisser" icon={Receipt} tone={3} current={layout?.balances}
              detail={layout ? `${integers.format(layout.balances.reduce((count, row) => count + row.invoices, 0))} factures avec solde` : "Solde actuel"} />
          </section>

          <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)_minmax(0,0.85fr)]">
            <Panel title="Aperçu des rendez-vous">
              <div className="grid gap-4 @min-[410px]:grid-cols-[minmax(0,1fr)_minmax(130px,0.6fr)]">
                <MonthCalendar selected={selectedDay} totals={layout?.calendar ?? []} onSelect={setSelectedDay} />
                <div className="space-y-2">
                  <AppointmentStat label="Rendez-vous" value={layout ? daily?.total ?? 0 : undefined} icon={Users} tone={0} />
                  <AppointmentStat label="Terminés" value={layout ? daily?.completed ?? 0 : undefined} icon={CircleCheck} tone={1} />
                  <AppointmentStat label="Planifiés" value={layout ? daily?.upcoming ?? 0 : undefined} icon={Clock3} tone={3} />
                  {agendaLink && <TextLink href={agendaLink}>Ouvrir les rendez-vous</TextLink>}
                </div>
              </div>
            </Panel>

            <Panel title="Évolution des encaissements" action={currencies.length > 0 && <select aria-label="Devise du graphique"
              className="max-w-24 rounded border border-input bg-card px-2 py-1 text-xs" value={chartCurrency} onChange={(event) => setCurrency(event.target.value)}>
              {currencies.map((code) => <option key={code}>{code}</option>)}
            </select>}>
              {chartCurrency ? <>
                <p className="mb-3 text-lg font-semibold tabular-nums">{formatMoney(sumAmounts(currentCash).get(chartCurrency) ?? 0, chartCurrency)}</p>
                <div className="h-52">
                  <Line role="img" aria-label={`Encaissements par jour en ${chartCurrency}`}
                    data={{ labels: rangeDays.map((day) => dateShort.format(dateOf(day))), datasets: [{
                      label: chartCurrency, data: rangeDays.map((day) => plotByDay.get(day) ?? 0), borderColor: "#c46a26",
                      backgroundColor: "#e3843420", pointRadius: rangeDays.length > 14 ? 1 : 3, tension: 0.28, fill: true,
                    }] }}
                    options={{ responsive: true, maintainAspectRatio: false, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { beginAtZero: true } } }} />
                </div>
              </> : <Empty>{layout ? "Aucun encaissement sur cette période." : error ? "Données indisponibles." : "Chargement…"}</Empty>}
            </Panel>

            <Panel title="Activité des praticiens" action={cliniciansLink && <TextLink href={cliniciansLink}>Horaires</TextLink>}>
              {layout?.practitioners.length ? <ul className="divide-y divide-border">
                {layout.practitioners.map(({ id, name, department, patients }, index) => (
                  <li className="flex items-center gap-2.5 py-2.5 first:pt-0 last:pb-0" key={id}>
                    <span className={`grid size-9 shrink-0 place-items-center rounded-lg text-xs font-semibold ${tones[index % tones.length]}`}>{initials(name)}</span>
                    <div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold">{name}</p>
                      {department && <p className="text-xs text-muted-foreground">{department}</p>}
                      <p className="text-xs text-muted-foreground">{integers.format(patients)} patient{patients === 1 ? "" : "s"}</p></div>
                  </li>
                ))}
              </ul> : <Empty>{layout ? "Aucun rendez-vous terminé sur la période." : error ? "Données indisponibles." : "Chargement…"}</Empty>}
            </Panel>
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Panel title="Synthèse des services" action={clinicalReportLink && <TextLink href={clinicalReportLink}>Rapport clinique</TextLink>}>
              {layout?.departments.length ? <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-5">
                {layout.departments.map(({ name, patients, previous }, index) => {
                  const Icon = [HeartPulse, Activity, Stethoscope, Users, BedDouble][index % 5];
                  return <article key={name} className="rounded-xl border border-border/85 bg-muted/25 p-3">
                    <span className={`mb-2 grid size-8 place-items-center rounded-lg ${tones[index]}`}><Icon aria-hidden className="size-4" /></span>
                    <h3 className="break-words text-sm font-medium">{name}</h3>
                    <p className="mt-1 text-xl font-semibold tabular-nums">{integers.format(patients)}</p>
                    <p className="text-xs text-muted-foreground">Patients reçus</p>
                    {previous > 0 && <p className="mt-1 text-xs text-muted-foreground">
                      {integers.format(Math.round((patients - previous) / previous * 100))} % vs période précédente
                    </p>}
                  </article>;
                })}
              </div> : <Empty>{layout ? "Aucune activité terminée sur la période." : error ? "Données indisponibles." : "Chargement…"}</Empty>}
            </Panel>

            <Panel title={selectedDay === today ? "Planning du jour" : `Planning du ${dateShort.format(dateOf(selectedDay))}`}
              action={agendaLink && <TextLink href={agendaLink}>Voir l’agenda</TextLink>}>
              {layout?.schedule.length ? <ul className="max-h-56 divide-y divide-border/80 overflow-y-auto pr-1">
                {layout.schedule.map((row) => <li className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-start gap-2 py-2.5 text-xs first:pt-0" key={row.id}>
                  <time className="pt-0.5 tabular-nums text-muted-foreground" dateTime={row.scheduledAt}>{dateFormatter.format(new Date(row.scheduledAt))}</time>
                  <div className="border-l border-primary/45 pl-2"><p className="font-semibold">{row.practitionerName ?? "Praticien non renseigné"}</p>
                    <p className="text-muted-foreground">{hospitalValueLabel(row.type, locale)}</p></div>
                  <StatusIndicator value={row.status}>{hospitalValueLabel(row.status, locale)}</StatusIndicator>
                </li>)}
              </ul> : <Empty>{layout ? "Aucun rendez-vous pour cette date." : error ? "Données indisponibles." : "Chargement…"}</Empty>}
            </Panel>
          </div>

          <section aria-label="Chiffres clés" className="grid grid-cols-2 gap-4 rounded-2xl border border-border bg-card p-4 shadow-xs md:grid-cols-3 xl:grid-cols-6">
            <KeyNumber label="Patients" value={overview?.overview.patients} icon={UserRound} />
            <KeyNumber label="Praticiens actifs" value={layout?.practitionerCount} icon={Stethoscope} />
            <KeyNumber label="Personnel actif" value={overview?.workforce.activeEmployees} icon={Users} />
            <KeyNumber label="Lits" value={overview?.bedOccupancy.totalBeds} icon={BedDouble}
              detail={overview ? `${overview.bedOccupancy.occupancyRate} % d’occupation` : undefined} />
            <KeyNumber label="Demandes labo" value={layout?.labCount} icon={FlaskConical} detail="Sur la période" />
            <KeyNumber label="Ventes pharmacie" value={layout ? layout.pharmacySalesThisMonth ?? "Aucune vente" : undefined} icon={Pill} detail="Ce mois-ci" />
          </section>
          </> : overview ? <OverviewOperations data={overview} /> : (
            <section id="suivi-hospitalier" className="scroll-mt-24 rounded-lg border border-border bg-card p-4">
              <h2 className="mb-1 font-semibold">Suivi hospitalier</h2>
              <p role={overviewError ? "alert" : "status"} className="text-sm text-muted-foreground">
                {overviewError || "Chargement du suivi hospitalier…"}
              </p>
            </section>
          )}
          </div>
        </main>
      </div>
    </div>
  );
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="@container min-w-0 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
    <header className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
      <h2 className="text-sm font-semibold sm:text-base">{title}</h2>{action}
    </header>
    {children}
  </section>;
}

function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:underline dark:text-amber-300">{children}<ArrowRight className="size-3" aria-hidden /></Link>;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-muted/35 p-3 text-sm text-muted-foreground">{children}</p>;
}

function MoneyCard({ title, icon: Icon, tone, current, previous, detail }: {
  title: string; icon: LucideIcon; tone: number; current?: Amount[]; previous?: Amount[]; detail?: string;
}) {
  const totals = current && sumAmounts(current);
  const prior = previous && sumAmounts(previous);
  return <article className="flex min-h-29 min-w-0 items-start gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
    <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${tones[tone]}`}><Icon className="size-5" aria-hidden /></span>
    <div className="min-w-0">
      <h2 className="mb-1.5 text-sm font-medium text-muted-foreground">{title}</h2>
      {totals?.size ? [...totals].map(([currency, amount]) => {
        const old = prior?.get(currency);
        const change = old && old > 0 ? ((amount - old) / old) * 100 : undefined;
        const Trend = (change ?? 0) < 0 ? ArrowDownRight : ArrowUpRight;
        return <div key={currency} className="mb-1 last:mb-0">
          <p className="break-words text-xl font-semibold leading-tight tracking-tight tabular-nums">{formatMoney(amount, currency)}</p>
          {change !== undefined && <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Trend className="size-3" aria-hidden /> {integers.format(Math.round(change))} % vs période précédente
          </p>}
        </div>;
      }) : <p className="text-sm text-muted-foreground">{totals ? "Aucun montant" : "—"}</p>}
      {detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}
    </div>
  </article>;
}

function AppointmentStat({ label, value, icon: Icon, tone }: { label: string; value?: number; icon: LucideIcon; tone: number }) {
  return <div className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/30 px-3 py-2">
    <div><p className="text-xs text-muted-foreground">{label}</p><p className="font-semibold tabular-nums">{value ?? "—"}</p></div>
    <span className={`grid size-7 shrink-0 place-items-center rounded-full ${tones[tone]}`}><Icon className="size-3.5" aria-hidden /></span>
  </div>;
}

function KeyNumber({ label, value, icon: Icon, detail }: { label: string; value?: string | number; icon: LucideIcon; detail?: string }) {
  return <div className="flex min-w-0 items-start gap-2">
    <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${tones[0]}`}><Icon className="size-4" aria-hidden /></span>
    <div className="min-w-0"><h2 className="text-xs text-muted-foreground">{label}</h2>
      <p className="break-words text-sm font-semibold tabular-nums">{typeof value === "number" ? integers.format(value) : value ?? "—"}</p>
      {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
    </div>
  </div>;
}
