"use client";

import { Select, SelectOption } from "@/components/ui/select";
import { AccountingLinesField } from "./AccountingLinesField";

import { useEffect, useRef, useState } from "react";
import { BadgeDollarSign, Camera, Loader2, Plus, Trash2, UploadCloud } from "lucide-react";
import type { HospitalField } from "@/shared/types/hospital.types";
import { api } from "@/shared/lib/http/api";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import { examServiceType } from "@/shared/lib/pricing-catalog";
import Autocomplete, { type AutocompleteOption } from "@/components/ui/autocomplete";
import RichTextEditor from "@/components/forms/RichTextEditor";
import { formatValue, normalizeRows, relationLabel } from "./utils";
import { Odontogram } from "./Odontogram";
import { DialysisMachineField } from "./DialysisMachineField";
import { ModulePermissionsEditor } from "./ModulePermissionsEditor";

export function FieldInput({ field, value, onChange, locale = "fr", form, encounterId }: { encounterId?: string; field: HospitalField; value: any; onChange: (value: any) => void; locale?: string; form?: Record<string, any> }) {
  const base = "w-full rounded-md border border-input bg-card px-3 py-3 text-sm text-foreground focus:border-ring";
  const autoBase = "w-full rounded-md border border-dashed border-input bg-muted px-3 py-3 text-sm text-muted-foreground";
  const [options, setOptions] = useState<AutocompleteOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastAutoPaymentRef = useRef("");

  const reference = field.reference;
  const searchesServer = reference?.endpoint === "/users" || reference?.endpoint === "/pharmacy/medicines";
  const [referenceSearch, setReferenceSearch] = useState("");
  const [selectedReference, setSelectedReference] = useState<AutocompleteOption>();
  const [referenceError, setReferenceError] = useState(false);

  useEffect(() => {
    if (!reference) return;
    const controller = new AbortController();
    setLoading(true);
    setReferenceError(false);
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.get(reference.endpoint, {
          signal: controller.signal,
          params: searchesServer ? { page: 1, limit: 25, search: referenceSearch.trim() || undefined } : undefined,
        });
        if (controller.signal.aborted) return;
        const rows = normalizeRows(response.data);
        setOptions((reference.filter ? rows.filter(reference.filter) : rows).map((row) => ({
          id: String(row[reference.valueKey ?? "id"] ?? ""),
          label: relationLabel(row, reference.labelKeys),
          description: relationLabel(row, reference.descriptionKeys ?? []),
          status: field.name === "bedId" ? String(row.occupancyStatus ?? row.occupancy_status ?? "") : undefined,
          patientName: field.name === "bedId" ? String(row.patientName ?? row.patient_name ?? "") : undefined,
          disabled: field.name === "bedId" && String(row.occupancyStatus ?? row.occupancy_status ?? "").toUpperCase() === "OCCUPIED",
        })).filter((option) => option.id));
      } catch {
        if (!controller.signal.aborted) {
          setOptions([]);
          setReferenceError(true);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, searchesServer && referenceSearch.trim() ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [reference, referenceSearch, searchesServer]);

  const [customChoice, setCustomChoice] = useState(false);
  const isCustomValue = customChoice || (Boolean(value) && !(field.options ?? []).some((option) => option.value === value));
  const selectedValues = Array.isArray(value) ? value : typeof value === "string" && value ? [value] : [];

  useEffect(() => {
    if (videoRef.current && cameraStream) videoRef.current.srcObject = cameraStream;
  }, [cameraStream]);

  useEffect(() => {
    if (field.name === "billingServiceCode" && !value && options.length === 1) onChange(options[0].id);
  }, [field.name, onChange, options, value]);

  useEffect(() => () => stopCamera(), []);

  useEffect(() => {
    if (!form?.patientId || field.name !== "insuranceRate") return;
    if (Number(value || 0) > 0) return;
    let mounted = true;
    api.get("/insurance/coverages", { params: { patientId: form.patientId, limit: 1 } })
      .then((response) => {
        if (!mounted) return;
        const coverage = normalizeRows(response.data).find((item) => String(item.status ?? "").toUpperCase() === "ACTIVE") ?? normalizeRows(response.data)[0];
        const rate = Number(coverage?.coverageRate ?? coverage?.coverage_rate ?? 0);
        if (Number.isFinite(rate) && rate > 0) onChange(rate);
      })
      .catch(() => undefined);
    return () => { mounted = false; };
  }, [field.name, form?.patientId]);

  useEffect(() => {
    if (field.name !== "paidAmount") return;
    const total = pharmacySaleTotal(form?.lines);
    if (total <= 0) return;
    const insuranceRate = Math.max(0, Math.min(100, Number(form?.insuranceRate ?? 0)));
    const mutualRate = Math.max(0, Math.min(100, Number(form?.mutualRate ?? 0)));
    const due = Math.max(0, Math.round((total - total * insuranceRate / 100 - total * mutualRate / 100) * 100) / 100);
    const current = String(value ?? "");
    const next = String(due);
    if (!current || Number(current) === 0 || current === lastAutoPaymentRef.current) {
      lastAutoPaymentRef.current = next;
      onChange(due);
    }
  }, [field.name, form?.lines, form?.insuranceRate, form?.mutualRate]);

  const uploadFile = async (file: File) => {
    setUploadingFile(true);
    try {
      const response = await api.post("/files/upload-url", { fileName: file.name, contentType: file.type || "application/octet-stream", size: file.size, patientId: form?.patientId || undefined });
      const upload = response.data;
      const body = new FormData();
      Object.entries(upload.fields ?? {}).forEach(([key, item]) => body.append(key, String(item)));
      body.append("file", file);
      const cloudinaryResponse = await fetch(upload.url, { method: upload.method || "POST", body });
      const result = await cloudinaryResponse.json();
      if (!cloudinaryResponse.ok) throw new Error(result?.error?.message || "Upload Cloudinary impossible");
      const payload = {
        provider: "cloudinary",
        fileId: upload.file?.id,
        fileName: file.name,
        contentType: file.type,
        size: file.size,
        url: result.secure_url,
        publicId: result.public_id,
        resourceType: result.resource_type,
      };
      onChange(field.name === "url" || field.name.toLowerCase().includes("url") ? result.secure_url : payload);
    } finally {
      setUploadingFile(false);
    }
  };

  const startCamera = async () => {
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Caméra non disponible dans ce navigateur.");
      return;
    }
    setCameraStarting(true);
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 960 } }, audio: false });
      setCameraStream(stream);
    } catch {
      setCameraError("Autorisez l'accès caméra pour capturer la photo.");
    } finally {
      setCameraStarting(false);
    }
  };

  const stopCamera = () => {
    setCameraStream((stream) => {
      stream?.getTracks().forEach((track) => track.stop());
      return null;
    });
  };

  const captureCameraPhoto = async () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 720;
    canvas.height = video.videoHeight || 720;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) return;
    stopCamera();
    await uploadFile(new File([blob], `${field.name}-${Date.now()}.jpg`, { type: "image/jpeg" }));
  };

  if (field.type === "odontogram") return <Odontogram value={value} onChange={onChange} />;
  if (field.type === "dialysis-machine") {
    return <DialysisMachineField value={value} onChange={onChange} scheduledAt={form?.scheduledAt}
      plannedMinutes={form?.plannedMinutes} encounterId={encounterId} />;
  }

  if (field.type === "module-permissions") {
    return (
      <div className="md:col-span-2">
        <p className="mb-2 text-sm font-semibold text-foreground">{field.label}</p>
        <ModulePermissionsEditor value={value} roles={form?.roles} organizationId={form?.organizationId} onChange={onChange} locale={locale} />
      </div>
    );
  }

  return (
    <label className={field.type === "accounting-lines" || field.type === "multiselect" || field.type === "richtext" || field.type === "json" || field.type === "price-list-items" || field.type === "purchase-order-items" || field.type === "dispensation-items" || field.type === "prescription-items" || field.type === "pharmacy-sale-items" || field.type === "lab-test-items" || field.type === "lab-result" || ["address", "emergencyContact"].includes(field.name) ? "block md:col-span-2" : "block"}>
      <span className="mb-2 block text-sm font-semibold text-foreground">{field.label}{field.required ? <span className="ml-1 text-destructive">*</span> : null}</span>
      {field.autoGenerated ? (
        <input value={value ? formatValue(value) : locale === "en" ? "Generated automatically" : "Généré automatiquement"} readOnly className={autoBase} />
      ) : field.type === "accounting-lines" ? (
        <AccountingLinesField value={value} onChange={onChange} locale={locale} />
      ) : field.type === "price-list-items" ? (
        <PriceListItemsField value={value} onChange={onChange} locale={locale} form={form} />
      ) : field.type === "purchase-order-items" ? (
        <PurchaseOrderItemsField value={value} onChange={onChange} locale={locale} facilityId={form?.facilityId} />
      ) : field.type === "dispensation-items" ? (
        <DispensationItemsField value={value} onChange={onChange} locale={locale} />
      ) : field.type === "prescription-items" ? (
        <PrescriptionItemsField value={value} onChange={onChange} locale={locale} />
      ) : field.type === "pharmacy-sale-items" ? (
        <PharmacySaleItemsField value={value} onChange={onChange} locale={locale} currency={String(form?.currency || "CDF")} />
      ) : field.type === "lab-test-items" ? (
        <LabTestItemsField value={value} onChange={onChange} locale={locale} />
      ) : field.type === "lab-result" ? (
        <LabResultField value={value} onChange={onChange} locale={locale} />
      ) : field.reference ? (
        <Autocomplete value={String(value ?? "")} options={options} isLoading={loading} placeholder={field.placeholder || `${locale === "en" ? "Select" : "Sélectionner"} ${field.label.toLowerCase()}`} searchPlaceholder={`${locale === "en" ? "Search" : "Rechercher"} ${field.label.toLowerCase()}`} emptyText={referenceError ? (locale === "en" ? "Options unavailable" : "Liste indisponible") : (locale === "en" ? "No result" : "Aucun résultat")} onSearchChange={searchesServer ? setReferenceSearch : undefined} selectedLabel={selectedReference?.id === String(value ?? "") ? selectedReference.label : undefined} onSelect={(option) => { setSelectedReference(option); onChange(option.id); }} showIdFallback={false} variant={field.name === "bedId" ? "bed" : "default"} />
      ) : field.type === "multiselect" ? (
        <div className="grid gap-2 border border-border bg-muted/55 p-3 md:grid-cols-2">
          {(field.options ?? []).map((option) => {
            const checked = selectedValues.includes(option.value);
            return (
              <label key={option.value} className={`flex items-center gap-2 border bg-card px-3 py-2 text-xs font-black ${checked ? "border-blue-700 text-blue-800" : "border-border text-slate-700"}`}>
                <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked ? [...selectedValues, option.value] : selectedValues.filter((item) => item !== option.value))} />
                {option.label}
              </label>
            );
          })}
        </div>
      ) : field.type === "select" && field.allowCustom ? (
        <div className="space-y-2">
          <Select aria-label={field.label} value={isCustomValue ? "__custom__" : String(value ?? "")}
            onValueChange={(selection) => {
              setCustomChoice(selection === "__custom__");
              onChange(selection === "__custom__" ? "" : selection);
            }} className={base}>
            <SelectOption value="">{locale === "en" ? "Select an option" : "Sélectionner une option"}</SelectOption>
            {(field.options ?? []).map((option) => <SelectOption key={option.value} value={option.value}>{option.label}</SelectOption>)}
            <SelectOption value="__custom__">{locale === "en" ? "Custom entry" : "Saisie libre"}</SelectOption>
          </Select>
          {isCustomValue && <input aria-label={field.label} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)}
            placeholder={locale === "en" ? "Enter a value" : "Saisir une valeur"} className={base} />}
        </div>
      ) : field.type === "select" ? (
        <Select aria-label={field.label} value={String(value ?? "")} onValueChange={onChange} className={base}>
          <SelectOption value="" disabled={field.required}>{locale === "en" ? "Select an option" : "Sélectionner une option"}</SelectOption>
          {(field.options ?? []).map((option) => <SelectOption key={option.value} value={option.value}>{option.label}</SelectOption>)}
        </Select>
      ) : field.type === "richtext" ? (
        <RichTextEditor value={String(value ?? "")} onChange={onChange} minHeight="min-h-32" />
      ) : field.type === "json" ? (
        <RichTextEditor value={jsonValueToEditor(value)} onChange={onChange} minHeight="min-h-32" />
      ) : field.type === "file" || field.type === "image" ? (
        <div className="space-y-3">
          <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-input bg-muted/55 px-4 py-5 text-center hover:border-ring hover:bg-card focus-within:ring-2 focus-within:ring-ring">
            {imagePreview(value) ? (
              <img src={imagePreview(value)} alt={field.label} className="h-28 w-28 border border-border object-cover" />
            ) : uploadingFile ? (
              <Loader2 className="size-6 animate-spin text-blue-700" />
            ) : field.type === "image" ? (
              <Camera className="size-7 text-muted-foreground" />
            ) : (
              <UploadCloud className="size-6 text-muted-foreground" />
            )}
            <span className="text-sm font-black text-slate-800">{uploadingFile ? "Téléversement..." : field.type === "image" ? "Capturer ou importer la photo" : "Ajouter un document"}</span>
            <span className="text-xs font-semibold text-muted-foreground">{field.placeholder || (field.type === "image" ? "Caméra, PNG ou JPG" : "PDF, image, DICOM ou document")}</span>
            <input type="file" accept={field.type === "image" ? "image/*" : "application/pdf,image/*,text/plain,application/dicom,.dcm"} capture={field.type === "image" ? "user" : undefined} className="sr-only" disabled={uploadingFile} onChange={(event) => event.target.files?.[0] && uploadFile(event.target.files[0])} />
          </label>
          {field.type === "image" ? (
            <div className="space-y-3">
              {!cameraStream ? (
                <button type="button" onClick={startCamera} disabled={cameraStarting || uploadingFile} className="inline-flex w-full items-center justify-center gap-2 border border-blue-700 bg-card px-4 py-3 text-sm font-black text-blue-800 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60">
                  {cameraStarting ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}
                  Prendre une photo avec la caméra
                </button>
              ) : (
                <div className="grid gap-3 border border-border bg-slate-950 p-3">
                  <video ref={videoRef} autoPlay playsInline muted className="max-h-72 w-full bg-black object-cover" />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button type="button" onClick={captureCameraPhoto} disabled={uploadingFile} className="inline-flex items-center justify-center gap-2 bg-blue-700 px-4 py-3 text-sm font-black text-white hover:bg-blue-800">
                      {uploadingFile ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}
                      Capturer
                    </button>
                    <button type="button" onClick={stopCamera} className="border border-white/30 px-4 py-3 text-sm font-black text-white hover:bg-white/10">
                      Annuler
                    </button>
                  </div>
                </div>
              )}
              {cameraError ? <p className="border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-black text-amber-800">{cameraError}</p> : null}
            </div>
          ) : null}
          {value ? <div className="border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-800">{field.type === "image" ? `${field.label} attachée` : typeof value === "string" ? value : value.fileName || value.url || "Document joint"}</div> : null}
        </div>
      ) : field.type === "color" ? (
        <div className="flex items-center gap-3">
          <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(String(value ?? "")) ? String(value) : "#1d4ed8"} onChange={(event) => onChange(event.target.value)} className="rounded-md h-12 w-16 cursor-pointer border border-border bg-card p-1" />
          <input type="text" value={value ?? ""} onChange={(event) => onChange(event.target.value)} placeholder={field.placeholder || "#1d4ed8"} className={base} />
        </div>
      ) : field.type === "textarea" ? (
        <textarea value={typeof value === "string" ? value : JSON.stringify(value ?? {}, null, 2)} onChange={(event) => onChange(event.target.value)} placeholder={field.placeholder} className={`${base} h-28 text-sm`} />
      ) : field.type === "checkbox" ? (
        <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
      ) : (
        <input type={field.type === "number" ? "number" : field.type === "date" ? "date" : field.type === "datetime" ? "datetime-local" : field.name === "password" || field.name.toLowerCase().includes("pin") ? "password" : "text"} value={value ?? ""} onChange={(event) => {
          if (field.name === "paidAmount") lastAutoPaymentRef.current = "";
          onChange(field.type === "number" ? Number(event.target.value) : event.target.value);
        }} placeholder={field.name === "password" ? (locale === "en" ? "Minimum 10 characters" : "Minimum 10 caractères") : field.name.toLowerCase().includes("pin") ? "4 à 8 chiffres" : field.placeholder} className={base} />
      )}
    </label>
  );
}

