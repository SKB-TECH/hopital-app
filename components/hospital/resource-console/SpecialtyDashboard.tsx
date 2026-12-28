"use client";

import { useEffect, useState } from "react";
import { Activity, CalendarDays, ChevronLeft, ChevronRight, CircleCheck, CircleX, Plus, Stethoscope } from "lucide-react";
import { CategoryScale, Chart as ChartJS, LinearScale, LineElement, PointElement, Tooltip } from "chart.js";
import { Line } from "react-chartjs-2";
import { Button } from "@/components/ui/button";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Tooltip);

const statuses = [
  { key: "SCHEDULED", label: "Planifiés", icon: CalendarDays, color: "bg-indigo-600 text-white" },
  { key: "IN_PROGRESS", label: "En cours", icon: Activity, color: "bg-amber-600 text-white" },
  { key: "COMPLETED", label: "Terminés", icon: CircleCheck, color: "bg-teal-700 text-white" },
  { key: "CANCELLED", label: "Annulés", icon: CircleX, color: "bg-rose-600 text-white" },
];
const styles: Record<string, string> = {
  SCHEDULED: "bg-indigo-100 text-indigo-950 dark:bg-indigo-950 dark:text-indigo-100",
  IN_PROGRESS: "bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100",
  COMPLETED: "bg-teal-100 text-teal-950 dark:bg-teal-950 dark:text-teal-100",
  CANCELLED: "bg-rose-100 text-rose-950 dark:bg-rose-950 dark:text-rose-100",
};

type Encounter = { id: string; patientId: string; patientName: string; title: string; scheduledAt: string; status: string };
type EncounterPage = { data: Encounter[]; meta: { pages: number } };

function dayAt(date: Date, offset: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, 12);
}

