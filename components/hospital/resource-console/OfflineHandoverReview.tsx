"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Review = { id: string; kind?: "draft" | "signature"; shiftDate?: string; shift?: string; recipient?: string; reviewReason: string };
type Draft = Record<string, string>;
type Bridge = {
  dismissNursingHandoverSignature?: (input: { userId: string; id: string }) => Promise<Review[]>;
  nursingHandoverReviews?: (userId: string) => Promise<Review[]>;
  recoverNursingHandover?: (input: { userId: string; id: string }) => Promise<Draft | null>;
};

function handoverBridge() {
  return (window as Window & { doclynDesktop?: Bridge }).doclynDesktop;
}

export function OfflineHandoverReview({ userId, canCorrect, onCorrect }: {
  userId: string;
  canCorrect: boolean;
  onCorrect: (id: string, draft: Draft) => void;
}) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const read = handoverBridge()?.nursingHandoverReviews;
    if (!read || busy) return;
    let active = true;
    async function refresh() {
      const result = await read?.(userId).catch(() => undefined);
      if (active && result) setReviews(result);
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [userId, busy]);

  async function correct(id: string) {
    setBusy(true);
    setError("");
    try {
      const draft = await handoverBridge()?.recoverNursingHandover?.({ userId, id });
      if (!draft) throw new Error();
      onCorrect(id, draft);
    } catch {
      setError("Le brouillon est indisponible. Vérifiez votre accès aux transmissions de garde.");
    } finally {
      setBusy(false);
    }
  }

  async function dismiss(id: string) {
    const markRead = handoverBridge()?.dismissNursingHandoverSignature;
    if (!markRead) return;
    setBusy(true);
    setError("");
    try {
      setReviews(await markRead({ userId, id }));
    } catch {
      setError("Impossible de marquer cette signature comme lue.");
    } finally {
      setBusy(false);
    }
  }

  if (!reviews.length) return null;
  const shifts: Record<string, string> = { DAY: "Jour", EVENING: "Soir", NIGHT: "Nuit" };
  return (
    <section className="mb-5 rounded-lg border border-amber-300 bg-card p-4" aria-label="Transmissions de garde à vérifier">
      <h2 className="font-semibold">Transmissions de garde à vérifier</h2>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      <ul className="mt-2 divide-y divide-border text-sm">
        {reviews.map(({ id, kind, shiftDate, shift, recipient, reviewReason }) => <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div>
            <p className="font-medium">{[kind === "signature" ? "Signature refusée" : "Brouillon refusé", shiftDate?.split("-").reverse().join("/"), shift && shifts[shift], recipient].filter(Boolean).join(" · ")}</p>
            <p className="text-muted-foreground">{reviewReason}</p>
          </div>
          {kind === "signature"
            ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void dismiss(id)}>Marquer comme lu</Button>
            : <Button type="button" variant="outline" size="sm" disabled={busy || !canCorrect} onClick={() => void correct(id)}>Corriger le brouillon</Button>}
        </li>)}
      </ul>
    </section>
  );
}