function pharmacySaleTotal(lines: any) {
  const rows = Array.isArray(lines) ? lines : [];
  return rows.reduce((sum, row) => sum + Number(row.quantity || 0) * Number(row.unitPrice || 0), 0);
}

function LabTestItemsField({ value, onChange, locale }: { value: any; onChange: (value: any) => void; locale: string }) {
  const rows = Array.isArray(value) ? value : [];
  const [services, setServices] = useState<any[]>([]);
  useEffect(() => {
    let mounted = true;
    api.get("/pricing/catalog").then((response) => {
      if (!mounted) return;
      setServices(normalizeRows(response.data).filter((service) => examServiceType(service) === "LABORATORY"));
    }).catch(() => mounted && setServices([]));
    return () => { mounted = false; };
  }, []);
  const update = (index: number, patch: Record<string, unknown>) => onChange(rows.map((row: any, rowIndex: number) => rowIndex === index ? { ...row, ...patch } : row));
  const add = () => onChange([...rows, { code: "", name: "", department: "LABORATORY" }]);
  const remove = (index: number) => onChange(rows.filter((_: any, rowIndex: number) => rowIndex !== index));
  return <div className="space-y-3">
    {rows.map((row: any, index: number) => <div key={index} className="grid gap-3 rounded-lg border border-border bg-card p-4 md:grid-cols-[minmax(0,1fr)_180px_44px]">
      <div>
        <span className="mb-1.5 block text-xs font-semibold text-muted-foreground">Analyse / prestation</span>
        <Select value={row.serviceCode ?? ""} onValueChange={(code) => { const service = services.find((item) => String(item.code) === code); update(index, { code: code.replace(/^LAB:/i, ""), serviceCode: code, name: service?.name ?? code }); }} className="w-full">
          <SelectOption value="">Choisir une analyse</SelectOption>
          {services.map((service) => <SelectOption key={service.id} value={service.code}>{service.name} · {service.code}</SelectOption>)}
        </Select>
      </div>
      <div>
        <span className="mb-1.5 block text-xs font-semibold text-muted-foreground">Discipline</span>
        <Select value={row.department ?? "LABORATORY"} onValueChange={(department) => update(index, { department })} className="w-full">
          {["HEMATOLOGY", "BIOCHEMISTRY", "MICROBIOLOGY", "IMMUNOLOGY", "PARASITOLOGY", "TOXICOLOGY", "LABORATORY"].map((item) => <SelectOption key={item} value={item}>{item}</SelectOption>)}
        </Select>
      </div>
      <button type="button" onClick={() => remove(index)} className="mt-6 flex size-10 items-center justify-center rounded-md border border-border text-slate-500 hover:bg-red-50 hover:text-red-700"><Trash2 className="size-4" /></button>
    </div>)}
    {!services.length ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Configurez les analyses dans Tarification → Prestations avec la catégorie LABORATOIRE.</p> : null}
    <button type="button" onClick={add} className="inline-flex h-10 items-center gap-2 rounded-md border border-blue-300 bg-white px-4 text-sm font-semibold text-blue-800 hover:bg-blue-50"><Plus className="size-4" />{locale === "en" ? "Add a test" : "Ajouter une analyse"}</button>
  </div>;
}

