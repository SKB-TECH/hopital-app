import type { ReactNode } from "react";
import {
  Activity, BedDouble, CircleAlert, FlaskConical, HeartPulse, Pill, Receipt, Stethoscope, Users, Wallet,
  type LucideIcon,
} from "lucide-react";

type Amount = { currency: string; amount: string };

export type HospitalOverview = {
  overview: { patients: number; currentAdmissions: number; openConsultations: number };
  patientFlow: { newPatientsToday: number; arrivalsToday: number; consultationsToday: number; admissionsToday: number; dischargesToday: number; emergencyWaiting: number };
  workforce: { activeEmployees: number; attendanceRate: number };
  bedOccupancy: { totalBeds: number; occupiedBeds: number; availableBeds: number; occupancyRate: number };
  diagnostics: { labPending: number; labCritical: number; imagingPending: number };
  pharmacyStock: { lowStock: number; outOfStock: number; expiredBatches: number; expiringSoon: number };
  finance: { revenueToday: Amount[]; revenueThisMonth: Amount[]; outstandingAmount: Amount[]; outstandingInvoices: number; chargesNotInvoiced: number };
  alerts: { criticalLabResults: number; lowStockItems: number; emergencyBloodRequests: number; unpaidInvoices: number; pendingLeaveApprovals: number };
  revenueByModule: { source_type: string; currency: string; total: string }[];
  serviceUtilization: { serviceCode: string; label?: string; description: string; acts: number }[];
};

const format = new Intl.NumberFormat("fr", { maximumFractionDigits: 2 });
const count = (value: number) => format.format(value);
const money = (value: Amount[]) => value.map(({ amount, currency }) => `${format.format(Number(amount))} ${currency}`).join(" · ") || "Aucun montant";
const tones = {
  blue: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  violet: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  amber: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200",
  red: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200",
};
type Tone = keyof typeof tones;
const sources: Record<string, string> = {
  ADMISSION: "Hospitalisation", ADMISSION_NIGHT: "Nuitées d’hospitalisation", CONSULTATION: "Consultations",
  IMAGING_ORDER: "Imagerie", LAB_ORDER: "Laboratoire", SURGERY: "Chirurgie", TRANSFUSION: "Transfusions",
  NURSING_CARE: "Soins infirmiers", NURSING_TASK: "Soins infirmiers", DISPENSATION: "Pharmacie",
  EMERGENCY_VISIT: "Urgences", SERVICE_REQUEST: "Demandes de prestation", APPOINTMENT: "Rendez-vous",
};
const sourceName = (key: string) => sources[key] ?? key.replaceAll("_", " ").toLocaleLowerCase("fr").replace(/^./, (letter) => letter.toLocaleUpperCase("fr"));

