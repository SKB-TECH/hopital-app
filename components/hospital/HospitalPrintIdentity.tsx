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
  const { tenant, branding, features } = useTenantConfig();
  const address = printContactValue(features.address);
  const contacts = [printContactValue(features.phone), printContactValue(features.email), printContactValue(features.website)].filter(Boolean).join(" · ");
  return (
    <div className="hidden print:block">
      <div className="mb-5 flex items-center gap-4 border-b border-slate-300 pb-4">
        {branding.logoUrl ? <img src={branding.logoUrl} alt={hospitalPrintName(tenant)} className="h-16 w-20 object-contain" /> : null}
        <div>
          <p className="text-xl font-bold">{hospitalPrintName(tenant)}</p>
          {tenant.id && tenant.code && <p className="text-sm">{tenant.code}</p>}
        </div>
      </div>
      <footer className="fixed inset-x-0 bottom-0 border-t border-slate-300 bg-white pt-2 text-center text-[10px] text-slate-600">
        {address ? <p>{address}</p> : null}
        {contacts ? <p>{contacts}</p> : null}
      </footer>
    </div>
  );
}

function printContactValue(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") return Object.values(value as Record<string, unknown>).filter(Boolean).join(", ");
  return "";
}
