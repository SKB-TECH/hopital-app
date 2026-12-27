"use client";

import { useEffect, useState } from "react";
import { ImagePlus } from "lucide-react";
import { api } from "@/shared/lib/http/api";
import { userErrorMessage } from "@/shared/lib/http/user-error";
import { Button } from "@/components/ui/button";

export function ImagingImagePanel({ orderId, canUpload }: { orderId: string; canUpload: boolean }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [revision, setRevision] = useState(0);
  const endpoint = `/imaging/orders/${orderId}/exam-image`;

  useEffect(() => {
    const request = new AbortController();
    let objectUrl = "";
    setUrl("");
    setLoading(true);
    api.get<Blob>(endpoint, { responseType: "blob", signal: request.signal }).then(({ data }) => {
      if (request.signal.aborted) return;
      objectUrl = URL.createObjectURL(data);
      setUrl(objectUrl);
    }).catch((failure) => {
      if (!request.signal.aborted && failure?.response?.status !== 404) {
        setError("Impossible de charger l’image de l’examen.");
      }
    }).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => {
      request.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [endpoint, revision]);

  async function upload(image: File) {
    setError("");
    if (!["image/png", "image/jpeg"].includes(image.type) || image.size > 3_000_000) {
      setError("Choisissez une image JPEG ou PNG de 3 Mo maximum.");
      return;
    }
    const form = new FormData();
    form.append("image", image);
    setUploading(true);
    try {
      await api.patch(endpoint, form);
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(userErrorMessage(failure, { fallback: "Impossible de joindre l’image de l’examen." }));
    } finally {
      setUploading(false);
    }
  }

  return <section className="space-y-3 rounded-lg border bg-card p-4">
    <h3 className="flex items-center gap-2 font-semibold"><ImagePlus className="size-4" />Image de l’examen</h3>
    {loading ? <p role="status" className="text-sm text-muted-foreground">Chargement…</p> : url
      ? <img src={url} alt="Image jointe à l’examen d’imagerie" className="max-h-96 w-full rounded border bg-muted object-contain" />
      : <p className="text-sm text-muted-foreground">Aucune image jointe.</p>}
    {canUpload && <div className="space-y-2">
      <label className="block text-sm font-medium" htmlFor={`exam-image-${orderId}`}>{uploading ? "Téléversement…" : url ? "Remplacer l’image" : "Joindre une image"}</label>
      <input id={`exam-image-${orderId}`} type="file" accept="image/png,image/jpeg" disabled={uploading} className="w-full text-sm file:mr-3 file:rounded-md file:border file:bg-card file:px-3 file:py-2" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void upload(file);
      }} />
      <p className="text-xs text-muted-foreground">JPEG ou PNG · 3 Mo maximum</p>
    </div>}
    {url && <Button size="sm" variant="outline" asChild><a href={url} target="_blank" rel="noopener noreferrer">Ouvrir en grand</a></Button>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
