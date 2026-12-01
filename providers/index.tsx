"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { subscribeSession } from "@/shared/lib/auth/session";

export function ReactQueryProvider({ children }: { children: React.ReactNode }) {
    const [queryClient] = useState(() => new QueryClient({
        defaultOptions: { queries: { staleTime: 30_000 } },
    }));

    useEffect(() => {
        try {
            localStorage.removeItem("doclyn-tenant-config");
            localStorage.removeItem("auth_user");
        } catch { /* Storage may be unavailable. */ }
        return subscribeSession((remote) => {
            delete window.__DOCLYN_TENANT_CONFIG__;
            void queryClient.cancelQueries();
            queryClient.clear();
            if (remote) window.location.reload();
        });
    }, [queryClient]);

    return (
        <QueryClientProvider client={queryClient}>
            {children}
        </QueryClientProvider>
    );
}
