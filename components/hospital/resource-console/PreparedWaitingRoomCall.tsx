"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";

type PreparedCall = {
  id: string;
  expectedEncounterId: string;
  expectedVersion: number;
  queueNumber: string;
  offlineOwnerId: string;
  offlineOrganizationId: string;
};

function getBridge() {
  return (window as Window & { doclynDesktop?: {
    preparedWaitingRoomCall?: (userId: string) => Promise<PreparedCall | null>;
    clearPreparedWaitingRoomCall?: (input: { id: string; userId: string }) => Promise<void>;
  } }).doclynDesktop;
}

export function PreparedWaitingRoomCall({ userId, onCalled }: { userId: string; onCalled?: () => void }) {
  const [draft, setDraft] = useState<PreparedCall | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [blockedId, setBlockedId] = useState("");

  useEffect(() => {
    const read = getBridge()?.preparedWaitingRoomCall;
    if (!read || busy) return;
    let active = true;
    async function refresh() {
      const value = await read?.(userId).catch(() => undefined);
      if (active && value !== undefined) setDraft(value);
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [userId, busy]);

  async function clear(current: PreparedCall) {
    await getBridge()?.clearPreparedWaitingRoomCall?.({ id: current.id, userId });
    setDraft(null);
  }

  async function confirm() {
    if (!draft || busy || blockedId === draft.id) return;
    setBusy(true);
    setMessage("");
    try {
      const { expectedEncounterId, expectedVersion, offlineOwnerId, offlineOrganizationId } = draft;
      const { data } = await api.post("/reception/call-next", {
        expectedEncounterId, expectedVersion, offlineOwnerId, offlineOrganizationId,
      });
      setBlockedId(draft.id);
      await clear(draft).catch(() => {});
      const sms = data?.smsStatus === "SENT" ? " SMS envoyé."
        : ["FAILED", "SKIPPED", "NO_PHONE"].includes(data?.smsStatus) ? " SMS non envoyé." : "";
      setMessage(`Ticket ${draft.queueNumber} appelé.${sms}`);
      onCalled?.();
    } catch (failure) {
      const status = (failure as { response?: { status?: number } })?.response?.status;
      if (status === 409 || status === 403 || status === 404) setBlockedId(draft.id);
      setMessage(userErrorMessage(failure, { fallback: "Impossible de confirmer l’appel. Vérifiez la file avant de réessayer." }));
    } finally {
      setBusy(false);
    }
  }

  if (!draft && !message) return null;
  return (
    <section className="mb-4 space-y-2 rounded-lg border border-border bg-card p-4" aria-label="Appel préparé">
      {draft && <>
        <p className="font-medium">Appel préparé · Ticket {draft.queueNumber}</p>
        <p className="text-sm text-muted-foreground">Doclyn vérifie le prochain ticket de la file avant l’appel.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" type="button" disabled={busy || blockedId === draft.id} onClick={() => void confirm()}>Confirmer l’appel</Button>
          <Button size="sm" type="button" variant="outline" disabled={busy} onClick={() => {
            setMessage("");
            void clear(draft).catch(() => setMessage("Impossible de retirer l’appel préparé."));
          }}>Retirer la préparation</Button>
        </div>
      </>}
      {message && <p role="status" className="text-sm">{message}</p>}
    </section>
  );
}
