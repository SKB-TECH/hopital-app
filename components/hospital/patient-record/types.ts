export type PatientRecordSectionKey = "contacts" | "summary" | "appointments" | "prescriptions" | "consultations" | "admissions" | "lab" | "imaging" | "documents" | "billing";

export type PatientRecordData = Record<string, any>;
