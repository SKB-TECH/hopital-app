import { HOSPITAL_MODULES, HOSPITAL_SPECIALTY_KEYS } from "@/shared/config/hospital-modules";
import type { HospitalModule } from "@/shared/types/hospital.types";

export type HospitalRole =
  | "SUPER_ADMIN"
  | "HOSPITAL_ADMIN"
  | "DIRECTOR"
  | "MEDICAL_DIRECTOR"
  | "DOCTOR"
  | "GENERAL_PRACTITIONER"
  | "GYNECOLOGIST"
  | "OBSTETRICIAN"
  | "PEDIATRICIAN"
  | "SURGEON"
  | "NURSE"
  | "MIDWIFE"
  | "RECEPTIONIST"
  | "LAB_TECHNICIAN"
  | "BIOLOGIST"
  | "RADIOLOGIST"
  | "PHARMACIST"
  | "CASHIER"
  | "ACCOUNTANT"
  | "HR"
  | "STOREKEEPER"
  | "AUDITOR"
  | "MEDICAL_RECORDS_OFFICER"
  | "PATIENT";

export type ModulePermissionAction = "VIEW" | "CREATE" | "UPDATE" | "VALIDATE" | "DELETE" | "PRINT" | "EXPORT" | "ADMIN";
export type ModulePermissionScope = "OWN" | "TEAM" | "DEPARTMENT" | "FACILITY" | "ORGANIZATION";

export type ModulePermissionAssignment = {
  moduleKey: string;
  resourceKey?: string | null;
  permissions: ModulePermissionAction[];
  scope?: ModulePermissionScope;
  facilityId?: string | null;
  departmentId?: string | null;
  active?: boolean;
};

const ALL_MODULES = HOSPITAL_MODULES.map((module) => module.key);

const READ_ONLY_MODULES: Partial<Record<HospitalRole, readonly string[]>> = {
  MEDICAL_DIRECTOR: ["icu", "blood-bank"],
  DOCTOR: ["icu", "blood-bank"],
  GENERAL_PRACTITIONER: ["icu"],
  GYNECOLOGIST: ["icu", "blood-bank"],
  OBSTETRICIAN: ["icu", "blood-bank"],
  PEDIATRICIAN: ["icu"],
  SURGEON: ["icu", "blood-bank"],
  DIRECTOR: ["reports", "patients", "admissions", "billing", "accounting", "hr", "inventory", "logistics", "procurement"],
  AUDITOR: ["reports", "billing", "accounting", "inventory", "logistics", "administration"],
  RECEPTIONIST: ["insurance"],
  CASHIER: ["patients", "insurance"],
  PHARMACIST: ["patients", "inventory"],
  NURSE: ["patients", "appointments", "admissions", "pharmacy"],
  MIDWIFE: ["patients", "admissions", "pharmacy"],
  LAB_TECHNICIAN: ["patients"],
  BIOLOGIST: ["patients"],
  RADIOLOGIST: ["patients"],
  STOREKEEPER: ["procurement", "pharmacy"],
};

const ROLE_ALIASES: Record<string, HospitalRole> = {
  CHIRURGIEN: "SURGEON",
  CHIRURGIENNE: "SURGEON",
  CHIRURGIE: "SURGEON",
  SURGERY: "SURGEON",
  SURGICAL: "SURGEON",
  MEDECIN: "DOCTOR",
  MÉDECIN: "DOCTOR",
  INFIRMIER: "NURSE",
  INFIRMIERE: "NURSE",
  INFIRMIÈRE: "NURSE",
};

