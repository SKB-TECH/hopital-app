import { app, BrowserWindow, dialog, Menu, net, ipcMain, safeStorage, utilityProcess } from 'electron';
import squirrelStartup from 'electron-squirrel-startup';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { join } from 'node:path';
import { createOfflineTasks } from './offline-tasks.js';
import { createLocalFrontend } from './local-frontend.js';
import { receptionTicketHtml } from './reception-ticket.js';

const portalUrl = 'https://doclyn.app/';
const portalOrigins = new Set(['https://doclyn.app', 'https://www.doclyn.app']);
const patientIdPattern = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const patientRoute = new RegExp(`^/([a-z]{2})/hospital/patients/(${patientIdPattern})/?$`, 'i');
const embeddedPatientRoute = new RegExp(`^/(fr|en)/desktop/patients/(${patientIdPattern})$`, 'i');
const patientIdFormat = new RegExp(`^${patientIdPattern}$`, 'i');
const disconnectedPage = fileURLToPath(new URL('./disconnected.html', import.meta.url));
const offlinePreload = fileURLToPath(new URL('./offline-preload.cjs', import.meta.url));
const windowsIcon = fileURLToPath(new URL('../assets/doclyn.ico', import.meta.url));
const webPreferences = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
};

function isPortal(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && portalOrigins.has(parsed.origin);
  } catch {
    return false;
  }
}

function isPortalBlob(url) {
  return url.startsWith('blob:') && isPortal(url.slice(5));
}

function isDocumentPreview(url) {
  return isPortalBlob(url) || (isPortal(url) && /\/pdf(?:[?#]|$)/i.test(url));
}

function securePortalWindow(window, navigate, isLocal = () => false) {
  const contents = window.webContents;
  const allowedNavigation = (url) => isPortal(url) || isLocal(url) || (!navigate && isPortalBlob(url));

  contents.on('will-navigate', (event) => {
    if (!allowedNavigation(event.url) || navigate?.(event.url) === false) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!allowedNavigation(event.url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isLocal(contents.getURL())) return { action: 'deny' };
    const preview = isDocumentPreview(url);
    if (!preview && url !== 'about:blank' && !isPortal(url)) return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...(preview ? { width: 1024, height: 780, backgroundColor: '#fff' } : {}),
        webPreferences: { ...webPreferences, plugins: preview },
      },
    };
  });
  contents.on('did-create-window', (child, { url }) => {
    securePortalWindow(child);
    if (!isPortalBlob(url) || !url.endsWith('#doclyn-report-preview')) return;
    const print = () => {
      if (child.isDestroyed() || !isPortalBlob(child.webContents.getURL())) return;
      child.webContents.print({ silent: false, printBackground: true }, (success, reason) => {
        if (!success && reason !== 'Print job canceled' && !child.isDestroyed()) {
          dialog.showErrorBox('Impression indisponible', 'Vérifiez que votre imprimante est disponible, puis réessayez.');
        }
      });
    };
    child.setMenu(Menu.buildFromTemplate([{
      label: 'Document',
      submenu: [{ label: 'Imprimer…', accelerator: 'CommandOrControl+P', click: print }, { role: 'close', label: 'Fermer' }],
    }]));
  });
}

async function printReceptionTicket(parent, ticket) {
  const printWindow = new BrowserWindow({ show: false, parent, webPreferences });
  try {
    await printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(receptionTicketHtml(ticket)));
    return await new Promise((resolve, reject) => {
      printWindow.webContents.print({ silent: false, printBackground: false }, (success, reason) => {
        if (success || reason === 'Print job canceled') resolve(success);
        else reject(new Error('Impression du ticket indisponible.'));
      });
    });
  } finally {
    if (!printWindow.isDestroyed()) printWindow.destroy();
  }
}

