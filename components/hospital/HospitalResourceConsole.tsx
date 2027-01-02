"use client";

import { Select, SelectOption } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ResizableTable } from "@/components/ui/resizable-table";
import { isStatusField, StatusIndicator } from "@/components/ui/status-indicator";

import { HospitalPrintIdentity, hospitalPrintName } from "@/components/hospital/HospitalPrintIdentity";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Activity, ArrowLeft, ArrowDown, ArrowUp, ArrowUpDown, Baby, BadgeDollarSign, BrainCircuit, CheckCircle2, CreditCard, Database, Download, Edit3, Eye, FileText, FolderOpen, IdCard, Loader2, Monitor, Plus, Printer, Receipt, RefreshCcw, Search, Send, Smartphone, Trash2, UploadCloud, UserRound, X } from "lucide-react";
import DashboardNavbar from "@/components/dashboard/DashboardNavbar";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import { useSidebar } from "@/contexts/SidebarContext";
import { findHospitalModule, hospitalReferences } from "@/shared/config/hospital-modules";
import { hospitalBooleanLabel, hospitalText, hospitalUi, hospitalValueLabel, localizeHospitalModule } from "@/shared/config/hospital-i18n";
import { api } from "@/shared/lib/http/api";
import { SpecialtyDashboard } from "./resource-console/SpecialtyDashboard";
import { SpecialtyWorkflowPanel } from "./resource-console/SpecialtyWorkflowPanel";
import { ImagingImagePanel } from "./resource-console/ImagingImagePanel";
import { OdontogramSummary } from "./resource-console/Odontogram";
import { OfflineHandoverReview } from "./resource-console/OfflineHandoverReview";
import { PreparedWaitingRoomCall } from "./resource-console/PreparedWaitingRoomCall";
import { OfflineOperationReview } from "./resource-console/OfflineOperationReview";
import { OfflineConsultationNotice } from "./resource-console/OfflineConsultationNotice";
import { StaffWorkspace } from "./resource-console/StaffWorkspace";
import { isDoclynDesktop, printService } from "@/shared/services/print.service";
import { useMe } from "@/shared/hooks/auth.hooks";
import { canAccessHospitalModule, canAccessHospitalResource, getAccessibleHospitalResources, getFirstAccessibleHospitalModule, getUserRoles, hasHospitalModulePermission } from "@/shared/lib/auth/module-access";
import type { OperationAction, OperationKind, OperationState } from "@/components/hospital/resource-console/types";
import { cleanObject, cleanPayload, defaultForm, defaultOperationForm, formatValue, invoiceApiPayload, isTechnicalKey, isUuid, invoiceBalance, moneyNumber, normalizeRows, readError, relationLabel, validateOperation, nextStatuses } from "@/components/hospital/resource-console/utils";
import { StaffScheduleBoard } from "@/components/hospital/resource-console/StaffScheduleBoard";
import { EmergencyTriagePanel } from "@/components/hospital/resource-console/EmergencyTriagePanel";
import { EmergencyDispositionPanel } from "@/components/hospital/resource-console/EmergencyDispositionPanel";
import { EmergencyBillingPanel, emergencyBillingLabel } from "@/components/hospital/resource-console/EmergencyBillingPanel";
import { AccountingReversalPanel } from "@/components/hospital/resource-console/AccountingReversalPanel";
import { EmergencyIdentityPanel } from "@/components/hospital/resource-console/EmergencyIdentityPanel";
import { AccountingPeriodPanel } from "@/components/hospital/resource-console/AccountingPeriodPanel";
import { AccountingReviewPanel } from "@/components/hospital/resource-console/AccountingReviewPanel";
import { CashierDashboard } from "@/components/hospital/resource-console/CashierDashboard";
import { PediatricsDashboard } from "@/components/dashboard/PediatricsDashboard";
import { PatientsDashboard } from "@/components/dashboard/PatientsDashboard";
import { ReportsDashboard } from "@/components/dashboard/ReportsDashboard";
import { DepartmentDashboard } from "@/components/hospital/resource-console/DepartmentDashboard";
import { FieldInput } from "@/components/hospital/resource-console/FieldInput";
import { ProfessionalError } from "@/components/hospital/resource-console/ProfessionalError";
import { AppointmentsCalendarView } from "@/components/hospital/resource-console/AppointmentsCalendarView";
import { PrintDialog } from "@/components/hospital/resource-console/PrintDialog";
import { OperationDialog } from "@/components/hospital/resource-console/OperationDialog";
import RichTextEditor from "@/components/forms/RichTextEditor";

type MissingPricingRow = {
  serviceCode: string;
  description: string;
  count: number;
  unitPrice: string;
  insurancePrice: string;
};

type MissingPricingState = {
  name: string;
  currency: string;
  validFrom: string;
  rows: MissingPricingRow[];
};

type PricingDialogState = {
  kind: "activate" | "close" | "delete";
  row: any;
  validTo?: string;
};

