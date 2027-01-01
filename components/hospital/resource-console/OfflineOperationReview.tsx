"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Review = { id: string; kind: "waiting-room-start" | "waiting-room-close" | "nursing-task-completion"; queueNumber?: string; executedAt?: string; reviewReason: string };
type ReviewBridge = {
  nursingTaskReviews?: (userId: string) => Promise<Review[]>;
  dismissNursingTaskReview?: (input: { userId: string; id: string }) => Promise<Review[]>;
  waitingRoomReview?: (userId: string) => Promise<Review[]>;
  dismissWaitingRoomReview?: (input: { userId: string; id: string }) => Promise<Review[]>;
};

function getBridge() {
  return (window as Window & { doclynDesktop?: ReviewBridge }).doclynDesktop;
}

export function OfflineOperationReview({ userId, resource }: { userId: string; resource: "waiting-room" | "nursing-tasks" }) {
  const nursing = resource === "nursing-tasks";
  const [rows, setRows] = useState<Review[]>([]);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const bridge = getBridge();
    const read = nursing ? bridge?.nursingTaskReviews : bridge?.waitingRoomReview;
    if (!read || busyId) return;
    let active = true;
    async function refresh() {
      const entries = await read?.(userId).catch(() => undefined);
      if (active && entries) setRows(entries);
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [userId, busyId, nursing]);

  async function dismiss(id: string) {
    const bridge = getBridge();
    const markRead = nursing ? bridge?.dismissNursingTaskReview : bridge?.dismissWaitingRoomReview;
    if (!markRead) return;
    setBusyId(id);
    setError("");
    try {
      setRows(await markRead({ userId, id }));
    } catch {
      setError("Impossible de marquer cette action comme lue.");
    } finally {
      setBusyId("");
    }
  }

  if (!rows.length) return null;
  return (
    <section className="mb-5 rounded-lg border border-amber-300 bg-card p-4" aria-label="Actions hors connexion à vérifier">
      <h2 className="font-semibold">Actions hors connexion à vérifier</h2>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      <ul className="mt-2 divide-y divide-border text-sm">
        {rows.map(({ id, kind, queueNumber, executedAt, reviewReason }) => (
          <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div>
              <p className="font-medium">{[kind === "nursing-task-completion" ? "Mise à jour refusée" : kind === "waiting-room-start" ? "Prise en charge refusée" : "Clôture refusée", queueNumber, executedAt && new Date(executedAt).toLocaleString("fr")].filter(Boolean).join(" · ")}</p>
              <p className="text-muted-foreground">{reviewReason}</p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={Boolean(busyId)} onClick={() => void dismiss(id)}>
              Marquer comme lu
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