function LabResultField({ value, onChange, locale }: { value: any; onChange: (value: any) => void; locale: string }) {
  const result = value && typeof value === "object" && !Array.isArray(value) ? value : { value: "", text: "", unit: "", method: "", interpretation: "", comments: "" };
  const update = (patch: Record<string, unknown>) => onChange({ ...result, ...patch });
  const inputClass = "h-11 w-full rounded-md border border-input bg-card px-3 text-sm outline-none focus:border-ring";
  return <div className="space-y-4 rounded-lg border border-border bg-card p-4">
    <div className="grid gap-4 md:grid-cols-3">
      <label className="text-sm font-medium">Valeur numérique<input type="number" step="any" value={result.value ?? ""} onChange={(event) => update({ value: event.target.value })} className={`mt-2 ${inputClass}`} /></label>
      <label className="text-sm font-medium">Unité<input value={result.unit ?? ""} onChange={(event) => update({ unit: event.target.value })} placeholder="mg/dL, mmol/L, g/L…" className={`mt-2 ${inputClass}`} /></label>
      <label className="text-sm font-medium">Méthode<input value={result.method ?? ""} onChange={(event) => update({ method: event.target.value })} placeholder="Spectrophotométrie…" className={`mt-2 ${inputClass}`} /></label>
    </div>
    <label className="block text-sm font-medium">Résultat textuel<input value={result.text ?? ""} onChange={(event) => update({ text: event.target.value })} placeholder="Positif, négatif, croissance…" className={`mt-2 ${inputClass}`} /></label>
    <label className="block text-sm font-medium">Interprétation
      <Select value={result.interpretation ?? ""} onValueChange={(interpretation) => update({ interpretation })} className="mt-2 w-full"><SelectOption value="">À déterminer</SelectOption>{["NORMAL", "ABNORMAL", "CRITICAL", "TO_RECHECK"].map((item) => <SelectOption key={item} value={item}>{item}</SelectOption>)}</Select>
    </label>
    <div><span className="mb-2 block text-sm font-medium">Commentaire biologique</span><RichTextEditor value={String(result.comments ?? "")} onChange={(comments) => update({ comments })} minHeight="min-h-24" /></div>
  </div>;
}

