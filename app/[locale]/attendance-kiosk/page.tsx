"use client";

import { userErrorMessage } from "@/shared/lib/http/user-error";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, BadgeCheck, Clock3, Loader2, LogIn, LogOut, ScanLine, Search, ShieldCheck, UserRound } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/shared/lib/http/api";

type Employee = {
  id: string;
  employeeNumber?: string;
  badgeNumber?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string;
  department?: string;
  position?: string;
  status?: string;
};

type AttendanceEvent = {
  id?: string;
  employeeName?: string;
  employeeNumber?: string;
  fullName?: string;
  type?: string;
  eventAt?: string;
  createdAt?: string;
};

function normalizeRows(payload: any): any[] {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.rows)) return payload.rows;
  return [];
}

function employeeLabel(employee: Employee) {
  const name = [employee.firstName, employee.lastName].filter(Boolean).join(" ").trim();
  return name || employee.employeeNumber || employee.email || "Employé";
}

function eventTypeLabel(type?: string) {
  if (type === "CHECK_OUT") return "Départ enregistré";
  if (type === "CHECK_IN") return "Arrivée enregistrée";
  return type || "Pointage enregistré";
}

export default function AttendanceKioskPage() {
  const params = useParams<{ locale: string }>();
  const locale = params.locale || "fr";
  const [now, setNow] = useState(new Date());
  const [mode, setMode] = useState<"CHECK_IN" | "CHECK_OUT">("CHECK_IN");
  const [query, setQuery] = useState("");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [badgeUid, setBadgeUid] = useState("");
  const [verifiedBadge, setVerifiedBadge] = useState("");
  const [scanning, setScanning] = useState(false);
  const [lookupPending, setLookupPending] = useState(false);
  const lookupLock = useRef(false);
  const video = useRef<HTMLVideoElement>(null);
  const badgeInput = useRef<HTMLInputElement>(null);
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [posting, setPosting] = useState(false);
  const [lastEvent, setLastEvent] = useState<AttendanceEvent | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void searchEmployees(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  async function searchEmployees(value: string) {
    const search = value.trim();
    if (search.length < 2) {
      setEmployees([]);
      return;
    }
    setLoadingEmployees(true);
    try {
      const response = await api.get("/hr/employees", { params: { search, page: 1, limit: 10 } });
      setEmployees(normalizeRows(response.data));
    } catch (error: any) {
      setEmployees([]);
      toast.error(userErrorMessage(error, { fallback: "La recherche d’employés est indisponible." }));
    } finally {
      setLoadingEmployees(false);
    }
  }

  async function lookupBadge(raw: string) {
    const code = raw.trim();
    if (!code || lookupLock.current) return;
    lookupLock.current = true;
    setLookupPending(true);
    setSelectedEmployee(null);
    setVerifiedBadge("");
    try {
      const { data } = await api.get<Employee>("/hr/attendance-events/badge/lookup", { params: { code } });
      setSelectedEmployee(data);
      setBadgeUid(code);
      setVerifiedBadge(code);
    } catch (error) {
      toast.error(userErrorMessage(error, { fallback: "Carte de service introuvable." }));
    } finally {
      lookupLock.current = false;
      setLookupPending(false);
    }
  }

  useEffect(() => {
    if (!scanning) return;
    type Detector = { detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };
    const CameraDetector = (window as Window & { BarcodeDetector?: new (options: { formats: string[] }) => Detector }).BarcodeDetector;
    let cancelled = false;
    let stream: MediaStream | undefined;
    let frame = 0;
    async function start() {
      try {
        if (!CameraDetector || !navigator.mediaDevices?.getUserMedia) throw new Error("La lecture par caméra est indisponible sur ce navigateur. Utilisez un lecteur USB ou saisissez le code.");
        const detector = new CameraDetector({ formats: ["qr_code", "code_128", "code_39", "ean_13", "ean_8"] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
        if (cancelled || !video.current) { stream.getTracks().forEach((track) => track.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
        const scan = async () => {
          if (cancelled || !video.current) return;
          const [match] = await detector.detect(video.current).catch(() => []);
          if (cancelled) return;
          if (match?.rawValue) {
            setScanning(false);
            setBadgeUid(match.rawValue);
            void lookupBadge(match.rawValue);
          } else frame = window.setTimeout(() => void scan(), 150);
        };
        void scan();
      } catch (error) {
        if (!cancelled) {
          toast.error(error instanceof Error && !CameraDetector ? error.message : "Caméra inaccessible. Utilisez un lecteur USB ou saisissez le code.");
          setScanning(false);
        }
      }
    }
    void start();
    return () => { cancelled = true; window.clearTimeout(frame); stream?.getTracks().forEach((track) => track.stop()); };
  }, [scanning]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selectedEmployee?.id) {
      toast.error("Sélectionnez d'abord l'employé à pointer.");
      return;
    }
    setPosting(true);
    try {
      const response = await api.post("/hr/attendance-events", {
        employeeId: selectedEmployee.id,
        eventAt: new Date().toISOString(),
        type: mode,
        source: verifiedBadge ? "BADGE" : "MANUAL",
        badgeUid: badgeUid || selectedEmployee.badgeNumber || selectedEmployee.employeeNumber || undefined,
        deviceId: "FRONT_DESK_ATTENDANCE_KIOSK",
        metadata: {
          kiosk: true,
          capturedBy: "frontdesk",
          capturedAt: new Date().toISOString(),
        },
      });
      const event = response.data || {};
      setLastEvent({
        ...event,
        employeeName: employeeLabel(selectedEmployee),
        employeeNumber: selectedEmployee.employeeNumber,
        type: mode,
        eventAt: event.eventAt || new Date().toISOString(),
      });
      toast.success(mode === "CHECK_IN" ? "Arrivée enregistrée." : "Départ enregistré.");
      setQuery("");
      setEmployees([]);
      setSelectedEmployee(null);
      setBadgeUid("");
      setVerifiedBadge("");
      badgeInput.current?.focus();
    } catch (error: any) {
      toast.error(userErrorMessage(error, { fallback: "Impossible d’enregistrer le pointage." }));
    } finally {
      setPosting(false);
    }
  }

  const currentDate = useMemo(() => now.toLocaleDateString("fr-FR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }), [now]);
  const currentTime = useMemo(() => now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }), [now]);

  return (
    <main className="min-h-screen bg-[var(--workspace-display)] text-white">
      <div className="mx-auto grid min-h-screen max-w-7xl grid-rows-[auto_1fr] px-6 py-6">
        <header className="flex items-center justify-between gap-4 border-b border-white/10 pb-6">
          <div className="flex items-center gap-4">
            <Link href={`/${locale}/hospital/hr?resource=attendance`} className="flex h-12 w-12 items-center justify-center border border-white/15 bg-white/5 text-white hover:bg-white/10">
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div className="flex h-14 w-14 items-center justify-center bg-blue-700">
              <BadgeCheck className="h-8 w-8" />
            </div>
            <div>
              <h1 className="text-3xl font-black tracking-normal">Kiosque de présence</h1>
              <p className="text-sm font-bold text-slate-300">Pointage arrivée et départ du personnel.</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-sm font-black uppercase text-blue-200">{currentDate}</p>
            <p className="text-3xl font-black tabular-nums">{currentTime}</p>
          </div>
        </header>

        <section className="grid items-start gap-6 py-8 lg:grid-cols-[1fr_390px]">
          <form onSubmit={submit} className="grid rounded-lg gap-6 border border-white/10 bg-card p-6 text-slate-950 shadow-2xl">
            <div className="flex items-start gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center bg-blue-700 text-white">
                <UserRound className="h-7 w-7" />
              </div>
              <div>
                <h2 className="text-2xl font-black">Identifier l’employé</h2>
                <p className="text-sm font-bold text-muted-foreground">Recherchez par nom, matricule, téléphone ou email.</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 border border-border bg-muted/55 p-2">
              <button type="button" onClick={() => setMode("CHECK_IN")} className={`flex h-16 items-center justify-center gap-3 text-lg font-black ${mode === "CHECK_IN" ? "bg-blue-700 text-white" : "text-slate-600 hover:bg-white"}`}>
                <LogIn className="h-6 w-6" />
                Arrivée
              </button>
              <button type="button" onClick={() => setMode("CHECK_OUT")} className={`flex h-16 items-center justify-center gap-3 text-lg font-black ${mode === "CHECK_OUT" ? "bg-slate-950 text-white" : "text-slate-600 hover:bg-white"}`}>
                <LogOut className="h-6 w-6" />
                Départ
              </button>
            </div>

            <label className="grid gap-2">
              <span className="text-xs font-black uppercase text-muted-foreground">Recherche employé</span>
              <div className="flex h-16 items-center border border-slate-300 bg-card px-4 focus-within:border-blue-700">
                <Search className="mr-3 h-6 w-6 text-slate-400" />
                <input value={query} onChange={(event) => setQuery(event.target.value)} autoFocus className="h-full flex-1 text-xl font-black outline-none" placeholder="Nom, matricule, téléphone..." />
                {loadingEmployees && <Loader2 className="h-5 w-5 animate-spin text-blue-700" />}
              </div>
            </label>

            {!!employees.length && (
              <div className="grid max-h-80 gap-2 overflow-auto border border-border bg-muted/55 p-2">
                {employees.map((employee) => (
                  <button key={employee.id} type="button" onClick={() => { setSelectedEmployee(employee); setVerifiedBadge(""); setBadgeUid(""); }} className={`grid gap-1 border px-4 py-4 text-left ${selectedEmployee?.id === employee.id ? "border-blue-700 bg-blue-50 text-blue-900" : "border-border bg-card hover:border-blue-300"}`}>
                    <span className="text-lg font-black">{employeeLabel(employee)}</span>
                    <span className="text-sm font-bold text-muted-foreground">
                      {[employee.employeeNumber, employee.department, employee.position].filter(Boolean).join(" · ") || "Dossier employé"}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <label htmlFor="attendance-badge" className="text-sm font-semibold">Carte de service · QR code ou code-barres</label>
              <div className="flex flex-wrap gap-2">
                <input id="attendance-badge" ref={badgeInput} value={badgeUid} maxLength={128} autoComplete="off" disabled={lookupPending || posting} onChange={(event) => { setBadgeUid(event.target.value); if (verifiedBadge) setSelectedEmployee(null); setVerifiedBadge(""); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void lookupBadge(badgeUid); } }} className="h-12 min-w-32 flex-1 rounded-md border border-border bg-card px-3 outline-none focus:border-ring" placeholder="Scanner la carte ou saisir son code" />
                <button type="button" disabled={!badgeUid.trim() || lookupPending || posting} onClick={() => void lookupBadge(badgeUid)} className="rounded-md border border-border px-3 text-sm font-semibold disabled:opacity-50">{lookupPending ? "Recherche…" : "Identifier"}</button>
                <button type="button" disabled={lookupPending || posting} onClick={() => setScanning(!scanning)} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-semibold"><ScanLine className="size-4" />{scanning ? "Fermer la caméra" : "Scanner avec la caméra"}</button>
              </div>
              {scanning && <video ref={video} muted playsInline className="max-h-56 w-full rounded-lg bg-black object-contain" aria-label="Aperçu de la caméra" />}
            </div>

            <div className="border border-blue-100 bg-blue-50 p-5">
              <p className="text-xs font-black uppercase text-blue-700">Sélection</p>
              <p className="mt-1 text-2xl font-black">{selectedEmployee ? employeeLabel(selectedEmployee) : "Aucun employé sélectionné"}</p>
              {selectedEmployee && <p className="mt-1 text-sm font-bold text-slate-600">{[selectedEmployee.employeeNumber, selectedEmployee.department, selectedEmployee.position].filter(Boolean).join(" · ")}</p>}
            </div>

            <button type="submit" disabled={posting || lookupPending || !selectedEmployee} className="flex h-16 items-center justify-center gap-3 bg-blue-700 text-xl font-black text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300">
              {posting ? <Loader2 className="h-6 w-6 animate-spin" /> : <ShieldCheck className="h-6 w-6" />}
              Valider le pointage
            </button>
          </form>

          <aside className="grid gap-6">
            <div className="border border-white/10 bg-white/5 p-6">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center bg-card text-slate-950">
                  <Clock3 className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase text-blue-200">Session kiosk</p>
                  <h2 className="text-xl font-black">Prêt au pointage</h2>
                </div>
              </div>
              <div className="mt-6 grid gap-3 text-sm font-bold text-slate-300">
                <p>1. Recherchez l’employé.</p>
                <p>2. Sélectionnez arrivée ou départ.</p>
                <p>3. Validez, puis le registre RH est mis à jour.</p>
              </div>
            </div>

            <div className="border border-white/10 bg-card p-6 text-slate-950">
              <p className="text-xs font-black uppercase text-muted-foreground">Dernier pointage</p>
              {lastEvent ? (
                <div className="mt-4 grid gap-3">
                  <p className="text-2xl font-black">{lastEvent.employeeName || lastEvent.fullName}</p>
                  <p className="text-lg font-black text-blue-700">{eventTypeLabel(lastEvent.type)}</p>
                  <p className="text-sm font-bold text-muted-foreground">{lastEvent.employeeNumber || ""}</p>
                  <p className="text-sm font-bold text-muted-foreground">{new Date(lastEvent.eventAt || lastEvent.createdAt || Date.now()).toLocaleString("fr-FR")}</p>
                </div>
              ) : (
                <p className="mt-4 text-sm font-bold text-muted-foreground">Aucun pointage validé sur cet écran.</p>
              )}
            </div>
          </aside>
        </section>
      </div>
    </main>
  );
}
