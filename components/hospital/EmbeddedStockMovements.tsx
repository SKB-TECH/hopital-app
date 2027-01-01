"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

const labels = { RECEIPT: "Entrée", ISSUE: "Sortie" };
type MovementType = keyof typeof labels;
type Entry = { stockItemId: string; type: MovementType; quantity: string; reference: string };
type Stock = {
  copy: { rows: { id: string; sku: string; name: string; facilityName: string; unit: string; quantity: string }[]; savedAt: number; truncated: boolean } | null;
  pending: (Entry & { id: string; name: string; status: string; reviewReason?: string })[];
};

function desktop() {
  return (window as Window & { doclynEmbedded?: {
    discardStockMovement(id: string): Promise<Stock | null>;
    readStock(): Promise<Stock | null>;
    queueStockMovement(input: Entry): Promise<Stock>;
  } }).doclynEmbedded;
}

export function EmbeddedStockMovements({ standalone = false }: { standalone?: boolean }) {
  const [stock, setStock] = useState<Stock | null>(null);
  const [query, setQuery] = useState("");
  const [entry, setEntry] = useState<Entry>({ stockItemId: "", type: "RECEIPT", quantity: "", reference: "" });
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState<Stock["pending"][number]>();
  const [discardError, setDiscardError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    async function read() {
      const copy = await desktop()?.readStock().catch(() => null);
      if (active) { setStock(copy ?? null); setLoaded(true); }
    }
    void read();
    const timer = window.setInterval(read, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  if (!stock && !discard) return standalone
    ? <p role="status" className="text-sm text-muted-foreground">{loaded ? "Aucune copie du stock disponible sur ce poste." : "Chargement du stock local…"}</p> : null;

  const pendingIds = new Set((stock?.pending ?? []).map(({ stockItemId }) => stockItemId));
  const matching = stock?.copy?.rows.filter((row) => row.id === entry.stockItemId ||
    [row.name, row.sku, row.facilityName].join(" ").toLocaleLowerCase("fr").includes(query.trim().toLocaleLowerCase("fr"))) ?? [];
  const item = matching.find(({ id }) => id === entry.stockItemId);

  async function save() {
    const bridge = desktop();
    if (!bridge || saving) return;
    setSaving(true);
    setError("");
    try {
      setStock(await bridge.queueStockMovement({ ...entry, quantity: entry.quantity.trim().replace(",", ".") }));
      setEntry({ stockItemId: "", type: "RECEIPT", quantity: "", reference: "" });
    } catch {
      setError("Vérifiez la quantité, la référence et le stock disponible dans la copie locale.");
    } finally {
      setSaving(false);
    }
  }

  async function discardFailed() {
    const bridge = desktop();
    if (!bridge || !discard || saving) return;
    setSaving(true);
    setDiscardError("");
    try {
      setStock(await bridge.discardStockMovement(discard.id));
      setDiscard(undefined);
    } catch {
      setDiscardError("Ce mouvement ne peut plus être retiré.");
    } finally {
      setSaving(false);
    }
  }

  return <section className="space-y-4 rounded-lg border border-border bg-card p-4"
    data-doclyn-unsaved-input={(discard || (entry.stockItemId && (entry.quantity || entry.reference || saving))) ? "" : undefined}>
    <div>
      <h2 className="font-semibold">Mouvements de stock</h2>
      {stock?.copy && <p className="text-sm text-muted-foreground">Copie du {new Date(stock.copy.savedAt).toLocaleString("fr")}
        {stock.copy.truncated && " · Copie partielle"}</p>}
    </div>
    {stock?.copy && <>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="grid gap-1 text-sm">Rechercher un article
          <input type="search" className="rounded-md border border-input bg-background p-2"
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">Article
          <select className="rounded-md border border-input bg-background p-2" value={entry.stockItemId}
            onChange={(event) => setEntry({ ...entry, stockItemId: event.target.value })} required>
            <option value="">Sélectionner un article</option>
            {matching.map((row) => <option key={row.id} value={row.id} disabled={pendingIds.has(row.id)}>
              {row.name} · {row.sku} · {row.facilityName}
            </option>)}
          </select>
        </label>
        {item && <p className="sm:col-span-2 text-sm text-muted-foreground">Stock dans la copie locale · {item.quantity} {item.unit}</p>}
        <label className="grid gap-1 text-sm">Mouvement
          <select className="rounded-md border border-input bg-background p-2" value={entry.type}
            onChange={(event) => setEntry({ ...entry, type: event.target.value as MovementType })}>
            {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Quantité
          <input className="rounded-md border border-input bg-background p-2" inputMode="decimal" required
            value={entry.quantity} onChange={(event) => setEntry({ ...entry, quantity: event.target.value })} />
        </label>
        <label className="grid gap-1 text-sm">Référence du mouvement
          <input className="rounded-md border border-input bg-background p-2" maxLength={180} required
            value={entry.reference} onChange={(event) => setEntry({ ...entry, reference: event.target.value })} />
        </label>
        <div className="flex items-end"><Button type="submit" disabled={!item || saving}>Enregistrer sur ce poste</Button></div>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </>}
    {stock && stock.pending.length > 0 && <ul className="divide-y divide-border">
      {stock.pending.map((movement) => <li key={movement.id} className="py-2 text-sm">
        <p className="font-medium">{movement.name} · {labels[movement.type]} · {movement.quantity} · {movement.reference}</p>
        <p className={movement.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
          {movement.reviewReason ?? "En attente de transmission"}
        </p>
        {movement.status === "failed" && <Button variant="outline" size="sm" className="mt-2"
          onClick={() => { setDiscardError(""); setDiscard(movement); }}>Retirer de la file</Button>}
      </li>)}
    </ul>}
    <AlertDialog open={Boolean(discard)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Retirer ce mouvement local ?</AlertDialogTitle>
          <AlertDialogDescription>{discard?.name} · {discard?.reference}. La saisie sera supprimée de la file sur ce poste.</AlertDialogDescription>
        </AlertDialogHeader>
        {discardError && <p role="alert" className="text-sm text-destructive">{discardError}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setDiscard(undefined)}>Conserver</Button>
          <Button variant="destructive" disabled={saving} onClick={() => void discardFailed()}>Retirer de la file</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
