"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Activity,
  BarChart3,
  Bed,
  BriefcaseBusiness,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Database,
  FileText,
  FlaskConical,
  HeartPulse,
  Hospital,
  Microscope,
  Package,
  Pill,
  Receipt,
  Search,
  Settings,
  Shield,
  Stethoscope,
  Syringe,
  UserRound,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { useParams, usePathname } from "next/navigation";
import { useSearchParams } from "next/navigation";
import { useSidebar } from "@/contexts/SidebarContext";
import { HOSPITAL_GROUPS } from "@/shared/config/hospital-modules";
import { hospitalText, hospitalUi, localizeHospitalModule } from "@/shared/config/hospital-i18n";
import Image from "next/image";
import { useMe } from "@/shared/hooks/auth.hooks";
import { getAccessibleHospitalModules, getAccessibleHospitalResources, getUserRoles } from "@/shared/lib/auth/module-access";
import { useTenantConfig } from "@/providers/TenantConfigProvider";

const icons: Record<string, LucideIcon> = {
  patients: UserRound,
  reception: ClipboardList,
  appointments: CalendarClock,
  emr: Database,
  consultations: Stethoscope,
  emergencies: Activity,
  admissions: Bed,
  nursing: HeartPulse,
  surgery: Syringe,
  icu: HeartPulse,
  laboratory: FlaskConical,
  imaging: Microscope,
  pharmacy: Pill,
  "blood-bank": HeartPulse,
  maternity: Hospital,
  pediatrics: Syringe,
  insurance: Shield,
  billing: Receipt,
  accounting: CreditCard,
  hr: Users,
  procurement: BriefcaseBusiness,
  inventory: Warehouse,
  reports: BarChart3,
  administration: Settings,
  "technical-platform": Microscope,
  logistics: Warehouse,
  "document-security": Shield,
};

const resourceIcons: [RegExp, LucideIcon][] = [
  [/dashboard|overview|summary|reports|metrics|statistics/, BarChart3],
  [/invoice|payment|cash|billing|pricing|claims|payroll/, Receipt],
  [/room|bed|admission|transfer/, Bed],
  [/schedule|appointment|calendar|shift/, CalendarClock],
  [/sample|laboratory|test|result|automate/, FlaskConical],
  [/medicine|dispensation|prescription|medication/, Pill],
  [/stock|inventory|warehouse|batch|supplier|order/, Package],
  [/patient|employee|staff|user|donor|team/, Users],
  [/audit|security|role|permission|consent/, Shield],
  [/config|setting|template/, Settings],
  [/consultation|encounter|care|triage/, Stethoscope],
];