export const ROLE_MODULE_ACCESS: Record<HospitalRole, string[]> = {
  SUPER_ADMIN: ALL_MODULES,
  HOSPITAL_ADMIN: ALL_MODULES,
  DIRECTOR: ["reports", "patients", "admissions", "billing", "accounting", "hr", "inventory", "logistics", "procurement"],
  MEDICAL_DIRECTOR: ["reports", "patients", "emr", "consultations", "appointments", "emergencies", "admissions", "nursing", "surgery", "technical-platform", "laboratory", "imaging", "pharmacy", "maternity", "pediatrics", "icu", "blood-bank"],
  DOCTOR: ["patients", "emr", "consultations", "appointments", "emergencies", "admissions", "nursing", "surgery", "technical-platform", "laboratory", "imaging", "pharmacy", "maternity", "pediatrics", "icu", "blood-bank"],
  GENERAL_PRACTITIONER: ["patients", "emr", "consultations", "appointments", "emergencies", "admissions", "nursing", "technical-platform", "laboratory", "imaging", "pharmacy", "icu"],
  GYNECOLOGIST: ["patients", "emr", "consultations", "appointments", "emergencies", "admissions", "nursing", "technical-platform", "laboratory", "imaging", "pharmacy", "maternity", "icu", "blood-bank"],
  OBSTETRICIAN: ["patients", "emr", "consultations", "appointments", "emergencies", "admissions", "nursing", "technical-platform", "laboratory", "imaging", "pharmacy", "maternity", "pediatrics", "icu", "blood-bank"],
  PEDIATRICIAN: ["patients", "emr", "consultations", "appointments", "emergencies", "admissions", "nursing", "technical-platform", "laboratory", "imaging", "pharmacy", "pediatrics", "icu"],
  SURGEON: ["patients", "emr", "consultations", "appointments", "emergencies", "admissions", "nursing", "surgery", "technical-platform", "laboratory", "imaging", "pharmacy", "icu", "blood-bank"],
  NURSE: ["patients", "appointments", "emergencies", "admissions", "nursing", "maternity", "pediatrics", "pharmacy", "icu"],
  MIDWIFE: ["patients", "appointments", "emergencies", "admissions", "nursing", "maternity", "pediatrics", "pharmacy"],
  RECEPTIONIST: ["patients", "reception", "appointments", "admissions", "insurance"],
  LAB_TECHNICIAN: ["patients", "technical-platform", "laboratory"],
  BIOLOGIST: ["patients", "technical-platform", "laboratory"],
  RADIOLOGIST: ["patients", "technical-platform", "imaging"],
  PHARMACIST: ["patients", "pharmacy", "inventory"],
  CASHIER: ["patients", "billing", "insurance"],
  ACCOUNTANT: ["billing", "insurance", "accounting", "reports"],
  HR: ["hr", "reports"],
  STOREKEEPER: ["inventory", "logistics", "procurement", "pharmacy"],
  AUDITOR: ["reports", "billing", "accounting", "inventory", "logistics", "administration"],
  MEDICAL_RECORDS_OFFICER: ["patients", "emr", "reports"],
  PATIENT: [],
};

export function getUserRoles(user: any): HospitalRole[] {
  const roles = Array.isArray(user?.roles) ? user.roles : [];
  return roles
    .map((role: any) => normalizeRoleName(role?.name ?? role?.label ?? role))
    .filter((role: string): role is HospitalRole => role in ROLE_MODULE_ACCESS);
}

function normalizeRoleName(value: any) {
  const role = String(value ?? "").trim().toUpperCase();
  return ROLE_ALIASES[role] ?? role;
}

export function usesPlatformNavigation(user: unknown) {
  const roles = getUserRoles(user);
  return roles.includes("SUPER_ADMIN") && !roles.includes("HOSPITAL_ADMIN");
}

export function canAccessHospitalModule(user: any, moduleKey?: string) {
  if (!moduleKey) return false;
  const module = HOSPITAL_MODULES.find((item) => item.key === moduleKey);
  return Boolean(module?.resources.some((resource) => canAccessHospitalResource(user, moduleKey, resource.key)));
}

export function getAccessibleHospitalModules(user: any): HospitalModule[] {
  return HOSPITAL_MODULES.filter((module) => canAccessHospitalModule(user, module.key));
}

export function getFirstAccessibleHospitalModule(user: any) {
  return getAccessibleHospitalModules(user)[0] ?? null;
}

export function getModuleAssignments(user: any): ModulePermissionAssignment[] {
  const raw = user?.modulePermissions ?? user?.module_permissions ?? [];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item: any) => ({
      moduleKey: String(item?.moduleKey ?? item?.module_key ?? "").trim(),
      resourceKey: item?.resourceKey ?? item?.resource_key ?? null,
      permissions: normalizePermissionActions(item?.permissions),
      scope: item?.scope,
      facilityId: item?.facilityId ?? item?.facility_id ?? null,
      departmentId: item?.departmentId ?? item?.department_id ?? null,
      active: item?.active !== false,
    }))
    .filter((assignment) => assignment.moduleKey && assignment.permissions.length);
}

