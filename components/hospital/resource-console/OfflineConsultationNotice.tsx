"use client";

import { useEffect, useState } from "react";

type PendingConsultation = { id: string; patientName: string; serviceName: string; reviewReason?: string };

export function OfflineConsultationNotice({ userId }: { userId: string }) {
  const [result, setResult] = useState<{ owner: string; rows: PendingConsultation[] }>();
  useEffect(() => {
    const desktop = (window as Window & { doclynDesktop?: {
      pendingConsultations?: (id: string) => Promise<PendingConsultation[]>;
    } }).doclynDesktop;
    const readPending = desktop?.pendingConsultations;
    if (!readPending) return;
    let active = true;
    async function read() {
      const rows = await readPending?.(userId).catch(() => []);
      if (active) setResult({ owner: userId, rows: rows ?? [] });
    }
    void read();
    const timer = window.setInterval(read, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [userId]);

  if (result?.owner !== userId || !result.rows.length) return null;
  return (
    <section className="mb-5 rounded-lg border border-amber-300 bg-card p-4" aria-label="Prises en charge préparées hors connexion">
      <h2 className="font-semibold">Prises en charge préparées hors connexion</h2>
      <ul className="mt-2 divide-y divide-border text-sm">
        {result.rows.map(({ id, patientName, serviceName, reviewReason }) => <li key={id} className="py-2">
          {patientName} · {serviceName} · {reviewReason ?? "En attente de validation"}
        </li>)}
      </ul>
    </section>
  );
}
