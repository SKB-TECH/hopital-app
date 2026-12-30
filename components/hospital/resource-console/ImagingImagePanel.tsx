"use client";

import { useEffect, useRef, useState } from "react";
import { Expand, ImagePlus, Loader2, Upload } from "lucide-react";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";
import { Button } from "@/components/ui/button";

export function ImagingImagePanel({ orderId, canUpload, expectedImage, offlineUserId, embedded, queuedStatus }: { orderId: string; canUpload: boolean; expectedImage?: boolean; offlineUserId?: string; embedded?: boolean; queuedStatus?: string }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [savedLocally, setSavedLocally] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const endpoint = `/imaging/orders/${orderId}/exam-image`;

  useEffect(() => {
    const request = new AbortController();
    let objectUrl = "";
    setUrl("");
    setLoading(true);
    setLoadFailed(false);
    const readImage = async () => {
      if (!offlineUserId && !embedded) return (await api.get<Blob>(endpoint, { responseType: "blob", signal: request.signal })).data;
      const desktop = (window as Window & { doclynDesktop?: {
        readExamImage?: (input: { userId: string; orderId: string }) => Promise<{ type: string; data: string } | null>;
      } }).doclynDesktop;
      const local = (window as Window & { doclynEmbedded?: {
        examImage(id: string): Promise<{ type: string; data: string } | null>;
      } }).doclynEmbedded;
      const copy = embedded ? await local?.examImage(orderId)
        : offlineUserId ? await desktop?.readExamImage?.({ userId: offlineUserId, orderId }) : null;
      if (!copy && canUpload && !expectedImage && !savedLocally) return null;
      if (!copy) throw new Error("Copie locale indisponible.");
      const bytes = Uint8Array.from(atob(copy.data), (character) => character.charCodeAt(0));
      return new Blob([bytes], { type: copy.type });
    };
    readImage().then((data) => {
      if (request.signal.aborted) return;
      if (!data) return;
      if (!data.size || !["image/png", "image/jpeg"].includes(data.type)) {
        setLoadFailed(true);
        return;
      }
      objectUrl = URL.createObjectURL(data);
      setUrl(objectUrl);
    }).catch((failure) => {
      if (!request.signal.aborted && (failure?.response?.status !== 404 || expectedImage)) {
        setLoadFailed(true);
      }
    }).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => {
      request.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [endpoint, revision, expectedImage, offlineUserId, embedded, canUpload, savedLocally]);

  async function upload(image: File) {
    if (!canUpload || uploading || savedLocally) return;
    setError("");
    if (!["image/png", "image/jpeg"].includes(image.type) || image.size > 3_000_000) {
      setError("Choisissez une image JPEG ou PNG de 3 Mo maximum.");
      return;
    }
    const form = new FormData();
    form.append("image", image);
    setUploading(true);
    try {
      if (embedded) {
        const desktop = (window as Window & { doclynEmbedded?: {
          attachImagingImage(id: string, data: string): Promise<boolean>;
        } }).doclynEmbedded;
        const encoded = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(image);
        });
        if (!await desktop?.attachImagingImage(orderId, encoded)) throw new Error("Image indisponible pour cet examen.");
        setSavedLocally(true);
      } else {
        await api.patch(endpoint, form);
      }
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(userErrorMessage(failure, { fallback: "Impossible de joindre l’image de l’examen." }));
    } finally {
      setUploading(false);
    }
  }

  return <section className="overflow-hidden rounded-xl border bg-card">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10"><ImagePlus className="size-5" aria-hidden /></span>
        <h3 className="text-sm font-semibold sm:text-base">Image de l’examen</h3>
      </div>
      {url && !loadFailed && !offlineUserId && !embedded && <div className="flex flex-wrap gap-2">
        {canUpload && <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => input.current?.click()}>{uploading ? "Téléversement…" : "Remplacer"}</Button>}
        <Button size="sm" variant="outline" asChild><a href={url} target="_blank" rel="noopener noreferrer"><Expand className="size-4" />Ouvrir en grand</a></Button>
      </div>}
    </header>
    <div className="space-y-3 p-4 sm:p-5">
      {(queuedStatus || savedLocally) && <p role="status" className="text-sm text-muted-foreground">
        {queuedStatus === "failed" ? "Synchronisation de l’image à vérifier." : "Image enregistrée sur ce poste, en attente de transmission."}
      </p>}
      {canUpload && !savedLocally && <input ref={input} type="file" accept="image/png,image/jpeg" disabled={uploading} className="hidden" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void upload(file);
      }} />}
      {loading ? <p role="status" className="flex items-center gap-2 rounded-lg bg-muted/40 px-4 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Chargement de l’image…</p>
        : loadFailed ? <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-destructive">{offlineUserId || embedded ? "Aucune copie locale de cette image n’est disponible." : "Impossible de charger l’image de l’examen."}</p><Button type="button" size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>Réessayer</Button></div>
        : url ? <img src={url} onError={() => setLoadFailed(true)} alt="Image jointe à l’examen d’imagerie" className="max-h-96 w-full rounded-lg border bg-muted/40 object-contain" />
        : canUpload && !savedLocally ? <div
          className={`flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-7 text-center transition-colors ${dragOver ? "border-primary bg-primary/10" : "border-border bg-muted/30"}`}
          onDragOver={(event) => { event.preventDefault(); if (!uploading) setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragOver(false);
            if (event.dataTransfer.files.length === 1) void upload(event.dataTransfer.files[0]);
            else if (event.dataTransfer.files.length > 1) setError("Joignez une seule image par examen.");
          }}>
          {uploading ? <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /> : <Upload className="size-6 text-muted-foreground" aria-hidden />}
          <p className="text-sm font-medium">{uploading ? "Téléversement de l’image…" : "Déposez l’image de l’examen ici"}</p>
          <p className="text-xs text-muted-foreground">JPEG ou PNG · 3 Mo maximum</p>
          <Button type="button" size="sm" className="mt-1" disabled={uploading} onClick={() => input.current?.click()}>Choisir une image</Button>
        </div> : <p className="rounded-lg bg-muted/30 p-4 text-sm text-muted-foreground">Aucune image jointe.</p>}
      {error && <p role="alert" className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}
    </div>
  </section>;
}