function imagePreview(value: any) {
  if (!value) return "";
  if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
  if (typeof value === "object") return value.secureUrl || value.secure_url || value.url || "";
  return "";
}

function PrescriptionItemsField({ value, onChange, locale }: { value: any; onChange: (value: any) => void; locale: string }) {
  const rows = Array.isArray(value) ? value : [];
  const [medicines, setMedicines] = useState<Array<{ id: string; label: string }>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    api.get("/pharmacy/medicines")
      .then((response) => mounted && setMedicines(normalizeRows(response.data).map((medicine) => ({
        id: String(medicine.id ?? ""),
        label: [medicine.name, medicine.strength, medicine.form].filter(Boolean).join(" · "),
      })).filter((medicine) => medicine.id)))
      .catch(() => mounted && setMedicines([]))
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, []);

  const updateRow = (index: number, patch: Record<string, any>) => onChange(rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  const addRow = () => onChange([...rows, { medicine: "", dosage: "", frequency: "", duration: "", instructions: "" }]);
  const removeRow = (index: number) => onChange(rows.filter((_, rowIndex) => rowIndex !== index));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-muted-foreground">
          {locale === "en" ? "Add each medicine with its dose, schedule and duration." : "Ajoutez chaque médicament avec sa dose, sa fréquence et sa durée."}
        </p>
        <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-800">{rows.length} {locale === "en" ? "line(s)" : "ligne(s)"}</span>
      </div>
      {rows.map((row, index) => (
        <section key={index} className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/45 px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-sm font-black text-blue-800">{index + 1}</span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-foreground">{row.medicine || (locale === "en" ? `Medicine ${index + 1}` : `Médicament ${index + 1}`)}</p>
                <p className="text-xs text-muted-foreground">{locale === "en" ? "Prescription details" : "Détails de prescription"}</p>
              </div>
            </div>
            <button type="button" onClick={() => removeRow(index)} aria-label={locale === "en" ? "Remove medicine" : "Supprimer ce médicament"} title={locale === "en" ? "Remove" : "Supprimer"} className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-rose-200 bg-card text-rose-700 transition-colors hover:bg-rose-50">
              <Trash2 className="size-4" />
            </button>
          </div>
          <div className="overflow-x-auto p-4">
            <div className="grid min-w-[760px] grid-cols-[minmax(240px,2fr)_repeat(3,minmax(135px,1fr))] gap-3">
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-muted-foreground">{locale === "en" ? "Medicine" : "Médicament"} <span className="text-rose-600">*</span></span>
                <input aria-label={locale === "en" ? "Medicine" : "Médicament"} list={`prescription-medicines-${index}`} value={row.medicine ?? ""} onChange={(event) => updateRow(index, { medicine: event.target.value, medicineId: "" })} placeholder={loading ? "Chargement des suggestions..." : "Rechercher un médicament"} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-medium outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/15" />
                <datalist id={`prescription-medicines-${index}`}>{medicines.map((medicine) => <option key={medicine.id} value={medicine.label} />)}</datalist>
              </div>
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-muted-foreground">{locale === "en" ? "Dose" : "Dose"} <span className="text-rose-600">*</span></span>
                <input aria-label={locale === "en" ? "Dose" : "Dose"} value={row.dosage ?? ""} onChange={(event) => updateRow(index, { dosage: event.target.value })} placeholder="Ex. 500 mg" className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-medium outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/15" />
              </div>
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-muted-foreground">{locale === "en" ? "Frequency" : "Fréquence"} <span className="text-rose-600">*</span></span>
                <input aria-label={locale === "en" ? "Frequency" : "Fréquence"} value={row.frequency ?? ""} onChange={(event) => updateRow(index, { frequency: event.target.value })} placeholder="Ex. 3 fois par jour" className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-medium outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/15" />
              </div>
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-muted-foreground">{locale === "en" ? "Duration" : "Durée"} <span className="text-rose-600">*</span></span>
                <input aria-label={locale === "en" ? "Duration" : "Durée"} value={row.duration ?? ""} onChange={(event) => updateRow(index, { duration: event.target.value })} placeholder="Ex. 5 jours" className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-medium outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/15" />
              </div>
            </div>
            <div className="mt-4 space-y-1.5">
              <span className="text-xs font-bold text-muted-foreground">{locale === "en" ? "Instructions (optional)" : "Consignes (facultatif)"}</span>
              <RichTextEditor value={String(row.instructions ?? "")} onChange={(instructions) => updateRow(index, { instructions })} minHeight="min-h-24" />
            </div>
          </div>
        </section>
      ))}
      {!rows.length ? <p className="rounded-lg border border-dashed border-border bg-muted/35 px-4 py-6 text-center text-sm text-muted-foreground">{locale === "en" ? "Add prescribed medicines with their dose and duration." : "Ajoutez les médicaments prescrits avec leur dose et leur durée."}</p> : null}
      <button type="button" onClick={addRow} className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-blue-300 bg-blue-50/60 px-4 py-3 text-sm font-bold text-blue-800 transition-colors hover:border-blue-500 hover:bg-blue-50">
        <Plus className="size-4" />{locale === "en" ? "Add a medicine" : "Ajouter un médicament"}
      </button>
    </div>
  );
}

