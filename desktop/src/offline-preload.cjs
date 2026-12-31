const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('doclynOffline', {
    registerPatient: (patient, draftId) => ipcRenderer.invoke('doclyn-offline:registerPatient', patient, draftId),
    readRegistrationDraft: () => ipcRenderer.invoke('doclyn-offline:readRegistrationDraft'),
    requestService: (input) => ipcRenderer.invoke('doclyn-offline:requestService', input),
    bookAppointment: (booking) => ipcRenderer.invoke('doclyn-offline:bookAppointment', booking),
    recoverBooking: (id) => ipcRenderer.invoke('doclyn-offline:recoverBooking', id),
    recoverRegistration: (id) => ipcRenderer.invoke('doclyn-offline:recoverRegistration', id),
    documentAttachment: (patientId, documentId) => ipcRenderer.invoke('doclyn-offline:documentAttachment', patientId, documentId),
    invoicePdf: (patientId, invoiceId) => ipcRenderer.invoke('doclyn-offline:invoicePdf', patientId, invoiceId),
    examImage: (patientId, orderId) => ipcRenderer.invoke('doclyn-offline:examImage', patientId, orderId),
    patientHistory: (patientId) => ipcRenderer.invoke('doclyn-offline:patientHistory', patientId),
    patientConsultations: (patientId) => ipcRenderer.invoke('doclyn-offline:patientConsultations', patientId),
    table: (key) => ipcRenderer.invoke('doclyn-offline:table', key),
    openConsultations: () => ipcRenderer.invoke('doclyn-offline:openConsultations'),
    openCashier: () => ipcRenderer.invoke('doclyn-offline:openCashier'),
    openPatients: () => ipcRenderer.invoke('doclyn-offline:openPatients'),
    openLists: () => ipcRenderer.invoke('doclyn-offline:openLists'),
    openPatient: (patientId) => ipcRenderer.invoke('doclyn-offline:openPatient', patientId),
    read: () => ipcRenderer.invoke('doclyn-offline:read'),
    addTask: (title) => ipcRenderer.invoke('doclyn-offline:add', title),
    addEvent: (input) => ipcRenderer.invoke('doclyn-offline:event', input),
    completeTask: (id) => ipcRenderer.invoke('doclyn-offline:complete', id),
    discardCompletion: (id) => ipcRenderer.invoke('doclyn-offline:discardCompletion', id),
    addMessage: (input) => ipcRenderer.invoke('doclyn-offline:message', input),
    discardMessage: (id) => ipcRenderer.invoke('doclyn-offline:discardMessage', id),
    markAlertRead: (id) => ipcRenderer.invoke('doclyn-offline:markAlertRead', id),
    addNote: (input) => ipcRenderer.invoke('doclyn-offline:note', input),
    retry: () => ipcRenderer.invoke('doclyn-offline:retry'),
  });
}

if (location.origin === 'https://doclyn.app' || location.origin === 'https://www.doclyn.app') {
  contextBridge.exposeInMainWorld('doclynDesktop', {
    registerPatient: (input) => ipcRenderer.invoke('doclyn-portal:register-patient', input),
    queueBooking: (input) => ipcRenderer.invoke('doclyn-portal:queue-booking', input),
    saveDraft: (input) => ipcRenderer.invoke('doclyn-portal:save-draft', input),
    readDraft: (input) => ipcRenderer.invoke('doclyn-portal:read-draft', input),
    removeDraft: (input) => ipcRenderer.invoke('doclyn-portal:remove-draft', input),
    readDocumentAttachment: (input) => ipcRenderer.invoke('doclyn-portal:read-document-attachment', input),
    readInvoicePdf: (input) => ipcRenderer.invoke('doclyn-portal:read-invoice-pdf', input),
    readExamImage: (input) => ipcRenderer.invoke('doclyn-portal:read-exam-image', input),
    readPatient: (input) => ipcRenderer.invoke('doclyn-portal:read-patient', input),
    readTable: (input) => ipcRenderer.invoke('doclyn-portal:read-table', input),
    saveTable: (input) => ipcRenderer.invoke('doclyn-portal:save-table', input),
    pendingConsultations: (userId) => ipcRenderer.invoke('doclyn-portal:pending-consultations', userId),
    pendingCashPayments: (userId) => ipcRenderer.invoke('doclyn-portal:pending-cash-payments', userId),
    connectionStatus: () => ipcRenderer.invoke('doclyn-portal:status'),
  });
}


