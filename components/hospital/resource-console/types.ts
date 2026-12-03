export type OperationKind =
  | "preview-invoice"
  | "generate-invoice"
  | "close-cash-session"
  | "pay-invoice"
  | "recycle-claim"
  | "transfer-claim-to-patient"
  | "ack-diagnostic-alert"
  | "sign-imaging-study"
  | "validate-lab"
  | "discharge"
  | "stock-movement"
  | "receive-purchase-order"
  | "complete-consultation"
  | "confirm-birth"
  | "send-to-surgery"
  | "surgery-status"
  | "validate-material-count"
  | "validate-oms-step"
  | "administer-medication"
  | "complete-nursing-task"
  | "consultation-ai"
  | "resource-ai"
  | "resend-user-invitation"
  | "change-status"
  | "close-queue"
  | "print-invoice"
  | "download-backup"
  | "print-employee-badge"
  | "patient-record";

export type OperationState = { kind: OperationKind; row?: any; endpoint?: string };

export type OperationAction = { kind: OperationKind; label: string; icon: any };