function DispensationItemsField({ value, onChange, locale }: { value: any; onChange: (value: any) => void; locale: string }) {
  const rows = Array.isArray(value) ? value : [];
  const [medicines, setMedicines] = useState<Array<{ id: string; label: string }>>([]);
  const [batches, setBatches] = useState<Array<{ id: string; medicineId: string; label: string; quantity: number }>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    Promise.all([api.get("/pharmacy/medicines"), api.get("/pharmacy/batches")])
      .then(([medicineResponse, batchResponse]) => {
        if (!mounted) return;
        setMedicines(normalizeRows(medicineResponse.data).map((medicine) => ({
          id: String(medicine.id ?? ""),
          label: [medicine.name, medicine.code, medicine.strength].filter(Boolean).join(" · "),
        })).filter((medicine) => medicine.id));
        setBatches(normalizeRows(batchResponse.data).map((batch) => ({
          id: String(batch.id ?? ""),
          medicineId: String(batch.medicineId ?? ""),
          quantity: Number(batch.quantity ?? 0),
          label: [batch.batchNumber, batch.expiryDate, `${Number(batch.quantity ?? 0).toLocaleString(locale === "en" ? "en-US" : "fr-FR")} en stock`].filter(Boolean).join(" · "),
        })).filter((batch) => batch.id && batch.medicineId));
      })
      .catch(() => { if (mounted) { setMedicines([]); setBatches([]); } })
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, [locale]);

  const updateRow = (index: number, patch: Record<string, any>) => onChange(rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  const addRow = () => onChange([...rows, { medicineId: "", batchId: "", quantity: 1 }]);
  const removeRow = (index: number) => onChange(rows.filter((_, rowIndex) => rowIndex !== index));

  return (
    <div>
      <div className="overflow-hidden border border-border bg-card">
        <div className="grid grid-cols-[minmax(220px,1.3fr)_minmax(180px,1fr)_110px_44px] gap-2 bg-muted/55 px-3 py-2 text-[11px] font-black uppercase tracking-wide text-muted-foreground">
          <span>Médicament</span><span>Lot</span><span>Quantité</span><span />
        </div>
        <div className="divide-y divide-slate-100">
          {rows.map((row, index) => {
            const availableBatches = batches.filter((batch) => batch.medicineId === row.medicineId);
            return (
              <div key={index} className="grid grid-cols-[minmax(220px,1.3fr)_minmax(180px,1fr)_110px_44px] gap-2 p-3">
                <Select value={row.medicineId ?? ""} onValueChange={(selection) => updateRow(index, { medicineId: selection, batchId: "" })} className="rounded-md border border-input bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-ring focus:bg-card">
                  <SelectOption value="">{loading ? "Chargement..." : "Choisir le médicament"}</SelectOption>
                  {medicines.map((medicine) => <SelectOption key={medicine.id} value={medicine.id}>{medicine.label}</SelectOption>)}
                </Select>
                <Select value={row.batchId ?? ""} onValueChange={(selection) => updateRow(index, { batchId: selection })} className="rounded-md border border-input bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-ring focus:bg-card">
                  <SelectOption value="">Choisir le lot</SelectOption>
                  {availableBatches.map((batch) => <SelectOption key={batch.id} value={batch.id}>{batch.label}</SelectOption>)}
                </Select>
                <input type="number" min="1" step="1" value={row.quantity ?? ""} onChange={(event) => updateRow(index, { quantity: event.target.value })} className="rounded-md border border-input bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-ring focus:bg-card" />
                <button type="button" onClick={() => removeRow(index)} className="border border-border text-sm font-black text-muted-foreground hover:bg-rose-50 hover:text-rose-700">×</button>
              </div>
            );
          })}
          {!rows.length ? <p className="p-4 text-sm font-semibold text-muted-foreground">{locale === "en" ? "Add dispensed medicines." : "Ajoutez les médicaments délivrés."}</p> : null}
        </div>
      </div>
      <button type="button" onClick={addRow} className="mt-3 border border-blue-700 bg-card px-4 py-2 text-sm font-black text-blue-800 hover:bg-blue-50">Ajouter un médicament</button>
    </div>
  );
}