if (location.protocol === 'http:' && location.hostname === '127.0.0.1'
    && /^\/(fr|en)\/desktop\/(?:lists|cashier|consultations|patients(?:\/[a-f0-9-]{36})?)$/i.test(location.pathname)) {
  contextBridge.exposeInMainWorld('doclynEmbedded', {
    validateImagingExam: (id) => ipcRenderer.invoke('doclyn-embedded:validate-imaging-exam', id),
    validateLabResult: (id) => ipcRenderer.invoke('doclyn-embedded:validate-lab-result', id),
    createSpecialtyEncounter: (input) => ipcRenderer.invoke('doclyn-embedded:create-specialty-encounter', input),
    changeSpecialtyStatus: (id, status) => ipcRenderer.invoke('doclyn-embedded:change-specialty-status', id, status),
    saveSpecialtyStep: (id, step, note) => ipcRenderer.invoke('doclyn-embedded:save-specialty-step', id, step, note),
    prepareAdmission: (input) => ipcRenderer.invoke('doclyn-embedded:prepare-admission', input),
    prepareAdmissionDischarge: (id, input) => ipcRenderer.invoke('doclyn-embedded:prepare-admission-discharge', id, input),
    collectLabSample: (id, type, barcode) => ipcRenderer.invoke('doclyn-embedded:collect-lab-sample', id, type, barcode),
    saveLabResult: (id, result) => ipcRenderer.invoke('doclyn-embedded:save-lab-result', id, result),
    attachPatientDocument: (title, type, data) => ipcRenderer.invoke('doclyn-embedded:attach-patient-document', title, type, data),
    attachImagingImage: (id, data) => ipcRenderer.invoke('doclyn-embedded:attach-imaging-image', id, data),
    saveImagingReport: (id, report) => ipcRenderer.invoke('doclyn-embedded:save-imaging-report', id, report),
    startExam: (id, section) => ipcRenderer.invoke('doclyn-embedded:start-exam', id, section),
    registerPatient: () => ipcRenderer.invoke('doclyn-embedded:register-patient'),
    consultationQueue: () => ipcRenderer.invoke('doclyn-embedded:consultation-queue'),
    startConsultation: (id, notes, exams) => ipcRenderer.invoke('doclyn-embedded:start-consultation', id, notes, exams),
    cashier: () => ipcRenderer.invoke('doclyn-embedded:cashier'),
    queueCashPayment: (id) => ipcRenderer.invoke('doclyn-embedded:queue-cash-payment', id),
    listPatients: () => ipcRenderer.invoke('doclyn-embedded:list-patients'),
    openPatient: (id) => ipcRenderer.invoke('doclyn-embedded:open-patient', id),
    readBloodRequests: () => ipcRenderer.invoke('doclyn-embedded:read-blood-requests'),
    readPacsSignatures: () => ipcRenderer.invoke('doclyn-embedded:read-pacs-signatures'),
    queuePacsSignature: (id, report, version) => ipcRenderer.invoke('doclyn-embedded:queue-pacs-signature', id, report, version),
    readBloodReservations: () => ipcRenderer.invoke('doclyn-embedded:read-blood-reservations'),
    queueBloodReservation: (requestId, bagId) => ipcRenderer.invoke('doclyn-embedded:queue-blood-reservation', requestId, bagId),
    queueBloodRequest: (id, input) => ipcRenderer.invoke('doclyn-embedded:queue-blood-request', id, input),
    readStock: () => ipcRenderer.invoke('doclyn-embedded:read-stock'),
    queueStockMovement: (input) => ipcRenderer.invoke('doclyn-embedded:queue-stock-movement', input),
    listTables: () => ipcRenderer.invoke('doclyn-embedded:list-tables'),
    readTable: (key) => ipcRenderer.invoke('doclyn-embedded:read-table', key),
    readPatient: () => ipcRenderer.invoke('doclyn-embedded:read-patient'),
    examImage: (id) => ipcRenderer.invoke('doclyn-embedded:exam-image', id),
    invoicePdf: (id) => ipcRenderer.invoke('doclyn-embedded:invoice-pdf', id),
    documentAttachment: (id) => ipcRenderer.invoke('doclyn-embedded:document-attachment', id),
    back: () => ipcRenderer.invoke('doclyn-embedded:back'),
  });
}