const dateLabel = new Intl.DateTimeFormat("fr", { day: "numeric", month: "short" });
const dayLabel = new Intl.DateTimeFormat("fr", { weekday: "short" });
const timeLabel = new Intl.DateTimeFormat("fr", { hour: "2-digit", minute: "2-digit" });

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function initials(value: string) {
  return value.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

export function SpecialtyDashboard({ title, endpoint, accountName, counts, activeStatus, refreshKey, onFilter, onCreate, onOpen }: {
  title: string;
  endpoint: string;
  accountName: string;
  counts?: Record<string, number>;
  activeStatus: string;
  refreshKey: number;
  onFilter: (status: string) => void;
  onCreate?: () => void;
  onOpen: (row: Encounter) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [dayIndex, setDayIndex] = useState<number>();
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<{ week: Encounter[]; latest: Encounter[] }>();
  const [error, setError] = useState("");
  const today = new Date();
  const start = dayAt(today, -((today.getDay() + 6) % 7) + offset * 7);
  const days = Array.from({ length: 7 }, (_, index) => dayAt(start, index));
  const weekStart = dateKey(start);
  const weekEnd = dateKey(days[6]);
  const from = dateKey(dayAt(start, -1));
  const to = dateKey(dayAt(days[6], 1));

  useEffect(() => {
    const request = new AbortController();
    setData(undefined);
    setError("");
    async function loadWeek() {
      const entries: Encounter[] = [];
      for (let page = 1; !request.signal.aborted; page += 1) {
        const response = await api.get<EncounterPage>(endpoint, { params: { from, to, page, limit: 100 }, signal: request.signal });
        entries.push(...response.data.data);
        if (page >= response.data.meta.pages) break;
      }
      return entries.filter((row) => {
        const day = dateKey(new Date(row.scheduledAt));
        return day >= weekStart && day <= weekEnd;
      });
    }
    Promise.all([
      loadWeek(),
      api.get<EncounterPage>(endpoint, { params: { page: 1, limit: 4 }, signal: request.signal }),
    ]).then(([week, recent]) => {
      if (!request.signal.aborted) setData({ week, latest: recent.data.data });
    }).catch((failure) => {
      if (!request.signal.aborted) setError(userErrorMessage(failure));
    });
    return () => request.abort();
  }, [endpoint, from, to, weekStart, weekEnd, revision, refreshKey]);

  const grouped = days.map((day) => (data?.week ?? []).filter((row) => dateKey(new Date(row.scheduledAt)) === dateKey(day))
    .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt)));
  const volumes = grouped.map((rows) => new Set(rows.filter((row) => row.status !== "CANCELLED").map((row) => row.patientId)).size);

  function showList(status = "") {
    onFilter(status);
    document.getElementById("specialty-encounter-list")?.scrollIntoView({ block: "start" });
  }

  function changeWeek(direction: number) {
    setDayIndex(undefined);
    setOffset((current) => current + direction);
  }

  return (
    <section className="grid gap-5 rounded-2xl border border-border bg-indigo-50/70 p-4 sm:p-6 xl:grid-cols-[minmax(0,2.1fr)_minmax(290px,1fr)] dark:bg-indigo-950/30" aria-label={`Tableau de bord · ${title}`}>
      <div className="min-w-0 space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{today.toLocaleDateString("fr", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => showList()}>Historique des suivis</Button>
            {onCreate && <Button type="button" onClick={onCreate}><Plus className="size-4" /> Nouveau suivi</Button>}
          </div>
        </header>

        <div className="relative isolate flex min-h-36 items-center gap-4 overflow-hidden rounded-2xl bg-indigo-700 px-5 py-6 text-white sm:gap-6 sm:px-7">
          <div className="grid size-16 shrink-0 place-items-center rounded-2xl bg-white/15 sm:size-20"><Stethoscope className="size-9 sm:size-11" aria-hidden /></div>
          <div className="min-w-0">
            <h2 className="break-words text-xl font-semibold sm:text-2xl">{accountName ? `Bonjour, ${accountName}` : "Suivi des patients"}</h2>
            {accountName && <p className="mt-1 text-sm text-indigo-100">Suivi des patients en {title.toLocaleLowerCase("fr")}</p>}
          </div>
          <div aria-hidden className="pointer-events-none absolute -bottom-20 -right-14 -z-10 size-56 rounded-full border-[28px] border-white/10" />
        </div>

        <div>
          <h2 className="mb-3 text-base font-semibold">Suivis par statut</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {statuses.map(({ key, label, icon: Icon, color }) => (
              <button key={key} type="button" aria-pressed={activeStatus === key} onClick={() => showList(key)}
                className="flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-3.5 text-left hover:border-primary/60 aria-pressed:border-primary">
                <span className={`grid size-9 place-items-center rounded-lg ${color}`}><Icon className="size-4" aria-hidden /></span>
                <span className="text-sm font-medium text-muted-foreground">{label}</span>
                <strong className="text-xl tabular-nums">{counts ? counts[key] ?? 0 : "—"}</strong>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 sm:p-4">
          <div className="mb-4 flex items-center justify-between gap-2">
            <Button type="button" size="icon" variant="ghost" aria-label="Semaine précédente" onClick={() => changeWeek(-1)}><ChevronLeft className="size-4" /></Button>
            <h2 className="text-center text-sm font-semibold sm:text-base">Calendrier · {dateLabel.format(days[0])} – {dateLabel.format(days[6])}</h2>
            <Button type="button" size="icon" variant="ghost" aria-label="Semaine suivante" onClick={() => changeWeek(1)}><ChevronRight className="size-4" /></Button>
          </div>
          {error ? <div role="alert" className="flex flex-wrap items-center gap-2 p-2 text-sm text-destructive">
            {error}<Button type="button" size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>Réessayer</Button>
          </div> : !data ? <p className="p-2 text-sm text-muted-foreground" role="status">Chargement du calendrier…</p> : <>
            <div className="grid grid-cols-7 gap-1">
              {days.map((day, index) => (
                <button key={dateKey(day)} type="button" aria-pressed={dayIndex === index}
                  className={`flex min-w-0 flex-col items-center gap-1 rounded-lg px-1 py-2 text-sm hover:bg-muted aria-pressed:bg-indigo-100 aria-pressed:text-indigo-950 ${dateKey(day) === dateKey(today) ? "font-bold text-indigo-700 dark:text-indigo-300" : ""}`}
                  onClick={() => setDayIndex(dayIndex === index ? undefined : index)}>
                  <span className="text-xs">{dayLabel.format(day)}</span><span>{day.getDate()}</span>
                  <span className="text-xs text-muted-foreground">{grouped[index].length}</span>
                </button>
              ))}
            </div>
            <div className="mt-3 grid max-h-52 gap-2 overflow-y-auto sm:grid-cols-2">
              {(dayIndex === undefined ? grouped.flat() : grouped[dayIndex]).map((row) => (
                <button type="button" key={row.id} onClick={() => onOpen(row)}
                  className={`min-w-0 rounded-lg p-2.5 text-left text-xs hover:brightness-95 ${styles[row.status] ?? "bg-muted"}`}>
                  <span className="block truncate font-semibold">{row.title}</span>
                  <span className="block truncate">{dateLabel.format(new Date(row.scheduledAt))} · {timeLabel.format(new Date(row.scheduledAt))} · {row.patientName}</span>
                </button>
              ))}
            </div>
            {(dayIndex === undefined ? data.week.length === 0 : grouped[dayIndex].length === 0) &&
              <p className="py-3 text-center text-sm text-muted-foreground">Aucun suivi pour cette période.</p>}
          </>}
        </div>
      </div>

      <aside className="space-y-6 rounded-xl border border-border bg-card p-4 sm:p-5">
        {accountName && <section>
          <h2 className="text-base font-semibold">Mon profil</h2>
          <div className="mt-4 flex flex-col items-center gap-2 py-2 text-center">
            <span aria-hidden className="grid size-20 place-items-center rounded-full bg-indigo-100 text-xl font-semibold text-indigo-800 ring-2 ring-indigo-300 ring-offset-4 ring-offset-card dark:bg-indigo-950 dark:text-indigo-200">{initials(accountName)}</span>
            <p className="mt-2 font-semibold">{accountName}</p>
          </div>
        </section>}
        <section>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Derniers suivis</h2>
            <Button type="button" size="sm" variant="ghost" onClick={() => showList()}>Voir tout</Button>
          </div>
          {data?.latest.map((row) => <button key={row.id} type="button" onClick={() => onOpen(row)}
            className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-muted">
            <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">{initials(row.patientName ?? "")}</span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{row.patientName || row.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{dateLabel.format(new Date(row.scheduledAt))} · {row.title}</span>
            </span>
          </button>)}
          {data?.latest.length === 0 && <p className="text-sm text-muted-foreground">Aucun suivi enregistré.</p>}
        </section>
        <section>
          <h2 className="mb-3 text-base font-semibold">Patients dans la semaine</h2>
          {data && <div className="rounded-xl bg-indigo-700 px-3 py-4 text-white">
            <div className="h-40">
              <Line aria-label={days.map((day, index) => `${dateLabel.format(day)} : ${volumes[index]}`).join(", ")} role="img"
                data={{ labels: days.map((day) => dayLabel.format(day)), datasets: [{ label: "Patients", data: volumes, borderColor: "#fda4af", backgroundColor: "#fda4af", pointRadius: 3, tension: 0.3 }] }}
                options={{ responsive: true, maintainAspectRatio: false, scales: { x: { ticks: { color: "#fff" }, grid: { display: false } }, y: { beginAtZero: true, ticks: { color: "#fff", precision: 0 }, grid: { color: "#ffffff22" } } } }} />
            </div>
          </div>}
        </section>
      </aside>
    </section>
  );
}
