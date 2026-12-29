const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('doclynOffline', {
    registerPatient: (patient, draftId) => ipcRenderer.invoke('doclyn-offline:registerPatient', patient, draftId),
    readRegistrationDraft: () => ipcRenderer.invoke('doclyn-offline:readRegistrationDraft'),
    requestService: (input) => ipcRenderer.invoke('doclyn-offline:requestService', input),
    bookAppointment: (booking) => ipcRenderer.invoke('doclyn-offline:bookAppointment', booking),
    recoverBooking: (id) => ipcRenderer.invoke('doclyn-offline:recoverBooking', id),
    recoverRegistration: (id) => ipcRenderer.invoke('doclyn-offline:recoverRegistration', id),
    table: (key) => ipcRenderer.invoke('doclyn-offline:table', key),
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
    readPatient: (input) => ipcRenderer.invoke('doclyn-portal:read-patient', input),
    readTable: (input) => ipcRenderer.invoke('doclyn-portal:read-table', input),
    saveTable: (input) => ipcRenderer.invoke('doclyn-portal:save-table', input),
    connectionStatus: () => ipcRenderer.invoke('doclyn-portal:status'),
    openOfflineWorkspace: () => ipcRenderer.invoke('doclyn-portal:offline'),
  });
}
