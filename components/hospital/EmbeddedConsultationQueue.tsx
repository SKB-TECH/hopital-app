"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import RichTextEditor from "@/components/forms/RichTextEditor";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ResizableTable } from "@/components/ui/resizable-table";

type RequestRow = {
  id: string; patientName: string; medicalRecordNumber?: string;
  serviceName: string; invoiceNumber: string; requestedAt: string;
};
const noteFields = [
  ["chiefComplaint", "Motif principal"], ["notes", "Observations cliniques"],
  ["assessment", "Diagnostic / évaluation"], ["plan", "Plan de traitement"],
] as const;
type ClinicalNotes = Partial<Record<(typeof noteFields)[number][0], string>>;
const urgencyLabels = { ROUTINE: "Courante", URGENT: "Urgente", CRITICAL: "Critique" };
type Urgency = keyof typeof urgencyLabels;
type Exam = { code: string; bodyPart?: string; indication?: string; urgencyLevel?: Urgency };
const bodyParts = {
  HEAD: "Tête", CHEST: "Thorax", ABDOMEN: "Abdomen", PELVIS: "Bassin", SPINE: "Rachis",
  UPPER_LIMB: "Membre supérieur", LOWER_LIMB: "Membre inférieur", BREAST: "Sein",
  HEART: "Cœur", VASCULAR: "Vasculaire", OBSTETRIC: "Obstétrique", OTHER: "Autre",
};
type Pending = { id: string; chargeId: string; patientName: string; serviceName: string; status?: string; reviewReason?: string; clinicalNotes?: ClinicalNotes; examCount?: number };
type Queue = {
  copy: { rows: RequestRow[]; examServices?: Array<{ code: string; name: string }>; canStart: boolean; truncated: boolean; savedAt: number } | null;
  pending: Pending[];
};
type Bridge = { consultationQueue(): Promise<Queue | null>; startConsultation(id: string, notes?: ClinicalNotes, exams?: Exam[]): Promise<Queue>; back(): Promise<void> };

function bridge() {
  return (window as Window & { doclynEmbedded?: Bridge }).doclynEmbedded;
}

function plainText(html: string) {
  const lines = html.replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6]|blockquote)>/gi, "\n");
  const body = new DOMParser().parseFromString(lines, "text/html").body;
  body.querySelectorAll("script, style, iframe, object").forEach((element) => element.remove());
  return body.textContent?.trim() ?? "";
}

