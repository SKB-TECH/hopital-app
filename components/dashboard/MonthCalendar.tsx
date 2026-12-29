import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

const weekday = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const dateShort = new Intl.DateTimeFormat("fr", { day: "numeric", month: "short", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("fr", { month: "long", year: "numeric", timeZone: "UTC" });
const iso = (date: Date) => date.toISOString().slice(0, 10);
const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const addDays = (day: string, delta: number) => iso(new Date(dateOf(day).getTime() + delta * 86400000));

export function MonthCalendar({ selected, totals, onSelect }: { selected: string; totals: { day: string; total: number }[]; onSelect: (day: string) => void }) {
  const selectedDate = dateOf(selected);
  const year = selectedDate.getUTCFullYear();
  const month = selectedDate.getUTCMonth();
  const first = new Date(Date.UTC(year, month, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const size = Math.ceil((lead + days) / 7) * 7;
  const counts = new Map(totals.map(({ day, total }) => [day, total]));
  return <div className="min-w-0">
    <div className="mb-2 flex items-center justify-between gap-1">
      <Button type="button" size="icon" variant="ghost" aria-label="Mois précédent" onClick={() => onSelect(iso(new Date(Date.UTC(year, month - 1, 1))))}><ChevronLeft className="size-4" /></Button>
      <span className="text-sm font-semibold capitalize">{monthName.format(first)}</span>
      <Button type="button" size="icon" variant="ghost" aria-label="Mois suivant" onClick={() => onSelect(iso(new Date(Date.UTC(year, month + 1, 1))))}><ChevronRight className="size-4" /></Button>
    </div>
    <div className="grid grid-cols-7 gap-y-1.5 text-center">
      {weekday.map((label) => <span key={label} className="text-[10px] text-muted-foreground">{label}</span>)}
      {Array.from({ length: size }, (_, index) => {
        const date = addDays(iso(first), index - lead);
        const value = dateOf(date);
        const count = counts.get(date) ?? 0;
        return <button type="button" key={date} onClick={() => onSelect(date)} aria-pressed={date === selected}
          aria-label={`${dateShort.format(value)}, ${count} rendez-vous`}
          className={`relative mx-auto grid size-7 place-items-center rounded-full text-xs hover:bg-muted aria-pressed:bg-primary aria-pressed:font-semibold aria-pressed:text-primary-foreground ${value.getUTCMonth() !== month ? "text-muted-foreground/60" : ""}`}>
          {value.getUTCDate()}{count > 0 && <span className="absolute bottom-0.5 size-0.75 rounded-full bg-current" aria-hidden />}
        </button>;
      })}
    </div>
  </div>;
}

