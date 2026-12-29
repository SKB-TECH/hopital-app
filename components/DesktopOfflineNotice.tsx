"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

type DesktopBridge = {
  connectionStatus(): Promise<{ online: boolean }>;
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
    let wasOffline = false;
    const updateStatus = (disconnected: boolean) => {
      if (canceled) return;
      setOffline(disconnected);
      if (disconnected !== wasOffline) {
        window.dispatchEvent(new Event(disconnected ? "doclyn:connection-lost" : "doclyn:connection-restored"));
      }
      wasOffline = disconnected;
    };
    const check = async () => {
      try {
        const status = await desktop.connectionStatus();
        updateStatus(!status.online);
      } catch {
        updateStatus(!navigator.onLine);
      }
    };
    const markEdited = (event: Event) => {
      if (!(event.target instanceof HTMLElement)) return;
      const scope = event.target.closest("form, [role='dialog']");
      if (!scope || event.target.closest("input[type='search'], [role='search']")) return;
      scope.setAttribute("data-doclyn-unsaved-input", "");
    };
    const clearEdited = (event: Event) => {
      if (!(event.target instanceof HTMLFormElement)) return;
      event.target.removeAttribute("data-doclyn-unsaved-input");
      event.target.closest("[role='dialog']")?.removeAttribute("data-doclyn-unsaved-input");
    };
    document.addEventListener("input", markEdited, true);
    document.addEventListener("change", markEdited, true);
    document.addEventListener("reset", clearEdited, true);
    void check();
    const timer = window.setInterval(check, 2500);
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    return () => {
      canceled = true;
      document.removeEventListener("input", markEdited, true);
      document.removeEventListener("change", markEdited, true);
      document.removeEventListener("reset", clearEdited, true);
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
        Mode hors connexion
      </span>
    </aside>
  );
}
