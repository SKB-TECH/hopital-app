import { createHash, randomUUID } from 'node:crypto';
import { createOfflineStore } from './offline-store.js';

const draftRetention = 7 * 24 * 60 * 60 * 1000;
const lease = 8 * 60 * 60 * 1000;
const api = '/api/proxy/api/v1';
const openTaskStatuses = ['PENDING', 'IN_PROGRESS', 'IN_REVIEW'];

export function createOfflineTasks({ file, databaseFile, safeStorage, fetch, origin, now = Date.now }) {
  let busy;
  let activating = false;
  let sessionRevision = 0;
  let online = false;
  let issue = '';

  const store = createOfflineStore({ legacyFile: file, databaseFile, safeStorage });
  const { available: secureStorageAvailable, read, write } = store;

  async function request(path, body) {
    return fetch(`${origin}${api}${path}`, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }),
    });
  }

  async function account(refresh = false) {
    let response = await request('/auth/me');
    if (response.status === 401 && refresh && (await request('/auth/refresh', {})).ok) {
      response = await request('/auth/me');
    }
    if (!response.ok) return { status: response.status };
    return { status: response.status, user: await response.json() };
  }

  function matches(state, user) {
    return state.ownerId === user.id && state.organizationId === user.organizationId;
  }

  async function tasks() {
    const result = await request('/workspace/tasks');
    if (!result.ok) throw Object.assign(new Error('Impossible de vérifier les droits d’accès aux tâches.'), { status: result.status });
    const rows = await result.json();
    if (!Array.isArray(rows)) throw new Error('Réponse inattendue pour les tâches.');
    return rows.slice(0, 100).map(({ id, title, status, scheduledAt, revision }) => ({ id, title, status, scheduledAt, revision }));
  }

  async function calendarIndex(owner) {
    const response = await request('/workspace/calendar/offline');
    if ([403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Le calendrier est momentanément indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.rows)) throw new Error('Réponse inattendue pour le calendrier.');
    const rows = data.rows.slice(0, 200).map(({ id, kind, title, scheduledAt, status }) => ({
      id, kind, title, scheduledAt, status,
    }));
    return { rows, truncated: data.truncated === true, verifiedUntil: now() + lease };
  }

  async function messageDirectory(owner, kind) {
    const response = await request(`/workspace/${kind}/offline`);
    if ([403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Le répertoire de messagerie est momentanément indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.rows)) throw new Error('Réponse inattendue pour le répertoire de messagerie.');
    return {
      rows: data.rows.slice(0, kind === 'channels' ? 200 : 500).map(({ id, name }) => ({ id, name })),
      truncated: data.truncated === true, verifiedUntil: now() + lease,
    };
  }

  async function messageHistory(owner, kind = 'messages') {
    const response = await request(`/workspace/${kind}/offline-history`);
    if ([403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('L’historique des messages est momentanément indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.rows)) throw new Error('Réponse inattendue pour l’historique des messages.');
    return {
      rows: data.rows.slice(0, 100).map(({ id, body, mine, createdAt, contactId, contactName, channelId, channelName, senderName }) => ({
        id, body, mine, createdAt, ...(kind === 'channels' ? { channelId, channelName, senderName } : { contactId, contactName }),
      })),
      truncated: data.truncated === true, verifiedUntil: now() + lease,
    };
  }

  async function alertsIndex(owner) {
    const response = await request('/workspace/notifications/offline');
    if ([403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Les notifications sont momentanément indisponibles.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.rows)) throw new Error('Réponse inattendue pour les notifications.');
    return {
      rows: data.rows.slice(0, 100).map(({ id, subject, body, createdAt, status }) => ({ id, subject, body, createdAt, status })),
      truncated: data.truncated === true, verifiedUntil: now() + lease,
    };
  }

  async function patientIndex(owner) {
    const response = await request('/patients/offline-index');
    if (response.status === 403) return null;
    if (!response.ok) throw new Error('Répertoire des patients indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.patients)) throw new Error('Répertoire des patients invalide.');
    const rows = data.patients.slice(0, 200).map(({ id, name, medicalRecordNumber }) => ({ id, name, medicalRecordNumber }));
    return { rows, truncated: data.truncated === true, verifiedUntil: now() + lease };
  }

  async function patientSummary(owner, includeVitals = false) {
    const response = await request('/patients/offline-summary' + (includeVitals ? '?vitals=true' : ''));
    if ([403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('La synthèse des patients est momentanément indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.patients) || !Number.isFinite(Date.parse(data.generatedAt))) {
      throw new Error('Réponse inattendue pour la synthèse des patients.');
    }
    return {
      rows: data.patients.slice(0, 200).map(({ id, dateOfBirth, bloodGroup, allergies, chronicConditions, latestVitals }) => ({
        id, dateOfBirth, bloodGroup, allergies, chronicConditions,
        ...(includeVitals && data.vitalsIncluded === true && { latestVitals }),
      })),
      generatedAt: data.generatedAt, vitalsIncluded: includeVitals && data.vitalsIncluded === true, verifiedUntil: now() + lease,
    };
  }

  async function patientStays(owner) {
    const response = await request('/patients/offline-stays');
    if ([403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Les séjours sont momentanément indisponibles.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.stays) || !Number.isFinite(Date.parse(data.generatedAt))) {
      throw new Error('Réponse inattendue pour les séjours.');
    }
    return {
      rows: data.stays.slice(0, 200).map(({ patientId, admittedAt, facilityName, wardName, roomNumber, bedCode }) => ({
        patientId, admittedAt, facilityName, wardName, roomNumber, bedCode,
      })),
      generatedAt: data.generatedAt, verifiedUntil: now() + lease,
    };
  }

  async function nursingIndex(owner) {
    const response = await request('/nursing/notes/offline');
    if (response.status === 403) return null;
    if (!response.ok) throw new Error('Liste des patients pour les notes infirmières indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.patientIds)) throw new Error('Liste des patients invalide.');
    const patients = Array.isArray(data.patients)
      ? data.patients.map(({ id, admissionId }) => ({ id, admissionId: admissionId ?? null }))
      : data.patientIds.map((id) => ({ id, admissionId: null }));
    return { patients, supportsVitals: data.supportsVitals === true, verifiedUntil: now() + lease };
  }

  function nursingPatients(index) {
    return index?.patients ?? index?.patientIds?.map((id) => ({ id, admissionId: null })) ?? [];
  }

  function recentTables(state) {
    return state?.tablesEnabled && now() < state.verifiedUntil
      ? (state.tables ?? []).filter(({ savedAt }) => now() - savedAt < lease && savedAt <= now())
      : [];
  }

  function tableScope(key, pageSize, filters) {
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([pageSize, filters.some(Boolean) ? filters : []])).digest('hex');
    return `${key}:${fingerprint}`;
  }

  function readPortalTable({ userId, key, pageSize, filters }) {
    const state = read();
    if (!state || state.ownerId !== userId) return [];
    const scope = tableScope(key, pageSize, filters);
    return recentTables(state)
      .filter((table) => table.listKey === scope)
      .sort((left, right) => left.page - right.page);
  }

  async function saveTable(input) {
    const state = read();
    if (input?.automatic === true && !state?.automaticTablesEnabled) return;
    if (!state?.tablesEnabled) throw new Error('Activez les listes hors ligne dans le menu Hors ligne.');
    const revision = sessionRevision;
    const { user } = await account();
    const current = read();
    if (revision !== sessionRevision || !user || user.id !== input?.userId || !current?.tablesEnabled
        || !matches(current, user) || now() >= current.verifiedUntil) {
      throw new Error('Reconnectez-vous avec le compte qui a activé les listes hors ligne.');
    }

    const { key, title, columns, rows, page, pageSize = 50, filters = [] } = input;
    if (typeof key !== 'string' || !/^[a-z0-9_-]+:[a-z0-9_-]+$/i.test(key) || key.length > 120
      || typeof title !== 'string' || title.length > 180
      || !Number.isInteger(page) || page < 1
      || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100
      || !Array.isArray(filters) || filters.length > 4
      || filters.some((filter) => typeof filter !== 'string' || filter.length > 1000)
      || !Array.isArray(columns) || !columns.length || columns.length > 32
      || columns.some((column) => typeof column !== 'string' || column.length > 120)
      || !Array.isArray(rows) || rows.length > 100
      || rows.some((row) => !Array.isArray(row) || row.length !== columns.length
        || row.some((cell) => typeof cell !== 'string' || cell.length > 500))) {
      throw new Error('La liste dépasse les limites du téléchargement hors ligne.');
    }
    const filtered = filters.some(Boolean);
    const listKey = tableScope(key, pageSize, filters);
    const table = { key: `${listKey}:${page}`, listKey, title, columns, rows, page, pageSize, filtered, savedAt: now() };
    if (Buffer.byteLength(JSON.stringify(table), 'utf8') > 128 * 1024) {
      throw new Error('La liste est trop volumineuse. Réduisez le nombre de lignes par page.');
    }
    const previousPages = recentTables(current).filter((entry) =>
      entry.key !== table.key && !(!filtered && pageSize === 50 && entry.page === page
        && (entry.key === key || entry.key === `${key}:${page}`)));
    const tables = [table, ...previousPages].slice(0, 100);
    write({ ...current, tables });
  }

  function readPortalPatient(userId, patientId) {
    const state = read();
    const time = now();
    if (!state || state.ownerId !== userId || !(time < state.verifiedUntil)
        || !state.patientIndexEnabled || !(time < state.patientIndex?.verifiedUntil)) return null;
    const identity = state.patientIndex.rows.find(({ id }) => id === patientId);
    if (!identity) return null;
    const summary = state.patientSummaryEnabled && time < state.patientSummary?.verifiedUntil
      ? state.patientSummary : null;
    const staySnapshot = state.patientStaysEnabled && time < state.patientStays?.verifiedUntil
      ? state.patientStays : null;
    const stays = staySnapshot?.rows.filter((stay) => stay.patientId === patientId) ?? null;
    const staysGeneratedAt = staySnapshot?.generatedAt;
    const patientSummary = summary?.rows.find(({ id }) => id === patientId);
    if (!patientSummary) return { identity, summary: null, generatedAt: undefined, stays, staysGeneratedAt };
    const { latestVitals, ...clinical } = patientSummary;
    return { identity, summary: { ...clinical, ...(summary.vitalsIncluded === true && latestVitals && { latestVitals }) },
      generatedAt: summary.generatedAt, stays, staysGeneratedAt };
  }

  function readTable(key) {
    return store.readDownloadedTable(key, now(), lease);
  }

  async function bookingOptions(owner) {
    const result = await request('/appointments/book/offline');
    if ([401, 403, 404].includes(result.status)) return null;
    if (!result.ok) throw new Error('Les options de rendez-vous sont momentanément indisponibles.');
    const data = await result.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.practitioners) || !Array.isArray(data.facilities)) {
      throw new Error('Réponse inattendue pour les options de rendez-vous.');
    }
    return {
      practitioners: data.practitioners.slice(0, 200).map(({ id, name }) => ({ id, name })),
      facilities: data.facilities.slice(0, 100).map(({ id, name, timezone }) => ({ id, name, timezone })),
      truncated: data.truncated === true,
      verifiedUntil: now() + lease,
    };
  }

  function bookFromOfflineWorkspace(booking) {
    const state = read();
    const options = state?.bookingOptions;
    const patients = state?.patientIndex;
    if (!state?.bookingEnabled || !options || now() >= options.verifiedUntil || !patients || now() >= patients.verifiedUntil) {
      throw new Error('Reconnectez-vous pour mettre à jour les options de rendez-vous.');
    }
    if (!options.practitioners.some(({ id }) => id === booking?.practitionerId)
      || !options.facilities.some(({ id }) => id === booking?.facilityId)) {
      throw new Error('Le praticien ou le site n’est plus disponible hors ligne.');
    }
    const target = resolveOfflinePatient(state, booking);
    enqueueBooking({
      userId: state.ownerId,
      booking: { ...booking, patientId: target.patientId },
      registrationLink: target.registrationLink,
      patientLabel: target.patientLabel,
    });
    return snapshot();
  }

  function resolveOfflinePatient(state, input) {
    const reference = input?.patientRegistration;
    const queued = reference && state.pending.find((item) => item.kind === 'patient-registration'
      && (item.registrationLink ?? item.id) === reference && item.status === 'pending');
    if (queued) {
      return { registrationLink: reference, patientLabel: queued.patient.firstName + ' ' + queued.patient.lastName };
    }
    const receipt = (state.registrationReceipts ?? []).find((row) => row.patientId && now() - row.savedAt < lease
      && (reference ? row.registrationLink === reference : row.patientId === input?.patientId));
    if (receipt) return { patientId: receipt.patientId, patientLabel: receipt.name };
    const assigned = state.patientIndex?.rows.find(({ id }) => id === input?.patientId);
    if (!assigned) throw new Error('Le patient n’est plus disponible hors ligne.');
    return { patientId: assigned.id, patientLabel: assigned.name };
  }

  async function serviceCatalog(owner) {
    const result = await request('/pricing/service-requests/offline');
    if ([401, 403, 404].includes(result.status)) return null;
    if (!result.ok) throw new Error('Le catalogue des prestations est momentanément indisponible.');
    const data = await result.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.services) || !Array.isArray(data.facilities)) throw new Error('Catalogue des prestations invalide.');
    return {
      services: data.services.slice(0, 500).map(({ code, name, category }) => ({ code, name, category })),
      facilities: data.facilities.slice(0, 100).map(({ id, name }) => ({ id, name })),
      truncated: data.truncated === true,
      verifiedUntil: now() + lease,
    };
  }

  function requestServiceFromOfflineWorkspace(input) {
    const state = read();
    const catalog = state?.serviceCatalog;
    if (!state?.serviceRequestsEnabled || now() >= state.verifiedUntil || !catalog
      || now() >= catalog.verifiedUntil || !state.patientIndex || now() >= state.patientIndex.verifiedUntil) {
      throw new Error('Reconnectez-vous pour mettre à jour le catalogue et le répertoire patient.');
    }
    if (!catalog.facilities.some(({ id }) => id === input?.facilityId)) throw new Error('Choisissez un site disponible.');
    const { patientId, registrationLink, patientLabel } = resolveOfflinePatient(state, input);
    const { services, facilityId } = input;
    if (!Array.isArray(services) || !services.length || services.length > 20
      || services.some((line) => !line || !catalog.services.some(({ code }) => code === line.code)
        || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 1000)
      || new Set(services.map(({ code }) => code)).size !== services.length) {
      throw new Error('Sélectionnez jusqu’à 20 prestations différentes avec des quantités valides.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente.');
    const lines = services.map(({ code, quantity }) => ({ code, quantity })).sort((left, right) => left.code.localeCompare(right.code));
    if (state.pending.some((item) => item.kind === 'service-request' && item.status === 'pending'
      && item.registrationLink === registrationLink && item.serviceRequest.patientId === patientId
      && item.serviceRequest.facilityId === facilityId && JSON.stringify(item.serviceRequest.services) === JSON.stringify(lines))) {
      throw new Error('Cette demande est déjà dans la file d’attente.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'service-request', status: 'pending', registrationLink, patientLabel,
      serviceRequest: { patientId, facilityId, services: lines },
    }] });
    return snapshot();
  }

  async function registrationAccess(owner) {
    const response = await request('/patients/offline-registration');
    if ([401, 403, 404].includes(response.status)) return 0;
    if (!response.ok) throw new Error('La vérification des droits patient est indisponible.');
    const access = await response.json();
    return matches(owner, { id: access.ownerId, organizationId: access.organizationId }) ? now() + lease : 0;
  }

  function offlineRegistrationState() {
    const state = read();
    if (!state?.registrationEnabled || now() >= state.verifiedUntil
      || !(now() < state.registrationVerifiedUntil)) {
      throw new Error('Reconnectez-vous pour renouveler le droit d’enregistrer des patients.');
    }
    return state;
  }

  function readRegistrationDraft() {
    const state = offlineRegistrationState();
    return readDraft(state.ownerId, 'patients:patients');
  }

  function registerFromOfflineWorkspace(patient, draftId) {
    const state = offlineRegistrationState();
    if (draftId && readDraft(state.ownerId, 'patients:patients')?.id !== draftId) {
      throw new Error('Le brouillon patient a changé. Rouvrez-le avant de le transmettre.');
    }
    enqueueRegistration({ userId: state.ownerId, patient, draftId });
    return snapshot();
  }

  function recentDrafts(state) {
    return (state?.drafts ?? []).filter(({ savedAt }) => savedAt <= now() && now() - savedAt < draftRetention);
  }

  function draftState(userId) {
    const state = read();
    if (!state?.draftsEnabled || state.ownerId !== userId || now() >= state.verifiedUntil) {
      throw new Error('Activez les brouillons hors ligne avec votre compte Doclyn.');
    }
    return state;
  }

  function saveDraft(input) {
    const state = draftState(input?.userId);
    const { key, title, fields } = input;
    if (typeof key !== 'string' || !/^[a-z0-9_-]+:[a-z0-9_-]+$/i.test(key) || key.length > 120
      || typeof title !== 'string' || title.length > 180 || !fields || typeof fields !== 'object' || Array.isArray(fields)
      || Object.keys(fields).length > 100 || Object.entries(fields).some(([name, value]) =>
        !/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(name) || /password|secret|token|credential|pin/i.test(name)
        || !(typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
          || (typeof value === 'string' && value.length <= 24000)
          || (Array.isArray(value) && value.length <= 200
            && value.every((item) => typeof item === 'string' && item.length <= 1000))))) {
      throw new Error('Ce brouillon contient des champs qui ne peuvent pas être enregistrés sur le poste.');
    }
    const previous = recentDrafts(state).find((item) => item.key === key);
    if (previous && (previous.registrationLink || input.preserveExisting === true) && previous.id !== input.previousDraftId) {
      throw new Error('Reprenez le brouillon existant avant de sauvegarder des modifications.');
    }
    const draft = { key, title, fields, savedAt: now(), id: randomUUID(),
      ...(previous?.registrationLink && { registrationLink: previous.registrationLink }),
    };
    if (Buffer.byteLength(JSON.stringify(draft), 'utf8') > 128 * 1024) {
      throw new Error('Le brouillon est trop volumineux.');
    }
    const drafts = recentDrafts(state).filter((item) => item.key !== key);
    if (drafts.length >= 20) throw new Error('Terminez un brouillon avant d’en ajouter un autre.');
    write({ ...state, drafts: [draft, ...drafts] });
    return draft;
  }

  function readDraft(userId, key) {
    const state = draftState(userId);
    return recentDrafts(state).find((draft) => draft.key === key) ?? null;
  }

  function removeDraft(userId, key, id) {
    const state = draftState(userId);
    write({ ...state, drafts: recentDrafts(state).filter((draft) => draft.key !== key || draft.id !== id) });
  }

  function enqueueRegistration(input) {
    const state = draftState(input?.userId);
    const allowed = new Set([
      'firstName', 'lastName', 'dateOfBirth', 'gender', 'nationality', 'maritalStatus',
      'phone', 'email', 'address', 'emergencyContact', 'bloodGroup',
    ]);
    const patient = input.patient;
    if (!patient || typeof patient !== 'object' || Array.isArray(patient)
      || !['firstName', 'lastName'].every((key) => typeof patient[key] === 'string' && patient[key].trim())
      || Object.entries(patient).some(([key, value]) => !allowed.has(key) ||
        !(['address', 'emergencyContact'].includes(key)
          ? value && typeof value === 'object' && !Array.isArray(value)
            && Object.values(value).every((part) => typeof part === 'string')
          : typeof value === 'string'))
      || Buffer.byteLength(JSON.stringify(patient)) > 32000) {
      throw new Error('Vérifiez les champs de la fiche patient. Ajoutez la photo après la synchronisation.');
    }
    if (patient.phone && !/^\+?[0-9](?:[0-9 .()-]{5,18}[0-9])?$/.test(patient.phone)) {
      throw new Error('Le numéro de téléphone est invalide.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente.');
    if (state.pending.some((item) => item.kind === 'patient-registration'
      && JSON.stringify(item.patient) === JSON.stringify(patient))) {
      throw new Error('Cette fiche est déjà dans la file d’attente.');
    }
    const draftKey = 'patients:patients';
    const restored = recentDrafts(state).find((draft) => draft.key === draftKey && draft.id === input.draftId);
    const id = randomUUID();
    write({ ...state,
      pending: [...state.pending, { id, kind: 'patient-registration', patient, status: 'pending',
        registrationLink: restored?.registrationLink ?? id }],
      drafts: recentDrafts(state).filter((draft) => draft.key !== draftKey || draft.id !== input.draftId),
    });
  }

  function recoverRegistration(id) {
    if (busy) throw new Error('Une synchronisation est en cours. Réessayez dans un instant.');
    const state = read();
    if (!state?.draftsEnabled || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    const item = state.pending.find((row) => row.kind === 'patient-registration' && row.id === id && row.status === 'failed');
    if (!item) throw new Error('Ce dossier ne peut pas être repris.');
    const key = 'patients:patients';
    const drafts = recentDrafts(state);
    if (drafts.length >= 20 || drafts.some((row) => row.key === key)) {
      throw new Error('Terminez ou retirez le brouillon patient existant avant de reprendre cette fiche.');
    }
    const fields = Object.fromEntries(Object.entries(item.patient).map(([name, value]) =>
      [name, typeof value === 'object' ? JSON.stringify(value) : value]));
    write({ ...state, pending: state.pending.filter((row) => row.id !== id), drafts: [
      { key, title: 'Patients · Fiche à corriger', fields, savedAt: now(), id: randomUUID(),
        registrationLink: item.registrationLink ?? item.id }, ...drafts,
    ] });
    return snapshot();
  }

  function enqueueBooking(input) {
    const state = draftState(input?.userId);
    const booking = input.booking;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const registrationLink = input.registrationLink;
    if (!booking || (!registrationLink && !uuid.test(booking.patientId)) || !uuid.test(booking.practitionerId)
      || (booking.facilityId && !uuid.test(booking.facilityId))
      || typeof booking.scheduledAt !== 'string' || !Number.isFinite(Date.parse(booking.scheduledAt))
      || Date.parse(booking.scheduledAt) <= now()) {
      throw new Error('Sélectionnez le patient, le praticien et un créneau à venir.');
    }
    const { patientId, practitionerId, facilityId, scheduledAt, durationMinutes, type, priority, reason, notes } = booking;
    if ((durationMinutes !== undefined && (!Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 480))
      || (priority !== undefined && (!Number.isInteger(priority) || priority < 0 || priority > 10))
      || (reason !== undefined && (typeof reason !== 'string' || reason.length > 1500))
      || (notes !== undefined && (typeof notes !== 'string' || notes.length > 4000))
      || (type !== undefined && !['CONSULTATION', 'FOLLOW_UP', 'LABORATORY', 'SURGERY', 'VACCINATION', 'HOSPITALIZATION_REVIEW'].includes(type))) {
      throw new Error('Vérifiez la durée, le type, la priorité et la longueur des notes.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente.');
    if (state.pending.some((item) => item.kind === 'appointment-booking'
      && (registrationLink ? item.registrationLink === registrationLink : item.booking.patientId === patientId)
      && item.booking.practitionerId === practitionerId
      && Date.parse(item.booking.scheduledAt) === Date.parse(scheduledAt))) {
      throw new Error('Ce rendez-vous est déjà dans la file d’attente.');
    }
    const data = { patientId, practitionerId, facilityId, scheduledAt, durationMinutes, type, priority, reason, notes };
    write({ ...state,
      pending: [...state.pending, { id: randomUUID(), kind: 'appointment-booking', booking: data, registrationLink, patientLabel: input.patientLabel, status: 'pending' }],
      drafts: recentDrafts(state).filter((draft) => draft.key !== 'appointments:secure-booking' || draft.id !== input.draftId),
    });
  }

  function recoverBooking(id) {
    if (busy) throw new Error('Une synchronisation est en cours.');
    const state = read();
    if (!state?.draftsEnabled || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    const item = state.pending.find((row) => row.kind === 'appointment-booking' && row.id === id && row.status === 'failed');
    if (!item) throw new Error('Ce rendez-vous ne peut pas être repris.');
    const key = 'appointments:secure-booking';
    const drafts = recentDrafts(state);
    if (drafts.length >= 20 || drafts.some((row) => row.key === key)) {
      throw new Error('Terminez ou retirez le brouillon de réservation existant avant de reprendre ce rendez-vous.');
    }
    const { scheduledAt, ...fields } = item.booking;
    const slot = new Date(scheduledAt);
    fields.slotStart = new Date(slot.getTime() - slot.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    write({ ...state, pending: state.pending.filter((row) => row.id !== id), drafts: [
      { key, title: 'Rendez-vous · Réservation à vérifier', fields, savedAt: now(), id: randomUUID() }, ...drafts,
    ] });
    return snapshot();
  }

  function snapshot() {
    const state = read();
    const available = Boolean(state && now() < state.verifiedUntil);
    const patients = available && state.patientIndex && now() < state.patientIndex.verifiedUntil ? state.patientIndex : null;
    const options = available && patients && state.bookingOptions
      && now() < state.bookingOptions.verifiedUntil ? state.bookingOptions : null;
    const catalog = available && patients && state.serviceCatalog
      && now() < state.serviceCatalog.verifiedUntil ? state.serviceCatalog : null;
    const recentPatients = available ? (state.registrationReceipts ?? [])
      .filter(({ patientId, savedAt }) => patientId && now() - savedAt < lease)
      .map(({ patientId, name, medicalRecordNumber }) => ({ id: patientId, name, medicalRecordNumber })) : [];
    const pendingPatients = available ? state.pending.filter((item) => item.kind === 'patient-registration' && item.status === 'pending')
      .map((item) => ({ id: item.registrationLink ?? item.id, name: item.patient.firstName + ' ' + item.patient.lastName })) : [];
    const nursing = available && state.nursingIndex && now() < state.nursingIndex.verifiedUntil ? state.nursingIndex : null;
    const calendar = available && state.calendarIndex && now() < state.calendarIndex.verifiedUntil ? state.calendarIndex : null;
    const pendingCalendar = available ? state.pending.filter((item) =>
      item.kind === 'calendar' || (calendar && !item.kind && item.scheduledAt)) : [];
    const completions = available ? state.pending.filter(({ kind }) => kind === 'task-completion') : [];
    const completionStatus = new Map(completions.map(({ taskId, status }) => [taskId, status]));
    const contacts = available && state.contactsIndex && now() < state.contactsIndex.verifiedUntil ? state.contactsIndex : null;
    const channels = available && state.channelsIndex && now() < state.channelsIndex.verifiedUntil ? state.channelsIndex : null;
    const history = available && state.messageHistory && now() < state.messageHistory.verifiedUntil ? state.messageHistory : null;
    const channelHistory = available && channels && state.channelHistory
      && now() < state.channelHistory.verifiedUntil ? state.channelHistory : null;
    const channelIds = new Set(channels?.rows.map(({ id }) => id));
    const alerts = available && state.alertsIndex && now() < state.alertsIndex.verifiedUntil ? state.alertsIndex : null;
    const readStatuses = new Map(available ? state.pending.filter(({ kind }) => kind === 'alert-read')
      .map(({ alertId, status }) => [alertId, status]) : []);
    const summary = available && patients && state.patientSummary
      && now() < state.patientSummary.verifiedUntil ? state.patientSummary : null;
    const stays = available && patients && state.patientStays
      && now() < state.patientStays.verifiedUntil ? state.patientStays : null;
    const patientRows = patients?.rows ?? [];
    return {
      available, online, issue, hasSetup: Boolean(state),
      serviceRequestsEnabled: available && state.serviceRequestsEnabled === true,
      serviceCatalog: catalog && {
        pendingPatients, recentPatients, services: catalog.services, facilities: catalog.facilities,
        truncated: catalog.truncated || patients.truncated,
      },
      serviceRequests: available ? state.pending.filter(({ kind }) => kind === 'service-request')
        .map(({ id, serviceRequest, status, reviewReason, registrationLink, patientLabel }) => ({
          id, count: serviceRequest.services.length, status, reviewReason, waitingForPatient: Boolean(registrationLink), patientLabel,
        })) : [],
      serviceRequestReceipts: available ? (state.serviceRequestReceipts ?? []).filter(({ savedAt }) => now() - savedAt < lease) : [],
      bookingEnabled: available && state.bookingEnabled === true,
      bookingOptions: options && {
        pendingPatients, recentPatients,
        practitioners: options.practitioners,
        facilities: options.facilities,
        truncated: options.truncated || patients.truncated,
      },
      bookings: available ? state.pending.filter(({ kind }) => kind === 'appointment-booking')
        .map(({ id, booking, status, reviewReason, registrationLink, patientLabel }) => ({
          id, scheduledAt: booking.scheduledAt, status, reviewReason, waitingForPatient: Boolean(registrationLink), patientLabel,
        })) : [],
      bookingReceipts: available ? (state.bookingReceipts ?? []).filter(({ savedAt }) => now() - savedAt < lease) : [],
      registrationEnabled: available && state.registrationEnabled === true,
      canRegisterPatient: available && state.registrationEnabled === true && now() < state.registrationVerifiedUntil,
      registrations: available ? state.pending.filter(({ kind }) => kind === 'patient-registration')
        .map(({ id, patient, status, reviewReason }) => ({ id, name: patient.firstName + ' ' + patient.lastName, status, reviewReason })) : [],
      registrationReceipts: available ? (state.registrationReceipts ?? [])
        .filter(({ savedAt }) => now() - savedAt < lease)
        .map(({ id, medicalRecordNumber, name }) => ({ id, medicalRecordNumber, name })) : [],
      drafts: available ? recentDrafts(state).map(({ key, title, savedAt }) => ({ key, title, savedAt })) : [],
      tables: recentTables(state).map(({ key, listKey, title, page, pageSize, filtered, savedAt }) => ({ key, listKey, title, page, pageSize, filtered, savedAt })),
      patientsEnabled: available && state.patientIndexEnabled === true,
      patients: patients && { rows: patients.rows, truncated: patients.truncated },
      patientSummaryEnabled: available && state.patientSummaryEnabled === true,
      patientSummary: summary && {
        rows: summary.rows.filter(({ id }) => patientRows.some((row) => row.id === id)),
        generatedAt: summary.generatedAt,
        vitalsIncluded: summary.vitalsIncluded === true,
      },
      patientStaysEnabled: available && state.patientStaysEnabled === true,
      patientStays: stays && {
        rows: stays.rows.filter(({ patientId }) => patientRows.some(({ id }) => id === patientId)),
        generatedAt: stays.generatedAt,
      },
      calendarEnabled: available && state.calendarEnabled === true,
      calendar: (calendar || pendingCalendar.length > 0) ? {
        rows: (calendar?.rows ?? []).filter(({ id }) => !state.pending.some((item) => item.id === id)).concat(
          pendingCalendar.map(({ id, kind, title, scheduledAt, status }) => ({
            id, title, scheduledAt, status, kind: kind ?? 'tasks',
          })),
        ).map((row) => row.kind === 'tasks' && completionStatus.has(row.id)
          ? { ...row, status: completionStatus.get(row.id) === 'failed' ? 'failed' : 'done-pending' } : row)
          .sort((left, right) => Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt)),
        truncated: calendar?.truncated === true, cached: Boolean(calendar),
      } : null,
      tasks: available ? state.tasks.map(({ id, title, scheduledAt, status, revision }) => ({
        id, title, scheduledAt, status, completion: completionStatus.get(id),
        canComplete: Boolean(revision && openTaskStatuses.includes(status) && !completionStatus.has(id)),
      })) : [],
      missingTaskCompletions: available ? completions.filter(({ taskId }) =>
        !state.tasks.some(({ id }) => id === taskId)).map(({ taskId, status }) => ({ taskId, status })) : [],
      messagesEnabled: available && state.messagesEnabled === true,
      alertsEnabled: available && state.alertsEnabled === true,
      alerts: alerts && {
        rows: alerts.rows.map((row) => ({ ...row, localRead: readStatuses.get(row.id) })),
        truncated: alerts.truncated,
      },
      channelsEnabled: available && state.channelsEnabled === true,
      channels: channels && { rows: channels.rows, truncated: channels.truncated },
      contacts: contacts && { rows: contacts.rows, truncated: contacts.truncated },
      messageHistoryEnabled: available && state.messageHistoryEnabled === true,
      messageHistory: history && {
        rows: history.rows.filter(({ createdAt }) => Date.parse(createdAt) >= now() - 7 * 86400000),
        truncated: history.truncated,
      },
      channelHistoryEnabled: available && state.channelHistoryEnabled === true,
      channelHistory: channelHistory && {
        rows: channelHistory.rows.filter(({ createdAt, channelId }) =>
          channelIds.has(channelId) && Date.parse(createdAt) >= now() - 7 * 86400000),
        truncated: channelHistory.truncated,
      },
      lastMessageSync: available ? state.lastMessageSync : null,
      pendingMessages: available ? state.pending.filter(({ kind }) => kind === 'message').map((item) => {
        const directory = item.channelId ? channels : contacts;
        const destination = directory?.rows.find(({ id }) => id === (item.channelId ?? item.recipientId));
        const name = destination ? (item.channelId ? '# ' : '') + destination.name : undefined;
        return { id: item.id, name, channel: Boolean(item.channelId), body: item.body, status: item.status };
      }) : [],
      nursingEnabled: available && state.nursingEnabled === true,
      nursingPatients: nursing && patients ? patientRows.flatMap((patient) => {
        const context = nursingPatients(nursing).find(({ id }) => id === patient.id);
        return context ? [{ ...patient, admissionId: context.admissionId }] : [];
      }) : null,
      nursingVitalsEnabled: nursing?.supportsVitals === true,
      lastNursingSync: available ? state.lastNursingSync : null,
      pendingNotes: available ? state.pending.filter(({ kind }) => kind === 'nursing-note').map((item) => {
        const patient = patientRows.find(({ id }) => id === item.patientId);
        return { id: item.id, patientName: patient?.name, note: patient ? item.note : undefined, vitals: patient ? item.vitals : undefined,
          recordedAt: item.recordedAt, status: item.status, reviewReason: item.reviewReason };
      }) : [],
      pending: available ? state.pending.filter(({ kind }) => !kind).map(({ id, title, status, scheduledAt }) => ({ id, title, status, scheduledAt })) : [],
    };
  }

  async function activate({ withPatients = false, withNursing = false, withCalendar = false, withMessages = false, withMessageHistory = false, withChannels = false, withChannelHistory = false, withAlerts = false, withPatientSummary = false, withPatientVitals = false, withPatientStays = false, withTables = false, withAutomaticTables = false, withDrafts = false, withRegistration = false, withBooking = false, withServiceRequests = false } = {}) {
    if (activating) throw new Error('Une activation est déjà en cours.');
    activating = true;
    try {
      await busy;
      if (!secureStorageAvailable()) throw new Error('Le stockage protégé du système doit être disponible.');
      const revision = sessionRevision;
      const { user } = await account();
      if (!user?.id || !user.organizationId) throw new Error('Connectez-vous à Doclyn pour activer le travail hors ligne.');
      const previous = read();
      const sameAccount = previous && matches(previous, user);
      if (previous && !sameAccount && (previous.pending.length || recentDrafts(previous).length)) {
        throw new Error('Reconnectez le compte qui possède les éléments en attente sur ce poste.');
      }
      const currentTasks = await tasks();
      withPatients ||= withNursing || withPatientSummary || withPatientStays || withBooking || withServiceRequests;
      const owner = { ownerId: user.id, organizationId: user.organizationId };
      const registrationVerifiedUntil = withRegistration ? await registrationAccess(owner)
        : sameAccount ? previous.registrationVerifiedUntil : 0;
      if (withRegistration && !registrationVerifiedUntil) throw new Error('Votre compte ne peut pas activer l’enregistrement patient.');
      const catalog = withServiceRequests ? await serviceCatalog(owner) : sameAccount ? previous.serviceCatalog : null;
      if (withServiceRequests && !catalog) throw new Error('Votre compte ne peut pas activer les demandes de prestations.');
      const options = withBooking ? await bookingOptions(owner) : sameAccount ? previous.bookingOptions : null;
      if (withBooking && !options) throw new Error('Votre compte ne peut pas activer les rendez-vous hors ligne.');
      const calendar = withCalendar ? await calendarIndex(owner) : sameAccount ? previous.calendarIndex : null;
      if (withCalendar && !calendar) throw new Error('Le calendrier hors ligne est indisponible pour ce compte.');
      withMessages ||= withMessageHistory;
      const history = withMessageHistory ? await messageHistory(owner) : sameAccount ? previous.messageHistory : null;
      if (withMessageHistory && !history) throw new Error('L’historique hors ligne est indisponible pour ce compte.');
      const contacts = withMessages ? await messageDirectory(owner, 'contacts') : sameAccount ? previous.contactsIndex : null;
      if (withMessages && !contacts) throw new Error('La messagerie hors ligne est indisponible pour ce compte.');
      withChannels ||= withChannelHistory;
      const channelHistory = withChannelHistory ? await messageHistory(owner, 'channels') : sameAccount ? previous.channelHistory : null;
      if (withChannelHistory && !channelHistory) throw new Error('L’historique des canaux est indisponible pour ce compte.');
      const channels = withChannels ? await messageDirectory(owner, 'channels') : sameAccount ? previous.channelsIndex : null;
      if (withChannels && !channels) throw new Error('Les canaux hors ligne sont indisponibles pour ce compte.');
      const alerts = withAlerts ? await alertsIndex(owner) : sameAccount ? previous.alertsIndex : null;
      if (withAlerts && !alerts) throw new Error('Les notifications hors ligne sont indisponibles pour ce compte.');
      const roster = withNursing ? await nursingIndex(owner) : sameAccount ? previous.nursingIndex : null;
      if (withNursing && !roster) throw new Error('Votre compte ne peut pas activer les notes infirmières hors ligne.');
      const indexEnabled = withPatients || Boolean(sameAccount && previous.patientIndexEnabled);
      const index = withPatients ? await patientIndex({ ownerId: user.id, organizationId: user.organizationId }) : sameAccount ? previous.patientIndex : null;
      if (withPatients && !index) throw new Error('Votre compte ne peut pas télécharger le répertoire des patients.');
      const summary = withPatientSummary ? await patientSummary(owner, withPatientVitals) : sameAccount ? previous.patientSummary : null;
      if (withPatientSummary && !summary) throw new Error('La synthèse clinique hors ligne est indisponible pour ce compte.');
      if (withPatientVitals && !summary?.vitalsIncluded) {
        throw new Error('Les constantes infirmières hors ligne sont indisponibles pour ce compte.');
      }
      const stays = withPatientStays ? await patientStays(owner) : sameAccount ? previous.patientStays : null;
      if (withPatientStays && !stays) throw new Error('Le suivi des séjours hors ligne est indisponible pour ce compte.');
      if (revision !== sessionRevision) throw new Error('La session Doclyn a changé.');
      write({
        ownerId: user.id, organizationId: user.organizationId, verifiedUntil: now() + lease,
        tasks: currentTasks, pending: sameAccount ? previous.pending : [],
        registrationEnabled: withRegistration || Boolean(sameAccount && previous.registrationEnabled),
        registrationVerifiedUntil,
        draftsEnabled: withDrafts || withRegistration || withBooking || Boolean(sameAccount && previous.draftsEnabled),
        drafts: sameAccount ? recentDrafts(previous) : [],
        serviceRequestsEnabled: withServiceRequests || Boolean(sameAccount && previous.serviceRequestsEnabled), serviceCatalog: catalog,
        serviceRequestReceipts: sameAccount ? previous.serviceRequestReceipts : [],
        bookingEnabled: withBooking || Boolean(sameAccount && previous.bookingEnabled),
        bookingOptions: options,
        bookingReceipts: sameAccount ? previous.bookingReceipts : [],
        registrationReceipts: sameAccount ? previous.registrationReceipts : [],
        tablesEnabled: withTables || withAutomaticTables || Boolean(sameAccount && previous.tablesEnabled),
        automaticTablesEnabled: withAutomaticTables || Boolean(sameAccount && previous.automaticTablesEnabled),
        tables: sameAccount ? previous.tables : [],
        patientIndexEnabled: indexEnabled, patientIndex: index,
        patientSummaryEnabled: withPatientSummary || Boolean(sameAccount && previous.patientSummaryEnabled), patientSummary: summary,
        patientStaysEnabled: withPatientStays || Boolean(sameAccount && previous.patientStaysEnabled), patientStays: stays,
        patientVitalsEnabled: withPatientSummary ? withPatientVitals : Boolean(sameAccount && previous.patientVitalsEnabled),
        nursingEnabled: withNursing || Boolean(sameAccount && previous.nursingEnabled), nursingIndex: roster,
        calendarEnabled: withCalendar || Boolean(sameAccount && previous.calendarEnabled), calendarIndex: calendar,
        messagesEnabled: withMessages || Boolean(sameAccount && previous.messagesEnabled), contactsIndex: contacts,
        channelsEnabled: withChannels || Boolean(sameAccount && previous.channelsEnabled), channelsIndex: channels,
        messageHistoryEnabled: withMessageHistory || Boolean(sameAccount && previous.messageHistoryEnabled),
        messageHistory: history,
        channelHistoryEnabled: withChannelHistory || Boolean(sameAccount && previous.channelHistoryEnabled),
        channelHistory,
        alertsEnabled: withAlerts || Boolean(sameAccount && previous.alertsEnabled), alertsIndex: alerts,
        lastMessageSync: sameAccount ? previous.lastMessageSync : null,
        lastNursingSync: sameAccount ? previous.lastNursingSync : null,
      });
    } finally {
      activating = false;
    }
    return synchronize(false);
  }

  function lock() {
    sessionRevision += 1;
    const state = read();
    if (state) write({ ...state, verifiedUntil: 0, registrationVerifiedUntil: 0, registrationReceipts: [], bookingReceipts: [], bookingOptions: null, serviceCatalog: null, serviceRequestReceipts: [], tables: [], patientIndex: null, patientSummary: null, patientStays: null, nursingIndex: null, calendarIndex: null, contactsIndex: null, channelsIndex: null, messageHistory: null, channelHistory: null, alertsIndex: null });
  }

  function enqueue(input, kind) {
    const rawTitle = typeof input === 'string' ? input : input?.title;
    const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
    const scheduledAt = input?.scheduledAt ?? null;
    if ((kind === 'calendar' && scheduledAt === null) || (scheduledAt !== null && (typeof scheduledAt !== 'string'
      || !Number.isFinite(Date.parse(scheduledAt)) || new Date(scheduledAt).toISOString() !== scheduledAt))) {
      throw new Error('L’échéance de la tâche est invalide.');
    }
    if (!title || title.length > 180) throw new Error('Saisissez un titre de 1 à 180 caractères.');
    const state = read();
    if (!state || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn pour réactiver le travail hors ligne.');
    if (kind === 'calendar' && (!state.calendarEnabled || !state.calendarIndex || now() >= state.calendarIndex.verifiedUntil)) {
      throw new Error('Reconnectez-vous à Doclyn pour réactiver le calendrier hors ligne.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente avant d’en ajouter.');
    write({ ...state, pending: [...state.pending, { id: randomUUID(), kind, title, scheduledAt, status: 'pending' }] });
    return snapshot();
  }

  function completeTask(taskId) {
    const state = read();
    if (!state || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    const task = state.tasks.find(({ id }) => id === taskId);
    if (!task?.revision || !openTaskStatuses.includes(task.status)
      || state.pending.some((item) => item.kind === 'task-completion' && item.taskId === taskId)) {
      throw new Error('Cette tâche ne peut pas être terminée hors ligne.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente.');
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'task-completion', taskId, revision: task.revision, status: 'pending',
    }] });
    return snapshot();
  }

  function discardTaskCompletion(taskId) {
    const state = read();
    if (!state || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    write({ ...state, pending: state.pending.filter((item) =>
      !(item.kind === 'task-completion' && item.taskId === taskId && item.status === 'failed')) });
    return snapshot();
  }

  function enqueueMessage(input) {
    const body = typeof input?.body === 'string' ? input.body.trim() : '';
    if (!body || body.length > 4000) throw new Error('Saisissez un message de 1 à 4 000 caractères.');
    const state = read();
    const isChannel = typeof input.channelId === 'string';
    const enabled = isChannel ? state?.channelsEnabled : state?.messagesEnabled;
    const directory = isChannel ? state?.channelsIndex : state?.contactsIndex;
    const destination = isChannel ? input.channelId : input.recipientId;
    if (!enabled || now() >= state.verifiedUntil || !directory || now() >= directory.verifiedUntil
      || !directory.rows.some(({ id }) => id === destination)) {
      throw new Error('Ce destinataire n’est pas disponible dans le répertoire hors ligne.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente.');
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'message', ...(isChannel ? { channelId: destination } : { recipientId: destination }),
      body, status: 'pending',
    }] });
    return snapshot();
  }

  function discardFailedMessage(id) {
    const state = read();
    if ((!state?.messagesEnabled && !state?.channelsEnabled) || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    write({ ...state, pending: state.pending.filter((item) =>
      !(item.kind === 'message' && item.id === id && item.status === 'failed')) });
    return snapshot();
  }

  function markAlertRead(alertId) {
    const state = read();
    if (!state?.alertsEnabled || now() >= state.verifiedUntil || !state.alertsIndex
      || now() >= state.alertsIndex.verifiedUntil) {
      throw new Error('Reconnectez-vous pour mettre à jour les notifications.');
    }
    const alert = state.alertsIndex.rows.find(({ id }) => id === alertId);
    if (!alert) throw new Error('Notification introuvable.');
    if (alert.status === 'READ' || state.pending.some((item) => item.kind === 'alert-read' && item.alertId === alertId)) {
      return snapshot();
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente.');
    write({ ...state, pending: [...state.pending, { id: randomUUID(), kind: 'alert-read', alertId, status: 'pending' }] });
    return snapshot();
  }

  function enqueueNursing(input) {
    const note = typeof input?.note === 'string' ? input.note.trim() : '';
    if (!note || note.length > 8000) throw new Error('Saisissez une note de 1 à 8 000 caractères.');
    const state = read();
    const recordedAt = now();
    const context = nursingPatients(state?.nursingIndex).find(({ id }) => id === input.patientId);
    if (!state?.nursingEnabled || recordedAt >= state.verifiedUntil
      || !state.nursingIndex || recordedAt >= state.nursingIndex.verifiedUntil
      || !state.patientIndex || recordedAt >= state.patientIndex.verifiedUntil
      || !context || context.admissionId !== (input.admissionId ?? null)
      || !state.patientIndex.rows.some(({ id }) => id === input.patientId)) {
      throw new Error('Ce dossier n’est pas disponible pour la saisie hors ligne.');
    }
    const vitals = input.vitals === undefined ? {} : input.vitals;
    const limits = { temperature: Infinity, heartRate: Infinity, respiratoryRate: Infinity,
      systolicBloodPressure: Infinity, diastolicBloodPressure: Infinity, spo2: 100, painScale: 10 };
    if (!vitals || typeof vitals !== 'object' || Array.isArray(vitals)
      || Object.entries(vitals).some(([key, value]) => !Object.hasOwn(limits, key)
        || typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > limits[key])
      || (Object.keys(vitals).length && !state.nursingIndex.supportsVitals)) {
      throw new Error('Vérifiez les constantes et la disponibilité de leur synchronisation.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente avant d’en ajouter.');
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'nursing-note', patientId: input.patientId, admissionId: context.admissionId, note,
      vitals, recordedAt: new Date(recordedAt).toISOString(), status: 'pending',
    }] });
    return snapshot();
  }

  async function send(refresh = false, retry = false) {
    const initial = read();
    if (!initial) return;
    const revision = sessionRevision;
    const { user, status } = await account(refresh);
    if (revision !== sessionRevision) return;
    online = status < 500;
    if (!user || !matches(initial, user)) {
      if (user || status === 403 || status === 401 && refresh) {
        const state = read();
        if (state && matches(state, { id: initial.ownerId, organizationId: initial.organizationId })) {
          write({ ...state, verifiedUntil: 0, registrationVerifiedUntil: 0, registrationReceipts: [], bookingReceipts: [], bookingOptions: null, serviceCatalog: null, serviceRequestReceipts: [], tables: [], patientIndex: null, patientSummary: null, patientStays: null, nursingIndex: null, calendarIndex: null, contactsIndex: null, channelsIndex: null, messageHistory: null, channelHistory: null, alertsIndex: null });
        }
      }
      issue = online ? 'Reconnectez le compte qui a activé le mode hors ligne.' : 'Synchronisation en attente de connexion.';
      return;
    }
    const serverTasks = await tasks();
    if (revision !== sessionRevision) return;
    const verified = read();
    write({ ...verified, tasks: serverTasks, drafts: recentDrafts(verified), verifiedUntil: now() + lease });
    if (initial.serviceRequestsEnabled) {
      try {
        const catalog = await serviceCatalog(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), serviceCatalog: catalog });
      } catch {
        // Keep the last verified catalog until its lease expires.
      }
    }
    if (initial.bookingEnabled) {
      try {
        const options = await bookingOptions(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), bookingOptions: options });
      } catch {
        // Keep the last verified list of practitioners and sites until its lease expires.
      }
    }
    if (initial.registrationEnabled) {
      try {
        const registrationVerifiedUntil = await registrationAccess(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), registrationVerifiedUntil });
      } catch {
        // The last verified grant expires independently of the desktop session.
      }
    }
    if (initial.patientIndexEnabled) {
      try {
        const index = await patientIndex(initial);
        if (revision !== sessionRevision) return;
        const state = read();
        const ids = new Set(index?.rows.map(({ id }) => id));
        if (state.patientStays) {
          state.patientStays.rows = state.patientStays.rows.filter(({ patientId }) => ids.has(patientId));
        }
        if (state.patientSummary) {
          state.patientSummary.rows = state.patientSummary.rows.filter(({ id }) => ids.has(id));
        }
        write({ ...state, patientIndex: index });
      } catch {
        // A temporary failure leaves the last verified index available until its own lease expires.
      }
    }
    if (initial.patientSummaryEnabled) {
      try {
        const summary = await patientSummary(initial, initial.patientVitalsEnabled);
        if (revision !== sessionRevision) return;
        const state = read();
        if (summary) {
          const ids = new Set(state.patientIndex?.rows.map(({ id }) => id));
          summary.rows = summary.rows.filter(({ id }) => ids.has(id));
        }
        write({ ...state, patientSummary: summary });
      } catch {
        // Keep the last verified summary until its own lease expires.
      }
    }
    if (initial.patientStaysEnabled) {
      try {
        const stays = await patientStays(initial);
        if (revision !== sessionRevision) return;
        const state = read();
        if (stays) {
          const ids = new Set(state.patientIndex?.rows.map(({ id }) => id));
          stays.rows = stays.rows.filter(({ patientId }) => ids.has(patientId));
        }
        write({ ...state, patientStays: stays });
      } catch {
        // Keep the last verified stay list until its own lease expires.
      }
    }
    if (initial.calendarEnabled) {
      try {
        const calendar = await calendarIndex(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), calendarIndex: calendar });
      } catch {
        // The last verified calendar remains available until its own lease expires.
      }
    }
    for (const [kind, enabled, key] of [
      ['contacts', initial.messagesEnabled, 'contactsIndex'],
      ['channels', initial.channelsEnabled, 'channelsIndex'],
    ]) {
      if (!enabled) continue;
      try {
        const directory = await messageDirectory(initial, kind);
        if (revision !== sessionRevision) return;
        const state = read();
        if (kind === 'channels' && state.channelHistory) {
          const ids = new Set(directory?.rows.map(({ id }) => id));
          state.channelHistory.rows = state.channelHistory.rows.filter(({ channelId }) => ids.has(channelId));
        }
        write({ ...state, [key]: directory });
      } catch {
        // Keep the last verified directory until its own lease expires.
      }
    }
    for (const [kind, enabled, key] of [
      ['messages', initial.messageHistoryEnabled, 'messageHistory'],
      ['channels', initial.channelHistoryEnabled, 'channelHistory'],
    ]) {
      if (!enabled) continue;
      try {
        const history = await messageHistory(initial, kind);
        if (revision !== sessionRevision) return;
        const state = read();
        if (kind === 'channels' && history) {
          const ids = new Set(state.channelsIndex?.rows.map(({ id }) => id));
          history.rows = history.rows.filter(({ channelId }) => ids.has(channelId));
        }
        write({ ...state, [key]: history });
      } catch {
        // Keep the last verified history until its own lease expires.
      }
    }
    if (initial.alertsEnabled) {
      try {
        const alerts = await alertsIndex(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), alertsIndex: alerts });
      } catch {
        // Keep the last verified alerts until their own lease expires.
      }
    }
    let supportsVitals = false;
    if (initial.nursingEnabled) {
      try {
        const roster = await nursingIndex(initial);
        if (revision !== sessionRevision) return;
        supportsVitals = roster?.supportsVitals === true;
        write({ ...read(), nursingIndex: roster });
      } catch {
        // Keep the last verified roster until its own lease expires.
      }
    }
    issue = '';
    for (const { id } of read().pending) {
      if (revision !== sessionRevision) return;
      const current = read();
      const item = current.pending.find((row) => row.id === id);
      if (!item) continue;
      if (item.registrationLink && ['appointment-booking', 'service-request'].includes(item.kind)) {
        const linked = current.pending.some((row) => row.kind === 'patient-registration'
          && (row.registrationLink ?? row.id) === item.registrationLink);
        const inDraft = recentDrafts(current).some((row) => row.registrationLink === item.registrationLink);
        if (!linked && !inDraft && item.status !== 'failed') {
          write({ ...current, pending: current.pending.map((row) => row.id === item.id
            ? { ...row, status: 'failed', reviewReason: 'Fiche patient indisponible · sélectionnez de nouveau le patient' } : row) });
        }
        continue;
      }
      if (item.status === 'failed' && !retry) continue;
      const isNote = item.kind === 'nursing-note';
      const isEvent = item.kind === 'calendar';
      const isCompletion = item.kind === 'task-completion';
      const isMessage = item.kind === 'message';
      const isAlertRead = item.kind === 'alert-read';
      const isRegistration = item.kind === 'patient-registration';
      const isBooking = item.kind === 'appointment-booking';
      const isServiceRequest = item.kind === 'service-request';
      const withVitals = isNote && Object.keys(item.vitals ?? {}).length > 0;
      if (withVitals && !supportsVitals) {
        issue = 'Des constantes restent en attente. Doclyn réessaiera automatiquement.';
        continue;
      }
      const path = isServiceRequest ? '/pricing/service-requests/offline' : isBooking ? '/appointments/book/offline' : isRegistration ? '/patients/offline-registration'
        : isAlertRead ? `/workspace/notifications/${encodeURIComponent(item.alertId)}/offline-read`
        : isCompletion ? `/workspace/tasks/${encodeURIComponent(item.taskId)}/offline-completion`
        : isMessage && item.channelId ? `/workspace/channels/${encodeURIComponent(item.channelId)}/messages/offline`
          : isMessage ? '/workspace/messages/offline' : isNote ? '/nursing/notes/offline' : isEvent ? '/workspace/calendar' : '/workspace/tasks';
      const result = await request(path, {
        offlineId: item.id, offlineOwnerId: initial.ownerId, offlineOrganizationId: initial.organizationId,
        ...(isServiceRequest ? item.serviceRequest : isBooking ? item.booking : isRegistration ? { patient: item.patient } : isAlertRead ? {} : isNote ? { patientId: item.patientId, admissionId: item.admissionId ?? null, note: item.note, recordedAt: item.recordedAt, ...(withVitals && { vitals: item.vitals }) } : isMessage ? { ...(item.recipientId && { recipientId: item.recipientId }), body: item.body } : isCompletion ? { revision: item.revision } : { title: item.title, ...(item.scheduledAt && { scheduledAt: item.scheduledAt }) }),
      });
      const acknowledgement = result.ok ? await result.json() : null;
      const saved = acknowledgement?.id === (isAlertRead ? item.alertId : isCompletion ? item.taskId : item.id);
      if (revision !== sessionRevision) return;
      if (isAlertRead && (saved || result.status === 404)) {
        const state = read();
        const index = state.alertsIndex;
        const rows = saved
          ? index?.rows.map((row) => row.id === item.alertId ? { ...row, status: 'READ' } : row)
          : index?.rows.filter(({ id }) => id !== item.alertId);
        write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
          ...(index && { alertsIndex: { ...index, rows } }),
        });
        continue;
      }
      if (saved) {
        const state = read();
        if (isServiceRequest) {
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id), serviceRequestReceipts: [{
            id: item.id, count: item.serviceRequest.services.length, unpriced: acknowledgement.unpriced,
            patientLabel: item.patientLabel, savedAt: now(),
          }, ...(state.serviceRequestReceipts ?? [])].slice(0, 10) });
          continue;
        }
        if (isBooking) {
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id), bookingReceipts: [{
            id: item.id, confirmationCode: acknowledgement.confirmationCode, scheduledAt: item.booking.scheduledAt, savedAt: now(),
          }, ...(state.bookingReceipts ?? [])].slice(0, 10) });
          continue;
        }
        if (isRegistration) {
          const registrationLink = item.registrationLink ?? item.id;
          const patientId = acknowledgement.patientId;
          const hasLinkedRequests = state.pending.some((row) => ['appointment-booking', 'service-request'].includes(row.kind)
            && row.registrationLink === registrationLink);
          if (hasLinkedRequests && typeof patientId !== 'string') {
            issue = 'Le numéro du dossier lié reste en attente de confirmation.';
            continue;
          }
          const pending = state.pending.filter(({ id }) => id !== item.id).map((row) => {
            if (row.registrationLink !== registrationLink || !['appointment-booking', 'service-request'].includes(row.kind)) return row;
            const field = row.kind === 'appointment-booking' ? 'booking' : 'serviceRequest';
            return { ...row, registrationLink: undefined, [field]: { ...row[field], patientId },
              patientLabel: item.patient.firstName + ' ' + item.patient.lastName };
          });
          write({ ...state, pending, registrationReceipts: [{
            id: item.id, registrationLink, patientId, medicalRecordNumber: acknowledgement.medicalRecordNumber, savedAt: now(),
            name: item.patient.firstName + ' ' + item.patient.lastName,
          }, ...(state.registrationReceipts ?? [])].slice(0, 10) });
          continue;
        }
        if (isMessage) {
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id), lastMessageSync: now() });
          continue;
        }
        if (isCompletion) {
          const done = (row) => row.id === item.taskId ? { ...row, status: 'DONE' } : row;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            tasks: state.tasks.map(done),
            ...(state.calendarIndex && { calendarIndex: { ...state.calendarIndex, rows: state.calendarIndex.rows.map(done) } }),
          });
          continue;
        }
        const serverRow = { id: item.id, title: item.title, status: 'PENDING', scheduledAt: item.scheduledAt };
        const calendar = state.calendarIndex;
        const due = Date.parse(item.scheduledAt);
        const inCalendar = !isNote && calendar && due >= now() - 86400000 && due < now() + 30 * 86400000
          && !calendar.rows.some(({ id }) => id === item.id);
        write({
          ...state, pending: state.pending.filter(({ id }) => id !== item.id),
          ...(inCalendar && { calendarIndex: {
            ...calendar, rows: [...calendar.rows, { ...serverRow, kind: isEvent ? 'calendar' : 'tasks', scheduledAt: item.scheduledAt }],
          } }),
          ...(isNote ? { lastNursingSync: now() } : !isEvent && {
            tasks: state.tasks.some(({ id }) => id === item.id) ? state.tasks : [serverRow, ...state.tasks].slice(0, 100),
          }),
        });
      } else if ([400, 403, 409, 422].includes(result.status) || ((isCompletion || isMessage) && result.status === 404)) {
        const reviewReason = isServiceRequest
          ? result.status === 403 ? 'Accès à vérifier' : 'Prestations ou site à vérifier'
          : isBooking
          ? result.status === 409 ? 'Créneau ou référence déjà utilisé'
            : result.status === 403 ? 'Accès à vérifier' : 'Créneau ou informations à vérifier'
          : isRegistration
          ? result.status === 403 ? 'Droit de création à vérifier'
            : result.status === 409 ? 'Référence de transmission à vérifier'
              : 'Vérifiez les informations de la fiche'
          : isNote && result.status === 409 ? 'Vérifier le séjour dans Doclyn' : undefined;
        const state = read();
        write({ ...state, pending: state.pending.map((row) => row.id === item.id
          ? { ...row, status: 'failed', reviewReason } : row) });
      } else {
        issue = 'Envoi en attente. Doclyn réessaiera automatiquement.';
        break;
      }
    }
  }

  function synchronize(refresh, retry) {
    if (busy || activating) return busy ?? Promise.resolve();
    busy = send(refresh, retry).catch((failure) => {
      if (failure.status === 403) {
        lock();
        issue = 'L’accès aux tâches doit être vérifié auprès de l’hôpital.';
      } else {
        online = false;
        issue = 'Synchronisation indisponible. Doclyn réessaiera automatiquement.';
      }
    }).finally(() => { busy = undefined; });
    return busy;
  }

  return { activate, saveTable, readTable, readPortalTable, readPortalPatient, saveDraft, readDraft, removeDraft, enqueueRegistration, enqueueBooking, bookFromOfflineWorkspace, requestServiceFromOfflineWorkspace, recoverBooking, registerFromOfflineWorkspace, readRegistrationDraft, recoverRegistration, enqueue, enqueueNursing, enqueueMessage, discardFailedMessage, markAlertRead, completeTask, discardTaskCompletion, lock, snapshot, synchronize, close: store.close };
}