export default function DashboardSidebar() {
  const { isCollapsed, isMobileOpen, toggleSidebar, closeMobileSidebar } = useSidebar();
  const contentCollapsed = isCollapsed && !isMobileOpen;
  const [searchTerm, setSearchTerm] = useState("");
  const [openModules, setOpenModules] = useState<Record<string, boolean>>({});
  const params = useParams<{ locale?: string }>();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const locale = params.locale || "fr";
  const activeResource = searchParams.get("resource");
  const { data: user, isLoading } = useMe();
  const tenantConfig = useTenantConfig();
  const tenantLogo = tenantConfig.branding.logoUrl;
  const tenantName = tenantConfig.tenant.name || "Doclyn";
  const isPlatformAdmin = getUserRoles(user).includes("SUPER_ADMIN");
  const homeHref = isPlatformAdmin ? `/${locale}/hospital/administration` : `/${locale}/overview`;
  const accessibleModules = getAccessibleHospitalModules(user).map((module) => localizeHospitalModule(module, locale));

  const filtered = accessibleModules.filter((module) =>
    `${module.title} ${module.shortTitle ?? ""} ${module.description} ${getAccessibleHospitalResources(user, module).map((resource) => resource.title).join(" ")}`.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const toggleModule = (key: string) => setOpenModules((current) => ({ ...current, [key]: !current[key] }));

  const sidebarContent = (
      <div className="flex h-full flex-col">
        <div className="flex h-[var(--workspace-header-height)] shrink-0 items-center justify-between gap-1 border-b border-border px-3">
          <Link href={homeHref} className="flex items-center gap-4">
            {!contentCollapsed && (
              <div className="flex items-center">
                {tenantLogo ? (
                  <img src={tenantLogo} alt={tenantName} className="h-12 w-auto max-w-[170px] object-contain" />
                ) : (
                  <>
                    <Image src="/images/doclyn-official.png" alt="Doclyn" width={866} height={288} className="h-auto w-full max-w-[170px] rounded-md dark:bg-white" priority />
                  </>
                )}
              </div>
            )}
          </Link>
          <button onClick={isMobileOpen ? closeMobileSidebar : toggleSidebar} aria-label={isMobileOpen ? "Fermer le menu" : "Réduire le menu"} className="shrink-0 rounded-lg border border-border p-2 hover:bg-muted">
            <ChevronLeft className="size-4" />
          </button>
        </div>

        <div className="border-b border-border p-5">
          {!contentCollapsed ? (
            <label className="flex h-10 items-center gap-3 rounded-lg border border-border px-3 focus-within:border-blue-700">
              <Search className="size-5 text-slate-400" />
              <input value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder={hospitalUi(locale, "searchModule")} className="w-full bg-transparent text-sm font-normal outline-none" />
            </label>
          ) : (
            <Search className="mx-auto size-5 text-slate-400" />
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-4 pb-6 pt-4">
          {!isPlatformAdmin ? <Link onClick={closeMobileSidebar} href={`/${locale}/overview`} style={pathname?.includes('/overview') ? tenantActiveStyle : undefined} className={`mb-5 flex items-center gap-3 rounded-lg border-l-2 px-3 py-2.5 text-sm font-medium ${pathname?.includes('/overview') ? "" : "border-transparent text-slate-700 hover:bg-slate-50"}`}>
            <BarChart3 className="size-5 shrink-0" />{!contentCollapsed && <span>{hospitalUi(locale, "overview")}</span>}
          </Link> : null}

          {HOSPITAL_GROUPS.map((group) => {
            const modules = filtered.filter((module) => module.group === group.key);
            if (!modules.length) return null;
            return (
              <div key={group.key} className="mb-7">
                {!contentCollapsed && <p className="mb-3 px-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">{hospitalText(group.title, locale)}</p>}
                <div className="space-y-1">
                  {modules.map((module) => {
                    const Icon = icons[module.key] || Hospital;
                    const href = `/${locale}/hospital/${module.key}`;
                    const active = pathname?.includes(`/hospital/${module.key}`);
                    const resources = getAccessibleHospitalResources(user, module);
                    const hasResources = resources.length > 1;
                    const expanded = !contentCollapsed && hasResources && (Boolean(openModules[module.key]) || Boolean(active) || Boolean(searchTerm));
                    return (
                      <div key={module.key}>
                        {hasResources && !contentCollapsed ? (
                          <button
                            type="button"
                            title={module.title}
                            onClick={() => toggleModule(module.key)}
                            style={active ? tenantActiveStyle : undefined}
                            className={`flex w-full items-center gap-3 rounded-lg border-l-2 px-3 py-2.5 text-left text-sm font-medium transition ${active ? "" : "border-transparent text-slate-700 hover:bg-slate-50"}`}
                          >
                            <Icon className="size-5 shrink-0" />
                            <span className="min-w-0 flex-1 truncate">{module.shortTitle || module.title}</span>
                            <ChevronDown className={`size-4 shrink-0 transition ${expanded ? "rotate-180" : ""}`} />
                          </button>
                        ) : (
                          <Link
                            href={href}
                            title={module.title}
                            onClick={closeMobileSidebar}
                            style={active ? tenantActiveStyle : undefined}
                            className={`flex items-center gap-3 rounded-lg border-l-2 px-3 py-2.5 text-sm font-medium transition ${active ? "" : "border-transparent text-slate-700 hover:bg-slate-50"} ${contentCollapsed ? "justify-center" : ""}`}
                          >
                            <Icon className="size-5 shrink-0" />
                            {!contentCollapsed && <span className="min-w-0 flex-1 truncate">{module.shortTitle || module.title}</span>}
                          </Link>
                        )}

                        {expanded && (
                          <div className="mb-2 ml-10 border-l border-border py-1">
                            {resources.map((resource) => {
                              const resourceActive = active && ((activeResource || resources[0]?.key) === resource.key);
                              const ResourceIcon = resourceIcons.find(([pattern]) => pattern.test(resource.key))?.[1] ?? FileText;
                              return (
                                <Link
                                  key={resource.key}
                                  href={`${href}?resource=${resource.key}`}
                                  onClick={closeMobileSidebar}
                                  style={resourceActive ? tenantActiveStyle : undefined}
                                  aria-current={resourceActive ? "page" : undefined}
                                  className={`flex items-center gap-2 rounded-r-md border-l-2 px-3 py-2 text-[13px] transition-colors ${resourceActive ? "font-semibold" : "border-transparent text-muted-foreground hover:bg-muted/55 hover:text-foreground"}`}
                                >
                                  <ResourceIcon aria-hidden="true" className="size-[15px] shrink-0" />
                                  <span className="line-clamp-2">{resource.title}</span>
                                </Link>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {!isLoading && !filtered.length && !contentCollapsed && (
            <div className="mx-4 border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-amber-900">{hospitalUi(locale, "noModuleAssigned")}</p>
              <p className="mt-1 text-xs font-normal text-amber-800">{hospitalUi(locale, "askAdminRoles")}</p>
            </div>
          )}
        </div>
      </div>
  );

  return (
    <>
      <aside aria-hidden={isCollapsed} className={`print:hidden fixed left-0 top-0 z-50 hidden h-full w-[var(--workspace-sidebar-width)] border-r border-border bg-card transition-[transform,box-shadow] duration-300 ease-out lg:block ${isCollapsed ? "pointer-events-none -translate-x-full shadow-none" : "translate-x-0 shadow-sm"}`}>
        {sidebarContent}
      </aside>

      {isMobileOpen && (
        <div className="print:hidden fixed inset-0 z-[75] lg:hidden">
          <button aria-label="Fermer le menu" className="absolute inset-0 bg-slate-950/50" onClick={closeMobileSidebar} />
          <aside className="absolute bottom-0 left-0 top-0 w-[86vw] max-w-[var(--workspace-sidebar-width)] border-r border-border bg-card">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}

const tenantActiveStyle = {
  borderColor: "var(--navigation-active-line)",
  backgroundColor: "var(--navigation-active)",
  color: "var(--navigation-active-ink)",
} as const;
