"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArcElement, CategoryScale, Chart as ChartJS, Filler, Legend, LinearScale, LineElement, PointElement, Tooltip } from "chart.js";
import { Doughnut, Line } from "react-chartjs-2";
import { ArrowDownRight, ArrowUpRight, BedDouble, FolderOpen, RefreshCcw, Stethoscope, UserRoundPlus, Users, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableTable } from "@/components/ui/resizable-table";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";

ChartJS.register(ArcElement, CategoryScale, Filler, Legend, LinearScale, LineElement, PointElement, Tooltip);

type Counts = { registrations: number; consultations: number; admissions: number };
type PatientReport = {
  today: string;
  days: number;
  zone: string;
  activePatients: number;
  newPatientsToday: number;
  activity: (Counts & { day: string })[];
  patientsByGender: { gender: string | null; count: number }[];
  patientsByAgeGroup: { age_group: string; count: number }[];
  frequentPatients: { id: string; patientName: string; medicalRecordNumber: string; visits: number; lastVisitAt: string }[];
};

const numbers = new Intl.NumberFormat("fr", { maximumFractionDigits: 1 });
const dates = new Intl.DateTimeFormat("fr", { day: "numeric", month: "short", timeZone: "UTC" });
const dayOf = (day: string) => new Date(`${day}T00:00:00Z`);
const moveDay = (day: string, delta: number) => new Date(dayOf(day).getTime() + delta * 86400000).toISOString().slice(0, 10);
const diff = (current: number, previous: number) => previous > 0 ? (current - previous) / previous * 100 : undefined;
const palette = ["#138267", "#8066cf", "#e38649", "#4393b9"];
const iconTones = [
  "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200",
];
const ageLabels: Record<string, string> = {
  "0-4": "0 à 4 ans", "5-17": "5 à 17 ans", "18-59": "18 à 59 ans", "60+": "60 ans et plus", UNKNOWN: "Non renseigné",
};