export function OverviewOperations({ data }: { data: HospitalOverview }) {
  const { overview, patientFlow, workforce, bedOccupancy: beds, diagnostics, pharmacyStock, finance, alerts } = data;
  const indicators: { label: string; value: string | number; detail: string; icon: LucideIcon; tone: Tone }[] = [
    { label: "Patients", value: overview.patients, detail: `${count(patientFlow.newPatientsToday)} nouveaux aujourd’hui`, icon: Users, tone: "blue" },
    { label: "Admissions actives", value: overview.currentAdmissions, detail: `${count(beds.occupancyRate)} % d’occupation`, icon: BedDouble, tone: "violet" },
    { label: "Consultations ouvertes", value: overview.openConsultations, detail: `${count(patientFlow.consultationsToday)} consultations aujourd’hui`, icon: Stethoscope, tone: "green" },
    { label: "Recettes du mois", value: money(finance.revenueThisMonth), detail: `${money(finance.revenueToday)} aujourd’hui`, icon: Wallet, tone: "amber" },
    { label: "Factures impayées", value: finance.outstandingInvoices, detail: money(finance.outstandingAmount), icon: Receipt, tone: "red" },
    { label: "Employés actifs", value: workforce.activeEmployees, detail: `${count(workforce.attendanceRate)} % présents aujourd’hui`, icon: Users, tone: "blue" },
    { label: "Lits disponibles", value: beds.availableBeds, detail: `${count(beds.totalBeds)} lits au total`, icon: BedDouble, tone: "violet" },
    { label: "Examens labo en attente", value: diagnostics.labPending, detail: `${count(diagnostics.labCritical)} résultats critiques`, icon: FlaskConical, tone: "amber" },
  ];
  const flows = [
    { label: "Arrivées", value: patientFlow.arrivalsToday },
    { label: "Consultations", value: patientFlow.consultationsToday },
    { label: "Admissions", value: patientFlow.admissionsToday },
    { label: "Sorties", value: patientFlow.dischargesToday },
    { label: "Urgences en attente", value: patientFlow.emergencyWaiting },
  ];
  const alertRows = [
    { label: "Résultats labo critiques", value: alerts.criticalLabResults, urgent: true },
    { label: "Articles sous le seuil de stock", value: alerts.lowStockItems },
    { label: "Demandes de sang urgentes", value: alerts.emergencyBloodRequests, urgent: true },
    { label: "Factures impayées", value: alerts.unpaidInvoices },
    { label: "Congés à approuver", value: alerts.pendingLeaveApprovals },
  ];
  const occupancy = Math.max(0, Math.min(100, beds.occupancyRate));
  const currencies = [...new Set(data.revenueByModule.map((row) => row.currency))].sort();

  return (
    <section id="suivi-hospitalier" aria-labelledby="operations-title" className="scroll-mt-24 space-y-4">
      <h2 id="operations-title" className="text-xl font-semibold tracking-tight">Suivi hospitalier</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {indicators.map(({ label, value, detail, icon, tone }) => <article key={label} className="min-w-0 rounded-2xl border border-border bg-card p-4 shadow-xs">
          <div className="mb-2 flex items-center gap-2"><TileIcon icon={icon} tone={tone} /><h3 className="text-sm font-medium">{label}</h3></div>
          <p className="break-words text-xl font-semibold tabular-nums">{typeof value === "number" ? count(value) : value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
        </article>)}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Block title="Flux des patients aujourd’hui" icon={Activity} tone="blue">
          <Bars rows={flows} />
        </Block>
        <Block title="Occupation des lits" icon={BedDouble} tone="violet">
          <div className="grid items-center gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
            <div className="relative mx-auto grid size-28 place-items-center rounded-full"
              style={{ background: `conic-gradient(var(--primary) ${occupancy}%, var(--muted) ${occupancy}%)` }}>
              <div className="grid size-23 place-items-center rounded-full bg-card text-center text-xl font-bold tabular-nums">{count(occupancy)} %</div>
            </div>
            <dl className="grid grid-cols-3 gap-2 text-center">
              {[["Total", beds.totalBeds], ["Occupés", beds.occupiedBeds], ["Disponibles", beds.availableBeds]].map(([label, value]) =>
                <div className="rounded-lg bg-muted/50 p-2" key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold tabular-nums">{count(Number(value))}</dd></div>)}
            </dl>
          </div>
        </Block>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Block title="Alertes opérationnelles" icon={CircleAlert} tone="red">
          <dl className="divide-y divide-border">
            {alertRows.map(({ label, value, urgent }) => <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0" key={label}>
              <dt className="text-sm">{label}</dt>
              <dd className={`rounded-md px-2 py-1 text-sm font-semibold tabular-nums ${tones[value > 0 ? urgent ? "red" : "amber" : "green"]}`}>{count(value)}</dd>
            </div>)}
          </dl>
        </Block>

        <Block title="Finance" icon={Wallet} tone="amber">
          <Details rows={[
            ["Recettes aujourd’hui", money(finance.revenueToday)],
            ["Recettes ce mois-ci", money(finance.revenueThisMonth)],
            ["Impayés", money(finance.outstandingAmount)],
            ["Charges à facturer", count(finance.chargesNotInvoiced)],
          ]} />
        </Block>

        <Block title="Diagnostics et stock" icon={Pill} tone="green">
          <Details rows={[
            ["Labo en attente", count(diagnostics.labPending)],
            ["Imagerie en attente", count(diagnostics.imagingPending)],
            ["Articles sous le seuil de stock", count(pharmacyStock.lowStock)],
            ["Articles en rupture", count(pharmacyStock.outOfStock)],
            ["Lots expirés", count(pharmacyStock.expiredBatches)],
            ["Lots proches de l’expiration", count(pharmacyStock.expiringSoon)],
          ]} />
        </Block>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Block title="Actes facturables par module" icon={Receipt} tone="blue" subtitle="Montants du mois par devise">
          {currencies.length ? <div className="space-y-4">
            {currencies.map((currency) => <div key={currency}>
              <h4 className="mb-2 text-xs font-semibold text-muted-foreground">{currency}</h4>
              <Bars rows={data.revenueByModule.filter((row) => row.currency === currency).slice(0, 8)
                .map((row) => ({ key: row.source_type, label: sourceName(row.source_type), value: Number(row.total), display: `${count(Number(row.total))} ${currency}` }))} />
            </div>)}
          </div> : <Empty />}
        </Block>

        <Block title="Utilisation des prestations" icon={HeartPulse} tone="violet" subtitle="Prestations les plus utilisées ce mois-ci">
          {data.serviceUtilization.length ? <Bars rows={data.serviceUtilization.slice(0, 8).map((row, index) => ({
            key: `${row.serviceCode}-${index}`, label: row.label || row.description, value: row.acts,
          }))} /> : <Empty />}
        </Block>
      </div>
    </section>
  );
}

function TileIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: Tone }) {
  return <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${tones[tone]}`}><Icon className="size-4" aria-hidden /></span>;
}

function Block({ title, subtitle, icon, tone, children }: {
  title: string; subtitle?: string; icon: LucideIcon; tone: Tone; children: ReactNode;
}) {
  return <section className="min-w-0 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
    <header className="mb-4 flex items-center gap-3 border-b border-border/70 pb-3"><TileIcon icon={icon} tone={tone} />
      <div><h3 className="font-semibold">{title}</h3>{subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}</div>
    </header>
    {children}
  </section>;
}

function Details({ rows }: { rows: [string, string][] }) {
  return <dl className="divide-y divide-border">
    {rows.map(([label, value]) => <div className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0" key={label}>
      <dt className="text-sm text-muted-foreground">{label}</dt><dd className="max-w-[60%] break-words text-right text-sm font-semibold tabular-nums">{value}</dd>
    </div>)}
  </dl>;
}

function Bars({ rows }: { rows: { key?: string; label: string; value: number; display?: string }[] }) {
  const max = Math.max(1, ...rows.map(({ value }) => Math.abs(value)));
  return <ul className="space-y-2.5">
    {rows.map(({ key, label, value, display }) => <li key={key ?? label} className="space-y-1">
      <div className="flex items-start justify-between gap-3 text-sm">
        <span className="min-w-0 break-words">{label}</span><span className="shrink-0 font-semibold tabular-nums">{display ?? count(value)}</span>
      </div>
      <div aria-hidden className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full ${value < 0 ? "bg-rose-500" : "bg-primary/75"}`} style={{ width: `${Math.abs(value) / max * 100}%` }} />
      </div>
    </li>)}
  </ul>;
}

function Empty() {
  return <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">Aucune donnée pour ce mois.</p>;
}