export default function HospitalResourceConsole() {
  const params = useParams<{ locale: string; module?: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { isCollapsed } = useSidebar();
  const locale = params.locale || "fr";
  const printLocale: "fr" | "en" = locale === "en" ? "en" : "fr";
  const baseModule = findHospitalModule(params.module);
  const module = useMemo(() => localizeHospitalModule(baseModule, locale), [baseModule, locale]);
  const { data: user, isLoading: userLoading, refetch: refreshProfile } = useMe();
  const accessibleResources = useMemo(() => (user ? getAccessibleHospitalResources(user, module) : module.resources), [module, user]);
  const selectedKey = searchParams.get("resource") || accessibleResources[0]?.key || module.resources[0]?.key;
  const selected = accessibleResources.find((item) => item.key === selectedKey) || accessibleResources[0] || module.resources[0];
  const canAccessModule = canAccessHospitalModule(user, module.key);
  const canAccessSelected = canAccessHospitalResource(user, module.key, selected?.key);
  const canCreateSelected = selected?.canCreate !== false && hasHospitalModulePermission(user, module.key, selected?.key, "CREATE");
  const canUpdateSelected = selected?.canUpdate !== false && hasHospitalModulePermission(user, module.key, selected?.key, "UPDATE");
  const canEditSelected = canUpdateSelected && selected?.canEditDetails !== false;
  const canValidateSelected = hasHospitalModulePermission(user, module.key, selected?.key, "VALIDATE");
  const canUseBillingActions = selected?.endpoint === "/pharmacy/dispensations"
    ? hasHospitalModulePermission(user, "billing", "invoices", "CREATE")
    : hasHospitalModulePermission(user, module.key, selected?.key, "CREATE");
  const canCreateBloodRequest = hasHospitalModulePermission(user, "blood-bank", "requests", "CREATE");
  const canPrintSelected = selected?.endpoint !== "/billing/invoices/route" && selected?.endpoint !== "/specialties/settings" && selected?.endpoint !== "/specialties/dialysis/machines" && (hasHospitalModulePermission(user, module.key, selected?.key, "PRINT") || selected?.endpoint === "/prescriptions");

  const canCloseCashSession = (row: any) =>
    selected?.endpoint === "/billing/cash-sessions" &&
    Boolean(row?.id && user?.id && row.cashierId === user.id && row.status === "OPEN") &&
    hasHospitalModulePermission(user, module.key, selected.key, "UPDATE");

  const [canDownloadOffline, setCanDownloadOffline] = useState(false);
  const [downloadingOffline, setDownloadingOffline] = useState(false);
  const [canUseDraftBridge, setCanUseDraftBridge] = useState(false);
  const [draftBusy, setDraftBusy] = useState(false);
  const [draft, setDraft] = useState<OfflineDraft | null>(null);
  const [attemptedQueuedSubmission, setAttemptedQueuedSubmission] = useState(false);
  useEffect(() => {
    setCanDownloadOffline(Boolean(getDesktopTableBridge()));
    setCanUseDraftBridge(Boolean(getDesktopDraftBridge()?.saveDraft));
  }, []);

  const [rows, setRows] = useState<any[]>([]);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [patientDashboardDays, setPatientDashboardDays] = useState(30);
  const [pageSize, setPageSize] = useState(50);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState<Record<string, any>>({});
  const [formOpen, setFormOpen] = useState(false);
  const [handoverRetryId, setHandoverRetryId] = useState<string>();
  const [editingRow, setEditingRow] = useState<any | null>(null);
  const [rowSelection, setRowSelection] = useState<{ endpoint: string; page: number; row: any } | null>(null);
  const [viewRow, setViewRow] = useState<any | null>(null);
  const [operation, setOperation] = useState<OperationState | null>(null);
  const [operationForm, setOperationForm] = useState<Record<string, any>>({});
  const [pricingDialog, setPricingDialog] = useState<PricingDialogState | null>(null);
  const [missingPricing, setMissingPricing] = useState<MissingPricingState | null>(null);
  const [printDialog, setPrintDialog] = useState<{ row?: any } | null>(null);
  const [badgeDialog, setBadgeDialog] = useState<{ row: any } | null>(null);
  const [aiDialog, setAiDialog] = useState<{ row: any; result?: any; loading: boolean; title?: string; subtitle?: string } | null>(null);
  const [scheduleView, setScheduleView] = useState<"board" | "list">("board");
  const [accommodationView, setAccommodationView] = useState<"cards" | "list">("cards");
  const isAccommodation = ["/admissions/rooms", "/admissions/beds"].includes(selected?.endpoint ?? "");
  const [referenceLabels, setReferenceLabels] = useState<Record<string, Record<string, string>>>({});
  const [importingWho, setImportingWho] = useState(false);
  const [sortColumn, setSortColumn] = useState("");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const loadSequence = useRef(0);
  const [specialtyRefreshKey, setSpecialtyRefreshKey] = useState(0);
  const [specialtyCounts, setSpecialtyCounts] = useState<{ endpoint: string; counts: Record<string, number> }>();
  const [currentCashSession, setCurrentCashSession] = useState<any | null>(null);

  const load = async (options?: { silent?: boolean }) => {
    const sequence = ++loadSequence.current;
    if (module.key === "workspace") return;
    if (!selected) return;
    if (userLoading || !user || !canAccessModule || !canAccessSelected) {
      setLoading(false);
      return;
    }
    if (!options?.silent) setLoading(true);
    setError("");
    if (fromDate && toDate && fromDate > toDate) {
      setRows([]);
      setTotalRows(0);
      setSpecialtyCounts(undefined);
      setError("La date de début doit précéder ou être égale à la date de fin.");
      if (!options?.silent) setLoading(false);
      return;
    }
    try {
      const listEndpoint = selected.listEndpoint ?? selected.endpoint;
      const [response, cashSessionResponse] = await Promise.all([
        api.get(listEndpoint, { params: {
          ...resourceQueryParams(listEndpoint, debouncedQuery, fromDate, toDate, statusFilter, page, pageSize),
          ...(listEndpoint === "/patients/dashboard/summary" && { days: patientDashboardDays }),
        } }),
        selected.endpoint === "/billing/cash-sessions" ? api.get("/billing/cash-sessions/current") : Promise.resolve(null),
      ]);
      if (sequence !== loadSequence.current) return;
      const statusCounts = response.data?.meta?.statusCounts;
      setSpecialtyCounts(isSpecialtyEncounter(selected.endpoint) && statusCounts
        ? { endpoint: selected.endpoint, counts: statusCounts }
        : undefined);
      setCurrentCashSession(cashSessionResponse?.data ?? null);
      const dataRows = normalizeRows(response.data);
      setTotalRows(readTotalRows(response.data, dataRows.length));
      let nextRows = dataRows;
      if (selected.endpoint === "/hr/attendance-events") {
        const employeesResponse = await api.get("/hr/employees", { params: { limit: 100 } });
        nextRows = buildAttendanceRegister(dataRows, normalizeRows(employeesResponse.data));
      }
      if (sequence !== loadSequence.current) return;
      setRows(nextRows);
      const labels = await buildReferenceLabels(referenceKeysForRows(selected.columns.map((column) => column.key), nextRows), nextRows);
      if (sequence === loadSequence.current) {
        setReferenceLabels(labels);
        void saveOfflineTable(nextRows, labels, true).catch(() => {});
      }
    } catch (err: any) {
      if (sequence !== loadSequence.current) return;
      const message = readError(err);
      setSpecialtyCounts(undefined);
      setRows([]);
      setTotalRows(0);
      setReferenceLabels({});
      if (selected.endpoint === "/billing/cash-sessions") setCurrentCashSession(null);
      setError(message);
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  };

  useEffect(() => {
    setForm(defaultForm(selected?.fields ?? []));
    load();
  }, [selected?.endpoint, userLoading, user?.id, canAccessModule, canAccessSelected, debouncedQuery, fromDate, toDate, statusFilter, page, pageSize, patientDashboardDays]);

  async function saveOfflineTable(sourceRows: any[], labels: Record<string, Record<string, string>>, automatic = false) {
    const desktop = getDesktopTableBridge();
    if (!desktop || !user || !selected?.columns.length || !canAccessSelected || isDashboard) return;
    const columns = selected.columns.slice(0, 32);
    const records = sourceRows.slice(0, 100);
    await desktop.saveTable({
      key: `${module.key}:${selected.key}`,
      userId: user.id,
      title: `${module.title} · ${selected.title}`.slice(0, 180),
      columns: columns.map(({ label }) => label.slice(0, 120)),
      rows: records.map((row) => columns.map(({ key }) => {
        const value = row[key];
        if (isPhotoDetailKey(key) || isImageAttachment(value) || isImageUrl(value)) return "";
        return safeCellText(displayCell(row, key, labels, locale)).slice(0, 500);
      })),
      automatic,
      page,
      pageSize,
      filters: [debouncedQuery.trim(), fromDate, toDate, statusFilter],
    });
  }

  async function downloadOfflineTable() {
    const desktop = getDesktopTableBridge();
    if (!desktop || !user || !canAccessSelected || !selected || downloadingOffline) return;
    setDownloadingOffline(true);
    try {
      const endpoint = selected.listEndpoint ?? selected.endpoint;
      const { data } = await api.get(endpoint, {
        params: resourceQueryParams(endpoint, debouncedQuery, fromDate, toDate, statusFilter, page, pageSize),
      });
      await saveOfflineTable(normalizeRows(data), referenceLabels);
      toast.success("Page disponible dans les listes hors ligne.");
    } catch (failure) {
      const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, "") : "";
      toast.error(message || "Impossible de télécharger cette page hors ligne.");
    } finally {
      setDownloadingOffline(false);
    }
  }

  const requestedRecord = selected?.endpoint === "/emr/documents" ? searchParams.get("document") : searchParams.get("suivi");
  useEffect(() => {
    if (userLoading || !canAccessSelected || !selected?.endpoint || !(isSpecialtyEncounter(selected.endpoint) || selected.endpoint === "/emr/documents")
      || !requestedRecord || !isUuid(requestedRecord)) return;
    const request = new AbortController();
    setViewRow(null);
    api.get(`${selected.endpoint}/${requestedRecord}`, { signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setViewRow(data); })
      .catch((failure) => { if (!request.signal.aborted) toast.error(readError(failure)); });
    return () => request.abort();
  }, [canAccessSelected, requestedRecord, selected?.endpoint, user?.id, userLoading]);

  useEffect(() => {
    if (!(selected?.endpoint.startsWith("/pricing/service-requests") || selected?.listEndpoint?.includes("paidOnly=true") || selected?.endpoint === "/blood-bank/payment-requests" || selected?.endpoint === "/blood-bank/transfusions") || !user || !canAccessModule || !canAccessSelected) return;
    const refresh = () => { if (document.visibilityState === "visible") void load({ silent: true }); };
    const timer = window.setInterval(refresh, 5_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [selected?.endpoint, selected?.listEndpoint, user?.id, canAccessModule, canAccessSelected, debouncedQuery, fromDate, toDate, statusFilter, page, pageSize]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setQuery("");
    setDebouncedQuery("");
    setFromDate("");
    setToDate("");
    setStatusFilter("");
    setPage(1);
    setSortColumn("");
    setSortDirection("asc");
  }, [selected?.endpoint]);

  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, fromDate, toDate, statusFilter, pageSize]);

  const filtered = useMemo(() => {
    if (!sortColumn) return rows;
    return [...rows].sort((left, right) => {
      const leftValue = left?.[sortColumn];
      const rightValue = right?.[sortColumn];
      const direction = sortDirection === "asc" ? 1 : -1;
      if (leftValue == null && rightValue == null) return 0;
      if (leftValue == null) return direction;
      if (rightValue == null) return -direction;
      if (typeof leftValue === "number" && typeof rightValue === "number") return (leftValue - rightValue) * direction;
      return String(leftValue).localeCompare(String(rightValue), locale, { numeric: true, sensitivity: "base" }) * direction;
    });
  }, [locale, rows, sortColumn, sortDirection]);
  const pageCount = Math.max(1, Math.ceil(Math.max(totalRows, filtered.length) / pageSize));
  const statusOptions = useMemo(() => {
    if (selected?.endpoint === "/billing/invoices") {
      return [
        { value: "DRAFT", label: locale === "en" ? "Draft" : "Brouillon" },
        { value: "ISSUED", label: locale === "en" ? "Issued" : "Émise" },
        { value: "PARTIALLY_PAID", label: locale === "en" ? "Partially paid" : "Partiellement payée" },
        { value: "PAID", label: locale === "en" ? "Paid" : "Payée" },
        { value: "VOID", label: locale === "en" ? "Void" : "Annulée" },
      ];
    }
    const statusField = selected?.fields?.find((field: any) => field.name === "status" && Array.isArray(field.options));
    return (statusField?.options ?? []).map((option: any) => ({
      value: String(option?.value ?? option),
      label: String(option?.label ?? option?.value ?? option),
    })).filter((option: any) => option.value);
  }, [selected?.endpoint, selected?.fields, locale]);

  const specialtyQueue = Boolean(selected?.endpoint && isSpecialtyEncounter(selected.endpoint));
  const specialtyHistory = specialtyQueue && searchParams.get("vue") === "historique";
  const specialtyOverview = specialtyQueue && canAccessSelected && !specialtyHistory;
  const requestedHistoryStatus = specialtyHistory ? searchParams.get("statut") ?? "" : "";

  useEffect(() => {
    if (!specialtyQueue) return;
    setStatusFilter(requestedHistoryStatus);
    setPage(1);
    setRowSelection(null);
    if (!specialtyHistory) {
      setQuery("");
      setDebouncedQuery("");
      setFromDate("");
      setToDate("");
    }
  }, [selected?.endpoint, specialtyQueue, specialtyHistory, requestedHistoryStatus]);

  function openSpecialtyHistory(status: string) {
    const query = new URLSearchParams({ resource: "encounters", vue: "historique" });
    if (status) query.set("statut", status);
    router.push(`/${locale}/hospital/${module.key}?${query}`);
  }

  const countByStatus = specialtyCounts?.endpoint === selected?.endpoint ? specialtyCounts?.counts : undefined;
  const showStatusSelect = statusOptions.length > 0 && (!specialtyQueue || !canAccessSelected);

  useEffect(() => {
    if (statusFilter && !statusOptions.some((option) => option.value === statusFilter)) setStatusFilter("");
  }, [statusFilter, statusOptions]);

  const draftKey = `${module.key}:${selected?.key}`;
  const canUseDraft = canUseDraftBridge && Boolean(user) && canAccessSelected && canCreateSelected
    && !editingRow && !form.previousEncounterId
    && !["finance", "admin", "portals"].includes(module.group)
    && Boolean(selected?.fields.some(isOfflineDraftField));

  async function manageDraft(action: "save" | "read" | "discard", automatic = false) {
    const desktop = getDesktopDraftBridge();
    if (!desktop || !canUseDraft || !user || draftBusy || (automatic && posting)) return;
    const identity = { userId: user.id, key: draftKey };
    setDraftBusy(true);
    try {
      if (action === "save") {
        const fields: Record<string, OfflineDraftValue> = {};
        for (const field of editableFields(selected.fields, selected.endpoint, false, form.unidentifiedPatient === true, false, false)) {
          if (!isOfflineDraftField(field)) continue;
          const value: unknown = form[field.name];
          if (typeof value === "string" || typeof value === "boolean" || typeof value === "number"
            || (Array.isArray(value) && value.every((item) => typeof item === "string"))) {
            fields[field.name] = value;
          }
        }
        if (automatic) {
          const defaults = defaultForm(selected.fields);
          const hasChanges = Object.entries(fields).some(([name, value]) =>
            JSON.stringify(value ?? "") !== JSON.stringify(defaults[name] ?? ""));
          if (!hasChanges) return;
        }
        if (!Object.keys(fields).length) throw new Error("Renseignez au moins un champ compatible.");
        const saved = await desktop.saveDraft({ ...identity, previousDraftId: draft?.key === draftKey ? draft.id : undefined, title: `${module.title} · ${selected.title}`.slice(0, 180), fields, preserveExisting: automatic });
        setDraft(saved);
        toast.success("Brouillon enregistré sur ce poste.");
      } else if (action === "read") {
        const saved = await desktop.readDraft(identity);
        if (!saved) {
          toast.info("Aucun brouillon enregistré pour ce formulaire.");
          return;
        }
        const values = defaultForm(selected.fields);
        for (const field of selected.fields.filter(isOfflineDraftField)) {
          if (Object.hasOwn(saved.fields, field.name)) values[field.name] = saved.fields[field.name];
        }
        setForm(values);
        setDraft(saved);
        toast.success("Brouillon repris.");
      } else if (draft?.key === draftKey) {
        await desktop.removeDraft({ ...identity, id: draft.id });
        setDraft(null);
        toast.success("Copie du brouillon retirée de ce poste.");
      }
    } catch (failure) {
      const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, "") : "";
      if (!automatic) toast.error(message || "Impossible d’accéder au brouillon.");
    } finally {
      setDraftBusy(false);
    }
  }

  useEffect(() => {
    if (!formOpen || !canUseDraft) return;
    const saveOnDisconnect = () => { void manageDraft("save", true); };
    window.addEventListener("doclyn:connection-lost", saveOnDisconnect);
    return () => window.removeEventListener("doclyn:connection-lost", saveOnDisconnect);
  });

  async function queuePatientRegistration() {
    const desktop = getDesktopDraftBridge();
    if (!desktop?.registerPatient || !user || !canUseDraft || posting || attemptedQueuedSubmission
      || selected.endpoint !== "/patients") return;
    setPosting(true);
    try {
      if (form.photoUrl) throw new Error("Ajoutez la photo après la synchronisation.");
      const patient = cleanPayload(form, selected.fields.filter(({ name }) => name !== "photoUrl"));
      await desktop.registerPatient({ userId: user.id, patient, draftId: draft?.key === draftKey ? draft.id : undefined });
      setDraft(null);
      setForm(defaultForm(selected.fields));
      setFormOpen(false);
      toast.success("Fiche en attente de transmission. Le numéro de dossier sera attribué à la synchronisation.");
    } catch (failure) {
      const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, "") : "";
      toast.error(message || "Impossible de mettre la fiche en attente.");
    } finally {
      setPosting(false);
    }
  }

  async function queueSecureBooking() {
    const desktop = getDesktopDraftBridge();
    if (!desktop?.queueBooking || !user || !canUseDraft || posting || attemptedQueuedSubmission
      || selected.endpoint !== "/appointments/book") return;
    setPosting(true);
    try {
      const { slotStart, ...fields } = cleanPayload(form, selected.fields.filter(({ name }) => name !== "bookingSource"));
      const requested = new Date(slotStart);
      if (!Number.isFinite(requested.getTime())) throw new Error("Renseignez le créneau demandé.");
      await desktop.queueBooking({
        userId: user.id, booking: { ...fields, scheduledAt: requested.toISOString() },
        draftId: draft?.key === draftKey ? draft.id : undefined,
      });
      setDraft(null);
      setForm(defaultForm(selected.fields));
      setFormOpen(false);
      toast.success("Demande en attente. Le rendez-vous sera confirmé après vérification du créneau.");
    } catch (failure) {
      const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, "") : "";
      toast.error(message || "Impossible de mettre la réservation en attente.");
    } finally {
      setPosting(false);
    }
  }

  const openCreate = () => {
    setHandoverRetryId(undefined);
    if (!canCreateSelected) return;
    setDraft(null);
    setAttemptedQueuedSubmission(false);
    setEditingRow(null);
    setForm(defaultForm(selected?.fields ?? []));
    setFormOpen(true);
  };

  const openEdit = async (row: any) => {
    setHandoverRetryId(undefined);
    if (!canEditSelected || !allowsResourceEdit(selected.endpoint, row.status)) return;
    if (selected.endpoint === "/pricing/price-lists") {
      try {
        const response = await api.get(`${selected.endpoint}/${row.id}`);
        row = response.data;
      } catch (error) {
        toast.error(readError(error));
        return;
      }
    }
    setEditingRow(row);
    const values = defaultForm(selected?.fields ?? [], row);
    if (isSpecialtyEncounter(selected.endpoint) && row.scheduledAt) {
      const date = new Date(row.scheduledAt);
      if (Number.isFinite(date.getTime())) {
        const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
        values.scheduledAt = local.toISOString().slice(0, 16);
      }
    }
    setForm(values);
    setFormOpen(true);
  };

  const activatePriceList = (row: any) => {
    if (posting || !canUpdateSelected || selected.endpoint !== "/pricing/price-lists" || row?.status !== "DRAFT") return;
    setPricingDialog({ kind: "activate", row });
  };

  const closePriceList = (row: any) => {
    if (posting || !canUpdateSelected || selected.endpoint !== "/pricing/price-lists" || row?.status !== "ACTIVE") return;
    setPricingDialog({ kind: "close", row, validTo: defaultPriceListEndDate(row.validFrom) });
  };

  const confirmPricingDialog = async () => {
    if (posting || !pricingDialog) return;
    const dialog = pricingDialog;
    if (dialog.kind === "close" && (!dialog.validTo || (dialog.row.validFrom && dialog.validTo <= String(dialog.row.validFrom).slice(0, 10)))) {
      toast.error("La date de fin doit être postérieure à la date de début.");
      return;
    }
    setPosting(true);
    setError("");
    try {
      if (dialog.kind === "activate") {
        await api.patch(`/pricing/price-lists/${dialog.row.id}/activate`);
        toast.success("Grille tarifaire activée.");
      } else if (dialog.kind === "close") {
        await api.patch(`/pricing/price-lists/${dialog.row.id}/close`, { validTo: dialog.validTo });
        toast.success("Grille tarifaire clôturée.");
      } else {
        await api.delete(`${selected.endpoint}/${dialog.row.id}`);
        toast.success("Élément supprimé.");
      }
      setPricingDialog(null);
      await load();
    } catch (err: any) {
      const message = readError(err);
      if (dialog.kind === "delete") toast.error(message);
      else setError(message);
    } finally {
      setPosting(false);
    }
  };

  const deletePricingRow = (row: any) => {
    if (posting) return;
    setPricingDialog({ kind: "delete", row });
  };

  const openView = (row: any) => {
    if (selected.endpoint === "/patients" && row?.id) {
      router.push(`/${locale}/hospital/patients/${row.id}`);
      return;
    }
    setViewRow(row);
  };

  const closeQueueEncounter = async (row: any) => {
    if (!row?.id) return;
    setPosting(true);
    setError("");
    try {
      await api.patch(`/reception/waiting-room/${row.id}/close`);
      toast.success("Passage patient clôturé.");
      await load();
    } catch (err: any) {
      const message = await readDownloadError(err);
      setError(message);
      toast.error(message);
    } finally {
      setPosting(false);
    }
  };

  const downloadBackup = async (row: any) => {
    if (!row?.id) return;
    setPosting(true);
    setError("");
    try {
      await downloadBackupFile(row.id, row.fileName);
      toast.success("Sauvegarde téléchargée.");
    } catch (err: any) {
      if (err?.response?.status === 404) {
        try {
          toast.message("Sauvegarde introuvable. Création d’une nouvelle sauvegarde...");
          const created = await api.post("/backups", { scope: "DATABASE" });
          const fresh = await waitForBackupCompletion(created.data?.id);
          await downloadBackupFile(fresh.id, fresh.fileName);
          toast.success("Nouvelle sauvegarde téléchargée.");
          await load();
        } catch (fallbackError: any) {
          const message = await readDownloadError(fallbackError);
          setError(message);
          toast.error(message);
        }
      } else {
        const message = await readDownloadError(err);
        setError(message);
        toast.error(message);
      }
    } finally {
      setPosting(false);
    }
  };

  const submit = async () => {
    if (!selected) return;
    if (selected.endpoint === "/billing/cash-sessions" && currentCashSession?.id && editingRow?.id === currentCashSession.id) {
      if (!canCloseCashSession(currentCashSession)) return;
      setPosting(true);
      setError("");
      try {
        await api.patch(`/billing/cash-sessions/${currentCashSession.id}/close`, { closingNote: form.closingNote || undefined });
        toast.success("Votre caisse a été fermée.");
        setFormOpen(false);
        setEditingRow(null);
        await load();
      } catch (err: any) {
        const message = readError(err);
        setError(message);
        toast.error(message);
      } finally {
        setPosting(false);
      }
      return;
    }
    if (editingRow?.id && !canEditSelected) return;
    if (!editingRow?.id && !canCreateSelected) return;
    setPosting(true);
    setError("");
    try {
      const effectiveFields = editableFields(selected.fields, selected.endpoint, Boolean(editingRow?.id), form.unidentifiedPatient === true, Boolean(editingRow?.reversalOf), getUserRoles(user).includes("SUPER_ADMIN"));
      if (selected.endpoint === "/emergencies" && !editingRow?.id && form.unidentifiedPatient !== true && !form.patientId) {
        throw new Error(locale === "en" ? "Select a patient or mark the identity as unknown." : "Sélectionnez un patient ou cochez Identité inconnue.");
      }
      let payload = cleanPayload(form, effectiveFields);
      if (isSpecialtyEncounter(selected.endpoint)) {
        const date = new Date(payload.scheduledAt);
        if (!Number.isFinite(date.getTime())) throw new Error("Renseignez une date et une heure valides.");
        payload.scheduledAt = date.toISOString();
        if (!editingRow?.id && form.previousEncounterId) {
          payload.previousEncounterId = form.previousEncounterId;
          payload.patientId = form.patientId;
        }
        if (selected.endpoint === "/specialties/dialysis/encounters") {
          if (!payload.dialysisMachineId && !payload.plannedMinutes) delete payload.plannedMinutes;
          if (editingRow?.status === "IN_PROGRESS" && editingRow.dialysisMachineId) {
            delete payload.scheduledAt;
            delete payload.dialysisMachineId;
            delete payload.plannedMinutes;
          }
        }
        if (editingRow?.id) {
          payload.expectedUpdatedAt = editingRow.updatedAt;
          for (const field of effectiveFields) {
            if (!field.required && field.name !== "status" && form[field.name] === "") payload[field.name] = "";
          }
        }
      }
      if (selected.endpoint === "/blood-bank/transfusions") {
        payload = { bloodRequestId: payload.transfusionRequestId, bloodProductId: payload.transfusionProductId };
      }
      if (selected.endpoint === "/icu/observations") {
        const { patientId, admissionId, recordedAt, ...measurements } = payload;
        if (!Object.keys(measurements).length) throw new Error("Renseignez au moins une mesure ou une observation.");
        payload = { patientId, admissionId, recordedAt, measurements };
      }
      if (editingRow?.id && selected.endpoint === "/admissions/rooms") payload.dailyRate ??= null;
      if (editingRow?.id && selected.endpoint === "/admissions/beds") payload.dailyRateOverride ??= null;
      if (selected.endpoint === "/pharmacy/sales" && !editingRow?.id && payload.paymentMethod) {
        if (!payload.paymentCurrency) throw new Error("Sélectionnez la devise reçue pour enregistrer cet encaissement.");
        if (payload.paymentCurrency !== payload.currency && Number(payload.paidAmount ?? 0) <= 0) {
          throw new Error("Renseignez le montant remis si la devise reçue diffère de celle de la vente.");
        }
      }
      if (editingRow?.id && selected.endpoint.startsWith("/accounting/pilotage/")) {
        payload.expectedVersion = editingRow.version;
      }
      if (editingRow?.id && selected.endpoint === "/users") {
        delete payload.email;
        delete payload.password;
      }
      if (!editingRow?.id && selected.endpoint === "/nursing/notes" && user?.id) {
        const queued = await getDesktopDraftBridge()?.queueNursingNote?.({ userId: user.id, note: payload });
        if (queued) {
          setForm(defaultForm(selected.fields));
          setFormOpen(false);
          setEditingRow(null);
          toast.success("Note enregistrée sur ce poste. Elle sera synchronisée automatiquement.");
          return;
        }
      }
      if (!editingRow?.id && selected.endpoint === "/nursing/handovers" && user?.id) {
        const queued = await getDesktopDraftBridge()?.queueNursingHandover?.({ userId: user.id, handover: payload, retryId: handoverRetryId });
        if (queued) {
          setForm(defaultForm(selected.fields));
          setFormOpen(false);
          setEditingRow(null);
          setHandoverRetryId(undefined);
          toast.success("Brouillon enregistré sur ce poste. Il sera synchronisé automatiquement.");
          return;
        }
      }
      let savedRow: any = null;
      if (editingRow?.id && canEditSelected) {
        const response = await api.patch(`${selected.endpoint}/${editingRow.id}`, payload);
        savedRow = response.data;
      } else {
        if (["/patients", "/appointments/book"].includes(selected.endpoint)) setAttemptedQueuedSubmission(true);
        const response = await api.post(selected.endpoint, payload);
        savedRow = response.data;
        if (user && draft?.key === draftKey) {
          try {
            await getDesktopDraftBridge()?.removeDraft({ userId: user.id, key: draftKey, id: draft.id });
          } catch {
            toast.warning("Enregistrement envoyé. Le brouillon local reste à retirer.");
          }
          setDraft(null);
        }
        if (selected.endpoint === "/pricing/price-lists" && savedRow?.id) {
          const activated = await api.patch(`/pricing/price-lists/${savedRow.id}/activate`);
          savedRow = activated.data;
        }
      }
      if (selected.endpoint === "/specialties/settings") await refreshProfile();
      if (isSpecialtyEncounter(selected.endpoint)) setSpecialtyRefreshKey((value) => value + 1);
      setForm(defaultForm(selected.fields));
      setFormOpen(false);
      setEditingRow(null);
      if (selected.endpoint === "/users" && !editingRow?.id && savedRow?.invitationEmailStatus !== "SENT") {
        toast.warning("Compte créé. L’invitation n’a pas été envoyée.");
      } else {
        toast.success(selected.endpoint === "/pricing/price-lists" && !editingRow?.id ? "Tarifs des prestations enregistrés et activés." : editingRow?.id ? "Enregistrement modifié avec succès." : "Enregistrement créé avec succès.");
      }
      if (selected.endpoint === "/emergencies" && savedRow?.billingPending) {
        toast.warning(locale === "en" ? "Visit saved. Billing must be regularized separately." : "Passage enregistré. La facturation doit être régularisée séparément.");
      }
      await load();
      if (selected.endpoint === "/prescriptions" && savedRow?.id) setPrintDialog({ row: savedRow });
    } catch (err: any) {
      const message = readError(err);
      setError(message);
      toast.error(message);
    } finally {
      setPosting(false);
    }
  };

  const openConsultationAi = async (row: any) => {
    if (!row?.id) return;
    setAiDialog({ row, loading: true });
    setPosting(true);
    setError("");
    try {
      const response = await api.post(`/consultations/${row.id}/ai/assistant`, {});
      setAiDialog({ row, result: response.data, loading: false });
      toast.success("Analyse IA générée. Validation médicale obligatoire.");
    } catch (err: any) {
      const message = friendlyAiError(err);
      setAiDialog({ row, result: { error: message }, loading: false });
      setError(message);
      toast.error(message);
    } finally {
      setPosting(false);
    }
  };

  const openResourceAi = async (row?: any) => {
    const contextRow = row ?? rows[0] ?? {};
    const title = aiActionTitle(selected.endpoint, selected.title);
    setAiDialog({ row: contextRow, loading: true, title, subtitle: selected.title });
    setPosting(true);
    setError("");
    try {
      const response = await api.post("/ai-assistant/analyze", {
        scope: selected.key,
        title,
        endpoint: selected.endpoint,
        record: row ? contextRow : { dashboard: rows[0] ?? {}, sampleRows: rows.slice(0, 20) },
      });
      setAiDialog({ row: contextRow, result: response.data, loading: false, title, subtitle: selected.title });
      if (response.data?.summary?.source === "DASHBOARD") {
        toast.info("Les chiffres de caisse sont disponibles. La synthèse IA est indisponible.");
      } else if (aiSummaryText(response.data?.summary)) {
        toast.success("Synthèse disponible.");
      }
    } catch (err: any) {
      const message = friendlyAiError(err);
      setAiDialog({ row: contextRow, result: { error: message }, loading: false, title, subtitle: selected.title });
      setError(message);
      toast.error(message);
    } finally {
      setPosting(false);
    }
  };
  const openOperation = (kind: OperationKind, row?: any, reviewedPacsReport?: { id: string; finalReport: string }) => {
    if (kind === "close-cash-session"
      ? !canCloseCashSession(row)
      : kind === "start-paid-blood-request" ? !canCreateBloodRequest
        : !canRunOperation(kind, canCreateSelected, canUpdateSelected, canPrintSelected, canValidateSelected, canUseBillingActions)) return;
    setOperation({ kind, row, endpoint: selected.endpoint });
    const initial = defaultOperationForm(kind, row, selected.endpoint);
    setOperationForm(reviewedPacsReport ? { ...initial, rejectedPacsReport: reviewedPacsReport } : initial);
    if (kind === "administer-medication" && user?.id && row?.id && Number.isSafeInteger(row.version)) {
      void getDesktopDraftBridge()?.readMedicationScan?.({ userId: user.id, id: row.id, version: row.version })
        .then((scan) => {
          if (scan) setOperationForm((current) => current === initial
            ? { ...current, ...scan, administeredAt: scan.administeredAt || current.administeredAt, resumedScan: true } : current);
        }).catch(() => {});
    }
    if (kind === "sign-imaging-study" && !reviewedPacsReport && user?.id && row?.id && Number.isSafeInteger(row.version)) {
      void getDesktopDraftBridge()?.readRejectedPacsReport?.({ userId: user.id, studyId: row.id, version: row.version })
        .then((draft) => {
          if (draft) setOperationForm((current) => current === initial ? { ...current, rejectedPacsReport: draft } : current);
        }).catch(() => {});
    }
    if (kind === "change-status" && selected.endpoint === "/blood-bank/transfusions"
      && ["ORDERED", "ISSUED"].includes(row?.status) && user?.id && Number.isSafeInteger(row.version)) {
      void getDesktopDraftBridge()?.readBloodTransfusionDraft?.({ userId: user.id, id: row.id, version: row.version })
        .then((draft) => {
          if (!draft) return;
          const date = draft.administeredAt ? new Date(draft.administeredAt) : null;
          const administeredAt = date && Number.isFinite(date.getTime())
            ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "";
          setOperationForm((current) => current === initial ? {
            ...current, administeredAt, preparedBagNumber: draft.bagNumber, preparedTransfusionStatus: draft.nextStatus,
          } : current);
        }).catch(() => {});
    }
  };

  const submitOperation = async () => {
    if (!operation) return;
    setPosting(true);
    setError("");
    try {
      validateOperation(operation.kind, operationForm, operation.endpoint);
      if (operation.kind === "close-cash-session") {
        if (!canCloseCashSession(operation.row)) return;
        await api.patch(`/billing/cash-sessions/${operation.row.id}/close`, cleanObject(operationForm));
        toast.success("Session de caisse clôturée.");
      }
      if (operation.kind === "generate-invoice") {
        const { collectNow, paymentMethod, paymentAmount, paymentReference, paymentCurrency } = operationForm;
        const invoiceEndpoint = operation.endpoint === "/billing/invoices/route" ? "/billing/invoices/route" : "/billing/invoices";
        const response = await api.post(invoiceEndpoint, invoiceApiPayload(operationForm));
        const invoice = response.data;
        if (!invoice?.id) throw new Error("Impossible de confirmer la création. Vérifiez la liste des factures avant de réessayer.");
        let paymentRecorded = false;
        const balance = invoiceBalance(invoice);
        if (collectNow && balance > 0) {
          try {
            if (!paymentAmount && paymentCurrency !== invoice.currency) {
              throw new Error("Indiquez le montant remis lorsque la devise reçue diffère de celle de la facture.");
            }
            await api.post(`/billing/invoices/${invoice.id}/payments`, cleanObject({
              amount: Number(paymentAmount || balance),
              method: paymentMethod || "CASH",
              paymentCurrency,
              reference: paymentReference || autoPaymentReference(paymentMethod || "CASH"),
              payerName: String(operationForm.payerName ?? "").trim() || undefined,
            }));
            paymentRecorded = true;
          } catch (error) {
            toast.warning(`Facture créée. Vérifiez son solde dans la caisse avant de réessayer l’encaissement. ${readError(error)}`);
            setOperation(null);
            await load();
            return;
          }
        }
        if (operationForm.sourceType === "DISPENSATION") {
          try {
            await printService.print({ template: "pharmacy-invoice", module: "billing/invoices", recordId: invoice.id, locale: printLocale, includeQr: true, includeBarcode: true });
          } catch (error) {
            toast.warning(`Facture créée. L’impression peut être relancée depuis la facture. ${readError(error)}`);
          }
        }
        toast.success(paymentRecorded ? "Facture générée et encaissement enregistré." : "Facture générée avec succès.");
      }
      if (operation.kind === "preview-invoice") {
        const response = await api.post("/billing/invoices/preview", invoiceApiPayload(operationForm));
        setOperationForm((current) => ({ ...current, preview: response.data }));
        setPosting(false);
        return;
      }
      if (operation.kind === "refund-transfusion-invoice" && operation.row?.id) {
        const { data } = await api.patch(`/billing/invoices/${operation.row.id}/refund-transfusion`, {
          reason: String(operationForm.notes).trim(),
          confirmed: operationForm.confirmed,
        });
        if (data.alreadyRecorded) {
          toast.info(`Le remboursement ${data.reference} a déjà été enregistré.`);
        } else {
          toast.success(`Remboursement ${data.reference} enregistré. Vous pouvez remettre les espèces au patient.`);
        }
      }
      if (operation.kind === "void-transfusion-invoice" && operation.row?.id) {
        await api.patch(`/billing/invoices/${operation.row.id}/void-transfusion`, { reason: String(operationForm.notes).trim() });
        toast.success("Facture annulée. La banque de sang peut libérer la poche.");
      }
      if (operation.kind === "pay-invoice" && operation.row?.id) {
        const paymentEndpoint = operation.endpoint === "/pharmacy/sales"
          ? `/pharmacy/sales/${operation.row.id}/payments`
          : `/billing/invoices/${operation.row.id}/payments`;
        await api.post(paymentEndpoint, cleanObject(operationForm));
        toast.success("Paiement enregistré avec succès.");
      }
      if (operation.kind === "request-patient-service" && operation.row?.id) {
        const requestId = `REQ-${Date.now()}`;
        for (const [index, service] of operationForm.services.entries()) {
          await api.post("/pricing/charges", {
            patientId: operation.row.id,
            facilityId: operation.row.facilityId || undefined,
            serviceCode: service.code,
            quantity: Number(service.quantity || 1),
            sourceType: "PATIENT_SERVICE_REQUEST",
            sourceId: `${requestId}:${index + 1}`,
          });
        }
        toast.success("Demande transmise à la caisse. Le patient peut procéder au paiement.");
      }
      if (operation.kind === "start-service-consultation" && operation.row?.id) {
        await api.post(`/consultations/from-service-request/${operation.row.id}`, {});
        toast.success("Consultation ouverte. Le médecin peut commencer la prise en charge.");
      }
      if (operation.kind === "recycle-claim" || operation.kind === "transfer-claim-to-patient") {
        const action = operation.kind === "recycle-claim" ? "recycle" : "transfer-to-patient";
        await api.patch(`/insurance/claims/${operation.row.id}/${action}`);
        toast.success(operation.kind === "recycle-claim" ? "Dossier prêt pour une nouvelle télétransmission." : "Part assurance transférée au reste à charge du patient.");
      }
      if (operation.kind === "ack-diagnostic-alert" && operation.row?.id) {
        await api.patch(`/diagnostics/critical-alerts/${operation.row.id}/acknowledge`);
        toast.success("Alerte critique acquittée.");
      }
      if (operation.kind === "sign-imaging-study" && operation.row?.id) {
        const report = operationForm.finalReport.trim();
        const previousId = operationForm.reusedPacsReportId;
        const queued = user?.id && await getDesktopDraftBridge()?.queuePacsSignature?.({
          userId: user.id, id: operation.row.id, version: operation.row.version, report, previousId,
        });
        if (queued) {
          setOperation(null);
          toast.success("Compte rendu conservé sur ce poste. La signature attend la confirmation du serveur.");
          return;
        }
        await api.patch(`/diagnostics/imaging-studies/${operation.row.id}/sign`, {
          finalReport: report, ...(previousId && { version: operation.row.version }),
        });
        if (previousId && user?.id) {
          void getDesktopDraftBridge()?.clearRejectedPacsReport?.({
            userId: user.id, id: previousId, studyId: operation.row.id,
          }).catch(() => {});
        }
        toast.success("Compte rendu d’imagerie signé.");
      }
      if (operation.kind === "validate-lab" && operation.row?.id) {
        await api.patch(`/laboratory/results/${operation.row.id}/validate`, {});
        toast.success("Résultat laboratoire validé.");
      }
      if (operation.kind === "discharge" && operation.row?.id) {
        await api.patch(`/admissions/${operation.row.id}/discharge`, cleanObject(operationForm));
        toast.success("Sortie patient enregistrée.");
      }
      if (operation.kind === "complete-consultation" && operation.row?.id) {
        await api.patch(`/consultations/${operation.row.id}/complete`, cleanObject(operationForm));
        toast.success("Consultation clôturée.");
      }
      if (operation.kind === "request-exams" && operation.row?.id) {
        const exams = Array.isArray(operationForm.exams) ? operationForm.exams : [];
        for (const exam of exams) {
          if (exam.requestType === "LABORATORY") {
            const testCode = String(exam.serviceCode).replace(/^LAB:/i, "");
            await api.post("/laboratory/orders", cleanObject({
              patientId: operation.row.patientId,
              consultationId: operation.row.id,
              tests: [{ code: testCode, name: exam.label || testCode, department: "LABORATORY" }],
              clinicalNotes: operationForm.clinicalIndication,
              urgencyLevel: operationForm.urgencyLevel,
              urgent: operationForm.urgencyLevel !== "ROUTINE",
            }));
          } else {
            const modality = String(exam.serviceCode).replace(/^IMAGING:/i, "");
            await api.post("/imaging/orders", cleanObject({
              patientId: operation.row.patientId,
              modality,
              bodyPart: exam.bodyPart || "OTHER",
              indication: operationForm.clinicalIndication,
            }));
          }
        }
        toast.success(`${exams.length} demande${exams.length > 1 ? "s" : ""} transmise${exams.length > 1 ? "s" : ""} à la caisse. Les examens seront débloqués après paiement.`);
      }
      if (operation.kind === "confirm-birth") {
        const payload = cleanObject({
          pregnancyId: operationForm.pregnancyId,
          motherPatientId: operationForm.motherPatientId,
          deliveryAt: operationForm.deliveryAt,
          newborns: [{
            firstName: operationForm.firstName,
            lastName: operationForm.lastName,
            gender: operationForm.gender,
            birthWeightGrams: operationForm.birthWeightGrams === "" ? undefined : Number(operationForm.birthWeightGrams),
            apgar1: operationForm.apgar1 === "" ? undefined : Number(operationForm.apgar1),
            apgar5: operationForm.apgar5 === "" ? undefined : Number(operationForm.apgar5),
            apgar10: operationForm.apgar10 === "" ? undefined : Number(operationForm.apgar10),
            cordPh: operationForm.cordPh === "" ? undefined : Number(operationForm.cordPh),
            deliveryType: operationForm.deliveryType,
          }],
        });
        const response = await api.post("/maternity/births/confirm", payload);
        const documentId = normalizeRows(response.data?.documents)[0]?.id;
        toast.success("Naissance confirmée, dossier nouveau-né créé et constat généré.");
        if (documentId) {
          try {
            await printService.print({ template: "birth-statement", module: "maternity/birth-documents", recordId: documentId, locale: printLocale, includeQr: true, includeBarcode: true });
          } catch {
            toast.warning("Relancez l’impression depuis les constats de naissance.");
          }
        }
      }
      if (operation.kind === "send-to-surgery" && operation.row?.id) {
        await api.post(`/maternity/pregnancy-records/${operation.row.id}/send-to-surgery`, cleanObject(operationForm));
        toast.success("Patiente envoyée au bloc opératoire.");
      }
      if (operation.kind === "stock-movement") {
        await api.post("/inventory/items/movements", cleanObject(operationForm));
        toast.success("Mouvement de stock enregistré.");
      }
      if (operation.kind === "surgery-status" && operation.row?.id) {
        await api.patch(`/surgery/slots/${operation.row.id}/status`, { status: operationForm.status });
        toast.success("Statut du bloc mis à jour.");
      }
      if (operation.kind === "validate-material-count" && operation.row?.id) {
        await api.post(`/surgery/slots/${operation.row.id}/validate-count`, {});
        toast.success("Comptage chirurgical conforme.");
      }
      if (operation.kind === "validate-oms-step" && operation.row?.id) {
        await api.patch(`/surgery/checklists/${operation.row.id}/${operationForm.step}`, {});
        toast.success("Étape OMS validée.");
      }
      if (operation.kind === "administer-medication" && operation.row?.id) {
        const desktop = getDesktopDraftBridge();
        const target = user?.id && Number.isSafeInteger(operation.row.version)
          ? { userId: user.id, id: operation.row.id, version: operation.row.version } : undefined;
        const { resumedScan, ...fields } = operationForm;
        if (target && await desktop?.saveMedicationScan?.({ ...target, form: fields })) {
          setOperation(null);
          toast.success("Scan enregistré sur ce poste. Reprenez la validation à la reconnexion.");
          return;
        }
        if (fields.administeredAt) {
          const date = new Date(fields.administeredAt);
          if (!Number.isFinite(date.getTime())) throw new Error("Renseignez une date d’administration valide.");
          fields.administeredAt = date.toISOString();
        }
        await api.patch(`/nursing/medications/${operation.row.id}/administer`,
          cleanObject({ ...fields, ...(resumedScan && target && { expectedVersion: target.version }) }));
        if (target) void desktop?.clearMedicationScan?.(target).catch(() => {});
        toast.success("Médicament administré et stock mis à jour.");
      }
      if (operation.kind === "complete-nursing-task" && operation.row?.id) {
        const payload = cleanObject(operationForm);
        if (payload.executedAt) {
          const executedAt = new Date(payload.executedAt);
          if (!Number.isFinite(executedAt.getTime())) throw new Error("Renseignez une date d’exécution valide.");
          payload.executedAt = executedAt.toISOString();
        }
        const desktop = getDesktopDraftBridge();
        const queued = user?.id && await desktop?.queueNursingTask?.({
          userId: user.id, id: operation.row.id, details: { ...payload, version: operation.row.version },
        });
        if (queued) {
          setOperation(null);
          toast.success("Statut enregistré sur ce poste. Il sera synchronisé automatiquement.");
          return;
        }
        await api.patch(`/nursing/tasks/${operation.row.id}/status`, payload);
        toast.success("Soin infirmier mis à jour.");
      }
      if (operation.kind === "resend-user-invitation" && operation.row?.id) {
        const response = await api.post(`/users/${operation.row.id}/resend-invitation`, {});
        const status = response.data?.invitationEmailStatus;
        if (status === "SENT") toast.success("Invitation envoyée par email.");
        else toast.warning("L’invitation n’a pas été envoyée.");
      }
      if (operation.kind === "start-paid-blood-request" && operation.row?.id) {
        await api.post("/blood-bank/requests", {
          paidChargeId: operation.row.id,
          ...cleanObject(operationForm),
        });
        toast.success("Demande reprise avec son paiement. Retrouvez-la dans Demandes de produits sanguins.");
      }
      if (operation.kind === "cancel-transfusion-reservation" && operation.row?.id) {
        const reason = String(operationForm.notes).trim();
        const queued = user?.id && await getDesktopDraftBridge()?.queueBloodCancellation?.({
          userId: user.id, id: operation.row.id, version: operation.row.version, reason,
        });
        if (queued) {
          setOperation(null);
          toast.success("Annulation enregistrée sur ce poste. La poche reste réservée jusqu’à confirmation.");
          return;
        }
        await api.patch(`/blood-bank/transfusions/${operation.row.id}`, { status: "CANCELLED", notes: reason });
        toast.success(operation.row.prepaid ? "Réservation annulée. Le paiement reste lié à la demande." : "Réservation annulée et charge retirée des frais à facturer.");
      }
      if (operation.kind === "change-status" && operation.row?.id && operation.endpoint) {
        const statusField = operation.endpoint === "/blood-bank/crossmatches" ? "result" : "status";
        const payload: Record<string, any> = { [statusField]: operationForm.status };
        if (operation.endpoint === "/nursing/medications" && operationForm.administeredAt) payload.administeredAt = operationForm.administeredAt;
        if ((operation.endpoint === "/blood-bank/transfusions" || Object.prototype.hasOwnProperty.call(operation.row, "notes")) && operationForm.notes) payload.notes = operationForm.notes;
        const transfusionDraft = operation.endpoint === "/blood-bank/transfusions"
          && operationForm.status === operationForm.preparedTransfusionStatus
          && ["ISSUED", "ADMINISTERED"].includes(operationForm.status)
          && operationForm.preparedBagNumber && user?.id && Number.isSafeInteger(operation.row.version)
          ? { userId: user.id, id: operation.row.id, version: operation.row.version } : undefined;
        if (transfusionDraft) {
          payload.expectedVersion = transfusionDraft.version;
          payload.preparedBagNumber = operationForm.preparedBagNumber;
          if (operationForm.status === "ADMINISTERED" && operationForm.administeredAt) {
            const administeredAt = new Date(operationForm.administeredAt);
            if (!Number.isFinite(administeredAt.getTime())) throw new Error("Vérifiez la date et l’heure d’administration.");
            payload.administeredAt = administeredAt.toISOString();
          }
        }
        await api.patch(`${operation.endpoint}/${operation.row.id}`, payload);
        if (transfusionDraft) void getDesktopDraftBridge()?.clearBloodTransfusionDraft?.(transfusionDraft).catch(() => {});
        toast.success("Statut mis à jour.");
      }
      if (operation.kind === "receive-purchase-order" && operation.row?.id) {
        const { data } = await api.patch(`/procurement/orders/${operation.row.id}`, {
          status: "RECEIVED",
          receiptQuantities: operationForm.receiptQuantities.map(Number),
          expectedVersion: operationForm.expectedVersion,
        });
        toast.success(data.status === "RECEIVED" ? "Commande reçue et stock mis à jour." : "Réception partielle enregistrée. La commande reste ouverte.");
      }
      setOperation(null);
      await load();
    } catch (err: any) {
      if (operation.kind === "generate-invoice" && err?.response?.data?.code === "UNPRICED_SERVICES") {
        setMissingPricing(buildMissingPricingState(err.response.data.services, operationForm));
        setError("");
        toast.warning("Configurez les tarifs manquants avant de générer la facture.");
        return;
      }
      const message = readError(err);
      setError(message);
      toast.error(message);
    } finally {
      setPosting(false);
    }
  };

  const completeMissingPricing = async () => {
    if (!missingPricing || !operation) return;
    if (!missingPricing.currency) {
      toast.error("Sélectionnez la devise de la grille tarifaire.");
      return;
    }
    setPosting(true);
    setError("");
    try {
      const services = await ensurePricingServices(missingPricing.rows);
      const items = missingPricing.rows.map((row) => {
        const service = services.find((item) => item.code === row.serviceCode);
        const unitPrice = Number(row.unitPrice);
        if (!service?.id) throw new Error(`Prestation introuvable: ${row.serviceCode}`);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new Error(`Prix invalide pour ${row.serviceCode}`);
        return {
          serviceId: service.id,
          unitPrice,
          ...(row.insurancePrice === "" || row.insurancePrice === undefined || row.insurancePrice === null ? {} : { insurancePrice: Number(row.insurancePrice) }),
        };
      });
      if (!items.length) throw new Error("Ajoutez au moins un tarif.");
      const response = await api.post("/pricing/price-lists", {
        currency: missingPricing.currency,
        validFrom: missingPricing.validFrom,
        items,
      });
      await api.patch(`/pricing/price-lists/${response.data.id}/activate`);
      setMissingPricing(null);
      toast.success("Tarifs activés. Vérifiez la facture puis relancez sa génération.");
    } catch (err: any) {
      const message = readError(err);
      setError(message);
      toast.error(message);
    } finally {
      setPosting(false);
    }
  };

  const importWhoGrowthFile = async (file?: File | null) => {
    if (!file || selected.endpoint !== "/pediatrics/who-growth-standards") return;
    setImportingWho(true);
    setError("");
    try {
      const rows = await parseWhoGrowthFile(file);
      if (!rows.length) throw new Error("Le fichier ne contient aucune ligne OMS importable.");
      const response = await api.post("/pediatrics/who-growth-standards/import", rows);
      await load();
      toast.success(response.data?.message || `${rows.length} lignes OMS importées.`);
    } catch (err: any) {
      const message = readError(err);
      setError(message);
      toast.error(message);
    } finally {
      setImportingWho(false);
    }
  };

  const printCurrentList = async () => {
    if (!selected || isDashboard) return;
    setPosting(true);
    setError("");
    try {
      const { rows: fetchedRows, total } = await fetchPrintableRows(selected.listEndpoint ?? selected.endpoint, debouncedQuery, fromDate, toDate, statusFilter);
      let printableRows = fetchedRows;
      if (selected.endpoint === "/hr/attendance-events") {
        const employees = await fetchPrintableRows("/hr/employees", "", "", "", "");
        printableRows = buildAttendanceRegister(printableRows, employees.rows);
      }
      const printableTotal = selected.endpoint === "/hr/attendance-events" ? printableRows.length : total;
      const printableLabels = await buildReferenceLabels(referenceKeysForRows(selected.columns.map((column) => column.key), printableRows), printableRows);
      let exchangeRates: { usdToCdf: number; eurToCdf: number } | null = null;
      if (selected.endpoint.startsWith("/billing/")) {
        try {
          const session = await api.get("/billing/cash-sessions/current");
          const usdToCdf = Number(session.data?.usdToCdf);
          const eurToCdf = Number(session.data?.eurToCdf);
          if (usdToCdf > 0 && eurToCdf > 0) exchangeRates = { usdToCdf, eurToCdf };
        } catch { /* La liste reste imprimable même sans caisse ouverte. */ }
      }
      const filters = [
        debouncedQuery ? `Recherche: ${debouncedQuery}` : "",
        fromDate ? `Du: ${formatReportDate(fromDate, locale)}` : "",
        toDate ? `Au: ${formatReportDate(toDate, locale)}` : "",
        statusFilter ? `Statut: ${statusOptions.find((option) => option.value === statusFilter)?.label ?? statusFilter}` : "",
      ].filter(Boolean);
      printListDocument({
        title: selected.title,
        description: selected.description,
        endpoint: selected.endpoint,
        locale,
        filters,
        total: printableTotal,
        rows: printableRows,
        columns: selected.columns,
        referenceLabels: printableLabels,
        exchangeRates,
      });
      toast.success("Liste prête pour impression PDF.");
    } catch (err: any) {
      const message = readError(err);
      setError(message);
      toast.error(message);
    } finally {
      setPosting(false);
    }
  };

  const moduleActions = getModuleActions(selected.endpoint).filter((action) => canRunOperation(action.kind, canCreateSelected, canUpdateSelected, canPrintSelected, canValidateSelected, canUseBillingActions));
  const actionRow = !loading && rowSelection?.endpoint === selected.endpoint && rowSelection.page === page
    ? filtered.find((row) => rowSelection.row?.id ? row.id === rowSelection.row.id : row === rowSelection.row) ?? null
    : null;
  const imagingTreatment = selected.endpoint === "/imaging/orders";
  const laboratoryTreatment = selected.endpoint === "/laboratory/orders";
  const consultationTreatment = module.key === "consultations" && selected.key === "requests";
  const bloodTreatment = selected.endpoint === "/blood-bank/payment-requests";
  const treatmentQueue = imagingTreatment || laboratoryTreatment || consultationTreatment || bloodTreatment;
  const treatmentPayment = String(actionRow?.billingStatus ?? actionRow?.paymentStatus ?? "").toUpperCase();
  const canTreat = Boolean(actionRow && (bloodTreatment ? canCreateBloodRequest : canUpdateSelected) && ["PAID", "PAYE", "PAYÉ"].includes(treatmentPayment)
    && (consultationTreatment || bloodTreatment ? actionRow.serviceStatus === "WAITING" : !["VALIDATED", "CANCELLED"].includes(actionRow.status))
    && (!imagingTreatment || canEditSelected));
  function treatSelectedRequest() {
    if (!canTreat || !actionRow) return;
    if (bloodTreatment) openOperation("start-paid-blood-request", actionRow);
    else if (consultationTreatment) openOperation("start-service-consultation", actionRow);
    else if (imagingTreatment) void openEdit(actionRow);
    else void openView(actionRow);
  }
  const isStaffSchedule = ["/hr/shifts", "/appointments/practitioner-schedules"].includes(selected.endpoint);
  const isDashboard = selected.view !== "table" && (selected.key === "dashboard" || (selected.canCreate === false && selected.fields.length === 0));
  const offlineListSupported = canDownloadOffline && canAccessSelected && !isDashboard
    && !specialtyOverview && module.key !== "workspace" && selected.columns.length > 0;
  const [desktopOffline, setDesktopOffline] = useState(false);
  const localRequestKey = JSON.stringify([user?.id, module.key, selected.key, pageSize, debouncedQuery, fromDate, toDate, statusFilter]);
  const [localResult, setLocalResult] = useState<{ key: string; pages: OfflineTablePage[] }>();
  const localPages = localResult?.key === localRequestKey ? localResult.pages : [];
  const [localPage, setLocalPage] = useState(0);
  const [localLoading, setLocalLoading] = useState(false);
  const [localSearch, setLocalSearch] = useState("");

  useEffect(() => {
    const desktop = getDesktopTableBridge();
    if (!desktop?.connectionStatus) return;
    let active = true;
    const onLost = () => setDesktopOffline(true);
    const onRestored = () => setDesktopOffline(false);
    window.addEventListener("doclyn:connection-lost", onLost);
    window.addEventListener("doclyn:connection-restored", onRestored);
    void desktop.connectionStatus().then(({ online }) => {
      if (active) setDesktopOffline(!online);
    }).catch(() => {});
    return () => {
      active = false;
      window.removeEventListener("doclyn:connection-lost", onLost);
      window.removeEventListener("doclyn:connection-restored", onRestored);
    };
  }, []);

  useEffect(() => {
    const desktop = getDesktopTableBridge();
    if (!desktopOffline || !offlineListSupported || !user || !desktop?.readTable) return;
    let active = true;
    setLocalResult(undefined);
    setLocalPage(0);
    setLocalSearch("");
    setLocalLoading(true);
    void desktop.readTable({
      userId: user.id, key: `${module.key}:${selected.key}`, pageSize,
      filters: [debouncedQuery.trim(), fromDate, toDate, statusFilter],
    }).then((pages) => {
      if (active) setLocalResult({ key: localRequestKey, pages });
    }).catch(() => {}).finally(() => { if (active) setLocalLoading(false); });
    return () => { active = false; };
  }, [desktopOffline, offlineListSupported, localRequestKey, user?.id, module.key, selected.key, pageSize, debouncedQuery, fromDate, toDate, statusFilter]);

  const isAppointmentsCalendar = selected.endpoint === "/appointments";
  const nursingShortcuts = selected.endpoint === "/nursing/dashboard"
    ? ([["notes", "Notes infirmières"], ["medications", "Administrations"], ["tasks", "Tâches infirmières"]] as const)
      .filter(([key]) => canAccessHospitalResource(user, "nursing", key))
      .map(([key, label]) => ({ label, href: `/${locale}/hospital/nursing?resource=${key}` }))
    : undefined;

  useEffect(() => {
    if (userLoading || !user) return;
    if (!canAccessModule) {
      const fallback = getFirstAccessibleHospitalModule(user);
      router.replace(fallback ? `/${locale}/hospital/${fallback.key}` : `/${locale}/overview`);
    }
  }, [canAccessModule, locale, router, user, userLoading]);

  useEffect(() => {
    if (userLoading || !user || !canAccessModule || canAccessSelected) return;
    const fallback = accessibleResources[0];
    if (fallback) router.replace(`/${locale}/hospital/${module.key}?resource=${fallback.key}`);
  }, [accessibleResources, canAccessModule, canAccessSelected, locale, module.key, router, user, userLoading]);

  if (userLoading || !user) {
    return (
      <div className="min-h-screen bg-muted/55 dark:bg-slate-950">
        <DashboardSidebar />
        <div className={`transition-[margin] duration-300 ease-out ${isCollapsed ? "lg:ml-0" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
          <DashboardNavbar />
        <HospitalPrintIdentity />
          <main className="p-8">
            <div className="border border-border bg-white p-16 text-center text-sm font-semibold text-muted-foreground dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              <Loader2 className="mx-auto mb-3 size-6 animate-spin text-blue-700" />
              {hospitalUi(locale, "checkingAccess")}
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (!canAccessModule) {
    return (
      <div className="min-h-screen bg-muted/55 dark:bg-slate-950">
        <DashboardSidebar />
        <div className={`transition-[margin] duration-300 ease-out ${isCollapsed ? "lg:ml-0" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
          <DashboardNavbar />
          <main className="p-8">
            <div className="p-16 text-center text-sm font-semibold text-muted-foreground">
              <Loader2 className="mx-auto mb-3 size-6 animate-spin text-blue-700" />
              {hospitalUi(locale, "checkingAccess")}
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (module.key === "workspace" && canAccessSelected) {
    return <div className="min-h-screen bg-muted/55 dark:bg-slate-950">
      <DashboardSidebar />
      <div className={`transition-[margin] duration-300 ease-out ${isCollapsed ? "lg:ml-0" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
        <DashboardNavbar />
        <main className="p-5 lg:p-8"><StaffWorkspace key={selected.key} section={selected.key} /></main>
      </div>
    </div>;
  }

  return (
    <div className="min-h-screen bg-muted/55 dark:bg-slate-950">
      <DashboardSidebar />
      <div className={`transition-[margin] duration-300 ease-out ${isCollapsed ? "lg:ml-0" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
        <DashboardNavbar />
        <main className="p-5 lg:p-8" data-doclyn-offline-list={offlineListSupported ? "" : undefined}
          data-doclyn-unsaved-input={formOpen || operation ? "" : undefined}>
          {offlineListSupported && desktopOffline && !formOpen && !operation && !viewRow ? (
            <section className="overflow-hidden rounded-lg border border-border bg-card">
              <div className="space-y-3 border-b border-border px-5 py-4">
                <h1 className="text-xl font-semibold">{selected.title}</h1>
                <p role="status" className="text-sm text-muted-foreground">
                  {localLoading ? "Chargement depuis SQLite…" : localPages[localPage]
                    ? `Copie locale du ${new Date(localPages[localPage].savedAt).toLocaleString(locale)} · Lecture seule`
                    : "Aucune page téléchargée pour cette liste et ces filtres."}
                </p>
                {localPages.length > 0 && <input type="search" aria-label="Rechercher dans la page locale"
                  placeholder="Rechercher dans la page locale" value={localSearch} onChange={(event) => setLocalSearch(event.target.value)}
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm" />}
              </div>
              {localPages[localPage] && (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-muted/55"><tr>{localPages[localPage].columns.map((column, index) =>
                        <th key={index} scope="col" className="px-4 py-3">{column}</th>)}</tr></thead>
                      <tbody>{localPages[localPage].rows.filter((cells) => cells.some((cell) =>
                        cell.toLocaleLowerCase(locale).includes(localSearch.trim().toLocaleLowerCase(locale))
                      )).map((cells, index) => <tr key={index} className="border-t border-border">{cells.map((cell, column) =>
                        <td key={column} className="px-4 py-3">{cell}</td>)}</tr>)}</tbody>
                    </table>
                  </div>
                  <div className="flex items-center justify-end gap-3 border-t border-border px-5 py-3">
                    <Button variant="outline" disabled={localPage <= 0} onClick={() => setLocalPage(localPage - 1)}>Précédent</Button>
                    <span className="text-sm">Page {localPages[localPage].page}</span>
                    <Button variant="outline" disabled={localPage + 1 >= localPages.length} onClick={() => setLocalPage(localPage + 1)}>Suivant</Button>
                  </div>
                </>
              )}
            </section>
          ) : <>
          {error && <ProfessionalError message={error} />}
          {module.key === "reception" && selected.key === "waiting-room" && canAccessSelected && user?.id &&
            <PreparedWaitingRoomCall key={user.id} userId={user.id} onCalled={() => void load()} />}
          {module.key === "reception" && selected.key === "waiting-room" && canAccessSelected && user?.id && <OfflineOperationReview resource="waiting-room" key={user.id} userId={user.id} />}
          {module.key === "nursing" && selected.key === "tasks" && canAccessSelected && user?.id && <OfflineOperationReview resource="nursing-tasks" key={user.id} userId={user.id} />}
          {module.key === "nursing" && selected.key === "handovers" && canAccessSelected && user?.id &&
            <OfflineHandoverReview key={user.id} userId={user.id} canCorrect={canCreateSelected && !formOpen}
              onCorrect={(id, values) => {
                openCreate();
                setForm({ ...defaultForm(selected.fields), ...values });
                setHandoverRetryId(id);
              }} />}
          {selected.endpoint === "/blood-bank/transfusions" && canAccessSelected && user?.id &&
            <OfflineOperationReview resource="blood-transfusions" key={user.id} userId={user.id} />}
          {selected.endpoint === "/diagnostics/imaging-studies" && canAccessSelected && user?.id &&
            <OfflineOperationReview resource="pacs-signatures" key={user.id} userId={user.id}
              onPacsReview={canValidateSelected && !operation ? async (studyId, id) => {
                const review = await getDesktopDraftBridge()?.openPacsSignatureReview?.({ userId: user.id, studyId, id });
                if (!review) throw new Error();
                openOperation("sign-imaging-study", review.study, review.draft);
              } : undefined} />}
          {module.key === "consultations" && canAccessSelected && user?.id && <OfflineConsultationNotice userId={user.id} />}

          <div className="space-y-6">
              {specialtyOverview ? <SpecialtyDashboard
                key={selected.endpoint} title={module.title} endpoint={selected.endpoint}
                accountName={user?.fullName ?? ""} counts={countByStatus} refreshKey={specialtyRefreshKey}
                onFilter={openSpecialtyHistory}
                onCreate={canCreateSelected ? openCreate : undefined}
                onOpen={openView} /> : (
              <section className={isDashboard ? "space-y-6" : "overflow-hidden rounded-lg border border-border bg-card"}>
                {!["/reports/dashboard", "/patients/dashboard/summary", "/pediatrics/dashboard"].includes(selected.endpoint) && <div className={isDashboard ? "border-b border-border pb-3" : "border-b border-border px-4 py-5 sm:px-6"}>
                  {specialtyHistory && <Button type="button" variant="ghost" size="sm" className="-ml-2 mb-3"
                    onClick={() => router.push(`/${locale}/hospital/${module.key}?resource=encounters`)}>
                    <ArrowLeft className="size-4" aria-hidden /> Tableau de bord
                  </Button>}
                  <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                    <div className="min-w-0 xl:flex-1">
                      <h2 className="text-xl font-semibold sm:text-2xl leading-tight tracking-tight text-foreground">{specialtyHistory ? "Historique des suivis" : selected.title}</h2>
                      <p className="mt-1 text-sm font-medium text-muted-foreground dark:text-slate-400">{specialtyHistory ? module.title : selected.description}</p>
                    </div>
                    <div className="flex min-w-0 flex-wrap gap-2 xl:flex-1 xl:justify-end">
                      {isAccommodation && <button type="button" className="h-10 rounded-lg border border-border px-4 text-sm font-semibold hover:bg-muted" onClick={() => setAccommodationView(accommodationView === "cards" ? "list" : "cards")}>
                        {accommodationView === "cards" ? "Vue liste" : "Vue cartes"}
                      </button>}
                      {isStaffSchedule && <button type="button" onClick={() => setScheduleView(scheduleView === "board" ? "list" : "board")}
                        className="h-11 rounded-md border border-border bg-card px-4 text-sm font-semibold">
                        {scheduleView === "board" ? "Vue liste" : "Vue planning"}
                      </button>}
                      {selected.endpoint === "/billing/cash-sessions" ? (
                        ((currentCashSession && canCloseCashSession(currentCashSession)) || (!currentCashSession && canCreateSelected)) &&
                        <button type="button" onClick={() => {
                          if (currentCashSession) {
                            setEditingRow(currentCashSession);
                            setForm({ closingNote: "" });
                            setFormOpen(true);
                          } else openCreate();
                        }} className="inline-flex min-h-10 rounded-lg items-center gap-2 bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
                          <BadgeDollarSign className="size-4" />Gérer ma caisse
                        </button>
                      ) : treatmentQueue ? <button type="button" onClick={treatSelectedRequest} disabled={!canTreat || posting} title={canTreat ? "Traiter la demande sélectionnée" : "Sélectionnez une demande réglée et à traiter"} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-45"><CheckCircle2 className="size-4" />Traiter</button>
                        : canCreateSelected && <button onClick={openCreate} className="inline-flex min-h-10 rounded-lg items-center gap-2 bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"><Plus className="size-4" />{hospitalUi(locale, "new")}</button>}
                      {selected.endpoint === "/pediatrics/who-growth-standards" && canCreateSelected && <label className="inline-flex min-h-10 rounded-lg cursor-pointer items-center gap-2 border border-emerald-600 bg-emerald-50 px-4 text-sm font-black text-emerald-800 hover:bg-emerald-100">
                        {importingWho ? <Loader2 className="size-4 animate-spin" /> : <UploadCloud className="size-4" />}
                        Importer OMS
                        <input type="file" accept=".xlsx,.xls,.json,.csv,.txt,text/csv,application/json" className="hidden" disabled={importingWho} onChange={(event) => { importWhoGrowthFile(event.target.files?.[0]); event.currentTarget.value = ""; }} />
                      </label>}
                      {selected.endpoint === "/hr/attendance-events" && <button onClick={() => router.push(`/${locale}/attendance-kiosk`)} className="inline-flex min-h-10 rounded-lg items-center gap-2 bg-slate-950 px-4 text-sm font-black text-white hover:bg-slate-800"><Smartphone className="size-4" />Kiosque présence</button>}
                      {module.key === "reception" && <button onClick={() => router.push(`/${locale}/doctor/waiting-room`)} className="inline-flex min-h-10 rounded-lg items-center gap-2 bg-slate-950 px-4 text-sm font-black text-white hover:bg-slate-800"><Activity className="size-4" />Gérer les appels</button>}
                      {module.key === "reception" && <button type="button" onClick={() => window.open(`/${locale}/waiting-room/display`, "_blank", "noopener,noreferrer")} aria-label="Écran TV" title="Écran TV" className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted"><Monitor className="size-4" /><span className="sr-only">Écran TV</span></button>}
                      {module.key === "reception" && <button type="button" onClick={() => window.open(`/${locale}/ticket-kiosk`, "_blank", "noopener,noreferrer")} aria-label="Impression tickets" title="Impression tickets" className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted"><Printer className="size-4" /><span className="sr-only">Impression tickets</span></button>}
                      {moduleActions.map((action) => <button key={action.kind} onClick={() => action.kind === "resource-ai" ? openResourceAi() : openOperation(action.kind)} className="inline-flex min-h-10 rounded-lg items-center gap-2 border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted"><action.icon className="size-4" />{hospitalText(action.label, locale)}</button>)}
                      {!isDashboard && <button type="button" onClick={printCurrentList} disabled={posting || loading} aria-label="Imprimer la liste" title="Imprimer la liste" className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">{posting ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}<span className="sr-only">Imprimer la liste</span></button>}
                      {canDownloadOffline && canAccessSelected && !isDashboard && selected.columns.length > 0 && (
                        <Button type="button" size="icon" variant="outline" onClick={() => void downloadOfflineTable()}
                          disabled={loading || downloadingOffline} title="Télécharger la page pour le mode hors ligne" aria-label="Télécharger la page pour le mode hors ligne">
                          {downloadingOffline ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                        </Button>
                      )}
                      <button type="button" onClick={() => { if (specialtyQueue) setSpecialtyRefreshKey((value) => value + 1); void load(); }} aria-label={hospitalUi(locale, "refresh")} title={hospitalUi(locale, "refresh")} className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted"><RefreshCcw className="size-4" /><span className="sr-only">{hospitalUi(locale, "refresh")}</span></button>
                    </div>
                  </div>
                  {specialtyQueue && canAccessSelected && (
                    <div role="group" aria-label="Filtrer les suivis par statut" className="mt-5 flex flex-wrap items-center gap-2">
                      {[{ value: "", label: "Tous les suivis" }, ...statusOptions].map(({ value, label }) => {
                        const count = countByStatus && (value ? countByStatus[value] ?? 0 : Object.values(countByStatus).reduce((sum, n) => sum + n, 0));
                        return (
                          <Button key={value} type="button" size="sm" variant={statusFilter === value ? "default" : "outline"}
                            aria-pressed={statusFilter === value} onClick={() => { setStatusFilter(value); setPage(1); setRowSelection(null); }}>
                            {label}
                            {count !== undefined && !loading && <span className="tabular-nums opacity-75">{count}</span>}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                  {!isDashboard && <div className={`mt-5 grid gap-3 ${showStatusSelect ? "sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_145px_145px_155px_auto]" : "sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_145px_145px_auto]"}`}>
                    <label className="flex h-12 items-center gap-3 rounded-lg border border-border bg-muted/55 px-4 focus-within:border-ring focus-within:bg-card">
                      <Search className="size-5 shrink-0 text-slate-400" />
                      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={selected.endpoint === "/billing/daily-summary" ? "Date (AAAA-MM-JJ) ou devise" : specialtyQueue ? "Rechercher par patient, dossier ou motif" : "Recherche globale: patient, dossier, médicament, référence..."} className="w-full min-w-0 bg-transparent text-sm font-semibold outline-none" />
                    </label>
                    <label className="h-12 rounded-lg border border-border bg-muted/55 px-3 py-1 focus-within:border-ring focus-within:bg-card">
                      <span className="block text-[10px] font-black uppercase tracking-wide text-muted-foreground">Du</span>
                      <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="w-full bg-transparent text-sm font-medium text-foreground outline-none" />
                    </label>
                    <label className="h-12 rounded-lg border border-border bg-muted/55 px-3 py-1 focus-within:border-ring focus-within:bg-card">
                      <span className="block text-[10px] font-black uppercase tracking-wide text-muted-foreground">Au</span>
                      <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="w-full bg-transparent text-sm font-medium text-foreground outline-none" />
                    </label>
                    {showStatusSelect ? (
                      <div className="flex min-h-12 min-w-0 flex-col justify-center rounded-lg border border-border bg-muted/55 px-3 py-1 focus-within:border-ring focus-within:bg-card">
                        <span className="block text-[10px] font-black uppercase tracking-wide text-muted-foreground">Statut</span>
                        <Select aria-label="Statut" value={statusFilter} onValueChange={(selection) => setStatusFilter(selection)} className="h-6 min-h-0 rounded-none border-0 bg-transparent p-0 font-medium focus-visible:ring-0">
                          <SelectOption value="">Tous</SelectOption>
                          {statusOptions.map((option) => <SelectOption key={option.value} value={option.value}>{option.label}</SelectOption>)}
                        </Select>
                      </div>
                    ) : null}
                    <button onClick={() => { setQuery(""); setDebouncedQuery(""); setFromDate(""); setToDate(""); setStatusFilter(""); }} className="h-12 rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted">Effacer</button>
                  </div>}
                </div>}
                {!canAccessSelected ? <div className="p-8 text-sm font-semibold text-amber-800">{hospitalUi(locale, "moduleNotAssigned")}</div> : selected.endpoint === "/billing/cashier-dashboard" && !loading ? <CashierDashboard data={rows[0] ?? {}} onOpenPendingCharges={() => router.push(`/${locale}/hospital/billing?resource=route-invoice`)} onOpenInvoices={() => router.push(`/${locale}/hospital/billing?resource=invoices`)} onRefresh={() => void load()} /> : selected.endpoint === "/reports/dashboard" ? (
                  <ReportsDashboard report={rows[0]} locale={locale} refreshing={loading}
                    calendarHref={canAccessHospitalResource(user, "appointments", "appointments") ? `/${locale}/hospital/appointments?resource=appointments` : undefined}
                    financeHref={canAccessHospitalResource(user, "reports", "finance") ? `/${locale}/hospital/reports?resource=finance` : undefined}
                    operationsHref={canAccessHospitalResource(user, "reports", "operations") ? `/${locale}/hospital/reports?resource=operations` : undefined}
                    clinicalHref={canAccessHospitalResource(user, "reports", "clinical") ? `/${locale}/hospital/reports?resource=clinical` : undefined} />
                ) : selected.endpoint === "/patients/dashboard/summary" ? (
                  <PatientsDashboard data={rows[0]} locale={locale} loading={loading} days={patientDashboardDays}
                    onDays={setPatientDashboardDays} onRefresh={() => void load()}
                    canViewPatients={canAccessHospitalResource(user, "patients", "patients")} />
                ) : selected.endpoint === "/pediatrics/dashboard" ? (
                  <PediatricsDashboard data={rows[0]} locale={locale} loading={loading} onRefresh={() => void load()}
                    resources={accessibleResources.map(({ key }) => key)}
                    canViewPatient={canAccessHospitalResource(user, "patients", "patients")} />
                ) : isDashboard ? <DepartmentDashboard loading={loading} data={rows[0] ?? {}} columns={selected.columns} locale={locale} shortcuts={nursingShortcuts} /> : isAppointmentsCalendar ? <AppointmentsCalendarView rows={filtered} loading={loading} onRefresh={load} onCreate={openCreate} locale={locale} /> : <div>
                  {isAccommodation && accommodationView === "cards" ? (
                    <AccommodationCards rooms={selected.endpoint === "/admissions/rooms"} rows={filtered} loading={loading} onView={openView} onEdit={canEditSelected ? openEdit : undefined} />
                  ) : isStaffSchedule && scheduleView === "board" ? <StaffScheduleBoard rows={filtered} locale={locale} loading={loading} onOpen={openView} /> : <div className="overflow-x-auto bg-white dark:bg-slate-950">
                    {actionRow && ((row) => (
                      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/40 px-4 py-2" role="region" aria-label="Actions de la ligne sélectionnée">
                        <span className="text-sm font-semibold">1 ligne sélectionnée</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                  <button onClick={() => openView(row)} className={`inline-flex shrink-0 items-center justify-center rounded-md border transition-colors ${selected.endpoint === "/patients" ? "h-9 gap-2 border-blue-200 bg-blue-50 px-3 text-blue-800 hover:border-blue-300 hover:bg-blue-100" : "size-9 border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"}`} title={selected.endpoint === "/patients" ? "Ouvrir le dossier patient" : selected.endpoint === "/billing/invoices/route" ? "Voir les actes" : "Voir"} aria-label={selected.endpoint === "/patients" ? "Ouvrir le dossier patient" : selected.endpoint === "/billing/invoices/route" ? "Voir les actes" : "Voir"}>{selected.endpoint === "/patients" ? <><FolderOpen className="size-4" /><span className="text-xs font-bold">Dossier</span></> : <Eye className="size-4" />}</button>
                  {!treatmentQueue && canEditSelected && allowsResourceEdit(selected.endpoint, row.status) && <button onClick={() => openEdit(row)} className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-blue-200 bg-blue-50 text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100 hover:text-blue-900" title="Modifier" aria-label="Modifier"><Edit3 className="size-4" strokeWidth={2.25} /></button>}
                  {canUpdateSelected && selected.endpoint === "/pricing/price-lists" && row.status === "DRAFT" && <button type="button" disabled={posting} onClick={() => void activatePriceList(row)} className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 transition-colors hover:bg-emerald-100 disabled:opacity-50" title="Activer" aria-label="Activer"><CheckCircle2 className="size-4" /></button>}
                  {canUpdateSelected && selected.endpoint === "/pricing/price-lists" && row.status === "ACTIVE" && <button type="button" disabled={posting} onClick={() => void closePriceList(row)} className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-amber-200 bg-amber-50 text-amber-700 transition-colors hover:bg-amber-100 disabled:opacity-50" title="Clôturer" aria-label="Clôturer"><CheckCircle2 className="size-4" /></button>}
                  {(selected.endpoint === "/pricing/services" || (selected.endpoint === "/pricing/price-lists" && row.status === "DRAFT")) && hasHospitalModulePermission(user, module.key, selected.key, "DELETE") && <button type="button" disabled={posting} onClick={() => void deletePricingRow(row)} className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-red-200 bg-white text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50" title="Supprimer" aria-label="Supprimer"><Trash2 className="size-4" /></button>}
                  {canPrintSelected && <button onClick={() => setPrintDialog({ row })} className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900" title="Imprimer" aria-label="Imprimer"><Printer className="size-4" /></button>}
                  {getRowActions(selected.endpoint, row).filter((action) => canRunOperation(action.kind, canCreateSelected, canUpdateSelected, canPrintSelected, canValidateSelected, canUseBillingActions)).map((action) => {
                    const isPrimaryAction = action.kind === "pay-invoice" || action.kind === "consultation-ai" || action.kind === "resource-ai" || (selected.endpoint === "/billing/invoices/route" && action.kind === "generate-invoice");
                    const actionLabel = action.kind === "pay-invoice" ? "Encaisser" : action.kind === "consultation-ai" || action.kind === "resource-ai" ? "IA" : selected.endpoint === "/billing/invoices/route" && action.kind === "generate-invoice" ? "Facturer" : "";
                    return <button key={action.label} onClick={() => action.kind === "print-invoice" ? setPrintDialog({ row }) : action.kind === "download-backup" ? downloadBackup(row) : action.kind === "patient-record" ? router.push(`/${locale}/hospital/patients/${row.patientId}`) : action.kind === "close-queue" ? closeQueueEncounter(row) : action.kind === "print-employee-badge" ? setBadgeDialog({ row }) : action.kind === "consultation-ai" ? openConsultationAi(row) : action.kind === "resource-ai" ? openResourceAi(row) : openOperation(action.kind, row)} className={isPrimaryAction ? "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-orange-200 bg-orange-50 px-2.5 text-xs font-semibold text-orange-800 transition-colors hover:bg-orange-100" : "inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"} title={action.label} aria-label={action.label}><action.icon className="size-4" />{actionLabel ? <span>{actionLabel}</span> : null}</button>;
                  })}
                        </div>
                        <button type="button" onClick={() => setRowSelection(null)} className="ml-auto rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">Désélectionner</button>
                      </div>
                    ))(actionRow)}
                    <ResizableTable key={selected.endpoint} storageKey={`resource:selection-v1:${selected.endpoint}`} className="w-full min-w-[1120px]">
                    <thead>
                      <tr><th scope="col" className="w-12" data-no-resize="true"><span className="sr-only">Sélection</span></th>{selected.columns.map((column) => {
                        const activeSort = sortColumn === column.key;
                        const SortIcon = activeSort ? (sortDirection === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
                        return <th key={column.key} aria-sort={activeSort ? (sortDirection === "asc" ? "ascending" : "descending") : "none"}>
                          <button type="button" onClick={() => { if (activeSort) setSortDirection((current) => current === "asc" ? "desc" : "asc"); else { setSortColumn(column.key); setSortDirection("asc"); } }} className="flex w-full items-center justify-between gap-3 text-left" title={`Trier par ${column.label}`}>
                            <span>{column.label}</span><SortIcon className={`size-3.5 shrink-0 ${activeSort ? "text-blue-700" : "text-slate-400"}`} />
                          </button>
                        </th>;
                      })}</tr>
                    </thead>
                    <tbody>
                      {loading ? <tr><td colSpan={selected.columns.length + 1} className="border border-slate-200 px-5 py-20 text-center text-sm font-semibold text-muted-foreground"><Loader2 className="mx-auto mb-3 size-6 animate-spin text-blue-700" />{hospitalUi(locale, "loadingData")}</td></tr> :
                      filtered.length ? filtered.map((row, index) => <tr key={row.id ?? index} aria-selected={actionRow === row} className={actionRow === row ? "bg-primary/10" : undefined}>
                        <td data-no-resize="true" className="text-center"><input type="checkbox" className="size-4 cursor-pointer accent-primary" aria-label={`Sélectionner la ligne ${index + 1}`} checked={actionRow === row} onChange={(event) => setRowSelection(event.target.checked ? { endpoint: selected.endpoint, page, row } : null)} /></td>
                        {selected.columns.map((column) => <td key={column.key} className="break-words font-medium"><TableCellValue row={row} columnKey={column.key} referenceLabels={referenceLabels} locale={locale} /></td>)}
                      </tr>) :
                      <tr><td colSpan={selected.columns.length + 1} className="border border-slate-200 px-5 py-20 text-center"><Database className="mx-auto mb-3 size-8 text-slate-300" /><p className="font-black text-slate-800">{hospitalUi(locale, "noData")}</p><p className="mt-1 text-sm text-muted-foreground">{hospitalUi(locale, "noDataHint")}</p></td></tr>}
                    </tbody>
                    </ResizableTable>
                  </div>}
                  <div className="overflow-x-auto border-t border-border bg-card px-5 py-4">
                    <div className="flex min-w-max items-center justify-between gap-4">
                    <div className="shrink-0 text-sm font-semibold text-muted-foreground">
                      {totalRows ? `${((page - 1) * pageSize) + 1}-${Math.min(page * pageSize, totalRows)} sur ${totalRows}` : `${filtered.length} ligne${filtered.length > 1 ? "s" : ""}`}
                    </div>
                    <div className="flex shrink-0 flex-nowrap items-center gap-2">
                      <Select value={pageSize} onValueChange={(selection) => setPageSize(Number(selection))} className="h-10 w-[132px] shrink-0 rounded-lg border border-border bg-card px-3 text-sm font-black text-slate-700 outline-none focus:border-blue-700">
                        {[25, 50, 100].map((size) => <SelectOption key={size} value={size}>{size} / page</SelectOption>)}
                      </Select>
                      <button disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))} className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40">Précédent</button>
                      <span className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-border bg-muted/55 px-4 py-2 text-sm font-semibold text-foreground">Page {page} / {pageCount}</span>
                      <button disabled={page >= pageCount || loading || !filtered.length} onClick={() => setPage((current) => current + 1)} className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40">Suivant</button>
                    </div>
                    </div>
                  </div>
                </div>}
              </section>
              )}
          </div>

          <AlertDialog
            open={Boolean(pricingDialog)}
            onOpenChange={(open) => {
              if (!open && !posting) setPricingDialog(null);
            }}
          >
            {pricingDialog && (
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {pricingDialog.kind === "activate" ? "Activer la grille tarifaire ?" : pricingDialog.kind === "close" ? "Clôturer la grille tarifaire ?" : "Supprimer cet élément ?"}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {pricingDialog.kind === "activate"
                      ? `La grille « ${pricingDialog.row.name} » sera activée et pourra être utilisée pour la facturation.`
                      : pricingDialog.kind === "close"
                        ? `Choisissez la date de fin de validité de la grille « ${pricingDialog.row.name} ».`
                        : `Voulez-vous vraiment supprimer « ${pricingDialog.row.name} » ? Cette action ne peut pas être annulée.`}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                {pricingDialog.kind === "close" && (
                  <label className="grid gap-2 text-sm font-medium text-foreground">
                    Date de fin de validité
                    <input
                      type="date"
                      required
                      value={pricingDialog.validTo ?? ""}
                      onChange={(event) => setPricingDialog((current) => current?.kind === "close" ? { ...current, validTo: event.target.value } : current)}
                      className="h-11 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                    />
                  </label>
                )}
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={posting}>Annuler</AlertDialogCancel>
                  <AlertDialogAction
                    asChild
                    onClick={(event) => {
                      event.preventDefault();
                      void confirmPricingDialog();
                    }}
                  >
                    <Button type="button" disabled={posting} variant={pricingDialog.kind === "delete" ? "destructive" : "default"}>
                      {posting ? <Loader2 className="size-4 animate-spin" /> : null}
                      {pricingDialog.kind === "activate" ? "Activer la grille" : pricingDialog.kind === "close" ? "Clôturer la grille" : "Supprimer"}
                    </Button>
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            )}
          </AlertDialog>

          {operation && (
            <OperationDialog
              operation={operation}
              form={operationForm}
              setForm={setOperationForm}
              posting={posting}
              locale={locale}
              onClose={() => setOperation(null)}
              onSubmit={submitOperation}
            />
          )}

          {printDialog && (
            <PrintDialog
              moduleEndpoint={selected.endpoint}
              moduleTitle={selected.title}
              locale={locale as "fr" | "en"}
              row={printDialog.row}
              data={printDialog.row ? undefined : printPayloadData(selected.title, rows)}
              onClose={() => setPrintDialog(null)}
            />
          )}

          {badgeDialog && (
            <EmployeeBadgeDialog
              row={badgeDialog.row}
              onClose={() => setBadgeDialog(null)}
            />
          )}

          {aiDialog && (
            <ConsultationAiDialog
              state={aiDialog}
              onClose={() => setAiDialog(null)}
            />
          )}

          {missingPricing && (
            <MissingPricingDialog
              state={missingPricing}
              posting={posting}
              locale={locale}
              onChange={setMissingPricing}
              onClose={() => setMissingPricing(null)}
              onSubmit={completeMissingPricing}
            />
          )}

          {viewRow && (
            <RecordDetailsDrawer
              title={selected.title}
              row={viewRow}
              columns={isSpecialtyEncounter(selected.endpoint)
                ? [...selected.columns, ...selected.fields.map(({ name, label }) => ({ key: name, label }))]
                : selected.columns}
              referenceLabels={referenceLabels}
              actions={isSpecialtyEncounter(selected.endpoint) ? (
                <SpecialtyWorkflowPanel key={`${selected.endpoint}/${viewRow.id}`} endpoint={`${selected.endpoint}/${viewRow.id}`}
                  locale={locale} canReadDocuments={canAccessHospitalResource(user, "emr", "documents")}
                  canUpdate={canUpdateSelected} onSaved={(status) => {
                    if (status) {
                      setViewRow((current: any) => current?.id === viewRow.id ? { ...current, status } : current);
                      setSpecialtyRefreshKey((value) => value + 1);
                    }
                    void load({ silent: true });
                  }}
                  onOpenLinked={async (id) => {
                    const { data } = await api.get(`${selected.endpoint}/${id}`);
                    setViewRow((current: any) => current?.id === viewRow.id ? data : current);
                  }}
                  onPlan={canCreateSelected ? () => {
                    setEditingRow(null);
                    setForm({
                      ...defaultForm(selected.fields),
                      patientId: viewRow.patientId,
                      previousEncounterId: viewRow.id,
                      previousEncounterTitle: viewRow.title,
                      followUpPatientName: viewRow.patientName,
                    });
                    setViewRow(null);
                    setFormOpen(true);
                  } : undefined} />
              ) : selected.endpoint === "/imaging/orders" ? (
                <ImagingImagePanel key={viewRow.id} orderId={viewRow.id}
                  portalTarget={user?.id && viewRow.patientId && Number.isSafeInteger(viewRow.version)
                    ? { userId: user.id, patientId: viewRow.patientId, version: viewRow.version } : undefined} expectedImage={viewRow.hasExamImage === true} canUpload={canUpdateSelected && !["VALIDATED", "CANCELLED"].includes(viewRow.status)} />
              ) : selected.endpoint === "/diagnostics/imaging-studies" ? (
                <PacsViewerLink value={viewRow.pacsViewerUrl} />
              ) : laboratoryTreatment && ["PAID", "PAYE", "PAYÉ"].includes(String(viewRow.billingStatus ?? "").toUpperCase()) ? (
                <div className="flex flex-wrap gap-2">
                  {canAccessHospitalResource(user, module.key, "samples") && <Button type="button" variant="outline" onClick={() => { setViewRow(null); router.push(`/${locale}/hospital/laboratory?resource=samples`); }}>Prélèvements</Button>}
                  {canAccessHospitalResource(user, module.key, "results") && <Button type="button" variant="outline" onClick={() => { setViewRow(null); router.push(`/${locale}/hospital/laboratory?resource=results`); }}>Résultats</Button>}
                </div>
              ) : selected.endpoint === "/emergencies" ? (
                <>
                  {viewRow.emergencyIdentityPending && canUpdateSelected && (
                    <EmergencyIdentityPanel
                      key={`identity-${viewRow.id}`}
                      visit={viewRow}
                      locale={locale}
                      onSave={(row) => {
                        setViewRow((current: Record<string, unknown> | null) => current?.id === row.id ? { ...current, ...row } : current);
                        void load();
                        if (row.billingPending) toast.warning(locale === "en" ? "Identity confirmed. Billing remains pending." : "Identité confirmée. Facturation à régulariser.");
                      }}
                    />
                  )}
                  <EmergencyBillingPanel
                    key={`billing-${viewRow.id}`}
                    visit={viewRow}
                    canRetry={canUpdateSelected}
                    locale={locale}
                    onSave={(row) => { setViewRow((current: Record<string, unknown> | null) => current?.id === row.id ? { ...current, ...row } : current); void load(); }}
                  />
                  <EmergencyTriagePanel
                    key={`triage-${viewRow.id}`}
                    visit={viewRow}
                    canTriage={canUpdateSelected}
                    locale={locale}
                    onSave={(row) => { setViewRow((current: Record<string, unknown> | null) => current?.id === row.id ? { ...current, ...row } : current); void load(); }}
                  />
                  {canUpdateSelected && getUserRoles(user).some((role) => ["MEDICAL_DIRECTOR", "DOCTOR", "GENERAL_PRACTITIONER", "GYNECOLOGIST", "OBSTETRICIAN", "PEDIATRICIAN", "SURGEON"].includes(role)) && (
                    <EmergencyDispositionPanel
                      key={`disposition-${viewRow.id}`}
                      visit={viewRow}
                      locale={locale}
                      onSave={(row) => { setViewRow((current: Record<string, unknown> | null) => current?.id === row.id ? { ...current, ...row } : current); void load(); }}
                    />
                  )}
                </>
              ) : selected.endpoint === "/accounting/entries" ? (
                <>
                  <AccountingReviewPanel
                    key={viewRow.id}
                    entry={viewRow}
                    actor={user?.id ?? ""}
                    canSubmit={canUpdateSelected}
                    canValidate={hasHospitalModulePermission(user, module.key, selected.key, "VALIDATE")}
                    locale={locale}
                    onSave={(row) => { setViewRow((current: Record<string, unknown> | null) => current?.id === row.id ? { ...current, ...row } : current); void load(); }}
                  />
                  {viewRow.status === "POSTED" && !viewRow.reversalOf && canCreateSelected && (
                    <AccountingReversalPanel
                      key={`reversal-${viewRow.id}`}
                      entryId={viewRow.id}
                      locale={locale}
                      onOpen={(row) => { setViewRow(row); void load(); }}
                    />
                  )}
                </>
              ) : selected.endpoint === "/accounting/periods" && hasHospitalModulePermission(user, module.key, selected.key, "VALIDATE") ? (
                <AccountingPeriodPanel
                  key={viewRow.id}
                  period={viewRow}
                  locale={locale}
                  onClosePeriod={(row) => { setViewRow((current: Record<string, unknown> | null) => current?.id === row.id ? { ...current, ...row } : current); void load(); }}
                />
              ) : undefined}
              onClose={() => setViewRow(null)}
            />
          )}

          {formOpen && (
            <div className="fixed inset-0 z-[70] bg-slate-950/40">
              <div role="dialog" aria-modal="true" aria-labelledby="hospital-form-title" className="ml-auto flex h-full w-full flex-col overflow-y-auto border-l border-border bg-card shadow-2xl xl:max-w-5xl">
                <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-border bg-card px-4 py-4 sm:px-7 sm:py-5">
                  <div>
                    <h2 id="hospital-form-title" className="text-xl font-semibold text-foreground">{selected.endpoint === "/billing/cash-sessions" ? "Ma caisse" : editingRow && imagingTreatment ? "Traiter la demande d’imagerie" : editingRow ? hospitalUi(locale, "edit") : form.previousEncounterId ? "Planifier le prochain suivi" : hospitalUi(locale, "newRecord")}</h2>
                    <p className="mt-1 text-sm font-semibold text-muted-foreground">{selected.endpoint === "/billing/cash-sessions" ? (currentCashSession ? "Caisse ouverte aujourd’hui" : "Ouverture de la caisse du jour") : selected.title}</p>
                  </div>
                  <button type="button" aria-label="Fermer le formulaire" onClick={() => setFormOpen(false)} className="rounded-lg border border-border p-2 text-muted-foreground hover:bg-muted"><X className="size-5" /></button>
                </div>
                <div className="p-4 sm:p-7">
                  {form.previousEncounterId && <div className="mb-5 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
                    <p className="font-semibold">{form.followUpPatientName}</p>
                    <p className="text-muted-foreground">Suivi précédent · {form.previousEncounterTitle}</p>
                  </div>}
                  {editingRow?.id && imagingTreatment && <div className="mb-5">
                    <p className="mb-3 text-sm font-semibold">{editingRow.patientName || editingRow.medicalRecordNumber || "Demande sélectionnée"}</p>
                    <ImagingImagePanel key={editingRow.id} orderId={editingRow.id}
                      portalTarget={user?.id && editingRow.patientId && Number.isSafeInteger(editingRow.version)
                        ? { userId: user.id, patientId: editingRow.patientId, version: editingRow.version } : undefined}
                      expectedImage={editingRow.hasExamImage === true} canUpload={canTreat || canUpdateSelected} />
                  </div>}
                  {selected.endpoint === "/billing/cash-sessions" && currentCashSession ? (
                    <div className="space-y-5">
                      <div className="grid gap-4 rounded-lg border border-emerald-200 bg-emerald-50 p-5 sm:grid-cols-2 lg:grid-cols-4">
                        <div><p className="text-xs font-semibold uppercase text-emerald-700">État</p><p className="mt-1 font-semibold text-emerald-950">Ouverte</p></div>
                        <div><p className="text-xs font-semibold uppercase text-emerald-700">Date</p><p className="mt-1 font-semibold text-emerald-950">{formatValue(currentCashSession.businessDate)}</p></div>
                        <div><p className="text-xs font-semibold uppercase text-emerald-700">USD → CDF</p><p className="mt-1 font-semibold text-emerald-950">{formatValue(currentCashSession.usdToCdf)}</p></div>
                        <div><p className="text-xs font-semibold uppercase text-emerald-700">EUR → CDF</p><p className="mt-1 font-semibold text-emerald-950">{formatValue(currentCashSession.eurToCdf)}</p></div>
                      </div>
                      <div><span className="mb-2 block text-sm font-semibold text-foreground">Note de clôture (facultative)</span><RichTextEditor value={form.closingNote ?? ""} onChange={(closingNote) => setForm({ ...form, closingNote })} minHeight="min-h-32" /></div>
                    </div>
                  ) : (!editingRow && !canCreateSelected) || (editingRow && !canEditSelected) ? <p className="bg-muted/55 p-4 text-sm text-muted-foreground">{hospitalUi(locale, "readOnlyResource")}</p> : <div className="grid gap-5 md:grid-cols-2">{editableFields(selected.fields, selected.endpoint, Boolean(editingRow?.id), form.unidentifiedPatient === true, Boolean(editingRow?.reversalOf), getUserRoles(user).includes("SUPER_ADMIN")).filter((field) => !(form.previousEncounterId && field.name === "patientId")).filter((field) => !(selected.endpoint === "/specialties/dialysis/encounters" && editingRow?.status === "IN_PROGRESS" && editingRow?.dialysisMachineId && ["scheduledAt", "plannedMinutes", "dialysisMachineId"].includes(field.name))).map((field) => <FieldInput key={field.name} locale={locale} field={field} form={form} encounterId={selected.endpoint === "/specialties/dialysis/encounters" ? editingRow?.id : undefined} value={form[field.name]} onChange={(value) => setForm((current) => ({ ...current, [field.name]: value }))} />)}</div>}

                  {canUseDraft && (
                    <div className="mt-6 flex flex-wrap items-center gap-2">
                      <Button type="button" variant="outline" size="sm" disabled={draftBusy || posting}
                        onClick={() => void manageDraft("save")}>Enregistrer un brouillon local</Button>
                      <Button type="button" variant="ghost" size="sm" disabled={draftBusy || posting}
                        onClick={() => void manageDraft("read")}>Reprendre le brouillon</Button>
                      {draft?.key === draftKey && (
                        <Button type="button" variant="ghost" size="sm" disabled={draftBusy || posting}
                          onClick={() => void manageDraft("discard")}>Retirer la copie locale</Button>
                      )}
                      {selected.endpoint === "/patients" && (
                        <Button type="button" variant="outline" size="sm"
                          disabled={draftBusy || posting || attemptedQueuedSubmission}
                          title={attemptedQueuedSubmission ? "Vérifiez si la fiche a déjà été créée après la tentative d’envoi." : undefined}
                          onClick={() => void queuePatientRegistration()}>Mettre en attente de synchronisation</Button>
                      )}
                      {selected.endpoint === "/appointments/book" && (
                        <Button type="button" variant="outline" size="sm"
                          disabled={draftBusy || posting || attemptedQueuedSubmission}
                          title={attemptedQueuedSubmission ? "Vérifiez si le rendez-vous a été créé après la tentative d’envoi." : undefined}
                          onClick={() => void queueSecureBooking()}>Mettre la demande en attente</Button>
                      )}
                      <p className="w-full text-xs text-muted-foreground">Les pièces jointes et les saisies détaillées en tableau ne sont pas incluses.</p>
                    </div>
                  )}
                  <div className="mt-8 flex flex-wrap justify-end gap-3 border-t border-border pt-5">
                    <button onClick={() => setFormOpen(false)} className="h-11 rounded-lg border border-input bg-card px-5 text-sm font-black text-slate-800 hover:bg-slate-50">{hospitalUi(locale, "cancel")}</button>
                    <button disabled={posting || (selected.endpoint === "/billing/cash-sessions" && currentCashSession ? !canCloseCashSession(currentCashSession) : (!editingRow && !canCreateSelected) || (Boolean(editingRow) && !canEditSelected))} onClick={submit} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">
                      {posting ? <Loader2 className="size-4 animate-spin" /> : <><Send className="size-4" /></>} {selected.endpoint === "/billing/cash-sessions" ? (currentCashSession ? "Fermer ma caisse" : "Ouvrir ma caisse") : editingRow ? (locale === "en" ? "Save changes" : "Enregistrer les modifications") : hospitalUi(locale, "save")}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
          </>}
        </main>
      </div>
    </div>
  );
}

function resourceQueryParams(endpoint: string, search: string, from: string, to: string, status: string, page: number, limit: number) {
  return cleanObject({
    page: endpoint === "/appointments" ? 1 : page,
    limit: endpoint === "/appointments" ? 100 : limit,
    search: search || undefined,
    from: from || undefined,
    to: to || undefined,
    status: status || undefined,
  });
}

function friendlyAiError(error: any) {
  const status = Number(error?.response?.status ?? 0);
  if (status === 502 || status === 503 || status === 504 || !error?.response) {
    return "Le résumé est temporairement indisponible. Réessayez dans quelques instants.";
  }
  return readError(error);
}

function isSpecialtyEncounter(endpoint: string) {
  return endpoint.startsWith("/specialties/") && endpoint.endsWith("/encounters");
}

function allowsResourceEdit(endpoint: string, status: unknown) {
  if (isSpecialtyEncounter(endpoint)) return status === "SCHEDULED" || status === "IN_PROGRESS";
  if (endpoint === "/blood-bank/collections") return status === "COLLECTED";
  if (endpoint === "/blood-bank/products") return status === "AVAILABLE";
  if (endpoint === "/blood-bank/requests") return ["REQUESTED", "APPROVED"].includes(String(status));
  if (endpoint === "/pricing/price-lists") return status === "DRAFT";
  if (endpoint === "/accounting/entries") return status === "DRAFT";
  if (endpoint === "/accounting/pilotage/depenses") return status !== "PAID";
  return true;
}

function defaultPriceListEndDate(validFrom: unknown) {
  const today = new Date().toISOString().slice(0, 10);
  const start = String(validFrom ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return today;
  const nextDay = new Date(`${start}T00:00:00.000Z`);
  if (!Number.isFinite(nextDay.getTime())) return today;
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return nextDay.toISOString().slice(0, 10) > today ? nextDay.toISOString().slice(0, 10) : today;
}

function AccommodationCards({ rooms, rows, loading, onView, onEdit }: {
  rooms: boolean;
  rows: any[];
  loading: boolean;
  onView: (row: any) => void;
  onEdit?: (row: any) => void;
}) {
  const [filter, setFilter] = useState<"all" | "free" | "occupied">("all");
  const occupancy = (row: any) => {
    const occupied = row.occupancyStatus === "OCCUPIED" || row.status === "OCCUPIED";
    const reserved = row.occupancyStatus === "RESERVED" || Boolean(row.reservedUntil && Date.parse(row.reservedUntil) > Date.now());
    const free = row.occupancyStatus === "FREE" && row.status === "AVAILABLE" && row.technicalStatus === "OPERATIONAL" && !reserved && !occupied;
    return { occupied, reserved, free };
  };
  const visible = rows.filter((row) => filter === "all" || (rooms
    ? Number(filter === "free" ? row.freeBeds : row.occupiedBeds) > 0
    : occupancy(row)[filter]));
  return (
    <>
    <div className="flex flex-wrap gap-2 px-5 pt-4" role="group" aria-label="Filtrer par occupation">
      {([["all", "Tous"], ["free", rooms ? "Avec lits libres" : "Libres"], ["occupied", rooms ? "Avec lits occupés" : "Occupés"]] as const).map(([value, label]) => (
        <Button key={value} size="sm" variant={filter === value ? "default" : "outline"} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</Button>
      ))}
    </div>
    {loading || !visible.length ? <p className="p-5 text-sm text-muted-foreground">{loading ? "Chargement…" : "Aucun résultat pour ce filtre sur cette page."}</p> : (
    <div className="grid grid-cols-1 gap-2 p-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
      {visible.map((row) => {
        const { occupied, reserved, free } = occupancy(row);
        const state = rooms
          ? row.bedCount == null ? "Occupation indisponible" : row.bedCount === 0 ? "Aucun lit" : row.occupiedBeds === row.bedCount ? "Complète" : row.freeBeds === 0 ? "Aucun lit libre" : row.occupiedBeds === 0 ? "Lits disponibles" : "Partiellement occupée"
          : occupied ? "Occupé" : reserved ? "Réservé" : free ? "Libre" : "Indisponible";
        const color = rooms && Number(row.freeBeds) > 0 && Number(row.occupiedBeds) > 0
          ? "bg-teal-700 text-white"
          : (rooms ? Number(row.freeBeds) > 0 : free)
            ? "bg-emerald-700 text-white"
            : (rooms ? row.bedCount > 0 && row.occupiedBeds === row.bedCount : occupied)
              ? "bg-rose-700 text-white"
              : !rooms && reserved ? "bg-amber-300 text-amber-950" : "bg-slate-600 text-white";
        return (
          <article key={row.id} className={`min-w-0 rounded-md px-3 py-2.5 ${color}`}>
            <div className="flex items-start justify-between gap-3">
              <button type="button" onClick={() => onView(row)} className="min-w-0 break-words text-left text-sm font-semibold hover:underline">
                {rooms ? row.name || `Chambre ${row.roomNumber ?? row.code}` : row.code}
              </button>
              {onEdit && <button type="button" aria-label={rooms ? "Modifier la chambre" : "Modifier le lit"} title="Modifier" onClick={() => onEdit(row)} className="shrink-0 rounded border border-current p-1.5 hover:opacity-75"><Edit3 className="size-3.5" /></button>}
            </div>
            <p className="text-sm font-medium">{state}</p>
            <p className="mt-1 text-xs">{[row.wardName, !rooms && row.roomNumber ? `Chambre ${row.roomNumber}` : null].filter(Boolean).join(" · ")}</p>
            {rooms && row.bedCount != null && row.bedCount > 0 && <p className="mt-1 text-xs">{row.freeBeds} libre(s) · {row.occupiedBeds} occupé(s) · {row.bedCount} lit(s)</p>}
          </article>
        );
      })}
    </div>
    )}
    </>
  );
}

function editableFields(fields: any[], endpoint: string, editing: boolean, unidentified = false, reversal = false, platformAdmin = false) {
  if (isSpecialtyEncounter(endpoint)) return fields.filter((field) => field.name !== "status" && (!editing || field.name !== "patientId"));

  if (editing && (endpoint.startsWith("/icu/") || endpoint.startsWith("/blood-bank/"))) {
    const immutable = ["patientId", "admissionId", "donorId", "bagNumber", "collectionId"];
    return fields.filter((field) => !immutable.includes(field.name));
  }
  if (endpoint === "/imaging/orders" && editing) return fields.filter((field) => ["dicomStudyUid", "report", "status"].includes(field.name));
  if (endpoint === "/consultations") return fields.filter((field) => field.name !== "billingServiceCode" && (!editing || field.name !== "patientId"));
  if (endpoint === "/admissions/rooms" && editing) return fields.filter((field) => ["name", "roomType", "dailyRate", "currency"].includes(field.name));
  if (endpoint === "/admissions/beds") return fields.filter((field) => editing ? ["technicalStatus", "dailyRateOverride"].includes(field.name) : field.name !== "dailyRateOverride");
  if (endpoint === "/organizations") return fields.filter((field) => editing ? platformAdmin || field.name !== "active" : field.name !== "active");
  if (endpoint === "/care-team" && editing) return fields.filter((field) => field.name === "responsibility");
  if (endpoint === "/emergencies") {
    const hidden = editing ? ["triageLevel", "patientId", "unidentifiedPatient"] : ["status", ...(unidentified ? ["patientId"] : [])];
    return fields.filter((field) => !hidden.includes(field.name));
  }
  if (endpoint === "/accounting/entries" && reversal) return fields.filter((field) => !["lines", "currency"].includes(field.name));
  if (endpoint === "/users") return fields.filter((field) =>
    (platformAdmin || field.name !== "organizationId") && (!editing || !["email", "password"].includes(field.name)),
  );
  return fields;
}

function readTotalRows(responseData: any, fallback: number) {
  const candidates = [responseData?.total, responseData?.totalItems, responseData?.meta?.total, responseData?.pagination?.total, responseData?.count];
  const value = candidates.map((item) => Number(item)).find((item) => Number.isFinite(item) && item >= 0);
  return value ?? fallback;
}

async function parseWhoGrowthFile(file: File) {
  const lower = file.name.toLowerCase();
  const rows = lower.endsWith(".xlsx") || lower.endsWith(".xls") ? await parseWhoXlsx(file) : await parseWhoText(file);
  return enrichWhoRows(rows, file.name);
}

async function parseWhoXlsx(file: File) {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true }) as unknown[][];
  return whoMatrixToRows(matrix);
}

async function parseWhoText(file: File) {
  const text = (await file.text()).replace(/^\uFEFF/, "").trim();
  if (!text) return [];
  if (file.name.toLowerCase().endsWith(".json") || text.startsWith("[")) {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error("Le fichier JSON doit contenir un tableau de lignes OMS.");
    return parsed;
  }
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const delimiter = detectWhoDelimiter(lines[0]);
  return whoMatrixToRows(lines.map((line) => splitWhoLine(line, delimiter)));
}

function whoMatrixToRows(matrix: unknown[][]) {
  const headerIndex = matrix.findIndex((row) => {
    const keys = row.map((cell) => normalizeWhoKey(cell));
    return keys.includes("l") && keys.includes("m") && keys.includes("s") && keys.some((key) => ["month", "months", "week", "weeks", "length", "height", "day", "days"].includes(key));
  });
  if (headerIndex < 0) throw new Error("Colonnes OMS introuvables: le fichier doit contenir L, M, S et Month/Length/Height.");
  const headers = matrix[headerIndex].map((cell) => String(cell ?? "").trim());
  return matrix.slice(headerIndex + 1).map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""]))).filter((row) => {
    const normalized = normalizeWhoRecord(row);
    return Number.isFinite(Number(pickWhoValue(normalized, ["l"]))) && Number.isFinite(Number(pickWhoValue(normalized, ["m"]))) && Number.isFinite(Number(pickWhoValue(normalized, ["s"])));
  });
}

function enrichWhoRows(rows: Record<string, unknown>[], fileName: string) {
  const inferred = inferWhoFile(fileName);
  return rows.map((row) => {
    const normalized = normalizeWhoRecord(row);
    const standard = String(pickWhoValue(normalized, ["standard", "indicator"]) ?? inferred.standard ?? "").toUpperCase();
    const sex = normalizeWhoSex(pickWhoValue(normalized, ["sex", "gender"]) ?? inferred.sex);
    const xUnit = String(pickWhoValue(normalized, ["xunit", "unit"]) ?? inferred.xUnit ?? "").toUpperCase();
    const xValue = inferWhoXValue(normalized, xUnit);
    return {
      standard,
      sex,
      xUnit,
      xValue,
      l: pickWhoValue(normalized, ["l"]),
      m: pickWhoValue(normalized, ["m"]),
      s: pickWhoValue(normalized, ["s"]),
      source: "WHO",
      sourceVersion: "WHO Child Growth Standards",
      metadata: { importedFrom: fileName },
    };
  }).filter((row) => row.standard && row.sex && row.xUnit && Number.isFinite(Number(row.xValue)));
}

function inferWhoFile(fileName: string) {
  const lower = fileName.toLowerCase();
  const sex = lower.includes("girl") || lower.includes("female") ? "F" : lower.includes("boy") || lower.includes("male") ? "M" : "";
  if (lower.includes("wfa")) return { standard: "WFA", sex, xUnit: "AGE_DAYS" };
  if (lower.includes("lhfa") || lower.includes("hfa")) return { standard: "HFA", sex, xUnit: "AGE_DAYS" };
  if (lower.includes("bfa") || lower.includes("bmi")) return { standard: "BFA", sex, xUnit: "AGE_DAYS" };
  if (lower.includes("hcfa") || lower.includes("head")) return { standard: "HCFA", sex, xUnit: "AGE_DAYS" };
  if (lower.includes("wfl")) return { standard: "WFL", sex, xUnit: "LENGTH_CM" };
  if (lower.includes("wfh")) return { standard: "WFH", sex, xUnit: "HEIGHT_CM" };
  return { standard: "", sex, xUnit: "" };
}

function inferWhoXValue(row: Record<string, unknown>, xUnit: string) {
  if (xUnit === "AGE_DAYS") {
    const days = pickWhoValue(row, ["xvalue", "x", "day", "days", "agedays", "ageindays"]);
    if (days !== undefined) return Number(days);
    const weeks = pickWhoValue(row, ["week", "weeks"]);
    if (weeks !== undefined) return Math.round(Number(weeks) * 7);
    const months = pickWhoValue(row, ["month", "months"]);
    if (months !== undefined) return Math.round(Number(months) * 30.4375);
  }
  return Number(pickWhoValue(row, ["xvalue", "x", "length", "height", "cm"]));
}

function normalizeWhoRecord(row: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [normalizeWhoKey(key), value]));
}

function normalizeWhoKey(value: unknown) {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function pickWhoValue(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return undefined;
}

function normalizeWhoSex(value: unknown) {
  const normalized = String(value ?? "").trim().toUpperCase();
  if (["1", "M", "MALE", "BOY", "BOYS", "GARCON", "GARÇON"].includes(normalized)) return "M";
  if (["2", "F", "FEMALE", "GIRL", "GIRLS", "FILLE"].includes(normalized)) return "F";
  return normalized;
}

function detectWhoDelimiter(header: string) {
  return ["\t", ";", ","].sort((a, b) => header.split(b).length - header.split(a).length)[0];
}

function splitWhoLine(line: string, delimiter: string) {
  const values: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];
    if (char === '"' && next === '"') {
      current += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      values.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  values.push(current);
  return values;
}

function printPayloadData(moduleTitle: string, rows: any[]) {
  if (rows.length === 1 && rows[0] && typeof rows[0] === "object" && !Array.isArray(rows[0])) return { title: moduleTitle, ...rows[0] };
  return { title: moduleTitle, rows, rowsCount: rows.length };
}

async function fetchPrintableRows(endpoint: string, search: string, from: string, to: string, status: string) {
  const limit = 100;
  const maxRows = 1000;
  let page = 1;
  let total = 0;
  const rows: any[] = [];

  while (rows.length < maxRows) {
    const response = await api.get(endpoint, { params: resourceQueryParams(endpoint, search, from, to, status, page, limit) });
    const pageRows = normalizeRows(response.data);
    total = readTotalRows(response.data, rows.length + pageRows.length);
    rows.push(...pageRows);
    if (!pageRows.length || rows.length >= total || pageRows.length < limit) break;
    page += 1;
  }

  return { rows: rows.slice(0, maxRows), total };
}

function printListDocument({ title, description, endpoint, locale, filters, total, rows, columns, referenceLabels, exchangeRates }: { title: string; description: string; endpoint: string; locale: string; filters: string[]; total: number; rows: any[]; columns: { key: string; label: string }[]; referenceLabels: Record<string, Record<string, string>>; exchangeRates?: { usdToCdf: number; eurToCdf: number } | null }) {
  const brand = currentTenantPrintBrand();
  const printedAt = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(new Date());
  const visibleColumns = printableColumns(endpoint, columns, rows);
  const withoutPrintIds = (text: string) => text
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "—")
    .replace(/\bREF-\d{4}-[0-9A-F]{8}\b/g, "—");
  const bodyRows = rows.map((row) => visibleColumns.map((column) => {
    const text = withoutPrintIds(safeCellText(displayCell(row, column.key, referenceLabels, locale)));
    return escapeHtml(reportMoneyColumns.has(column.key) && row.currency && text !== "-" ? `${text} ${row.currency}` : text);
  }));
  const totalLabel = total > rows.length ? `${rows.length} lignes sur ${total}` : `${rows.length} ligne${rows.length === 1 ? "" : "s"}`;
  const filtersLabel = filters.length ? filters.map((filter) => escapeHtml(withoutPrintIds(filter))).join(" · ") : "";
  const financialSummary = printFinancialSummary(endpoint, rows, total, exchangeRates);
  const html = `<!doctype html>
<html lang="${escapeHtml(locale)}">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 12mm 16mm; }
    * { box-sizing: border-box; }
    body { margin: 0; color: #0f172a; font-family: Arial, Helvetica, sans-serif; background: white; }
    .title { margin: 0 0 18px; text-align: center; }
    .brand { display: flex; align-items: center; gap: 14px; border-bottom: 1px solid #cbd5e1; padding-bottom: 12px; margin-bottom: 16px; }
    .brand img { width: 72px; height: 58px; object-fit: contain; }
    .brand strong { display: block; font-size: 17px; color: #0f172a; }
    .brand span { display: block; margin-top: 3px; color: #64748b; font-size: 10px; }
    .title h2 { margin: 0; font-size: 24px; color: #020617; font-weight: 900; }
    .context { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; margin: 0 0 14px; color: #334155; font-size: 11px; }
    .context-left { max-width: 58%; }
    .context-left strong { display: block; color: #0f172a; font-size: 13px; line-height: 1.4; }
    .context-left span { display: block; margin-top: 5px; line-height: 1.45; }
    .context-right { text-align: right; line-height: 1.7; }
    .context-right span { display: block; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 12px; }
    th { background: #eef1f4; color: #334155; border: 1px solid #cbd5e1; padding: 7px 6px; text-align: left; font-size: 9.5px; line-height: 1.25; text-transform: uppercase; }
    td { border: 1px solid #cbd5e1; padding: 7px 6px; vertical-align: top; font-size: 10.5px; line-height: 1.35; word-break: break-word; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    th, td { overflow-wrap: anywhere; }
    td.amount, th.amount { text-align: right; }
    tr:nth-child(even) td { background: #f8fafc; }
    table { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    .summary { margin-top: 18px; break-inside: avoid; }
    .summary h3 { margin: 0 0 8px; font-size: 12px; color: #0f172a; }
    .summary-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .summary-card { border: 1px solid #cbd5e1; background: #f8fafc; padding: 10px; }
    .summary-card strong { display: block; margin-bottom: 7px; font-size: 10px; color: #475569; text-transform: uppercase; }
    .summary-card span { display: block; margin-top: 3px; font-size: 11px; font-weight: 700; color: #0f172a; }
    .footer { position: fixed; left: 0; right: 0; bottom: -10mm; display: flex; justify-content: space-between; border-top: 1px solid #e2e8f0; padding-top: 7px; color: #94a3b8; font-size: 9px; }
    .footer .page::after { content: counter(page); }
    .empty { margin-top: 28px; border: 1px solid #dbe3ef; background: #f8fafc; padding: 24px; text-align: center; color: #64748b; font-weight: 800; }
    @media print { button { display: none; } }
  </style>
</head>
<body>
  <header class="brand">
    ${brand.logoUrl ? `<img src="${escapeAttr(brand.logoUrl)}" alt="${escapeAttr(brand.name)}" />` : ""}
    <div><strong>${escapeHtml(brand.name)}</strong>${brand.code ? `<span>${escapeHtml(brand.code)}</span>` : ""}</div>
  </header>
  <section class="title">
    <h2>${escapeHtml(title)}</h2>
  </section>
  <section class="context">
    <div class="context-left">
      <strong>${escapeHtml(brand.name)}</strong>
      ${description ? `<span>${escapeHtml(description)}</span>` : ""}
      ${filtersLabel ? `<span>${filtersLabel}</span>` : ""}
    </div>
    <div class="context-right">
      <span>Édité le ${escapeHtml(printedAt)}</span>
      <span>${escapeHtml(totalLabel)}</span>
    </div>
  </section>
  ${bodyRows.length && visibleColumns.length ? `<table><thead><tr>${visibleColumns.map((column) => `<th scope="col" class="${reportMoneyColumns.has(column.key) ? "amount" : ""}">${escapeHtml(column.label)}</th>`).join("")}</tr></thead><tbody>${bodyRows.map((cells) => `<tr>${cells.map((cell, index) => `<td class="${reportMoneyColumns.has(visibleColumns[index].key) ? "amount" : ""}">${cell}</td>`).join("")}</tr>`).join("")}</tbody></table>` : `<div class="empty">Aucune donnée métier à imprimer.</div>`}
  ${financialSummary}
  <footer class="footer"><span>${escapeHtml([brand.address, brand.contacts].filter(Boolean).join(" · ") || brand.name)}</span><span class="page">Page </span></footer>
</body>
</html>`;
  printHtmlInFrame(html);
}

function currentTenantPrintBrand() {
  const fallback = { name: hospitalPrintName(), code: "", logoUrl: "", address: "", contacts: "", primary: "#1d4ed8", secondary: "#0f172a", accent: "#0284c7" };
  if (typeof window === "undefined") return fallback;
  const rootStyle = window.getComputedStyle(document.documentElement);
  const stored = (() => {
    try {
      return window.__DOCLYN_TENANT_CONFIG__ ?? null;
    } catch {
      return null;
    }
  })();
  const color = (value: unknown, cssVar: string, fallbackColor: string) => {
    const candidate = String(value || rootStyle.getPropertyValue(cssVar) || "").trim();
    return /^#[0-9a-f]{6}$/i.test(candidate) ? candidate : fallbackColor;
  };
  const contact = (value: unknown) => typeof value === "string" ? value.trim() : value && typeof value === "object" ? Object.values(value as Record<string, unknown>).filter(Boolean).join(", ") : "";
  return {
    name: hospitalPrintName(stored?.tenant),
    code: stored?.tenant?.code ?? "",
    logoUrl: stored?.branding?.logoUrl ?? "",
    address: contact(stored?.features?.address),
    contacts: [contact(stored?.features?.phone), contact(stored?.features?.email), contact(stored?.features?.website)].filter(Boolean).join(" · "),
    primary: color(stored?.branding?.colors?.primary, "--primary", fallback.primary),
    secondary: color(stored?.branding?.colors?.secondary, "--secondary", fallback.secondary),
    accent: color(stored?.branding?.colors?.accent, "--accent", fallback.accent),
  };
}

function printFinancialSummary(endpoint: string, rows: any[], totalRows: number, rates?: { usdToCdf: number; eurToCdf: number } | null) {
  const preferred = endpoint === "/billing/invoices"
    ? [{ key: "total", label: "Total facturé" }, { key: "paidAmount", label: "Total encaissé" }, { key: "balanceDue", label: "Solde dû" }]
    : endpoint === "/billing/payments"
      ? [{ key: "amount", label: "Total encaissé" }]
      : [
          { key: "total", label: "Total" }, { key: "paidAmount", label: "Total encaissé" }, { key: "balanceDue", label: "Solde dû" },
          { key: "amount", label: "Montant total" }, { key: "debit", label: "Total débit" }, { key: "credit", label: "Total crédit" },
          { key: "totalAmount", label: "Montant total" }, { key: "estimatedAmount", label: "Total estimé" },
        ];
  const fields = preferred.filter(({ key }) => rows.some((row) => row?.[key] !== null && row?.[key] !== undefined && row?.[key] !== "" && Number.isFinite(Number(row[key]))));
  const rate = (currency: string) => currency === "USD" ? Number(rates?.usdToCdf) : currency === "EUR" ? Number(rates?.eurToCdf) : currency === "CDF" ? 1 : 0;
  const display = (value: number, currency: string) => `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value).replace(/[\u202f\u00a0]/g, " ")} ${currency}`;
  const countCard = `<div class="summary-card"><strong>Nombre total</strong><span>${escapeHtml(totalRows)} élément${totalRows === 1 ? "" : "s"}</span></div>`;
  const moneyCards = fields.map(({ key, label }) => {
    let cdf = 0;
    let convertible = true;
    for (const row of rows) {
      const amount = Number(row?.[key] ?? 0);
      if (!Number.isFinite(amount)) continue;
      const currency = String(row?.currency ?? "CDF").toUpperCase();
      const currencyRate = rate(currency);
      if (!(currencyRate > 0)) { convertible = false; continue; }
      cdf += amount * currencyRate;
    }
    const usd = Number(rates?.usdToCdf) > 0 ? cdf / Number(rates?.usdToCdf) : null;
    const eur = Number(rates?.eurToCdf) > 0 ? cdf / Number(rates?.eurToCdf) : null;
    return `<div class="summary-card"><strong>${escapeHtml(label)}</strong><span>${display(cdf, "CDF")}</span><span>${usd == null ? "USD : taux indisponible" : display(usd, "USD")}</span><span>${eur == null ? "EUR : taux indisponible" : display(eur, "EUR")}</span>${convertible ? "" : "<span>Conversion partielle</span>"}</div>`;
  }).join("");
  return `<section class="summary"><h3>Synthèse et totaux${fields.length ? " multidevises" : ""}</h3><div class="summary-grid">${countCard}${moneyCards}</div></section>`;
}

const reportMoneyColumns = new Set(["total", "paidAmount", "balanceDue", "amount", "debit", "credit", "totalAmount", "estimatedAmount"]);

const reportColumnOrder: Record<string, string[]> = {
  "/billing/invoices": ["invoiceNumber", "patientName", "status", "total", "paidAmount", "balanceDue"],
  "/billing/payments": ["paidAt", "documentNumber", "patientName", "sourceType", "method", "amount"],
  "/billing/ledger": ["paidAt", "documentNumber", "sourceType", "method", "debit", "credit"],
  "/billing/daily-summary": ["cashDate", "totalAmount", "paymentCount", "sourceBreakdown"],
  "/billing/cash-closings": ["closingDate", "cashierName", "sourceScope", "totalAmount", "paymentCount", "closedAt"],
};

function printableColumns(endpoint: string, columns: { key: string; label: string }[], rows: any[]) {
  const order = reportColumnOrder[endpoint];
  const configured = new Map(columns.map((column) => [column.key, column]));
  const ordered = order ? order.flatMap((key) => configured.get(key) ?? []) : columns;
  const visible = ordered.filter(({ key }) =>
    !isTechnicalKey(key) && !/(hash|uuid|token|barcode|qrCode|metadata|version)/i.test(key) &&
    (!rows.length || rows.some((row) => {
      const value = row?.[key];
      return value != null && value !== "" && (!Array.isArray(value) || value.length > 0)
        && !(typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value.trim()));
    })),
  ).slice(0, 6);
  return visible;
}

function printHtmlInFrame(html: string) {
  if (isDoclynDesktop()) {
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    window.open(`${url}#doclyn-report-preview`, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 300_000);
    return;
  }
  document.getElementById("doclyn-list-print-frame")?.remove();
  const frame = document.createElement("iframe");
  frame.id = "doclyn-list-print-frame";
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.right = "0";
  frame.style.bottom = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  frame.style.opacity = "0";
  frame.srcdoc = html;
  document.body.appendChild(frame);
  frame.onload = () => {
    const target = frame.contentWindow;
    target?.focus();
    target?.print();
    window.setTimeout(() => frame.remove(), 3000);
  };
}

function formatReportDate(value: string, locale: string) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "fr-FR", { dateStyle: "medium" }).format(date);
}

function escapeHtml(value: any) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char] ?? char));
}

function ConsultationAiDialog({ state, onClose }: { state: { row: any; result?: any; loading: boolean; title?: string; subtitle?: string }; onClose: () => void }) {
  const result = state.result;
  const summaryText = aiSummaryText(result?.summary);
  const patientProfile = result?.scope === "patients" && state.row
    ? [
        typeof state.row.bloodGroup === "string" && /^[ABO]{1,2}[+-]$/.test(state.row.bloodGroup) ? `Groupe sanguin renseigné · ${state.row.bloodGroup}` : "",
        typeof state.row.dateOfBirth === "string" && Number.isFinite(Date.parse(state.row.dateOfBirth))
          ? `Date de naissance · ${new Intl.DateTimeFormat("fr-CD", { dateStyle: "long", timeZone: "UTC" }).format(new Date(state.row.dateOfBirth))}` : "",
      ].filter(Boolean).join("\n")
    : "";
  const isPatientProfile = result?.scope === "patients";
  const isCashierAnalysis = result?.scope === "cashier";
  const riskText = isPatientProfile ? "" : aiRiskText(result?.risk);
  const codingText = isPatientProfile ? "" : aiCodingText(result?.coding);
  return (
    <div className="fixed inset-0 z-[95] bg-slate-950/50">
      <div role="dialog" aria-modal="true" aria-label={state.title || "Assistant IA"} className="ml-auto h-full w-full max-w-3xl overflow-y-auto border-l border-border bg-background">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-white px-4 py-4 sm:px-6 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex items-center gap-4">
            <span className="flex size-12 items-center justify-center bg-blue-700 text-white"><BrainCircuit className="size-6" /></span>
            <div>
              <h2 className="text-lg font-semibold text-foreground">{state.title || "Assistant IA"}</h2>
              <p className="mt-1 text-sm font-semibold text-muted-foreground dark:text-slate-400">{[state.row?.patientName, state.row?.medicalRecordNumber].filter(Boolean).join(" · ") || state.subtitle || "Analyse métier"}</p>
            </div>
          </div>
          <button type="button" aria-label="Fermer" onClick={onClose} className="border border-slate-300 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-900"><X className="size-5" /></button>
        </div>
        <div className="space-y-4 p-4 sm:p-6">
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm font-medium text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100">{isCashierAnalysis ? "Vérifiez cette synthèse avec les données de caisse avant de l’utiliser." : "Validation médicale obligatoire. L’IA aide à synthétiser, elle ne remplace pas le médecin."}</div>
          {state.loading ? <div className="border border-border p-10 text-center text-sm font-bold text-muted-foreground dark:border-slate-800 dark:text-slate-300"><Loader2 className="mx-auto mb-3 size-6 animate-spin text-blue-700" />Analyse IA en cours...</div> : result?.error ? <div className="border border-red-200 bg-red-50 p-4 text-sm font-black text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{result.error}</div> : (
            <div className="grid gap-4">
              {patientProfile && <AiResultBlock title="Informations du dossier" value={patientProfile} fallback="" />}
              <AiResultBlock title={result?.summary?.source === "DASHBOARD" ? "Récapitulatif des chiffres de caisse" : "Synthèse métier"} value={summaryText} fallback="La synthèse n’est pas disponible pour ce dossier." />
              {!isCashierAnalysis && <AiResultBlock title="Alertes et risques" value={riskText} fallback={isPatientProfile ? "La fiche patient seule ne permet pas d’évaluer les risques cliniques." : "Aucune évaluation des risques disponible."} />}
              {!isCashierAnalysis && <AiResultBlock title="Aide au codage" value={codingText} fallback="Aucune suggestion de code disponible." />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function aiSummaryText(value: any) {
  return [value?.data?.summary, value?.summary, value?.data?.clinicalSynthesis, value?.data?.sections, value].map(aiText).find(Boolean) ?? "";
}

function aiRiskText(value: any) {
  const alerts = Array.isArray(value?.alerts) ? value.alerts.map((alert: any) => aiText(alert?.message)).filter(Boolean) : [];
  return [aiText(value?.decision), ...alerts].filter(Boolean).join("\n");
}

function aiCodingText(value: any) {
  const codes = Array.isArray(value?.data?.codes) ? value.data.codes.map((code: any) =>
    [aiText(code?.system), aiText(code?.code), aiText(code?.label)].filter(Boolean).join(" · "),
  ).filter(Boolean) : [];
  return codes.join("\n") || aiText(value?.decision);
}

function AiResultBlock({ title, value, fallback }: { title: string; value: string; fallback: string }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <p className={`mt-2 whitespace-pre-wrap break-words text-sm leading-6 ${value ? "text-foreground" : "text-muted-foreground"}`}>{value || fallback}</p>
    </section>
  );
}

function aiText(value: unknown): string {
  if (Array.isArray(value)) return value.map(aiText).filter(Boolean).join("\n");
  if (typeof value !== "string") return "";
  if (/module doclyn\s*:|contexte métier nettoyé|["'](?:requestedBy|organizationId|medicalRecordNumber|createdAt|firstName)["']\s*:|^\s*[{[]/i.test(value)) return "";

  return value
    .replace(/<\/(?:p|div|li|tr)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
function MissingPricingDialog({ state, posting, locale, onChange, onClose, onSubmit }: { state: MissingPricingState; posting: boolean; locale: string; onChange: (state: MissingPricingState) => void; onClose: () => void; onSubmit: () => void }) {
  const updateRow = (index: number, patch: Partial<MissingPricingRow>) => onChange({ ...state, rows: state.rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row) });
  const total = state.rows.reduce((sum, row) => sum + Number(row.unitPrice || 0) * Math.max(1, Number(row.count || 1)), 0);

  return (
    <div className="fixed inset-0 z-[90] bg-slate-950/50">
      <div className="ml-auto h-full w-full max-w-4xl overflow-y-auto border-l border-slate-300 bg-card">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-border bg-card px-4 py-4 sm:px-7 sm:py-5">
          <div className="flex items-center gap-4">
            <span className="flex size-12 items-center justify-center bg-blue-700 text-white"><BadgeDollarSign className="size-6" /></span>
            <div>
              <h2 className="text-2xl font-black text-slate-950">Compléter les tarifs manquants</h2>
              <p className="mt-1 text-sm font-semibold text-muted-foreground">Renseignez directement le prix de chaque prestation puis relancez la facture.</p>
            </div>
          </div>
          <button onClick={onClose} className="border border-slate-300 p-2 text-slate-600 hover:bg-slate-50"><X className="size-5" /></button>
        </div>

        <div className="space-y-5 p-7">
          <div className="grid gap-4 border border-border bg-muted/55 p-4 md:grid-cols-2">
            <label className="block">
              <span className="mb-2 block text-xs font-black uppercase tracking-wide text-muted-foreground">Devise</span>
              <Select value={state.currency} onValueChange={(selection) => onChange({ ...state, currency: selection })} className="rounded-md w-full border border-border bg-card px-3 py-3 text-sm font-black outline-none focus:border-blue-700">
                <SelectOption value="" disabled>Sélectionner</SelectOption>
                {["CDF", "USD", "EUR"].map((currency) => <SelectOption key={currency} value={currency}>{currency}</SelectOption>)}
              </Select>
            </label>
            <label className="block">
              <span className="mb-2 block text-xs font-black uppercase tracking-wide text-muted-foreground">Valable à partir du</span>
              <input type="date" value={state.validFrom} onChange={(event) => onChange({ ...state, validFrom: event.target.value })} className="rounded-md w-full border border-border bg-card px-3 py-3 text-sm font-black outline-none focus:border-blue-700" />
            </label>
          </div>

          <div className="overflow-hidden border border-border bg-card">
            <div className="grid grid-cols-[minmax(220px,1.4fr)_90px_150px_150px] gap-3 border-b border-border bg-card px-4 py-3 text-[11px] font-black uppercase tracking-wide text-muted-foreground">
              <span>Prestation</span><span>Qté</span><span>Prix patient</span><span>Prix assurance</span>
            </div>
            <div className="divide-y divide-slate-100">
              {state.rows.map((row, index) => (
                <div key={row.serviceCode} className="grid grid-cols-[minmax(220px,1.4fr)_90px_150px_150px] gap-3 p-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="bg-slate-950 px-2 py-1 text-[11px] font-black text-white">{row.serviceCode}</span>
                      <span className="text-sm font-black text-slate-950">{cleanMissingDescription(row.description, row.serviceCode)}</span>
                    </div>
                    <p className="mt-2 text-xs font-semibold text-muted-foreground">{row.serviceCode === "BED_NIGHT" ? "Prix d’une nuit. La quantité correspond au nombre de nuits." : "Prix unitaire appliqué à chaque ligne détectée."}</p>
                  </div>
                  <div className="flex h-12 items-center border border-border bg-muted/55 px-3 text-sm font-black text-slate-700">{row.count}</div>
                  <input type="number" min="0" step="0.01" value={row.unitPrice} onChange={(event) => updateRow(index, { unitPrice: event.target.value })} placeholder="ex. 25" className="rounded-md h-12 border border-border bg-muted/55 px-3 text-sm font-black outline-none focus:border-blue-700 focus:bg-white" />
                  <input type="number" min="0" step="0.01" value={row.insurancePrice} onChange={(event) => updateRow(index, { insurancePrice: event.target.value })} placeholder="Optionnel" className="rounded-md h-12 border border-border bg-muted/55 px-3 text-sm font-black outline-none focus:border-blue-700 focus:bg-white" />
                </div>
              ))}
            </div>
            <div className="flex justify-end border-t border-border bg-muted/55 px-4 py-3 text-sm font-black text-slate-900">
              Total estimé: {total.toLocaleString(locale === "en" ? "en-US" : "fr-FR", { maximumFractionDigits: 2 })} {state.currency}
            </div>
          </div>

          <div className="flex justify-end gap-3 border-t border-border pt-5">
            <button onClick={onClose} className="h-11 rounded-lg border border-input bg-card px-5 text-sm font-black text-slate-800 hover:bg-slate-50">Annuler</button>
            <button disabled={posting} onClick={onSubmit} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
              {posting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              Créer les tarifs et facturer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function EmployeeBadgeDialog({ row, onClose }: { row: any; onClose: () => void }) {
  const [primaryColor, setPrimaryColor] = useState("#0f4c9f");
  const [accentColor, setAccentColor] = useState("#0ea5c6");
  const fullName = employeeFullName(row);
  const [showPhoto, setShowPhoto] = useState(true);
  const photo = showPhoto ? employeePhotoUrl(row) : "";
  const [codes, setCodes] = useState<{ qrCode: string; barcode: string } | null>(null);
  const [codesError, setCodesError] = useState("");
  const [codeRetry, setCodeRetry] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    setCodes(null);
    setCodesError("");
    api.get(`/hr/employees/${row.id}/badge-codes`, { signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setCodes(data); })
      .catch((error) => { if (!request.signal.aborted) setCodesError(readError(error)); });
    return () => request.abort();
  }, [row.id, codeRetry]);

  const printBadge = () => {
    if (!codes) return;
    const html = employeeBadgeHtml(row, { primaryColor, accentColor }, currentTenantPrintBrand().name, codes, photo);
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
    const doc = frame.contentDocument || frame.contentWindow?.document;
    if (!doc) return;
    doc.open();
    doc.write(html);
    doc.close();
    frame.onload = () => {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      window.setTimeout(() => document.body.contains(frame) && document.body.removeChild(frame), 1500);
    };
  };

  return (
    <div className="fixed inset-0 z-[90] bg-slate-950/50">
      <div className="ml-auto h-full w-full max-w-5xl overflow-y-auto border-l border-slate-300 bg-card">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-border bg-card px-4 py-4 sm:px-7 sm:py-5">
          <div>
            <h2 className="text-2xl font-black text-slate-950">Badge employé</h2>
            <p className="mt-1 text-sm font-semibold text-muted-foreground">{fullName} · {row.employeeNumber || row.badgeNumber || "Matricule non renseigné"}</p>
          </div>
          <button onClick={onClose} className="border border-slate-300 p-2 text-slate-600 hover:bg-slate-50"><X className="size-5" /></button>
        </div>

        <div className="grid gap-6 p-7 lg:grid-cols-[1fr_320px]">
          <div className="grid gap-5 md:grid-cols-2">
            <BadgePreviewSide row={row} primaryColor={primaryColor} accentColor={accentColor} side="front" photo={photo} codeImage={codes?.barcode} />
            <BadgePreviewSide row={row} primaryColor={primaryColor} accentColor={accentColor} side="back" photo={photo} codeImage={codes?.qrCode} />
          </div>
          <aside className="h-fit border border-border bg-muted/55 p-5">
            {employeePhotoUrl(row) && <label className="mb-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={showPhoto} onChange={(event) => setShowPhoto(event.target.checked)} />Afficher la photo du dossier</label>}
            <h3 className="text-lg font-black text-slate-950">Couleurs d’impression</h3>
            <p className="mt-1 text-sm font-semibold text-muted-foreground">Adaptez le badge à la charte du service ou de l’hôpital.</p>
            <div className="mt-5 grid gap-4">
              <label className="grid gap-2">
                <span className="text-xs font-black uppercase text-muted-foreground">Couleur principale</span>
                <div className="flex items-center gap-3">
                  <input type="color" value={primaryColor} onChange={(event) => setPrimaryColor(event.target.value)} className="rounded-md h-12 w-16 border border-slate-300 bg-card p-1" />
                  <input value={primaryColor} onChange={(event) => setPrimaryColor(event.target.value)} className="rounded-md h-12 flex-1 border border-slate-300 bg-card px-3 text-sm font-black outline-none focus:border-blue-700" />
                </div>
              </label>
              <label className="grid gap-2">
                <span className="text-xs font-black uppercase text-muted-foreground">Couleur accent</span>
                <div className="flex items-center gap-3">
                  <input type="color" value={accentColor} onChange={(event) => setAccentColor(event.target.value)} className="rounded-md h-12 w-16 border border-slate-300 bg-card p-1" />
                  <input value={accentColor} onChange={(event) => setAccentColor(event.target.value)} className="rounded-md h-12 flex-1 border border-slate-300 bg-card px-3 text-sm font-black outline-none focus:border-blue-700" />
                </div>
              </label>
              <div className="grid grid-cols-4 gap-2">
                {["#0f4c9f", "#1d4ed8", "#0f766e", "#7c3aed", "#be123c", "#111827", "#ea580c", "#0891b2"].map((color) => (
                  <button key={color} type="button" onClick={() => setPrimaryColor(color)} className="h-10 border border-border" style={{ background: color }} title={color} />
                ))}
              </div>
              {codesError && <div role="alert" className="text-sm text-destructive">{codesError} <button type="button" className="underline" onClick={() => setCodeRetry((value) => value + 1)}>Réessayer</button></div>}
              <button onClick={printBadge} disabled={!codes} className="mt-2 inline-flex h-12 items-center justify-center gap-2 bg-blue-700 px-5 text-sm font-black text-white hover:bg-blue-800 disabled:opacity-50">
                <Printer className="size-4" />
                Imprimer en recto-verso
              </button>
              <p className="text-xs font-bold leading-5 text-muted-foreground">Le fichier place le recto et le verso au même emplacement. Activez l’option recto-verso dans la fenêtre d’impression.</p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

function BadgePreviewSide({ row, primaryColor, accentColor, side, photo, codeImage }: { row: any; primaryColor: string; accentColor: string; side: "front" | "back"; photo: string; codeImage?: string }) {
  const fullName = employeeFullName(row);
  const initials = fullName.split(/\s+/).map((part: string) => part[0]).join("").slice(0, 2).toUpperCase();
  return (
    <div className="mx-auto aspect-[54/86] w-full max-w-[310px] overflow-hidden border border-border bg-card shadow-xl" style={{ ["--badge-primary" as any]: primaryColor, ["--badge-accent" as any]: accentColor }}>
      {side === "front" ? (
        <div className="relative flex h-full flex-col gap-2 bg-white p-[7%] text-slate-950" style={{ borderTop: `6px solid ${primaryColor}` }}>
          <div className="flex shrink-0 justify-center">
            <div className="grid size-16 place-items-center overflow-hidden rounded-full border-2 bg-slate-100 text-lg font-semibold text-slate-700 sm:size-20" style={{ borderColor: accentColor }}>
              {photo ? <img src={photo} alt={fullName} className="h-full w-full object-cover" /> : initials}
            </div>
          </div>
          <div className="min-w-0 text-center">
            <p className="break-words text-sm font-semibold leading-tight [overflow-wrap:anywhere] sm:text-base">{fullName}</p>
            <p className="mt-1 text-xs font-black uppercase" style={{ color: primaryColor }}>{row.position || row.department || "Personnel hospitalier"}</p>
          </div>
          <div className="min-w-0 space-y-1 border-t border-slate-200 pt-2 text-[10px] [overflow-wrap:anywhere] sm:text-xs">
            <p>ID : {row.employeeNumber || row.badgeNumber || "-"}</p>
            <p>Tél : {row.phone || "-"}</p>
            <p>Email : {row.email || "-"}</p>
          </div>
          <div className="mt-auto h-9 shrink-0 bg-white">
            {codeImage && <img src={codeImage} alt="Code-barres du badge" className="h-full w-full object-contain" />}
          </div>
        </div>
      ) : (
        <div className="flex h-full flex-col gap-2 bg-white p-[7%] text-slate-950" style={{ borderTop: `6px solid ${accentColor}` }}>
          <div className="relative z-10 text-right">
            <p className="text-xl font-black">{currentTenantPrintBrand().name}</p>
            <p className="text-[10px] font-black uppercase text-muted-foreground">Personnel hospitalier</p>
          </div>
          <div className="mt-1">
            <p className="text-sm font-black uppercase text-muted-foreground">Conditions</p>
            <ul className="mt-2 grid gap-1.5 text-[10px] leading-snug text-slate-600 sm:text-xs">
              <li>Badge personnel obligatoire dans les zones hospitalières.</li>
              <li>En cas de perte, informer immédiatement l’administration.</li>
              <li>Ce badge reste propriété de l’établissement.</li>
            </ul>
          </div>
          <div className="grid gap-1 text-[10px] font-medium text-slate-700 sm:text-xs">
            <p>Date d’émission: {new Date().toLocaleDateString("fr-FR")}</p>
            <p>Expiration: {badgeExpiryDate()}</p>
          </div>
          <div className="mt-auto flex shrink-0 items-center gap-3 border-t border-slate-300 pt-2 text-[10px] font-semibold">{codeImage && <img src={codeImage} alt="QR code du badge" className="size-14 shrink-0 bg-white object-contain" />}Signature autorisée</div>
        </div>
      )}
    </div>
  );
}

function employeeBadgeHtml(row: any, theme: { primaryColor: string; accentColor: string }, hospital: string, codes: { qrCode: string; barcode: string }, photo: string) {
  const fullName = employeeFullName(row);
  const initials = fullName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  const primary = safeColor(theme.primaryColor, "#0f4c9f");
  const accent = safeColor(theme.accentColor, "#0ea5c6");
  const issued = new Date().toLocaleDateString("fr-FR");
  const expires = badgeExpiryDate();
  return `<!doctype html><html><head><meta charset="utf-8" /><title>Badge ${escapeHtml(fullName)}</title><style>
    @page{size:A4;margin:0}
    *{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;background:#fff;color:#0f172a}
    .print-page{width:210mm;height:297mm;display:grid;place-items:center;break-after:page;page-break-after:always}
    .print-page:last-child{break-after:auto;page-break-after:auto}
    .badge{width:54mm;height:86mm;overflow:hidden;position:relative;background:#fff;border:1px solid #d8dee9;box-shadow:0 8px 24px rgba(15,23,42,.16);page-break-inside:avoid}
    .front{padding:5mm;color:#fff;background:linear-gradient(145deg,${primary} 0 58%,${accent} 58% 76%,#fff 76%)}
    .ring{position:absolute;left:-14mm;top:9mm;width:42mm;height:42mm;border-radius:999px;border:5mm solid rgba(255,255,255,.96)}
    .photo{position:relative;z-index:2;margin:8mm auto 0;width:28mm;height:28mm;border-radius:999px;border:2.4mm solid #fff;background:#e2e8f0;display:grid;place-items:center;overflow:hidden;color:#334155;font-weight:900;font-size:18pt}
    .photo img{width:100%;height:100%;object-fit:cover}
    .name{position:relative;z-index:2;margin-top:5mm;background:rgba(255,255,255,.96);color:#06143d;text-align:center;padding:3mm}
    .name strong{display:block;font-size:13pt;line-height:1.05;text-transform:uppercase}.name span{display:block;margin-top:1mm;color:${primary};font-size:7pt;font-weight:900;text-transform:uppercase}
    .infos{position:relative;z-index:2;margin-top:6mm;font-size:7pt;line-height:1.8;font-weight:700}
    .barcode{position:absolute;left:5mm;right:5mm;bottom:5mm;height:9mm;background:#fff}.barcode img{width:100%;height:100%;object-fit:contain}.qr{position:absolute;left:6mm;bottom:5mm;width:15mm;height:15mm;background:#fff}.back .terms{margin-top:12mm}.back .dates{margin-top:5mm}.back .sign{position:absolute;left:23mm;right:6mm;bottom:8mm;margin:0}
    .back{padding:6mm}.corner-a{position:absolute;left:0;top:0;width:23mm;height:23mm;background:${accent};clip-path:polygon(0 0,100% 0,0 100%)}.corner-b{position:absolute;right:0;bottom:0;width:28mm;height:28mm;background:${primary};clip-path:polygon(100% 0,100% 100%,0 100%)}
    .brand{position:relative;z-index:2;text-align:right}.brand strong{font-size:14pt}.brand span{display:block;font-size:6pt;font-weight:900;text-transform:uppercase;color:#64748b}
    .terms{position:relative;z-index:2;margin-top:18mm}.terms h3{margin:0;font-size:8pt;text-transform:uppercase;color:#64748b}.terms ul{margin:4mm 0 0 0;padding:0;list-style:none;font-size:6.8pt;line-height:1.45;color:#475569}.terms li{margin-bottom:2.3mm}.dates{position:relative;z-index:2;margin-top:9mm;font-size:7pt;line-height:1.7;font-weight:700;color:#334155}.sign{position:relative;z-index:2;margin-top:9mm;padding-top:3mm;border-top:1px solid #cbd5e1;text-align:center;font-size:6.8pt}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.badge{box-shadow:none}}
    .front,.back{display:flex;flex-direction:column;gap:2mm;padding:4mm;background:#fff;color:#0f172a;border-top:2mm solid ${primary}}
    .back{border-top-color:${accent}}
    .ring,.corner-a,.corner-b{display:none}
    .photo{position:static;margin:0 auto;width:20mm;height:20mm;flex:none;overflow:hidden;border:1mm solid ${accent};font-size:13pt}
    .name{position:static;margin:0;padding:0;background:none;overflow-wrap:anywhere}
    .name strong{font-size:10pt;line-height:1.12;text-transform:none}.name span{font-size:6.6pt}
    .infos{position:static;margin:0;border-top:1px solid #d8dee9;padding-top:1.5mm;font-size:6.5pt;line-height:1.25;overflow-wrap:anywhere}
    .barcode{position:static;flex:none;margin-top:auto;height:10mm}
    .brand,.terms,.dates{position:static}
    .brand{text-align:left;overflow-wrap:anywhere}.brand strong{font-size:11pt}
    .back .terms,.back .dates{margin:0}
    .terms h3{font-size:7pt}.terms ul{margin-top:1.5mm;line-height:1.25}.terms li{margin-bottom:1mm}
    .dates{line-height:1.4}
    .scan-footer{margin-top:auto;display:flex;align-items:center;gap:2mm;flex:none;border-top:1px solid #d8dee9;padding-top:1.5mm}
    .qr{position:static;width:17mm;height:17mm;flex:none}
    .back .sign{position:static;border:0;padding:0;text-align:left}
  </style></head><body>
    <main class="print-page">
    <section class="badge front"><div class="ring"></div><div class="photo">${photo ? `<img src="${escapeAttr(photo)}" />` : escapeHtml(initials)}</div><div class="name"><strong>${escapeHtml(fullName)}</strong><span>${escapeHtml(row.position || row.department || "Personnel hospitalier")}</span></div><div class="infos"><div>ID : ${escapeHtml(row.employeeNumber || row.badgeNumber || "-")}</div><div>Tél : ${escapeHtml(row.phone || "-")}</div><div>Email : ${escapeHtml(row.email || "-")}</div></div><div class="barcode"><img src="${escapeAttr(codes.barcode)}" alt="Code-barres"></div></section>
    </main>
    <main class="print-page">
    <section class="badge back"><div class="corner-a"></div><div class="corner-b"></div><div class="brand"><strong>${escapeHtml(hospital)}</strong><span>Personnel hospitalier</span></div><div class="terms"><h3>Conditions</h3><ul><li>Badge personnel obligatoire dans les zones hospitalières.</li><li>En cas de perte, informer immédiatement l’administration.</li><li>Ce badge reste propriété de l’établissement.</li></ul></div><div class="dates"><div>Date d’émission: ${escapeHtml(issued)}</div><div>Expiration: ${escapeHtml(expires)}</div></div><div class="scan-footer"><img class="qr" src="${escapeAttr(codes.qrCode)}" alt="QR code"><div class="sign">Signature autorisée</div></div></section>
    </main>
  </body></html>`;
}

function employeeFullName(row: any): string {
  return String([row?.firstName, row?.lastName].filter(Boolean).join(" ").trim() || row?.employeeName || row?.fullName || "Employé");
}

function employeePhotoUrl(row: any) {
  const value = row?.photoUrl || row?.photo || row?.imageUrl || row?.avatarUrl;
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return attachmentUrl(value);
  return "";
}

function badgeExpiryDate() {
  const date = new Date();
  date.setFullYear(date.getFullYear() + 3);
  return date.toLocaleDateString("fr-FR");
}

function safeColor(value: string, fallback: string) {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || "")) ? value : fallback;
}

function escapeAttr(value: any) {
  return escapeHtml(value).replace(/`/g, "&#96;");
}

async function buildReferenceLabels(keys: string[], rows: any[]) {
  const maps: Record<string, Record<string, string>> = {};
  const referenceKeys = [...new Set(keys.filter((key) => hospitalReferences[key] && rows.some((row) => row?.[key])))];
  await Promise.all(referenceKeys.map(async (key) => {
    const reference = hospitalReferences[key];
    if (!reference) return;
    try {
      const response = await api.get(reference.endpoint, { params: { limit: 100 } });
      maps[key] = Object.fromEntries(normalizeRows(response.data).map((row) => {
        const valueKey = reference.valueKey ?? "id";
        const id = String(row[valueKey] ?? row.id ?? "");
        return [id, referenceRowLabel(row, reference.labelKeys)];
      }).filter(([id, label]) => id && label));
    } catch {
      maps[key] = {};
    }
  }));
  return maps;
}

function buildMissingPricingState(services: any[], operationForm: Record<string, any>): MissingPricingState {
  const rows = normalizeRows(services).map((service) => ({
    serviceCode: String(service.serviceCode ?? "").trim().toUpperCase(),
    description: String(service.description ?? service.serviceCode ?? ""),
    count: Math.max(1, Number(service.count ?? 1)),
    unitPrice: "",
    insurancePrice: "",
  })).filter((service) => service.serviceCode);
  const validFrom = String(operationForm.from ?? "").slice(0, 10) || new Date().toISOString().slice(0, 10);
  return {
    name: `Tarifs manquants ${new Date().toISOString().slice(0, 10)}`,
    currency: "",
    validFrom,
    rows,
  };
}

async function ensurePricingServices(rows: MissingPricingRow[]) {
  const response = await api.get("/pricing/services", { params: { limit: 100 } });
  const existing = normalizeRows(response.data).map((service) => ({ id: String(service.id ?? ""), code: String(service.code ?? "").toUpperCase() }));
  const byCode = new Map(existing.filter((service) => service.id && service.code).map((service) => [service.code, service]));

  for (const row of rows) {
    if (byCode.has(row.serviceCode)) continue;
    const created = await api.post("/pricing/services", servicePayload(row));
    const service = { id: String(created.data?.id ?? ""), code: row.serviceCode };
    if (service.id) byCode.set(row.serviceCode, service);
  }

  return Array.from(byCode.values());
}

function servicePayload(row: MissingPricingRow) {
  const code = row.serviceCode;
  const isNight = code === "BED_NIGHT";
  const isConsultation = code.startsWith("CON") || code.includes("CONSULT");
  const isEmergency = code.startsWith("TRI") || code.includes("EMERGENCY");
  return {
    code,
    name: cleanMissingDescription(row.description, code),
    category: isNight ? "HOSPITALISATION" : isConsultation ? "CONSULTATION" : isEmergency ? "URGENCE" : "AUTRE",
    unit: isNight ? "NIGHT" : "ACT",
    sourceModule: isNight ? "admissions" : isConsultation ? "consultations" : isEmergency ? "emergency" : "billing",
    sourceEvent: code,
  };
}

function cleanMissingDescription(description: string, code: string) {
  const cleaned = String(description || "").replace(/^Tarif manquant:\s*/i, "").trim();
  if (!cleaned || cleaned === code) {
    if (code === "BED_NIGHT") return "Nuit d’hospitalisation";
    if (code === "CON-001") return "Consultation générale";
    if (code === "TRI-002") return "Triage / traitement";
  }
  return cleaned || code;
}

type OfflineDraftValue = string | number | boolean | string[];
type OfflineDraft = { key: string; id: string; fields: Record<string, OfflineDraftValue> };
type MedicationScanTarget = { userId: string; id: string; version: number };
type OfflineDraftTarget = { userId: string; key: string };

function getDesktopDraftBridge() {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { doclynDesktop?: {
    openPacsSignatureReview?(input: { userId: string; studyId: string; id: string }): Promise<{
      study: { id: string; version: number; finalReport: string | null; signatureStatus: string };
      draft: { id: string; finalReport: string };
    } | null>;
    readRejectedPacsReport?(input: { userId: string; studyId: string; version: number }): Promise<{ id: string; finalReport: string } | null>;
    clearRejectedPacsReport?(input: { userId: string; studyId: string; id: string }): Promise<void>;
    queuePacsSignature?(input: { userId: string; id: string; version: number; report: string; previousId?: string }): Promise<boolean>;
    readBloodTransfusionDraft?(input: { userId: string; id: string; version: number }): Promise<{ bagNumber: string; savedAt: number; administeredAt?: string; nextStatus: "ISSUED" | "ADMINISTERED" } | null>;
    clearBloodTransfusionDraft?(input: { userId: string; id: string; version: number }): Promise<void>;
    queueBloodCancellation?(input: { userId: string; id: string; version: number; reason: string }): Promise<boolean>;
    saveMedicationScan?(input: MedicationScanTarget & { form: Record<string, unknown> }): Promise<boolean>;
    readMedicationScan?(input: MedicationScanTarget): Promise<Record<string, string> | null>;
    clearMedicationScan?(input: MedicationScanTarget): Promise<void>;
    queueNursingTask?(input: { userId: string; id: string; details: Record<string, unknown> }): Promise<boolean>;
    queueNursingHandover?(input: { userId: string; handover: Record<string, unknown>; retryId?: string }): Promise<boolean>;
    queueNursingNote?(input: { userId: string; note: Record<string, unknown> }): Promise<boolean>;
    queueBooking?(input: { userId: string; booking: Record<string, unknown>; draftId?: string }): Promise<void>;
    registerPatient?(input: { userId: string; patient: Record<string, unknown>; draftId?: string }): Promise<void>;
    saveDraft(input: OfflineDraftTarget & { previousDraftId?: string; title: string; fields: Record<string, OfflineDraftValue>; preserveExisting?: boolean }): Promise<OfflineDraft>;
    readDraft(input: OfflineDraftTarget): Promise<OfflineDraft | null>;
    removeDraft(input: OfflineDraftTarget & { id: string }): Promise<void>;
  } }).doclynDesktop;
}

function isOfflineDraftField(field: { name: string; type?: string; autoGenerated?: boolean }) {
  return !field.autoGenerated && !/password|secret|token|credential|pin/i.test(field.name)
    && (!field.type || ["text", "number", "date", "datetime", "select", "multiselect", "textarea", "richtext", "checkbox", "color"].includes(field.type));
}

type OfflineTablePage = { columns: string[]; rows: string[][]; page: number; savedAt: number };
type OfflineTableRequest = { userId: string; key: string; pageSize: number; filters: [string, string, string, string] };

type OfflineTableDownload = {
  automatic?: boolean;
  userId: string;
  key: string;
  title: string;
  columns: string[];
  rows: string[][];
  page: number;
  pageSize: number;
  filters: [string, string, string, string];
};

function getDesktopTableBridge() {
  if (typeof window === "undefined") return undefined;
  const desktop = (window as Window & {
    doclynDesktop?: {
      saveTable: (input: OfflineTableDownload) => Promise<void>;
      readTable?: (input: OfflineTableRequest) => Promise<OfflineTablePage[]>;
      connectionStatus?: () => Promise<{ online: boolean }>;
    };
  }).doclynDesktop;
  return desktop?.saveTable ? desktop : undefined;
}

function displayCell(row: any, key: string, referenceLabels: Record<string, Record<string, string>>, locale = "fr") {
  if (key === "hasExamImage") return row[key] === true ? "Image disponible" : row[key] === false ? "Aucune image jointe" : "Disponibilité inconnue";
  if (row?.providerId && row?.invoiceId && "policyNumber" in row) {
    const value = row[key];
    if (key === "status" && typeof value === "string") return hospitalValueLabel(value, locale);
    if (key === "amount" && value != null && Number.isFinite(Number(value))) {
      return [Number(value).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), row.currency].filter(Boolean).join(" ");
    }
    if (key === "errorCode" && !value) return row.status === "REJECTED" ? "Code non renseigné" : "Sans rejet";
    if (["patientName", "medicalRecordNumber", "providerName", "invoiceNumber", "policyNumber"].includes(key) && (!value || value === "NON_RENSEIGNE")) return "Non renseigné";
  }
  if (key === "status" && row?.bloodRequestId && row?.bloodProductId && Object.prototype.hasOwnProperty.call(row, "administeredAt") && locale !== "en") {
    if (row.status === "ORDERED") return "Poche réservée";
    if (row.status === "ISSUED") return "Poche délivrée";
    return hospitalValueLabel(String(row.status ?? ""), locale);
  }
  if (["heartRate", "respiratoryRate", "spo2"].includes(key) && row?.measurements?.[key] != null) {
    return formatValue(row.measurements[key]);
  }
  if (key === "specialty") return findHospitalModule(String(row.specialty)).title;
  if (key === "enabled" && typeof row?.enabled === "boolean") return row.enabled ? "Activée" : "Désactivée";
  if (key === "weekday" && Number.isInteger(Number(row?.weekday))) {
    const day = Number(row.weekday);
    if (day >= 1 && day <= 7) {
      return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, day)));
    }
  }
  if (key === "id") return recordReference(row);
  if (key === "status" && row?.chargeCount !== undefined) return billingQueueStatusLabel(row?.status);
  if (key === "status" && row?.invoiceNumber) return row?.refundReference ? "Remboursée" : invoiceStatusLabel(row?.status);
  if (key === "billingState") return emergencyBillingLabel(row?.billingState);
  if (key === "alertStatus" && row?.alertStatus === "NON_INTERPRETE") return "Sans plage de référence applicable";
  if (key === "services") return cleanServicesText(String(row?.services ?? ""));
  if (key === "patientId" && row?.patientName) return [row.patientName, row.medicalRecordNumber].filter(Boolean).join(" · ");
  if (key === "practitionerId" && row?.practitionerName) return row.practitionerName;
  if (key === "prescriberId" && row?.prescriberName) return row.prescriberName;
  if (key === "attendingPractitionerId" && row?.attendingPractitionerName) return row.attendingPractitionerName;
  const value = row?.[key];
  if (typeof value === "boolean" || (key === "active" && (value === "true" || value === "false"))) {
    return hospitalBooleanLabel(value === true || value === "true", key, locale);
  }
  if (key === "cashDate" && typeof value === "string") return value;
  if (key === "sourceBreakdown" && Array.isArray(value) && value.length) {
    return value.map(({ sourceType, amount, payments }) => {
      const source = sourceType === "HOPITAL" ? "Hôpital" : sourceType === "PHARMACIE" ? "Pharmacie" : sourceType;
      return `${source} · ${amount} ${row.currency} · ${payments} paiement${payments === 1 ? "" : "s"}`;
    }).join(" / ");
  }
  if (key === "roles" && Array.isArray(value)) return value.map((role) => hospitalValueLabel(String(role?.name ?? role), locale)).join(", ");
  if (key === "result" && row?.bloodProductId && row?.bloodRequestId && typeof value === "string") return hospitalValueLabel(value, locale);
  if (typeof value === "string" && /(?:status|gender|role|type|method|priority|source|state|category|unit|sourceModule|sourceEvent|modality|bodyPart)$/i.test(key)) {
    const label = hospitalValueLabel(value, locale);
    if (label !== value) return label;
  }
  if (key === "percentiles") return whoDecisionText(value);
  const mapped = value !== undefined && value !== null ? referenceLabels[key]?.[String(value)] : undefined;
  if (mapped) return mapped;
  const readableSibling = readableSiblingValue(row, key);
  if (readableSibling) return formatValue(readableSibling);
  if (isUuid(value)) return "Référence interne";
  return formatValue(value);
}

function TableCellValue({ row, columnKey, referenceLabels, locale }: { row: any; columnKey: string; referenceLabels: Record<string, Record<string, string>>; locale: string }) {
  const value = row?.[columnKey];
  if (typeof value === "string" && (isStatusField(columnKey) || (columnKey === "result" && row?.bloodProductId && row?.bloodRequestId))) {
    return <StatusIndicator value={value}>{safeCellText(displayCell(row, columnKey, referenceLabels, locale))}</StatusIndicator>;
  }
  const url = (isPhotoDetailKey(columnKey) || isImageAttachment(value) || isImageUrl(value)) ? attachmentUrl(value) || (typeof value === "string" ? value : "") : "";
  if (url) {
    const name = [row?.firstName, row?.lastName].filter(Boolean).join(" ").trim() || row?.patientName || row?.employeeName || "Photo";
    return (
      <div className="flex items-center gap-3">
        <img src={url} alt={name} className="size-12 shrink-0 rounded-full border border-border bg-slate-100 object-cover dark:border-slate-700 dark:bg-slate-900" />
        <span className="sr-only">{name}</span>
      </div>
    );
  }
  return <span className="block whitespace-normal break-words">{safeCellText(displayCell(row, columnKey, referenceLabels, locale))}</span>;
}

function invoiceStatusLabel(value: any) {
  const status = String(value ?? "").toUpperCase();
  if (status === "ISSUED") return "À encaisser";
  if (status === "PAID") return "Payée";
  if (status === "PARTIALLY_PAID" || status === "PARTIAL") return "Partiellement payée";
  if (status === "VOID" || status === "CANCELLED") return "Annulée";
  return formatValue(value);
}

function billingQueueStatusLabel(value: any) {
  const status = String(value ?? "").toUpperCase();
  if (["READY_TO_INVOICE", "PRET_A_FACTURER", "PRÊT_À_FACTURER"].includes(status)) return "Prêt à facturer";
  if (["MISSING_PRICE", "UNPRICED", "TARIF_MANQUANT"].includes(status)) return "Tarif à configurer";
  return formatValue(value);
}

function cleanServicesText(value: string) {
  return value
    .split(",")
    .map((item) => item.trim().replace(/^Tarif manquant:\s*/i, ""))
    .filter(Boolean)
    .join(", ") || "-";
}

function recordReference(row: any) {
  const keys = ["displayReference", "invoiceNumber", "medicalRecordNumber", "employeeNumber", "badgeNumber", "orderNumber", "ticketNumber", "entryNumber", "contractNumber", "runNumber", "code", "sku", "batchNumber", "donorNumber", "bagNumber", "barcode", "name", "title", "chiefComplaint", "procedure", "status"];
  const value = keys.map((key) => row?.[key]).find((item) => item !== undefined && item !== null && item !== "");
  if (value) return formatValue(value);
  const id = String(row?.id ?? "").replace(/-/g, "").slice(0, 8).toUpperCase();
  return id ? `REF-${new Date().getFullYear()}-${id}` : "Référence interne";
}

function referenceRowLabel(row: Record<string, any>, keys: string[]) {
  const label = relationLabel(row, keys);
  return label === "Référence sans nom" || isUuid(label) ? recordReference(row) : label;
}

function safeCellText(value: any) {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  return formatValue(value);
}

function whoDecisionText(value: any) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return formatValue(value);
  const summary = value.whoSummary;
  const alerts = Array.isArray(value.whoAlerts) ? value.whoAlerts : [];
  const who = value.who && typeof value.who === "object" ? value.who : null;
  const indicators = who?.indicators && typeof who.indicators === "object" ? Object.values(who.indicators as Record<string, any>) : [];
  const severity = String(summary?.severity ?? (alerts.some((alert: any) => alert?.severity === "CRITICAL") ? "CRITICAL" : alerts.some((alert: any) => alert?.severity === "WARNING") ? "WARNING" : indicators.length ? "NORMAL" : "")).toUpperCase();
  const label = severity === "CRITICAL" ? "Critique" : severity === "WARNING" ? "À surveiller" : severity === "NORMAL" ? "Normal" : "Décision non calculée";
  const decision = summary?.decision || (severity === "CRITICAL" ? "Alerte critique OMS: évaluation médicale urgente recommandée." : severity === "WARNING" ? "Surveillance OMS: contrôle clinique recommandé." : severity === "NORMAL" ? "Croissance compatible avec les standards OMS." : "Saisissez une mesure complète et chargez le référentiel OMS.");
  const zScores = indicators.slice(0, 3).map((indicator: any) => `${indicator.label}: Z ${Number(indicator.zScore) >= 0 ? "+" : ""}${indicator.zScore}`).join(" · ");
  return [label, decision, zScores].filter(Boolean).join(" · ");
}


function PacsViewerLink({ value }: { value: unknown }) {
  let href: string | undefined;
  if (typeof value === "string" && value) {
    try {
      const url = new URL(value);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) href = url.href;
    } catch { /* An invalid viewer URL cannot be opened. */ }
  }
  return (
    <section className="mx-4 mt-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-4 sm:mx-7">
      <h3 className="text-sm font-semibold">Images de l’étude</h3>
      {href ? <Button size="sm" variant="outline" asChild>
        <a href={href} target="_blank" rel="noopener noreferrer">Ouvrir dans le PACS</a>
      </Button> : <p className="text-sm text-muted-foreground">Aucun lien de visualisation PACS disponible.</p>}
    </section>
  );
}

function RecordDetailsDrawer({ title, row, columns, referenceLabels, actions, onClose }: { title: string; row: any; columns: { key: string; label: string }[]; referenceLabels: Record<string, Record<string, string>>; actions?: ReactNode; onClose: () => void }) {
  const labels = new Map(columns.map((column) => [column.key, column.label]));
  const keys = Array.from(new Set([
    ...columns.map((column) => column.key).filter((key) => !isTechnicalDetailKey(key)),
    ...Object.keys(row ?? {}).filter((key) => !isTechnicalDetailKey(key)),
  ])).filter((key) => !isTechnicalDetailKey(key));

  return (
    <div className="fixed inset-0 z-[80] bg-slate-950/40">
      <div className="ml-auto h-full w-full max-w-4xl overflow-y-auto border-l border-slate-300 bg-card">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-border bg-card px-4 py-4 sm:px-7 sm:py-5">
          <div>
            <h2 className="text-2xl font-black text-slate-950">Détails</h2>
            <p className="mt-1 text-sm font-semibold text-muted-foreground">{title} · {recordReference(row)}</p>
          </div>
          <button onClick={onClose} className="border border-slate-300 p-2 text-slate-600 hover:bg-slate-50"><X className="size-5" /></button>
        </div>

        {actions}
        <div className="grid gap-4 p-7 md:grid-cols-2">
          {keys.map((key) => {
            const value = key in row ? row[key] : undefined;
            if (value === undefined || value === null || value === "") return null;
            return (
              <section key={key} className={detailWide(value) ? "md:col-span-2" : ""}>
                <p className="mb-2 text-xs font-black uppercase tracking-wide text-muted-foreground">{labels.get(key) ?? detailLabel(key)}</p>
                <DetailValue value={displayDetailValue(row, key, referenceLabels)} fieldKey={key} />
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function DetailValue({ value, fieldKey = "" }: { value: any; fieldKey?: string }) {
  if (fieldKey === "odontogram" && value && typeof value === "object") {
    return Object.keys(value).length ? <OdontogramSummary chart={value} /> : <p className="text-sm text-muted-foreground">Aucun constat enregistré.</p>;
  }
  if (typeof value === "string" && isStatusField(fieldKey)) return <StatusIndicator value={value}>{hospitalValueLabel(value)}</StatusIndicator>;
  if (Array.isArray(value) && value.every((item) => item && typeof item === "object" && !Array.isArray(item))) {
    const columns = Array.from(new Set(value.flatMap((item) => Object.keys(item).filter((key) => !isTechnicalDetailKey(key))))).slice(0, 6);
    return (
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <ResizableTable storageKey="record-detail" className="w-full min-w-[640px] text-left text-sm">
          <thead><tr>{columns.map((column) => <th key={column}>{detailLabel(column)}</th>)}</tr></thead>
          <tbody>{value.map((item, index) => <tr key={index}>{columns.map((column) => <td key={column} className="font-medium">{formatDetailCell(item[column])}</td>)}</tr>)}</tbody>
        </ResizableTable>
      </div>
    );
  }
  if (isImageUrl(value)) return <ImageAttachmentDetail url={String(value)} label="Photo" />;
  if (isImageAttachment(value)) return <ImageAttachmentDetail url={attachmentUrl(value)} label={String(value.fileName || value.originalFilename || "Photo")} />;
  if (isVisualDocumentUrl(value, fieldKey)) return <DocumentUrlDetail url={String(value)} label={documentUrlLabel(fieldKey)} />;
  if (isFileAttachment(value)) return <FileAttachmentDetail file={value} />;
  if (value && typeof value === "object" && typeof value.content === "string") return <div className="min-h-16 border border-border bg-muted/55 p-4 text-sm font-semibold leading-6 text-slate-800" dangerouslySetInnerHTML={{ __html: value.content }} />;
  if (value && typeof value === "object") return <div className="min-h-16 border border-border bg-muted/55 p-4 text-sm font-semibold leading-6 text-slate-800">{objectDetailText(value)}</div>;
  return <div className="min-h-12 border border-border bg-muted/55 px-4 py-3 text-sm font-semibold leading-6 text-slate-800">{formatValue(value)}</div>;
}

function DocumentUrlDetail({ url, label }: { url: string; label: string }) {
  const isPdf = /\.pdf(\?|#|$)/i.test(url) || url.includes("/raw/upload/");
  return (
    <div className="grid gap-3 border border-border bg-muted/55 p-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-black text-slate-900">{label}</p>
          <p className="mt-1 text-xs font-semibold text-muted-foreground">{isPdf ? "PDF / diplôme" : "Document attaché"}</p>
        </div>
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-2 border border-blue-700 bg-blue-700 px-3 py-2 text-xs font-black text-white hover:bg-blue-800"><FileText className="size-4" />Visualiser</a>
      </div>
      {isPdf ? <iframe src={url} title={label} className="h-80 w-full border border-border bg-card" /> : null}
    </div>
  );
}

function ImageAttachmentDetail({ url, label }: { url: string; label: string }) {
  return (
    <div className="flex items-center gap-4 border border-border bg-muted/55 p-4">
      <img src={url} alt={label} className="h-32 w-32 border border-border bg-card object-cover" />
      <div className="min-w-0">
        <p className="text-sm font-black text-slate-900">{label}</p>
        <a href={url} target="_blank" rel="noreferrer" className="mt-3 inline-flex border border-blue-700 bg-blue-700 px-3 py-2 text-xs font-black text-white hover:bg-blue-800">Ouvrir la photo</a>
      </div>
    </div>
  );
}

function FileAttachmentDetail({ file }: { file: Record<string, any> }) {
  const url = attachmentUrl(file);
  const fileName = String(file.fileName || file.originalFilename || "Document médical");
  const contentType = String(file.contentType || file.mimeType || "Document");
  return (
    <div className="flex min-h-20 items-center justify-between gap-4 border border-border bg-muted/55 p-4">
      <div className="min-w-0">
        <p className="truncate text-sm font-black text-slate-900">{fileName}</p>
        <p className="mt-1 text-xs font-semibold text-muted-foreground">{cleanContentType(contentType)} · {formatFileSize(file.size)}</p>
      </div>
      {url ? <a href={url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-2 border border-blue-700 bg-blue-700 px-3 py-2 text-xs font-black text-white hover:bg-blue-800"><FileText className="size-4" />Ouvrir</a> : null}
    </div>
  );
}

function isFileAttachment(value: any) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && (value.url || value.secureUrl) && (value.fileName || value.contentType || value.provider === "cloudinary"));
}

function attachmentUrl(value: any) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value !== "object" || Array.isArray(value)) return "";
  return String(value.url || value.secureUrl || value.secure_url || "");
}

function isImageAttachment(value: any) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const contentType = String(value.contentType || value.mimeType || "");
  return Boolean(attachmentUrl(value) && (contentType.startsWith("image/") || isImageUrl(attachmentUrl(value))));
}

function isImageUrl(value: any) {
  const text = String(value || "");
  return /^https?:\/\//i.test(text) && /\.(png|jpe?g|webp|gif|avif)(\?|#|$)/i.test(text);
}

function isVisualDocumentUrl(value: any, key: string) {
  const text = String(value || "");
  if (!/^https?:\/\//i.test(text)) return false;
  const normalized = key.toLowerCase();
  return normalized.includes("url") || normalized.includes("document") || normalized.includes("file") || /\.pdf(\?|#|$)/i.test(text);
}

function documentUrlLabel(key: string) {
  const normalized = key.toLowerCase();
  if (normalized.includes("dipl") || normalized.includes("credential") || normalized.includes("documenturl")) return "Diplôme / justificatif";
  if (normalized.includes("photo")) return "Photo";
  return "Document attaché";
}

function cleanContentType(value: string) {
  if (value === "application/pdf") return "PDF";
  if (value.startsWith("image/")) return "Image";
  return value || "Document";
}

function formatFileSize(value: any) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "taille non renseignée";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} Mo`;
}

const hiddenDetailKeys = new Set([
  "workflowProgress",
  "workflowSteps",
  "statusHistory",
  "linkedEncounters",
  "linkedDocuments",
  "hasExamImage",
  "canCancelReservation",
  "prepaid",
  "canVoidTransfusionInvoice",
  "canRefundTransfusionInvoice",
  "id",
  "organizationId",
  "organization_id",
  "deletedAt",
  "deleted_at",
  "passwordHash",
  "password_hash",
  "refreshTokenHash",
  "refresh_token_hash",
  "chargeId",
  "charge_id",
  "chargeIds",
  "charge_ids",
  "sampleChargeIds",
  "sample_charge_ids",
  "invoiceId",
  "invoice_id",
]);

function isTechnicalDetailKey(key: string) {
  return hiddenDetailKeys.has(key) || isTechnicalKey(key);
}

function displayDetailValue(row: any, key: string, referenceLabels: Record<string, Record<string, string>>) {
  const value = row?.[key];
  if (isPhotoDetailKey(key) || isImageAttachment(value) || isImageUrl(value) || isVisualDocumentUrl(value, key)) return value;
  const cell = displayCell(row, key, referenceLabels);
  if (cell !== "-" && cell !== formatValue(value)) return cell;
  if (isUuid(value)) return "Référence interne";
  if (Array.isArray(value) && value.every((item) => isUuid(item))) return `${value.length} référence${value.length > 1 ? "s" : ""} interne${value.length > 1 ? "s" : ""}`;
  return value;
}

function isPhotoDetailKey(key: string) {
  const normalized = key.toLowerCase();
  return normalized.includes("photo") || normalized.includes("image") || normalized === "avatarurl";
}

function objectDetailText(value: Record<string, any>) {
  if (isFileAttachment(value)) return [value.fileName || "Document médical", cleanContentType(String(value.contentType || "")), formatFileSize(value.size)].filter(Boolean).join(" · ");
  if (typeof value.content === "string") return value.content.replace(/<[^>]+>/g, "").trim() || "-";
  const text = Object.entries(value)
    .filter(([key, item]) => key !== "format" && !isTechnicalDetailKey(key) && item !== null && item !== undefined && item !== "")
    .map(([key, item]) => `${detailLabel(key)}: ${formatDetailCell(item)}`)
    .join(" · ");
  return text || "-";
}

function formatDetailCell(value: any) {
  if (isUuid(value)) return "-";
  if (Array.isArray(value) && value.every((item) => isUuid(item))) return `${value.length} référence${value.length > 1 ? "s" : ""} interne${value.length > 1 ? "s" : ""}`;
  return formatValue(value);
}

function readableSiblingValue(row: any, key: string) {
  const base = key.replace(/(_id|Id|Ids|_ids)$/g, "");
  const candidates = [
    `${base}Name`,
    `${base}_name`,
    `${base}Label`,
    `${base}_label`,
    `${base}Code`,
    `${base}_code`,
    key.replace(/Id$/, "Name"),
    key.replace(/_id$/, "_name"),
  ];
  return candidates.map((candidate) => row?.[candidate]).find((value) => value !== undefined && value !== null && value !== "" && !isUuid(value));
}

function referenceKeysForRows(columnKeys: string[], rows: any[]) {
  return Array.from(new Set([
    ...columnKeys,
    ...rows.flatMap((row) => Object.keys(row ?? {}).filter((key) => hospitalReferences[key] && row?.[key])),
  ]));
}

function detailWide(value: any) {
  return Array.isArray(value) || (value && typeof value === "object") || String(value ?? "").length > 80;
}

function detailLabel(key: string) {
  return key.replace(/_/g, " ").replace(/([A-Z])/g, " $1").replace(/^./, (value) => value.toUpperCase());
}

function getModuleActions(endpoint: string): OperationAction[] {
  if (endpoint.includes("dashboard") || endpoint.startsWith("/reports/")) return [{ kind: "resource-ai", label: "Analyser avec IA", icon: BrainCircuit }];
  if (endpoint === "/billing/invoices") return [
    { kind: "generate-invoice", label: "Générer facture", icon: FileText },
  ];
  if (endpoint === "/inventory/items") return [{ kind: "stock-movement", label: "Mouvement stock", icon: Database }];
  return [];
}

function getRowActions(endpoint: string, row: any): OperationAction[] {
  if (endpoint === "/hr/employees") return [{ kind: "print-employee-badge", label: "Imprimer badge", icon: IdCard }];
  if (endpoint === "/billing/invoices") {
    const invoiceActions: OperationAction[] = [];
    if (canPayInvoice(row)) invoiceActions.push({ kind: "pay-invoice", label: "Encaisser", icon: CreditCard });
    if (row.canRefundTransfusionInvoice === true) invoiceActions.push({ kind: "refund-transfusion-invoice", label: "Rembourser en espèces", icon: Receipt });
    if (row.canVoidTransfusionInvoice === true) invoiceActions.push({ kind: "void-transfusion-invoice", label: "Annuler la facture de transfusion", icon: X });
    return invoiceActions;
  }
  if (endpoint === "/pharmacy/sales" && canPayPharmacySale(row)) return [{ kind: "pay-invoice", label: "Encaisser", icon: CreditCard }];
  const actions: OperationAction[] = [];
  if (endpoint.startsWith("/pricing/service-requests") && String(row?.category ?? "").toUpperCase() === "CONSULTATION" && String(row?.paymentStatus ?? "").toUpperCase() === "PAID" && String(row?.serviceStatus ?? "").toUpperCase() !== "STARTED") actions.push({ kind: "start-service-consultation", label: "Commencer la consultation", icon: CheckCircle2 });
  if (endpoint === "/patients") actions.push({ kind: "request-patient-service", label: "Demande de service / paiement", icon: Receipt });
  if (endpoint === "/procurement/orders" && row?.status === "SENT") {
    actions.push({ kind: "receive-purchase-order", label: "Réceptionner", icon: Receipt });
    if (Array.isArray(row.items) && row.items.some((line: { receivedQuantity?: number }) => Number(line.receivedQuantity ?? 0) > 0)) return actions;
  }
  if (endpoint === "/billing/invoices/route" && !["MISSING_PRICE", "UNPRICED", "TARIF_MANQUANT"].includes(String(row?.status ?? "").toUpperCase())) actions.push({ kind: "generate-invoice", label: "Créer la facture", icon: Receipt });
  if (endpoint === "/backups" && String(row?.status ?? "").toUpperCase() === "COMPLETED") actions.push({ kind: "download-backup", label: "Télécharger", icon: Download });
  if (row?.patientId && endpoint !== "/patients") actions.push({ kind: "patient-record", label: "Dossier patient", icon: UserRound });
  if (endpoint === "/pharmacy/dispensations" && row?.patientId && canBillDispensation(row)) actions.push({ kind: "generate-invoice", label: "Facturer / encaisser", icon: Receipt });
  if (endpoint === "/insurance/rejections" && ["REJECTED", "REJETEE"].includes(row?.status)) {
    actions.push(
      { kind: "recycle-claim", label: "Préparer une nouvelle télétransmission", icon: RefreshCcw },
      { kind: "transfer-claim-to-patient", label: "Transférer la part au patient", icon: Receipt },
    );
  }
  if (endpoint === "/diagnostics/critical-alerts" && !row?.acknowledgedAt) {
    actions.push({ kind: "ack-diagnostic-alert", label: "Acquitter l’alerte", icon: CheckCircle2 });
  }
  if (endpoint === "/diagnostics/imaging-studies" && ["DRAFT", "PRELIMINARY"].includes(row?.signatureStatus)) {
    actions.push({ kind: "sign-imaging-study", label: "Signer le compte rendu", icon: CheckCircle2 });
  }
  if (endpoint === "/laboratory/results" && !row?.validatedAt) actions.push({ kind: "validate-lab", label: "Valider résultat", icon: CheckCircle2 });
  if (["/patients", "/prescriptions", "/pharmacy/sales", "/billing/invoices", "/pediatrics/growth", "/logistics/items", "/logistics/inventories", "/logistics/requests", "/logistics/lines", "/logistics/movements"].includes(endpoint)) actions.push({ kind: "resource-ai", label: aiActionTitle(endpoint, ""), icon: BrainCircuit });
  if (endpoint === "/consultations") actions.push({ kind: "consultation-ai", label: "Assistant IA", icon: BrainCircuit });
  if (endpoint === "/consultations" && row?.status === "OPEN") actions.push({ kind: "request-exams", label: "Demander examens", icon: FileText });
  if (endpoint === "/consultations" && row?.status === "OPEN") actions.push({ kind: "complete-consultation", label: "Terminer consultation", icon: CheckCircle2 });
  if (endpoint === "/maternity/pregnancy-records" && String(row?.status ?? "").toUpperCase() === "ACTIVE") {
    if (!row?.surgerySlotId && !row?.surgery_slot_id) actions.push({ kind: "send-to-surgery", label: "Envoyer au bloc", icon: Activity });
    actions.push({ kind: "confirm-birth", label: "Confirmer naissance", icon: Baby });
  }
  if (endpoint === "/surgery/slots" && !["COMPLETED", "CANCELLED"].includes(String(row?.status ?? "").toUpperCase())) actions.push({ kind: "surgery-status", label: "Statut salle", icon: Activity });
  if (endpoint === "/surgery/slots" && !["COMPLETED", "CANCELLED"].includes(String(row?.status ?? "").toUpperCase())) actions.push({ kind: "validate-material-count", label: "Valider comptage", icon: CheckCircle2 });
  if (endpoint === "/surgery/checklists") actions.push({ kind: "validate-oms-step", label: "Valider OMS", icon: CheckCircle2 });
  if (endpoint === "/nursing/medications" && String(row?.status ?? "").toUpperCase() === "SCHEDULED") actions.push({ kind: "administer-medication", label: "Administrer", icon: Smartphone });
  if (endpoint === "/nursing/tasks" && !["DONE", "FAIT", "MISSED", "CANCELLED", "ANNULE"].includes(String(row?.status ?? "").toUpperCase())) actions.push({ kind: "complete-nursing-task", label: "Clôturer soin", icon: CheckCircle2 });
  if (endpoint === "/users" && row?.email && row.active && row.mustChangePassword && row.organizationId) actions.push({ kind: "resend-user-invitation", label: "Renvoyer invitation", icon: Send });
  if (endpoint === "/admissions" && row?.status === "ADMITTED" && String(row?.paymentStatus ?? "").toUpperCase() === "PAID") {
    actions.push({ kind: "discharge", label: "Établir le bon de sortie", icon: FileText });
  }
  if ((endpoint === "/reception/check-in" || endpoint === "/reception/walk-in-ticket") && String(row?.status ?? "").toUpperCase() === "IN_PROGRESS") actions.push({ kind: "close-queue", label: "Clôturer le passage", icon: CheckCircle2 });
  const status = endpoint === "/blood-bank/crossmatches" ? row?.result : row?.status;
  if (endpoint === "/blood-bank/transfusions" && row?.bloodRequestId) {
    const label = status === "ORDERED" && row.billingStatus === "PAYE" ? "Confirmer la délivrance"
      : status === "ISSUED" && row.billingStatus === "PAYE" ? "Confirmer l’administration"
      : status === "ADMINISTERED" ? "Signaler une réaction" : "";
    if (label) actions.push({ kind: "change-status", label, icon: CheckCircle2 });
    if (status === "ORDERED") actions.push({ kind: "cancel-transfusion-reservation", label: "Annuler la réservation", icon: X });
  }

  if (status && !["/nursing/medications", "/nursing/tasks", "/blood-bank/transfusions"].includes(endpoint) && nextStatuses(endpoint, status).length) {
    actions.push({ kind: "change-status", label: endpoint === "/blood-bank/crossmatches" ? "Saisir le résultat" : "Changer le statut", icon: CheckCircle2 });
  }
  return actions;
}

function aiActionTitle(endpoint: string, fallback: string) {
  if (endpoint === "/patients") return "Résumé IA patient";
  if (endpoint === "/prescriptions") return "Vérifier IA";
  if (endpoint === "/pharmacy/sales") return "Analyse IA vente";
  if (endpoint === "/billing/invoices") return "Analyse IA facture";
  if (endpoint === "/billing/cashier-dashboard") return "Analyse de la régie de recettes";
  if (endpoint === "/pediatrics/growth") return "Lecture IA OMS";
  if (endpoint.startsWith("/logistics/")) return "Analyse IA logistique";
  if (endpoint.includes("dashboard") || endpoint.startsWith("/reports/")) return "Analyse IA dashboard";
  return fallback || "Assistant IA";
}

function canPayInvoice(row: any) {
  const status = String(row?.status ?? "").toUpperCase();
  return ["ISSUED", "PARTIALLY_PAID", "PARTIAL"].includes(status) && invoiceBalance(row) > 0;
}

function canBillDispensation(row: any) {
  const status = String(row?.invoiceStatus ?? row?.paymentStatus ?? "").toUpperCase();
  if (["PAID", "PAYÉ", "PAYEE", "PAYÉE"].includes(status)) return false;
  if (row?.invoiceId && moneyNumber(row?.balanceDue ?? row?.balance_due) <= 0) return false;
  return true;
}

function canPayPharmacySale(row: any) {
  const status = String(row?.status ?? "").toUpperCase();
  if (["PAID", "VOID", "CANCELLED"].includes(status)) return false;
  return invoiceBalance(row) > 0;
}

function autoPaymentReference(method: string) {
  const prefix = String(method || "PAY").replace(/[^A-Z0-9]/gi, "").slice(0, 4).toUpperCase() || "PAY";
  return `${prefix}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Date.now().toString().slice(-6)}`;
}

function canRunOperation(kind: OperationKind, canCreate: boolean, canUpdate: boolean, canPrint: boolean, canValidate: boolean, canUseBillingActions: boolean) {
  if (kind === "validate-lab") return canValidate;
  if (kind === "consultation-ai" || kind === "resource-ai") return true;
  if (kind === "print-invoice") return canPrint;
  if (kind === "print-employee-badge") return canPrint;
  if (kind === "download-backup") return true;
  if (kind === "void-transfusion-invoice" || kind === "refund-transfusion-invoice") return canUpdate;
  if (kind === "preview-invoice" || kind === "generate-invoice" || kind === "pay-invoice") return canUseBillingActions;
  if (kind === "stock-movement") return canCreate;
  if (kind === "patient-record") return true;
  if (kind === "close-queue") return true;
  if (kind === "confirm-birth") return canUpdate;
  if (kind === "send-to-surgery") return canUpdate;
  if (kind === "surgery-status" || kind === "validate-material-count") return canUpdate;
  return canUpdate;
}

function handlePrimaryView(endpoint: string, row: any, router: ReturnType<typeof useRouter>, locale: string) {
  if (endpoint === "/patients" && row?.id) router.push(`/${locale}/hospital/patients/${row.id}`);
}

function buildAttendanceRegister(events: any[], employees: any[]) {
  const employeesById = new Map(employees.map((employee) => [String(employee.id), employee]));
  const groups = new Map<string, any>();

  for (const event of events) {
    const employeeId = String(event.employeeId ?? event.employee?.id ?? "");
    if (!employeeId) continue;
    const eventDate = new Date(event.eventAt ?? event.createdAt);
    if (Number.isNaN(eventDate.getTime())) continue;
    const day = eventDate.toISOString().slice(0, 10);
    const key = `${employeeId}:${day}`;
    const employee = employeesById.get(employeeId) ?? event.employee ?? {};
    const fullName = [employee.firstName, employee.lastName].filter(Boolean).join(" ") || event.fullName || employee.employeeNumber || employeeId;
    const current = groups.get(key) ?? {
      id: employee.employeeNumber || employee.badgeNumber || employeeId,
      employeeId,
      fullName,
      day,
      checkInAt: null as Date | null,
      checkOutAt: null as Date | null,
    };

    if (event.type === "CHECK_IN" || event.type === "LATE") {
      if (!current.checkInAt || eventDate.getTime() < current.checkInAt.getTime()) current.checkInAt = eventDate;
    }
    if (event.type === "CHECK_OUT" || event.type === "EARLY_DEPARTURE") {
      if (!current.checkOutAt || eventDate.getTime() > current.checkOutAt.getTime()) current.checkOutAt = eventDate;
    }
    groups.set(key, current);
  }

  return Array.from(groups.values())
    .sort((a, b) => `${b.day}${b.fullName}`.localeCompare(`${a.day}${a.fullName}`))
    .map((row) => ({
      id: row.id,
      fullName: row.fullName,
      checkIn: formatAttendanceTime(row.checkInAt),
      checkOut: formatAttendanceTime(row.checkOutAt),
      workedDuration: formatWorkedDuration(row.checkInAt, row.checkOutAt),
    }));
}

function formatAttendanceTime(value?: Date | null) {
  if (!value) return "-";
  return value.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function formatWorkedDuration(checkIn?: Date | null, checkOut?: Date | null) {
  if (!checkIn || !checkOut) return "-";
  const minutes = Math.max(0, Math.round((checkOut.getTime() - checkIn.getTime()) / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return `${hours} h ${String(rest).padStart(2, "0")} min`;
}

function parseDownloadFileName(disposition: string) {
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) return decodeURIComponent(utf8Match[1].replace(/"/g, ""));
  const match = disposition.match(/filename="?([^";]+)"?/i);
  return match?.[1] ? match[1].trim() : "";
}

async function downloadBackupFile(id: string, fallbackFileName?: string) {
  const response = await api.get(`/backups/${id}/download`, { responseType: "blob" });
  const disposition = String(response.headers?.["content-disposition"] || "");
  const fileName = parseDownloadFileName(disposition) || fallbackFileName || `sauvegarde-${id}.sql`;
  const blob = response.data instanceof Blob ? response.data : new Blob([response.data], { type: "application/sql" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function waitForBackupCompletion(id: string) {
  if (!id) throw new Error("Sauvegarde non créée.");
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, attempt ? 2000 : 800));
    const response = await api.get("/backups", { params: { page: 1, limit: 50 } });
    const rows = Array.isArray(response.data?.data) ? response.data.data : [];
    const row = rows.find((item: any) => item.id === id);
    if (row?.status === "COMPLETED") return row;
    if (row?.status === "FAILED") throw new Error("La sauvegarde a échoué. Veuillez réessayer.");
  }
  throw new Error("La sauvegarde prend trop de temps. Réessayez dans quelques secondes.");
}

async function readDownloadError(error: any) {
  const response = error?.response;
  if (!(response?.data instanceof Blob)) return readError(error);
  const data: unknown = await response.data.text().then(JSON.parse).catch(() => undefined);
  return readError({ response: { status: response.status, data } });
}
