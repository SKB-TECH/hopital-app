"use client";

import { Select, SelectOption } from "@/components/ui/select";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useMe } from "@/shared/hooks/auth.hooks";
import { api } from "@/shared/lib/http/api";
import { HOSPITAL_GROUPS, HOSPITAL_MODULES } from "@/shared/config/hospital-modules";
import { hospitalText, localizeHospitalModule } from "@/shared/config/hospital-i18n";
import { ROLE_MODULE_ACCESS, type HospitalRole, type ModulePermissionAction, type ModulePermissionAssignment, type ModulePermissionScope } from "@/shared/lib/auth/module-access";

const ACTIONS: ModulePermissionAction[] = ["VIEW", "CREATE", "UPDATE", "VALIDATE", "DELETE", "PRINT", "EXPORT", "ADMIN"];
const STANDARD_ACTIONS: ModulePermissionAction[] = ["VIEW", "CREATE", "UPDATE", "PRINT"];
const SCOPES: ModulePermissionScope[] = ["OWN", "TEAM", "DEPARTMENT", "FACILITY", "ORGANIZATION"];
const ACTION_LABELS: Record<ModulePermissionAction, string> = {
  VIEW: "Voir",
  CREATE: "Créer",
  UPDATE: "Modifier",
  VALIDATE: "Valider",
  DELETE: "Supprimer",
  PRINT: "Imprimer",
  EXPORT: "Exporter",
  ADMIN: "Admin",
};
const SCOPE_LABELS: Record<ModulePermissionScope, string> = {
  OWN: "Ses données",
  TEAM: "Équipe",
  DEPARTMENT: "Département",
  FACILITY: "Site",
  ORGANIZATION: "Organisation",
};

