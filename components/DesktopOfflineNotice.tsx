"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";

type DesktopBridge = {
  connectionStatus(): Promise<{ online: boolean }>;
  openOfflineWorkspace(): Promise<void>;
};

function desktopBridge() {
  return (window as Window & { doclynDesktop?: DesktopBridge }).doclynDesktop;
}

export default function DesktopOfflineNotice() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const desktop = desktopBridge();
    if (!desktop) return;
    let canceled = false;
    const check = async () => {
      try {
        const status = await desktop.connectionStatus();
        if (!canceled) setOffline(!status.online);
      } catch {
        if (!canceled) setOffline(!navigator.onLine);
      }
    };
    void check();
    const timer = window.setInterval(check, 2500);
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    return () => {
      canceled = true;
      window.clearInterval(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
    };
  }, []);

  if (!offline) return null;
  return (
    <aside className="fixed inset-x-3 bottom-3 z-50 ml-auto flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-3 rounded-lg border bg-card px-3 py-2 text-card-foreground shadow-sm sm:right-5 sm:bottom-5">
      <span className="inline-flex items-center gap-2 text-sm font-medium" role="status">
        <WifiOff className="size-4 text-muted-foreground" aria-hidden="true" />
        Connexion indisponible
      </span>
      <Button type="button" size="sm" variant="outline" onClick={() => {
        void desktopBridge()?.openOfflineWorkspace().catch(() => undefined);
      }}>
        Ouvrir l’espace hors ligne
      </Button>
    </aside>
  );
}
