import type { OperationKind } from "./types";

export function operationTitle(kind: OperationKind) {
  return ({
    "preview-invoice": "Aperçu de facture",
    "generate-invoice": "Générer une facture",
    "close-cash-session": "Clôturer la session de caisse",
    "void-transfusion-invoice": "Annuler la facture de transfusion",
    "pay-invoice": "Encaissement",
    "recycle-claim": "Préparer une nouvelle télétransmission",
    "transfer-claim-to-patient": "Transférer la part au patient",
    "ack-diagnostic-alert": "Acquitter l’alerte critique",
    "sign-imaging-study": "Signer le compte rendu d’imagerie",
    "validate-lab": "Validation laboratoire",
    discharge: "Sortie hospitalisation",
    "stock-movement": "Mouvement de stock",
    "complete-consultation": "Terminer la consultation",
    "request-exams": "Demander des examens",
    "confirm-birth": "Confirmer la naissance",
    "send-to-surgery": "Envoyer au bloc",
    "surgery-status": "Statut salle de bloc",
    "validate-material-count": "Valider le comptage",
    "validate-oms-step": "Valider checklist OMS",
    "administer-medication": "Administrer le médicament",
    "complete-nursing-task": "Clôturer le soin",
    "resend-user-invitation": "Renvoyer l’invitation",
    "cancel-transfusion-reservation": "Annuler la réservation",
    "change-status": "Changer le statut",
    "print-invoice": "Impression",
    "patient-record": "Dossier patient",
    "request-patient-service": "Créer une demande de service",
    "start-service-consultation": "Commencer la consultation",
  } as Record<OperationKind, string>)[kind];
}
