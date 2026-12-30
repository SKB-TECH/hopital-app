"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, FolderOpen, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableTable } from "@/components/ui/resizable-table";

type Patient = { id: string; name: string; medicalRecordNumber?: string };
type Directory = { rows: Patient[]; truncated?: boolean; canRegister?: boolean };
type DirectoryBridge = {
  listPatients(): Promise<Directory | null>;
  openPatient(id: string): Promise<boolean>;
  registerPatient(): Promise<void>;
  back(): Promise<void>;
};

function bridge() {
  return (window as Window & { doclynEmbedded?: DirectoryBridge }).doclynEmbedded;
}

const pageSize = 50;

export function EmbeddedPatientDirectory() {
  const [directory, setDirectory] = useState<Directory | null>();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const result = await bridge()?.listPatients().catch(() => null);
      if (active) setDirectory(result ?? null);
    };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const found = useMemo(() => {
    const search = query.trim().toLocaleLowerCase("fr");
    return (directory?.rows ?? []).filter(({ name, medicalRecordNumber }) =>
      `${name} ${medicalRecordNumber ?? ""}`.toLocaleLowerCase("fr").includes(search))
      .sort((left, right) => left.name.localeCompare(right.name, "fr"));
  }, [directory, query]);
  const pages = Math.max(1, Math.ceil(found.length / pageSize));
  const current = Math.min(page, pages);
  const visible = found.slice((current - 1) * pageSize, current * pageSize);

  async function openPatient(id: string) {
    setOpening(id);
    setError("");
    try {
      if (!(await bridge()?.openPatient(id))) setError("Ce dossier ne dispose pas d’une copie locale accessible.");
    } catch {
      setError("Impossible d’ouvrir ce dossier local.");
    } finally {
      setOpening("");
    }
  }

  return (
    <main className="mx-auto max-w-[1680px] space-y-5 p-4 sm:p-5 lg:p-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button size="icon" variant="outline" aria-label="Retour au menu local"
            onClick={() => void bridge()?.back().catch(() => {})}><ArrowLeft aria-hidden /></Button>
          <div>
            <h1 className="text-xl font-semibold">Patients</h1>
            <p role="status" className="text-sm text-muted-foreground">Mode hors connexion</p>
          </div>
        </div>
        {directory?.canRegister && <Button onClick={() => void bridge()?.registerPatient().catch(() => setError("Impossible d’ouvrir l’enregistrement local."))}>
          <Plus aria-hidden /> Nouveau patient
        </Button>}
      </header>
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="border-b border-border p-4">
          <label className="flex h-10 max-w-md items-center gap-2 rounded-md border border-input px-3">
            <Search className="size-4 text-muted-foreground" aria-hidden />
            <input type="search" placeholder="Rechercher par nom ou numéro de dossier" aria-label="Rechercher un patient"
              value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }}
              className="w-full min-w-0 bg-transparent text-sm outline-none" />
          </label>
        </div>
        {visible.length ? (
          <div className="overflow-x-auto">
            <ResizableTable storageKey="embedded:patients" className="w-full min-w-[32rem] text-sm">
              <thead className="bg-muted/55"><tr><th scope="col">Patient</th><th scope="col">N° dossier</th><th scope="col">Dossier</th></tr></thead>
              <tbody>{visible.map((patient) => (
                <tr key={patient.id} className="border-t border-border">
                  <td className="font-medium">{patient.name}</td>
                  <td>{patient.medicalRecordNumber || "Non renseigné"}</td>
                  <td><Button variant="outline" size="sm" disabled={Boolean(opening)}
                    aria-label={`Ouvrir le dossier de ${patient.name}`} onClick={() => void openPatient(patient.id)}>
                    <FolderOpen aria-hidden />{opening === patient.id ? "Ouverture…" : "Ouvrir"}
                  </Button></td>
                </tr>
              ))}</tbody>
            </ResizableTable>
          </div>
        ) : <p role="status" className="p-5 text-sm text-muted-foreground">
          {directory === undefined ? "Chargement du répertoire…" : directory === null ? "Aucun répertoire local accessible."
            : query.trim() ? "Aucun patient ne correspond à la recherche." : "Aucun patient dans le répertoire local."}
        </p>}
        {directory && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4">
          <p className="text-sm text-muted-foreground">{found.length} patient(s){directory.truncated && " · Répertoire partiel"}</p>
          <div className="flex items-center gap-3">
            <Button variant="outline" disabled={current === 1} onClick={() => setPage(current - 1)}>Précédent</Button>
            <span className="text-sm">Page {current} sur {pages}</span>
            <Button variant="outline" disabled={current === pages} onClick={() => setPage(current + 1)}>Suivant</Button>
          </div>
        </div>}
      </section>
    </main>
  );
}
