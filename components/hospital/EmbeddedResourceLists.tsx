"use client";

import { EmbeddedBloodRequests } from "./EmbeddedBloodRequests";
import { EmbeddedBloodReservations } from "./EmbeddedBloodReservations";
import { EmbeddedStockMovements } from "./EmbeddedStockMovements";
import { EmbeddedPacsSignatures } from "./EmbeddedPacsSignatures";
import { useEffect, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableTable } from "@/components/ui/resizable-table";

type PageIndex = { key: string; listKey?: string; title: string; page: number; pageSize?: number; filtered?: boolean; savedAt: number };
type LocalPage = PageIndex & { columns: string[]; rows: string[][] };
type ListBridge = {
  listTables(): Promise<PageIndex[]>;
  readTable(key: string): Promise<LocalPage | null>;
  back(): Promise<void>;
};

function bridge() {
  return (window as Window & { doclynEmbedded?: ListBridge }).doclynEmbedded;
}

function listKey(page: PageIndex) {
  return page.listKey ?? page.key.split(":", 2).join(":");
}

export function EmbeddedResourceLists() {
  const [section, setSection] = useState("");
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("section");
    if (requested && ["pacs", "blood-reservations", "blood-requests", "stock"].includes(requested)) setSection(requested);
  }, []);

  const [pages, setPages] = useState<PageIndex[]>();
  const [selected, setSelected] = useState("");
  const [copy, setCopy] = useState<{ key: string; value: LocalPage | null }>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    async function readIndex() {
      try {
        const results = await bridge()?.listTables() ?? [];
        if (!active) return;
        setPages(results.sort((left, right) => left.title.localeCompare(right.title, "fr") || left.page - right.page));
        setError(false);
      } catch {
        if (active) { setPages([]); setError(true); }
      }
    }
    void readIndex();
    const timer = window.setInterval(readIndex, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const entry = pages?.find(({ key }) => key === selected);
  const savedAt = entry?.savedAt;
  useEffect(() => {
    if (savedAt === undefined) return;
    let active = true;
    void (async () => {
      const value = await bridge()?.readTable(selected).catch(() => null);
      if (active) setCopy({ key: selected, value: value ?? null });
    })();
    return () => { active = false; };
  }, [selected, savedAt]);

  const page = entry && copy?.key === selected ? copy.value : undefined;
  const siblings = entry ? pages?.filter((item) => listKey(item) === listKey(entry)) ?? [] : [];
  const position = siblings.findIndex(({ key }) => key === selected);
  const search = query.trim().toLocaleLowerCase("fr");
  const rows = page?.rows.filter((row) => row.some((cell) => cell.toLocaleLowerCase("fr").includes(search))) ?? [];

  return (
    <main className="mx-auto max-w-[1680px] space-y-5 p-4 sm:p-5 lg:p-8">
      <header className="flex items-center gap-3">
        <Button size="icon" variant="outline" aria-label="Retour au menu local"
          onClick={() => void bridge()?.back().catch(() => {})}><ArrowLeft aria-hidden /></Button>
        <div>
          <h1 className="text-xl font-semibold">{section === "pacs" ? "Études imagerie PACS"
            : section === "blood-reservations" ? "Transfusions" : section === "blood-requests" ? "Demandes de produits sanguins" : section === "stock" ? "Articles et mouvements de stock" : "Listes téléchargées"}</h1>
          <p role="status" className="text-sm text-muted-foreground">Mode hors connexion</p>
        </div>
      </header>
      {(!section || section === "blood-requests") && <EmbeddedBloodRequests />}
      {(!section || section === "blood-reservations") && <EmbeddedBloodReservations />}
      {(!section || section === "stock") && <EmbeddedStockMovements standalone={section === "stock"} />}
      {(!section || section === "pacs") && <EmbeddedPacsSignatures />}
      {!section && <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
            Liste et page
            <select value={entry?.key ?? ""} disabled={!pages?.length}
              onChange={(event) => { setSelected(event.target.value); setQuery(""); }}
              className="h-10 max-w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="">Choisir une page</option>
              {pages?.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.title} · Page {item.page}{item.pageSize ? ` · ${item.pageSize} par page` : ""}
                  {item.filtered ? ` · Filtrée · ${new Date(item.savedAt).toLocaleString("fr")}` : ""}
                </option>
              ))}
            </select>
          </label>
          {page && <label className="flex h-10 items-center gap-2 rounded-md border border-input px-3">
            <Search className="size-4 text-muted-foreground" aria-hidden />
            <input type="search" aria-label="Rechercher dans la page" placeholder="Rechercher dans la page" value={query}
              onChange={(event) => setQuery(event.target.value)} className="min-w-0 bg-transparent text-sm outline-none" />
          </label>}
        </div>
        {page ? (
          <>
            <div className="overflow-x-auto">
              <ResizableTable storageKey={`embedded:${listKey(page)}`} className="w-full min-w-max text-sm">
                <thead className="bg-muted/55">
                  <tr>{page.columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr>
                </thead>
                <tbody>
                  {rows.map((cells, index) => <tr className="border-t border-border" key={index}>
                    {cells.map((cell, column) => <td className="max-w-lg whitespace-normal break-words" key={column}>{cell}</td>)}
                  </tr>)}
                  {!rows.length && <tr><td colSpan={page.columns.length} className="p-5 text-center text-muted-foreground">
                    {search ? "Aucun résultat dans cette page." : "Aucune ligne dans cette copie."}
                  </td></tr>}
                </tbody>
              </ResizableTable>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4">
              <p className="text-sm text-muted-foreground">Copie du {new Date(page.savedAt).toLocaleString("fr")}</p>
              <div className="flex items-center gap-3">
                <Button variant="outline" disabled={position <= 0} onClick={() => setSelected(siblings[position - 1].key)}>Précédent</Button>
                <span className="text-sm">Page {page.page}</span>
                <Button variant="outline" disabled={position < 0 || position >= siblings.length - 1}
                  onClick={() => setSelected(siblings[position + 1].key)}>Suivant</Button>
              </div>
            </div>
          </>
        ) : <p role="status" className="p-5 text-sm text-muted-foreground">
          {error ? "Impossible de lire les listes locales." : !pages ? "Chargement depuis SQLite…"
            : !pages.length ? "Aucune liste préparée sur ce poste."
            : !entry ? "Sélectionnez une page disponible."
            : copy?.key === selected ? "Cette copie n’est plus disponible." : "Chargement de la page…"}
        </p>}
      </section>}
    </main>
  );
}
