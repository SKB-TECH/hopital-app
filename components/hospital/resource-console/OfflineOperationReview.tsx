"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Review = { id: string; kind: "waiting-room-start" | "waiting-room-close" | "nursing-task-completion" | "blood-reservation-cancellation"; queueNumber?: string; bagNumber?: string; status?: string; executedAt?: string; reviewReason?: string };
type ReviewBridge = {
  bloodCancellationOperations?: (userId: string) => Promise<Review[]>;
  dismissBloodCancellationReview?: (input: { userId: string; id: string }) => Promise<Review[]>;
  nursingTaskReviews?: (userId: string) => Promise<Review[]>;
  dismissNursingTaskReview?: (input: { userId: string; id: string }) => Promise<Review[]>;
  waitingRoomReview?: (userId: string) => Promise<Review[]>;
  dismissWaitingRoomReview?: (input: { userId: string; id: string }) => Promise<Review[]>;
};

function getBridge() {
  return (window as Window & { doclynDesktop?: ReviewBridge }).doclynDesktop;
}

export function OfflineOperationReview({ userId, resource }: { userId: string; resource: "waiting-room" | "nursing-tasks" | "blood-transfusions" }) {
  const blood = resource === "blood-transfusions";
  const nursing = resource === "nursing-tasks";
  const [rows, setRows] = useState<Review[]>([]);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const bridge = getBridge();
    const read = blood ? bridge?.bloodCancellationOperations : nursing ? bridge?.nursingTaskReviews : bridge?.waitingRoomReview;
    if (!read || busyId) return;
    let active = true;
    async function refresh() {
      const entries = await read?.(userId).catch(() => undefined);
      if (active && entries) setRows(entries);
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [userId, busyId, blood, nursing]);

  async function dismiss(id: string) {
    const bridge = getBridge();
    const markRead = blood ? bridge?.dismissBloodCancellationReview : nursing ? bridge?.dismissNursingTaskReview : bridge?.dismissWaitingRoomReview;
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
    <section className="mb-5 rounded-lg border border-amber-300 bg-card p-4" aria-label={blood ? "Annulations préparées hors connexion" : "Actions hors connexion à vérifier"}>
      <h2 className="font-semibold">{blood ? "Annulations préparées hors connexion" : "Actions hors connexion à vérifier"}</h2>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      <ul className="mt-2 divide-y divide-border text-sm">
        {rows.map(({ id, kind, queueNumber, bagNumber, status, executedAt, reviewReason }) => (
          <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div>
              <p className="font-medium">{[kind === "blood-reservation-cancellation" ? (status === "pending" ? "Annulation à synchroniser" : "Annulation refusée") : kind === "nursing-task-completion" ? "Mise à jour refusée" : kind === "waiting-room-start" ? "Prise en charge refusée" : "Clôture refusée", queueNumber, bagNumber && `Poche ${bagNumber}`, executedAt && new Date(executedAt).toLocaleString("fr")].filter(Boolean).join(" · ")}</p>
              <p className="text-muted-foreground">{reviewReason}</p>
            </div>
            {status !== "pending" && <Button type="button" variant="outline" size="sm" disabled={Boolean(busyId)} onClick={() => void dismiss(id)}>
              Marquer comme lu
            </Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