function PharmacySaleItemsField({ value, onChange, locale, currency }: { value: any; onChange: (value: any) => void; locale: string; currency: string }) {
  const rows = Array.isArray(value) ? value : [];
  const [medicines, setMedicines] = useState<Array<{ id: string; label: string; stock: number; unitPrice: number; code: string }>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    Promise.all([api.get("/pharmacy/medicines"), api.get("/pharmacy/batches")])
      .then(([medicineResponse, batchResponse]) => {
        if (!mounted) return;
        const stockByMedicine = normalizeRows(batchResponse.data).reduce<Record<string, number>>((acc, batch) => {
          const medicineId = String(batch.medicineId ?? "");
          if (!medicineId) return acc;
          acc[medicineId] = (acc[medicineId] ?? 0) + Number(batch.availableQuantity ?? batch.available_quantity ?? batch.quantity ?? 0);
          return acc;
        }, {});
        setMedicines(normalizeRows(medicineResponse.data).map((medicine) => {
          const unitPrice = Number(medicine.publicPrice ?? medicine.public_price ?? medicine.price ?? medicine.unitPrice ?? 0);
          const id = String(medicine.id ?? "");
          const stock = stockByMedicine[id] ?? Number(medicine.currentStock ?? medicine.availableQuantity ?? medicine.quantity ?? medicine.stock ?? 0);
          const code = String(medicine.code ?? medicine.cipCode ?? medicine.ucdCode ?? "");
          return {
            id,
            code,
            stock,
            unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
            label: [medicine.name, medicine.strength, medicine.form, code].filter(Boolean).join(" · "),
          };
        }).filter((medicine) => medicine.id));
      })
      .catch(() => mounted && setMedicines([]))
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, []);

  const money = (amount: number) => amount.toLocaleString(locale === "en" ? "en-US" : "fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const updateRow = (index: number, patch: Record<string, any>) => onChange(rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  const addRow = () => onChange([...rows, { medicineId: "", quantity: 1, unitPrice: "" }]);
  const removeRow = (index: number) => onChange(rows.filter((_, rowIndex) => rowIndex !== index));
  const selectedMedicine = (medicineId: string) => medicines.find((medicine) => medicine.id === medicineId);
  const total = rows.reduce((sum, row) => sum + Number(row.quantity || 0) * Number(row.unitPrice || 0), 0);

  return (
    <div className="space-y-3">
      <div className="overflow-hidden border border-border bg-white dark:border-slate-700 dark:bg-slate-900">
        <div className="grid grid-cols-[minmax(340px,1.6fr)_140px_180px_170px_56px] gap-3 border-b border-border bg-muted/55 px-4 py-3 text-[11px] font-black uppercase tracking-wide text-muted-foreground dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
          <span>Médicament</span><span>Qté vendue</span><span>Prix unitaire</span><span>Total ligne</span><span />
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((row, index) => {
            const medicine = selectedMedicine(row.medicineId ?? "");
            const lineTotal = Number(row.quantity || 0) * Number(row.unitPrice || 0);
            const hasCataloguePrice = Boolean(medicine && medicine.unitPrice > 0);
            return (
              <div key={index} className="grid grid-cols-[minmax(340px,1.6fr)_140px_180px_170px_56px] gap-3 p-4">
                <div>
                  <Select
                    value={row.medicineId ?? ""}
                    onValueChange={(selection) => {
                      const medicineItem = selectedMedicine(selection);
                      updateRow(index, { medicineId: selection, unitPrice: medicineItem?.unitPrice || "" });
                    }}
                    className="h-12 w-full border border-border bg-muted/55 px-3 text-sm font-black outline-none focus:border-blue-700 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-500"
                  >
                    <SelectOption value="">{loading ? "Chargement..." : "Choisir le médicament vendu"}</SelectOption>
                    {medicines.map((medicineItem) => <SelectOption key={medicineItem.id} value={medicineItem.id}>{medicineItem.label}</SelectOption>)}
                  </Select>
                  {medicine ? (
                    <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-black uppercase tracking-wide">
                      {medicine.code ? <span className="bg-slate-950 px-2 py-1 text-white dark:bg-slate-800">{medicine.code}</span> : null}
                      <span className="bg-slate-100 px-2 py-1 text-slate-600 dark:bg-slate-800 dark:text-slate-200">Stock: {Number.isFinite(medicine.stock) ? medicine.stock.toLocaleString(locale === "en" ? "en-US" : "fr-FR") : "-"}</span>
                      {hasCataloguePrice ? <span className="bg-emerald-50 px-2 py-1 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">Prix catalogue</span> : <span className="bg-amber-100 px-2 py-1 text-amber-800 dark:bg-amber-950 dark:text-amber-200">Saisir le prix public</span>}
                    </div>
                  ) : null}
                </div>
                <input type="number" min="1" step="1" value={row.quantity ?? ""} onChange={(event) => updateRow(index, { quantity: event.target.value })} className="rounded-md h-12 border border-input bg-card px-3 text-sm font-black outline-none focus:border-ring focus:bg-card dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-ring" />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={row.unitPrice ?? ""}
                  onChange={(event) => updateRow(index, { unitPrice: event.target.value })}
                  readOnly={hasCataloguePrice}
                  placeholder={hasCataloguePrice ? "Prix catalogue" : "Prix public"}
                  className={`h-12 border px-3 text-sm font-black outline-none ${hasCataloguePrice ? "border-border bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" : "border-amber-300 bg-amber-50 text-amber-950 focus:border-blue-700 focus:bg-white dark:border-amber-700 dark:bg-slate-950 dark:text-amber-100 dark:focus:border-blue-500"}`}
                />
                <div className="flex h-12 items-center border border-border bg-muted/55 px-3 text-sm font-black text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">{money(Number.isFinite(lineTotal) ? lineTotal : 0)} {currency}</div>
                <button type="button" onClick={() => removeRow(index)} className="flex size-12 items-center justify-center border border-border text-muted-foreground hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-rose-950" title="Retirer">
                  <Trash2 className="size-4" />
                </button>
              </div>
            );
          })}
          {!rows.length ? (
            <div className="p-5">
              <p className="text-sm font-black text-slate-800">Aucun médicament ajouté.</p>
              <p className="mt-1 text-sm font-semibold text-muted-foreground">Ajoutez chaque médicament avec la quantité vendue et le prix unitaire.</p>
            </div>
          ) : null}
        </div>
        <div className="flex flex-col gap-3 border-t border-border bg-muted/55 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-700 dark:bg-slate-950">
          <button type="button" onClick={addRow} className="inline-flex h-11 w-fit items-center gap-2 border border-blue-700 bg-white px-4 text-sm font-black text-blue-800 hover:bg-blue-50 dark:bg-slate-950 dark:text-blue-300 dark:hover:bg-slate-900">
            <Plus className="size-4" />
            Ajouter un médicament
          </button>
          <div className="text-sm font-black text-slate-900 dark:text-slate-100">Total vente: {money(total)} {currency}</div>
        </div>
      </div>
    </div>
  );
}