export function hasHospitalModulePermission(user: any, moduleKey?: string, resourceKey?: string | null, action: ModulePermissionAction = "VIEW") {
  if (!moduleKey) return false;
  const roles = getUserRoles(user);
  if (moduleKey === "administration" && resourceKey === "specialty-settings") return roles.includes("HOSPITAL_ADMIN");
  if (HOSPITAL_SPECIALTY_KEYS.has(moduleKey) &&
      (!Array.isArray(user?.enabledSpecialties) || !user.enabledSpecialties.includes(moduleKey))) return false;
  if (moduleKey === "workspace") return roles.length > 0 && !roles.includes("PATIENT") && !usesPlatformNavigation(user) && ["VIEW", "CREATE", "UPDATE"].includes(action);
  if (usesPlatformNavigation(user)) return moduleKey === "administration";
  if (roles.includes("HOSPITAL_ADMIN")) {
    if (moduleKey === "administration" && resourceKey === "backups") return false;
    if (moduleKey === "administration" && resourceKey === "organizations" && ["CREATE", "DELETE"].includes(action)) return false;
    return true;
  }

  if (moduleKey === "accounting" && resourceKey === "qualite") return false;
  const activeAssignments = getModuleAssignments(user).filter((assignment) => assignment.active !== false);
  const moduleAssignments = activeAssignments.filter((assignment) => assignment.moduleKey === moduleKey);
  if (moduleAssignments.length) {
    const exact = moduleAssignments.filter((assignment) => (assignment.resourceKey ?? null) === (resourceKey ?? null));
    const wildcard = moduleAssignments.filter((assignment) => !assignment.resourceKey);
    return (exact.length ? exact : wildcard).some((assignment) => {
      if (!assignment.permissions.includes("ADMIN") && !assignment.permissions.includes(action)) return false;
      if (assignment.scope === "TEAM") return moduleKey === "patients" && resourceKey === "patients" && action === "VIEW";
      if (assignment.scope === "DEPARTMENT") {
        return moduleKey === "hr" && resourceKey === "assignments" && action === "VIEW" && Boolean(assignment.departmentId);
      }
      return true;
    });
  }
  if (activeAssignments.length) return false;

  const moduleRoles = roles.filter((role) => ROLE_MODULE_ACCESS[role]?.includes(moduleKey));
  if (!moduleRoles.length) return false;
  const changesData = ["CREATE", "UPDATE", "VALIDATE", "DELETE"].includes(action);
  if (changesData && moduleRoles.every((role) => READ_ONLY_MODULES[role]?.includes(moduleKey))) return false;
  if (action === "VALIDATE" && moduleKey === "laboratory" && resourceKey === "results") return roles.includes("BIOLOGIST");
  if (moduleKey === "accounting" && ["CREATE", "UPDATE", "VALIDATE"].includes(action)) {
    return roles.includes("ACCOUNTANT");
  }
  if (action === "DELETE") return roles.some((role) => ["DIRECTOR", "MEDICAL_DIRECTOR", "SUPER_ADMIN", "HOSPITAL_ADMIN"].includes(role));
  if (action === "ADMIN") return false;
  return true;
}

export function canAccessHospitalResource(user: any, moduleKey?: string, resourceKey?: string | null) {
  return hasHospitalModulePermission(user, moduleKey, resourceKey, "VIEW");
}

export function getAccessibleHospitalResources(user: any, module: HospitalModule) {
  return module.resources.filter((resource) => canAccessHospitalResource(user, module.key, resource.key));
}

function normalizePermissionActions(value: any): ModulePermissionAction[] {
  const values = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const allowed: ModulePermissionAction[] = ["VIEW", "CREATE", "UPDATE", "VALIDATE", "DELETE", "PRINT", "EXPORT", "ADMIN"];
  return values
    .map((item: any) => String(item ?? "").trim().toUpperCase())
    .filter((item: string): item is ModulePermissionAction => allowed.includes(item as ModulePermissionAction));
}
