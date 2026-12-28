"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";

export type LinkedDocument = { id: string; title: string; issuedAt: string };
type DocumentPage = { data: (LinkedDocument & { patientId: string })[]; meta: { pages: number } };

export function SpecialtyDocuments({ endpoint, patientId, locale, documents, editable, onLinked }: {
  endpoint: string;
  patientId: string;
  locale: string;
  documents: LinkedDocument[];
  editable: boolean;
  onLinked: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<DocumentPage>();
  const [documentId, setDocumentId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!open || !editable) return;
    const request = new AbortController();
    setResult(undefined);
    setError("");
    api.get<DocumentPage>("/emr/documents", { params: { patientId, page, limit: 20 }, signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setResult(data); })
      .catch((failure) => { if (!request.signal.aborted) setError(userErrorMessage(failure)); });
    return () => request.abort();
  }, [editable, open, page, patientId, revision]);

  function close() {
    setOpen(false);
    setPage(1);
    setResult(undefined);
    setDocumentId("");
    setError("");
  }

  async function linkDocument() {
    setSaving(true);
    setError("");
    try {
      await api.patch(`${endpoint}/documents/${encodeURIComponent(documentId)}`, {});
      close();
      onLinked();
    } catch (failure) {
      setError(userErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  const options = result?.data.filter((row) => row.patientId === patientId && !documents.some((item) => item.id === row.id)) ?? [];

  return (
    <section className="space-y-3 border-t border-border px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">Documents du suivi</h4>
        {editable && !open && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Associer un document</Button>}
      </div>
      {documents.length === 0 ? <p className="text-sm text-muted-foreground">Aucun document associé.</p> : (
        <ul className="space-y-2">
          {documents.map(({ id, title }) => <li key={id}>
            <Link href={`/${locale}/hospital/emr?resource=documents&document=${encodeURIComponent(id)}`}
              className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
              <FileText className="size-4 shrink-0" aria-hidden />{title}
            </Link>
          </li>)}
        </ul>
      )}
      {open && editable && <form className="space-y-3 rounded-lg border border-border bg-muted/40 p-3"
        onSubmit={(event) => { event.preventDefault(); if (documentId && !saving) void linkDocument(); }}>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!result ? error ?
          <Button type="button" size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>Réessayer</Button> :
          <p role="status" className="text-sm text-muted-foreground">Chargement des documents…</p> : options.length > 0 ? (
          <label className="block space-y-1 text-sm">
            <span>Document du patient</span>
            <select className="h-10 w-full rounded-md border border-input bg-card px-3" value={documentId}
              disabled={saving} onChange={(event) => setDocumentId(event.target.value)}>
              <option value="">Sélectionner un document</option>
              {options.map(({ id, title, issuedAt }) => <option key={id} value={id}>
                {title}{issuedAt ? ` · ${new Date(issuedAt).toLocaleDateString("fr")}` : ""}
              </option>)}
            </select>
          </label>
        ) : <p className="text-sm text-muted-foreground">Aucun document à associer sur cette page.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {result && result.meta.pages > 1 && <>
            <Button type="button" size="sm" variant="outline" disabled={saving || page <= 1}
              onClick={() => { setDocumentId(""); setPage(page - 1); }}>Précédent</Button>
            <Button type="button" size="sm" variant="outline" disabled={saving || page >= result.meta.pages}
              onClick={() => { setDocumentId(""); setPage(page + 1); }}>Suivant</Button>
          </>}
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={close}>Annuler</Button>
          <Button type="submit" size="sm" disabled={!documentId || saving}>{saving ? "Enregistrement…" : "Associer"}</Button>
        </div>
      </form>}
    </section>
  );
}