function PurchaseOrderItemsField({ value, onChange, locale, facilityId }: { value: any; onChange: (value: any) => void; locale: string; facilityId?: string }) {
  const rows = Array.isArray(value) ? value : [];
  const [stock, setStock] = useState<AutocompleteOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!facilityId) return;
    let current = true;
    setStock([]);
    setLoadFailed(false);
    setLoading(true);
    async function loadStock() {
      const options: AutocompleteOption[] = [];
      let page = 1;
      let pages = 1;
      do {
        const { data } = await api.get("/inventory/items", { params: { facilityId, limit: 100, page } });
        if (!current) return;
        options.push(...normalizeRows(data).map((item) => ({
          id: String(item.id), label: String(item.name), description: String(item.sku ?? ""),
        })));
        pages = Number(data?.meta?.pages ?? 1);
        page++;
      } while (page <= pages);
      setStock(options);
    }
    loadStock().catch(() => { if (current) setLoadFailed(true); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [facilityId]);
  const updateRow = (index: number, patch: Record<string, any>) => onChange(rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  const addRow = () => onChange([...rows, { description: "", quantity: 1, unitPrice: "" }]);
  const removeRow = (index: number) => onChange(rows.filter((_, rowIndex) => rowIndex !== index));
  const total = rows.reduce((sum, row) => sum + Number(row.quantity ?? 0) * Number(row.unitPrice ?? 0), 0);

  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">Associez chaque ligne à un article du site avant de réceptionner la commande.</p>
      {loadFailed && facilityId && <p role="alert" className="mb-2 text-sm text-destructive">Impossible de charger les articles du site.</p>}
      <div className="border border-border bg-card">
        <div className="grid grid-cols-[minmax(220px,1.5fr)_110px_130px_120px_44px] gap-2 bg-muted/55 px-3 py-2 text-[11px] font-black uppercase tracking-wide text-muted-foreground">
          <span>Article</span><span>Quantité</span><span>Prix unitaire</span><span>Total</span><span />
        </div>
        <div className="divide-y divide-slate-100">
          {rows.map((row, index) => {
            const lineTotal = Number(row.quantity ?? 0) * Number(row.unitPrice ?? 0);
            return (
              <div key={index} className="grid grid-cols-[minmax(220px,1.5fr)_110px_130px_120px_44px] gap-2 p-3">
                <div className="space-y-2">
                  <Autocomplete value={row.itemId ?? ""} options={facilityId ? stock : []} disabled={!facilityId} isLoading={loading} placeholder="Article de stock" searchPlaceholder="Rechercher un article" emptyText="Aucun article sur ce site" onSelect={(option) => updateRow(index, { itemId: option.id, description: option.label })} />
                <input value={row.description ?? ""} onChange={(event) => updateRow(index, { description: event.target.value })} placeholder="Nom de l’article" className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-ring focus:bg-card" />
                </div>
                <input type="number" min="1" step="1" value={row.quantity ?? ""} onChange={(event) => updateRow(index, { quantity: event.target.value })} className="rounded-md border border-input bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-ring focus:bg-card" />
                <input type="number" min="0" step="0.01" value={row.unitPrice ?? ""} onChange={(event) => updateRow(index, { unitPrice: event.target.value })} placeholder="0" className="rounded-md border border-input bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-ring focus:bg-card" />
                <div className="flex items-center border border-border bg-muted/55 px-3 text-sm font-black text-slate-700">{Number.isFinite(lineTotal) ? lineTotal.toLocaleString(locale === "en" ? "en-US" : "fr-FR", { maximumFractionDigits: 2 }) : "0"}</div>
                <button type="button" onClick={() => removeRow(index)} className="border border-border text-sm font-black text-muted-foreground hover:bg-rose-50 hover:text-rose-700">×</button>
              </div>
            );
          })}
          {!rows.length ? <p className="p-4 text-sm font-semibold text-muted-foreground">{locale === "en" ? "Add order items." : "Ajoutez les articles de la commande."}</p> : null}
        </div>
        <div className="flex justify-end border-t border-border bg-muted/55 px-4 py-3 text-sm font-black text-slate-800">Total: {total.toLocaleString(locale === "en" ? "en-US" : "fr-FR", { maximumFractionDigits: 2 })}</div>
      </div>
      <button type="button" onClick={addRow} className="mt-3 border border-blue-700 bg-card px-4 py-2 text-sm font-black text-blue-800 hover:bg-blue-50">Ajouter un article</button>
    </div>
  );
}

