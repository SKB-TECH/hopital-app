"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Baby, ClipboardCheck, RefreshCcw, Ruler, Stethoscope, Syringe } from "lucide-react";
import { BarElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, Tooltip } from "chart.js";
import { Bar } from "react-chartjs-2";
import { Button } from "@/components/ui/button";
import { ResizableTable } from "@/components/ui/resizable-table";
import { StatusIndicator } from "@/components/ui/status-indicator";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";

ChartJS.register(BarElement, CategoryScale, Legend, LinearScale, Tooltip);

type PatientRow = { id: string; patientId: string; patientName: string; medicalRecordNumber: string };
type PediatricReport = {
  pediatricPatients: number;
  triageLast24h: number;
  vaccinationsThisMonth: number;
  growthRecordsThisMonth: number;
  criticalTriageLast24h: number;
  blockedPrescriptions: number;
  pendingConsents: number;
  malnutritionAlerts: number;
  recentTriage: (PatientRow & { triageLevel: number; assessedAt: string; status: string })[];
  recentVaccinations: (PatientRow & { vaccineName: string; doseNumber: number; administeredAt: string })[];
  recentGrowth: (PatientRow & { weightKg: string | null; heightCm: string | null; measuredAt: string })[];
  activity: { day: string; triage: number; vaccines: number; growth: number }[];
};

const resourceLabels = {
  profiles: "Dossiers pédiatriques", triage: "Triage", vaccinations: "Vaccinations", growth: "Croissance",
  prescriptions: "Prescriptions", consents: "Consentements",
};
type Resource = keyof typeof resourceLabels;
const count = new Intl.NumberFormat("fr", { maximumFractionDigits: 2 });
const shortDate = new Intl.DateTimeFormat("fr", { day: "numeric", month: "short", timeZone: "UTC" });
const dateTime = new Intl.DateTimeFormat("fr", { dateStyle: "medium", timeStyle: "short" });
const amount = (value: string | null, unit: string) => value !== null ? `${count.format(Number(value))} ${unit}` : "Non renseigné";

