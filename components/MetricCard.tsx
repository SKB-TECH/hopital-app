import { TrendingUp } from "lucide-react";

export default function MetricCard({ icon, title, value, trend, trendUp,}: {
  icon: React.ReactNode;
  title: string;
  value: string | number;
  trend: string;
  trendUp: boolean;
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-5">
      <div className="flex items-start justify-between mb-4">
        <div className="grid size-10 place-items-center rounded-lg bg-[var(--navigation-active)] text-[var(--navigation-active-ink)]">
        {icon}
        </div>
      </div>

      <p className="text-sm text-muted-foreground mb-1">{title}</p>

      <div className="flex items-baseline justify-between">
        <p className="text-2xl font-bold text-slate-900">{value}</p>
        <span className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold ${
        trendUp
          ? "bg-emerald-50 text-emerald-600"
          : "bg-rose-50 text-rose-600"
        }`}>
        <TrendingUp className={`size-3 ${!trendUp && "rotate-180"}`} />
        {trend}
        </span>
      </div>
    </div>
  );
}