function PriceListItemsField({ value, onChange, locale, form }: { value: any; onChange: (value: any) => void; locale: string; form?: Record<string, any> }) {
  const rows = Array.isArray(value) ? value : [];
  const [services, setServices] = useState<Array<{ id: string; code: string; name: string; label: string; description: string }>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    api.get("/pricing/catalog")
      .then((response) => mounted && setServices(normalizeRows(response.data).map((service) => {
        const code = String(service.code ?? "");
        const name = String(service.name ?? "");
        return {
          id: String(service.id ?? ""),
          code,
          name,
          label: [name, code].filter(Boolean).join(" · "),
          description: [service.category, service.unit, service.sourceModule, service.sourceEvent].filter(Boolean).map((value) => hospitalValueLabel(String(value).toUpperCase(), locale)).join(" · "),
        };
      }).filter((service) => service.id)))
      .catch(() => mounted && setServices([]))
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (rows.length || !services.length) return;
    const name = String(form?.name ?? "").toUpperCase();
    const preferredCode = name.includes("BED") || name.includes("NUIT") ? "BED_NIGHT" : "";
    if (!preferredCode) return;
    const service = services.find((item) => item.code === preferredCode);
    if (service) onChange([{ serviceId: service.id, unitPrice: "", insurancePrice: "" }]);
  }, [form?.name, rows.length, services, onChange]);

  const updateRow = (index: number, patch: Record<string, any>) => onChange(rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  const addRow = (serviceId = "") => onChange([...rows, { serviceId, unitPrice: "", insurancePrice: "" }]);
  const removeRow = (index: number) => onChange(rows.filter((_, rowIndex) => rowIndex !== index));
  const commonCodes = ["BED_NIGHT", "CONSULTATION", "CON-001", "TRI-002", "EMERGENCY_VISIT"];
  const quickServices = commonCodes.map((code) => services.find((service) => service.code === code)).filter((service): service is NonNullable<typeof service> => Boolean(service));
  const totalPatient = rows.reduce((sum, row) => sum + Number(row.unitPrice || 0), 0);
  const selectedService = (serviceId: string) => services.find((service) => service.id === serviceId);

  return (
    <div className="space-y-3">
      <div className="border border-border bg-muted/55">
        <div className="grid gap-4 p-4 lg:grid-cols-[1fr_320px] lg:items-start">
          <div className="flex gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center bg-blue-700 text-white">
              <BadgeDollarSign className="size-5" />
            </span>
            <div>
              <p className="text-sm font-black text-slate-950">{locale === "en" ? "Price list used by invoicing" : "Grille utilisée par la facturation"}</p>
              <p className="mt-1 max-w-3xl text-sm font-semibold leading-6 text-slate-600">
                {locale === "en"
                  ? "Add each billable service and its patient price. For an admission invoice, BED_NIGHT is the price of one hospital night."
                  : "Ajoutez chaque prestation facturable avec son prix patient. Pour une admission, BED_NIGHT correspond au prix d’une nuit d’hospitalisation."}
              </p>
            </div>
          </div>
          <div className="border border-border bg-card p-3">
            <p className="text-[11px] font-black uppercase tracking-wide text-muted-foreground">{locale === "en" ? "Fast services" : "Prestations rapides"}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {quickServices.map((service) => (
                <button key={service.id} type="button" onClick={() => addRow(service.id)} className="inline-flex h-9 items-center gap-2 border border-blue-200 bg-blue-50 px-3 text-xs font-black text-blue-800 hover:border-blue-700 hover:bg-white">
                  <Plus className="size-3.5" />
                  {service.code}
                </button>
              ))}
              {!quickServices.length && <span className="text-xs font-semibold text-muted-foreground">{loading ? "Chargement..." : "Aucune prestation rapide disponible"}</span>}
            </div>
          </div>
        </div>
      </div>
      <div className="overflow-hidden border border-border bg-card">
        <div className="grid grid-cols-[minmax(300px,1.7fr)_160px_170px_44px] gap-3 border-b border-border bg-card px-4 py-3 text-[11px] font-black uppercase tracking-wide text-muted-foreground">
          <span>Prestation à facturer</span><span>Prix patient</span><span>Prix assurance</span><span />
        </div>
        <div className="divide-y divide-slate-100">
          {rows.map((row, index) => {
            const service = selectedService(row.serviceId ?? "");
            return (
              <div key={index} className="grid grid-cols-[minmax(300px,1.7fr)_160px_170px_44px] gap-3 p-4">
                <div>
                  <Select value={row.serviceId ?? ""} onValueChange={(selection) => updateRow(index, { serviceId: selection })} className="rounded-md w-full border border-input bg-card px-3 py-3 text-sm font-semibold outline-none focus:border-ring focus:bg-card">
                    <SelectOption value="">{loading ? "Chargement..." : "Choisir la prestation"}</SelectOption>
                    {services.map((item) => <SelectOption key={item.id} value={item.id}>{item.label}{item.description ? ` (${item.description})` : ""}</SelectOption>)}
                  </Select>
                  {service && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-black uppercase tracking-wide">
                      <span className="bg-slate-950 px-2 py-1 text-white">{service.code}</span>
                      {service.description && <span className="bg-slate-100 px-2 py-1 text-slate-600">{service.description}</span>}
                    </div>
                  )}
                </div>
                <input type="number" min="0" step="0.01" value={row.unitPrice ?? ""} onChange={(event) => updateRow(index, { unitPrice: event.target.value })} placeholder="ex. 25" className="rounded-md h-12 border border-input bg-card px-3 text-sm font-black outline-none focus:border-ring focus:bg-card" />
                <input type="number" min="0" step="0.01" value={row.insurancePrice ?? ""} onChange={(event) => updateRow(index, { insurancePrice: event.target.value })} placeholder="Optionnel" className="rounded-md h-12 border border-input bg-card px-3 text-sm font-black outline-none focus:border-ring focus:bg-card" />
                <button type="button" onClick={() => removeRow(index)} className="flex size-12 items-center justify-center border border-border text-muted-foreground hover:bg-rose-50 hover:text-rose-700" title="Retirer la prestation">
                  <Trash2 className="size-4" />
                </button>
              </div>
            );
          })}
          {!rows.length ? (
            <div className="p-5">
              <p className="text-sm font-black text-slate-800">{locale === "en" ? "No billable service yet." : "Aucune prestation facturable ajoutée."}</p>
              <p className="mt-1 text-sm font-semibold text-muted-foreground">{locale === "en" ? "Use the fast buttons above or add a service manually." : "Utilisez les raccourcis au-dessus ou ajoutez une prestation manuellement."}</p>
            </div>
          ) : null}
        </div>
        <div className="flex flex-col gap-3 border-t border-border bg-muted/55 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <button type="button" onClick={() => addRow()} className="inline-flex h-11 w-fit items-center gap-2 border border-blue-700 bg-card px-4 text-sm font-black text-blue-800 hover:bg-blue-50">
            <Plus className="size-4" />
            Ajouter une prestation
          </button>
          <div className="text-sm font-black text-slate-900">
            Total prix patient: {totalPatient.toLocaleString(locale === "en" ? "en-US" : "fr-FR", { maximumFractionDigits: 2 })}
          </div>
        </div>
      </div>
    </div>
  );
}

function jsonValueToEditor(value: any) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && typeof value.content === "string") return value.content;
  return `<pre>${escapeHtml(JSON.stringify(value, null, 2))}</pre>`;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char] ?? char));
}
