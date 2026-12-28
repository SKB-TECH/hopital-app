export type PatientRecordSectionKey = "contacts" | "summary" | "appointments" | "prescriptions" | "consultations" | "admissions" | "lab" | "imaging" | "documents" | "billing" | "specialties";

export type PatientRecordData = Record<string, any>;
