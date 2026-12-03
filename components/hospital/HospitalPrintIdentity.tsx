"use client";

import { useTenantConfig } from "@/providers/TenantConfigProvider";

export function hospitalPrintName(tenant?: { id: string | null; name: string }) {
  const name = tenant?.name.trim();
  return tenant?.id && name && name.toLowerCase() !== "doclyn" ? name : "Établissement hospitalier";
}

export function printHospitalPage() {
  const title = document.title;
  window.addEventListener("afterprint", () => { document.title = title; }, { once: true });
  document.title = hospitalPrintName(window.__DOCLYN_TENANT_CONFIG__?.tenant);
  window.print();
}

export function HospitalPrintIdentity() {
  const { tenant } = useTenantConfig();
  return (
    <div className="hidden border-b border-slate-300 pb-3 mb-5 print:block">
      <p className="text-xl font-bold">{hospitalPrintName(tenant)}</p>
      {tenant.id && tenant.code && <p className="text-sm">{tenant.code}</p>}
    </div>
  );
}
