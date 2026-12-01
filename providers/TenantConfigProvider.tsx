"use client";

import { createContext, useContext, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useMe } from "@/shared/hooks/auth.hooks";
import { useSessionKey } from "@/shared/hooks/session.hooks";
import { isPublicLocalePath } from "@/shared/lib/auth/public-routes";
import { tenantQueryKey } from "@/shared/lib/auth/session-query";
import { api } from "@/shared/lib/http/api";

type TenantConfig = {
  tenant: { id: string | null; name: string; code: string; status: string };
  branding: {
    logoUrl: string | null;
    colors: { primary: string; secondary: string; accent: string };
    cssVariables: Record<string, string>;
  };
  hostname: string;
  features: Record<string, unknown>;
};

declare global {
  interface Window {
    __DOCLYN_TENANT_CONFIG__?: TenantConfig;
  }
}

const defaultConfig: TenantConfig = {
  tenant: { id: null, name: "Doclyn", code: "DEFAULT", status: "DEFAULT" },
  branding: {
    logoUrl: null,
    colors: { primary: "#1d4ed8", secondary: "#0f172a", accent: "#0284c7" },
    cssVariables: {},
  },
  hostname: "localhost",
  features: {},
};

const TenantConfigContext = createContext<TenantConfig>(defaultConfig);

export function useTenantConfig() {
  return useContext(TenantConfigContext);
}

export function TenantConfigProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const identity = useSessionKey();
  const expectUser = Boolean(identity) || !isPublicLocalePath(pathname.split("/").slice(2).join("/"));
  const profile = useMe(expectUser);
  const hostname = typeof window === "undefined" ? "" : window.location.hostname;
  const organizationId = expectUser ? profile.data?.organizationId ?? null : null;
  const { data: config = defaultConfig } = useQuery({
    queryKey: tenantQueryKey(hostname, identity, profile.data?.id ?? null, organizationId),
    enabled: Boolean(hostname) && (!expectUser || profile.isSuccess),
    queryFn: async ({ signal }) => {
      const { data } = await api.get<TenantConfig>("/tenant/config", {
        params: organizationId ? { organizationId } : { hostname },
        signal,
        skipAuth: true,
      });
      return data;
    },
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--tenant-primary", config.branding.colors.primary);
    root.style.setProperty("--tenant-secondary", config.branding.colors.secondary);
    root.style.setProperty("--tenant-accent", config.branding.colors.accent);
    if (config.branding.logoUrl) root.style.setProperty("--tenant-logo-url", `url("${config.branding.logoUrl}")`);
    else root.style.removeProperty("--tenant-logo-url");
    const customKeys: string[] = [];
    Object.entries(config.branding.cssVariables || {}).forEach(([key, value]) => {
      if (/^--[a-z0-9-]+$/i.test(key)) {
        const tenantKey = key.startsWith("--tenant-") ? key : `--tenant-${key.slice(2)}`;
        root.style.setProperty(tenantKey, String(value));
        customKeys.push(tenantKey);
      }
    });
    window.__DOCLYN_TENANT_CONFIG__ = config;
    document.title = config.tenant.name || "Doclyn";
    return () => {
      for (const key of customKeys) root.style.removeProperty(key);
      delete window.__DOCLYN_TENANT_CONFIG__;
    };
  }, [config]);

  return <TenantConfigContext.Provider value={config}>{children}</TenantConfigContext.Provider>;
}