function createWindow() {
  const window = new BrowserWindow({
    title: 'Doclyn',
    ...(process.platform === 'win32' ? { icon: windowsIcon } : {}),
    width: 1440,
    height: 920,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#f4f6f8',
    autoHideMenuBar: false,
    webPreferences: { ...webPreferences, preload: offlinePreload },
  });
  const contents = window.webContents;
  const localFrontend = app.isPackaged ? createLocalFrontend({
    directory: join(process.resourcesPath, '.desktop-frontend'),
    fork: (entry, args, options) => utilityProcess.fork(entry, args, options),
    fetch: (url, options) => net.fetch(url, options),
    onExit: (origin) => {
      if (embeddedOrigin !== origin) return;
      const current = embeddedView(contents.getURL());
      embeddedOrigin = undefined;
      if (current) showDisconnected(current.patientId ?? null);
    },
  }) : null;
  let embeddedOrigin;
  let loadingEmbedded = false;
  let portalAvailable = true;
  let portalLoaded = false;
  let loadingOfflinePage = false;
  let lastPortalUrl = portalUrl;
  let opening = false;
  let checking = false;

  const offline = createOfflineTasks({
    file: join(app.getPath('userData'), 'offline-tasks.enc'),
    databaseFile: join(app.getPath('userData'), 'doclyn-offline.sqlite'),
    safeStorage,
    origin: new URL(portalUrl).origin,
    fetch: (url, options) => contents.session.fetch(url, options),
  });

  const cookies = contents.session.cookies;
  const onCookieChanged = (_event, cookie, cause, removed) => {
    if (cookie.name !== 'doclyn-session' || !removed || !['explicit', 'expired-overwrite'].includes(cause)
      || !['doclyn.app', 'www.doclyn.app'].includes((cookie.domain ?? '').replace(/^\./, ''))) return;
    try { offline.lock(); } catch { /* A locked OS store cannot be read offline. */ }
  };
  cookies.on('changed', onCookieChanged);

  function embeddedView(url) {
    if (!embeddedOrigin || typeof url !== 'string') return undefined;
    try {
      const parsed = new URL(url);
      if (parsed.origin !== embeddedOrigin) return undefined;
      if (/^\/(fr|en)\/desktop\/lists$/.test(parsed.pathname)) return { kind: 'lists' };
      if (/^\/(fr|en)\/desktop\/consultations$/.test(parsed.pathname)) return { kind: 'consultations' };
      if (/^\/(fr|en)\/desktop\/cashier$/.test(parsed.pathname)) return { kind: 'cashier' };
      if (/^\/(fr|en)\/desktop\/patients$/.test(parsed.pathname)) return { kind: 'directory' };
      const patientId = parsed.pathname.match(embeddedPatientRoute)?.[2];
      return patientId ? { kind: 'patient', patientId } : undefined;
    } catch {
      return undefined;
    }
  }

  const embeddedHandlers = {
    'reschedule-appointment': ['patient', (view, id, date) => offline.queueAppointmentChange(view.patientId, id, date)],
    'discard-appointment-change': ['patient', (view, id) => offline.discardAppointmentChange(view.patientId, id)],
    'print-reception-ticket': ['patient', (_view, appointmentId) => {
      const ticket = offline.readReceptionTicket(_view.patientId, appointmentId);
      if (!ticket) throw new Error('Aucun ticket confirmé dans cette copie locale.');
      return printReceptionTicket(window, ticket);
    }],
    'queue-walk-in-arrival': ['patient', (view, site) => offline.queueWalkInArrival(view.patientId, site)],
    'discard-walk-in-arrival': ['patient', (view) => offline.discardWalkInArrival(view.patientId)],
    'check-in-appointment': ['patient', (view, id) => offline.queueAppointmentCheckIn(view.patientId, id)],
    'cancel-appointment': ['patient', (view, id) => offline.queueAppointmentChange(view.patientId, id)],
    'read-patient': ['patient', (view) => offline.readLocalPatient(view.patientId)],
    'start-exam': ['patient', (view, id, section) => offline.queueExamOperation(view.patientId, id, section)],
    'validate-imaging-exam': ['patient', (view, id) => offline.queueImagingValidation(view.patientId, id)],
    'validate-lab-result': ['patient', (view, id) => offline.queueLabValidation(view.patientId, id)],
    'create-specialty-encounter': ['patient', (view, input) => offline.queueSpecialtyCreate(view.patientId, input)],
    'reschedule-specialty': ['patient', (view, id, input) => offline.queueSpecialtySchedule(view.patientId, id, input)],
    'change-specialty-status': ['patient', (view, id, status, note) => offline.queueSpecialtyStatus(view.patientId, id, status, note)],
    'discard-specialty-operation': ['patient', (view, id) => offline.discardSpecialtyOperation(view.patientId, id)],
    'link-specialty-document': ['patient', (view, id, documentId) => offline.queueSpecialtyDocument(view.patientId, id, documentId)],
    'save-specialty-step': ['patient', (view, id, step, note) => offline.queueSpecialtyStep(view.patientId, id, step, note)],
    'prepare-admission': ['patient', (view, input) => offline.queuePatientAdmission(view.patientId, input)],
    'prepare-admission-discharge': ['patient', (view, id, input) => offline.queueAdmissionDischarge(view.patientId, id, input)],
    'collect-lab-sample': ['patient', (view, id, type, barcode) => offline.queueLabCollection(view.patientId, id, type, barcode)],
    'save-lab-result': ['patient', (view, id, result) => offline.queueLabResult(view.patientId, id, result)],
    'save-imaging-report': ['patient', (view, id, report) => typeof report === 'string' && offline.queueExamOperation(view.patientId, id, 'imaging', report)],
    'attach-imaging-image': ['patient', (view, id, data) => offline.queueImagingImage(view.patientId, id, data)],
    'exam-image': ['patient', (view, id) => typeof id === 'string' && patientIdFormat.test(id) ? offline.readExamImage(view.patientId, id) : null],
    'invoice-pdf': ['patient', (view, id) => typeof id === 'string' && patientIdFormat.test(id) ? offline.readInvoicePdf(view.patientId, id) : null],
    'attach-patient-document': ['patient', (view, title, type, data) => offline.queuePatientDocument(view.patientId, title, type, data)],
    'document-attachment': ['patient', (view, id) => typeof id === 'string' && patientIdFormat.test(id) ? offline.readDocumentAttachment(view.patientId, id) : null],
    'read-pacs-signatures': ['lists', () => offline.readLocalPacsSignatures()],
    'withdraw-pacs-signature': ['lists', (_view, id) => offline.withdrawPacsSignature(id)],
    'queue-pacs-signature': ['lists', (_view, id, report, version) => offline.queuePacsSignature(id, report, version)],
    'queue-blood-transfusion-confirmation': ['lists', (_view, id, version) => offline.queueBloodTransfusionConfirmation(id, version)],
    'clear-blood-transfusion-draft': ['lists', (_view, id, version) => {
      offline.clearBloodTransfusionDraft(id, version);
      return offline.readLocalBloodReservations();
    }],
    'save-blood-transfusion-draft': ['lists', (_view, id, version, bagNumber, administeredAt) => offline.saveBloodTransfusionDraft(id, version, bagNumber, undefined, administeredAt)],
    'dismiss-blood-cancellation-review': ['lists', (_view, id) => offline.dismissBloodCancellationReview(id)],
    'queue-blood-reservation-cancellation': ['lists', (_view, id, version, reason) => offline.queueBloodReservationCancellation(id, version, reason)],
    'read-blood-reservations': ['lists', () => offline.readLocalBloodReservations()],
    'queue-blood-reservation': ['lists', (_view, requestId, bagId) => offline.queueBloodReservation(requestId, bagId)],
    'read-blood-requests': ['lists', () => offline.readLocalBloodRequests()],
    'queue-blood-request': ['lists', (_view, id, input) => offline.queueBloodRequest(id, input)],
    'read-stock': ['lists', () => offline.readLocalStock()],
    'discard-stock-movement': ['lists', (_view, id) => offline.discardStockMovement(id)],
    'queue-stock-movement': ['lists', (_view, input) => offline.queueStockMovement(input)],
    'list-tables': ['lists', () => offline.readEmbeddedTables()],
    'read-table': ['lists', (_view, key) => offline.readEmbeddedTable(key)],
    'consultation-queue': ['consultations', () => offline.readLocalConsultationQueue()],
    'start-consultation': ['consultations', (_view, id, notes, exams) => offline.queueConsultationStart(id, notes, exams)],
    'cashier': ['cashier', () => offline.readLocalCashier()],
    'queue-cash-payment': ['cashier', (_view, id) => offline.queueCashPayment(id)],
    'list-patients': ['directory', () => offline.readLocalPatientDirectory()],
    'register-patient': ['directory', () => {
      if (offline.readLocalPatientDirectory()?.canRegister) showDisconnected(null, true);
    }],
    'open-patient': ['directory', (_view, id) => typeof id === 'string' && patientIdFormat.test(id)
      ? openEmbeddedView(`patients/${id}`, id) : false],
    'back': [null, (view) => {
      if (view.kind === 'patient' && offline.readLocalPatientDirectory()) return openEmbeddedView('patients');
      return showDisconnected(null);
    }],
  };
  for (const [name, [kind, handler]] of Object.entries(embeddedHandlers)) {
    ipcMain.handle(`doclyn-embedded:${name}`, (event, ...args) => {
      const view = embeddedView(event.senderFrame?.url);
      if (event.sender !== contents || event.senderFrame?.parent !== null || !view || (kind && view.kind !== kind)) {
        throw new Error('Accès Desktop local non autorisé.');
      }
      return handler(view, ...args);
    });
  }

  async function openEmbeddedView(path, patientId) {
    if (!localFrontend || loadingEmbedded || opening) return false;
    const currentUrl = contents.getURL();
    const fromEmbedded = Boolean(embeddedView(currentUrl));
    loadingEmbedded = true;
    try {
      const origin = await localFrontend.start();
      if (!origin || window.isDestroyed() || contents.getURL() !== currentUrl
        || (!fromEmbedded && currentUrl !== pathToFileURL(disconnectedPage).href)
        || (patientId && !offline.readLocalPatient(patientId))) return false;
      if (!fromEmbedded) {
        const editing = await contents.executeJavaScript('window.hasPendingWorkspaceForms?.()').catch(() => true);
        if (editing !== false || window.isDestroyed() || contents.getURL() !== currentUrl) return false;
      }
      embeddedOrigin = origin;
      const locale = new URL(lastPortalUrl).pathname.match(/^\/(fr|en)(?:\/|$)/)?.[1] ?? 'fr';
      await window.loadURL(`${origin}/${locale}/desktop/${path}`);
      return true;
    } catch {
      showDisconnected(patientId ?? null);
      return false;
    } finally {
      loadingEmbedded = false;
    }
  }

  const handlers = {
    dismissWaitingRoomReview: (id) => offline.dismissWaitingRoomReview(id),
    clearPreparedWaitingRoomCall: (id) => {
      offline.clearPreparedWaitingRoomCall(id);
      return offline.snapshot();
    },
    queuePreparedWaitingRoomCall: (id) => offline.queuePreparedWaitingRoomCall(id),
    prepareWaitingRoomCall: (id, version) => offline.prepareWaitingRoomCall(id, version),
    startWaitingRoomTicket: (id, close) => offline.queueWaitingRoomStart(id, close),
    read: () => offline.snapshot(),
    openPatient: (patientId) => typeof patientId === 'string' && patientIdFormat.test(patientId)
      ? openEmbeddedView(`patients/${patientId}`, patientId) : false,
    openConsultations: () => offline.readLocalConsultationQueue() ? openEmbeddedView('consultations') : false,
    openCashier: () => offline.readLocalCashier() ? openEmbeddedView('cashier') : false,
    openLists: () => openEmbeddedView('lists'),
    openPatients: () => offline.readLocalPatientDirectory() ? openEmbeddedView('patients') : false,
    registerPatient: (patient, draftId) => offline.registerFromOfflineWorkspace(patient, draftId),
    readRegistrationDraft: () => offline.readRegistrationDraft(),
    requestService: (input) => offline.requestServiceFromOfflineWorkspace(input),
    bookAppointment: (booking) => offline.bookFromOfflineWorkspace(booking),
    recoverBooking: (id) => offline.recoverBooking(id),
    recoverRegistration: (id) => offline.recoverRegistration(id),
    table: (key) => offline.readTable(key),
    patientConsultations: (patientId) => typeof patientId === 'string' && patientIdFormat.test(patientId) ? offline.readLocalPatientConsultations(patientId) : null,
    examImage: (patientId, orderId) => typeof patientId === 'string' && typeof orderId === 'string'
      && patientIdFormat.test(patientId) && patientIdFormat.test(orderId) ? offline.readExamImage(patientId, orderId) : null,
    documentAttachment: (patientId, documentId) => typeof patientId === 'string' && typeof documentId === 'string'
      && patientIdFormat.test(patientId) && patientIdFormat.test(documentId) ? offline.readDocumentAttachment(patientId, documentId) : null,
    invoicePdf: (patientId, invoiceId) => typeof patientId === 'string' && typeof invoiceId === 'string'
      && patientIdFormat.test(patientId) && patientIdFormat.test(invoiceId) ? offline.readInvoicePdf(patientId, invoiceId) : null,
    patientHistory: (patientId) => typeof patientId === 'string' && patientIdFormat.test(patientId) ? offline.readLocalPatientHistory(patientId) : {},
    add: (input) => offline.enqueue(input),
    updateTask: (input) => offline.queueTaskUpdate(input.id, undefined, input.revision, input.changes),
    createChannel: (input) => offline.queueChannel(undefined, input),
    event: (input) => offline.enqueue(input, 'calendar'),
    complete: (id) => offline.completeTask(id),
    discardCompletion: (id) => offline.discardTaskCompletion(id),
    message: (input) => offline.enqueueMessage(input),
    discardMessage: (id) => offline.discardFailedMessage(id),
    markAlertRead: (id) => offline.markAlertRead(id),
    note: (input) => offline.enqueueNursing(input),
    clearNursingMedicationScan: (id, version) => {
      offline.clearNursingMedicationScan(id, version);
      return offline.snapshot();
    },
    dismissNursingMedicationReview: (id) => offline.dismissNursingMedicationReview(id),
    queueNursingMedicationConfirmation: (id, version) => offline.queueNursingMedicationConfirmation(id, version),
    readNursingMedicationScan: (id, version) => offline.readNursingMedicationScan(id, version),
    saveNursingMedicationScan: (id, version, form) => offline.saveNursingMedicationScan(id, version, form),
    queueNursingHandoverSignature: (id, version) => offline.queueNursingHandoverSignature(id, version),
    dismissNursingHandoverSignature: (id) => offline.dismissNursingHandoverSignature(id),
    queueNursingHandover: (input) => offline.queueNursingHandover(input),
    queueNursingTask: (id, details) => offline.queueNursingTask(id, details),
    dismissNursingTaskReview: (id) => offline.dismissNursingTaskReview(id),
    retry: async () => { await offline.synchronize(true, true); return offline.snapshot(); },
  };
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(`doclyn-offline:${name}`, (event, ...args) => {
      if (event.sender !== contents || event.senderFrame?.parent !== null
        || event.senderFrame?.url !== pathToFileURL(disconnectedPage).href) {
        throw new Error('Accès hors ligne non autorisé.');
      }
      return handler(...args);
    });
  }
  function assertPortalSender(event) {
    if (event.sender !== contents || event.senderFrame?.parent !== null || !isPortal(event.senderFrame?.url)) {
      throw new Error('Accès Desktop non autorisé.');
    }
  }
  ipcMain.handle('doclyn-portal:status', (event) => {
    assertPortalSender(event);
    return { online: portalAvailable && net.isOnline() };
  });
  function medicationScanTarget(event, input) {
    assertPortalSender(event);
    return isNursingResource(event.senderFrame.url, 'medications') && typeof input?.userId === 'string'
      && typeof input.id === 'string' && patientIdFormat.test(input.id) && Number.isSafeInteger(input.version) && input.version > 0;
  }
  ipcMain.handle('doclyn-portal:save-medication-scan', (event, input) => {
    if (!medicationScanTarget(event, input)) throw new Error('Sélectionnez une administration dans cette rubrique.');
    if (portalAvailable && net.isOnline()) return false;
    offline.saveNursingMedicationScan(input.id, input.version, input.form, input.userId);
    return true;
  });
  ipcMain.handle('doclyn-portal:read-medication-scan', (event, input) => medicationScanTarget(event, input)
    ? offline.readNursingMedicationScan(input.id, input.version, input.userId) : null);
  ipcMain.handle('doclyn-portal:clear-medication-scan', (event, input) => {
    if (medicationScanTarget(event, input)) offline.clearNursingMedicationScan(input.id, input.version, input.userId);
  });
  function isPortalPacsStudies(event) {
    assertPortalSender(event);
    const { pathname, searchParams } = new URL(event.senderFrame.url);
    return /^\/(?:fr|en)\/hospital\/technical-platform\/?$/.test(pathname) && searchParams.get('resource') === 'imaging-studies';
  }
  ipcMain.handle('doclyn-portal:pacs-signatures', (event, userId) =>
    isPortalPacsStudies(event) && typeof userId === 'string' ? offline.readPacsSignatureOperations(userId) : []);
  ipcMain.handle('doclyn-portal:queue-pacs-signature', (event, input) => {
    if (!isPortalPacsStudies(event) || typeof input?.userId !== 'string'
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) throw new Error('Ouvrez l’étude PACS à signer.');
    if (portalAvailable && net.isOnline()) return false;
    if (input.previousId !== undefined && (typeof input.previousId !== 'string' || !patientIdFormat.test(input.previousId))) {
      throw new Error('Référence du compte rendu local invalide.');
    }
    offline.queuePacsSignature(input.id, input.report, input.version, input.userId, input.previousId);
    return true;
  });
  ipcMain.handle('doclyn-portal:open-pacs-signature-review', (event, input) => {
    if (!isPortalPacsStudies(event) || !portalAvailable || !net.isOnline() || typeof input?.userId !== 'string'
      || typeof input.studyId !== 'string' || !patientIdFormat.test(input.studyId)
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) return null;
    return offline.openPacsSignatureReview(input.studyId, input.id, input.userId);
  });
  ipcMain.handle('doclyn-portal:read-rejected-pacs-report', (event, input) => {
    if (!isPortalPacsStudies(event) || typeof input?.userId !== 'string' || typeof input.studyId !== 'string'
      || !patientIdFormat.test(input.studyId) || !Number.isSafeInteger(input.version)) return null;
    return offline.readRejectedPacsReport(input.studyId, input.version, input.userId);
  });
  ipcMain.handle('doclyn-portal:clear-rejected-pacs-report', (event, input) => {
    if (isPortalPacsStudies(event) && typeof input?.userId === 'string'
      && typeof input.studyId === 'string' && patientIdFormat.test(input.studyId)
      && typeof input.id === 'string' && patientIdFormat.test(input.id)) {
      offline.clearRejectedPacsReport(input.id, input.studyId, input.userId);
    }
  });
  function isPortalTransfusions(event) {
    assertPortalSender(event);
    const { pathname, searchParams } = new URL(event.senderFrame.url);
    return /^\/(?:fr|en)\/hospital\/blood-bank\/?$/.test(pathname) && searchParams.get('resource') === 'transfusions';
  }
  function bloodTransfusionTarget(event, input) {
    return isPortalTransfusions(event) && typeof input?.userId === 'string'
      && typeof input.id === 'string' && patientIdFormat.test(input.id)
      && Number.isSafeInteger(input.version) && input.version > 0;
  }
  ipcMain.handle('doclyn-portal:read-blood-transfusion-draft', (event, input) => bloodTransfusionTarget(event, input)
    ? offline.readBloodTransfusionDraft(input.id, input.version, input.userId) : null);
  ipcMain.handle('doclyn-portal:clear-blood-transfusion-draft', (event, input) => {
    if (bloodTransfusionTarget(event, input)) offline.clearBloodTransfusionDraft(input.id, input.version, input.userId);
  });
  ipcMain.handle('doclyn-portal:blood-cancellations', (event, userId) =>
    isPortalTransfusions(event) && typeof userId === 'string' ? offline.readBloodCancellationOperations(userId) : []);
  ipcMain.handle('doclyn-portal:dismiss-blood-cancellation-review', (event, input) => {
    if (!isPortalTransfusions(event) || typeof input?.userId !== 'string'
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) return [];
    offline.dismissBloodCancellationReview(input.id, input.userId);
    return offline.readBloodCancellationOperations(input.userId);
  });
  ipcMain.handle('doclyn-portal:queue-blood-cancellation', (event, input) => {
    if (!isPortalTransfusions(event) || typeof input?.userId !== 'string'
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) throw new Error('Sélectionnez une réservation dans cette rubrique.');
    if (portalAvailable && net.isOnline()) return false;
    offline.queueBloodReservationCancellation(input.id, input.version, input.reason, input.userId);
    return true;
  });
  ipcMain.handle('doclyn-portal:queue-nursing-note', (event, input) => {
    assertPortalSender(event);
    if (!isNursingResource(event.senderFrame.url, 'notes') || typeof input?.userId !== 'string') {
      throw new Error('Ouvrez les notes infirmières pour enregistrer cette saisie.');
    }
    if (portalAvailable && net.isOnline()) return false;
    offline.enqueueNursing(input.note, input.userId);
    return true;
  });
  ipcMain.handle('doclyn-portal:queue-nursing-handover', (event, input) => {
    assertPortalSender(event);
    if (!isNursingResource(event.senderFrame.url, 'handovers') || typeof input?.userId !== 'string') {
      throw new Error('Ouvrez les transmissions de garde pour enregistrer ce brouillon.');
    }
    const retryId = input.retryId;
    if (retryId !== undefined && (typeof retryId !== 'string' || !patientIdFormat.test(retryId))) {
      throw new Error('La référence du brouillon est invalide.');
    }
    const online = portalAvailable && net.isOnline();
    if (online && !retryId) return false;
    offline.queueNursingHandover(input.handover, input.userId, retryId);
    if (online) void offline.synchronize(false);
    return true;
  });
  ipcMain.handle('doclyn-portal:nursing-handover-reviews', (event, userId) => {
    assertPortalSender(event);
    return isNursingResource(event.senderFrame.url, 'handovers') && typeof userId === 'string'
      ? offline.readNursingHandoverReviews(userId) : [];
  });
  ipcMain.handle('doclyn-portal:dismiss-nursing-handover-signature', (event, input) => {
    assertPortalSender(event);
    if (!isNursingResource(event.senderFrame.url, 'handovers') || typeof input?.userId !== 'string'
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) return [];
    offline.dismissNursingHandoverSignature(input.id, input.userId);
    return offline.readNursingHandoverReviews(input.userId);
  });
  ipcMain.handle('doclyn-portal:recover-nursing-handover', (event, input) => {
    assertPortalSender(event);
    if (!isNursingResource(event.senderFrame.url, 'handovers') || typeof input?.userId !== 'string'
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) return null;
    return offline.recoverNursingHandover(input.id, input.userId);
  });
  ipcMain.handle('doclyn-portal:queue-nursing-task', (event, input) => {
    assertPortalSender(event);
    if (!isNursingResource(event.senderFrame.url, 'tasks') || typeof input?.userId !== 'string'
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id) || !input.details) {
      throw new Error('Sélectionnez une tâche infirmière dans cette rubrique.');
    }
    if (portalAvailable && net.isOnline()) return false;
    offline.queueNursingTask(input.id, input.details, input.userId);
    return true;
  });
  ipcMain.handle('doclyn-portal:nursing-task-reviews', (event, userId) => {
    assertPortalSender(event);
    return isNursingResource(event.senderFrame.url, 'tasks') && typeof userId === 'string'
      ? offline.readNursingTaskReviews(userId) : [];
  });
  ipcMain.handle('doclyn-portal:dismiss-nursing-task-review', (event, input) => {
    assertPortalSender(event);
    if (!isNursingResource(event.senderFrame.url, 'tasks') || typeof input?.userId !== 'string'
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) return [];
    offline.dismissNursingTaskReview(input.id, input.userId);
    return offline.readNursingTaskReviews(input.userId);
  });
  ipcMain.handle('doclyn-portal:prepared-waiting-room-call', (event, userId) => {
    assertPortalSender(event);
    return isWaitingRoom(event.senderFrame.url) && typeof userId === 'string' ? offline.readPreparedWaitingRoomCall(userId) : null;
  });
  ipcMain.handle('doclyn-portal:clear-prepared-waiting-room-call', (event, input) => {
    assertPortalSender(event);
    if (isWaitingRoom(event.senderFrame.url) && typeof input?.userId === 'string'
      && typeof input.id === 'string' && patientIdFormat.test(input.id)) offline.clearPreparedWaitingRoomCall(input.id, input.userId);
  });
  ipcMain.handle('doclyn-portal:waiting-room-review', (event, userId) => {
    assertPortalSender(event);
    return isWaitingRoom(event.senderFrame.url) && typeof userId === 'string' ? offline.readWaitingRoomReview(userId) : [];
  });
  ipcMain.handle('doclyn-portal:dismiss-waiting-room-review', (event, input) => {
    assertPortalSender(event);
    if (!isWaitingRoom(event.senderFrame.url) || typeof input?.userId !== 'string'
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) return [];
    offline.dismissWaitingRoomReview(input.id, input.userId);
    return offline.readWaitingRoomReview(input.userId);
  });
  function portalMessageThread(event) {
    assertPortalSender(event);
    const { pathname, searchParams } = new URL(event.senderFrame.url);
    if (!/^\/(fr|en)\/hospital\/workspace\/?$/.test(pathname)
      || (searchParams.has('resource') && searchParams.get('resource') !== 'messages')) return null;
    return messageThread(searchParams.get('thread'));
  }
  ipcMain.handle('doclyn-portal:workspace-pending-messages', (event, input) => {
    const thread = portalMessageThread(event);
    if (!thread || thread !== input?.thread || typeof input.userId !== 'string') return [];
    const [kind, id] = thread.split(':');
    return offline.readPendingMessages(input.userId, kind, id);
  });
  ipcMain.handle('doclyn-portal:discard-workspace-message', (event, input) => {
    const thread = portalMessageThread(event);
    if (!thread || thread !== input?.thread || typeof input.userId !== 'string'
      || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) {
      throw new Error('Sélectionnez un message à vérifier dans cette conversation.');
    }
    const [kind, id] = thread.split(':');
    offline.discardFailedMessage(input.id, input.userId, kind, id);
    return true;
  });
  ipcMain.handle('doclyn-portal:queue-workspace-message', (event, input) => {
    const thread = portalMessageThread(event);
    if (portalAvailable && net.isOnline()) throw new Error('La mise en attente est réservée à la messagerie hors connexion.');
    if (!thread || thread !== input?.thread || typeof input.userId !== 'string') {
      throw new Error('Sélectionnez une conversation de la messagerie.');
    }
    const [kind, id] = thread.split(':');
    offline.enqueueMessage({ body: input.body, ...(kind === 'channel' ? { channelId: id } : { recipientId: id }) }, input.userId);
    return true;
  });
  ipcMain.handle('doclyn-portal:queue-workspace-item', (event, input) => {
    assertPortalSender(event);
    const resource = staffWorkspaceResource(event.senderFrame.url);
    if (!['calendar', 'tasks'].includes(resource) || input?.resource !== resource || typeof input.userId !== 'string'
      || (portalAvailable && net.isOnline())) throw new Error('Ce formulaire est indisponible hors connexion.');
    offline.enqueue(input, resource === 'calendar' ? 'calendar' : undefined, input.userId);
    return true;
  });
  ipcMain.handle('doclyn-portal:complete-workspace-task', (event, input) => {
    assertPortalSender(event);
    if (staffWorkspaceResource(event.senderFrame.url) !== 'tasks' || (portalAvailable && net.isOnline())
      || typeof input?.userId !== 'string' || typeof input.id !== 'string' || !patientIdFormat.test(input.id)
      || typeof input.revision !== 'string' || !/^\d{1,10}$/.test(input.revision)) {
      throw new Error('Cette action est réservée aux tâches préparées hors connexion.');
    }
    offline.completeTask(input.id, input.userId, input.revision);
    return true;
  });
  ipcMain.handle('doclyn-portal:update-workspace-task', (event, input) => {
    assertPortalSender(event);
    if (staffWorkspaceResource(event.senderFrame.url) !== 'tasks' || (portalAvailable && net.isOnline())
      || typeof input?.userId !== 'string' || !patientIdFormat.test(input.id ?? '')) {
      throw new Error('Ouvrez le tableau des tâches pour modifier une tâche hors connexion.');
    }
    offline.queueTaskUpdate(input.id, input.userId, input.revision, input.changes);
    return true;
  });
  ipcMain.handle('doclyn-portal:pending-workspace-channels', (event, userId) => {
    assertPortalSender(event);
    return staffWorkspaceResource(event.senderFrame.url) === 'messages' && typeof userId === 'string'
      ? offline.readPendingChannels(userId) : [];
  });
  ipcMain.handle('doclyn-portal:queue-workspace-channel', (event, input) => {
    assertPortalSender(event);
    if (staffWorkspaceResource(event.senderFrame.url) !== 'messages' || (portalAvailable && net.isOnline())
      || typeof input?.userId !== 'string') throw new Error('Ouvrez la messagerie pour préparer un canal.');
    offline.queueChannel(input.userId, input);
    return true;
  });
  ipcMain.handle('doclyn-portal:workspace-task-completions', (event, userId) => {
    assertPortalSender(event);
    return staffWorkspaceResource(event.senderFrame.url) === 'tasks' && typeof userId === 'string'
      ? offline.readTaskCompletions(userId) : [];
  });
  ipcMain.handle('doclyn-portal:discard-workspace-task-completion', (event, input) => {
    assertPortalSender(event);
    if (staffWorkspaceResource(event.senderFrame.url) !== 'tasks'
      || typeof input?.userId !== 'string' || typeof input.id !== 'string' || !patientIdFormat.test(input.id)) {
      throw new Error('Ouvrez le tableau des tâches pour vérifier la clôture.');
    }
    offline.discardTaskCompletion(input.id, input.userId);
    return true;
  });
  ipcMain.handle('doclyn-portal:pending-consultations', (event, userId) => {
    assertPortalSender(event);
    if (!/^\/(fr|en)\/hospital\/consultations\/?$/.test(new URL(event.senderFrame.url).pathname)
      || typeof userId !== 'string') return [];
    return offline.readLocalConsultationQueue(userId)?.pending.map(({ clinicalNotes, ...status }) => status) ?? [];
  });
  ipcMain.handle('doclyn-portal:pending-cash-payments', (event, userId) => {
    assertPortalSender(event);
    if (!/^\/(fr|en)\/hospital\/billing\/?$/.test(new URL(event.senderFrame.url).pathname)
      || typeof userId !== 'string') return [];
    return offline.readLocalCashier(userId)?.pending ?? [];
  });
  ipcMain.handle('doclyn-portal:save-table', async (event, input) => {
    assertPortalSender(event);
    const path = new URL(event.senderFrame.url).pathname;
    const patientId = path.match(patientRoute)?.[2];
    const isPatientConsultations = patientId && input?.automatic === true && input.key === `patient-consultations:${patientId}`;
    if (!isPatientConsultations && !/^\/(?:fr|en)\/hospital\/[a-z0-9_-]+\/?$/i.test(path)) {
      throw new Error('Ouvrez une liste hospitalière pour la télécharger.');
    }
    if (!isPatientConsultations && typeof input?.key === 'string' && input.key.startsWith('patient-consultations:')) {
      throw new Error('Ouvrez le dossier du patient pour préparer ses consultations.');
    }
    await offline.saveTable(input);
  });
  ipcMain.handle('doclyn-portal:read-table', (event, input) => {
    assertPortalSender(event);
    const module = new URL(event.senderFrame.url).pathname.match(/^\/(?:fr|en)\/hospital\/([a-z0-9_-]+)\/?$/i)?.[1];
    if (!module || typeof input?.key !== 'string' || !input.key.startsWith(module + ':') || input.key.length > 120
      || ![25, 50, 100].includes(input.pageSize) || !Array.isArray(input.filters) || input.filters.length !== 4
      || input.filters.some((filter) => typeof filter !== 'string' || filter.length > 1000)) return [];
    return offline.readPortalTable(input);
  });
  ipcMain.handle('doclyn-portal:read-patient', (event, input) => {
    assertPortalSender(event);
    const patientId = new URL(event.senderFrame.url).pathname.match(patientRoute)?.[2];
    if (!patientId || typeof input?.userId !== 'string') return null;
    return offline.readPortalPatient(input.userId, patientId);
  });
  function imagingAttachmentTarget(event, input) {
    assertPortalSender(event);
    const { pathname, searchParams } = new URL(event.senderFrame.url);
    const resource = searchParams.get('resource');
    return /^\/(?:fr|en)\/hospital\/imaging\/?$/.test(pathname) && (!resource || resource === 'orders')
      && typeof input?.userId === 'string' && typeof input.patientId === 'string' && patientIdFormat.test(input.patientId)
      && typeof input.orderId === 'string' && patientIdFormat.test(input.orderId);
  }
  ipcMain.handle('doclyn-portal:queue-imaging-attachment', (event, input) => {
    if (!imagingAttachmentTarget(event, input) || !Number.isSafeInteger(input.version) || input.version < 1) {
      throw new Error('Sélectionnez une demande d’imagerie valide.');
    }
    if (portalAvailable && net.isOnline()) return false;
    return offline.queueImagingImage(input.patientId, input.orderId, input.data, input.userId, input.version);
  });
  ipcMain.handle('doclyn-portal:imaging-attachment-status', (event, input) => imagingAttachmentTarget(event, input)
    ? offline.readImagingAttachmentStatus(input.patientId, input.orderId, input.userId, input.version) : null);
  ipcMain.handle('doclyn-portal:retry-imaging-attachment', (event, input) => {
    if (!imagingAttachmentTarget(event, input)) throw new Error('Sélectionnez une demande d’imagerie valide.');
    const result = offline.retryImagingAttachment(input.patientId, input.orderId, input.userId, input.version);
    if (portalAvailable && net.isOnline()) void offline.synchronize(false);
    return result;
  });
  ipcMain.handle('doclyn-portal:discard-rejected-imaging-attachment', (event, input) => imagingAttachmentTarget(event, input)
    ? offline.discardRejectedImagingAttachment(input.patientId, input.orderId, input.userId) : false);
  ipcMain.handle('doclyn-portal:read-imaging-attachment', (event, input) => imagingAttachmentTarget(event, input)
    ? offline.readExamImage(input.patientId, input.orderId, input.userId) : null);
  ipcMain.handle('doclyn-portal:read-exam-image', (event, input) => {
    assertPortalSender(event);
    const patientId = new URL(event.senderFrame.url).pathname.match(patientRoute)?.[2];
    if (!patientId || typeof input?.userId !== 'string' || typeof input.orderId !== 'string' || !patientIdFormat.test(input.orderId)) return null;
    return offline.readExamImage(patientId, input.orderId, input.userId);
  });
  ipcMain.handle('doclyn-portal:read-invoice-pdf', (event, input) => {
    assertPortalSender(event);
    const patientId = new URL(event.senderFrame.url).pathname.match(patientRoute)?.[2];
    if (!patientId || typeof input?.userId !== 'string' || typeof input.invoiceId !== 'string' || !patientIdFormat.test(input.invoiceId)) return null;
    return offline.readInvoicePdf(patientId, input.invoiceId, input.userId);
  });
  ipcMain.handle('doclyn-portal:queue-patient-document', (event, input) => {
    assertPortalSender(event);
    const patientId = new URL(event.senderFrame.url).pathname.match(patientRoute)?.[2];
    if (!patientId || typeof input?.userId !== 'string') throw new Error('Ouvrez le dossier patient pour joindre une pièce.');
    const result = offline.queuePatientDocument(patientId, input.title, input.type, input.data, input.userId);
    if (portalAvailable && net.isOnline()) void offline.synchronize(false);
    return result;
  });
  ipcMain.handle('doclyn-portal:read-document-attachment', (event, input) => {
    assertPortalSender(event);
    const patientId = new URL(event.senderFrame.url).pathname.match(patientRoute)?.[2];
    if (!patientId || typeof input?.userId !== 'string' || typeof input.documentId !== 'string' || !patientIdFormat.test(input.documentId)) return null;
    return offline.readDocumentAttachment(patientId, input.documentId, input.userId);
  });
  ipcMain.handle('doclyn-portal:register-patient', (event, input) => {
    assertPortalSender(event);
    if (!/^\/(?:fr|en)\/hospital\/patients\/?$/i.test(new URL(event.senderFrame.url).pathname)) {
      throw new Error('Ouvrez le formulaire de création patient.');
    }
    offline.enqueueRegistration(input);
  });
  ipcMain.handle('doclyn-portal:queue-booking', (event, input) => {
    assertPortalSender(event);
    if (!/^\/(?:fr|en)\/hospital\/appointments\/?$/i.test(new URL(event.senderFrame.url).pathname)) {
      throw new Error('Ouvrez le formulaire de réservation sécurisée.');
    }
    offline.enqueueBooking(input);
  });
  const draftHandlers = {
    'save-draft': (input) => offline.saveDraft(input),
    'read-draft': ({ userId, key }) => offline.readDraft(userId, key),
    'remove-draft': ({ userId, key, id }) => offline.removeDraft(userId, key, id),
  };
  for (const [name, handler] of Object.entries(draftHandlers)) {
    ipcMain.handle(`doclyn-portal:${name}`, (event, input) => {
      assertPortalSender(event);
      const match = new URL(event.senderFrame.url).pathname.match(/^\/(?:fr|en)\/hospital\/([a-z0-9_-]+)\/?$/i);
      if (!match || typeof input?.key !== 'string' || !input.key.startsWith(match[1] + ':')) {
        throw new Error('Ouvrez le module de ce brouillon.');
      }
      return handler(input);
    });
  }
  const menu = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));

  function patientSection(url) {
    const section = url.searchParams.get('section');
    return /^(summary|appointments|prescriptions|consultations|admissions|lab|imaging|documents|billing|specialties)$/.test(section ?? '') ? section : null;
  }

  function preparedPortalView(url) {
    const destination = new URL(url);
    const { pathname, searchParams } = destination;
    const patientId = pathname.match(patientRoute)?.[2];
    if (patientId && offline.readLocalPatient(patientId)) {
      const section = patientSection(destination);
      return `patients/${patientId}${section ? '?section=' + section : ''}`;
    }
    const module = pathname.match(/^\/(?:fr|en)\/hospital\/([a-z0-9-]+)\/?$/)?.[1];
    const resource = searchParams.get('resource');
    if (module === 'technical-platform' && resource === 'imaging-studies' && offline.readLocalPacsSignatures()) {
      return 'lists?section=pacs';
    }
    if (module === 'blood-bank' && resource === 'transfusions' && offline.readLocalBloodReservations()) {
      return 'lists?section=blood-reservations';
    }
    if (module === 'blood-bank' && resource === 'payment-requests' && offline.readLocalBloodRequests()) {
      return 'lists?section=blood-requests';
    }
    if (module === 'inventory' && (!resource || resource === 'items') && offline.readLocalStock()) return 'lists?section=stock';
    if (module === 'patients' && resource === 'patients' && offline.readLocalPatientDirectory()) return 'patients';
    if (module === 'consultations' && resource === 'consultations' && offline.readLocalConsultationQueue()) return 'consultations';
    if (module === 'billing' && resource === 'cashier' && offline.readLocalCashier()) return 'cashier';
    return undefined;
  }

  const staffWorkspaceResources = new Set(['messages', 'calendar', 'tasks']);

  function staffWorkspaceResource(url) {
    const { pathname, searchParams } = new URL(url);
    if (!/^\/(?:fr|en)\/hospital\/workspace\/?$/.test(pathname)) return null;
    const resource = searchParams.get('resource');
    return staffWorkspaceResources.has(resource) ? resource : null;
  }

  function messageThread(value) {
    if (typeof value !== 'string') return null;
    const [kind, id, extra] = value.split(':');
    return extra === undefined && ['contact', 'channel'].includes(kind) && patientIdFormat.test(id ?? '') ? value : null;
  }

  function calendarPosition(date, view) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const parsed = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
    return { date, view: ['day', 'week', 'month'].includes(view) ? view : 'week' };
  }

  function waitingRoomOrigin(url) {
    const { pathname, searchParams } = new URL(url);
    if (/^\/(?:fr|en)\/doctor\/waiting-room\/?$/.test(pathname)) return 'doctor';
    if (/^\/(?:fr|en)\/hospital\/reception\/?$/.test(pathname) && searchParams.get('resource') === 'waiting-room') return 'reception';
    return null;
  }

  function isWaitingRoom(url) {
    return Boolean(waitingRoomOrigin(url));
  }

  function isNursingResource(url, resource) {
    const { pathname, searchParams } = new URL(url);
    return /^\/(?:fr|en)\/hospital\/nursing\/?$/.test(pathname) && searchParams.get('resource') === resource;
  }

  function showDisconnected(restorePatientId, registerPatient = false) {
    if (window.isDestroyed()) return;
    void localFrontend?.start();
    if (!loadingOfflinePage && contents.getURL() !== pathToFileURL(disconnectedPage).href) {
      const currentUrl = contents.getURL();
      const fromPortal = portalLoaded && isPortal(currentUrl);
      if (fromPortal) lastPortalUrl = currentUrl;
      const rememberedRoom = !fromPortal && lastPortalUrl === portalUrl ? offline.readWaitingRoomOrigin() : null;
      const room = fromPortal ? waitingRoomOrigin(currentUrl) : rememberedRoom;
      const restoreWaitingRoom = !registerPatient && room && offline.hasLocalWaitingRoom();
      if (restoreWaitingRoom) {
        offline.rememberWaitingRoom(room);
        if (rememberedRoom) {
          const destination = new URL(lastPortalUrl);
          const locale = destination.pathname.match(/^\/(fr|en)(?:\/|$)/)?.[1] ?? 'fr';
          const path = room === 'doctor' ? 'doctor/waiting-room' : 'hospital/reception?resource=waiting-room';
          lastPortalUrl = new URL(`/${locale}/${path}`, destination.origin).href;
        }
      }
      const restoreNursing = fromPortal && !registerPatient && isNursingResource(currentUrl, 'notes') && offline.hasLocalNursingNotes();
      const restoreNursingTasks = fromPortal && !registerPatient && isNursingResource(currentUrl, 'tasks') && offline.readNursingTasks();
      const restoreHandovers = fromPortal && !registerPatient && isNursingResource(currentUrl, 'handovers') && offline.readNursingHandovers();
      const restoreMedications = fromPortal && !registerPatient && isNursingResource(currentUrl, 'medications') && offline.readNursingMedicationSchedule();
      const staffResource = fromPortal && !registerPatient ? staffWorkspaceResource(currentUrl) : null;
      const preparedView = fromPortal && localFrontend && !registerPatient ? preparedPortalView(currentUrl) : undefined;
      portalLoaded = false;
      loadingOfflinePage = true;
      const patientId = restorePatientId === undefined ? new URL(lastPortalUrl).pathname.match(patientRoute)?.[2] : restorePatientId;
      void window.loadFile(disconnectedPage).then(async () => {
        if (contents.getURL() !== pathToFileURL(disconnectedPage).href) return;
        if (registerPatient) return contents.executeJavaScript('window.openLocalRegistration?.()');
        if (restoreWaitingRoom) return contents.executeJavaScript('window.restoreLocalWaitingRoom?.()');
        if (restoreNursing) return contents.executeJavaScript('window.restoreLocalNursing?.()');
        if (restoreNursingTasks) return contents.executeJavaScript("window.restoreLocalNursing?.('nursing-tasks')");
        if (restoreHandovers) return contents.executeJavaScript("window.restoreLocalNursing?.('nursing-handovers')");
        if (restoreMedications) return contents.executeJavaScript("window.restoreLocalNursing?.('nursing-medications')");
        if (staffResource) {
          const thread = staffResource === 'messages' ? messageThread(new URL(currentUrl).searchParams.get('thread')) : null;
          const params = new URL(currentUrl).searchParams;
          const position = staffResource === 'calendar' ? calendarPosition(params.get('date'), params.get('view')) : null;
          return contents.executeJavaScript(`window.restoreStaffWorkspace?.(${JSON.stringify(staffResource)}, ${JSON.stringify(thread)}, ${JSON.stringify(position)})`);
        }
        if (preparedView && await openEmbeddedView(preparedView, patientId)) return;
        if (patientId && contents.getURL() === pathToFileURL(disconnectedPage).href) {
          return contents.executeJavaScript(`window.restoreLocalPatient?.(${JSON.stringify(patientId)})`);
        }
      }).catch(() => {}).finally(() => { loadingOfflinePage = false; });
    }
    void offline.synchronize(true);
  }

  async function openPortal(patientId, section) {
    if (window.isDestroyed() || opening) return;
    if (portalLoaded) {
      if (window.isMinimized()) window.restore();
      window.focus();
      void checkConnection();
      return;
    }
    opening = true;
    try {
      if (!net.isOnline()) {
        portalAvailable = false;
        showDisconnected();
        return;
      }
      const previous = new URL(lastPortalUrl);
      const locale = previous.pathname.match(/^\/(fr|en)(?:\/|$)/)?.[1] ?? 'fr';
      let destination = previous;
      if (typeof patientId === 'string' && patientIdFormat.test(patientId)) {
        if (previous.pathname.match(patientRoute)?.[2] !== patientId) {
          destination = new URL(`/${locale}/hospital/patients/${patientId}`, previous.origin);
        }
        if (section) destination.searchParams.set('section', section);
      }
      await window.loadURL(destination.href);
      if (portalLoaded) {
        portalAvailable = true;
        window.focus();
      }
    } catch {
      portalAvailable = false;
      showDisconnected();
    } finally {
      opening = false;
    }
  }

  async function switchToLocalWhenReady() {
    const currentUrl = contents.getURL();
    const selector = (isWaitingRoom(currentUrl) && offline.hasLocalWaitingRoom())
      || (isNursingResource(currentUrl, 'notes') && offline.hasLocalNursingNotes())
      || (isNursingResource(currentUrl, 'tasks') && offline.readNursingTasks())
      || (isNursingResource(currentUrl, 'handovers') && offline.readNursingHandovers())
      || (isNursingResource(currentUrl, 'medications') && offline.readNursingMedicationSchedule()) || (localFrontend && preparedPortalView(currentUrl))
      ? '[data-doclyn-unsaved-input]'
      : '[data-doclyn-unsaved-input], [data-doclyn-offline-list]';
    const editing = await contents.executeJavaScript(
      `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some((element) => element.getClientRects().length > 0)`,
    ).catch(() => true);
    if (!editing && !window.isDestroyed() && portalLoaded && !portalAvailable && contents.getURL() === currentUrl) {
      showDisconnected();
    }
  }

  async function checkConnection() {
    if (window.isDestroyed() || opening || checking || loadingOfflinePage || loadingEmbedded) return;
    if (!net.isOnline()) {
      portalAvailable = false;
      if (portalLoaded) await switchToLocalWhenReady();
      else if (contents.getURL() === pathToFileURL(disconnectedPage).href) {
        await contents.executeJavaScript('window.updateWorkspaceConnection?.(false)').catch(() => {});
      }
      return;
    }
    checking = true;
    try {
      const response = await net.fetch(portalUrl, {
        method: 'HEAD',
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
      });
      portalAvailable = response.status < 500;
    } catch {
      portalAvailable = false;
    } finally {
      checking = false;
    }
    if (window.isDestroyed() || opening) return;
    if (!portalAvailable && portalLoaded) await switchToLocalWhenReady();
    if (portalLoaded || loadingEmbedded) return;
    const embeddedUrl = contents.getURL();
    const view = embeddedView(embeddedUrl);
    if (view) {
      if (portalAvailable && ['cashier', 'consultations', 'patient', 'lists'].includes(view.kind)) {
        const editing = await contents.executeJavaScript(
          'Boolean(document.querySelector("[data-doclyn-unsaved-input]"))',
        ).catch(() => true);
        if (editing || opening || loadingEmbedded || contents.getURL() !== embeddedUrl) return;
      }
      if (portalAvailable) {
        if (['directory', 'cashier', 'consultations'].includes(view.kind)) {
          const destination = new URL(lastPortalUrl);
          const locale = destination.pathname.match(/^\/(fr|en)(?:\/|$)/)?.[1] ?? 'fr';
          const path = view.kind === 'cashier' ? 'billing?resource=cashier'
            : view.kind === 'consultations' ? 'consultations?resource=consultations' : 'patients?resource=patients';
          const target = new URL(`/${locale}/hospital/${path}`, destination.origin);
          if (destination.pathname.replace(/\/$/, '') !== target.pathname
            || destination.searchParams.get('resource') !== target.searchParams.get('resource')) {
            lastPortalUrl = target.href;
          }
        }
        await openPortal(view.patientId, view.patientId ? patientSection(new URL(embeddedUrl)) : null);
      }
      return;
    }
    if (contents.getURL() !== pathToFileURL(disconnectedPage).href) return;
    const localView = await contents.executeJavaScript(
      portalAvailable ? 'window.updateWorkspaceConnection?.(true)' : 'window.updateWorkspaceConnection?.(false)',
    ).catch(() => undefined);
    if (!portalAvailable || localView?.pending !== false || contents.getURL() !== pathToFileURL(disconnectedPage).href) return;
    if (localView.waitingRoom && !isWaitingRoom(lastPortalUrl)) {
      const destination = new URL(lastPortalUrl);
      const locale = destination.pathname.match(/^\/(fr|en)(?:\/|$)/)?.[1] ?? 'fr';
      lastPortalUrl = new URL(`/${locale}/hospital/reception?resource=waiting-room`, destination.origin).href;
    }
    const nursingResource = localView.nursingMedications ? 'medications' : localView.nursingHandovers ? 'handovers'
      : localView.nursingTasks ? 'tasks' : localView.nursing ? 'notes' : null;
    if (nursingResource && !isNursingResource(lastPortalUrl, nursingResource)) {
      const destination = new URL(lastPortalUrl);
      const locale = destination.pathname.match(/^\/(fr|en)(?:\/|$)/)?.[1] ?? 'fr';
      lastPortalUrl = new URL(`/${locale}/hospital/nursing?resource=${nursingResource}`, destination.origin).href;
    }
    if (staffWorkspaceResources.has(localView.staffResource) && staffWorkspaceResource(lastPortalUrl) !== localView.staffResource) {
      const destination = new URL(lastPortalUrl);
      const locale = destination.pathname.match(/^\/(fr|en)(?:\/|$)/)?.[1] ?? 'fr';
      lastPortalUrl = new URL(`/${locale}/hospital/workspace?resource=${localView.staffResource}`, destination.origin).href;
    }
    if (localView.staffResource === 'messages') {
      const thread = messageThread(localView.messageThread);
      if (thread) {
        const destination = new URL(lastPortalUrl);
        destination.searchParams.set('thread', thread);
        lastPortalUrl = destination.href;
      }
    }
    if (localView.staffResource === 'calendar') {
      const position = calendarPosition(localView.calendarDate, localView.calendarView);
      const destination = new URL(lastPortalUrl);
      for (const key of ['date', 'view']) {
        if (position) destination.searchParams.set(key, position[key]);
        else destination.searchParams.delete(key);
      }
      lastPortalUrl = destination.href;
    }
    await openPortal(localView.patientId);
  }

  securePortalWindow(window, (url) => {
    const current = contents.getURL();
    if (embeddedView(current)) return url === current;
    return current !== pathToFileURL(disconnectedPage).href;
  }, (url) => Boolean(embeddedView(url)));
  contents.on('did-fail-load', (_event, errorCode, _description, url, mainFrame) => {
    if (mainFrame && errorCode !== -3 && isPortal(url)) {
      portalAvailable = false;
      portalLoaded = isPortal(contents.getURL()) && portalLoaded;
      showDisconnected();
    }
  });
  contents.on('did-navigate', (_event, url, status) => {
    const localView = embeddedView(url);
    if (localView && status >= 400) {
      showDisconnected(localView.patientId ?? null);
      return;
    }
    if (isPortal(url)) {
      portalLoaded = status >= 200 && status < 400;
      if (!portalLoaded) {
        portalAvailable = false;
        showDisconnected();
      }
    }
  });

  function rememberPortalWaitingRoom() {
    if (!portalLoaded || window.isDestroyed()) return;
    const url = contents.getURL();
    if (!isPortal(url)) return;
    const room = waitingRoomOrigin(url);
    if (room) offline.rememberWaitingRoom(room);
    else offline.clearWaitingRoomOrigin();
  }

  const timer = setInterval(async () => {
    await checkConnection();
    if (!window.isDestroyed() && portalAvailable) {
      void offline.synchronize(!portalLoaded).then(rememberPortalWaitingRoom);
    }
  }, 5000);
  contents.on('did-navigate-in-page', (_event, _url, mainFrame) => {
    if (mainFrame) rememberPortalWaitingRoom();
  });
  contents.on('did-finish-load', () => {
    if (portalLoaded) {
      rememberPortalWaitingRoom();
      void offline.synchronize(false).then(rememberPortalWaitingRoom);
    }
  });
  window.on('closed', () => {
    clearInterval(timer);
    localFrontend?.close();
    offline.close();
    cookies.removeListener('changed', onCookieChanged);
    ipcMain.removeHandler('doclyn-portal:status');
    ipcMain.removeHandler('doclyn-portal:pacs-signatures');
    ipcMain.removeHandler('doclyn-portal:read-rejected-pacs-report');
    ipcMain.removeHandler('doclyn-portal:open-pacs-signature-review');
    ipcMain.removeHandler('doclyn-portal:clear-rejected-pacs-report');
    ipcMain.removeHandler('doclyn-portal:queue-pacs-signature');
    ipcMain.removeHandler('doclyn-portal:save-medication-scan');
    ipcMain.removeHandler('doclyn-portal:read-medication-scan');
    ipcMain.removeHandler('doclyn-portal:clear-medication-scan');
    ipcMain.removeHandler('doclyn-portal:blood-cancellations');
    ipcMain.removeHandler('doclyn-portal:read-blood-transfusion-draft');
    ipcMain.removeHandler('doclyn-portal:clear-blood-transfusion-draft');
    ipcMain.removeHandler('doclyn-portal:dismiss-blood-cancellation-review');
    ipcMain.removeHandler('doclyn-portal:queue-blood-cancellation');
    ipcMain.removeHandler('doclyn-portal:queue-nursing-note');
    ipcMain.removeHandler('doclyn-portal:queue-nursing-handover');
    ipcMain.removeHandler('doclyn-portal:nursing-handover-reviews');
    ipcMain.removeHandler('doclyn-portal:dismiss-nursing-handover-signature');
    ipcMain.removeHandler('doclyn-portal:recover-nursing-handover');
    ipcMain.removeHandler('doclyn-portal:queue-nursing-task');
    ipcMain.removeHandler('doclyn-portal:nursing-task-reviews');
    ipcMain.removeHandler('doclyn-portal:dismiss-nursing-task-review');
    ipcMain.removeHandler('doclyn-portal:waiting-room-review');
    ipcMain.removeHandler('doclyn-portal:prepared-waiting-room-call');
    ipcMain.removeHandler('doclyn-portal:clear-prepared-waiting-room-call');
    ipcMain.removeHandler('doclyn-portal:dismiss-waiting-room-review');
    ipcMain.removeHandler('doclyn-portal:pending-cash-payments');
    ipcMain.removeHandler('doclyn-portal:pending-consultations');
    ipcMain.removeHandler('doclyn-portal:queue-workspace-message');
    ipcMain.removeHandler('doclyn-portal:workspace-pending-messages');
    ipcMain.removeHandler('doclyn-portal:discard-workspace-message');
    ipcMain.removeHandler('doclyn-portal:queue-workspace-item');
    ipcMain.removeHandler('doclyn-portal:complete-workspace-task');
    ipcMain.removeHandler('doclyn-portal:update-workspace-task');
    ipcMain.removeHandler('doclyn-portal:queue-workspace-channel');
    ipcMain.removeHandler('doclyn-portal:pending-workspace-channels');
    ipcMain.removeHandler('doclyn-portal:workspace-task-completions');
    ipcMain.removeHandler('doclyn-portal:discard-workspace-task-completion');
    ipcMain.removeHandler('doclyn-portal:save-table');
    ipcMain.removeHandler('doclyn-portal:read-table');
    ipcMain.removeHandler('doclyn-portal:read-patient');
    ipcMain.removeHandler('doclyn-portal:read-exam-image');
    ipcMain.removeHandler('doclyn-portal:read-imaging-attachment');
    ipcMain.removeHandler('doclyn-portal:imaging-attachment-status');
    ipcMain.removeHandler('doclyn-portal:retry-imaging-attachment');
    ipcMain.removeHandler('doclyn-portal:discard-rejected-imaging-attachment');
    ipcMain.removeHandler('doclyn-portal:queue-imaging-attachment');
    ipcMain.removeHandler('doclyn-portal:read-invoice-pdf');
    ipcMain.removeHandler('doclyn-portal:read-document-attachment');
    ipcMain.removeHandler('doclyn-portal:queue-patient-document');
    ipcMain.removeHandler('doclyn-portal:register-patient');
    ipcMain.removeHandler('doclyn-portal:queue-booking');
    for (const name of Object.keys(draftHandlers)) ipcMain.removeHandler(`doclyn-portal:${name}`);
    for (const name of Object.keys(embeddedHandlers)) ipcMain.removeHandler(`doclyn-embedded:${name}`);
    for (const name of Object.keys(handlers)) ipcMain.removeHandler(`doclyn-offline:${name}`);
  });
  void openPortal();
}

if (squirrelStartup || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows().find((item) => !item.getParentWindow());
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
