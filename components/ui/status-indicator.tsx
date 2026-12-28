import type { ReactNode } from "react";

const green = new Set("COMPATIBLE ELIGIBLE ADMINISTERED TRANSFERRED PAID PAYE PAYEE CLEARED REGLE REGLEE APPROVED VALIDATED VALIDE VALIDEE SIGNED SIGNE CONFIRMED CONFIRME COMPLETED COMPLETE COMPLETED_BY_DOCTOR TERMINE TERMINEE DONE FAIT ACTIVE ACTIF AVAILABLE DISPONIBLE FREE LIBRE OPERATIONAL OPERATIONNEL STARTED STARTED_SERVICE ADMITTED DISCHARGED DELIVERED RESOLVED SUCCESS SUCCESSFUL".split(" "));
const orange = new Set("READY_FOR_TRANSMISSION SUBMITTED WAITING EN_ATTENTE EN_ATTENTE_PAIEMENT PENDING A_FAIRE PLANNED PLANIFIE SCHEDULED ORDERED DEMANDE REQUESTED IN_PROGRESS EN_COURS IN_REVIEW A_VALIDER ISSUED EMIS A_ENCAISSER TO_INVOICE A_FACTURER READY_TO_INVOICE PRET_A_FACTURER PARTIAL PARTIALLY_PAID PARTIELLEMENT_PAYE PARTIELLEMENT_PAYEE RESERVED RESERVE OCCUPIED OCCUPE CLEANING NETTOYAGE MAINTENANCE DRAFT BROUILLON OPEN OUVERT PROCESSING PENDING_PAYMENT".split(" "));
const red = new Set("INCOMPATIBLE DECEASED REACTION DISCARDED EXPIRED ERROR FAILED ECHEC BLOCKED BLOQUE CANCELLED CANCELED ANNULE ANNULEE VOID REJECTED REJETE REFUSED REFUSE CRITICAL CRITIQUE UNPAID NON_PAYE IMPAYE UNPRICED MISSING_PRICE TARIF_MANQUANT TARIF_A_CONFIGURER A_REGULARISER MISSED NO_SHOW UNAVAILABLE INDISPONIBLE INACTIVE INACTIF DEFECTIVE DEFECTUEUX SUSPENDED SUSPENDU".split(" "));

const tones = {
  green: "text-emerald-700 dark:text-emerald-300",
  orange: "text-amber-800 dark:text-amber-300",
  red: "text-red-700 dark:text-red-300",
};

export function isStatusField(key: string) {
  return /(?:status|state|statut)$/i.test(key);
}

export function StatusIndicator({ value, children }: { value: unknown; children?: ReactNode }) {
  const code = String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  const tone = green.has(code) ? "green" : orange.has(code) ? "orange" : red.has(code) ? "red" : null;
  const label = children ?? (String(value ?? "") || "—");
  if (!tone) return <>{label}</>;
  return <span className={`inline-flex max-w-full items-baseline gap-2 font-semibold ${tones[tone]}`}>
    <span className="size-1.5 shrink-0 self-center rounded-full bg-current" aria-hidden="true" />
    <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{label}</span>
  </span>;
}
