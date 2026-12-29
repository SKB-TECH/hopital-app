"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArcElement, BarElement, CategoryScale, Chart as ChartJS, Filler, Legend, LinearScale, LineElement, PointElement, Tooltip,
} from "chart.js";
import { Bar, Doughnut, Line } from "react-chartjs-2";
import { Activity, ArrowDownRight, ArrowUpRight, CalendarDays, Circle, CircleCheck, UserRound, Wallet, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MonthCalendar } from "@/components/dashboard/MonthCalendar";
import type { HospitalOverview } from "@/components/dashboard/OverviewOperations";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";

ChartJS.register(ArcElement, BarElement, CategoryScale, Filler, Legend, LinearScale, LineElement, PointElement, Tooltip);

type ReportPeriod = {
  encashments: { day: string; currency: string; amount: string }[];
  appointmentActivity: { day: string; type: string; total: number; completed: number }[];
  calendar: { day: string; total: number }[];
};

const dateFormat = new Intl.DateTimeFormat("fr", { day: "numeric", month: "short", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat("fr", { weekday: "short", timeZone: "UTC" });
const numbers = new Intl.NumberFormat("fr", { maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("fr", { maximumFractionDigits: 2 });
const colors = ["#6658cb", "#168572", "#ea9b43", "#c2567b", "#2989ba", "#9380b7"];
const icons = [
  "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
];
const toDate = (key: string) => new Date(`${key}T00:00:00Z`);
const moveDay = (key: string, days: number) => new Date(toDate(key).getTime() + days * 86400000).toISOString().slice(0, 10);
const dayKey = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}-${String(date.getDate()).padStart(2, "0")}`;
};
const change = (current: number, previous: number) => previous > 0 ? 100 * (current - previous) / previous : undefined;
const chartAxes = {
  x: { grid: { display: false }, ticks: { maxTicksLimit: 7 } },
  y: { beginAtZero: true },
};

export function ReportsDashboard({ report, locale, financeHref, calendarHref, operationsHref, clinicalHref, refreshing }: {
  report?: HospitalOverview;
  locale: string;
  financeHref?: string;
  calendarHref?: string;
  operationsHref?: string;
  clinicalHref?: string;
  refreshing: boolean;
}) {
  const [end, setEnd] = useState(() => dayKey(new Date()));
  const [calendarDay, setCalendarDay] = useState(end);
  const [length, setLength] = useState(7);
  const [payload, setPayload] = useState<ReportPeriod>();
  const [currencyChoice, setCurrencyChoice] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const start = moveDay(end, 1 - length);

  useEffect(() => {
    if (refreshing) return;
    const request = new AbortController();
    setPayload(undefined);
    setError("");
    api.get<ReportPeriod>("/reports/dashboard/layout", { params: { from: start, to: end, day: calendarDay }, signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setPayload(data); })
      .catch((failure) => { if (!request.signal.aborted) setError(userErrorMessage(failure)); });
    return () => request.abort();
  }, [start, end, calendarDay, retry, refreshing]);

  const appointments = payload?.appointmentActivity ?? [];
  const cash = payload?.encashments ?? [];
  const currencies = [...new Set(cash.map((row) => row.currency))].sort();
  const currency = currencies.includes(currencyChoice) ? currencyChoice : currencies[0];
  const daily = new Map<string, { total: number; completed: number }>();
  const types = new Map<string, number>();
  let planned = 0;
  let completed = 0;
  let previousPlanned = 0;
  for (const item of appointments) {
    if (item.day < start) {
      previousPlanned += item.total;
      continue;
    }
    planned += item.total;
    completed += item.completed;
    const subtotal = daily.get(item.day) ?? { total: 0, completed: 0 };
    daily.set(item.day, { total: subtotal.total + item.total, completed: subtotal.completed + item.completed });
    types.set(item.type, (types.get(item.type) ?? 0) + item.total);
  }
  const breakdown = [...types].sort((a, b) => b[1] - a[1]);
  const selectedCash = cash.filter((row) => row.currency === currency);
  const inPeriod = selectedCash.filter((row) => row.day >= start);
  const revenue = inPeriod.reduce((sum, row) => sum + Number(row.amount), 0);
  const previousRevenue = selectedCash.filter((row) => row.day < start).reduce((sum, row) => sum + Number(row.amount), 0);
  const revenueLabel = currency ? `${money.format(revenue)} ${currency}` : "Aucun encaissement";
  const cashDays = new Map(inPeriod.map((row) => [row.day, Number(row.amount)]));
  const days = Array.from({ length }, (_, index) => moveDay(start, index));
  const labels = days.map((day) => (length === 7 ? dayFormat : dateFormat).format(toDate(day)));
  const alertItems = report ? [
    ["Résultats labo critiques", report.alerts.criticalLabResults],
    ["Demandes de sang urgentes", report.alerts.emergencyBloodRequests],
    ["Articles sous le seuil de stock", report.alerts.lowStockItems],
    ["Factures impayées", report.alerts.unpaidInvoices],
    ["Congés à approuver", report.alerts.pendingLeaveApprovals],
  ] as const : [];
  const services = report?.serviceUtilization.slice(0, 6) ?? [];
  const serviceTotal = services.reduce((sum, row) => sum + row.acts, 0);
  const selectedDayCount = payload?.calendar.find(({ day }) => day === calendarDay)?.total ?? 0;

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm font-medium text-muted-foreground">{dateFormat.format(toDate(start))} – {dateFormat.format(toDate(end))} {toDate(end).getUTCFullYear()}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm">
          <CalendarDays className="size-4 text-muted-foreground" aria-hidden /> <span>Jusqu’au</span>
          <input type="date" value={end} onChange={(event) => {
            if (!event.target.value || !/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) return;
            setEnd(event.target.value); setCalendarDay(event.target.value);
          }} className="min-h-7 px-1" />
        </label>
        <select aria-label="Période d’analyse" value={length} onChange={(event) => setLength(Number(event.target.value))}
          className="h-10 rounded-lg border border-border bg-card px-3 text-sm">
          <option value="7">7 jours</option><option value="14">14 jours</option><option value="30">30 jours</option>
        </select>
      </div>
    </div>
    {error && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/30 bg-card p-3 text-sm text-destructive">
      {error}<Button type="button" variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Réessayer</Button>
    </div>}
    <section aria-label="Indicateurs du rapport" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi title="Patients enregistrés" value={report && numbers.format(report.overview.patients)} icon={UserRound} tone={0} />
      <Kpi title="Encaissements des factures" value={payload && revenueLabel} icon={Wallet} tone={1} delta={change(revenue, previousRevenue)} />
      <Kpi title="Rendez-vous" value={payload && numbers.format(planned)} icon={CalendarDays} tone={2} delta={change(planned, previousPlanned)} />
      <Kpi title="Taux de rendez-vous terminés" value={payload && (planned > 0 ? `${numbers.format(completed * 100 / planned)} %` : "—")} icon={Activity} tone={3} />
    </section>

    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <Card title="Évolution des rendez-vous">
          {payload ? <div className="h-64 sm:h-72">
            <Line aria-label="Rendez-vous et rendez-vous terminés par jour" role="img" data={{
              labels,
              datasets: [
                { label: "Rendez-vous", data: days.map((day) => daily.get(day)?.total ?? 0), borderColor: colors[0], backgroundColor: "#6658cb14", tension: 0.3, fill: true },
                { label: "Terminés", data: days.map((day) => daily.get(day)?.completed ?? 0), borderColor: "#aa81d1", backgroundColor: "#aa81d1", tension: 0.3 },
              ],
            }} options={{ responsive: true, maintainAspectRatio: false, scales: chartAxes, plugins: { legend: { align: "start", labels: { usePointStyle: true } } } }} />
          </div> : <Empty error={error} />}
        </Card>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <Card title="Prestations du mois" action={clinicalHref && <ReportLink href={clinicalHref}>Rapport clinique</ReportLink>}>
            {services.length > 0 ? <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground"><tr>
                  <th scope="col" className="pb-2 font-medium">Prestation</th><th scope="col" className="pb-2 pr-3 text-right font-medium">Actes</th>
                  <th scope="col" className="pb-2 text-right font-medium">Part affichée</th>
                </tr></thead>
                <tbody className="divide-y divide-border">
                  {services.map((row, index) => {
                    const share = serviceTotal ? row.acts / serviceTotal * 100 : 0;
                    return <tr key={`${row.serviceCode}-${index}`}>
                      <td className="py-2.5 pr-2 font-medium">{row.label || row.description}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{numbers.format(row.acts)}</td>
                      <td className="py-2.5 text-right text-xs tabular-nums">
                        {numbers.format(share)} %<span aria-hidden className="mt-1 block h-1.5 min-w-12 overflow-hidden rounded-full bg-muted">
                          <span className="block h-full rounded-full" style={{ width: `${share}%`, background: colors[index % colors.length] }} />
                        </span>
                      </td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div> : <Empty text="Aucune prestation enregistrée ce mois-ci." />}
          </Card>

          <Card title="Encaissements par jour" action={financeHref && <ReportLink href={financeHref}>Rapport financier</ReportLink>}>
            {payload && currency ? <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <strong className="text-xl tabular-nums">{revenueLabel}</strong>
                <select aria-label="Devise des encaissements" value={currency} onChange={(event) => setCurrencyChoice(event.target.value)}
                  className="rounded-md border border-border bg-card px-2 py-1 text-xs">
                  {currencies.map((code) => <option key={code}>{code}</option>)}
                </select>
              </div>
              <div className="h-48"><Bar aria-label={`Encaissements journaliers en ${currency}`} role="img"
                data={{ labels, datasets: [{ label: currency, data: days.map((day) => cashDays.get(day) ?? 0), backgroundColor: colors[0], borderRadius: 4 }] }}
                options={{ responsive: true, maintainAspectRatio: false, scales: chartAxes, plugins: { legend: { display: false } } }} /></div>
            </> : <Empty error={error} text={payload && "Aucun encaissement sur cette période."} />}
          </Card>
        </div>
      </div>

      <div className="min-w-0 space-y-4">
        <Card title="Rendez-vous par type" action={calendarHref && <ReportLink href={calendarHref}>Voir l’agenda</ReportLink>}>
          {breakdown.length ? <div className="grid items-center gap-3 sm:grid-cols-[minmax(110px,0.8fr)_minmax(0,1fr)]">
            <div className="mx-auto h-44 w-full max-w-52">
              <Doughnut role="img" aria-label="Répartition des rendez-vous par type"
                data={{ labels: breakdown.map(([type]) => hospitalValueLabel(type, locale)), datasets: [{
                  data: breakdown.map(([, value]) => value), backgroundColor: breakdown.map((_, index) => colors[index % colors.length]), borderWidth: 0,
                }] }} options={{ maintainAspectRatio: false, cutout: "65%", plugins: { legend: { display: false } } }} />
            </div>
            <ul className="space-y-2 text-sm">
              {breakdown.map(([type, value], index) => <li key={type} className="flex items-center gap-2">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: colors[index % colors.length] }} />
                <span className="min-w-0 flex-1">{hospitalValueLabel(type, locale)}</span>
                <strong className="text-xs tabular-nums">{numbers.format(value * 100 / planned)} %</strong>
              </li>)}
            </ul>
          </div> : <Empty error={error} text={payload && "Aucun rendez-vous sur cette période."} />}
        </Card>

        <Card title="Points à traiter" action={operationsHref && <ReportLink href={operationsHref}>Voir les opérations</ReportLink>}>
          {alertItems.length ? <ul className="divide-y divide-border">
            {alertItems.map(([label, value]) => {
              const Icon = value === 0 ? CircleCheck : Circle;
              return <li key={label} className="flex items-center gap-2 py-2 text-sm first:pt-0 last:pb-0">
                <Icon className={`size-4 shrink-0 ${value === 0 ? "text-emerald-600" : "text-amber-600"}`} aria-hidden />
                <span className="flex-1">{label}</span><span className="font-semibold tabular-nums">{numbers.format(value)}</span>
              </li>;
            })}
          </ul> : <Empty text="Alertes indisponibles." />}
        </Card>

        <Card title="Calendrier" action={calendarHref && <ReportLink href={calendarHref}>Ouvrir l’agenda</ReportLink>}>
          <MonthCalendar selected={calendarDay} totals={payload?.calendar ?? []} onSelect={setCalendarDay} />
          {payload && <p className="mt-3 border-t border-border pt-2 text-sm text-muted-foreground">
            {dateFormat.format(toDate(calendarDay))} · {numbers.format(selectedDayCount)} rendez-vous
          </p>}
        </Card>
      </div>
    </div>
  </div>;
}

function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs sm:p-5">
    <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold tracking-tight">{title}</h2>{action}
    </header>
    {children}
  </section>;
}

function Kpi({ title, value, icon: Icon, tone, delta }: { title: string; value?: string; icon: LucideIcon; tone: number; delta?: number }) {
  const Trend = (delta ?? 0) < 0 ? ArrowDownRight : ArrowUpRight;
  return <article className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs">
    <div className="flex items-center gap-3">
      <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${icons[tone]}`}><Icon className="size-5" aria-hidden /></span>
      <div className="min-w-0"><h2 className="text-sm text-muted-foreground">{title}</h2><p className="break-words text-xl font-semibold tabular-nums">{value ?? "—"}</p></div>
    </div>
    {delta !== undefined && <p className="mt-3 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <Trend className="size-4" aria-hidden /><strong>{numbers.format(delta)} %</strong> · période précédente
    </p>}
  </article>;
}

function ReportLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted">{children}</Link>;
}

function Empty({ error, text }: { error?: string; text?: string }) {
  return <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">{text || (error ? "Données indisponibles." : "Chargement…")}</p>;
}
