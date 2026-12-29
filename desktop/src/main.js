import { app, BrowserWindow, dialog, Menu, net, ipcMain, safeStorage } from 'electron';
import squirrelStartup from 'electron-squirrel-startup';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { join } from 'node:path';
import { createOfflineTasks } from './offline-tasks.js';

const portalUrl = 'https://doclyn.app/';
const portalOrigins = new Set(['https://doclyn.app', 'https://www.doclyn.app']);
const retryUrl = 'https://doclyn.app/?desktop-retry=1';
const patientIdPattern = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const patientRoute = new RegExp(`^/([a-z]{2})/hospital/patients/(${patientIdPattern})/?$`, 'i');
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

function securePortalWindow(window, navigate) {
  const contents = window.webContents;
  const allowedNavigation = (url) => isPortal(url) || (!navigate && isPortalBlob(url));

  contents.on('will-navigate', (event) => {
    if (!allowedNavigation(event.url) || navigate?.(event.url) === false) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!allowedNavigation(event.url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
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

  const handlers = {
    read: () => offline.snapshot(),
    registerPatient: (patient, draftId) => offline.registerFromOfflineWorkspace(patient, draftId),
    readRegistrationDraft: () => offline.readRegistrationDraft(),
    requestService: (input) => offline.requestServiceFromOfflineWorkspace(input),
    bookAppointment: (booking) => offline.bookFromOfflineWorkspace(booking),
    recoverBooking: (id) => offline.recoverBooking(id),
    recoverRegistration: (id) => offline.recoverRegistration(id),
    table: (key) => offline.readTable(key),
    add: (title) => offline.enqueue(title),
    event: (input) => offline.enqueue(input, 'calendar'),
    complete: (id) => offline.completeTask(id),
    discardCompletion: (id) => offline.discardTaskCompletion(id),
    message: (input) => offline.enqueueMessage(input),
    discardMessage: (id) => offline.discardFailedMessage(id),
    markAlertRead: (id) => offline.markAlertRead(id),
    note: (input) => offline.enqueueNursing(input),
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
  ipcMain.handle('doclyn-portal:offline', (event) => {
    assertPortalSender(event);
    showDisconnected();
  });
  ipcMain.handle('doclyn-portal:save-table', async (event, input) => {
    assertPortalSender(event);
    if (!/^\/(?:fr|en)\/hospital\/[a-z0-9_-]+\/?$/i.test(new URL(event.senderFrame.url).pathname)) {
      throw new Error('Ouvrez une liste hospitalière pour la télécharger.');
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
    { label: 'Hors ligne', submenu: [
      { label: 'Activer les demandes de prestations hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Télécharger le catalogue pour préparer les demandes à la caisse ?',
          detail: 'Le catalogue et les patients affectés sont conservés dans le stockage protégé. Les tarifs sont vérifiés par le serveur à la reconnexion.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withServiceRequests: true });
          void dialog.showMessageBox(window, { message: 'Les demandes de prestations sont disponibles dans l’espace hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Prestations hors ligne indisponibles', failure.message);
        }
      } },
      { label: 'Activer les rendez-vous hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Télécharger les options de réservation sur ce poste ?',
          detail: 'Les patients affectés, les praticiens et les sites sont conservés dans le stockage protégé. Le créneau est vérifié à la reconnexion.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withBooking: true });
          void dialog.showMessageBox(window, { message: 'Le formulaire de rendez-vous est prêt dans l’espace hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Rendez-vous hors ligne indisponibles', failure.message);
        }
      } },
      { label: 'Activer l’enregistrement des patients hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Autoriser l’enregistrement de nouveaux patients hors ligne ?',
          detail: 'Les fiches en attente sont conservées dans le stockage protégé. Le serveur attribue le numéro de dossier à la reconnexion.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withRegistration: true });
          void dialog.showMessageBox(window, { message: 'Le formulaire patient est disponible dans l’espace hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Enregistrement hors ligne indisponible', failure.message);
        }
      } },
      { label: 'Activer les brouillons hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Autoriser les brouillons de formulaire sur ce poste ?',
          detail: 'Ils sont conservés dans le stockage protégé pendant sept jours. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withDrafts: true });
          void dialog.showMessageBox(window, { message: 'Vous pouvez enregistrer un brouillon depuis les formulaires compatibles.' });
        } catch (failure) {
          dialog.showErrorBox('Brouillons hors ligne indisponibles', failure.message);
        }
      } },
      { label: 'Activer les listes hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Permettre le téléchargement de listes sur ce poste ?',
          detail: 'Seules les pages téléchargées depuis les modules seront conservées dans le stockage protégé. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withTables: true });
          void dialog.showMessageBox(window, { message: 'Vous pouvez télécharger une page depuis les listes hospitalières.' });
        } catch (failure) {
          dialog.showErrorBox('Listes hors ligne indisponibles', failure.message);
        }
      } },
      { label: 'Préparer automatiquement les listes hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Conserver automatiquement les pages de listes consultées sur ce poste ?',
          detail: 'Doclyn conserve jusqu’à 100 pages récentes dans le stockage SQLite protégé. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withAutomaticTables: true });
          void dialog.showMessageBox(window, { message: 'Les prochaines pages de listes consultées seront préparées automatiquement.' });
        } catch (failure) {
          dialog.showErrorBox('Listes hors ligne indisponibles', failure.message);
        }
      } },
      { label: 'Activer les tâches hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Activer les tâches hors ligne sur ce poste ?',
          detail: 'Utilisez un compte système personnel. Évitez les données de patient dans les titres. L’accès local est renouvelé quand Doclyn vérifie votre compte.',
        });
        if (response !== 0) return;
        try {
          await offline.activate();
          void dialog.showMessageBox(window, { message: 'Les tâches sont disponibles hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Activation indisponible', failure.message);
        }
      } },
      { label: 'Activer le répertoire patients hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Télécharger', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Télécharger le répertoire de vos patients affectés ?',
          detail: 'Seuls le nom et le numéro de dossier sont affichés. Activez cette option sur un poste individuel protégé par votre compte système.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withPatients: true });
          void dialog.showMessageBox(window, { message: 'Le répertoire patients est disponible hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Répertoire indisponible', failure.message);
        }
      } },
      { label: 'Activer la synthèse patient hors ligne…', click: async () => {
        const { response, checkboxChecked } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          checkboxLabel: 'Inclure les dernières constantes infirmières',
          message: 'Télécharger la synthèse clinique de vos patients affectés ?',
          detail: 'La date de naissance, le groupe sanguin, les allergies et les maladies chroniques sont conservés dans le stockage protégé. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withPatientSummary: true, withPatientVitals: checkboxChecked });
          void dialog.showMessageBox(window, { message: 'La synthèse de vos patients affectés est disponible hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Synthèse patient indisponible', failure.message);
        }
      } },
      { label: 'Activer le suivi des séjours hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Télécharger les séjours en cours de vos patients affectés ?',
          detail: 'Le site, le service, la chambre et le lit connus sont conservés dans le stockage protégé du poste.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withPatientStays: true });
          void dialog.showMessageBox(window, { message: 'Les séjours de vos patients affectés sont consultables hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Suivi des séjours indisponible', failure.message);
        }
      } },
      { label: 'Activer les notes infirmières hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Activer les notes infirmières hors ligne sur ce poste ?',
          detail: 'Les dossiers affectés et les notes en attente sont conservés dans le stockage protégé du poste. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withNursing: true });
          void dialog.showMessageBox(window, { message: 'Les notes infirmières sont disponibles hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Notes infirmières indisponibles', failure.message);
        }
      } },
      { label: 'Activer le calendrier hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Télécharger le calendrier sur ce poste ?',
          detail: 'Les titres et horaires sont conservés dans le stockage protégé du poste. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withCalendar: true });
          void dialog.showMessageBox(window, { message: 'Le calendrier est disponible hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Calendrier indisponible', failure.message);
        }
      } },
      { label: 'Activer la messagerie hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Activer les messages directs hors ligne sur ce poste ?',
          detail: 'Le répertoire des collègues et les messages en attente sont conservés dans le stockage protégé du poste. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withMessages: true });
          void dialog.showMessageBox(window, { message: 'Les messages directs sont disponibles hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Messagerie indisponible', failure.message);
        }
      } },
      { label: 'Activer l’historique des messages hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Télécharger les messages directs récents sur ce poste ?',
          detail: 'Jusqu’à 100 messages des sept derniers jours sont conservés dans le stockage protégé. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withMessageHistory: true });
          void dialog.showMessageBox(window, { message: 'L’historique des messages directs est disponible hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Historique indisponible', failure.message);
        }
      } },
      { label: 'Activer les canaux hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Activer l’envoi de messages aux canaux hors ligne ?',
          detail: 'La liste de vos canaux et les messages en attente sont conservés dans le stockage protégé du poste.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withChannels: true });
          void dialog.showMessageBox(window, { message: 'Vos canaux sont disponibles pour la rédaction hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Canaux indisponibles', failure.message);
        }
      } },
      { label: 'Activer l’historique des canaux hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Télécharger les échanges récents de vos canaux ?',
          detail: 'Jusqu’à 100 messages des sept derniers jours sont conservés dans le stockage protégé. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withChannelHistory: true });
          void dialog.showMessageBox(window, { message: 'L’historique de vos canaux est disponible hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Historique des canaux indisponible', failure.message);
        }
      } },
      { label: 'Activer les notifications hors ligne…', click: async () => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', buttons: ['Activer', 'Annuler'], defaultId: 1, cancelId: 1,
          message: 'Télécharger les dernières notifications sur ce poste ?',
          detail: 'Le texte des notifications est conservé dans le stockage protégé. Utilisez un compte système personnel.',
        });
        if (response !== 0) return;
        try {
          await offline.activate({ withAlerts: true });
          void dialog.showMessageBox(window, { message: 'Les notifications récentes sont disponibles hors ligne.' });
        } catch (failure) {
          dialog.showErrorBox('Notifications indisponibles', failure.message);
        }
      } },
      { label: 'Continuer hors connexion', click: showDisconnected },
      { label: 'Ouvrir le portail Doclyn', click: () => void openPortal() },
    ] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));

  function showDisconnected() {
    if (window.isDestroyed()) return;
    if (!loadingOfflinePage && contents.getURL() !== pathToFileURL(disconnectedPage).href) {
      const currentUrl = contents.getURL();
      if (portalLoaded && isPortal(currentUrl)) lastPortalUrl = currentUrl;
      portalLoaded = false;
      loadingOfflinePage = true;
      const patientId = new URL(lastPortalUrl).pathname.match(patientRoute)?.[2];
      void window.loadFile(disconnectedPage).then(() => {
        if (patientId && contents.getURL() === pathToFileURL(disconnectedPage).href) {
          return contents.executeJavaScript(`window.restoreLocalPatient?.(${JSON.stringify(patientId)})`);
        }
      }).catch(() => {}).finally(() => { loadingOfflinePage = false; });
    }
    void offline.synchronize(true);
  }

  async function openPortal(patientId) {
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
      const destination = typeof patientId === 'string' && patientIdFormat.test(patientId)
        ? new URL(`/${locale}/hospital/patients/${patientId}`, previous.origin).href : lastPortalUrl;
      await window.loadURL(destination);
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
    const editing = await contents.executeJavaScript(
      'Array.from(document.querySelectorAll("[data-doclyn-unsaved-input], [data-doclyn-offline-list]")).some((element) => element.getClientRects().length > 0)',
    ).catch(() => true);
    if (!editing && !window.isDestroyed() && portalLoaded && !portalAvailable && contents.getURL() === currentUrl) {
      showDisconnected();
    }
  }

  async function checkConnection() {
    if (window.isDestroyed() || opening || checking || loadingOfflinePage) return;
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
    if (portalLoaded || contents.getURL() !== pathToFileURL(disconnectedPage).href) return;
    const localView = await contents.executeJavaScript(
      portalAvailable ? 'window.updateWorkspaceConnection?.(true)' : 'window.updateWorkspaceConnection?.(false)',
    ).catch(() => undefined);
    if (portalAvailable && localView?.pending === false) await openPortal(localView.patientId);
  }

  securePortalWindow(window, (url) => {
    if (contents.getURL() !== pathToFileURL(disconnectedPage).href) return true;
    if (url === retryUrl) void openPortal();
    return false;
  });
  contents.on('did-fail-load', (_event, errorCode, _description, url, mainFrame) => {
    if (mainFrame && errorCode !== -3 && isPortal(url)) {
      portalAvailable = false;
      portalLoaded = isPortal(contents.getURL()) && portalLoaded;
      showDisconnected();
    }
  });
  contents.on('did-navigate', (_event, url, status) => {
    if (isPortal(url)) {
      portalLoaded = status >= 200 && status < 400;
      if (!portalLoaded) {
        portalAvailable = false;
        showDisconnected();
      }
    }
  });

  const timer = setInterval(async () => {
    await checkConnection();
    if (!window.isDestroyed() && portalAvailable) void offline.synchronize(!portalLoaded);
  }, 5000);
  contents.on('did-finish-load', () => {
    if (portalLoaded) void offline.synchronize(false);
  });
  window.on('closed', () => {
    clearInterval(timer);
    offline.close();
    cookies.removeListener('changed', onCookieChanged);
    ipcMain.removeHandler('doclyn-portal:status');
    ipcMain.removeHandler('doclyn-portal:offline');
    ipcMain.removeHandler('doclyn-portal:save-table');
    ipcMain.removeHandler('doclyn-portal:read-table');
    ipcMain.removeHandler('doclyn-portal:read-patient');
    ipcMain.removeHandler('doclyn-portal:register-patient');
    ipcMain.removeHandler('doclyn-portal:queue-booking');
    for (const name of Object.keys(draftHandlers)) ipcMain.removeHandler(`doclyn-portal:${name}`);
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
