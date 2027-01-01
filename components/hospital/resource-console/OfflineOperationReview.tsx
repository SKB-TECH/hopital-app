"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Review = { id: string; kind: "waiting-room-start" | "waiting-room-close" | "nursing-task-completion" | "blood-reservation-cancellation" | "pacs-signature"; studyId?: string; requestNumber?: string; queueNumber?: string; bagNumber?: string; status?: string; executedAt?: string; reviewReason?: string };
type ReviewBridge = {
  pacsSignatureOperations?: (userId: string) => Promise<Review[]>;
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

export function OfflineOperationReview({ userId, resource, onPacsReview }: {
  userId: string;
  resource: "waiting-room" | "nursing-tasks" | "blood-transfusions" | "pacs-signatures";
  onPacsReview?: (studyId: string, id: string) => Promise<void>;
}) {
  const pacs = resource === "pacs-signatures";
  const blood = resource === "blood-transfusions";
  const nursing = resource === "nursing-tasks";
  const [rows, setRows] = useState<Review[]>([]);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const bridge = getBridge();
    const read = pacs ? bridge?.pacsSignatureOperations : blood ? bridge?.bloodCancellationOperations : nursing ? bridge?.nursingTaskReviews : bridge?.waitingRoomReview;
    if (!read || busyId) return;
    let active = true;
    async function refresh() {
      const entries = await read?.(userId).catch(() => undefined);
      if (active && entries) setRows(entries);
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [userId, busyId, pacs, blood, nursing]);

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

  async function openPacsReview(id: string, studyId: string) {
    if (!onPacsReview) return;
    setBusyId(id);
    setError("");
    try {
      await onPacsReview(studyId, id);
    } catch {
      setError("Cette étude n’est plus disponible pour signature, ou votre accès a changé.");
    } finally {
      setBusyId("");
    }
  }

  if (!rows.length) return null;
  const title = pacs ? "Signatures PACS préparées hors connexion"
    : blood ? "Annulations préparées hors connexion" : "Actions hors connexion à vérifier";
  const label = ({ kind, status }: Review) => {
    if (kind === "pacs-signature") return status === "pending" ? "Signature à synchroniser" : "Signature refusée";
    if (kind === "blood-reservation-cancellation") return status === "pending" ? "Annulation à synchroniser" : "Annulation refusée";
    if (kind === "nursing-task-completion") return "Mise à jour refusée";
    return kind === "waiting-room-start" ? "Prise en charge refusée" : "Clôture refusée";
  };
  return (
    <section className="mb-5 rounded-lg border border-amber-300 bg-card p-4" aria-label={title}>
      <h2 className="font-semibold">{title}</h2>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      <ul className="mt-2 divide-y divide-border text-sm">
        {rows.map((row) => {
          const { id, studyId, requestNumber, queueNumber, bagNumber, status, executedAt, reviewReason } = row;
          return (
            <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <p className="font-medium">{[label(row), requestNumber && `Demande ${requestNumber}`, queueNumber, bagNumber && `Poche ${bagNumber}`, executedAt && new Date(executedAt).toLocaleString("fr")].filter(Boolean).join(" · ")}</p>
                <p className="text-muted-foreground">{reviewReason}</p>
              </div>
              {pacs && status === "failed" && studyId && onPacsReview &&
                <Button type="button" variant="outline" size="sm" disabled={Boolean(busyId)} onClick={() => void openPacsReview(id, studyId)}>
                  Ouvrir l’étude
                </Button>}
              {!pacs && status !== "pending" && <Button type="button" variant="outline" size="sm" disabled={Boolean(busyId)} onClick={() => void dismiss(id)}>
                Marquer comme lu
              </Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
