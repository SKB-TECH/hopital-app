import { hospitalBooleanLabel } from "@/shared/config/hospital-i18n";
import { ResizableTable } from "@/components/ui/resizable-table";

const dayColors = [
  "border-indigo-500 bg-indigo-100 text-indigo-950 dark:bg-indigo-950 dark:text-indigo-100",
  "border-sky-500 bg-sky-100 text-sky-950 dark:bg-sky-950 dark:text-sky-100",
  "border-orange-500 bg-orange-100 text-orange-950 dark:bg-orange-950 dark:text-orange-100",
  "border-amber-500 bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100",
  "border-emerald-500 bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100",
  "border-violet-500 bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-100",
  "border-slate-500 bg-slate-100 text-slate-950 dark:bg-slate-800 dark:text-slate-100",
];

type ScheduleRow = {
  id: string;
  facilityName?: string;
  serviceName?: string;
  employeeName?: string;
  practitionerName?: string;
  weekday?: number;
  status?: string;
  active?: boolean;
  startTime?: string;
  endTime?: string;
  startsAt?: string;
  endsAt?: string;
};

export function StaffScheduleBoard({ rows, locale, loading, onOpen }: {
  rows: ScheduleRow[];
  locale: string;
  loading: boolean;
  onOpen: (row: ScheduleRow) => void;
}) {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
  const groups = new Map<string, ScheduleRow[][]>();

  for (const row of rows) {
    const start = new Date(row.startsAt ?? "");
    const day = row.weekday != null ? Number(row.weekday) - 1 : (start.getDay() + 6) % 7;
    if (!Number.isInteger(day) || day < 0 || day > 6) continue;
    const group = [row.facilityName || "Tous sites", row.serviceName].filter(Boolean).join(" · ");
    const columns = groups.get(group) ?? Array.from({ length: 7 }, () => []);
    columns[day].push(row);
    groups.set(group, columns);
  }

  if (loading) return <p role="status" className="p-5 text-sm text-muted-foreground">Chargement des horaires…</p>;
  if (!groups.size) return <p className="p-5 text-sm text-muted-foreground">Aucun horaire à afficher.</p>;

  return (
    <div className="overflow-x-auto p-4">
      <ResizableTable storageKey="staff-schedule" className="w-full min-w-[1050px] border-separate border-spacing-2 text-left">
        <thead>
          <tr>
            <th scope="col" className="px-3 text-sm text-muted-foreground">Site / service</th>
            {dayColors.map((color, day) => (
              <th key={color} scope="col" className={`rounded-md border-t-4 p-3 text-sm capitalize ${color}`}>
                {weekday.format(new Date(Date.UTC(2024, 0, day + 1)))}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...groups].map(([group, columns]) => (
            <tr key={group}>
              <th scope="row" className="rounded-md bg-muted px-3 py-4 align-top text-sm font-semibold">{group}</th>
              {columns.map((entries, day) => (
                <td key={day} className="rounded-md border border-border p-1.5 align-top">
                  {entries.map((row) => {
                    const start = new Date(row.startsAt ?? "");
                    const end = new Date(row.endsAt ?? "");
                    const range = row.startTime && row.endTime
                      ? `${row.startTime.slice(0, 5)} – ${row.endTime.slice(0, 5)}`
                      : Number.isFinite(start.getTime()) && Number.isFinite(end.getTime())
                        ? `${date.format(start)} · ${time.format(start)} – ${start.toDateString() !== end.toDateString() ? `${date.format(end)} · ` : ""}${time.format(end)}`
                        : "";
                    const status = row.status === "VALIDATED" ? "Validée"
                      : row.status === "PROVISIONAL" ? "Provisoire"
                      : row.status === "CANCELLED" ? "Annulée"
                      : typeof row.active === "boolean" ? hospitalBooleanLabel(row.active, "active", locale) : "";
                    return (
                      <button key={row.id} type="button" onClick={() => onOpen(row)}
                        className={`mb-1.5 block w-full break-words rounded-md border-l-4 p-2 text-left last:mb-0 hover:underline focus-visible:ring-2 focus-visible:ring-ring ${dayColors[day]}`}>
                        <span className="block text-sm font-semibold">{row.employeeName || row.practitionerName || "Personnel"}</span>
                        <span className="mt-0.5 block text-xs">{range}</span>
                        {status && <span className="mt-1 block text-xs font-medium">{status}</span>}
                      </button>
                    );
                  })}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </ResizableTable>
    </div>
  );
}
