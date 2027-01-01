"use client";

import { useEffect, useRef, useState } from "react";
import { Expand, ImagePlus, Loader2, Upload } from "lucide-react";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";
import { Button } from "@/components/ui/button";

type ImagingAttachmentTarget = { userId: string; patientId: string; version: number };
type AttachmentStatus = { status: string; reviewReason?: string; canRetry?: boolean };
type ImageCopy = { type: string; data: string };

function imagingDesktopBridge() {
  return (window as Window & { doclynDesktop?: {
    connectionStatus?: () => Promise<{ online: boolean }>;
    queueImagingAttachment?: (input: ImagingAttachmentTarget & { orderId: string; data: string }) => Promise<boolean>;
    discardRejectedImagingAttachment?: (input: ImagingAttachmentTarget & { orderId: string }) => Promise<boolean>;
    retryImagingAttachment?: (input: ImagingAttachmentTarget & { orderId: string }) => Promise<AttachmentStatus | null>;
    imagingAttachmentStatus?: (input: ImagingAttachmentTarget & { orderId: string }) => Promise<AttachmentStatus | null>;
    readImagingAttachment?: (input: ImagingAttachmentTarget & { orderId: string }) => Promise<ImageCopy | null>;
  } }).doclynDesktop;
}

function encodeImage(image: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(image);
  });
}