export function EmbeddedConsultationQueue() {
  const [queue, setQueue] = useState<Queue | null>();
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<RequestRow>();
  const [draft, setDraft] = useState<ClinicalNotes>({});
  const [formError, setFormError] = useState("");
  const [exams, setExams] = useState<Exam[]>([]);
  const [examSearch, setExamSearch] = useState("");
  const [indication, setIndication] = useState("");
  const [urgency, setUrgency] = useState<Urgency>("ROUTINE");
  const hasLaboratory = exams.some(({ code }) => code.startsWith("LAB:"));
  const services = queue?.copy?.examServices ?? [];
  const hasDraft = Object.values(draft).some(Boolean) || exams.length > 0;
  useEffect(() => {
    if (saving) return;
    let active = true;
    const read = async () => {
      const result = await bridge()?.consultationQueue().catch(() => null);
      if (active) setQueue(result ?? null);
    };
    void read();
    const timer = window.setInterval(read, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [saving]);

  const query = search.trim().toLocaleLowerCase("fr");
  const rows = queue?.copy?.rows.filter((row) =>
    `${row.patientName} ${row.medicalRecordNumber ?? ""} ${row.invoiceNumber} ${row.serviceName}`.toLocaleLowerCase("fr").includes(query)) ?? [];
  const pendingByCharge = new Map(queue?.pending.map((item) => [item.chargeId, item]));

  function resetDraft() {
    setDraft({});
    setExams([]);
    setExamSearch("");
    setIndication("");
    setUrgency("ROUTINE");
  }

  async function prepare(row: RequestRow, clinicalNotes: ClinicalNotes, requestedExams: Exam[]) {
    const desktop = bridge();
    if (!desktop || saving) return;
    setSaving(row.id);
    setMessage("");
    try {
      setQueue(await desktop.startConsultation(row.id, clinicalNotes, requestedExams.length ? requestedExams : undefined));
      setSelected(undefined);
      resetDraft();
      setFormError("");
      setMessage("Demande enregistrée sur ce poste. Le serveur ouvrira la consultation après vérification.");
    } catch {
      const error = "Impossible d’enregistrer la prise en charge. Vérifiez la demande et votre accès.";
      if (selected) setFormError(exams.length ? "Vérifiez que les examens sont disponibles et que chaque demande d’imagerie indique la zone à examiner." : error);
      else setMessage(error);
    } finally {
      setSaving("");
    }
  }

  function submitDraft() {
    if (!selected) return;
    const notes = Object.fromEntries(noteFields.map(([key]) => [key, plainText(draft[key] ?? "")])) as ClinicalNotes;
    if (!notes.chiefComplaint || Object.values(notes).some((value) => value.length > 8000)) {
      setFormError("Renseignez le motif principal. Chaque champ est limité à 8 000 caractères.");
      return;
    }
    if (exams.some(({ code, bodyPart }) => code.startsWith("IMAGING:") && !bodyPart)) {
      setFormError("Précisez la zone à examiner pour chaque demande d’imagerie.");
      return;
    }
    const clinicalIndication = exams.length ? plainText(indication) : "";
    if (clinicalIndication.length > 8000) {
      setFormError("L’indication clinique est limitée à 8 000 caractères.");
      return;
    }
    const requestedExams = exams.map((exam) => ({
      ...exam,
      ...(clinicalIndication && { indication: clinicalIndication }),
      ...(exam.code.startsWith("LAB:") && { urgencyLevel: urgency }),
    }));
    void prepare(selected, notes, requestedExams);
  }

  return (
    <main className="mx-auto max-w-[1680px] space-y-5 p-4 sm:p-5 lg:p-8">
      <header className="flex items-center gap-3">
        <Button size="icon" variant="outline" aria-label="Retour au menu local" disabled={Boolean(selected)}
          onClick={() => void bridge()?.back().catch(() => {})}><ArrowLeft aria-hidden /></Button>
        <div><h1 className="text-xl font-semibold">Consultations</h1><p className="text-sm text-muted-foreground">Mode hors connexion</p></div>
      </header>
      {message && <p role="status" className="text-sm font-medium">{message}</p>}
      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <div>
            <h2 className="font-semibold">Demandes avec paiement confirmé</h2>
            {queue?.copy && <p className="text-sm text-muted-foreground">
              Copie du {new Date(queue.copy.savedAt).toLocaleString("fr")}
              {queue.copy.truncated && " · 100 premières demandes"}
            </p>}
          </div>
          <label className="flex h-10 items-center gap-2 rounded-md border border-input px-3">
            <Search className="size-4 text-muted-foreground" aria-hidden />
            <input type="search" placeholder="Patient, dossier ou facture" aria-label="Rechercher une demande"
              value={search} onChange={(event) => setSearch(event.target.value)} className="bg-transparent text-sm outline-none" />
          </label>
        </div>
        {rows.length ? <div className="overflow-x-auto">
          <ResizableTable className="w-full min-w-[48rem] text-sm" storageKey="embedded:consultations:requests">
            <thead className="bg-muted/55"><tr><th scope="col">Patient</th><th scope="col">N° dossier</th><th scope="col">Prestation</th><th scope="col">Facture</th><th scope="col">Action</th></tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.id} className="border-t border-border">
                <td>{row.patientName}</td><td>{row.medicalRecordNumber || "Non renseigné"}</td><td>{row.serviceName}</td><td>{row.invoiceNumber}</td>
                <td>{pendingByCharge.has(row.id) ? <span className={pendingByCharge.get(row.id)?.status === "failed" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
                  {pendingByCharge.get(row.id)?.status === "failed" ? "À vérifier" : "En attente de transmission"}
                </span>
                  : queue?.copy?.canStart ? <Button size="sm" variant="outline" disabled={Boolean(saving)}
                    onClick={() => { setSelected(row); resetDraft(); setFormError(""); }}>Rédiger la consultation</Button> : "Lecture seule"}</td>
              </tr>
            ))}</tbody>
          </ResizableTable>
        </div> : <p role="status" className="p-5 text-sm text-muted-foreground">
          {queue === undefined ? "Chargement de la file locale…" : !queue?.copy ? "Aucune copie locale de la file."
            : query ? "Aucune demande correspondante." : "Aucune demande payée dans la copie locale."}
        </p>}
      </section>
      {!!queue?.pending.length && <section className="rounded-lg border border-border bg-card p-4">
        <h2 className="mb-2 font-semibold">Prises en charge à transmettre ou à vérifier</h2>
        <ul className="divide-y divide-border text-sm">
          {queue.pending.map((item) => <li key={item.id} className="py-2">
            <p className="font-medium">{item.patientName} · {item.serviceName}</p>
            <p className={item.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
              {item.status === "failed" ? "À vérifier" : "En attente de transmission"}{item.reviewReason && ` · ${item.reviewReason}`}
            </p>
            {!!item.examCount && <p className="text-muted-foreground">Examens à transmettre · {item.examCount}</p>}
            {item.clinicalNotes && <details className="mt-2">
              <summary className="cursor-pointer font-medium">Voir la saisie enregistrée</summary>
              <dl className="mt-2 space-y-2">
                {noteFields.map(([key, label]) => item.clinicalNotes?.[key] && <div key={key}>
                  <dt className="font-medium">{label}</dt><dd className="whitespace-pre-wrap break-words">{item.clinicalNotes[key]}</dd>
                </div>)}
              </dl>
            </details>}
          </li>)}
        </ul>
      </section>}
      <AlertDialog open={Boolean(selected)} onOpenChange={(open) => {
        if (!open && !saving && !hasDraft) setSelected(undefined);
      }}>
        <AlertDialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"
          data-doclyn-unsaved-input={selected && hasDraft ? "" : undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>Rédiger la consultation</AlertDialogTitle>
            <AlertDialogDescription>{selected?.patientName} · {selected?.serviceName} · {selected?.invoiceNumber}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-4" onPasteCapture={(event) => {
            event.preventDefault();
            document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
          }} onDropCapture={(event) => event.preventDefault()}>
            {noteFields.map(([key, label]) => <div className="space-y-1" key={key}>
              <h3 className="text-sm font-medium">{label}{key === "chiefComplaint" && " *"}</h3>
              <RichTextEditor value={draft[key] ?? ""} minHeight="min-h-24" allowLinks={false}
                onChange={(value) => setDraft((current) => ({ ...current, [key]: value }))} />
            </div>)}
          </div>
          <fieldset className="space-y-3 rounded-lg border border-border p-4" disabled={Boolean(saving)}>
            <legend className="px-1 text-sm font-semibold">Demandes d’examens</legend>
            {services.length ? <>
              <label className="block text-sm">
                Rechercher un examen
                <input type="search" className="mt-1 w-full rounded-md border border-input bg-background p-2"
                  value={examSearch} onChange={(event) => setExamSearch(event.target.value)} />
              </label>
              <select aria-label="Ajouter un examen" className="w-full rounded-md border border-input bg-background p-2 text-sm"
                value="" disabled={exams.length >= 20} onChange={(event) => {
                  if (event.target.value) setExams((current) => [...current, { code: event.target.value }]);
                }}>
                <option value="">Ajouter un examen</option>
                {services.filter(({ name, code }) => `${name} ${code}`.toLocaleLowerCase("fr").includes(examSearch.trim().toLocaleLowerCase("fr")))
                  .map(({ code, name }) => <option key={code} value={code}
                    disabled={code.startsWith("LAB:") && exams.some((exam) => exam.code === code)}>{name}</option>)}
              </select>
            </> : <p className="text-sm text-muted-foreground">Aucun examen disponible dans le catalogue local.</p>}
            {exams.map(({ code, bodyPart }, index) => (
              <div key={index} className="flex flex-wrap items-center gap-2 rounded-md bg-muted/50 p-2 text-sm">
                <span className="flex-1 font-medium">{services.find((service) => service.code === code)?.name ?? code}</span>
                {code.startsWith("IMAGING:") && <select aria-label="Zone à examiner" className="rounded-md border border-input bg-background p-2"
                  value={bodyPart ?? ""} onChange={(event) => {
                    const value = event.target.value;
                    setExams((current) => current.map((exam, position) => position === index ? { ...exam, bodyPart: value } : exam));
                  }}>
                  <option value="">Zone à examiner</option>
                  {Object.entries(bodyParts).map(([value, label]) => <option key={value} value={value}
                    disabled={exams.some((exam, position) => position !== index && exam.code === code && exam.bodyPart === value)}>{label}</option>)}
                </select>}
                <Button type="button" size="sm" variant="ghost"
                  onClick={() => setExams((current) => current.filter((_, position) => position !== index))}>Retirer</Button>
              </div>
            ))}
            {!!exams.length && <div className="space-y-3 border-t border-border pt-3">
              {hasLaboratory && <label className="grid gap-1 text-sm">
                Urgence des analyses de laboratoire
                <select className="w-full rounded-md border border-input bg-background p-2" value={urgency}
                  onChange={(event) => setUrgency(event.target.value as Urgency)}>
                  {Object.entries(urgencyLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>}
              <div className="space-y-1" onPasteCapture={(event) => {
                event.preventDefault();
                document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
              }} onDropCapture={(event) => event.preventDefault()}>
                <h3 className="text-sm font-medium">Indication clinique des examens</h3>
                <RichTextEditor value={indication} minHeight="min-h-24" allowLinks={false} onChange={setIndication} />
              </div>
            </div>}
          </fieldset>
          {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
          <AlertDialogFooter>
            <Button type="button" variant="outline" disabled={Boolean(saving)} onClick={() => { setSelected(undefined); resetDraft(); }}>
              {hasDraft ? "Abandonner la saisie" : "Annuler"}
            </Button>
            <Button type="button" disabled={Boolean(saving)} onClick={submitDraft}>
              {saving ? "Enregistrement…" : "Enregistrer sur ce poste"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
