"use client";

import { Select, SelectOption } from "@/components/ui/select";

import { userErrorMessage } from "@/shared/lib/http/user-error";

import { useEffect, useState } from "react";
import { ArrowRight, BellRing, CheckCircle2, RefreshCw, Stethoscope } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/shared/lib/http/api";
import { useMe } from "@/shared/hooks/auth.hooks";
import { PreparedWaitingRoomCall } from "@/components/hospital/resource-console/PreparedWaitingRoomCall";
import { OfflineOperationReview } from "@/components/hospital/resource-console/OfflineOperationReview";

type WaitingPatient = {
  id: string;
  queueNumber: string;
  patientName: string;
  medicalRecordNumber: string;
  triagePriority: number;
  checkedInAt: string;
  status: string;
};
type Option = { id: string; label: string; description?: string };

export default function DoctorWaitingRoomPage() {
  const { data: user } = useMe();
  const [queueMode, setQueueMode] = useState<"practitioner" | "service">("practitioner");
  const [practitionerId, setPractitionerId] = useState("");
  const [service, setService] = useState("");
  const [rows, setRows] = useState<WaitingPatient[]>([]);
  const [practitioners, setPractitioners] = useState<Option[]>([]);
  const [services, setServices] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    if (queueMode === "service" && !service) {
      setRows([]);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get("/reception/waiting-room", {
        params: {
          practitionerId: queueMode === "practitioner" ? practitionerId || undefined : undefined,
          service: queueMode === "service" ? service || undefined : undefined,
          page: 1,
          limit: 50,
        },
      });
      setRows(response.data?.data || []);
      setError("");
    } catch (err: any) {
      setError(userErrorMessage(err, { fallback: "La salle d’attente est indisponible." }));
    } finally {
      setLoading(false);
    }
  }

  async function loadOptions() {
    const response = await api.get("/reception/options").catch(() => null);
    setPractitioners(response?.data?.practitioners || []);
    setServices(response?.data?.services || []);
    if (!service && response?.data?.services?.[0]?.id) setService(response.data.services[0].id);
  }

  useEffect(() => {
    void loadOptions();
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [queueMode, practitionerId, service]);

  async function callNext() {
    if (queueMode === "service" && !service) return;
    setLoading(true);
    try {
      const response = await api.post("/reception/call-next", {
        practitionerId: queueMode === "practitioner" ? practitionerId || undefined : undefined,
        service: queueMode === "service" ? service || undefined : undefined,
      });
      const ticket = response.data?.ticketNumber || "ticket";
      const smsStatus = String(response.data?.smsStatus || "");
      if (smsStatus === "SENT") {
        toast.success("Patient appelé", { description: `SMS envoyé pour ${ticket}.` });
      } else if (smsStatus === "SKIPPED") {
        toast.warning("Patient appelé, SMS non envoyé", { description: "Configurez SMS_API_URL et SMS_API_KEY côté API." });
      } else if (smsStatus === "NO_PHONE") {
        toast.warning("Patient appelé, SMS non envoyé", { description: "Aucun téléphone enregistré pour ce patient." });
      } else if (smsStatus === "FAILED") {
        toast.error("Patient appelé, SMS échoué", { description: response.data?.smsError || "Le fournisseur SMS a refusé l’envoi." });
      } else {
        toast.success("Patient appelé", { description: `Ticket ${ticket}.` });
      }
      await load();
    } catch (err: any) {
      setError(userErrorMessage(err, { fallback: "Impossible d’appeler le prochain patient." }));
    } finally {
      setLoading(false);
    }
  }

  async function startConsultation(id: string) {
    await api.patch(`/reception/waiting-room/${id}/in-progress`);
    await load();
  }

  async function closeConsultation(id: string) {
    await api.patch(`/reception/waiting-room/${id}/close`);
    await load();
  }

  const currentPatient = rows.find((row) => row.status === "IN_PROGRESS") || rows.find((row) => row.status === "CALLED");
  const waiting = rows.filter((row) => row.status === "WAITING");

  return (
    <main className="min-h-screen bg-muted/55 text-slate-950">
      <header className="border-b border-border bg-card px-8 py-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center bg-blue-700 text-white">
              <Stethoscope className="h-8 w-8" />
            </div>
            <div>
              <h1 className="text-3xl font-black tracking-normal">Appel des patients</h1>
              <p className="text-sm font-bold text-muted-foreground">Choisissez une file, puis appelez le prochain ticket.</p>
            </div>
          </div>
          <button onClick={load} className="inline-flex h-12 items-center gap-2 border border-slate-300 bg-card px-4 text-sm font-black text-slate-700">
            <RefreshCw className={`h-5 w-5 ${loading ? "animate-spin" : ""}`} />
            Actualiser
          </button>
        </div>
      </header>

      {user?.id && (
        <div className="mx-auto max-w-7xl px-8 [&:has(>section)]:pt-6">
          <PreparedWaitingRoomCall key={`call-${user.id}`} userId={user.id} onCalled={() => void load()} />
          <OfflineOperationReview resource="waiting-room" key={user.id} userId={user.id} />
        </div>
      )}

      <div className="mx-auto grid max-w-7xl gap-6 p-8 lg:grid-cols-[420px_1fr]">
        <aside className="grid content-start gap-6">
          <div className="border border-border bg-card p-6 shadow-sm">
            <div className="mb-4 grid grid-cols-2 border border-border bg-muted/55 p-1">
              <button type="button" onClick={() => setQueueMode("practitioner")} className={`h-11 text-sm font-black ${queueMode === "practitioner" ? "bg-blue-700 text-white" : "text-slate-600"}`}>
                Par médecin
              </button>
              <button type="button" onClick={() => setQueueMode("service")} className={`h-11 text-sm font-black ${queueMode === "service" ? "bg-blue-700 text-white" : "text-slate-600"}`}>
                Par service
              </button>
            </div>

            <label className="grid gap-2">
              <span className="text-xs font-black uppercase text-muted-foreground">{queueMode === "service" ? "Service à appeler" : "Médecin à appeler"}</span>
              {queueMode === "service" ? (
                <Select value={service} onValueChange={(selection) => setService(selection)} className="rounded-md h-12 border border-slate-300 bg-card px-4 font-bold outline-none focus:border-blue-700">
                  {services.map((item) => <SelectOption key={item.id} value={item.id}>{item.label}</SelectOption>)}
                </Select>
              ) : (
                <Select value={practitionerId} onValueChange={(selection) => setPractitionerId(selection)} className="rounded-md h-12 border border-slate-300 bg-card px-4 font-bold outline-none focus:border-blue-700">
                  <SelectOption value="">Mon compte</SelectOption>
                  {practitioners.map((item) => <SelectOption key={item.id} value={item.id}>{item.label}</SelectOption>)}
                </Select>
              )}
            </label>
            <button onClick={callNext} disabled={loading || (queueMode === "service" && !service)} className="mt-5 flex h-14 w-full items-center justify-center gap-3 bg-blue-700 text-lg font-black text-white disabled:opacity-60">
              <BellRing className="h-6 w-6" />
              Appeler suivant
            </button>
            <p className="mt-3 text-sm font-bold text-muted-foreground">Ce bouton appelle uniquement le prochain patient de la file sélectionnée.</p>
            {error && <p className="mt-4 border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p>}
          </div>

          <div className="border border-border bg-card p-6 shadow-sm">
            <p className="text-sm font-black uppercase text-muted-foreground">Ticket appelé maintenant</p>
            {currentPatient ? (
              <div className="mt-4 border border-blue-200 bg-blue-50 p-5">
                <p className="text-5xl font-black text-blue-700">{currentPatient.queueNumber}</p>
                <p className="mt-3 text-xl font-black">{currentPatient.patientName}</p>
                <p className="text-sm font-bold text-muted-foreground">{currentPatient.medicalRecordNumber}</p>
                {currentPatient.status === "CALLED" ? (
                  <button onClick={() => startConsultation(currentPatient.id)} className="mt-5 flex h-12 w-full items-center justify-center gap-2 bg-slate-950 text-sm font-black text-white">
                    <CheckCircle2 className="h-5 w-5" />
                    Commencer prise en charge
                  </button>
                ) : (
                  <button onClick={() => closeConsultation(currentPatient.id)} className="mt-5 flex h-12 w-full items-center justify-center gap-2 bg-emerald-700 text-sm font-black text-white">
                    <CheckCircle2 className="h-5 w-5" />
                    Clôturer le passage
                  </button>
                )}
              </div>
            ) : (
              <p className="mt-4 text-sm font-bold text-muted-foreground">Aucun patient appelé.</p>
            )}
          </div>
        </aside>

        <section className="rounded-lg border border-border bg-card shadow-sm">
          <div className="border-b border-border p-6">
            <h2 className="text-2xl font-black">Patients en attente</h2>
            <p className="mt-1 text-sm font-bold text-muted-foreground">{waiting.length} patient(s) à voir</p>
          </div>
          <div className="divide-y divide-slate-100">
            {waiting.map((row, index) => (
              <div key={row.id} className="grid items-center gap-4 p-5 md:grid-cols-[80px_1fr_150px_160px]">
                <p className="text-2xl font-black text-blue-700">{row.queueNumber}</p>
                <div>
                  <p className="text-lg font-black">{row.patientName}</p>
                  <p className="text-sm font-bold text-muted-foreground">{row.medicalRecordNumber}</p>
                </div>
                <p className="text-sm font-black text-slate-600">{index === 0 ? "Prochain" : `${index + 1}e position`}</p>
                <button onClick={callNext} disabled={loading || (queueMode === "service" && !service)} className="flex h-11 items-center justify-center gap-2 border border-slate-300 text-sm font-black text-slate-700 disabled:opacity-50">
                  <ArrowRight className="h-4 w-4" />
                  Appeler suivant
                </button>
              </div>
            ))}
            {!waiting.length && <p className="p-12 text-center text-lg font-bold text-muted-foreground">Aucun patient en attente.</p>}
          </div>
        </section>
      </div>
    </main>
  );
}