export function ImagingImagePanel({ orderId, canUpload, expectedImage, offlineUserId, embedded, queuedStatus, portalTarget }: { orderId: string; canUpload: boolean; expectedImage?: boolean; offlineUserId?: string; embedded?: boolean; queuedStatus?: string; portalTarget?: ImagingAttachmentTarget }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [savedEmbedded, setSavedEmbedded] = useState(false);
  const [portalAttachment, setPortalAttachment] = useState<AttachmentStatus | null>(null);
  const activeStatus = portalAttachment?.status ?? queuedStatus;
  const savedLocally = savedEmbedded || Boolean(activeStatus);
  const [retryFile, setRetryFile] = useState<File>();
  const portalUserId = portalTarget?.userId;
  const portalPatientId = portalTarget?.patientId;
  const portalVersion = portalTarget?.version;
  const [loadFailed, setLoadFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const endpoint = `/imaging/orders/${orderId}/exam-image`;

  useEffect(() => {
    const getStatus = imagingDesktopBridge()?.imagingAttachmentStatus;
    if (!getStatus || !portalUserId || !portalPatientId || !portalVersion || uploading || embedded) return;
    const target = { userId: portalUserId, patientId: portalPatientId, version: portalVersion, orderId };
    let active = true;
    async function refresh() {
      try {
        const status = await getStatus?.(target);
        if (active) setPortalAttachment(status ?? null);
      } catch {
        // Keep the last status until Desktop responds again.
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [portalUserId, portalPatientId, portalVersion, orderId, uploading, embedded]);

  useEffect(() => {
    const request = new AbortController();
    let objectUrl = "";
    setUrl("");
    setLoading(true);
    setLoadFailed(false);
    const readImage = async () => {
      if (!offlineUserId && !embedded && !savedLocally) return (await api.get<Blob>(endpoint, { responseType: "blob", signal: request.signal })).data;
      const desktop = (window as Window & { doclynDesktop?: {
        readExamImage?: (input: { userId: string; orderId: string }) => Promise<{ type: string; data: string } | null>;
      } }).doclynDesktop;
      const local = (window as Window & { doclynEmbedded?: {
        examImage(id: string): Promise<{ type: string; data: string } | null>;
      } }).doclynEmbedded;
      const copy = embedded ? await local?.examImage(orderId)
        : offlineUserId ? await desktop?.readExamImage?.({ userId: offlineUserId, orderId })
          : savedLocally && portalUserId && portalPatientId && portalVersion
            ? await imagingDesktopBridge()?.readImagingAttachment?.({ userId: portalUserId, patientId: portalPatientId, version: portalVersion, orderId })
            : null;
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
  }, [endpoint, revision, expectedImage, offlineUserId, embedded, canUpload, savedLocally, portalUserId, portalPatientId, portalVersion, orderId]);

  async function upload(image: File) {
    if (!canUpload || uploading || savedLocally) return;
    setError("");
    setRetryFile(undefined);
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
        if (!await desktop?.attachImagingImage(orderId, await encodeImage(image))) throw new Error("Image indisponible pour cet examen.");
        setSavedEmbedded(true);
      } else {
        const desktop = imagingDesktopBridge();
        const connection = portalTarget && desktop?.queueImagingAttachment
          ? await desktop.connectionStatus?.().catch(() => undefined) : undefined;
        const queued = connection?.online === false && portalTarget && await desktop?.queueImagingAttachment?.({
          ...portalTarget, orderId, data: await encodeImage(image),
        });
        if (queued) setPortalAttachment({ status: "pending" });
        else await api.patch(endpoint, form);
      }
      setRevision((value) => value + 1);
    } catch (failure) {
      if (portalTarget && imagingDesktopBridge()?.queueImagingAttachment) setRetryFile(image);
      setError(userErrorMessage(failure, { fallback: "Impossible de joindre l’image de l’examen." }));
    } finally {
      setUploading(false);
    }
  }

  async function resubmitLocalImage() {
    const retry = imagingDesktopBridge()?.retryImagingAttachment;
    if (!retry || !portalTarget || uploading) return;
    setUploading(true);
    setError("");
    try {
      setPortalAttachment(await retry({ ...portalTarget, orderId }));
    } catch (failure) {
      setError(userErrorMessage(failure, { fallback: "Impossible de reprendre l’image locale." }));
    } finally {
      setUploading(false);
    }
  }

  async function discardLocalImage() {
    const discard = imagingDesktopBridge()?.discardRejectedImagingAttachment;
    if (!discard || !portalTarget || uploading
      || !window.confirm("Retirer l’image refusée de ce poste ? Cette action ne supprime pas l’image du dossier sur le serveur.")) return;
    setUploading(true);
    setError("");
    try {
      if (!await discard({ ...portalTarget, orderId })) throw new Error("L’image locale n’est plus disponible pour cette action.");
      setPortalAttachment(null);
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(userErrorMessage(failure, { fallback: "Impossible de retirer l’image de ce poste." }));
    } finally {
      setUploading(false);
    }
  }

  return <section className="overflow-hidden rounded-xl border bg-card" data-doclyn-unsaved-input={uploading || retryFile ? "" : undefined}>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10"><ImagePlus className="size-5" aria-hidden /></span>
        <h3 className="text-sm font-semibold sm:text-base">Image de l’examen</h3>
      </div>
      {url && !loadFailed && !offlineUserId && !embedded && !savedLocally && <div className="flex flex-wrap gap-2">
        {canUpload && <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => input.current?.click()}>{uploading ? "Téléversement…" : "Remplacer"}</Button>}
        <Button size="sm" variant="outline" asChild><a href={url} target="_blank" rel="noopener noreferrer"><Expand className="size-4" />Ouvrir en grand</a></Button>
      </div>}
    </header>
    <div className="space-y-3 p-4 sm:p-5">
      {savedLocally && <p role="status" className="text-sm text-muted-foreground">
        {activeStatus === "failed" ? portalAttachment?.reviewReason ?? "Synchronisation de l’image à vérifier." : "Image enregistrée sur ce poste, en attente de transmission."}
      </p>}
      {canUpload && portalAttachment?.canRetry && (
        <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => void resubmitLocalImage()}>
          Réutiliser l’image locale
        </Button>
      )}
      {portalTarget && portalAttachment?.status === "failed" && (
        <Button type="button" size="sm" variant="ghost" disabled={uploading} onClick={() => void discardLocalImage()}>
          Retirer l’image refusée de ce poste
        </Button>
      )}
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
      {retryFile && <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => void upload(retryFile)}>Réessayer de joindre l’image</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => { setRetryFile(undefined); setError(""); }}>Retirer le fichier sélectionné</Button>
      </div>}
      {error && <p role="alert" className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}
    </div>
  </section>;
}