export function ModulePermissionsEditor({ value, roles, organizationId, onChange, locale = "fr" }: { value: any; roles?: any; organizationId?: string; onChange: (value: ModulePermissionAssignment[]) => void; locale?: string }) {
  const assignments = useMemo(() => normalize(value), [value]);
  const { data: actor } = useMe();
  const targetOrganization = organizationId || actor?.organizationId;
  const showSites = assignments.some((grant) => grant.scope === "FACILITY");
  const sites = useQuery({
    queryKey: ["module-permission-sites", actor?.id, targetOrganization],
    enabled: showSites && Boolean(actor?.id && targetOrganization),
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{ id: string; name: string; organizationId: string }[]>("/organizations/facilities", { signal });
      return data.filter((site) => site.organizationId === targetOrganization);
    },
  });
  const departments = useQuery({
    queryKey: ["module-permission-departments", actor?.id, targetOrganization],
    enabled: assignments.some(({ scope }) => scope === "DEPARTMENT") && Boolean(actor?.id && targetOrganization),
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{ id: string; name: string }[]>(`/organizations/${encodeURIComponent(targetOrganization!)}/permission-departments`, { signal });
      return data;
    },
  });
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({ clinical: true, operations: true, diagnostics: true, finance: true, admin: true });
  const selectedRoles = useMemo(() => normalizeRoles(roles), [roles]);
  const allowedModuleKeys = useMemo(() => {
    const keys = allowedModulesForRoles(selectedRoles);
    assignments.forEach(({ moduleKey }) => keys.add(moduleKey));
    return keys;
  }, [assignments, selectedRoles]);
  const localized = useMemo(() => HOSPITAL_MODULES.filter((module) => allowedModuleKeys.has(module.key)).map((module) => localizeHospitalModule(module, locale)), [allowedModuleKeys, locale]);

  const setAssignment = (assignment: ModulePermissionAssignment) => {
    const next = assignments.filter((item) => keyOf(item) !== keyOf(assignment));
    if (assignment.permissions.length) next.push({ ...assignment, active: assignment.active !== false });
    onChange(sortAssignments(next));
  };

  const togglePermission = (moduleKey: string, resourceKey: string | null, permission: ModulePermissionAction) => {
    const current = findAssignment(assignments, moduleKey, resourceKey) ?? findAssignment(assignments, moduleKey, null);
    const permissions = new Set(current?.permissions ?? []);
    permissions.has(permission) ? permissions.delete(permission) : permissions.add(permission);
    setAssignment({ ...current, moduleKey, resourceKey, permissions: Array.from(permissions), scope: current?.scope ?? "OWN", active: true });
  };

  const setScope = (moduleKey: string, resourceKey: string | null, scope: ModulePermissionScope) => {
    const current = findAssignment(assignments, moduleKey, resourceKey) ?? findAssignment(assignments, moduleKey, null);
    const readOnly = scope === "TEAM" || scope === "DEPARTMENT";
    setAssignment({
      ...current,
      moduleKey, resourceKey, scope, active: true,
      permissions: readOnly ? ["VIEW"] : current?.permissions?.length ? current.permissions : ["VIEW"],
      facilityId: scope === "FACILITY" ? current?.facilityId : null,
      departmentId: scope === "DEPARTMENT" ? current?.departmentId : null,
    });
  };

  const siteSelector = (assignment: ModulePermissionAssignment, resourceKey: string | null, label: string) => (
    <Select
      aria-label={`Site pour ${label}`}
      value={assignment.facilityId ?? ""}
      disabled={sites.isLoading || !targetOrganization}
      onValueChange={(selection) => setAssignment({ ...assignment, resourceKey, facilityId: selection || null })}
      className="min-w-40 rounded-md h-9 border border-border bg-card px-2 text-xs text-foreground"
    >
      <SelectOption value="">{sites.isLoading ? "Chargement…" : sites.isError ? "Sites indisponibles" : "Choisir un site"}</SelectOption>
      {(sites.data ?? []).map((site) => <SelectOption key={site.id} value={site.id}>{site.name}</SelectOption>)}
    </Select>
  );

  const departmentSelector = (assignment: ModulePermissionAssignment, label: string) => (
    <Select
      aria-label={`Département pour ${label}`}
      value={assignment.departmentId ?? ""}
      disabled={departments.isLoading || !targetOrganization}
      onValueChange={(selection) => setAssignment({ ...assignment, departmentId: selection || null })}
      className="w-full min-w-40 rounded-md h-9 border border-border bg-card px-2 text-xs text-foreground"
    >
      <SelectOption value="">{departments.isLoading ? "Chargement…" : departments.isError ? "Départements indisponibles" : "Choisir un département"}</SelectOption>
      {(departments.data ?? []).map(({ id, name }) => <SelectOption key={id} value={id}>{name}</SelectOption>)}
    </Select>
  );

  const toggleAllForResource = (moduleKey: string, resourceKey: string | null) => {
    const current = findAssignment(assignments, moduleKey, resourceKey);
    setAssignment({ ...current, moduleKey, resourceKey, permissions: current?.permissions?.length ? [] : STANDARD_ACTIONS, scope: current?.scope ?? "OWN", active: true });
  };

  return (
    <div className="w-full">
      <div className="w-full overflow-hidden border border-border bg-card">
        <div className="border-b border-border bg-muted/55 px-3 py-3 sm:px-4">
          <p className="text-sm font-black text-slate-900">Permissions par module</p>
          <p className="mt-1 text-xs font-medium text-muted-foreground">{selectedRoles.length ? "Modules des rôles sélectionnés et permissions déjà attribuées." : "Choisissez d’abord un ou plusieurs rôles utilisateur."}</p>
        </div>

        {!selectedRoles.length ? (
          <div className="p-5 text-sm font-semibold text-muted-foreground">Sélectionnez un rôle, par exemple Réceptionniste, Médecin, Caissier ou Pharmacien, pour afficher uniquement ses modules.</div>
        ) : !localized.length ? (
          <div className="p-5 text-sm font-semibold text-amber-800">Aucun module métier n’est prévu pour ce rôle.</div>
        ) : <div className="divide-y divide-slate-200">
          {HOSPITAL_GROUPS.map((group) => {
            const modules = localized.filter((module) => module.group === group.key);
            const open = openGroups[group.key] ?? false;
            return (
              <div key={group.key}>
                <button type="button" onClick={() => setOpenGroups((current) => ({ ...current, [group.key]: !open }))} className="flex w-full items-center justify-between px-3 py-3 text-left text-xs font-black uppercase tracking-wide text-muted-foreground hover:bg-slate-50 sm:px-4">
                  {hospitalText(group.title, locale)}
                  <ChevronDown className={`size-4 transition ${open ? "rotate-180" : ""}`} />
                </button>
                {open && (
                  <div className="space-y-3 px-3 pb-4 sm:px-4">
                    {modules.map((module) => {
                      const moduleAssignment = findAssignment(assignments, module.key, null);
                      return (
                      <div key={module.key} className="border border-border">
                        <div className="flex flex-col gap-3 border-b border-border bg-muted/55 px-3 py-3 md:flex-row md:items-center md:justify-between">
                          <div className="min-w-0">
                            <p className="text-sm font-black leading-tight text-slate-900">{module.title}</p>
                            <p className="mt-1 line-clamp-2 text-xs font-medium leading-snug text-muted-foreground">{module.description}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {moduleAssignment && (
                              <Select aria-label={`Portée pour ${module.title}`} value={moduleAssignment.scope}
                                onValueChange={(selection) => setScope(module.key, null, selection as ModulePermissionScope)}
                                className="h-9 rounded-md border border-border bg-card px-2 text-xs font-semibold text-foreground">
                                {SCOPES.map((scope) => <SelectOption key={scope} value={scope} disabled={["FACILITY", "TEAM", "DEPARTMENT"].includes(scope)}>{SCOPE_LABELS[scope]}</SelectOption>)}
                              </Select>
                            )}
                            {moduleAssignment?.scope === "FACILITY" && siteSelector(moduleAssignment, null, module.title)}
                            <button type="button" aria-pressed={Boolean(moduleAssignment)}
                              onClick={() => toggleAllForResource(module.key, null)}
                              className={`border border-blue-700 px-3 py-2 text-xs font-black ${moduleAssignment ? "bg-blue-700 text-white" : "text-blue-800 hover:bg-blue-50"}`}>
                              Tout le module
                            </button>
                          </div>
                        </div>
                        <div className="divide-y divide-slate-100">
                          {module.resources.map((resource) => {
                            const override = findAssignment(assignments, module.key, resource.key);
                            const assignment = override ?? moduleAssignment;
                            return (
                              <div key={resource.key} className="space-y-3 px-3 py-3">
                                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                                  <div className="min-w-0">
                                  <p className="text-sm font-black leading-tight text-slate-800">{resource.title}</p>
                                  <p className="mt-1 line-clamp-2 text-xs leading-snug text-muted-foreground">{resource.description}</p>
                                  </div>
                                  {moduleAssignment && !override ? (
                                    <span className="text-xs text-muted-foreground">Hérite du module</span>
                                  ) : (
                                    <button type="button" onClick={() => toggleAllForResource(module.key, resource.key)}
                                      className="w-fit shrink-0 border border-blue-700 px-2.5 py-1.5 text-[11px] font-black text-blue-800 hover:bg-blue-50 sm:px-3 sm:py-2 sm:text-xs">
                                      {override ? moduleAssignment ? "Rétablir les droits du module" : "Retirer" : "Accès standard"}
                                    </button>
                                  )}
                                </div>
                                <div className="grid gap-3 xl:grid-cols-[1fr_180px] xl:items-start">
                                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:flex xl:flex-wrap">
                                    {ACTIONS.map((action) => {
                                      const checked = assignment?.permissions?.includes(action) ?? false;
                                      const lastPermission = Boolean(moduleAssignment && checked && assignment?.permissions.length === 1);
                                      return (
                                        <label key={action} className={`inline-flex min-h-9 min-w-0 items-center gap-2 border px-2 py-1.5 text-[11px] font-black sm:px-2.5 sm:py-2 sm:text-xs xl:min-w-[96px] ${checked ? "border-blue-700 bg-blue-50 text-blue-800" : "border-border bg-card text-slate-600"}`}>
                                          <input className="shrink-0" type="checkbox" checked={checked} disabled={lastPermission || ((assignment?.scope === "TEAM" || assignment?.scope === "DEPARTMENT") && action !== "VIEW")} onChange={() => togglePermission(module.key, resource.key, action)} />
                                          <span className="truncate">{ACTION_LABELS[action]}</span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                  <div className="space-y-1">
                                    <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-slate-400">Portée</span>
                                    <Select aria-label={`Portée pour ${resource.title}`} value={assignment?.scope ?? "OWN"} onValueChange={(selection) => setScope(module.key, resource.key, selection as ModulePermissionScope)} className="rounded-md h-10 w-full border border-border bg-card px-2 text-xs font-black text-slate-700 outline-none focus:border-blue-700">
                                      {SCOPES.map((scope) => <SelectOption key={scope} value={scope} disabled={!supportsResourceScope(scope, module.key, resource.key)}>{SCOPE_LABELS[scope]}</SelectOption>)}
                                    </Select>
                                    {override?.scope === "FACILITY" && siteSelector(override, resource.key, resource.title)}
                                    {override?.scope === "DEPARTMENT" && departmentSelector(override, resource.title)}
                                    {(override?.scope === "TEAM" || override?.scope === "DEPARTMENT") &&
                                      <p className="text-xs text-muted-foreground">{supportsResourceScope(override.scope, module.key, resource.key)
                                        ? "Consultation uniquement"
                                        : "Ancienne attribution inactive pour cette ressource. Choisissez un périmètre pris en charge."}</p>}

                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>}
      </div>
    </div>
  );
}

function supportsResourceScope(scope: ModulePermissionScope, moduleKey: string, resourceKey: string) {
  if (scope === "TEAM") return moduleKey === "patients" && resourceKey === "patients";
  if (scope === "DEPARTMENT") return moduleKey === "hr" && resourceKey === "assignments";
  if (scope === "FACILITY") return moduleKey === "emergencies" && ["visits", "dashboard"].includes(resourceKey);
  return true;
}

function normalize(value: any): ModulePermissionAssignment[] {
  return (Array.isArray(value) ? value : [])
    .map((item: any) => ({
      moduleKey: String(item?.moduleKey ?? "").trim(),
      resourceKey: item?.resourceKey ?? null,
      permissions: Array.isArray(item?.permissions) ? item.permissions : [],
      scope: item?.scope ?? "OWN",
      facilityId: item?.facilityId ?? null,
      departmentId: item?.departmentId ?? null,
      active: item?.active !== false,
    }))
    .filter((item) => item.moduleKey && item.permissions.length);
}

function findAssignment(assignments: ModulePermissionAssignment[], moduleKey: string, resourceKey: string | null) {
  return assignments.find((assignment) => assignment.moduleKey === moduleKey && (assignment.resourceKey ?? null) === resourceKey && assignment.active !== false);
}

function keyOf(assignment: ModulePermissionAssignment) {
  return `${assignment.moduleKey}:${assignment.resourceKey ?? "*"}`;
}

function sortAssignments(assignments: ModulePermissionAssignment[]) {
  return [...assignments].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
}

function normalizeRoles(value: any): HospitalRole[] {
  const roles = Array.isArray(value) ? value : typeof value === "string" && value ? value.split(",") : [];
  return roles
    .map((role: any) => String(role ?? "").trim().toUpperCase())
    .filter((role: string): role is HospitalRole => role in ROLE_MODULE_ACCESS);
}

function allowedModulesForRoles(roles: HospitalRole[]) {
  const modules = roles.includes("SUPER_ADMIN") || roles.includes("HOSPITAL_ADMIN")
    ? HOSPITAL_MODULES.map((module) => module.key)
    : roles.flatMap((role) => ROLE_MODULE_ACCESS[role] ?? []);
  return new Set(modules);
}