export function PatientsDashboard({ data, locale, loading, days, onDays, onRefresh, canViewPatients }: {
  data?: PatientReport;
  locale: string;
  loading: boolean;
  days: number;
  onDays: (days: number) => void;
  onRefresh: () => void;
  canViewPatients: boolean;
}) {
  const [sort, setSort] = useState<"visits" | "latest">("visits");
  const report = data?.days === days && Array.isArray(data.activity) ? data : undefined;
  const start = report ? moveDay(report.today, 1 - report.days) : undefined;
  const calendar = start && report ? Array.from({ length: report.days }, (_, index) => moveDay(start, index)) : [];
  const current: Counts = { registrations: 0, consultations: 0, admissions: 0 };
  const previous: Counts = { registrations: 0, consultations: 0, admissions: 0 };
  const byDay = new Map((report?.activity ?? []).map((row) => [row.day, row]));
  for (const row of byDay.values()) {
    const totals = start && row.day >= start ? current : previous;
    totals.registrations += row.registrations;
    totals.consultations += row.consultations;
    totals.admissions += row.admissions;
  }
  const groups = report?.patientsByGender ?? [];
  const ages = report?.patientsByAgeGroup ?? [];
  const ranking = [...(report?.frequentPatients ?? [])];
  if (sort === "latest") ranking.sort((a, b) => Date.parse(b.lastVisitAt) - Date.parse(a.lastVisitAt) || a.patientName.localeCompare(b.patientName, "fr"));
  const dateTime = new Intl.DateTimeFormat("fr", { dateStyle: "medium", timeZone: report?.zone ?? "Africa/Kinshasa" });
  const indicators = [
    { title: "Patients enregistrés", value: report?.activePatients, icon: Users },
    { title: "Nouvelles inscriptions", value: report && current.registrations, icon: UserRoundPlus, delta: diff(current.registrations, previous.registrations) },
    { title: "Consultations terminées", value: report && current.consultations, icon: Stethoscope, delta: diff(current.consultations, previous.consultations) },
    { title: "Admissions", value: report && current.admissions, icon: BedDouble, delta: diff(current.admissions, previous.admissions) },
  ];

  return (
    <div className="space-y-4" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold tracking-tight">Tableau de bord patients</h1>
        <div className="flex items-center gap-2">
          <select className="h-9 rounded-lg border border-border bg-card px-3 text-sm" aria-label="Période d’activité"
            value={days} onChange={(event) => onDays(Number(event.target.value))}>
            <option value={7}>7 derniers jours</option><option value={30}>30 derniers jours</option><option value={90}>90 derniers jours</option>
          </select>
          <Button type="button" variant="outline" size="icon" aria-label="Actualiser le tableau de bord patients" onClick={onRefresh} disabled={loading}>
            <RefreshCcw className="size-4" />
          </Button>
        </div>
      </div>

      <section aria-label="Indicateurs patients" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {indicators.map(({ title, value, icon, delta }, index) => <PatientMetric
          key={title} title={title} value={value} icon={icon} tone={iconTones[index]} delta={delta}
          detail={index === 0 && report ? `${numbers.format(report.newPatientsToday)} inscrits aujourd’hui` : undefined} />)}
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
        <Panel title="Activité des patients" action={start && report && <span className="text-xs text-muted-foreground">
          {dates.format(dayOf(start))} – {dates.format(dayOf(report.today))}
        </span>}>
          {report ? <div className="h-60 sm:h-72">
            <Line role="img" aria-label="Évolution des inscriptions, des consultations terminées et des admissions"
              data={{
                labels: calendar.map((day) => dates.format(dayOf(day))),
                datasets: [
                  { label: "Consultations terminées", data: calendar.map((day) => byDay.get(day)?.consultations ?? 0), borderColor: palette[0], backgroundColor: "#13826726", tension: 0.3, pointRadius: 0, fill: true },
                  { label: "Inscriptions", data: calendar.map((day) => byDay.get(day)?.registrations ?? 0), borderColor: palette[1], backgroundColor: palette[1], borderDash: [5, 4], tension: 0.3, pointRadius: 0 },
                  { label: "Admissions", data: calendar.map((day) => byDay.get(day)?.admissions ?? 0), borderColor: palette[2], backgroundColor: palette[2], borderDash: [5, 4], tension: 0.3, pointRadius: 0 },
                ],
              }}
              options={{ responsive: true, maintainAspectRatio: false, scales: { x: { ticks: { maxTicksLimit: 8 }, grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 } } }, plugins: { legend: { align: "start", labels: { usePointStyle: true, boxWidth: 8 } } } }} />
          </div> : <Empty>{loading ? "Chargement de l’activité…" : "Données indisponibles."}</Empty>}
        </Panel>

        <Panel title="Répartition par genre">
          {groups.length > 0 ? <>
            <div className="relative mx-auto h-48 max-w-60 sm:h-52">
              <Doughnut role="img" aria-label="Répartition des patients par genre"
                data={{ labels: groups.map((row) => row.gender && row.gender !== "UNKNOWN" ? hospitalValueLabel(row.gender, locale) : "Non renseigné"),
                  datasets: [{ data: groups.map((row) => row.count), backgroundColor: groups.map((_, index) => palette[index % palette.length]),
                    borderWidth: 0, borderRadius: 5, spacing: 5 }] }}
                options={{ responsive: true, maintainAspectRatio: false, cutout: "65%", plugins: { legend: { display: false } } }} />
              <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
                <strong className="text-xl tabular-nums">{numbers.format(report?.activePatients ?? 0)}</strong>
                <span className="text-xs text-muted-foreground">Patients</span>
              </div>
            </div>
            <ul className="mt-4 grid grid-cols-2 gap-2 text-xs">
              {groups.map((row, index) => <li key={row.gender ?? "missing"} className="flex items-center gap-2">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: palette[index % palette.length] }} />
                <span className="flex-1 text-muted-foreground">{row.gender && row.gender !== "UNKNOWN" ? hospitalValueLabel(row.gender, locale) : "Non renseigné"}</span>
                <strong className="tabular-nums">{numbers.format(row.count)}</strong>
              </li>)}
            </ul>
          </> : <Empty>{loading ? "Chargement de la répartition…" : report ? "Aucun patient enregistré." : "Données indisponibles."}</Empty>}
        </Panel>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)]">
        <Panel title="Tranches d’âge">
          {ages.length ? <div className="overflow-x-auto rounded-lg border border-border">
            <ResizableTable storageKey="patients-dashboard:age" minimumColumnWidth={70} className="w-full text-sm">
              <thead className="bg-muted/55 text-xs text-muted-foreground"><tr>
                <th scope="col" className="px-3 py-2.5 text-left font-medium">Âge</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Patients</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Part</th>
              </tr></thead>
              <tbody className="divide-y divide-border">{ages.map(({ age_group, count }) => (
                <tr key={age_group}><th scope="row" className="px-3 py-2.5 text-left font-medium">{ageLabels[age_group] ?? "Non renseigné"}</th>
                  <td className="px-3 py-2.5 text-right tabular-nums">{numbers.format(count)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{report?.activePatients ? `${numbers.format(count * 100 / report.activePatients)} %` : "—"}</td></tr>
              ))}</tbody>
            </ResizableTable>
          </div> : <Empty>{loading ? "Chargement des tranches d’âge…" : "Aucune donnée disponible."}</Empty>}
        </Panel>

        <Panel title="Patients les plus suivis" action={ranking.length > 1 && <select
          className="rounded-md border border-border bg-card px-2 py-1 text-xs" aria-label="Trier les patients affichés" value={sort}
          onChange={(event) => setSort(event.target.value as "visits" | "latest")}>
          <option value="visits">Nombre de consultations</option><option value="latest">Dernière consultation</option>
        </select>}>
          {ranking.length ? <div className="overflow-x-auto rounded-lg border border-border">
            <ResizableTable storageKey="patients-dashboard:visits" minimumColumnWidth={88} className="w-full min-w-[500px] text-sm">
              <thead className="bg-muted/55 text-xs text-muted-foreground"><tr>
                <th scope="col" className="px-3 py-2.5 text-left font-medium">Patient</th>
                <th scope="col" className="px-3 py-2.5 text-left font-medium">N° dossier</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Consultations</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Dernière consultation</th>
              </tr></thead>
              <tbody className="divide-y divide-border">{ranking.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="px-3 py-2.5 text-left font-medium">{canViewPatients
                    ? <Link className="inline-flex items-center gap-2 hover:underline" href={`/${locale}/hospital/patients/${row.id}`}>
                      <FolderOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden />{row.patientName}
                    </Link> : row.patientName}</th>
                  <td className="px-3 py-2.5 text-muted-foreground">{row.medicalRecordNumber}</td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{numbers.format(row.visits)}</td>
                  <td className="px-3 py-2.5 text-right text-muted-foreground"><time dateTime={row.lastVisitAt}>{dateTime.format(new Date(row.lastVisitAt))}</time></td>
                </tr>
              ))}</tbody>
            </ResizableTable>
          </div> : <Empty>{loading ? "Chargement des consultations…" : report ? "Aucun suivi à afficher sur cette période." : "Données indisponibles."}</Empty>}
        </Panel>
      </div>
    </div>
  );
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs sm:p-5">
    <header className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold tracking-tight">{title}</h2>{action}</header>
    {children}
  </section>;
}

function PatientMetric({ title, value, icon: Icon, tone, delta, detail }: {
  title: string; value?: number; icon: LucideIcon; tone: string; delta?: number; detail?: string;
}) {
  const Trend = (delta ?? 0) < 0 ? ArrowDownRight : ArrowUpRight;
  return <article className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs">
    <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
      <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${tone}`}><Icon className="size-4" aria-hidden /></span>{title}
    </h2>
    <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">{value === undefined ? "—" : numbers.format(value)}</p>
    {delta !== undefined ? <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <Trend className="size-3.5" aria-hidden /> <strong>{numbers.format(delta)} %</strong> · période précédente
    </p> : detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}
  </article>;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-muted/45 p-3 text-sm text-muted-foreground">{children}</p>;
}
