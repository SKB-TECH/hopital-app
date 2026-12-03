export type PatientRecordSectionKey = "summary" | "appointments" | "prescriptions" | "consultations" | "admissions" | "lab" | "imaging" | "documents" | "billing";

export type PatientRecordData = Record<string, any>;