export function PediatricsDashboard({ data, loading, locale, resources, canViewPatient, onRefresh }: {
  data?: PediatricReport;
  loading: boolean;
  locale: string;
  resources: string[];
  canViewPatient: boolean;
  onRefresh: () => void;
}) {
  const report = Array.isArray(data?.activity) ? data : undefined;
  const enabled = (key: Resource) => resources.includes(key);
  const resourceUrl = (key: Resource) => `/${locale}/hospital/pediatrics?resource=${key}`;
  const action = (key: Resource, label: string) => enabled(key) ? <Link href={resourceUrl(key)}
    className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted">
    {label}<ArrowRight className="size-3.5" aria-hidden />
  </Link> : undefined;
  const patient = (row: PatientRow) => (
    <div className="min-w-0">
      {canViewPatient ? <Link href={`/${locale}/hospital/patients/${row.patientId}`} className="font-semibold hover:underline">{row.patientName}</Link>
        : <span className="font-semibold">{row.patientName}</span>}
      <p className="mt-0.5 text-xs text-muted-foreground">{row.medicalRecordNumber}</p>
    </div>
  );
  const metrics = [
    { label: "Enfants suivis", value: report?.pediatricPatients, icon: Baby, resource: "profiles", tone: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200" },
    { label: "Évaluations au triage", value: report?.triageLast24h, icon: Stethoscope, period: "Dernières 24 h", resource: "triage", tone: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200" },
    { label: "Doses administrées", value: report?.vaccinationsThisMonth, icon: Syringe, period: "Ce mois-ci", resource: "vaccinations", tone: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200" },
    { label: "Mesures de croissance", value: report?.growthRecordsThisMonth, icon: Ruler, period: "Ce mois-ci", resource: "growth", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200" },
  ] as const;
  const priorities = [
    { label: "Triages critiques sur 24 h", value: report?.criticalTriageLast24h, resource: "triage", urgent: true },
    { label: "Prescriptions bloquées", value: report?.blockedPrescriptions, resource: "prescriptions", urgent: true },
    { label: "Consentements à signer", value: report?.pendingConsents, resource: "consents" },
    { label: "Mesures avec alerte ce mois-ci", value: report?.malnutritionAlerts, resource: "growth" },
  ] as const;
  const activity = report?.activity ?? [];
  const active = activity.some(({ triage, vaccines, growth }) => triage > 0 || vaccines > 0 || growth > 0);
  const empty = (text: string) => <p className="rounded-lg bg-muted/35 px-3 py-3 text-sm text-muted-foreground">
    {loading ? "Chargement…" : report ? text : "Données indisponibles."}
  </p>;

  return <div className="min-w-0 space-y-4" aria-busy={loading}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-semibold tracking-tight">Tableau de bord pédiatrie</h1>
      <Button type="button" variant="outline" size="icon" onClick={onRefresh} disabled={loading} aria-label="Actualiser le tableau de bord pédiatrie">
        <RefreshCcw className="size-4" />
      </Button>
    </header>

    <section aria-label="Indicateurs de pédiatrie" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map(({ label, value, icon: Icon, tone, resource, ...rest }) => {
        const content = <>
          <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${tone}`}><Icon className="size-4" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
            <p className="mt-1 text-2xl font-semibold leading-none tracking-tight tabular-nums">{value === undefined ? "—" : count.format(value)}</p>
            {"period" in rest && <p className="mt-1 text-xs text-muted-foreground">{rest.period}</p>}
          </div>
        </>;
        const style = "flex min-h-24 min-w-0 items-start gap-3 rounded-xl border border-border bg-card p-4 shadow-xs";
        return enabled(resource)
          ? <Link key={resource} href={resourceUrl(resource)} className={`${style} transition-colors hover:border-primary/60`}>{content}
            <ArrowRight aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground" /></Link>
          : <article key={resource} className={style}>{content}</article>;
      })}
    </section>

    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
      <Panel title="Activité pédiatrique" detail="14 derniers jours">
        {active ? <div className="h-48 sm:h-56">
          <Bar role="img" aria-label="Évaluations, doses et mesures de croissance par jour" data={{
            labels: activity.map(({ day }) => shortDate.format(new Date(`${day}T00:00:00Z`))),
            datasets: [
              { label: "Triage", data: activity.map((row) => row.triage), backgroundColor: "#8066cf", borderRadius: 3 },
              { label: "Vaccinations", data: activity.map((row) => row.vaccines), backgroundColor: "#168572", borderRadius: 3 },
              { label: "Croissance", data: activity.map((row) => row.growth), backgroundColor: "#dc8c3a", borderRadius: 3 },
            ],
          }} options={{
            maintainAspectRatio: false, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { beginAtZero: true, ticks: { precision: 0 } } },
            plugins: { legend: { align: "start", labels: { usePointStyle: true, boxWidth: 8 } } },
          }} />
        </div> : empty("Aucun acte enregistré sur les 14 derniers jours.")}
        <div className="mt-4 border-t border-border pt-3">
          <div className="mb-2 flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Dernières évaluations au triage</h3>{action("triage", "Ouvrir le triage")}</div>
          {enabled("triage") && report?.recentTriage.length ? <ul className="divide-y divide-border">
            {report.recentTriage.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              {patient(row)}
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <time dateTime={row.assessedAt}>{dateTime.format(new Date(row.assessedAt))}</time>
                <span>Niveau {row.triageLevel}</span>
                <StatusIndicator value={row.status}>{hospitalValueLabel(row.status, locale)}</StatusIndicator>
              </div>
            </li>)}
          </ul> : empty(enabled("triage") ? "Aucune évaluation à afficher." : "Accès au triage requis pour voir les évaluations.")}
        </div>
      </Panel>

      <Panel title="À traiter" icon={<ClipboardCheck className="size-4 text-muted-foreground" aria-hidden />}>
        <ul className="divide-y divide-border">
          {priorities.map(({ label, value, resource, ...rest }) => {
            const urgent = "urgent" in rest && rest.urgent;
            const outstanding = value !== undefined && value > 0;
            const line = <><span className="min-w-0 flex-1">{label}</span>
              <strong className={`rounded-md px-2 py-1 text-xs tabular-nums ${outstanding ? urgent ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200" : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200" : "bg-muted text-muted-foreground"}`}>
                {value === undefined ? "—" : count.format(value)}
              </strong>{enabled(resource) && <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />}</>;
            const style = "flex min-w-0 items-center gap-2 rounded-md px-1 py-2.5 text-sm";
            return <li key={resource}>{enabled(resource) ? <Link href={resourceUrl(resource)} className={`${style} hover:bg-muted/60`}>{line}</Link> :
              <div className={style}>{line}</div>}</li>;
          })}
        </ul>
      </Panel>
    </div>

    <div className="grid gap-4 xl:grid-cols-2">
      {enabled("vaccinations") && <Panel title="Dernières vaccinations" action={action("vaccinations", "Voir les vaccinations")}>
        {report?.recentVaccinations.length ? <DataTable id="pediatrics-recent-vaccines" headings={["Patient", "Vaccin", "Dose", "Administré le"]}>
          {report.recentVaccinations.map((row) => <tr key={row.id}><td className="p-3">{patient(row)}</td>
            <td className="p-3">{row.vaccineName}</td><td className="p-3 tabular-nums">{row.doseNumber}</td>
            <td className="p-3"><time dateTime={row.administeredAt}>{dateTime.format(new Date(row.administeredAt))}</time></td></tr>)}
        </DataTable> : empty("Aucune vaccination enregistrée.")}
      </Panel>}
      {enabled("growth") && <Panel title="Dernières mesures de croissance" action={action("growth", "Voir la croissance")}>
        {report?.recentGrowth.length ? <DataTable id="pediatrics-recent-growth" headings={["Patient", "Poids", "Taille", "Mesuré le"]}>
          {report.recentGrowth.map((row) => <tr key={row.id}><td className="p-3">{patient(row)}</td>
            <td className="p-3 tabular-nums">{amount(row.weightKg, "kg")}</td><td className="p-3 tabular-nums">{amount(row.heightCm, "cm")}</td>
            <td className="p-3"><time dateTime={row.measuredAt}>{dateTime.format(new Date(row.measuredAt))}</time></td></tr>)}
        </DataTable> : empty("Aucune mesure de croissance enregistrée.")}
      </Panel>}
    </div>
  </div>;
}

function Panel({ title, detail, icon, action, children }: { title: string; detail?: string; icon?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs sm:p-5">
    <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 font-semibold tracking-tight">{icon}{title}</h2>
      {detail && <span className="text-xs text-muted-foreground">{detail}</span>}{action}
    </header>
    {children}
  </section>;
}

function DataTable({ id, headings, children }: { id: string; headings: string[]; children: ReactNode }) {
  return <div className="overflow-x-auto rounded-lg border border-border">
    <ResizableTable storageKey={id} className="w-full min-w-[430px] text-left text-sm">
      <thead className="border-b border-border bg-muted/55 text-xs text-muted-foreground">
        <tr>{headings.map((label) => <th key={label} scope="col" className="p-3 font-medium">{label}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-border">{children}</tbody>
    </ResizableTable>
  </div>;
}
