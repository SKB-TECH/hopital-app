import { createHash, randomUUID } from 'node:crypto';
import { createOfflineStore } from './offline-store.js';

const draftRetention = 7 * 24 * 60 * 60 * 1000;
const lease = 8 * 60 * 60 * 1000;
const historyRefreshInterval = 4 * 60 * 60 * 1000;
const api = '/api/proxy/api/v1';
const taskCopyLimit = 500;
const messageHistoryLimit = 500;
const openTaskStatuses = ['PENDING', 'IN_PROGRESS', 'IN_REVIEW'];

const nursingTaskStatuses = ['DONE', 'MISSED', 'CANCELLED', 'IN_PROGRESS', 'POSTPONED'];
const activeNursingTaskStatuses = ['IN_PROGRESS', 'POSTPONED'];

const appointmentChanges = ['appointment-cancellation', 'appointment-reschedule', 'appointment-check-in'];
const specialtyOperations = ['specialty-create', 'specialty-status', 'specialty-step', 'specialty-document'];
const patientHistoryOperations = new Set([
  ...appointmentChanges, ...specialtyOperations, 'patient-admission', 'admission-discharge',
  'patient-document', 'patient-pdf', 'imaging-start', 'imaging-report', 'imaging-image', 'imaging-validation',
  'lab-collection', 'lab-start', 'lab-result', 'lab-validation',
]);

const patientHistoryEndpoints = {
  appointments: ['/appointments', ['scheduledAt', 'practitionerName', 'reason', 'status', 'revision', 'canCancelOffline', 'canCheckInOffline', 'queueNumber', 'checkedInAt', 'facilityName']],
  consultations: ['/consultations', ['createdAt', 'practitionerName', 'chiefComplaint', 'assessment', 'plan', 'status']],
  prescriptions: ['/prescriptions', ['createdAt', 'prescriberName', 'status', 'items']],
  admissions: ['/admissions', ['admittedAt', 'dischargedAt', 'wardName', 'roomNumber', 'bedCode', 'status']],
  lab: ['/laboratory/orders', ['createdAt', 'tests', 'orderedByName', 'status', 'version', 'canStartOffline', 'canCollectOffline', 'canEnterOfflineResult', 'recordedTestCodes']],
  labResults: ['/laboratory/results', ['testCode', 'result', 'referenceRange', 'validatedAt', 'version', 'canValidateOffline']],
  imaging: ['/imaging/orders', ['createdAt', 'modality', 'bodyPart', 'orderedByName', 'report', 'status', 'hasExamImage', 'version', 'canStartOffline', 'canReportOffline', 'canAttachOfflineImage', 'canValidateOffline']],
  documents: ['/emr/documents', ['issuedAt', 'title', 'type', 'status']],
  specialties: ['/specialties/offline-history/:patientId', ['specialty', 'title', 'scheduledAt', 'status', 'updatedAt', 'canRecordStep', 'canChangeStatus', 'canLinkDocument', 'documentIds', 'previousEncounterId', 'dialysisMachineId', 'plannedMinutes']],
  billing: ['/billing/invoices', ['issuedAt', 'invoiceNumber', 'total', 'balanceDue', 'currency', 'status']],
};

const unavailableInvoiceStatuses = ['DRAFT', 'CANCELLED', 'VOID'];

const documentAttachmentTypes = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'application/dicom',
]);

const patientAttachmentTypes = ['CERTIFICATE', 'PRESCRIPTION', 'LAB_RESULT', 'IMAGING_REPORT', 'SURGERY_REPORT', 'DISCHARGE_SUMMARY', 'REFERRAL', 'CONSENT', 'OTHER'];

function patientDocumentPending(item) {
  return item.kind === 'patient-document' || item.kind === 'patient-pdf';
}

function attachmentType(bytes) {
  const signatures = [
    ['application/pdf', bytes.subarray(0, 5).toString() === '%PDF-'],
    ['image/png', bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'],
    ['image/jpeg', bytes.subarray(0, 3).toString('hex') === 'ffd8ff'],
    ['image/webp', bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'],
    ['application/dicom', bytes.subarray(128, 132).toString() === 'DICM'],
  ];
  return signatures.find(([, matches]) => matches)?.[0];
}

function historyValue(value) {
  if (typeof value === 'string') return value.slice(0, 12000);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const fields = ['value', 'text', 'unit', 'method', 'qualitative', 'interpretation', 'comment', 'comments'];
    return Object.fromEntries(fields.filter((field) => ['string', 'number', 'boolean'].includes(typeof value[field]))
      .map((field) => [field, historyValue(value[field])]));
  }
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => {
    if (typeof item === 'string') return item.slice(0, 500);
    return Object.fromEntries(['medicationName', 'medicine', 'drugName', 'name', 'code', 'dosage', 'dose', 'quantity', 'frequency', 'duration', 'route', 'instructions']
      .filter((key) => ['string', 'number'].includes(typeof item?.[key]))
      .map((key) => [key, historyValue(item[key])]));
  });
  return null;
}

export function createOfflineTasks({ file, databaseFile, safeStorage, fetch, origin, now = Date.now }) {
  let busy;
  let preparingPatientHistory = false;
  let sessionRevision = 0;
  let online = false;
  let issue = '';
  let nextDirectoryRefresh = 0;
  let nextHistoryRefresh = 0;
  let historyOffset = 0;
  let historyNeedsRetry = false;

  const store = createOfflineStore({ legacyFile: file, databaseFile, safeStorage });
  const { available: secureStorageAvailable, read, write } = store;

  async function request(path, body, method = 'POST') {
    return fetch(`${origin}${api}${path}`, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      ...(body && { method, headers: body instanceof FormData ? { Origin: origin }
        : { 'Content-Type': 'application/json', Origin: origin }, body: body instanceof FormData ? body : JSON.stringify(body) }),
    });
  }

  async function account(refresh = false) {
    let response = await request('/auth/me');
    if (response.status === 401 && refresh) {
      const renewed = await request('/auth/refresh', {});
      if (renewed.status === 429 || renewed.status >= 500) {
        throw new Error('Renouvellement de la session temporairement indisponible.');
      }
      if (renewed.ok) response = await request('/auth/me');
    }
    if (response.status === 429 || response.status >= 500) {
      throw new Error('Vérification de la session temporairement indisponible.');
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
    const active = rows.filter(({ status }) => openTaskStatuses.includes(status));
    const other = rows.filter(({ status }) => !openTaskStatuses.includes(status));
    return {
      rows: [...active, ...other].slice(0, taskCopyLimit)
        .map(({ id, title, status, scheduledAt, revision, description, priority, assigneeId, assignee }) =>
          ({ id, title, status, scheduledAt, revision, description, priority, assigneeId, assignee })),
      truncated: rows.length > taskCopyLimit,
    };
  }

  async function calendarIndex(owner) {
    const response = await request('/workspace/calendar/offline');
    if ([403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Le calendrier est momentanément indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
    if (!Array.isArray(data.rows)) throw new Error('Réponse inattendue pour le calendrier.');
    const rows = data.rows.slice(0, 500).map(({ id, kind, title, scheduledAt, status }) => ({
      id, kind, title, scheduledAt, status,
    }));
    const hasCoverage = typeof data.from === 'string' && typeof data.to === 'string'
      && Date.parse(data.from) < Date.parse(data.to);
    return { rows, truncated: data.truncated === true || data.rows.length > rows.length,
      ...(hasCoverage && { from: data.from, to: data.to }), verifiedUntil: now() + lease };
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
    const rows = data.rows.slice(0, messageHistoryLimit);
    return {
      rows: rows.map(({ id, body, mine, createdAt, contactId, contactName, channelId, channelName, senderName }) => ({
        id, body, mine, createdAt, ...(kind === 'channels' ? { channelId, channelName, senderName } : { contactId, contactName }),
      })),
      truncated: data.truncated === true || data.rows.length > rows.length, verifiedUntil: now() + lease,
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
    const rows = new Map();
    let after;
    let truncated = false;
    const seenCursors = new Set();
    const revision = sessionRevision;
    do {
      const response = await request('/patients/offline-index' + (after ? `?after=${encodeURIComponent(after)}` : ''));
      if (revision !== sessionRevision) throw new Error('La session Doclyn a changé.');
      if (response.status === 403) return null;
      if (!response.ok) throw new Error('Répertoire des patients indisponible.');
      const data = await response.json();
      if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
      if (!Array.isArray(data.patients)) throw new Error('Répertoire des patients invalide.');
      for (const { id, name, medicalRecordNumber } of data.patients) {
        rows.set(id, { id, name, medicalRecordNumber });
      }
      truncated = data.truncated === true;
      after = data.nextCursor;
      if (!after) break;
      if (typeof after !== 'string' || seenCursors.has(after)) throw new Error('Pagination du répertoire invalide.');
      seenCursors.add(after);
    } while (after);
    return { rows: [...rows.values()], truncated, verifiedUntil: now() + lease };
  }

  async function patientSnapshot(owner, index, kind, includeVitals = false) {
    if (!index?.rows.length) return null;
    const rows = [];
    let generatedAt;
    let vitalsIncluded = includeVitals;
    const summary = kind === 'summary';
    const revision = sessionRevision;
    for (let start = 0; start < index.rows.length; start += 100) {
      const ids = index.rows.slice(start, start + 100).map(({ id }) => id);
      const requested = new Set(ids);
      const query = new URLSearchParams({ patientIds: ids.join(',') });
      if (includeVitals) query.set('vitals', 'true');
      const response = await request(`/patients/offline-${kind}?${query}`);
      if (revision !== sessionRevision) return null;
      if ([403, 404].includes(response.status)) return null;
      if (!response.ok) throw new Error('La copie des données patients est momentanément indisponible.');
      const data = await response.json();
      if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
      const page = summary ? data.patients : data.stays;
      if (!Array.isArray(page) || !Number.isFinite(Date.parse(data.generatedAt))) {
        throw new Error('Réponse inattendue pour les données patients.');
      }
      generatedAt ??= data.generatedAt;
      vitalsIncluded &&= data.vitalsIncluded === true;
      if (summary) {
        for (const { id, dateOfBirth, bloodGroup, allergies, chronicConditions, latestVitals } of page) {
          if (!requested.has(id)) continue;
          rows.push({ id, dateOfBirth, bloodGroup, allergies, chronicConditions,
            ...(includeVitals && data.vitalsIncluded === true && { latestVitals }) });
        }
      } else {
        for (const { patientId, admittedAt, facilityName, wardName, roomNumber, bedCode, id, updatedAt, canDischargeOffline } of page) {
          if (requested.has(patientId)) rows.push({
            patientId, admittedAt, facilityName, wardName, roomNumber, bedCode,
            ...(typeof id === 'string' && { id, updatedAt, canDischargeOffline: canDischargeOffline === true }),
          });
        }
      }
    }
    if (!vitalsIncluded && summary) {
      for (const row of rows) delete row.latestVitals;
    }
    return { rows, generatedAt, ...(summary && { vitalsIncluded }), verifiedUntil: now() + lease };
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
    return { patients, supportsVitals: data.supportsVitals === true, supportsAdministeredCare: data.supportsAdministeredCare === true, verifiedUntil: now() + lease };
  }

  function nursingPatients(index) {
    return index?.patients ?? index?.patientIds?.map((id) => ({ id, admissionId: null })) ?? [];
  }

  function isPharmacyTable(key) {
    return typeof key === 'string' && key.startsWith('pharmacy:');
  }

  function recentTables(state) {
    return state?.tablesEnabled && now() < state.verifiedUntil
      ? (state.tables ?? []).filter(({ key, savedAt }) => !isPharmacyTable(key) && now() - savedAt < lease && savedAt <= now())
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
    if (isPharmacyTable(input?.key)) return;
    if (input?.automatic === true && !state?.automaticTablesEnabled) return;
    if (!state?.tablesEnabled) throw new Error('Les listes locales sont préparées automatiquement après connexion au compte Doclyn.');
    const revision = sessionRevision;
    const { user } = await account();
    const current = read();
    if (revision !== sessionRevision || !user || user.id !== input?.userId || !current?.tablesEnabled
        || !matches(current, user) || now() >= current.verifiedUntil) {
      throw new Error('Reconnectez-vous avec le compte qui a activé les listes hors ligne.');
    }

    const { key, title, columns, rows, page, pageSize = 50, filters = [] } = input;
    if (typeof key === 'string' && key.startsWith('patient-consultations:')) {
      const patientId = key.slice('patient-consultations:'.length);
      if (!current.automaticTablesEnabled || !current.patientIndexEnabled
        || !(now() < current.patientIndex?.verifiedUntil)
        || !current.patientIndex.rows.some(({ id }) => id === patientId)) return;
    }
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

  async function downloadPatientSection(patientId, endpoint, fields) {
    const rows = [];
    const seen = new Set();
    let partial = false;
    let canAttachOffline = false;
    let creatable = [];
    let dialysisMachines = [];
    const revision = sessionRevision;
    for (let page = 1; ; page++) {
      if (revision !== sessionRevision) throw new Error('La session Doclyn a changé.');
      const query = new URLSearchParams({ patientId, page: String(page), limit: '100' });
      const response = await request(`${endpoint.replace(':patientId', encodeURIComponent(patientId))}?${query}`);
      if ([403, 404].includes(response.status)) return null;
      if (!response.ok) throw new Error('Lecture de l’historique interrompue.');
      const payload = await response.json();
      if (endpoint.startsWith('/specialties/offline-history/') && page === 1 && Array.isArray(payload?.creatable)) {
        creatable = payload.creatable.filter((key) => typeof key === 'string' && /^[a-z-]+$/.test(key)).slice(0, 20);
        if (creatable.includes('dialysis') && Array.isArray(payload.dialysisMachines)) {
          dialysisMachines = payload.dialysisMachines.slice(0, 200).map(({ id, code, name }) => ({ id, code, name }));
        }
      }
      if (endpoint === '/emr/documents' && page === 1) canAttachOffline = payload?.canAttachOffline === true;
      const items = Array.isArray(payload) ? payload : payload?.data ?? payload?.items;
      if (!Array.isArray(items)) throw new Error('Historique reçu dans un format inattendu.');
      let added = 0;
      for (const item of items) {
        if ((item?.patientId ?? item?.patient_id) !== patientId || typeof item.id !== 'string' || seen.has(item.id)) continue;
        seen.add(item.id);
        added++;
        if (endpoint === '/laboratory/results' && !item.validatedAt && item.canValidateOffline !== true) continue;
        const row = Object.fromEntries(fields.map((key) => [key, historyValue(item[key])]).filter(([, value]) => value !== null));
        if (endpoint.startsWith('/specialties/offline-history/') && Array.isArray(item.steps)) {
          const noteFields = ({ note, authorName, recordedAt }) => ({
            note: String(note ?? '').slice(0, 2000), authorName: String(authorName ?? '').slice(0, 180), recordedAt,
          });
          row.steps = item.steps.filter((step) => typeof step?.key === 'string' && /^[a-z0-9-]+$/.test(step.key)
            && typeof step.label === 'string').slice(0, 20).map(({ key, label, entry, repeatable, updates }) => ({
              key, label, entry: entry ? noteFields(entry) : null, repeatable: repeatable === true,
              updates: Array.isArray(updates) ? updates.slice(-25).filter(Boolean).map(noteFields) : [],
            }));
        }
        const fileId = endpoint === '/emr/documents' && documentAttachmentTypes.has(item.content?.contentType)
          && typeof item.content.fileId === 'string' && /^[a-f0-9-]{36}$/i.test(item.content.fileId) ? item.content.fileId : undefined;
        const doclynAttachment = endpoint === '/emr/documents' && item.content?.storage === 'doclyn'
          && documentAttachmentTypes.has(item.content?.contentType);
        rows.push({ id: item.id, ...row, ...(doclynAttachment && { fileId: item.id, storage: 'doclyn', contentType: item.content.contentType }), ...(fileId && { fileId, contentType: item.content.contentType }) });
      }
      const pages = Number(payload?.meta?.pages);
      if (Number.isFinite(pages) ? page >= pages : items.length < 100) break;
      if (!added) { partial = true; break; }
    }
    return { rows, partial, savedAt: now(), ...(canAttachOffline && { canAttachOffline }), ...(creatable.length && { creatable }), ...(dialysisMachines.length && { dialysisMachines }) };
  }

  async function prepareExamImage(owner, patientId, order, revision) {
    if (!/^[a-f0-9-]{36}$/i.test(order.id)) return;
    await preparePatientFile(owner, patientId, order.id, `/imaging/orders/${order.id}/exam-image`,
      ['image/jpeg', 'image/png'], 3000000, revision);
  }

  async function prepareInvoicePdf(owner, patientId, invoice, revision) {
    if (!/^[a-f0-9-]{36}$/i.test(invoice.id) || unavailableInvoiceStatuses.includes(invoice.status)) return;
    await preparePatientFile(owner, patientId, `invoice:${invoice.id}`, `/billing/invoices/${invoice.id}/pdf`,
      ['application/pdf'], 8000000, revision);
  }

  async function prepareDocumentAttachment(owner, patientId, document, revision) {
    if (!document.fileId) return;
    const key = `document:${document.id}:${document.fileId}`;
    if (document.storage === 'doclyn') {
      await preparePatientFile(owner, patientId, key, `/emr/documents/${document.id}/attachment`, [document.contentType], 8000000, revision);
      return;
    }
    const metadata = await request(`/files/${document.fileId}/download-url`);
    if (revision !== sessionRevision) return;
    if ([403, 404].includes(metadata.status)) {
      store.removePatientFile(owner, patientId, key);
      return;
    }
    if (metadata.status === 429 || metadata.status >= 500) throw new Error('Métadonnées du fichier temporairement indisponibles.');
    if (!metadata.ok) return;
    const { file, url } = await metadata.json();
    if (file?.id !== document.fileId || file.patientId !== patientId || file.organizationId !== owner.organizationId
      || file.contentType !== document.contentType || !documentAttachmentTypes.has(file.contentType) || Number(file.size) > 8000000 || typeof url !== 'string') {
      store.removePatientFile(owner, patientId, key);
      return;
    }
    const delivery = new URL(url);
    if (delivery.origin !== 'https://res.cloudinary.com' || delivery.username || delivery.password
      || !/^\/[^/]+\/raw\/upload\//.test(delivery.pathname) || revision !== sessionRevision) return;
    const cached = store.readPatientFile(owner, patientId, key, now() + historyRefreshInterval + 120000);
    if (cached?.type === file.contentType && Buffer.byteLength(cached.data, 'base64') === Number(file.size)) return;
    const response = await fetch(delivery.href, {
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    await savePatientFileResponse(owner, patientId, key, response, [file.contentType], 8000000, revision, file.contentType);
  }

  async function preparePatientFile(owner, patientId, fileKey, endpoint, types, maxBytes, revision) {
    const response = await request(endpoint);
    await savePatientFileResponse(owner, patientId, fileKey, response, types, maxBytes, revision);
  }

  async function savePatientFileResponse(owner, patientId, fileKey, response, types, maxBytes, revision, binaryType) {
    if (revision !== sessionRevision) return;
    if ([403, 404].includes(response.status)) {
      store.removePatientFile(owner, patientId, fileKey);
      return;
    }
    if (response.status === 429 || response.status >= 500) throw new Error('Fichier patient temporairement indisponible.');
    const reportedType = response.headers.get('content-type')?.split(';')[0];
    const type = binaryType && reportedType === 'application/octet-stream' ? binaryType : reportedType;
    if (!response.ok || !types.includes(type) || Number(response.headers.get('content-length')) > maxBytes) return;
    const reader = response.body?.getReader();
    if (!reader) return;
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes || revision !== sessionRevision) {
        await reader.cancel();
        return;
      }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    const valid = type === 'text/plain' ? bytes.length > 0 && !bytes.includes(0) : attachmentType(bytes) === type;
    if (valid && revision === sessionRevision
      && read()?.patientIndex?.rows.some(({ id }) => id === patientId)) {
      const time = now();
      store.writePatientFile(owner, patientId, fileKey, { type, data: bytes.toString('base64') }, time, time + lease);
    }
  }

  function canRetryImagingAttachment(order, item, version) {
    return item?.status === 'failed' && order?.canAttachOfflineImage === true && !order.hasExamImage
      && order.status === 'IN_PROGRESS' && Number.isSafeInteger(version)
      && order.version === version && version > item.version;
  }

  function readImagingAttachmentStatus(patientId, orderId, userId, version) {
    const state = read();
    if (!state || state.ownerId !== userId) return null;
    const order = readPreparedPatient(state, patientId)?.history.imaging?.rows.find(({ id }) => id === orderId);
    if (!order) return null;
    const pending = state.pending.find((item) => item.kind === 'imaging-image' && item.patientId === patientId && item.orderId === orderId);
    return pending ? { status: pending.status, reviewReason: pending.reviewReason,
      canRetry: canRetryImagingAttachment(order, pending, version) } : null;
  }

  function retryImagingAttachment(patientId, orderId, userId, version) {
    const state = read();
    const status = readImagingAttachmentStatus(patientId, orderId, userId, version);
    if (!status?.canRetry) throw new Error('Cet examen ne permet plus de reprendre cette image.');
    write({ ...state, pending: state.pending.map((item) =>
      item.kind === 'imaging-image' && item.patientId === patientId && item.orderId === orderId && item.status === 'failed'
        ? { ...item, id: randomUUID(), version, status: 'pending', reviewReason: undefined } : item) });
    return readImagingAttachmentStatus(patientId, orderId, userId, version);
  }

  function discardRejectedImagingAttachment(patientId, orderId, userId) {
    const state = read();
    if (readImagingAttachmentStatus(patientId, orderId, userId)?.status !== 'failed') return false;
    write({ ...state, pending: state.pending.filter((item) => item.kind !== 'imaging-image'
      || item.patientId !== patientId || item.orderId !== orderId || item.status !== 'failed') });
    return true;
  }

  function readExamImage(patientId, orderId, userId) {
    const state = read();
    if (userId !== undefined && state?.ownerId !== userId) return null;
    const record = readPreparedPatient(state, patientId);
    const order = record?.history.imaging?.rows.find(({ id }) => id === orderId);
    if (!order) return null;
    const pending = state.pending.find((item) => item.kind === 'imaging-image' && item.patientId === patientId && item.orderId === orderId);
    if (pending) return { type: pending.type, data: pending.data };
    if (!order.hasExamImage) return null;
    return store.readPatientFile(state, patientId, orderId, now());
  }

  function readInvoicePdf(patientId, invoiceId, userId) {
    const state = read();
    if (userId !== undefined && state?.ownerId !== userId) return null;
    const record = readPreparedPatient(state, patientId);
    if (!record?.history.billing?.rows.some((row) => row.id === invoiceId && !unavailableInvoiceStatuses.includes(row.status))) return null;
    return store.readPatientFile(state, patientId, `invoice:${invoiceId}`, now());
  }

  function readDocumentAttachment(patientId, documentId, userId) {
    const state = read();
    if (userId !== undefined && state?.ownerId !== userId) return null;
    const record = readPreparedPatient(state, patientId);
    if (!record?.history.documents) return null;
    const pending = state.pending.find((item) => patientDocumentPending(item) && item.patientId === patientId && item.id === documentId);
    if (pending) return { type: pending.type ?? 'application/pdf', data: pending.data };
    const document = record.history.documents.rows.find((row) => row.id === documentId && row.fileId);
    if (!document) return null;
    const key = document.contentType ? `document:${documentId}:${document.fileId}` : `document:${documentId}`;
    return store.readPatientFile(state, patientId, key, now());
  }

  async function preparePatientHistories({ offset = 0, limit } = {}) {
    if (preparingPatientHistory) throw new Error('La préparation des dossiers est déjà en cours.');
    preparingPatientHistory = true;
    const revision = sessionRevision;
    try {
      const { user } = await account(true);
      const state = read();
      if (!user || !state || !matches(state, user) || !state.patientIndexEnabled) {
        throw new Error('Reconnectez le compte qui a préparé le répertoire des patients.');
      }
      const index = limit !== undefined && now() < state.patientIndex?.verifiedUntil
        ? state.patientIndex : await patientIndex(state);
      if (revision !== sessionRevision) throw new Error('Le répertoire patients n’est pas accessible.');
      const current = read();
      if (!current || !matches(current, user)) throw new Error('La session Doclyn a changé.');
      write({ ...current, patientIndex: index, patientDirectoryDenied: index === null,
        ...(index && { verifiedUntil: now() + lease }) }, { prunePatientHistory: true });
      if (!index) throw new Error('Le répertoire patients n’est pas accessible.');
      let patients = 0;
      let sections = 0;
      let incomplete = 0;
      const queue = index.rows.slice(offset, limit === undefined ? undefined : offset + limit);
      const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let item = queue.shift(); item && revision === sessionRevision; item = queue.shift()) {
          const history = {};
          const definitiveSections = new Set();
          const previousHistory = store.readPatientHistory(state, item.id);
          for (const [section, [endpoint, fields]] of Object.entries(patientHistoryEndpoints)) {
            if (revision !== sessionRevision) return;
            try {
              const copy = await downloadPatientSection(item.id, endpoint, fields);
              if (!copy?.partial) definitiveSections.add(section);
              if (copy) {
                history[section] = copy;
                sections++;
                if (copy.partial) incomplete++;
              }
            } catch {
              incomplete++;
              const previousSection = previousHistory?.[section];
              if (previousSection && now() - previousSection.savedAt < lease) {
                history[section] = previousSection;
              }
            }
          }
          if (revision !== sessionRevision) return;
          if (!read()?.patientIndex?.rows.some(({ id }) => id === item.id)) continue;
          store.writePatientHistory(state, item.id, history);
          const imaging = history.imaging?.rows ?? [];
          for (const order of imaging) {
            if (order.hasExamImage === false) store.removePatientFile(state, item.id, order.id);
          }
          const imagingWithFiles = imaging.filter(({ hasExamImage }) => hasExamImage === true);
          const issuedInvoices = history.billing?.rows.filter(({ status }) => !unavailableInvoiceStatuses.includes(status)) ?? [];
          const documentsWithFiles = history.documents?.rows.filter(({ fileId }) => fileId) ?? [];
          const attachmentKeys = {
            imaging: ({ id }) => id,
            billing: ({ id }) => `invoice:${id}`,
            documents: ({ id, fileId, contentType }) => contentType ? `document:${id}:${fileId}` : `document:${id}`,
          };
          for (const [section, rows] of Object.entries({ imaging: imagingWithFiles, billing: issuedInvoices, documents: documentsWithFiles })) {
            if (!definitiveSections.has(section)) continue;
            const key = attachmentKeys[section];
            const retainedKeys = new Set(rows.map(key));
            for (const previous of previousHistory?.[section]?.rows ?? []) {
              if (section === 'documents' && !previous.fileId) continue;
              if (!retainedKeys.has(key(previous))) store.removePatientFile(state, item.id, key(previous));
            }
          }
          for (const order of imagingWithFiles) {
            if (revision !== sessionRevision) return;
            try { await prepareExamImage(state, item.id, order, revision); } catch { incomplete++; }
          }
          for (const invoice of issuedInvoices) {
            if (revision !== sessionRevision) return;
            try { await prepareInvoicePdf(state, item.id, invoice, revision); } catch { incomplete++; }
          }
          for (const document of documentsWithFiles) {
            if (revision !== sessionRevision) return;
            try { await prepareDocumentAttachment(state, item.id, document, revision); } catch { incomplete++; }
          }
          patients++;
        }
      });
      await Promise.all(workers);
      if (revision !== sessionRevision) throw new Error('La session Doclyn a changé.');
      return { patients, sections, incomplete, truncated: index.truncated,
        ...(limit !== undefined && { nextOffset: offset + limit < index.rows.length ? offset + limit : 0 }) };
    } finally {
      preparingPatientHistory = false;
    }
  }

  function readPortalPatient(userId, patientId) {
    const state = read();
    if (state?.ownerId !== userId) return null;
    return readPreparedPatient(state, patientId, true);
  }

  function readLocalPatientDirectory() {
    const state = read();
    const time = now();
    if (!state?.patientIndexEnabled || !(time < state.verifiedUntil)
      || !(time < state.patientIndex?.verifiedUntil)) return null;
    return { rows: state.patientIndex.rows, truncated: state.patientIndex.truncated === true,
      canRegister: state.registrationEnabled === true && time < state.registrationVerifiedUntil };
  }

  function readLocalPatient(patientId) {
    return readPreparedPatient(read(), patientId, true);
  }

  function queueExamOperation(patientId, orderId, section, report) {
    if (section !== 'imaging' && section !== 'lab') throw new Error('Type d’examen invalide.');
    const writingReport = report !== undefined;
    if (writingReport && (section !== 'imaging' || typeof report !== 'string' || !report.trim() || report.length > 8000)) {
      throw new Error('Le compte rendu est requis et limité à 8 000 caractères.');
    }
    const kind = writingReport ? 'imaging-report' : section === 'lab' ? 'lab-start' : 'imaging-start';
    const expectedStatus = writingReport ? 'IN_PROGRESS' : section === 'lab' ? 'COLLECTED' : 'ORDERED';
    const state = read();
    const record = readPreparedPatient(state, patientId);
    const order = record?.history[section]?.rows.find(({ id }) => id === orderId);
    if (!(writingReport ? order?.canReportOffline : order?.canStartOffline) || order.status !== expectedStatus || !Number.isSafeInteger(order.version)
      || !/^[a-f0-9-]{36}$/i.test(orderId) || state.pending.length >= 200
      || state.pending.some((item) => item.kind === kind && item.orderId === orderId)) {
      throw new Error('Cette demande d’examen ne peut pas être prise en charge depuis la copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind, status: 'pending', patientId, orderId, version: order.version,
      ...(writingReport && { report: report.trim() }),
    }] });
    return true;
  }

  function queuePatientDocument(patientId, title, documentType, data, userId) {
    const state = read();
    const documents = readPreparedPatient(state, patientId)?.history.documents;
    if ((userId !== undefined && state?.ownerId !== userId) || documents?.canAttachOffline !== true || typeof title !== 'string' || !title.trim() || title.trim().length > 180
      || !patientAttachmentTypes.includes(documentType) || typeof data !== 'string' || data.length > 10_666_668 || state.pending.length >= 200) {
      throw new Error('Indiquez un titre et choisissez une pièce de 8 Mo maximum.');
    }
    const queuedBytes = state.pending.reduce((total, item) => total
      + ((item.kind === 'imaging-image' || patientDocumentPending(item)) ? item.data.length : 0), 0);
    const bytes = Buffer.from(data, 'base64');
    const type = attachmentType(bytes);
    if (queuedBytes + data.length > 24_000_000 || bytes.length > 8_000_000
      || bytes.toString('base64') !== data || !type) {
      throw new Error('La pièce est invalide ou le stockage des pièces en attente est plein.');
    }
    const id = randomUUID();
    write({ ...state, pending: [...state.pending, {
      id, kind: 'patient-document', status: 'pending', patientId, title: title.trim(), documentType, type, data, savedAt: now(),
    }] });
    return id;
  }

  function queueImagingImage(patientId, orderId, data, userId, version) {
    const state = read();
    const order = readPreparedPatient(state, patientId)?.history.imaging?.rows.find(({ id }) => id === orderId);
    if ((userId !== undefined && state?.ownerId !== userId) || (version !== undefined && version !== order?.version)
      || order?.canAttachOfflineImage !== true || order.hasExamImage || order.status !== 'IN_PROGRESS'
      || !Number.isSafeInteger(order.version) || !/^[a-f0-9-]{36}$/i.test(orderId)
      || state.pending.length >= 200 || typeof data !== 'string' || data.length > 4_000_000
      || state.pending.some((item) => item.kind === 'imaging-image' && item.orderId === orderId)) {
      throw new Error('Impossible de joindre cette image depuis la copie locale.');
    }
    const queuedBytes = state.pending.reduce((total, item) => total + ((item.kind === 'imaging-image' || patientDocumentPending(item)) ? item.data.length : 0), 0);
    if (queuedBytes + data.length > 24_000_000) throw new Error('La file locale des images est pleine.');
    const bytes = Buffer.from(data, 'base64');
    const signature = bytes.subarray(0, 8).toString('hex');
    const type = signature === '89504e470d0a1a0a' ? 'image/png' : signature.startsWith('ffd8ff') ? 'image/jpeg' : null;
    if (!type || bytes.length > 3_000_000 || bytes.toString('base64') !== data) {
      throw new Error('Choisissez une image JPEG ou PNG de 3 Mo maximum.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'imaging-image', status: 'pending', patientId, orderId, version: order.version, type, data,
    }] });
    return true;
  }

  function hasPendingDialysisOverlap(state, machineId, scheduledAt, minutes) {
    if (!machineId || !Number.isFinite(Date.parse(scheduledAt))) return false;
    const start = Date.parse(scheduledAt);
    return state.pending.some((item) => {
      if (item.specialty !== 'dialysis' || item.status !== 'pending') return false;
      const slot = item.kind === 'specialty-create' ? item : item.schedule;
      if (slot?.dialysisMachineId !== machineId) return false;
      const otherStart = Date.parse(slot.scheduledAt);
      return otherStart < start + minutes * 60000 && start < otherStart + slot.plannedMinutes * 60000;
    });
  }

  function queueAppointmentChange(patientId, appointmentId, scheduledAt) {
    const state = read();
    const appointment = readPreparedPatient(state, patientId)?.history.appointments?.rows.find(({ id }) => id === appointmentId);
    const reschedule = scheduledAt !== undefined;
    if (reschedule && (typeof scheduledAt !== 'string' || !(Date.parse(scheduledAt) > now()))) {
      throw new Error('Choisissez un nouveau créneau à venir.');
    }
    if (!appointment?.canCancelOffline || !['REQUESTED', 'SCHEDULED', 'CONFIRMED'].includes(appointment.status)
      || !(Date.parse(appointment.scheduledAt) > now()) || !/^\d{1,10}$/.test(appointment.revision ?? '')
      || state.pending.length >= 200 || state.pending.some((item) => appointmentChanges.includes(item.kind) && item.appointmentId === appointmentId)) {
      throw new Error('Ce rendez-vous ne peut pas être modifié depuis sa copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: reschedule ? 'appointment-reschedule' : 'appointment-cancellation',
      status: 'pending', patientId, appointmentId, revision: appointment.revision, scheduledAt, originalScheduledAt: appointment.scheduledAt,
    }] });
    return true;
  }

  function readReceptionTicket(patientId, appointmentId) {
    const record = readPreparedPatient(read(), patientId, true);
    if (!record) return null;
    if (appointmentId !== undefined) {
      const appointment = record.history.appointments?.rows.find(({ id }) => id === appointmentId);
      const timestamp = Date.parse(appointment?.checkedInAt);
      if (!['CHECKED_IN', 'IN_PROGRESS'].includes(appointment?.status) || !appointment.queueNumber || !Number.isFinite(timestamp)) return null;
      return { queueNumber: appointment.queueNumber, timestamp, facilityName: appointment.facilityName, service: 'Salle d’attente' };
    }
    const ticket = record.offlineReception?.ticket;
    return ticket?.queueNumber ? {
      queueNumber: ticket.queueNumber, timestamp: ticket.savedAt, facilityName: ticket.facilityName, service: 'Orientation',
    } : null;
  }

  function queueWalkInArrival(patientId, facilityId) {
    const state = read();
    const record = readPreparedPatient(state, patientId, true);
    const facility = record?.offlineReception?.facilities.find(({ id }) => id === facilityId);
    if (!facility || state.pending.length >= 200 || state.pending.some((item) => item.kind === 'walk-in-arrival' && item.patientId === patientId)) {
      throw new Error('Une arrivée est déjà en attente ou le site n’est pas disponible dans la copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'walk-in-arrival', status: 'pending', patientId, facilityId, facilityName: facility.name,
      recordedAt: new Date(now()).toISOString(),
    }] });
    return true;
  }

  function discardWalkInArrival(patientId) {
    const state = read();
    if (!readPreparedPatient(state, patientId)) throw new Error('Ce dossier local est indisponible.');
    write({ ...state, pending: state.pending.filter((item) => !(item.kind === 'walk-in-arrival'
      && item.patientId === patientId && item.status === 'failed')) });
    return true;
  }

  function queueAppointmentCheckIn(patientId, appointmentId) {
    const state = read();
    const appointment = readPreparedPatient(state, patientId)?.history.appointments?.rows.find(({ id }) => id === appointmentId);
    if (!appointment?.canCheckInOffline || !['SCHEDULED', 'CONFIRMED'].includes(appointment.status)
      || !/^\d{1,10}$/.test(appointment.revision ?? '') || state.pending.length >= 200
      || state.pending.some((item) => appointmentChanges.includes(item.kind) && item.appointmentId === appointmentId)) {
      throw new Error('Ce pointage est indisponible dans la copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'appointment-check-in', status: 'pending', patientId, appointmentId,
      revision: appointment.revision, originalScheduledAt: appointment.scheduledAt,
    }] });
    return true;
  }

  function discardAppointmentChange(patientId, appointmentId) {
    const state = read();
    const change = state?.pending.find((item) => item.patientId === patientId && item.appointmentId === appointmentId
      && appointmentChanges.includes(item.kind) && item.status === 'failed');
    if (!change || !readPreparedPatient(state, patientId)) {
      throw new Error('Seule une demande de rendez-vous refusée de ce dossier peut être retirée.');
    }
    write({ ...state, pending: state.pending.filter(({ id }) => id !== change.id) });
    return true;
  }

  function queueSpecialtyCreate(patientId, input) {
    const state = read();
    const copy = readPreparedPatient(state, patientId)?.history.specialties;
    const { specialty, title, scheduledAt, dialysisMachineId, plannedMinutes, previousEncounterId } = input ?? {};
    if (previousEncounterId !== undefined) {
      const previous = copy?.rows.find(({ id }) => id === previousEncounterId);
      if (previous?.status !== 'COMPLETED' || previous.specialty !== specialty
        || !(Date.parse(scheduledAt) > Date.parse(previous.scheduledAt))
        || copy.rows.some((row) => row.previousEncounterId === previousEncounterId && ['SCHEDULED', 'IN_PROGRESS'].includes(row.status))
        || state.pending.some((item) => item.kind === 'specialty-create' && item.patientId === patientId && item.previousEncounterId === previousEncounterId)) {
        throw new Error('Choisissez un suivi terminé et une date ultérieure. Un seul prochain suivi peut être préparé.');
      }
    }
    const dialysis = specialty === 'dialysis';
    if (dialysis && (!copy?.dialysisMachines?.some(({ id }) => id === dialysisMachineId)
      || !Number.isSafeInteger(plannedMinutes) || plannedMinutes < 1 || plannedMinutes > 1440)) {
      throw new Error('Choisissez la machine et la durée de la séance.');
    }
    if (dialysis && hasPendingDialysisOverlap(state, dialysisMachineId, scheduledAt, plannedMinutes)) {
      throw new Error('Ce poste a déjà une demande sur cette machine au même créneau.');
    }
    if (!copy?.creatable?.includes(specialty) || typeof title !== 'string' || !title.trim() || title.length > 200
      || typeof scheduledAt !== 'string' || !Number.isFinite(Date.parse(scheduledAt)) || Date.parse(scheduledAt) <= now()
      || state.pending.length >= 200 || state.pending.some((item) => item.kind === 'specialty-create'
        && item.patientId === patientId && item.specialty === specialty && item.scheduledAt === scheduledAt)) {
      throw new Error('Impossible de planifier ce suivi depuis la copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'specialty-create', status: 'pending', patientId, specialty, title: title.trim(), scheduledAt, previousEncounterId, ...(dialysis && { dialysisMachineId, plannedMinutes }),
    }] });
    return true;
  }

  function queueSpecialtyStatus(patientId, encounterId, status, note) {
    const state = read();
    const encounter = readPreparedPatient(state, patientId)?.history.specialties?.rows.find(({ id }) => id === encounterId);
    const eligible = status === 'CANCELLED'
      ? ['SCHEDULED', 'IN_PROGRESS'].includes(encounter?.status) && typeof note === 'string' && note.trim() && note.length <= 2000
      : status === 'IN_PROGRESS' ? encounter?.status === 'SCHEDULED'
      : status === 'COMPLETED' && encounter?.status === 'IN_PROGRESS' && encounter.steps?.length && encounter.steps.every(({ entry }) => entry);
    if (!eligible || !encounter.canChangeStatus || !Number.isFinite(Date.parse(encounter.updatedAt))
      || !/^[a-f0-9-]{36}$/i.test(encounterId) || !/^[a-z0-9-]+$/.test(encounter.specialty)
      || state.pending.length >= 200 || state.pending.some((item) =>
        ['specialty-status', 'specialty-step', 'specialty-document'].includes(item.kind) && item.encounterId === encounterId)) {
      throw new Error('Impossible de modifier le statut de ce suivi depuis sa copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'specialty-status', status: 'pending', patientId, encounterId, specialty: encounter.specialty,
      nextStatus: status, expectedUpdatedAt: encounter.updatedAt,
      ...(status === 'CANCELLED' && { statusNote: note.trim() }),
    }] });
    return true;
  }

  function queueSpecialtySchedule(patientId, encounterId, input) {
    const state = read();
    const copy = readPreparedPatient(state, patientId)?.history.specialties;
    const encounter = copy?.rows.find(({ id }) => id === encounterId);
    const title = typeof input?.title === 'string' ? input.title.trim() : '';
    const scheduledAt = input?.scheduledAt;
    if (encounter?.status !== 'SCHEDULED' || !encounter.canChangeStatus || !Number.isFinite(Date.parse(encounter.updatedAt))
      || !title || title.length > 200 || typeof scheduledAt !== 'string' || !Number.isFinite(Date.parse(scheduledAt))
      || state.pending.length >= 200 || state.pending.some((item) => item.encounterId === encounterId
        && ['specialty-status', 'specialty-step', 'specialty-document'].includes(item.kind))) {
      throw new Error('Impossible de replanifier ce suivi depuis sa copie locale.');
    }
    const dialysis = encounter.specialty === 'dialysis';
    const dialysisMachineId = input?.dialysisMachineId ?? encounter.dialysisMachineId;
    const plannedMinutes = input?.plannedMinutes ?? encounter.plannedMinutes;
    if (dialysis && (!dialysisMachineId
      || (dialysisMachineId !== encounter.dialysisMachineId && !copy.dialysisMachines?.some(({ id }) => id === dialysisMachineId))
      || !Number.isSafeInteger(plannedMinutes) || plannedMinutes < 1 || plannedMinutes > 1440)) {
      throw new Error('Choisissez une machine disponible dans la copie locale et une durée valide.');
    }
    if (dialysis && hasPendingDialysisOverlap(state, dialysisMachineId, scheduledAt, plannedMinutes)) {
      throw new Error('Une autre séance est déjà en attente sur cette machine au même créneau.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'specialty-status', status: 'pending', patientId, encounterId,
      specialty: encounter.specialty, schedule: { title, scheduledAt, ...(dialysis && { dialysisMachineId, plannedMinutes }) }, expectedUpdatedAt: encounter.updatedAt,
    }] });
    return true;
  }

  function queueSpecialtyDocument(patientId, encounterId, documentId) {
    const state = read();
    const history = readPreparedPatient(state, patientId)?.history;
    const encounter = history?.specialties?.rows.find(({ id }) => id === encounterId);
    const document = history?.documents?.rows.find(({ id }) => id === documentId);
    if (!encounter?.canLinkDocument || !['SCHEDULED', 'IN_PROGRESS'].includes(encounter.status)
      || !document || encounter.documentIds?.includes(documentId) || state.pending.length >= 200
      || state.pending.some((item) => item.encounterId === encounterId &&
        (item.kind === 'specialty-status' || (item.kind === 'specialty-document' && item.documentId === documentId)))) {
      throw new Error('Ce document ne peut pas être rattaché depuis la copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'specialty-document', status: 'pending', patientId, encounterId,
      documentId, title: document.title, specialty: encounter.specialty,
    }] });
    return true;
  }

  function discardSpecialtyOperation(patientId, operationId) {
    const state = read();
    if (!readPreparedPatient(state, patientId) || !state.pending.some((item) => item.id === operationId
      && item.patientId === patientId && item.status === 'failed' && specialtyOperations.includes(item.kind))) {
      throw new Error('Cette opération locale ne peut pas être retirée.');
    }
    write({ ...state, pending: state.pending.filter(({ id }) => id !== operationId) });
    return true;
  }

  function queueSpecialtyStep(patientId, encounterId, stepKey, note) {
    const state = read();
    const record = readPreparedPatient(state, patientId);
    const encounter = record?.history.specialties?.rows.find(({ id }) => id === encounterId);
    const step = encounter?.steps?.find(({ key }) => key === stepKey);
    if (!encounter?.canRecordStep || encounter.status !== 'IN_PROGRESS' || !step || (step.entry && !step.repeatable)
      || !/^[a-f0-9-]{36}$/i.test(encounterId) || !/^[a-z0-9-]+$/.test(encounter.specialty)
      || typeof note !== 'string' || !note.trim() || note.length > 2000 || state.pending.length >= 200
      || state.pending.some((item) => item.encounterId === encounterId && (item.kind === 'specialty-status' || (item.kind === 'specialty-step' && item.stepKey === stepKey)))) {
      throw new Error('Cette étape ne permet pas une saisie depuis la copie locale.');
    }
    const id = randomUUID();
    write({ ...state, pending: [...state.pending, {
      id, kind: 'specialty-step', status: 'pending', patientId, encounterId, specialty: encounter.specialty, stepKey,
      note: note.trim(), ...(step.entry && { updateId: id.replaceAll('-', '') }),
    }] });
    return true;
  }

  function queuePatientAdmission(patientId, input) {
    const state = read();
    const record = readPreparedPatient(state, patientId, true);
    const options = record?.admissionOptions;
    const { bedId, practitionerId, reason } = input ?? {};
    if (!options || record.stays?.length || record.pendingAdmission
      || !options.beds.some(({ id }) => id === bedId) || !options.practitioners.some(({ id }) => id === practitionerId)
      || typeof reason !== 'string' || !reason.trim() || reason.length > 8000 || state.pending.length >= 200) {
      throw new Error('Impossible de préparer l’admission avec le lit ou le médecin sélectionné.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'patient-admission', status: 'pending', patientId, bedId, practitionerId, reason: reason.trim(),
    }] });
    return true;
  }

  function queueAdmissionDischarge(patientId, admissionId, input) {
    const state = read();
    const stay = readPreparedPatient(state, patientId)?.stays?.find(({ id }) => id === admissionId);
    const fields = ['summary', 'diagnosis', 'conditionAtDischarge', 'treatment', 'medications', 'followUp', 'recommendations', 'destination'];
    if (stay?.canDischargeOffline !== true || !/^[a-f0-9-]{36}$/i.test(admissionId)
      || !Number.isFinite(Date.parse(stay.updatedAt)) || !input || state.pending.length >= 200
      || state.pending.some((item) => item.kind === 'admission-discharge' && item.admissionId === admissionId)
      || fields.some((key) => input[key] !== undefined && (typeof input[key] !== 'string' || input[key].length > 8000))
      || !input.summary?.trim() || !input.diagnosis?.trim()
      || !['STABLE', 'AMELIORE', 'GUERI', 'A_SURVEILLER', 'TRANSFERE', 'SORTIE_CONTRE_AVIS'].includes(input.conditionAtDischarge)) {
      throw new Error('La sortie ne peut pas être préparée depuis cette copie du séjour.');
    }
    const discharge = Object.fromEntries(fields.filter((key) => input[key]?.trim()).map((key) => [key, input[key].trim()]));
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'admission-discharge', status: 'pending', patientId, admissionId,
      expectedUpdatedAt: stay.updatedAt, discharge,
    }] });
    return true;
  }

  function queueLabCollection(patientId, orderId, sampleType, barcode) {
    const state = read();
    const order = readPreparedPatient(state, patientId)?.history.lab?.rows.find(({ id }) => id === orderId);
    const types = ['BLOOD', 'URINE', 'STOOL', 'SALIVA', 'TISSUE', 'OTHER'];
    if (order?.canCollectOffline !== true || order.status !== 'ORDERED' || !Number.isSafeInteger(order.version)
      || !/^[a-f0-9-]{36}$/i.test(orderId) || !types.includes(sampleType)
      || typeof barcode !== 'string' || (barcode.trim() && !/^[A-Za-z0-9_.-]{1,80}$/.test(barcode.trim()))
      || state.pending.length >= 200 || state.pending.some((item) => item.kind === 'lab-collection'
        && (item.orderId === orderId || (barcode.trim() && item.barcode === barcode.trim())))) {
      throw new Error('Le prélèvement n’est pas disponible ou son code-barres est invalide.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'lab-collection', status: 'pending', patientId, orderId, version: order.version,
      sampleType, collectedAt: new Date(now()).toISOString(), ...(barcode.trim() && { barcode: barcode.trim() }),
    }] });
    return true;
  }

  function queueLabResult(patientId, orderId, input) {
    const state = read();
    const order = readPreparedPatient(state, patientId)?.history.lab?.rows.find(({ id }) => id === orderId);
    const { testCode, value, text, unit, referenceRange } = input ?? {};
    if (!order?.canEnterOfflineResult || order.status !== 'IN_PROGRESS' || !Number.isSafeInteger(order.version)
      || !/^[a-f0-9-]{36}$/i.test(orderId)
      || typeof testCode !== 'string' || testCode.length > 120 || !order.tests?.some(({ code }) => code === testCode)
      || order.recordedTestCodes?.includes(testCode) || state.pending.length >= 200
      || state.pending.some((item) => item.kind === 'lab-result' && item.orderId === orderId && item.testCode === testCode)
      || [value, text, unit].some((entry) => typeof entry !== 'string' || entry.length > 2000)
      || (!value.trim() && !text.trim()) || typeof referenceRange !== 'string' || referenceRange.length > 255) {
      throw new Error('La saisie du résultat n’est pas disponible ou doit être corrigée.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'lab-result', status: 'pending', patientId, orderId, version: order.version, testCode,
      result: { value: value.trim(), text: text.trim(), unit: unit.trim() }, referenceRange: referenceRange.trim(),
    }] });
    return true;
  }

  function queueImagingValidation(patientId, orderId) {
    const state = read();
    const exam = readPreparedPatient(state, patientId)?.history.imaging?.rows.find(({ id }) => id === orderId);
    if (exam?.canValidateOffline !== true || exam.status !== 'IN_PROGRESS' || !exam.report?.trim()
      || !Number.isSafeInteger(exam.version) || !/^[a-f0-9-]{36}$/i.test(orderId) || state.pending.length >= 200
      || state.pending.some((item) => item.kind === 'imaging-validation' && item.orderId === orderId)) {
      throw new Error('Cette demande d’imagerie ne peut pas être validée depuis la copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'imaging-validation', status: 'pending', patientId, orderId, version: exam.version,
    }] });
    return true;
  }

  function queueLabValidation(patientId, resultId) {
    const state = read();
    const result = readPreparedPatient(state, patientId)?.history.labResults?.rows.find(({ id }) => id === resultId);
    if (result?.canValidateOffline !== true || result.validatedAt || !Number.isSafeInteger(result.version)
      || !/^[a-f0-9-]{36}$/i.test(resultId) || state.pending.length >= 200
      || state.pending.some((item) => item.kind === 'lab-validation' && item.resultId === resultId)) {
      throw new Error('Ce résultat ne peut pas être validé depuis la copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'lab-validation', status: 'pending', patientId, resultId, version: result.version,
    }] });
    return true;
  }

  function readLocalPatientConsultations(patientId) {
    return readPreparedPatient(read(), patientId)?.consultations ?? null;
  }

  function readLocalPatientHistory(patientId) {
    return readPreparedPatient(read(), patientId)?.history ?? {};
  }

  function readPreparedPatient(state, patientId, includeFileAvailability = false) {
    const time = now();
    if (!state || !(time < state.verifiedUntil)
        || !state.patientIndexEnabled || !(time < state.patientIndex?.verifiedUntil)) return null;
    const identity = state.patientIndex.rows.find(({ id }) => id === patientId);
    if (!identity) return null;
    const summary = state.patientSummaryEnabled && time < state.patientSummary?.verifiedUntil
      ? state.patientSummary : null;
    const staySnapshot = state.patientStaysEnabled && time < state.patientStays?.verifiedUntil
      ? state.patientStays : null;
    const stays = staySnapshot?.rows.filter((stay) => stay.patientId === patientId) ?? null;
    const pendingDischarges = includeFileAvailability ? state.pending.filter((item) =>
      item.kind === 'admission-discharge' && item.patientId === patientId) : [];
    const preparedStays = pendingDischarges.length ? [...(stays ?? [])] : stays;
    for (const item of pendingDischarges) {
      const index = preparedStays.findIndex(({ id }) => id === item.admissionId);
      const entry = {
        ...(preparedStays[index] ?? { id: item.admissionId }),
        localDischarge: { status: item.status, summary: item.discharge.summary },
      };
      if (index === -1) preparedStays.push(entry);
      else preparedStays[index] = entry;
    }
    const staysGeneratedAt = staySnapshot?.generatedAt;
    const pendingAdmission = includeFileAvailability && state.pending.find((item) => item.kind === 'patient-admission' && item.patientId === patientId);
    const admissionOptions = includeFileAvailability && time < state.admissionOptions?.verifiedUntil
      ? { ...state.admissionOptions, beds: state.admissionOptions.beds.filter(({ id }) => !state.pending.some((item) =>
        item.kind === 'patient-admission' && item.status === 'pending' && item.bedId === id)) } : undefined;
    const receptionOptions = time < state.receptionOptions?.verifiedUntil ? state.receptionOptions : null;
    const arrival = state.pending.find((item) => item.kind === 'walk-in-arrival' && item.patientId === patientId);
    const ticket = state.walkInTickets?.find((item) => item.patientId === patientId && time - item.savedAt < lease);
    const admissionView = {
      ...(includeFileAvailability && (receptionOptions || arrival || ticket) && { offlineReception: {
        facilities: receptionOptions?.facilities ?? [], ticket,
        pending: arrival ? { facilityName: arrival.facilityName, status: arrival.status, reason: arrival.reviewReason } : undefined,
      } }),
      ...(admissionOptions && { admissionOptions }),
      ...(pendingAdmission && { pendingAdmission: {
        status: pendingAdmission.status, reason: pendingAdmission.reason, reviewReason: pendingAdmission.reviewReason,
      } }),
    };
    const consultations = recentTables(state).find(({ listKey }) =>
      listKey === tableScope(`patient-consultations:${patientId}`, 100, [])) ?? null;
    const history = Object.fromEntries(Object.entries(store.readPatientHistory(state, patientId) ?? {})
      .filter(([, section]) => section.savedAt <= time && time - section.savedAt < lease));
    if (includeFileAvailability) {
      if (history.appointments) {
        const changes = new Map(state.pending.filter((item) => item.patientId === patientId &&
          appointmentChanges.includes(item.kind)).map((item) => [item.appointmentId, item]));
        const rows = [...history.appointments.rows];
        for (const change of changes.values()) {
          if (change.status === 'failed' && !rows.some(({ id }) => id === change.appointmentId)) {
            rows.push({ id: change.appointmentId, scheduledAt: change.originalScheduledAt, canCancelOffline: false });
          }
        }
        history.appointments = { ...history.appointments, rows: rows.map((row) => {
          const change = changes.get(row.id);
          return { ...row,
            localChangeReason: change?.reviewReason,
            localCheckIn: change?.kind === 'appointment-check-in' ? change.status : undefined,
            localCancellation: change?.kind === 'appointment-cancellation' ? change.status : undefined,
            localReschedule: change?.kind === 'appointment-reschedule' ? { status: change.status, scheduledAt: change.scheduledAt } : undefined,
          };
        }) };
      }
      const specialtyFailures = state.pending.filter((item) => item.patientId === patientId
        && item.status === 'failed' && specialtyOperations.includes(item.kind));
      if (specialtyFailures.length) {
        const copy = history.specialties ?? { rows: [], partial: true, savedAt: time };
        history.specialties = { ...copy, failures: specialtyFailures.map((item) => ({
          id: item.id, kind: item.kind, reason: item.reviewReason,
          title: item.title ?? item.schedule?.title ?? copy.rows.find(({ id }) => id === item.encounterId)?.title,
          note: item.note ?? item.statusNote,
          scheduledAt: item.schedule?.scheduledAt ?? item.scheduledAt,
        })) };
      }
      if (history.specialties) {
        const pending = state.pending.filter((item) => item.kind === 'specialty-step' && item.patientId === patientId);
        const statuses = state.pending.filter((item) => item.kind === 'specialty-status' && item.patientId === patientId);
        const links = state.pending.filter((item) => item.kind === 'specialty-document' && item.patientId === patientId);
        const statusByEncounter = new Map(statuses.map((item) => [item.encounterId, item]));
        const pendingCreates = state.pending.filter((item) => item.kind === 'specialty-create' && item.patientId === patientId)
          .map(({ id, specialty, title, scheduledAt, status, previousEncounterId }) => ({ id, specialty, title, scheduledAt, status, previousEncounterId }));
        history.specialties = { ...history.specialties, pendingCreates, rows: history.specialties.rows.map((row) => ({
          ...row, pendingDocuments: links.filter(({ encounterId }) => encounterId === row.id).map(({ documentId, title, status }) => ({ documentId, title, status })),
          pendingStatus: statusByEncounter.get(row.id)?.status, pendingStatusNote: statusByEncounter.get(row.id)?.statusNote, pendingSchedule: statusByEncounter.get(row.id)?.schedule, pendingSteps: pending.filter(({ encounterId }) => encounterId === row.id)
            .map(({ stepKey, status, note }) => ({ stepKey, status, note })),
        })) };
      }
      if (history.documents) {
        const pending = state.pending.filter((item) => patientDocumentPending(item) && item.patientId === patientId)
          .map(({ id, title, status, savedAt, type, documentType }) => ({
            id, title, type: documentType ?? 'OTHER', issuedAt: new Date(savedAt).toISOString(),
            fileId: id, contentType: type ?? 'application/pdf', localDocumentStatus: status,
          }));
        history.documents = { ...history.documents, rows: [...pending, ...history.documents.rows] };
      }
      const files = new Set(store.listPatientFileKeys(state, patientId, time));
      const keys = {
        lab: () => null,
        labResults: () => null,
        imaging: (row) => row.hasExamImage === true ? row.id : null,
        billing: (row) => unavailableInvoiceStatuses.includes(row.status) ? null : `invoice:${row.id}`,
        documents: (row) => !row.fileId ? null : row.contentType ? `document:${row.id}:${row.fileId}` : `document:${row.id}`,
      };
      for (const [section, key] of Object.entries(keys)) {
        if (!history[section]) continue;
        history[section] = { ...history[section], rows: history[section].rows.map((row) => {
          const fileKey = key(row);
          const kind = section === 'lab' ? 'lab-start' : 'imaging-start';
          const pending = ['imaging', 'lab'].includes(section) && state.pending.find((item) =>
            item.kind === kind && item.patientId === patientId && item.orderId === row.id);
          const report = section === 'imaging' && state.pending.find((item) =>
            item.kind === 'imaging-report' && item.patientId === patientId && item.orderId === row.id);
          const collection = section === 'lab' && state.pending.find((item) =>
            item.kind === 'lab-collection' && item.patientId === patientId && item.orderId === row.id);
          const labResults = section === 'lab' ? state.pending.filter((item) =>
            item.kind === 'lab-result' && item.patientId === patientId && item.orderId === row.id)
            .map(({ testCode, status, result, referenceRange }) => ({ testCode, status, result, referenceRange })) : [];
          const image = section === 'imaging' && state.pending.find((item) =>
            item.kind === 'imaging-image' && item.patientId === patientId && item.orderId === row.id);
          const validation = ['labResults', 'imaging'].includes(section) && state.pending.find((item) =>
            item.patientId === patientId && (section === 'labResults' ? item.kind === 'lab-validation' && item.resultId === row.id
              : item.kind === 'imaging-validation' && item.orderId === row.id));
          return { ...row, ...(collection && { localLabCollection: collection.status }), ...(image && { localExamImage: image.status }), ...(validation && { localValidation: validation.status }), ...(labResults.length && { localLabResults: labResults }), ...(report && { localExamReport: { status: report.status, text: report.report } }), ...(pending && { localExamStart: pending.status }), localFileStatus: !fileKey ? 'none' : row.localDocumentStatus || files.has(fileKey) ? 'available' : 'missing' };
        }) };
      }
    }
    const patientSummary = summary?.rows.find(({ id }) => id === patientId);
    if (!patientSummary) return { identity, summary: null, generatedAt: undefined, stays: preparedStays, staysGeneratedAt, consultations, history, ...admissionView };
    const { latestVitals, ...clinical } = patientSummary;
    return { identity, summary: { ...clinical, ...(summary.vitalsIncluded === true && latestVitals && { latestVitals }) },
      generatedAt: summary.generatedAt, stays: preparedStays, staysGeneratedAt, consultations, history, ...admissionView };
  }

  function readEmbeddedTables() {
    return recentTables(read()).filter(({ key }) => !key.startsWith('patient-consultations:'))
      .map(({ key, listKey, title, page, pageSize, filtered, savedAt }) =>
        ({ key, listKey, title, page, pageSize, filtered, savedAt }));
  }

  function readEmbeddedTable(key) {
    if (typeof key !== 'string' || key.startsWith('patient-consultations:')) return null;
    return readTable(key);
  }

  function readTable(key) {
    if (isPharmacyTable(key)) return null;
    return store.readDownloadedTable(key, now(), lease);
  }

  async function downloadPacsSignatures(owner) {
    const response = await request('/diagnostics/imaging-studies/offline-signatures');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Les comptes rendus PACS sont indisponibles.');
    const payload = await response.json();
    if (!matches(owner, { id: payload.ownerId, organizationId: payload.organizationId })
      || !Array.isArray(payload.rows)) return null;
    return { rows: payload.rows, truncated: payload.truncated === true, savedAt: now(), verifiedUntil: now() + lease };
  }

  function readLocalPacsSignatures() {
    const state = read();
    if (!state || now() >= state.verifiedUntil) return null;
    const snapshot = state.pacsSignatures;
    const pending = state.pending.filter(({ kind }) => kind === 'pacs-signature')
      .map(({ id, studyId, version, patientName, requestNumber, status, finalReport, reviewReason, attempted }) =>
        ({ id, studyId, version, patientName, requestNumber, status, finalReport, reviewReason, canWithdraw: attempted === false && status === 'pending' }));
    const copy = now() < snapshot?.verifiedUntil ? {
      ...snapshot, rows: snapshot.rows.filter((row) => !pending.some((item) => item.studyId === row.id && (item.status === 'pending' || item.version === row.version))),
    } : null;
    return copy || pending.length ? { copy, pending } : null;
  }

  function readPacsSignatureOperations(userId) {
    const state = read();
    if (!state || state.ownerId !== userId || now() >= state.verifiedUntil) return [];
    return state.pending.filter(({ kind }) => kind === 'pacs-signature')
      .map(({ id, kind, studyId, requestNumber, status, reviewReason }) => ({ id, kind, studyId, requestNumber, status, reviewReason }));
  }

  function rejectedPacsReport(state, studyId, version, id) {
    const item = state.pending.findLast((row) => row.kind === 'pacs-signature' && row.studyId === studyId
      && row.version <= version && row.status === 'failed' && (id === undefined || row.id === id));
    return item ? { id: item.id, finalReport: item.finalReport } : null;
  }

  function readRejectedPacsReport(studyId, version, userId, id) {
    const state = read();
    const copy = state?.pacsSignatures;
    if (!state || state.ownerId !== userId || now() >= state.verifiedUntil || !(now() < copy?.verifiedUntil)
      || !copy.rows.some((row) => row.id === studyId && row.version === version)) return null;
    return rejectedPacsReport(state, studyId, version, id);
  }

  async function openPacsSignatureReview(studyId, id, userId) {
    const state = read();
    if (!state || state.ownerId !== userId || now() >= state.verifiedUntil
      || !rejectedPacsReport(state, studyId, Number.MAX_SAFE_INTEGER, id)) return null;
    const revision = sessionRevision;
    const response = await request(`/diagnostics/imaging-studies/${encodeURIComponent(studyId)}/signature-review`);
    if (!response.ok) {
      const current = read();
      const copy = current?.pacsSignatures;
      if ([403, 404].includes(response.status) && revision === sessionRevision && current
        && matches(current, { id: userId, organizationId: state.organizationId })
        && copy?.rows.some((row) => row.id === studyId)) {
        write({ ...current, pacsSignatures: { ...copy, rows: copy.rows.filter((row) => row.id !== studyId) } });
      }
      return null;
    }
    const study = await response.json();
    const current = read();
    if (revision !== sessionRevision || !current || !matches(current, { id: userId, organizationId: state.organizationId })
      || now() >= current.verifiedUntil || study?.id !== studyId
      || !matches(state, { id: study.ownerId, organizationId: study.organizationId })
      || !Number.isSafeInteger(study.version) || study.version < 1) return null;
    const draft = rejectedPacsReport(current, studyId, study.version, id);
    if (!draft) return null;
    const timestamp = now();
    const copy = timestamp < current.pacsSignatures?.verifiedUntil ? current.pacsSignatures : null;
    const rows = copy?.rows ?? [];
    const previous = rows.find((row) => row.id === studyId);
    if (previous?.version > study.version) return null;
    const { version, modality, finalReport, requestNumber, patientName, medicalRecordNumber } = study;
    const updated = { id: studyId, version, modality, finalReport, requestNumber, patientName, medicalRecordNumber };
    write({ ...current, pacsSignatures: {
      rows: [updated, ...rows.filter((row) => row.id !== studyId)].slice(0, 100),
      truncated: copy?.truncated === true || (rows.length >= 100 && !previous),
      savedAt: copy?.savedAt ?? timestamp,
      verifiedUntil: copy?.verifiedUntil ?? Math.min(timestamp + lease, current.verifiedUntil),
    } });
    return { study, draft };
  }

  function clearRejectedPacsReport(id, studyId, userId) {
    const state = read();
    if (!state || state.ownerId !== userId || now() >= state.verifiedUntil) return;
    const remaining = state.pending.filter((row) =>
      row.id !== id || row.studyId !== studyId || row.kind !== 'pacs-signature' || row.status !== 'failed',
    );
    if (remaining.length !== state.pending.length) write({ ...state, pending: remaining });
  }

  function queuePacsSignature(studyId, finalReport, version, userId, previousId) {
    const state = read();
    const study = readLocalPacsSignatures()?.copy?.rows.find(({ id }) => id === studyId);
    const previous = previousId && readRejectedPacsReport(studyId, version, userId, previousId);
    if (!study || (userId !== undefined && state.ownerId !== userId) || version !== study.version
      || (previousId ? previous?.id !== previousId : state.pending.length >= 200)
      || typeof finalReport !== 'string' || !finalReport.trim() || finalReport.length > 50000) {
      throw new Error('Le compte rendu a changé ou n’est plus disponible dans la copie locale.');
    }
    write({ ...state, pending: [...state.pending.filter(({ id }) => id !== previousId), {
      id: randomUUID(), kind: 'pacs-signature', status: 'pending', attempted: false, studyId, version: study.version,
      patientName: study.patientName, requestNumber: study.requestNumber, finalReport: finalReport.trim(),
    }] });
    return readLocalPacsSignatures();
  }

  function withdrawPacsSignature(id) {
    const state = read();
    if (!state || !(now() < state.verifiedUntil)
      || !state.pending.some((row) => row.id === id && row.kind === 'pacs-signature'
        && row.status === 'pending' && row.attempted === false)) {
      throw new Error('Cette signature ne peut plus être retirée.');
    }
    write({ ...state, pending: state.pending.filter((row) => row.id !== id) });
    return readLocalPacsSignatures();
  }

  async function downloadBloodReservations(owner) {
    const response = await request('/blood-bank/transfusions/offline-reservations');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('La liste des réservations est indisponible.');
    const payload = await response.json();
    if (!matches(owner, { id: payload.ownerId, organizationId: payload.organizationId })
      || !Array.isArray(payload.rows)) return null;
    return {
      rows: payload.rows, canReserve: payload.canReserve !== false, canCancel: payload.canCancel === true, truncated: payload.truncated === true,
      confirmed: Array.isArray(payload.confirmed) ? payload.confirmed.slice(0, 100)
        .filter((row) => ['ORDERED', 'ISSUED'].includes(row.status))
        .map(({ id, version, status, patientName, medicalRecordNumber, bagNumber, expiresAt, issuedAt }) =>
          ({ id, version, status, patientName, medicalRecordNumber, bagNumber, expiresAt, issuedAt })) : [],
      confirmedTruncated: payload.confirmedTruncated === true, savedAt: now(), verifiedUntil: now() + lease,
    };
  }

  function readLocalBloodReservations() {
    const state = read();
    if (!state || now() >= state.verifiedUntil) return null;
    const pending = state.pending.filter(({ kind }) => kind === 'blood-reservation')
      .map(({ id, bloodProductId, patientName, bagNumber, status }) => ({ id, bloodProductId, patientName, bagNumber, status }));
    const cancellations = state.pending.filter(({ kind }) => kind === 'blood-reservation-cancellation');
    const confirmations = state.pending.filter(({ kind }) => kind === 'blood-transfusion-confirmation')
      .map(({ id, transfusionId, bagNumber, nextStatus, status }) => ({ id, transfusionId, bagNumber, nextStatus, status }));
    const snapshot = state.bloodReservations;
    const copy = now() < snapshot?.verifiedUntil ? { ...snapshot, rows: snapshot.rows.map((row) => ({
      ...row, bags: row.bags.filter((bag) => Date.parse(bag.expiresAt) > now()
        && !pending.some((item) => item.bloodProductId === bag.id)),
    })).filter((row) => row.bags.length),
    confirmed: (snapshot.confirmed ?? []).map((row) => ({ ...row, cancellationStatus: cancellations.findLast((item) =>
      item.transfusionId === row.id && (item.status === 'pending' || item.version === row.version))?.status,
      transfusionPrepared: Boolean(readBloodTransfusionDraft(row.id, row.version, state.ownerId, state)),
    })),
    } : null;
    const cancellationReviews = cancellations.filter(({ status }) => status === 'failed')
      .map(({ id, bagNumber, reviewReason }) => ({ id, bagNumber, reviewReason }));
    return copy || pending.length || cancellations.length || confirmations.length ? { copy, pending, cancellationReviews, confirmations } : null;
  }

  function readBloodTransfusionDraft(id, version, userId, state = read()) {
    const copy = state?.bloodReservations;
    if (!state || state.ownerId !== userId || now() >= state.verifiedUntil || !copy?.canCancel || !(now() < copy.verifiedUntil)
      || !Number.isSafeInteger(version) || version < 1
      || state.pending.some((row) => row.transfusionId === id && (row.kind === 'blood-transfusion-confirmation'
        || (row.kind === 'blood-reservation-cancellation' && row.status === 'pending')))) return null;
    const row = copy.confirmed?.find((item) => item.id === id && item.version === version && ['ORDERED', 'ISSUED'].includes(item.status));
    if (!row || row.needsRefresh || !(Date.parse(row.expiresAt) > now())) return null;
    const nextStatus = row.status === 'ORDERED' ? 'ISSUED' : 'ADMINISTERED';
    const draft = (state.bloodDeliveryDrafts ?? []).find((item) => item.id === id && item.version === version
      && (item.nextStatus ?? 'ISSUED') === nextStatus && item.bagNumber === row.bagNumber && now() - item.savedAt < lease);
    return draft ? { bagNumber: draft.bagNumber, savedAt: draft.savedAt, nextStatus, ...(draft.administeredAt && { administeredAt: draft.administeredAt }) } : null;
  }

  function saveBloodTransfusionDraft(id, version, value, userId, administeredAt) {
    const state = read();
    const copy = readLocalBloodReservations()?.copy;
    const row = copy?.confirmed.find((item) => item.id === id);
    const bagNumber = typeof value === 'string' ? value.trim() : '';
    if (!copy?.canCancel || state.pending.some((item) => item.kind === 'blood-transfusion-confirmation' && item.transfusionId === id)
      || (userId !== undefined && state.ownerId !== userId)
      || !['ORDERED', 'ISSUED'].includes(row?.status) || row.version !== version || !Number.isSafeInteger(version) || version < 1
      || row.cancellationStatus || row.needsRefresh || !(Date.parse(row.expiresAt) > now())
      || !bagNumber || bagNumber.length > 200 || row.bagNumber !== bagNumber) {
      throw new Error('Vérifiez le numéro de la poche réservée et sa disponibilité dans la copie locale.');
    }
    const nextStatus = row.status === 'ORDERED' ? 'ISSUED' : 'ADMINISTERED';
    if (administeredAt !== undefined && (nextStatus !== 'ADMINISTERED'
      || typeof administeredAt !== 'string' || !Number.isFinite(Date.parse(administeredAt))
      || new Date(administeredAt).toISOString() !== administeredAt || Date.parse(administeredAt) > now())) {
      throw new Error('Vérifiez la date et l’heure de l’administration.');
    }
    const savedAt = now();
    const drafts = (state.bloodDeliveryDrafts ?? []).filter((draft) => draft.id !== id && savedAt - draft.savedAt < lease);
    write({ ...state, bloodDeliveryDrafts: [{ id, version, nextStatus, bagNumber, savedAt, administeredAt }, ...drafts].slice(0, 100) });
    return readLocalBloodReservations();
  }

  function queueBloodTransfusionConfirmation(id, version) {
    const state = read();
    const draft = readBloodTransfusionDraft(id, version, state?.ownerId, state);
    if (!draft || state.pending.length >= 200 || (draft.nextStatus === 'ADMINISTERED' && !draft.administeredAt)) {
      throw new Error('Vérifiez la préparation de la poche et la date de l’administration.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'blood-transfusion-confirmation', status: 'pending', transfusionId: id,
      version, bagNumber: draft.bagNumber, nextStatus: draft.nextStatus, administeredAt: draft.administeredAt,
    }] });
    return readLocalBloodReservations();
  }

  function clearBloodTransfusionDraft(id, version, userId) {
    const state = read();
    if (!state || (userId !== undefined && state.ownerId !== userId) || !(now() < state.verifiedUntil)) return;
    const drafts = state.bloodDeliveryDrafts ?? [];
    const remaining = drafts.filter((draft) => draft.id !== id || draft.version !== version);
    if (remaining.length !== drafts.length) write({ ...state, bloodDeliveryDrafts: remaining });
  }

  function readBloodCancellationOperations(userId) {
    const state = read();
    if (!state || state.ownerId !== userId || now() >= state.verifiedUntil) return [];
    return state.pending.filter(({ kind }) => kind === 'blood-reservation-cancellation')
      .map(({ id, kind, bagNumber, status, reviewReason }) => ({ id, kind, bagNumber, status, reviewReason }));
  }

  function dismissBloodCancellationReview(id, userId) {
    const state = read();
    if (readBloodCancellationOperations(userId ?? state?.ownerId).some((row) => row.id === id && row.status === 'failed')) {
      write({ ...state, pending: state.pending.filter((item) => item.id !== id) });
    }
    return readLocalBloodReservations();
  }

  function queueBloodReservationCancellation(id, version, value, userId) {
    const state = read();
    const copy = readLocalBloodReservations()?.copy;
    const row = copy?.confirmed.find((item) => item.id === id);
    const reason = typeof value === 'string' ? value.trim() : '';
    if (!copy?.canCancel || state.pending.some((item) => item.kind === 'blood-transfusion-confirmation' && item.transfusionId === id)
      || (userId !== undefined && state.ownerId !== userId)
      || row?.status !== 'ORDERED' || row.cancellationStatus || row.needsRefresh || row.version !== version
      || !Number.isSafeInteger(version) || version < 1 || !reason || reason.length > 2000 || state.pending.length >= 200) {
      throw new Error('Vérifiez la réservation et le motif d’annulation.');
    }
    write({ ...state, bloodDeliveryDrafts: (state.bloodDeliveryDrafts ?? []).filter((draft) => draft.id !== id),
      pending: [...state.pending, { id: randomUUID(), kind: 'blood-reservation-cancellation', status: 'pending',
      transfusionId: id, version, reason, bagNumber: row.bagNumber }] });
    return readLocalBloodReservations();
  }

  function queueBloodReservation(bloodRequestId, bloodProductId) {
    const state = read();
    const copy = readLocalBloodReservations()?.copy;
    const row = copy?.canReserve !== false ? copy?.rows.find(({ id }) => id === bloodRequestId) : undefined;
    const bag = row?.bags.find(({ id }) => id === bloodProductId);
    if (!bag || state.pending.length >= 200) throw new Error('Cette poche est indisponible dans la copie locale.');
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'blood-reservation', status: 'pending', bloodRequestId, bloodProductId,
      patientName: row.patientName, bagNumber: bag.bagNumber,
    }] });
    return readLocalBloodReservations();
  }

  async function downloadBloodRequests(owner) {
    const response = await request('/blood-bank/payment-requests?paidOnly=true&limit=100');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('La file de banque de sang est indisponible.');
    const payload = await response.json();
    if (!matches(owner, { id: payload.ownerId, organizationId: payload.organizationId })
      || payload.canPrepare !== true || !Array.isArray(payload.data)) return null;
    const rows = payload.data.filter(({ paymentStatus, serviceStatus }) => paymentStatus === 'PAYE' && serviceStatus === 'WAITING')
      .slice(0, 100).map(({ id, patientName, medicalRecordNumber, serviceName, quantity, invoiceNumber }) =>
        ({ id, patientName, medicalRecordNumber, serviceName, quantity, invoiceNumber }));
    return { rows, truncated: Number(payload.meta?.pages) > 1, savedAt: now(), verifiedUntil: now() + lease };
  }

  function readLocalBloodRequests() {
    const state = read();
    if (!state || now() >= state.verifiedUntil) return null;
    const copy = now() < state.bloodRequests?.verifiedUntil ? state.bloodRequests : null;
    const pending = state.pending.filter(({ kind }) => kind === 'blood-request')
      .map(({ id, chargeId, patientName, status, indication }) => ({ id, chargeId, patientName, status, indication }));
    return copy || pending.length ? { copy, pending } : null;
  }

  function queueBloodRequest(chargeId, input) {
    const state = read();
    const queue = readLocalBloodRequests();
    const request = queue?.copy?.rows.find(({ id }) => id === chargeId);
    const { bloodGroup, componentType, indication, emergency } = input ?? {};
    if (!request || !/^[a-f0-9-]{36}$/i.test(chargeId) || state.pending.length >= 200
      || queue.pending.some((item) => item.chargeId === chargeId)
      || !['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].includes(bloodGroup)
      || typeof componentType !== 'string' || !componentType.trim() || componentType.length > 180
      || typeof indication !== 'string' || !indication.trim() || indication.length > 8000) {
      throw new Error('Vérifiez le paiement et les informations de la demande.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'blood-request', status: 'pending', chargeId, patientName: request.patientName,
      bloodGroup, componentType: componentType.trim(), indication: indication.trim(), emergency: emergency === true,
    }] });
    return readLocalBloodRequests();
  }

  async function downloadStock(owner) {
    const response = await request('/inventory/items/offline-stock');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('La copie du stock est indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId }) || !Array.isArray(data.rows)) return null;
    const rows = data.rows.slice(0, 1000).map(({ id, sku, name, unit, quantity, version, facilityName }) =>
      ({ id, sku, name, unit, quantity, version, facilityName }));
    return { rows, truncated: data.truncated === true, savedAt: now(), verifiedUntil: now() + lease };
  }

  function readLocalStock() {
    const state = read();
    if (!state || !(now() < state.verifiedUntil)) return null;
    const copy = now() < state.stockSnapshot?.verifiedUntil ? state.stockSnapshot : null;
    const pending = state.pending.filter(({ kind }) => kind === 'stock-movement')
      .map(({ id, stockItemId, name, type, quantity, reference, status, reviewReason }) =>
        ({ id, stockItemId, name, type, quantity, reference, status, reviewReason }));
    return copy || pending.length ? { copy, pending } : null;
  }

  function queueStockMovement(input) {
    const state = read();
    const snapshot = readLocalStock();
    const { stockItemId, type, quantity, reference } = input ?? {};
    const item = snapshot?.copy?.rows.find(({ id }) => id === stockItemId);
    if (!item || !/^[a-f0-9-]{36}$/i.test(stockItemId) || !Number.isSafeInteger(item.version)
      || !['RECEIPT', 'ISSUE'].includes(type) || typeof quantity !== 'string' || !/^\d+(?:\.\d{1,3})?$/.test(quantity)
      || Number(quantity) <= 0 || Number(quantity) > 1_000_000 || (type === 'ISSUE' && Number(quantity) > Number(item.quantity))
      || typeof reference !== 'string' || !reference.trim() || reference.length > 180 || state.pending.length >= 200
      || snapshot.pending.some((pending) => pending.stockItemId === stockItemId)) {
      throw new Error('Vérifiez l’article, la quantité, la référence et les mouvements en attente.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'stock-movement', status: 'pending', stockItemId, name: item.name,
      type, quantity, reference: reference.trim(), version: item.version,
    }] });
    return readLocalStock();
  }

  function discardStockMovement(id) {
    if (!readLocalStock()?.pending.some((item) => item.id === id && item.status === 'failed')) {
      throw new Error('Seul un mouvement refusé peut être retiré.');
    }
    const state = read();
    write({ ...state, pending: state.pending.filter((item) => item.id !== id) });
    return readLocalStock();
  }

  async function downloadWaitingRoom(owner) {
    const response = await request('/reception/waiting-room/offline');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('La copie de la salle d’attente est indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })
      || !['hospital', 'orientation', 'practitioner'].includes(data.scope) || !Array.isArray(data.rows)) return null;
    return {
      scope: data.scope, callCandidateId: typeof data.callCandidateId === 'string' ? data.callCandidateId : null, canStart: data.canStart === true,
      rows: data.rows.slice(0, 200).map(({ id, version, queueNumber, patientName, status, checkedInAt, facilityName, practitionerName }) =>
        ({ id, version, queueNumber, patientName, status, checkedInAt, facilityName, practitionerName })),
      truncated: data.truncated === true || data.rows.length > 200, savedAt: now(), verifiedUntil: now() + lease,
    };
  }

  function isWaitingRoomOperation({ kind }) {
    return kind === 'waiting-room-start' || kind === 'waiting-room-close';
  }

  function waitingRoomReview(state) {
    if (!state || now() >= state.verifiedUntil) return [];
    return state.pending.filter((item) => isWaitingRoomOperation(item) && item.status === 'failed')
      .map(({ id, kind, queueNumber, reviewReason }) => ({ id, kind, queueNumber, reviewReason }));
  }

  function hasLocalWaitingRoom() {
    return Boolean(readLocalWaitingRoom() || waitingRoomReview(read()).length);
  }

  function readWaitingRoomReview(userId) {
    const state = read();
    return state?.ownerId === userId ? waitingRoomReview(state) : [];
  }

  function rememberWaitingRoom(originView) {
    const state = read();
    if (!state || !hasLocalWaitingRoom() || !['doctor', 'reception'].includes(originView) || state.waitingRoomOrigin === originView) return;
    write({ ...state, waitingRoomOrigin: originView });
  }

  function readWaitingRoomOrigin() {
    const originView = read()?.waitingRoomOrigin;
    return hasLocalWaitingRoom() && ['doctor', 'reception'].includes(originView) ? originView : null;
  }

  function clearWaitingRoomOrigin() {
    const state = read();
    if (state?.waitingRoomOrigin) write({ ...state, waitingRoomOrigin: null });
  }

  function dismissWaitingRoomReview(id, userId) {
    const state = read();
    if ((userId === undefined || state?.ownerId === userId) && waitingRoomReview(state).some((item) => item.id === id)) {
      write({ ...state, pending: state.pending.filter((item) => item.id !== id) });
    }
    return snapshot();
  }

  function readLocalWaitingRoom() {
    const state = read();
    const copy = state?.waitingRoom;
    if (!state || now() >= state.verifiedUntil || !copy || now() >= copy.verifiedUntil) return null;
    return { ...copy, rows: copy.rows.map((row) => {
      const operation = state.pending.findLast((item) => isWaitingRoomOperation(item) && item.encounterId === row.id
        && (item.status !== 'failed' || item.version === row.version));
      return operation ? { ...row, localStart: operation.status, closingLocally: operation.kind === 'waiting-room-close' } : row;
    }) };
  }

  function readPreparedWaitingRoomCall(userId) {
    const state = read();
    const draft = state?.preparedWaitingRoomCall;
    if (!draft || (userId !== undefined && state.ownerId !== userId)
      || !(now() < state.verifiedUntil) || !(now() - draft.savedAt < lease)) return null;
    return { ...draft, offlineOwnerId: state.ownerId, offlineOrganizationId: state.organizationId };
  }

  function prepareWaitingRoomCall(id, version) {
    const state = read();
    const copy = readLocalWaitingRoom();
    const candidate = copy?.rows.find((row) => row.id === id && row.status === 'WAITING');
    if (state?.pending.some((row) => row.kind === 'waiting-room-call' && row.status === 'pending')
      || copy?.callCandidateId !== id || !candidate || !Number.isSafeInteger(version) || candidate.version !== version || version < 1) {
      throw new Error('Le prochain ticket ne peut plus être préparé sur ce poste.');
    }
    write({ ...state, preparedWaitingRoomCall: { id: randomUUID(), expectedEncounterId: id, expectedVersion: version,
      queueNumber: candidate.queueNumber, savedAt: now() } });
    return snapshot();
  }

  function queuePreparedWaitingRoomCall(id) {
    const state = read();
    const draft = readPreparedWaitingRoomCall();
    if (!draft || draft.id !== id || state.pending.length >= 200
      || state.pending.some((row) => row.kind === 'waiting-room-call' && row.status === 'pending')) {
      throw new Error('Cet appel ne peut pas être mis en attente.');
    }
    write({ ...state, preparedWaitingRoomCall: null, pending: [...state.pending, {
      id, kind: 'waiting-room-call', status: 'pending', encounterId: draft.expectedEncounterId,
      version: draft.expectedVersion, queueNumber: draft.queueNumber,
    }] });
    return snapshot();
  }

  function clearPreparedWaitingRoomCall(id, userId) {
    const state = read();
    if (readPreparedWaitingRoomCall(userId)?.id === id) write({ ...state, preparedWaitingRoomCall: null });
  }

  function queueWaitingRoomStart(encounterId, close = false) {
    const closing = close === true;
    const state = read();
    const copy = readLocalWaitingRoom();
    const row = copy?.rows.find(({ id }) => id === encounterId);
    const start = closing && row?.status === 'CALLED' && row.localStart === 'pending' && !row.closingLocally
      ? state.pending.find((item) => item.kind === 'waiting-room-start' && item.encounterId === encounterId
        && item.version === row.version && item.status === 'pending')
      : null;
    const eligible = start || (row?.status === (closing ? 'IN_PROGRESS' : 'CALLED') && !row.localStart);
    if (!copy?.canStart || !eligible || !Number.isSafeInteger(row.version) || row.version < 1
      || row.needsRefresh || state.pending.length >= 200) {
      throw new Error('Cette action sur le ticket est indisponible hors connexion.');
    }
    write({ ...state, pending: [...state.pending,
      { id: randomUUID(), kind: closing ? 'waiting-room-close' : 'waiting-room-start', status: 'pending', encounterId,
        queueNumber: row.queueNumber, version: start ? start.version + 1 : row.version, ...(start && { waitingRoomStartId: start.id }) }] });
    return snapshot();
  }

  async function downloadReceptionOptions(owner) {
    const response = await request('/reception/walk-in-ticket/offline');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Les sites de réception sont momentanément indisponibles.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId }) || !Array.isArray(data.facilities)) return null;
    return { facilities: data.facilities.slice(0, 100), verifiedUntil: now() + lease };
  }

  async function readAdmissionOptions(owner) {
    const response = await request('/admissions/offline-options');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Les options d’admission sont indisponibles.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })
      || !Array.isArray(data.beds) || !Array.isArray(data.practitioners)) return null;
    return {
      beds: data.beds.slice(0, 1000).map(({ id, code, facilityName, ward, room }) => ({ id, code, facilityName, ward, room })),
      practitioners: data.practitioners.slice(0, 1000).map(({ id, name }) => ({ id, name })),
      truncated: data.truncated === true, verifiedUntil: now() + lease,
    };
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
    const updates = new Map(available ? state.pending.filter(({ kind }) => kind === 'task-update').map((item) => [item.taskId, item]) : []);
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
      pendingCashPaymentCount: available ? state.pending.filter(({ kind }) => kind === 'cash-payment').length : 0,
      consultationQueueAvailable: available && (now() < state.consultationQueue?.verifiedUntil
        || state.pending.some(({ kind }) => kind === 'consultation-start')),
      pendingConsultationCount: available ? state.pending.filter(({ kind }) => kind === 'consultation-start').length : 0,
      cashierAvailable: available && (now() < state.cashierSnapshot?.verifiedUntil
        || state.pending.some(({ kind }) => kind === 'cash-payment')),
      waitingRoom: readLocalWaitingRoom(),
      preparedWaitingRoomCall: readPreparedWaitingRoomCall(),
      waitingRoomCalls: available ? state.pending.filter(({ kind }) => kind === 'waiting-room-call')
        .map(({ id, queueNumber, status }) => ({ id, queueNumber, status })) : [],
      waitingRoomReview: waitingRoomReview(state),
      tasksEnabled: available && state.tasksEnabled !== false,
      tasksTruncated: available && state.tasksTruncated === true,
      serviceRequestsEnabled: Boolean(catalog),
      serviceCatalog: catalog && {
        pendingPatients, recentPatients, services: catalog.services, facilities: catalog.facilities,
        truncated: catalog.truncated || patients.truncated,
      },
      serviceRequests: available ? state.pending.filter(({ kind }) => kind === 'service-request')
        .map(({ id, serviceRequest, status, reviewReason, registrationLink, patientLabel }) => ({
          id, count: serviceRequest.services.length, status, reviewReason, waitingForPatient: Boolean(registrationLink), patientLabel,
        })) : [],
      serviceRequestReceipts: available ? (state.serviceRequestReceipts ?? []).filter(({ savedAt }) => now() - savedAt < lease) : [],
      bookingEnabled: Boolean(options),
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
      registrationEnabled: available && now() < state.registrationVerifiedUntil,
      canRegisterPatient: available && state.registrationEnabled === true && now() < state.registrationVerifiedUntil,
      registrations: available ? state.pending.filter(({ kind }) => kind === 'patient-registration')
        .map(({ id, patient, status, reviewReason }) => ({ id, name: patient.firstName + ' ' + patient.lastName, status, reviewReason })) : [],
      registrationReceipts: available ? (state.registrationReceipts ?? [])
        .filter(({ savedAt }) => now() - savedAt < lease)
        .map(({ id, medicalRecordNumber, name }) => ({ id, medicalRecordNumber, name })) : [],
      drafts: available ? recentDrafts(state).map(({ key, title, savedAt }) => ({ key, title, savedAt })) : [],
      stockAvailable: Boolean(readLocalStock()),
      pacsSignaturesAvailable: Boolean(readLocalPacsSignatures()),
      bloodRequestsAvailable: Boolean(readLocalBloodRequests() || readLocalBloodReservations()),
      tables: recentTables(state).filter(({ key }) => !key.startsWith('patient-consultations:')).map(({ key, listKey, title, page, pageSize, filtered, savedAt }) => ({ key, listKey, title, page, pageSize, filtered, savedAt })),
      patientsEnabled: Boolean(patients),
      patients: patients && { rows: patients.rows, truncated: patients.truncated },
      patientSummaryEnabled: Boolean(summary),
      patientSummary: summary && {
        rows: summary.rows.filter(({ id }) => patientRows.some((row) => row.id === id)),
        generatedAt: summary.generatedAt,
        vitalsIncluded: summary.vitalsIncluded === true,
      },
      patientStaysEnabled: Boolean(stays),
      patientStays: stays && {
        rows: stays.rows.filter(({ patientId }) => patientRows.some(({ id }) => id === patientId)),
        generatedAt: stays.generatedAt,
      },
      calendarEnabled: Boolean(calendar) || pendingCalendar.length > 0,
      calendar: (calendar || pendingCalendar.length > 0) ? {
        rows: (calendar?.rows ?? []).filter(({ id }) => !state.pending.some((item) => item.id === id)).concat(
          pendingCalendar.map(({ id, kind, title, scheduledAt, status }) => ({
            id, title, scheduledAt, status, kind: kind ?? 'tasks',
          })),
        ).map((row) => row.kind === 'tasks' && completionStatus.has(row.id)
          ? { ...row, status: completionStatus.get(row.id) === 'failed' ? 'failed' : 'done-pending' } : row)
          .sort((left, right) => Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt)),
        truncated: calendar?.truncated === true, cached: Boolean(calendar), from: calendar?.from, to: calendar?.to,
      } : null,
      tasks: available ? state.tasks.map((task) => {
        const update = updates.get(task.id);
        return {
          ...task, completion: completionStatus.get(task.id), update: update?.status,
          canComplete: Boolean(task.revision && openTaskStatuses.includes(task.status) && !completionStatus.has(task.id) && !update),
          canEdit: Boolean(task.revision && !completionStatus.has(task.id) && !update),
        };
      }) : [],
      missingTaskCompletions: available ? [...completions, ...updates.values()].filter(({ taskId }) =>
        !state.tasks.some(({ id }) => id === taskId)).map(({ taskId, status, kind }) =>
        ({ taskId, status, ...(kind === 'task-update' && { update: true }) })) : [],
      pendingChannels: available ? state.pending.filter(({ kind }) => kind === 'channel-create')
        .map(({ id, name, status }) => ({ id, name, status })) : [],
      messagesEnabled: Boolean(contacts),
      alertsEnabled: Boolean(alerts),
      alerts: alerts && {
        rows: alerts.rows.map((row) => ({ ...row, localRead: readStatuses.get(row.id) })),
        truncated: alerts.truncated,
      },
      channelsEnabled: Boolean(channels),
      channels: channels && { rows: channels.rows, truncated: channels.truncated },
      contacts: contacts && { rows: contacts.rows, truncated: contacts.truncated },
      messageHistoryEnabled: Boolean(history),
      messageHistory: history && {
        rows: history.rows.filter(({ createdAt }) => Date.parse(createdAt) >= now() - 7 * 86400000),
        truncated: history.truncated,
      },
      channelHistoryEnabled: Boolean(channelHistory),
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
      nursingEnabled: Boolean(nursing),
      nursingTasks: readNursingTasks(),
      nursingHandovers: readNursingHandovers(),
      nursingMedicationSchedule: readNursingMedicationSchedule(),
      nursingMedicationReviews: available ? state.pending
        .filter(({ kind, status }) => kind === 'nursing-medication-confirmation' && status === 'failed')
        .map(({ id, administrationId, medicine, administeredAt }) => ({ id, administrationId, medicine, administeredAt })) : [],
      nursingPatients: nursing && patients ? patientRows.flatMap((patient) => {
        const context = nursingPatients(nursing).find(({ id }) => id === patient.id);
        return context ? [{ ...patient, admissionId: context.admissionId }] : [];
      }) : null,
      nursingVitalsEnabled: nursing?.supportsVitals === true,
      nursingCareEnabled: nursing?.supportsAdministeredCare === true,
      lastNursingSync: available ? state.lastNursingSync : null,
      pendingNotes: available ? state.pending.filter(({ kind }) => kind === 'nursing-note').map((item) => {
        const patient = patientRows.find(({ id }) => id === item.patientId);
        return { id: item.id, patientName: patient?.name, note: patient ? item.note : undefined, vitals: patient ? item.vitals : undefined, administeredCare: patient ? item.administeredCare : undefined,
          recordedAt: item.recordedAt, status: item.status, reviewReason: item.reviewReason };
      }) : [],
      pending: available ? state.pending.filter(({ kind }) => !kind).map(({ id, title, status, scheduledAt }) => ({ id, title, status, scheduledAt })) : [],
    };
  }

  async function consultationQueue(owner) {
    const response = await request('/consultations/offline-queue');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('File des consultations indisponible.');
    const result = await response.json();
    if (!matches(owner, { id: result.ownerId, organizationId: result.organizationId }) || !Array.isArray(result.rows)) return null;
    const rows = result.rows.slice(0, 100).map(({ id, patientId, patientName, medicalRecordNumber, serviceName, invoiceNumber, requestedAt }) =>
      ({ id, patientId, patientName, medicalRecordNumber, serviceName, invoiceNumber, requestedAt }));
    const examServices = Array.isArray(result.examServices) ? result.examServices
      .filter((service) => typeof service?.code === 'string' && typeof service.name === 'string')
      .map(({ code, name }) => ({ code, name })) : [];
    return { rows, examServices, canStart: result.canStart === true, truncated: result.truncated === true, savedAt: now(), verifiedUntil: now() + lease };
  }

  function readLocalConsultationQueue(userId) {
    const state = read();
    if (!state || (userId !== undefined && state.ownerId !== userId) || !(now() < state.verifiedUntil)) return null;
    const copy = now() < state.consultationQueue?.verifiedUntil ? state.consultationQueue : null;
    const pending = state.pending.filter(({ kind }) => kind === 'consultation-start')
      .map(({ id, chargeId, patientName, serviceName, status, reviewReason, clinicalNotes, exams }) => ({ id, chargeId, patientName, serviceName, status, reviewReason, clinicalNotes, examCount: exams?.length }));
    return copy || pending.length ? { copy, pending } : null;
  }

  function queueConsultationStart(chargeId, clinicalNotes, exams) {
    const state = read();
    const queue = readLocalConsultationQueue();
    const request = queue?.copy?.rows.find(({ id }) => id === chargeId);
    if (!queue?.copy?.canStart || !request || !/^[a-f0-9-]{36}$/i.test(chargeId)
      || queue.pending.some((item) => item.chargeId === chargeId) || state.pending.length >= 200) {
      throw new Error('Cette demande ne peut pas être préparée pour la consultation.');
    }
    if (clinicalNotes !== undefined && (!clinicalNotes || typeof clinicalNotes !== 'object' || Array.isArray(clinicalNotes)
      || typeof clinicalNotes.chiefComplaint !== 'string' || !clinicalNotes.chiefComplaint.trim()
      || Object.entries(clinicalNotes).some(([key, value]) => !['chiefComplaint', 'notes', 'assessment', 'plan'].includes(key)
        || typeof value !== 'string' || value.length > 8000))) {
      throw new Error('Renseignez le motif principal et limitez chaque champ à 8 000 caractères.');
    }
    const bodyParts = ['HEAD', 'CHEST', 'ABDOMEN', 'PELVIS', 'SPINE', 'UPPER_LIMB', 'LOWER_LIMB', 'BREAST', 'HEART', 'VASCULAR', 'OBSTETRIC', 'OTHER'];
    const examCodes = new Set(queue.copy.examServices?.map(({ code }) => code));
    if (exams !== undefined && (!clinicalNotes || !Array.isArray(exams) || exams.length > 20
      || exams.some((exam) => !examCodes.has(exam?.code)
        || (exam.code.startsWith('IMAGING:') && !bodyParts.includes(exam.bodyPart))
        || (exam.indication !== undefined && (typeof exam.indication !== 'string' || exam.indication.length > 8000))
        || (exam.urgencyLevel !== undefined && (!exam.code.startsWith('LAB:')
          || !['ROUTINE', 'URGENT', 'CRITICAL'].includes(exam.urgencyLevel)))))) {
      throw new Error('Choisissez les examens du catalogue local et précisez la zone examinée.');
    }
    const requestedExams = exams?.map(({ code, bodyPart, indication, urgencyLevel }) => ({
      code,
      ...(code.startsWith('IMAGING:') && { bodyPart }),
      ...(indication?.trim() && { indication: indication.trim() }),
      ...(urgencyLevel && { urgencyLevel }),
    }));
    if (requestedExams && new Set(requestedExams.map((exam) => JSON.stringify([exam.code, exam.bodyPart]))).size !== requestedExams.length) {
      throw new Error('Un même examen figure plusieurs fois dans la demande.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'consultation-start', status: 'pending', chargeId,
      patientName: request.patientName, serviceName: request.serviceName,
      ...(clinicalNotes && { clinicalNotes }),
      ...(requestedExams?.length && { exams: requestedExams }),
    }] });
    return readLocalConsultationQueue();
  }

  async function cashierSnapshot(owner) {
    const [sessionResult, invoicesResult] = await Promise.all([
      request('/billing/cash-sessions/current'), request('/billing/cashier-dashboard'),
    ]);
    if ([sessionResult.status, invoicesResult.status].some((status) => [401, 403, 404].includes(status))) return null;
    if (!sessionResult.ok || !invoicesResult.ok) throw new Error('La caisse est momentanément indisponible.');
    const session = await sessionResult.json();
    const { invoices } = await invoicesResult.json();
    if (!Array.isArray(invoices)) return null;
    const rows = invoices.filter((row) => row.sourceType === 'HOPITAL'
      && ['ISSUED', 'PARTIALLY_PAID', 'PARTIAL'].includes(row.status)
      && ['CDF', 'USD', 'EUR'].includes(row.currency) && Number(row.balanceDue) > 0)
      .map(({ id, invoiceNumber, patientName, currency, balanceDue }) => ({ id, invoiceNumber, patientName, currency, balanceDue }));
    return { rows, savedAt: now(), verifiedUntil: now() + lease,
      session: session?.status === 'OPEN' && session.cashierId === owner.ownerId
        ? { id: session.id, businessDate: session.businessDate, cashierName: session.cashierName } : null };
  }

  function readLocalCashier(userId) {
    const state = read();
    if (!state || (userId !== undefined && state.ownerId !== userId) || !(now() < state.verifiedUntil)) return null;
    const copy = now() < state.cashierSnapshot?.verifiedUntil ? state.cashierSnapshot : null;
    const pending = state.pending.filter(({ kind }) => kind === 'cash-payment')
      .map(({ id, invoiceNumber, payment, status, reviewReason }) => ({ id, invoiceNumber, payment, status, reviewReason }));
    const receipts = (state.cashPaymentReceipts ?? []).filter(({ savedAt }) => now() - savedAt < lease);
    return copy || pending.length || receipts.length ? { copy, pending, receipts } : null;
  }

  function queueCashPayment(invoiceId) {
    const state = read();
    const cashier = readLocalCashier();
    const copy = cashier?.copy;
    const invoice = copy?.rows.find(({ id }) => id === invoiceId);
    if (!copy?.session || !invoice || !/^[a-f0-9-]{36}$/i.test(invoiceId)
      || !/^[a-f0-9-]{36}$/i.test(copy.session.id) || cashier.pending.some(({ payment }) => payment.invoiceId === invoiceId)
      || cashier.receipts.some((receipt) => receipt.invoiceId === invoiceId)
      || state.pending.length >= 200) throw new Error('Cette facture ne peut pas être enregistrée dans la caisse locale.');
    const amount = Number(invoice.balanceDue);
    if (!Number.isFinite(amount) || amount <= 0 || Number(amount.toFixed(2)) !== amount) throw new Error('Montant local invalide.');
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'cash-payment', status: 'pending', invoiceNumber: invoice.invoiceNumber,
      payment: { invoiceId, amount, method: 'CASH', paymentCurrency: invoice.currency, expectedCashSessionId: copy.session.id },
    }] });
    return readLocalCashier();
  }

  function lock() {
    sessionRevision += 1;
    nextDirectoryRefresh = 0;
    nextHistoryRefresh = 0;
    historyOffset = 0;
    historyNeedsRetry = false;
    store.clearPatientHistory();
    const state = read();
    if (state) write({ ...state, verifiedUntil: 0, registrationVerifiedUntil: 0, registrationReceipts: [], bookingReceipts: [], bookingOptions: null, admissionOptions: null, receptionOptions: null, waitingRoom: null, waitingRoomOrigin: null, preparedWaitingRoomCall: null, walkInTickets: [], stockSnapshot: null, bloodRequests: null, bloodReservations: null, bloodDeliveryDrafts: [], pacsSignatures: null, pharmacyHandovers: null, serviceCatalog: null, serviceRequestReceipts: [], tables: [], patientIndex: null, patientSummary: null, patientStays: null, cashierSnapshot: null, cashPaymentReceipts: [], consultationQueue: null, nursingIndex: null, nursingTasks: null, nursingHandovers: null, nursingMedicationSchedule: null, nursingMedicationScans: [], calendarIndex: null, contactsIndex: null, channelsIndex: null, messageHistory: null, channelHistory: null, alertsIndex: null });
  }

  function canAssignTask(state, assigneeId) {
    return !assigneeId || assigneeId === state.ownerId || (typeof assigneeId === 'string'
      && now() < state.contactsIndex?.verifiedUntil && state.contactsIndex.rows.some(({ id }) => id === assigneeId));
  }

  function queueTaskUpdate(taskId, ownerId, revision, input) {
    const state = read();
    const task = state?.tasks.find(({ id }) => id === taskId);
    if (!state || (ownerId !== undefined && state.ownerId !== ownerId) || now() >= state.verifiedUntil || state.tasksEnabled === false
      || !task?.revision || task.revision !== revision || state.pending.length >= 200
      || state.pending.some((item) => item.taskId === taskId && ['task-update', 'task-completion'].includes(item.kind))) {
      throw new Error('La tâche a changé, est indisponible ou présente déjà une modification à vérifier.');
    }
    const { title, description, priority, scheduledAt, assigneeId, status } = input ?? {};
    const changes = { title, description, priority, scheduledAt, assigneeId, status };
    if (Object.values(changes).every((value) => value === undefined)
      || (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 180))
      || (description !== undefined && (typeof description !== 'string' || description.length > 6000))
      || (priority !== undefined && !['NORMAL', 'HIGH', 'URGENT'].includes(priority))
      || (status !== undefined && ![...openTaskStatuses, 'DONE'].includes(status))
      || (scheduledAt != null && (typeof scheduledAt !== 'string' || !Number.isFinite(Date.parse(scheduledAt))))
      || (assigneeId !== undefined && (typeof assigneeId !== 'string' || !canAssignTask(state, assigneeId)))) {
      throw new Error('Vérifiez les champs et le responsable dans le répertoire local.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'task-update', status: 'pending', taskId, revision, changes,
    }] });
    return snapshot();
  }

  function readPendingChannels(ownerId) {
    const state = read();
    if (!state || state.ownerId !== ownerId || now() >= state.verifiedUntil) return [];
    return state.pending.filter(({ kind }) => kind === 'channel-create').map(({ id, name, status }) => ({ id, name, status }));
  }

  function queueChannel(ownerId, input) {
    const state = read();
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    const members = Array.isArray(input?.memberIds) ? [...new Set(input.memberIds)].filter((id) => id !== state?.ownerId) : [];
    if (!state || (ownerId !== undefined && state.ownerId !== ownerId) || now() >= state.verifiedUntil || now() >= state.channelsIndex?.verifiedUntil
      || !state.channelsIndex || !name || name.length > 80 || !members.length || members.length > 50
      || members.some((id) => typeof id !== 'string' || !id || !canAssignTask(state, id)) || state.pending.length >= 200) {
      throw new Error('Saisissez le nom du canal et sélectionnez des collègues dans le répertoire local.');
    }
    write({ ...state, pending: [...state.pending, { id: randomUUID(), kind: 'channel-create', status: 'pending', name, memberIds: members }] });
    return snapshot();
  }

  function enqueue(input, kind, ownerId) {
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
    if (ownerId !== undefined && state.ownerId !== ownerId) {
      throw new Error('Reconnectez le compte propriétaire de cette copie locale.');
    }
    const description = input?.description;
    const priority = input?.priority;
    const initialStatus = input?.initialStatus;
    if ((description !== undefined && (typeof description !== 'string' || description.length > 6000))
      || (priority !== undefined && !['NORMAL', 'HIGH', 'URGENT'].includes(priority))
      || (initialStatus !== undefined && !['PENDING', 'IN_PROGRESS', 'IN_REVIEW'].includes(initialStatus))
      || (input?.assigneeId !== undefined && (typeof input.assigneeId !== 'string' || !canAssignTask(state, input.assigneeId)))) {
      throw new Error('Vérifiez les informations et le responsable dans le répertoire local.');
    }
    if (kind !== 'calendar' && state.tasksEnabled === false) throw new Error('Les tâches hors ligne sont indisponibles pour ce compte.');
    if (kind === 'calendar' && (!state.calendarEnabled || !state.calendarIndex || now() >= state.calendarIndex.verifiedUntil)) {
      throw new Error('Reconnectez-vous à Doclyn pour réactiver le calendrier hors ligne.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente avant d’en ajouter.');
    write({ ...state, pending: [...state.pending, { id: randomUUID(), kind, title, scheduledAt, description, priority, initialStatus, assigneeId: input?.assigneeId, status: 'pending' }] });
    return snapshot();
  }

  function completeTask(taskId, ownerId, expectedRevision) {
    const state = read();
    if (!state || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    const task = state.tasks.find(({ id }) => id === taskId);
    if (!task?.revision || !openTaskStatuses.includes(task.status)
      || (ownerId !== undefined && (ownerId !== state.ownerId || task.revision !== expectedRevision))
      || state.pending.some((item) => ['task-completion', 'task-update'].includes(item.kind) && item.taskId === taskId)) {
      throw new Error('Cette tâche ne peut pas être terminée hors ligne.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente.');
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'task-completion', taskId, revision: task.revision, status: 'pending',
    }] });
    return snapshot();
  }

  function readTaskCompletions(ownerId) {
    const state = read();
    if (!state || state.ownerId !== ownerId || now() >= state.verifiedUntil) return [];
    return state.pending.filter(({ kind }) => ['task-completion', 'task-update'].includes(kind)).map(({ taskId, status, kind }) => ({
      taskId, status, ...(kind === 'task-update' && { update: true }), title: state.tasks.find(({ id }) => id === taskId)?.title,
    }));
  }

  function discardTaskCompletion(taskId, ownerId) {
    const state = read();
    if (!state || (ownerId !== undefined && ownerId !== state.ownerId) || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    write({ ...state, pending: state.pending.filter((item) =>
      !(['task-completion', 'task-update'].includes(item.kind) && item.taskId === taskId && item.status === 'failed')) });
    return snapshot();
  }

  function enqueueMessage(input, ownerId) {
    const body = typeof input?.body === 'string' ? input.body.trim() : '';
    if (!body || body.length > 4000) throw new Error('Saisissez un message de 1 à 4 000 caractères.');
    const state = read();
    if (ownerId !== undefined && state?.ownerId !== ownerId) {
      throw new Error('Reconnectez le compte propriétaire de cette copie locale.');
    }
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

  function acknowledgeMessage(state, item, acknowledgement) {
    const sentAt = now();
    const key = item.channelId ? 'channelHistory' : 'messageHistory';
    const history = state[key];
    const directory = item.channelId ? state.channelsIndex : state.contactsIndex;
    const destination = sentAt < directory?.verifiedUntil
      ? directory.rows.find(({ id }) => id === (item.channelId ?? item.recipientId)) : undefined;
    const createdAt = acknowledgement.createdAt;
    if (destination && sentAt < history?.verifiedUntil && typeof createdAt === 'string'
      && Number.isFinite(Date.parse(createdAt))) {
      const row = {
        id: item.id, body: item.body, mine: true, createdAt,
        ...(item.channelId ? { channelId: destination.id, channelName: destination.name }
          : { contactId: destination.id, contactName: destination.name }),
      };
      const rows = [row, ...history.rows.filter(({ id }) => id !== item.id)];
      state = { ...state, [key]: { ...history, rows: rows.slice(0, messageHistoryLimit),
        truncated: history.truncated || rows.length > messageHistoryLimit } };
    } else {
      nextDirectoryRefresh = 0;
    }
    write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id), lastMessageSync: sentAt });
  }

  function readPendingMessages(ownerId, kind, destinationId) {
    const state = read();
    if (!state || state.ownerId !== ownerId || now() >= state.verifiedUntil) return [];
    const field = kind === 'channel' ? 'channelId' : 'recipientId';
    return state.pending.filter((item) => item.kind === 'message' && item[field] === destinationId)
      .map(({ id, body, status }) => ({ id, body, status }));
  }

  function discardFailedMessage(id, ownerId, kind, destinationId) {
    const state = read();
    if ((!state?.messagesEnabled && !state?.channelsEnabled) || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    if (ownerId !== undefined && !readPendingMessages(ownerId, kind, destinationId)
      .some((item) => item.id === id && item.status === 'failed')) {
      throw new Error('Ce message à vérifier ne fait pas partie de cette conversation.');
    }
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

  async function downloadNursingMedicationSchedule(owner) {
    const response = await request('/nursing/medications/offline-schedule');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Le planning des administrations est indisponible.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId }) || !Array.isArray(data.rows)) return null;
    const savedAt = now();
    return {
      rows: data.rows.slice(0, 200).map(({ id, version, patientName, medicine, dose, scheduledAt }) =>
        ({ id, version, patientName, medicine, dose, scheduledAt })),
      truncated: data.truncated === true || data.rows.length > 200, savedAt, verifiedUntil: savedAt + lease,
    };
  }

  function readNursingMedicationSchedule() {
    const state = read();
    const copy = state?.nursingMedicationSchedule;
    if (!state || !(now() < state.verifiedUntil) || !(now() < copy?.verifiedUntil)) return null;
    return { ...copy, rows: copy.rows.map((row) => ({
      ...row,
      hasScan: Boolean(readNursingMedicationScan(row.id, row.version, state.ownerId, state)),
      confirmationStatus: state.pending.find((item) => item.kind === 'nursing-medication-confirmation'
        && item.administrationId === row.id)?.status,
    })) };
  }

  function readNursingMedicationScan(id, version, userId, state = read()) {
    if (!state || (userId !== undefined && state.ownerId !== userId) || !(now() < state.verifiedUntil)
      || !(now() < state.nursingMedicationSchedule?.verifiedUntil)
      || !state.nursingMedicationSchedule.rows.some((row) => row.id === id && row.version === version)) return null;
    const scan = (state.nursingMedicationScans ?? []).find((row) =>
      row.id === id && row.version === version && now() - row.savedAt < lease,
    );
    return scan ? { scannedBarcode: scan.scannedBarcode, notes: scan.notes, administeredAt: scan.administeredAt } : null;
  }

  function saveNursingMedicationScan(id, version, form, userId) {
    const state = read();
    const schedule = state?.nursingMedicationSchedule;
    const scannedBarcode = typeof form?.scannedBarcode === 'string' ? form.scannedBarcode.trim() : '';
    const notes = typeof form?.notes === 'string' ? form.notes.trim() : '';
    const administeredAt = typeof form?.administeredAt === 'string' ? form.administeredAt : '';
    if (!state || (userId !== undefined && userId !== state.ownerId)
      || !(now() < state.verifiedUntil) || !(now() < schedule?.verifiedUntil)
      || !Number.isSafeInteger(version) || version < 1
      || !schedule.rows.some((row) => row.id === id && row.version === version)
      || !scannedBarcode || scannedBarcode.length > 512 || notes.length > 8000
      || (administeredAt && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(administeredAt))) {
      throw new Error('Ce scan ne peut pas être enregistré pour cette administration.');
    }
    const savedAt = now();
    const scans = (state.nursingMedicationScans ?? []).filter((scan) => scan.id !== id && savedAt - scan.savedAt < lease);
    write({ ...state, nursingMedicationScans: [{ id, version, scannedBarcode, notes, administeredAt, savedAt }, ...scans].slice(0, 200) });
    return snapshot();
  }

  function queueNursingMedicationConfirmation(id, version) {
    const state = read();
    const scan = readNursingMedicationScan(id, version, undefined, state);
    const administeredAt = scan?.administeredAt && new Date(scan.administeredAt);
    if (!state || !scan || !administeredAt || !Number.isFinite(administeredAt.getTime())
      || administeredAt.getTime() > now() || state.pending.length >= 200
      || state.pending.some((item) => item.kind === 'nursing-medication-confirmation' && item.administrationId === id)) {
      throw new Error('Enregistrez un scan et une date valide avant de préparer la confirmation.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'nursing-medication-confirmation', status: 'pending',
      administrationId: id, version, scannedBarcode: scan.scannedBarcode,
      medicine: state.nursingMedicationSchedule.rows.find((row) => row.id === id && row.version === version)?.medicine,
      administeredAt: administeredAt.toISOString(), notes: scan.notes,
    }] });
    return snapshot();
  }

  function dismissNursingMedicationReview(id) {
    const state = read();
    if (state && now() < state.verifiedUntil) {
      write({ ...state, pending: state.pending.filter((row) =>
        row.id !== id || row.kind !== 'nursing-medication-confirmation' || row.status !== 'failed') });
    }
    return snapshot();
  }

  function clearNursingMedicationScan(id, version, userId) {
    const state = read();
    if (!state || (userId !== undefined && state.ownerId !== userId) || !(now() < state.verifiedUntil)) return;
    const scans = state.nursingMedicationScans ?? [];
    const remaining = scans.filter((row) => row.id !== id || row.version !== version);
    if (remaining.length !== scans.length) write({ ...state, nursingMedicationScans: remaining });
  }

  async function downloadNursingHandovers(owner) {
    const response = await request('/nursing/handovers/offline-options');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Les destinataires de garde sont indisponibles.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })
      || !Array.isArray(data.recipients) || !Array.isArray(data.facilities)) return null;
    return {
      recipients: data.recipients.slice(0, 200).map(({ id, name }) => ({ id, name })),
      facilities: data.facilities.slice(0, 100).map(({ id, name }) => ({ id, name })),
      supportsAlerts: data.supportsAlerts === true,
      canSignDraft: data.canSignDraft === true,
      patients: Array.isArray(data.patients) ? data.patients.slice(0, 200).map(({ id, name, medicalRecordNumber }) => ({ id, name, medicalRecordNumber })) : [],
      signable: Array.isArray(data.signable) ? data.signable.slice(0, 100).map(({ id, version, shift, shiftDate, summary, recipient, patientNames, alerts }) =>
        ({ id, version, shift, shiftDate, summary, recipient, patientNames, alerts, status: 'DRAFT' })) : [],
      verifiedUntil: now() + lease,
    };
  }

  function readNursingHandovers() {
    const state = read();
    if (!state || now() >= state.verifiedUntil) return null;
    const copy = now() < state.nursingHandovers?.verifiedUntil ? state.nursingHandovers : null;
    const signatures = state.pending.filter(({ kind }) => kind === 'nursing-handover-signature');
    const pending = state.pending.filter(({ kind }) => kind === 'nursing-handover-draft').map((item) => {
      const recipient = copy?.recipients.find(({ id }) => id === item.toNurseId);
      return { id: item.id, shiftDate: item.shiftDate, shift: item.shift, recipient: recipient?.name,
        summary: recipient ? item.summary : undefined, alerts: recipient ? item.alerts : undefined,
        patientNames: (item.patients ?? []).map((id) => copy?.patients?.find((row) => row.id === id)?.name).filter(Boolean),
        status: item.status, reviewReason: item.reviewReason,
        canSignDraft: copy?.canSignDraft === true && item.status === 'pending' && Boolean(recipient)
          && (item.patients ?? []).every((id) => copy.patients?.some((row) => row.id === id))
          && !signatures.some((signature) => signature.handoverId === item.id),
        signaturePrepared: signatures.some((signature) => signature.handoverDraftId === item.id && signature.status === 'pending'),
      };
    });
    const signable = (copy?.signable ?? []).map((row) => {
      const item = signatures.find((signature) => signature.handoverId === row.id
        && (signature.status === 'pending' || row.version === signature.version));
      return { ...row, signatureStatus: item?.status };
    });
    return copy || pending.length || signatures.length ? {
      options: copy, pending, signable,
      pendingSignatures: signatures.filter((item) => item.status === 'pending'
        && !pending.some((draft) => draft.id === item.handoverId) && !signable.some((draft) => draft.id === item.handoverId))
        .map(({ id, shiftDate, shift }) => ({ id, shiftDate, shift })),
      signatureReviews: signatures.filter(({ status }) => status === 'failed')
        .map(({ id, handoverId, shiftDate, shift, reviewReason }) => ({
          id, shiftDate, shift, reviewReason, recipient: copy?.signable?.find((row) => row.id === handoverId)?.recipient,
        })),
    } : null;
  }

  function queueNursingHandoverSignature(id, version) {
    const state = read();
    const handovers = readNursingHandovers();
    const localDraft = version === undefined && handovers?.pending.find((handover) => handover.id === id && handover.canSignDraft);
    const row = handovers?.signable.find((handover) => handover.id === id);
    const ready = row?.status === 'DRAFT' && !row.signatureStatus && !row.needsRefresh && row.version === version
      && Number.isSafeInteger(version) && version > 0;
    if ((!localDraft && !ready) || state.pending.length >= 200) {
      throw new Error('Ce brouillon ne peut pas être signé hors connexion.');
    }
    const details = localDraft || row;
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'nursing-handover-signature', status: 'pending', handoverId: id,
      ...(localDraft ? { handoverDraftId: id } : { version }), shiftDate: details.shiftDate, shift: details.shift,
    }] });
    return snapshot();
  }

  function dismissNursingHandoverSignature(id, userId) {
    const state = read();
    if ((userId === undefined || state?.ownerId === userId) && readNursingHandovers()?.signatureReviews.some((review) => review.id === id)) {
      write({ ...state, pending: state.pending.filter((item) => item.id !== id) });
    }
    return snapshot();
  }

  function readNursingHandoverReviews(userId) {
    const state = read();
    if (state?.ownerId !== userId) return [];
    const handovers = readNursingHandovers();
    if (!handovers) return [];
    return [
      ...handovers.pending.filter(({ status }) => status === 'failed')
        .map(({ id, shift, shiftDate, recipient, reviewReason }) => ({ id, shift, shiftDate, recipient, reviewReason, kind: 'draft' })),
      ...handovers.signatureReviews.map((review) => ({ ...review, kind: 'signature' })),
    ];
  }

  function recoverNursingHandover(id, userId) {
    const state = read();
    const copy = readNursingHandovers()?.options;
    const row = state?.ownerId === userId && copy && state.pending.find((item) =>
      item.id === id && item.kind === 'nursing-handover-draft' && item.status === 'failed');
    if (!row) return null;
    return {
      toNurseId: copy.recipients.some((recipient) => recipient.id === row.toNurseId) ? row.toNurseId : '',
      facilityId: copy.facilities.some((facility) => facility.id === row.facilityId) ? row.facilityId : '',
      shiftDate: row.shiftDate, shift: row.shift, summary: row.summary, status: 'DRAFT',
      ...(row.patients?.length && { patients: JSON.stringify(row.patients) }),
      ...(row.alerts?.length && { alerts: JSON.stringify(row.alerts) }),
    };
  }

  function queueNursingHandover(input, userId, retryId) {
    const state = read();
    const copy = readNursingHandovers()?.options;
    const { toNurseId, shift, shiftDate } = input ?? {};
    const recovering = retryId && recoverNursingHandover(retryId, userId);
    if (retryId && !recovering) throw new Error('Ce brouillon ne peut plus être repris.');

    if ((userId !== undefined && state?.ownerId !== userId)
      || (input?.fromNurseId && input.fromNurseId !== state?.ownerId)) {
      throw new Error('Le brouillon doit être enregistré par le soignant connecté.');
    }
    if (input?.status && input.status !== 'DRAFT') {
      throw new Error('Hors connexion, sélectionnez le statut Brouillon.');
    }
    const alerts = input?.alerts ?? [];
    if (!Array.isArray(alerts) || alerts.length > 20 || (alerts.length && !copy?.supportsAlerts)
      || alerts.some((alert) => typeof alert !== 'string' || !alert.trim() || alert.trim().length > 250)) {
      throw new Error('Renseignez jusqu’à 20 alertes de 250 caractères chacune.');
    }
    const patients = input?.patients ?? [];
    if (!Array.isArray(patients) || patients.length > 50 || new Set(patients).size !== patients.length
      || patients.some((id) => !copy?.patients?.some((row) => row.id === id))) {
      throw new Error('Sélectionnez jusqu’à 50 patients affectés dans la copie locale.');
    }
    const facilityId = input?.facilityId || null;
    const summary = typeof input?.summary === 'string' ? input.summary.trim() : '';
    const date = typeof shiftDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(shiftDate)
      ? new Date(shiftDate + 'T00:00:00Z') : null;
    if (!copy?.recipients.some(({ id }) => id === toNurseId)
      || (facilityId && !copy.facilities.some(({ id }) => id === facilityId))
      || !['DAY', 'EVENING', 'NIGHT'].includes(shift) || !Number.isFinite(date?.getTime())
      || date.toISOString().slice(0, 10) !== shiftDate || !summary || summary.length > 8000
      || (!recovering && state.pending.length >= 200)) throw new Error('Vérifiez les informations de la transmission.');
    write({ ...state, pending: [...state.pending.filter(({ id }) => !recovering || id !== retryId), {
      id: randomUUID(), kind: 'nursing-handover-draft', status: 'pending', toNurseId, facilityId, shift, shiftDate, summary, ...(patients.length && { patients }),
      ...(alerts.length && { alerts: alerts.map((alert) => alert.trim()) }),
    }] });
    return snapshot();
  }

  async function downloadNursingTasks(owner) {
    const response = await request('/nursing/tasks/offline');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('Les tâches infirmières sont indisponibles.');
    const data = await response.json();
    if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId }) || !Array.isArray(data.rows)) return null;
    return { rows: data.rows.slice(0, 200).map(({ id, version, status, description, dueAt, patientName }) =>
      ({ id, version, status, description, dueAt, patientName })), truncated: data.truncated === true, supportsNotes: data.supportsNotes === true,
      completionStatuses: nursingTaskStatuses.filter((status) => status === 'DONE' || (Array.isArray(data.completionStatuses) && data.completionStatuses.includes(status))),
      verifiedUntil: now() + lease };
  }

  function readNursingTaskReviews(userId) {
    const state = read();
    if (!state || state.ownerId !== userId || now() >= state.verifiedUntil) return [];
    return state.pending.filter((item) => item.kind === 'nursing-task-completion' && item.status === 'failed')
      .map(({ id, kind, reviewReason, executedAt, nextStatus }) => ({ id, kind, reviewReason, executedAt, nextStatus }));
  }

  function readNursingTasks() {
    const state = read();
    const copy = state?.nursingTasks;
    if (!state || !(now() < state.verifiedUntil)) return null;
    const reviews = readNursingTaskReviews(state.ownerId);
    if (!(now() < copy?.verifiedUntil)) return reviews.length ? { rows: [], reviews } : null;
    return { ...copy, reviews, rows: copy.rows.map((row) => ({ ...row,
      pendingStatus: state.pending.findLast((item) => item.kind === 'nursing-task-completion' && item.taskId === row.id
        && item.status === 'pending')?.nextStatus,
      pending: state.pending.some((item) => item.kind === 'nursing-task-completion' && item.taskId === row.id
        && (item.status === 'pending' || item.version === row.version)) })) };
  }

  function queueNursingTask(taskId, details, userId) {
    const state = read();
    const row = readNursingTasks()?.rows.find(({ id }) => id === taskId);
    if (!row || row.pending || row.needsRefresh || !Number.isSafeInteger(row.version) || row.version < 1
      || (userId !== undefined && state.ownerId !== userId) || (details && details.version !== row.version)
      || state.pending.length >= 200) {
      throw new Error('Cette tâche ne peut pas être modifiée hors connexion.');
    }
    const executedAt = details?.executedAt ?? new Date(now()).toISOString();
    const notes = typeof details?.notes === 'string' ? details.notes.trim() : '';
    const nextStatus = details?.status ?? 'DONE';
    const offeredStatuses = state.nursingTasks.completionStatuses ?? ['DONE'];
    if (!offeredStatuses.includes(nextStatus) || row.status === nextStatus || !Number.isFinite(Date.parse(executedAt))
      || new Date(executedAt).toISOString() !== executedAt || Date.parse(executedAt) > now() + 300000
      || notes.length > 8000 || (notes && !state.nursingTasks.supportsNotes)) {
      throw new Error('Vérifiez que ce statut, la date et la transmission peuvent être enregistrés hors connexion.');
    }
    write({ ...state, pending: [...state.pending, { id: randomUUID(), kind: 'nursing-task-completion', status: 'pending',
      taskId, version: row.version, nextStatus, executedAt, ...(notes && { notes }) }] });
    return snapshot();
  }

  function dismissNursingTaskReview(id, userId) {
    const state = read();
    if (readNursingTaskReviews(userId ?? state?.ownerId).some((review) => review.id === id)) {
      write({ ...state, pending: state.pending.filter((item) => item.id !== id) });
    }
    return snapshot();
  }

  function hasLocalNursingNotes() {
    const state = read();
    const time = now();
    return Boolean(state?.nursingEnabled && time < state.verifiedUntil && time < state.nursingIndex?.verifiedUntil);
  }

  function enqueueNursing(input, userId) {
    const note = typeof input?.note === 'string' ? input.note.trim() : '';
    if (!note || note.length > 8000) throw new Error('Saisissez une note de 1 à 8 000 caractères.');
    const state = read();
    const recordedAt = now();
    const context = nursingPatients(state?.nursingIndex).find(({ id }) => id === input.patientId);
    if (!state?.nursingEnabled || (userId !== undefined && userId !== state.ownerId) || recordedAt >= state.verifiedUntil
      || !state.nursingIndex || recordedAt >= state.nursingIndex.verifiedUntil
      || !state.patientIndex || recordedAt >= state.patientIndex.verifiedUntil
      || !context || context.admissionId !== (input.admissionId ?? null)
      || !state.patientIndex.rows.some(({ id }) => id === input.patientId)) {
      throw new Error('Ce dossier n’est pas disponible pour la saisie hors ligne.');
    }
    const vitals = input.vitals === undefined ? {} : input.vitals;
    const limits = { temperature: Infinity, heartRate: Infinity, respiratoryRate: Infinity,
      systolicBloodPressure: Infinity, diastolicBloodPressure: Infinity, weight: Infinity, spo2: 100, painScale: 10 };
    if (!vitals || typeof vitals !== 'object' || Array.isArray(vitals)
      || Object.entries(vitals).some(([key, value]) => key === 'bloodPressure'
        ? typeof value !== 'string' || !/^\d{1,3}\/\d{1,3}$/.test(value)
        : !Object.hasOwn(limits, key) || typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > limits[key])
      || (Object.keys(vitals).length && !state.nursingIndex.supportsVitals)) {
      throw new Error('Vérifiez les constantes et la disponibilité de leur synchronisation.');
    }
    const care = input.administeredCare === undefined ? [] : input.administeredCare;
    if (!Array.isArray(care) || care.length > 20
      || care.some((entry) => typeof entry !== 'string' || !entry.trim() || entry.trim().length > 250)
      || (care.length && !state.nursingIndex.supportsAdministeredCare)) {
      throw new Error('Vérifiez les soins réalisés et la disponibilité de leur synchronisation.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente avant d’en ajouter.');
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'nursing-note', patientId: input.patientId, admissionId: context.admissionId, note,
      vitals, administeredCare: care.map((entry) => entry.trim()), recordedAt: new Date(recordedAt).toISOString(), status: 'pending',
    }] });
    return snapshot();
  }

  async function send(refresh = false, retry = false) {
    if (!secureStorageAvailable()) return;
    let revision = sessionRevision;
    const shouldRefresh = refresh || read()?.pending.some(({ status }) => status === 'pending');
    const { user, status } = await account(shouldRefresh);
    if (revision !== sessionRevision) return;
    const reconnected = !online && Boolean(user?.id && user.organizationId);
    online = status < 500;
    let initial = read();
    if (!user?.id || !user.organizationId) {
      if (initial?.verifiedUntil && (status === 403 || status === 401 && shouldRefresh)) lock();
      issue = 'Connectez-vous pour préparer les données de ce poste.';
      return;
    }
    const sameAccount = initial && matches(initial, user);
    if (initial && !sameAccount) {
      if (initial.verifiedUntil) {
        lock();
        revision = sessionRevision;
      }
      if (initial.pending.length || recentDrafts(initial).length) {
        issue = 'Reconnectez le compte propriétaire des éléments en attente sur ce poste.';
        return;
      }
      initial = null;
    }
    if (!initial?.automaticSetup) {
      initial = {
        ...initial, ownerId: user.id, organizationId: user.organizationId,
        verifiedUntil: now() + lease, automaticSetup: true, tasks: initial?.tasks ?? [],
        tasksEnabled: initial?.tasksEnabled === true,
        pending: initial?.pending ?? [], tablesEnabled: true, automaticTablesEnabled: true,
        patientIndexEnabled: true, patientSummaryEnabled: true, patientStaysEnabled: true,
        patientVitalsEnabled: true, registrationEnabled: true, bookingEnabled: true,
        serviceRequestsEnabled: true, draftsEnabled: true, nursingEnabled: true,
        calendarEnabled: true, messagesEnabled: true, channelsEnabled: true,
        messageHistoryEnabled: true, channelHistoryEnabled: true, alertsEnabled: true,
      };
      write(initial);
      nextDirectoryRefresh = 0;
      nextHistoryRefresh = 0;
      historyOffset = 0;
      historyNeedsRetry = false;
    }

    if (reconnected) {
      nextDirectoryRefresh = 0;
      nextHistoryRefresh = 0;
    }

    let supportsVitals = initial.nursingIndex?.supportsVitals === true;
    let supportsAdministeredCare;
    let supportsNursingTaskNotes;
    if (retry || now() >= nextDirectoryRefresh) {
      const serverTasks = await tasks().catch((failure) => {
        if (failure.status === 403) return null;
        throw failure;
      });
      if (revision !== sessionRevision) return;
      const verified = read();
      write({ ...verified, tasks: serverTasks?.rows ?? [], tasksEnabled: serverTasks !== null,
        tasksTruncated: serverTasks?.truncated === true,
        drafts: recentDrafts(verified), verifiedUntil: now() + lease });
      if (initial.serviceRequestsEnabled) {
        try {
          const catalog = await serviceCatalog(initial);
          if (revision !== sessionRevision) return;
          write({ ...read(), serviceCatalog: catalog });
        } catch {
          // Keep the last verified catalog until its lease expires.
        }
      }
      try {
        const bloodRequests = await downloadBloodRequests(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), bloodRequests });
      } catch {
        // Keep the last confirmed list until its lease expires.
      }
      try {
        const pacsSignatures = await downloadPacsSignatures(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), pacsSignatures });
      } catch {
        // Keep the last verified copy until its lease expires.
      }
      try {
        const bloodReservations = await downloadBloodReservations(initial);
        if (revision !== sessionRevision) return;
        const state = read();
        const confirmed = new Map(bloodReservations?.confirmed?.map((row) => [row.id, row]));
        const bloodDeliveryDrafts = state.bloodDeliveryDrafts?.filter((draft) => {
          const row = confirmed.get(draft.id);
          return !row || (row.version === draft.version && row.bagNumber === draft.bagNumber
            && row.status === ((draft.nextStatus ?? 'ISSUED') === 'ISSUED' ? 'ORDERED' : 'ISSUED'));
        });
        write({ ...state, bloodReservations, bloodDeliveryDrafts });
      } catch {
        // Keep the last verified copy until its lease expires.
      }
      try {
        const stockSnapshot = await downloadStock(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), stockSnapshot });
      } catch {
        // Keep the last authorized stock snapshot until it expires.
      }
      try {
        const waitingRoom = await downloadWaitingRoom(initial);
        if (revision !== sessionRevision) return;
        const state = read();
        const draft = state.preparedWaitingRoomCall;
        const stillNext = draft && waitingRoom?.callCandidateId === draft.expectedEncounterId
          && waitingRoom.rows.some(({ id, version, status }) => id === draft.expectedEncounterId
            && version === draft.expectedVersion && status === 'WAITING');
        write({ ...state, waitingRoom, preparedWaitingRoomCall: stillNext ? draft : null });
      } catch {
        // Keep the authorized queue until the local copy expires.
      }
      try {
        const receptionOptions = await downloadReceptionOptions(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), receptionOptions });
      } catch {
        // Keep the last authorized reception sites until the copy expires.
      }
      try {
        const options = await readAdmissionOptions(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), admissionOptions: options });
      } catch {
        // Keep the last authorized options until they expire.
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
          write({ ...state, patientIndex: index, patientDirectoryDenied: index === null }, { prunePatientHistory: true });
          const previousRows = state.patientIndex?.rows ?? [];
          if (index && (index.rows.length !== previousRows.length
            || index.rows.some(({ id }, position) => id !== previousRows[position].id))) {
            historyOffset = 0;
            nextHistoryRefresh = 0;
          }
        } catch {
          // A temporary failure leaves the last verified index available until its own lease expires.
        }
      }
      if (initial.patientSummaryEnabled) {
        try {
          const summary = await patientSnapshot(initial, read().patientIndex, 'summary', initial.patientVitalsEnabled);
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
          const stays = await patientSnapshot(initial, read().patientIndex, 'stays');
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
      try {
        const nursingTasks = await downloadNursingTasks(initial);
        if (revision !== sessionRevision) return;
        supportsNursingTaskNotes = nursingTasks?.supportsNotes === true;
        write({ ...read(), nursingTasks });
      } catch {
        // Keep the last authorized tasks until their lease expires.
      }
      try {
        const nursingHandovers = await downloadNursingHandovers(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), nursingHandovers });
      } catch {
        // Keep verified options until their lease expires.
      }
      try {
        const nursingMedicationSchedule = await downloadNursingMedicationSchedule(initial);
        if (revision !== sessionRevision) return;
        const state = read();
        const versions = new Map(nursingMedicationSchedule?.rows.map(({ id, version }) => [id, version]));
        const nursingMedicationScans = state.nursingMedicationScans?.filter(({ id, version }) =>
          !versions.has(id) || versions.get(id) === version);
        write({ ...state, nursingMedicationSchedule, nursingMedicationScans });
      } catch {
        // Keep the last authorized schedule until its lease expires.
      }
      if (initial.nursingEnabled) {
        try {
          const roster = await nursingIndex(initial);
          if (revision !== sessionRevision) return;
          supportsVitals = roster?.supportsVitals === true;
          supportsAdministeredCare = roster?.supportsAdministeredCare === true;
          write({ ...read(), nursingIndex: roster });
        } catch {
          // Keep the last verified roster until its own lease expires.
        }
      }
      try {
        const cash = await cashierSnapshot(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), cashierSnapshot: cash });
      } catch {
        // A transient failure leaves the verified cash snapshot available until expiry.
      }
      try {
        const queue = await consultationQueue(initial);
        if (revision !== sessionRevision) return;
        write({ ...read(), consultationQueue: queue });
      } catch {
        // The last authorized list remains available until its lease expires.
      }
      nextDirectoryRefresh = now() + 120000;
    }
    issue = '';
    const deferredMessageThreads = new Set();
    let deferOtherOperations = false;
    for (const { id } of read().pending) {
      if (revision !== sessionRevision) return;
      const current = read();
      const item = current.pending.find((row) => row.id === id);
      if (!item || item.waitingRoomStartId || item.handoverDraftId
        || (deferOtherOperations && item.kind !== 'message')) continue;
      const directory = current.patientIndex;
      if (item.patientId && patientHistoryOperations.has(item.kind)
        && (current.patientDirectoryDenied || (directory && !directory.truncated && now() < directory.verifiedUntil
          && !directory.rows.some(({ id: patientId }) => patientId === item.patientId)))) {
        issue = 'Une opération reste en attente car le dossier patient ne figure plus dans votre répertoire autorisé.';
        continue;
      }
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
      if (item.status === 'failed' && (!retry || appointmentChanges.includes(item.kind) || ['stock-movement', 'walk-in-arrival', 'waiting-room-start', 'waiting-room-close', 'nursing-task-completion', 'nursing-handover-draft', 'nursing-handover-signature', 'blood-reservation-cancellation', 'pacs-signature', 'imaging-image'].includes(item.kind) || specialtyOperations.includes(item.kind))) continue;
      if (item.kind === 'waiting-room-call') {
        if (item.status !== 'pending') continue;
        const response = await request('/reception/call-next', {
          offlineId: item.id, offlineOwnerId: current.ownerId, offlineOrganizationId: current.organizationId,
          expectedEncounterId: item.encounterId, expectedVersion: item.version,
        });
        const receipt = response.ok ? await response.json().catch(() => null) : null;
        if (revision !== sessionRevision) return;
        const latest = read();
        if (receipt?.id === item.id && receipt.encounterId === item.encounterId && receipt.status === 'CALLED') {
          const room = latest.waitingRoom;
          write({ ...latest, pending: latest.pending.filter(({ id }) => id !== item.id),
            ...(room && { waitingRoom: { ...room, callCandidateId: undefined,
              rows: room.rows.map((row) => row.id === item.encounterId && row.version === item.version
                ? { ...row, status: 'CALLED', version: item.version + 1 } : row) } }),
          });
          nextDirectoryRefresh = 0;
        } else if ([400, 403, 404, 409, 422].includes(response.status)) {
          write({ ...latest, pending: latest.pending.map((row) => row.id === item.id ? { ...row, status: 'failed' } : row) });
          nextDirectoryRefresh = 0;
          issue = 'L’appel préparé a été refusé. Vérifiez le prochain ticket.';
        } else {
          issue = 'Appel en attente. Doclyn réessaiera automatiquement.';
          if (response.status === 401) return;
        }
        continue;
      }
      if (item.kind === 'blood-transfusion-confirmation') {
        if (item.status !== 'pending') continue;
        const response = await request(`/blood-bank/transfusions/${encodeURIComponent(item.transfusionId)}/offline-confirmation`, {
          offlineId: item.id, offlineOwnerId: current.ownerId, offlineOrganizationId: current.organizationId,
          version: item.version, status: item.nextStatus, bagNumber: item.bagNumber, administeredAt: item.administeredAt,
        }, 'PATCH');
        const receipt = response.ok ? await response.json().catch(() => null) : null;
        if (revision !== sessionRevision) return;
        const latest = read();
        if (receipt?.id === item.id && receipt.transfusionId === item.transfusionId
          && receipt.status === item.nextStatus && receipt.version === item.version + 1) {
          const reservations = latest.bloodReservations;
          write({ ...latest, pending: latest.pending.filter(({ id }) => id !== item.id),
            bloodDeliveryDrafts: latest.bloodDeliveryDrafts?.filter(({ id }) => id !== item.transfusionId),
            ...(reservations && { bloodReservations: { ...reservations,
              confirmed: reservations.confirmed.filter(({ id }) => id !== item.transfusionId) } }),
          });
          nextDirectoryRefresh = 0;
        } else if ([400, 403, 404, 409, 422].includes(response.status)) {
          write({ ...latest, pending: latest.pending.map((row) => row.id === item.id ? { ...row, status: 'failed' } : row) });
          issue = 'Une confirmation de transfusion doit être vérifiée.';
        } else {
          issue = 'Confirmation de transfusion en attente. Doclyn réessaiera automatiquement.';
          if (response.status === 401) return;
        }
        continue;
      }
      if (item.kind === 'nursing-medication-confirmation') {
        if (item.status !== 'pending') continue;
        const response = await request(`/nursing/medications/${encodeURIComponent(item.administrationId)}/administer`, {
          offlineId: item.id, offlineOwnerId: current.ownerId, offlineOrganizationId: current.organizationId,
          expectedVersion: item.version, scannedBarcode: item.scannedBarcode,
          administeredAt: item.administeredAt, notes: item.notes,
        }, 'PATCH');
        const receipt = response.ok ? await response.json().catch(() => null) : null;
        if (revision !== sessionRevision) return;
        const latest = read();
        if (receipt?.id === item.id && receipt.administrationId === item.administrationId && receipt.status === 'ADMINISTERED') {
          const schedule = latest.nursingMedicationSchedule;
          write({ ...latest, pending: latest.pending.filter(({ id }) => id !== item.id),
            nursingMedicationScans: latest.nursingMedicationScans?.filter(({ id, version }) =>
              id !== item.administrationId || version !== item.version),
            ...(schedule && { nursingMedicationSchedule: {
              ...schedule, rows: schedule.rows.filter(({ id }) => id !== item.administrationId),
            } }),
          });
        } else if ([400, 403, 404, 409, 422].includes(response.status)) {
          write({ ...latest, pending: latest.pending.map((row) => row.id === item.id ? { ...row, status: 'failed' } : row) });
          issue = 'Une confirmation de médicament doit être vérifiée dans le planning infirmier.';
        } else {
          issue = 'Confirmation de médicament en attente. Doclyn réessaiera automatiquement.';
          if (response.status === 401) return;
        }
        continue;
      }
      const isNursingHandoverSignature = item.kind === 'nursing-handover-signature';
      const isNursingHandover = item.kind === 'nursing-handover-draft';
      const isNursingTask = item.kind === 'nursing-task-completion';
      const nursingTaskStatus = item.nextStatus ?? 'DONE';
      if (isNursingTask && item.notes) {
        if (supportsNursingTaskNotes === undefined) {
          const tasks = await downloadNursingTasks(initial).catch(() => null);
          if (revision !== sessionRevision) return;
          supportsNursingTaskNotes = tasks?.supportsNotes === true;
        }
        if (!supportsNursingTaskNotes) {
          issue = 'Une transmission de tâche infirmière attend un serveur compatible.';
          continue;
        }
      }
      const isNote = item.kind === 'nursing-note';
      const isEvent = item.kind === 'calendar';
      const isCompletion = item.kind === 'task-completion';
      const isTaskUpdate = item.kind === 'task-update';
      const isChannelCreate = item.kind === 'channel-create';
      const isMessage = item.kind === 'message';
      const messageThread = item.channelId ? `channel:${item.channelId}` : `direct:${item.recipientId}`;
      if (isMessage && deferredMessageThreads.has(messageThread)) continue;
      const isAlertRead = item.kind === 'alert-read';
      const isRegistration = item.kind === 'patient-registration';
      const isWaitingRoomClose = item.kind === 'waiting-room-close';
      const isWaitingRoomTransition = isWaitingRoomClose || item.kind === 'waiting-room-start';
      const isWalkIn = item.kind === 'walk-in-arrival';
      const isAppointmentCheckIn = item.kind === 'appointment-check-in';
      const isAppointmentReschedule = item.kind === 'appointment-reschedule';
      const isAppointmentCancellation = item.kind === 'appointment-cancellation';
      const isBooking = item.kind === 'appointment-booking';
      const isServiceRequest = item.kind === 'service-request';
      const isCashPayment = item.kind === 'cash-payment';
      const isConsultationStart = item.kind === 'consultation-start';
      const isLabValidation = item.kind === 'lab-validation';
      const isPacsSignature = item.kind === 'pacs-signature';
      const isBloodReservationCancellation = item.kind === 'blood-reservation-cancellation';
      const isBloodReservation = item.kind === 'blood-reservation';
      const isBloodRequest = item.kind === 'blood-request';
      const isSpecialtyCreate = item.kind === 'specialty-create';
      const isSpecialtyStatus = item.kind === 'specialty-status';
      const isSpecialtyDocument = item.kind === 'specialty-document';
      const isSpecialtyStep = item.kind === 'specialty-step';
      const isPharmacyHandover = item.kind === 'pharmacy-handover';
      const isStockMovement = item.kind === 'stock-movement';
      const isPatientAdmission = item.kind === 'patient-admission';
      const isAdmissionDischarge = item.kind === 'admission-discharge';
      const isLabCollection = item.kind === 'lab-collection';
      const isLabResult = item.kind === 'lab-result';
      const isPatientDocument = patientDocumentPending(item);
      const isImagingImage = item.kind === 'imaging-image';
      const isImagingValidation = item.kind === 'imaging-validation';
      const isImagingReport = item.kind === 'imaging-report';
      const examSection = item.kind === 'lab-start' ? 'lab' : isImagingValidation || isImagingReport || item.kind === 'imaging-start' ? 'imaging' : null;
      const withCare = isNote && item.administeredCare?.length > 0;
      if (withCare && supportsAdministeredCare === undefined) {
        const roster = await nursingIndex(initial).catch(() => null);
        if (revision !== sessionRevision) return;
        supportsAdministeredCare = roster?.supportsAdministeredCare === true;
      }
      if (withCare && !supportsAdministeredCare) {
        issue = 'Des notes avec soins réalisés restent en attente. Doclyn réessaiera automatiquement.';
        continue;
      }
      const withVitals = isNote && Object.keys(item.vitals ?? {}).length > 0;
      if (withVitals && !supportsVitals) {
        issue = 'Des constantes restent en attente. Doclyn réessaiera automatiquement.';
        continue;
      }
      const path = isConsultationStart ? `/consultations/from-service-request/${encodeURIComponent(item.chargeId)}`
        : isLabValidation ? `/laboratory/results/${encodeURIComponent(item.resultId)}/validate`
        : isPacsSignature ? `/diagnostics/imaging-studies/${encodeURIComponent(item.studyId)}/sign`
        : isBloodReservationCancellation ? `/blood-bank/transfusions/${encodeURIComponent(item.transfusionId)}/offline-cancellation`
        : isBloodReservation ? '/blood-bank/transfusions'
        : isBloodRequest ? '/blood-bank/requests'
        : isNursingHandoverSignature ? `/nursing/handovers/${encodeURIComponent(item.handoverId)}/offline-sign`
        : isNursingHandover ? '/nursing/handovers/offline-draft'
        : isNursingTask ? `/nursing/tasks/${encodeURIComponent(item.taskId)}/offline-${nursingTaskStatus === 'DONE' ? 'complete' : 'disposition'}`
        : isWaitingRoomTransition ? `/reception/waiting-room/${encodeURIComponent(item.encounterId)}/offline-${isWaitingRoomClose ? 'close' : 'in-progress'}`
        : isWalkIn ? '/reception/walk-in-ticket/offline'
        : isAppointmentCheckIn ? `/reception/check-in/${encodeURIComponent(item.appointmentId)}/offline`
        : isAppointmentReschedule ? `/appointments/${encodeURIComponent(item.appointmentId)}/offline-reschedule`
        : isAppointmentCancellation ? `/appointments/${encodeURIComponent(item.appointmentId)}/offline-cancellation`
        : isSpecialtyCreate ? `/specialties/${encodeURIComponent(item.specialty)}/encounters`
        : isSpecialtyStatus ? `/specialties/${encodeURIComponent(item.specialty)}/encounters/${encodeURIComponent(item.encounterId)}`
        : isSpecialtyDocument ? `/specialties/${encodeURIComponent(item.specialty)}/encounters/${encodeURIComponent(item.encounterId)}/documents/${encodeURIComponent(item.documentId)}`
        : isSpecialtyStep ? `/specialties/${encodeURIComponent(item.specialty)}/encounters/${encodeURIComponent(item.encounterId)}/steps/${encodeURIComponent(item.stepKey)}`
        : isPharmacyHandover ? `/pharmacy/sales/${encodeURIComponent(item.saleId)}/handover`
        : isStockMovement ? '/inventory/items/movements'
        : isPatientAdmission ? '/admissions'
        : isAdmissionDischarge ? `/admissions/${encodeURIComponent(item.admissionId)}/discharge`
        : isLabCollection ? `/laboratory/samples/offline-collection/${encodeURIComponent(item.orderId)}`
        : isLabResult ? `/laboratory/results/offline/${encodeURIComponent(item.orderId)}`
        : isPatientDocument ? `/emr/documents/offline-attachment/${encodeURIComponent(item.patientId)}`
        : isImagingImage ? `/imaging/orders/${encodeURIComponent(item.orderId)}/offline-image`
        : isImagingValidation ? `/imaging/orders/${encodeURIComponent(item.orderId)}/validate-offline`
        : examSection ? `/${examSection === 'lab' ? 'laboratory' : 'imaging'}/orders/${encodeURIComponent(item.orderId)}/offline-${isImagingReport ? 'report' : 'start'}`
        : isCashPayment ? `/billing/invoices/${encodeURIComponent(item.payment.invoiceId)}/close-payment`
        : isServiceRequest ? '/pricing/service-requests/offline' : isBooking ? '/appointments/book/offline' : isRegistration ? '/patients/offline-registration'
        : isAlertRead ? `/workspace/notifications/${encodeURIComponent(item.alertId)}/offline-read`
        : isTaskUpdate ? `/workspace/tasks/${encodeURIComponent(item.taskId)}`
        : isChannelCreate ? '/workspace/channels'
        : isCompletion ? `/workspace/tasks/${encodeURIComponent(item.taskId)}/offline-completion`
        : isMessage && item.channelId ? `/workspace/channels/${encodeURIComponent(item.channelId)}/messages/offline`
          : isMessage ? '/workspace/messages/offline' : isNote ? '/nursing/notes/offline' : isEvent ? '/workspace/calendar' : '/workspace/tasks';
      let imageForm;
      if (isImagingImage || isPatientDocument) {
        imageForm = new FormData();
        imageForm.set('offlineId', item.id);
        imageForm.set('offlineOwnerId', initial.ownerId);
        imageForm.set('offlineOrganizationId', initial.organizationId);
        if (isPatientDocument) {
          imageForm.set('title', item.title);
          imageForm.set('documentType', item.documentType ?? 'OTHER');
          imageForm.set('file', new Blob([Buffer.from(item.data, 'base64')], { type: item.type ?? 'application/pdf' }), 'document');
        } else {
          imageForm.set('version', String(item.version));
          imageForm.set('image', new Blob([Buffer.from(item.data, 'base64')], { type: item.type }), 'examen');
        }
      }
      if (isPacsSignature && item.attempted === false) {
        const state = read();
        if (!state?.pending.some(({ id }) => id === item.id)) continue;
        write({ ...state, pending: state.pending.map((row) => row.id === item.id ? { ...row, attempted: true } : row) });
      }
      const result = await request(path, imageForm ?? {
        offlineId: item.id, offlineOwnerId: initial.ownerId, offlineOrganizationId: initial.organizationId,
        ...(isNursingHandoverSignature ? { version: item.version } : isNursingHandover ? { toNurseId: item.toNurseId, facilityId: item.facilityId, shift: item.shift, shiftDate: item.shiftDate, summary: item.summary, ...(item.patients?.length && { patients: item.patients }), ...(item.alerts?.length && { alerts: item.alerts }) } : isNursingTask ? { version: item.version, executedAt: item.executedAt, notes: item.notes, status: nursingTaskStatus } : isWaitingRoomTransition ? { version: item.version } : isWalkIn ? { patientId: item.patientId, facilityId: item.facilityId, recordedAt: item.recordedAt } : isAppointmentCheckIn || isAppointmentCancellation || isAppointmentReschedule ? { revision: item.revision, scheduledAt: item.scheduledAt } : isSpecialtyDocument ? {} : isTaskUpdate ? { ...item.changes, revision: item.revision } : isChannelCreate ? { name: item.name, memberIds: item.memberIds } : isPacsSignature ? { finalReport: item.finalReport, version: item.version }  : isBloodReservationCancellation ? { version: item.version, reason: item.reason }
        : isBloodReservation ? { bloodRequestId: item.bloodRequestId, bloodProductId: item.bloodProductId } : isBloodRequest ? { paidChargeId: item.chargeId, bloodGroup: item.bloodGroup, componentType: item.componentType, indication: item.indication, emergency: item.emergency } : isSpecialtyCreate ? { patientId: item.patientId, title: item.title, scheduledAt: item.scheduledAt, previousEncounterId: item.previousEncounterId, dialysisMachineId: item.dialysisMachineId, plannedMinutes: item.plannedMinutes } : isSpecialtyStatus ? { ...item.schedule, status: item.nextStatus, statusNote: item.statusNote, expectedUpdatedAt: item.expectedUpdatedAt } : isSpecialtyStep ? { note: item.note, updateId: item.updateId } : isPharmacyHandover ? { version: item.version } : isStockMovement ? { stockItemId: item.stockItemId, type: item.type, quantity: item.quantity, reference: item.reference, version: item.version } : isPatientAdmission ? { patientId: item.patientId, bedId: item.bedId, attendingPractitionerId: item.practitionerId, admissionReason: item.reason } : isAdmissionDischarge ? { ...item.discharge, expectedUpdatedAt: item.expectedUpdatedAt } : isLabCollection ? { version: item.version, sampleType: item.sampleType, collectedAt: item.collectedAt, barcode: item.barcode } : isLabValidation ? { version: item.version } : isLabResult ? { version: item.version, testCode: item.testCode, result: item.result, referenceRange: item.referenceRange } : examSection ? { version: item.version, ...(isImagingReport && { report: item.report }) } : isConsultationStart ? { clinicalNotes: item.clinicalNotes, exams: item.exams } : isCashPayment ? item.payment : isServiceRequest ? item.serviceRequest : isBooking ? item.booking : isRegistration ? { patient: item.patient } : isAlertRead ? {} : isNote ? { patientId: item.patientId, admissionId: item.admissionId ?? null, note: item.note, recordedAt: item.recordedAt, ...(withVitals && { vitals: item.vitals }), ...(withCare && { administeredCare: item.administeredCare }) } : isMessage ? { ...(item.recipientId && { recipientId: item.recipientId }), body: item.body } : isCompletion ? { revision: item.revision } : { title: item.title, ...(item.scheduledAt && { scheduledAt: item.scheduledAt }), description: item.description, priority: item.priority, status: item.initialStatus, assigneeId: item.assigneeId }),
      }, isBloodReservationCancellation || isNursingHandoverSignature || isNursingTask || isWaitingRoomTransition || isAppointmentReschedule || isAppointmentCancellation || isSpecialtyDocument || isTaskUpdate || isPacsSignature || examSection || isLabValidation || isImagingImage || isAdmissionDischarge || isPharmacyHandover || isSpecialtyStep || isSpecialtyStatus ? 'PATCH' : 'POST');
      const acknowledgement = result.ok ? await result.json() : null;
      const validDocument = !isPatientDocument || (typeof acknowledgement?.documentId === 'string' && /^[a-f0-9-]{36}$/i.test(acknowledgement.documentId));
      const saved = validDocument && (!isBloodReservationCancellation || (acknowledgement?.transfusionId === item.transfusionId
        && acknowledgement.status === 'CANCELLED' && acknowledgement.version === item.version + 1)) && (!isNursingHandoverSignature || (acknowledgement?.handoverId === item.handoverId
        && acknowledgement.status === 'SIGNED' && acknowledgement.version === item.version + 1)) && (!isNursingHandover || acknowledgement?.accepted === true) && (!isNursingTask || (acknowledgement?.taskId === item.taskId
        && acknowledgement.status === nursingTaskStatus && acknowledgement.version === item.version + 1)) && (!isWaitingRoomTransition || (acknowledgement?.encounterId === item.encounterId
        && acknowledgement.status === (isWaitingRoomClose ? 'CLOSED' : 'IN_PROGRESS') && acknowledgement.version === item.version + 1)) && (!isWalkIn || (typeof acknowledgement?.queueNumber === 'string' && acknowledgement.encounterId === item.id)) && (!isAppointmentCheckIn || (acknowledgement?.appointmentId === item.appointmentId
        && typeof acknowledgement.queueNumber === 'string' && typeof acknowledgement.status === 'string')) && (!isAppointmentReschedule || (acknowledgement?.appointmentId === item.appointmentId
        && Number.isFinite(Date.parse(acknowledgement.scheduledAt)))) && (!isAppointmentCancellation || (acknowledgement?.appointmentId === item.appointmentId && acknowledgement?.status === 'CANCELLED')) && (!isSpecialtyDocument || acknowledgement?.documentId === item.documentId) && (!isTaskUpdate || acknowledgement?.taskId === item.taskId) && (!isPacsSignature || acknowledgement?.studyId === item.studyId) && acknowledgement?.id === (isAlertRead ? item.alertId : isCompletion ? item.taskId : item.id);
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
        if (isPatientDocument) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.documents) {
            const id = acknowledgement.documentId;
            const time = now();
            store.writePatientFile(state, item.patientId, `document:${id}:${id}`,
              { type: item.type ?? 'application/pdf', data: item.data }, time, time + lease);
            history.documents.rows = [{
              id, fileId: id, title: item.title, type: item.documentType ?? 'OTHER', contentType: item.type ?? 'application/pdf', storage: 'doclyn',
              issuedAt: acknowledgement.issuedAt ?? new Date(item.savedAt).toISOString(),
            }, ...history.documents.rows.filter((row) => row.id !== id)];
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (isImagingImage) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.imaging) {
            const time = now();
            store.writePatientFile(state, item.patientId, item.orderId, { type: item.type, data: item.data }, time, time + lease);
            history.imaging.rows = history.imaging.rows.map((row) => row.id === item.orderId
              ? { ...row, hasExamImage: true, canAttachOfflineImage: false } : row);
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (isLabValidation) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.labResults && typeof acknowledgement.validatedAt === 'string') {
            history.labResults.rows = history.labResults.rows.map((row) => row.id === item.resultId
              ? { ...row, validatedAt: acknowledgement.validatedAt, canValidateOffline: false } : row);
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (isPacsSignature) {
          const copy = state.pacsSignatures;
          write({ ...state, pending: state.pending.filter((row) => row.id !== item.id && !(row.kind === item.kind && row.studyId === item.studyId)),
            ...(copy && { pacsSignatures: { ...copy, rows: copy.rows.filter(({ id }) => id !== item.studyId) } }),
          });
          continue;
        }
        if (isBloodReservationCancellation) {
          nextDirectoryRefresh = 0;
          const copy = state.bloodReservations;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(copy && { bloodReservations: { ...copy, confirmed: (copy.confirmed ?? []).filter((row) =>
              row.id !== item.transfusionId || row.version > item.version) } }),
          });
          continue;
        }
        if (isBloodReservation) {
          nextDirectoryRefresh = 0;
          const copy = state.bloodReservations;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(copy && { bloodReservations: { ...copy, rows: copy.rows.map((row) => ({
              ...row, bags: row.bags.filter(({ id }) => id !== item.bloodProductId),
            })) } }),
          });
          continue;
        }
        if (isBloodRequest) {
          const copy = state.bloodRequests;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(copy && { bloodRequests: { ...copy, rows: copy.rows.filter(({ id }) => id !== item.chargeId) } }),
          });
          continue;
        }
        if (isNursingHandoverSignature) {
          const copy = state.nursingHandovers;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(copy && { nursingHandovers: { ...copy, signable: (copy.signable ?? []).map((row) =>
              row.id === item.handoverId && row.version === item.version
                ? { ...row, status: 'SIGNED', version: acknowledgement.version } : row) } }),
          });
          continue;
        }
        if (isNursingHandover) {
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id).map((row) => {
            if (row.handoverDraftId !== item.id) return row;
            const version = acknowledgement.draftVersion;
            return Number.isSafeInteger(version) && version > 0 ? { ...row, handoverDraftId: undefined, version }
              : { ...row, handoverDraftId: undefined, status: 'failed', reviewReason: 'Ouvrez le brouillon synchronisé pour préparer sa signature.' };
          }) });
          continue;
        }
        if (isNursingTask) {
          const copy = state.nursingTasks;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(copy && { nursingTasks: { ...copy, rows: activeNursingTaskStatuses.includes(nursingTaskStatus)
              ? copy.rows.map((row) => row.id === item.taskId && row.version === item.version
                ? { ...row, status: nursingTaskStatus, version: acknowledgement.version } : row)
              : copy.rows.filter((row) => row.id !== item.taskId || row.version > item.version) } }),
          });
          continue;
        }
        if (isWaitingRoomTransition) {
          const copy = state.waitingRoom;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id).map((row) =>
            row.waitingRoomStartId === item.id ? { ...row, waitingRoomStartId: undefined, version: acknowledgement.version } : row),
            ...(copy && { waitingRoom: { ...copy, rows: isWaitingRoomClose
              ? copy.rows.filter((row) => row.id !== item.encounterId || row.version > item.version)
              : copy.rows.map((row) => row.id === item.encounterId && row.version === item.version
                ? { ...row, status: acknowledgement.status, version: acknowledgement.version } : row) } }),
          });
          continue;
        }
        if (isWalkIn) {
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            walkInTickets: [{ patientId: item.patientId, facilityName: item.facilityName,
              queueNumber: acknowledgement.queueNumber, savedAt: now() },
            ...(state.walkInTickets ?? []).filter(({ patientId }) => patientId !== item.patientId)].slice(0, 100),
          });
          continue;
        }
        if (isAppointmentCheckIn || isAppointmentCancellation || isAppointmentReschedule) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.appointments) {
            history.appointments.rows = history.appointments.rows.map((row) => row.id === item.appointmentId
              ? { ...row, status: acknowledgement.status,
                ...(isAppointmentCheckIn && { queueNumber: acknowledgement.queueNumber, checkedInAt: acknowledgement.checkedInAt }),
                canCheckInOffline: false,
                ...(isAppointmentReschedule && { scheduledAt: acknowledgement.scheduledAt, revision: undefined }),
                canCancelOffline: false,
              } : row);
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          if (isAppointmentReschedule) nextHistoryRefresh = 0;
          continue;
        }
        if (isSpecialtyCreate) {
          const history = store.readPatientHistory(state, item.patientId);
          const encounter = acknowledgement.encounter;
          if (history?.specialties && encounter?.id && encounter.specialty === item.specialty) {
            history.specialties.rows = [encounter, ...history.specialties.rows.filter(({ id }) => id !== encounter.id)];
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (isSpecialtyStatus) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.specialties) {
            history.specialties.rows = history.specialties.rows.map((row) => row.id !== item.encounterId ? row : {
              ...row, status: acknowledgement.status, updatedAt: acknowledgement.updatedAt,
              ...(item.schedule && { title: acknowledgement.title, scheduledAt: acknowledgement.scheduledAt,
                ...(item.specialty === 'dialysis' && { dialysisMachineId: acknowledgement.dialysisMachineId, plannedMinutes: acknowledgement.plannedMinutes }),
              }),
              canRecordStep: acknowledgement.status === 'IN_PROGRESS',
              canChangeStatus: ['IN_PROGRESS', 'SCHEDULED'].includes(acknowledgement.status),
            });
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (isSpecialtyDocument) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.specialties) {
            history.specialties.rows = history.specialties.rows.map((row) => row.id === item.encounterId ? {
              ...row, updatedAt: acknowledgement.updatedAt ?? row.updatedAt,
              documentIds: [...new Set([...(row.documentIds ?? []), item.documentId])],
            } : row);
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (isSpecialtyStep) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.specialties && acknowledgement.entry) {
            history.specialties.rows = history.specialties.rows.map((row) => row.id !== item.encounterId ? row : {
              ...row, updatedAt: acknowledgement.updatedAt ?? row.updatedAt, steps: row.steps.map((step) => step.key !== item.stepKey ? step
                : item.updateId ? { ...step, updates: [...step.updates, acknowledgement.entry].slice(-25) }
                : { ...step, entry: acknowledgement.entry }),
            });
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (isPharmacyHandover) {
          const copy = state.pharmacyHandovers;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(copy && { pharmacyHandovers: { ...copy, rows: copy.rows.filter(({ id }) => id !== item.saleId) } }),
          });
          continue;
        }
        if (isStockMovement) {
          const copy = state.stockSnapshot;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(copy && { stockSnapshot: { ...copy, rows: copy.rows.map((row) => row.id === item.stockItemId
              ? { ...row, quantity: acknowledgement.quantity, version: acknowledgement.version } : row) } }),
          });
          continue;
        }
        if (isPatientAdmission) {
          const options = state.admissionOptions;
          const bed = options?.beds.find(({ id }) => id === item.bedId);
          const stay = {
            id: acknowledgement.admissionId, patientId: item.patientId, admittedAt: new Date(now()).toISOString(),
            facilityName: bed?.facilityName, wardName: bed?.ward, roomNumber: bed?.room, bedCode: bed?.code,
          };
          const snapshot = state.patientStays ?? { rows: [], verifiedUntil: now() + lease };
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            patientStays: { ...snapshot, rows: [...snapshot.rows.filter(({ patientId }) => patientId !== item.patientId), stay] },
            ...(options && { admissionOptions: { ...options, beds: options.beds.filter(({ id }) => id !== item.bedId) } }),
          });
          continue;
        }
        if (isAdmissionDischarge) {
          const staySnapshot = state.patientStays;
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.admissions) {
            history.admissions.rows = history.admissions.rows.map((row) => row.id === item.admissionId
              ? { ...row, status: 'DISCHARGED', dischargedAt: acknowledgement.dischargedAt } : row);
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(staySnapshot && { patientStays: { ...staySnapshot, rows: staySnapshot.rows.filter(({ id }) => id !== item.admissionId) } }),
          });
          continue;
        }
        if (isLabCollection) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.lab) {
            history.lab.rows = history.lab.rows.map((row) => row.id === item.orderId
              ? {
                ...row, status: acknowledgement.status, version: acknowledgement.version, canCollectOffline: false,
                canStartOffline: acknowledgement.canStartOffline === true,
              } : row);
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (isLabResult) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.lab) {
            history.lab.rows = history.lab.rows.map((row) => row.id === item.orderId
              ? { ...row, recordedTestCodes: [...new Set([...(row.recordedTestCodes ?? []), item.testCode])] } : row);
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (examSection) {
          const history = store.readPatientHistory(state, item.patientId);
          if (history?.[examSection]) {
            const update = isImagingValidation
              ? { status: 'VALIDATED', canValidateOffline: false, canAttachOfflineImage: false, canReportOffline: false }
              : isImagingReport ? { report: acknowledgement.report, canReportOffline: false }
              : { status: 'IN_PROGRESS', canStartOffline: false };
            history[examSection].rows = history[examSection].rows.map((row) => row.id === item.orderId
              ? { ...row, ...update } : row);
            store.writePatientHistory(state, item.patientId, history);
          }
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id) });
          continue;
        }
        if (isConsultationStart) {
          const queue = state.consultationQueue;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(queue && { consultationQueue: { ...queue, rows: queue.rows.filter(({ id }) => id !== item.chargeId) } }) });
          continue;
        }
        if (isCashPayment) {
          const receipt = { id: item.id, invoiceId: item.payment.invoiceId, invoiceNumber: item.invoiceNumber,
            reference: acknowledgement.transaction?.transaction_number, savedAt: now() };
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            cashPaymentReceipts: [receipt, ...(state.cashPaymentReceipts ?? [])].slice(0, 100) });
          continue;
        }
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
          acknowledgeMessage(state, item, acknowledgement);
          continue;
        }
        if (isTaskUpdate || isChannelCreate) {
          const directory = state.channelsIndex;
          write({ ...state, pending: state.pending.filter(({ id }) => id !== item.id),
            ...(isTaskUpdate && { tasks: state.tasks.map((row) => row.id === item.taskId ? { ...row, ...item.changes, revision: undefined } : row) }),
            ...(isChannelCreate && directory && { channelsIndex: {
              ...directory, rows: [{ id: item.id, name: item.name }, ...directory.rows.filter(({ id }) => id !== item.id)].slice(0, 200),
            } }),
          });
          nextDirectoryRefresh = 0;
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
        const serverRow = { id: item.id, title: item.title, status: item.initialStatus ?? 'PENDING', scheduledAt: item.scheduledAt };
        const calendar = state.calendarIndex;
        const due = Date.parse(item.scheduledAt);
        const from = calendar?.from ? Date.parse(calendar.from) : now() - 86400000;
        const to = calendar?.to ? Date.parse(calendar.to) : now() + 30 * 86400000;
        const inCalendar = !isNote && calendar && Number.isFinite(due) && due >= from && due < to
          && !calendar.rows.some(({ id }) => id === item.id);
        write({
          ...state, pending: state.pending.filter(({ id }) => id !== item.id),
          ...(inCalendar && { calendarIndex: {
            ...calendar, rows: [...calendar.rows, { ...serverRow, kind: isEvent ? 'calendar' : 'tasks', scheduledAt: item.scheduledAt }],
          } }),
          ...(isNote ? { lastNursingSync: now() } : !isEvent && {
            tasksTruncated: state.tasksTruncated === true
              || (state.tasks.length >= taskCopyLimit && !state.tasks.some(({ id }) => id === item.id)),
            tasks: state.tasks.some(({ id }) => id === item.id) ? state.tasks : [serverRow, ...state.tasks].slice(0, taskCopyLimit),
          }),
        });
      } else if ([400, 403, 409, 422].includes(result.status) || ((isCompletion || isTaskUpdate || isChannelCreate || isMessage || isCashPayment || isConsultationStart || isNursingHandoverSignature || isNursingHandover || isNursingTask || isWaitingRoomTransition || isWalkIn || isAppointmentCheckIn || isAppointmentCancellation || isAppointmentReschedule || examSection || isBloodRequest || isBloodReservation || isBloodReservationCancellation || isPacsSignature || isSpecialtyCreate || isSpecialtyStatus || isSpecialtyStep || isSpecialtyDocument || isPharmacyHandover || isStockMovement || isPatientAdmission || isAdmissionDischarge || isLabCollection || isLabResult || isLabValidation || isImagingImage || isPatientDocument) && result.status === 404)) {
        let consultationReason;
        if (isConsultationStart) {
          const failure = await result.json().catch(() => null);
          if (revision !== sessionRevision) return;
          const reasons = new Map([
            ['OFFLINE_EXAMS_INVALID', 'Les informations d’un examen doivent être corrigées.'],
            ['OFFLINE_EXAMS_UNAVAILABLE', 'Un examen sélectionné a été retiré du catalogue.'],
            ['OFFLINE_EXAMS_FORBIDDEN', 'Votre compte ne peut plus demander un des examens sélectionnés.'],
            ['OFFLINE_CONSULTATION_UNAVAILABLE', 'La demande de consultation est introuvable ou indisponible.'],
            ['OFFLINE_CONSULTATION_ALREADY_STARTED', 'La demande a déjà été prise en charge dans Doclyn.'],
            ['OFFLINE_CONSULTATION_PAYMENT', 'Le paiement de la consultation n’est plus confirmé.'],
          ]);
          consultationReason = reasons.get(failure?.code) ?? (result.status === 403
            ? 'Votre compte ne dispose plus des droits requis pour cette demande.'
            : 'Vérifiez la demande et son paiement dans Consultations.');
        }
        const reviewReason = isImagingImage
          ? result.status === 403 ? 'Vos droits sur cet examen ont changé.'
            : result.status === 409 ? 'L’examen ou son image a changé depuis la saisie.'
              : result.status === 404 ? 'Cet examen est devenu indisponible.'
                : 'Le serveur a refusé l’image.'
          : isPacsSignature
          ? result.status === 403 ? 'Vos droits de signature ont changé.'
            : result.status === 404 ? 'Cette étude n’est plus disponible.'
              : result.status === 409 ? 'Le compte rendu a changé depuis la préparation de la signature.'
                : 'Le serveur a refusé cette signature.'
          : isBloodReservationCancellation
          ? result.status === 403 ? 'Vos droits d’annulation ont changé.'
            : result.status === 404 ? 'La réservation est devenue indisponible.'
              : 'Vérifiez la réservation, l’état de la poche et la situation de caisse.'
          : isNursingHandoverSignature
          ? result.status === 403 ? 'Vos droits de signature ont changé.'
            : result.status === 404 ? 'Le brouillon de transmission est devenu indisponible.'
              : result.status === 409 ? 'La transmission, son destinataire ou son site a changé.'
                : 'Le serveur a refusé cette signature.'
          : isNursingHandover
          ? result.status === 403 ? 'Vos droits de transmission ont changé.'
            : result.status === 409 ? 'Vérifiez le site, le destinataire et les affectations des patients.'
              : 'Le serveur a refusé ce brouillon.'
          : isNursingTask
          ? result.status === 403 ? 'La tâche ne fait plus partie de vos affectations ou vos droits ont changé.'
            : result.status === 404 ? 'La tâche a été retirée.'
              : result.status === 409 ? 'La tâche ou le séjour a changé depuis la saisie.'
                : 'Le serveur a refusé le changement de statut.'
          : isWaitingRoomTransition
          ? result.status === 403 ? 'Vos droits sur la salle d’attente ont changé.'
            : result.status === 409 || result.status === 404 ? 'Le ticket a changé ou a quitté votre file.'
              : 'Le serveur a refusé les données de cette opération.'
          : isWalkIn
          ? result.status === 409 ? 'Le patient est déjà dans la file ou la journée de réception a changé.'
            : 'Vérifiez le dossier patient, le site et les droits de réception.'
          : appointmentChanges.includes(item.kind)
          ? result.status === 409 ? 'Le rendez-vous a changé ou le nouveau créneau est occupé.'
            : result.status === 404 ? 'Le rendez-vous est devenu indisponible.'
            : result.status === 403 ? 'Vos droits sur ce rendez-vous ont changé.'
            : 'Vérifiez les informations et le nouveau créneau.'
          : specialtyOperations.includes(item.kind)
          ? result.status === 409 ? 'Le suivi ou le créneau a changé depuis la dernière copie.'
            : result.status === 404 ? 'Le suivi ou le document est devenu indisponible.'
            : result.status === 403 ? 'Vos droits sur cette opération ont changé.'
            : 'Vérifiez les informations du suivi.'
          : isPharmacyHandover
          ? result.status === 403 ? 'Vérifiez vos droits sur la vente.' : 'Vérifiez le paiement, les lots ou une remise déjà enregistrée.'
          : isStockMovement
          ? result.status === 403 ? 'Vérifiez vos droits sur le site de cet article.' : 'Vérifiez le stock actuel et la quantité du mouvement.'
          : isPatientAdmission
          ? result.status === 403 ? 'Vérifiez vos droits d’admission.' : 'Vérifiez la disponibilité du lit, le médecin et les séjours du patient.'
          : isConsultationStart ? consultationReason : isCashPayment ? 'Vérifier le solde, la session ou les droits dans la caisse en ligne.' : isServiceRequest
          ? result.status === 403 ? 'Accès à vérifier' : 'Prestations ou site à vérifier'
          : isBooking
          ? result.status === 409 ? 'Créneau ou référence déjà utilisé'
            : result.status === 403 ? 'Accès à vérifier' : 'Créneau ou informations à vérifier'
          : isRegistration
          ? result.status === 403 ? 'Droit de création à vérifier'
            : result.status === 409 ? 'Référence de transmission à vérifier'
              : 'Vérifiez les informations de la fiche'
          : isNote && result.status === 409 ? 'Vérifier le séjour dans Doclyn' : undefined;
        if (isPacsSignature || isStockMovement) nextDirectoryRefresh = 0;
        const state = read();
        const stock = state.stockSnapshot;
        write({ ...state,
          ...(isBloodReservationCancellation && state.bloodReservations && {
            bloodReservations: { ...state.bloodReservations, confirmed: (state.bloodReservations.confirmed ?? []).map((row) =>
              row.id === item.transfusionId && row.version === item.version ? { ...row, needsRefresh: true } : row) },
          }),
          ...(isNursingHandoverSignature && state.nursingHandovers && {
            nursingHandovers: { ...state.nursingHandovers, signable: (state.nursingHandovers.signable ?? []).map((row) =>
              row.id === item.handoverId && row.version === item.version ? { ...row, needsRefresh: true } : row) },
          }),
          ...(isNursingTask && state.nursingTasks && {
            nursingTasks: { ...state.nursingTasks, rows: state.nursingTasks.rows.map((row) =>
              row.id === item.taskId && row.version === item.version ? { ...row, needsRefresh: true } : row) },
          }),
          ...(isWaitingRoomTransition && state.waitingRoom && {
            waitingRoom: { ...state.waitingRoom, rows: state.waitingRoom.rows.map((row) =>
              row.id === item.encounterId && row.version === item.version ? { ...row, needsRefresh: true } : row) },
          }),
          ...(isStockMovement && stock && [403, 404, 409].includes(result.status) && {
            stockSnapshot: { ...stock, rows: stock.rows.filter((row) =>
              row.id !== item.stockItemId || (result.status === 409 && row.version !== item.version)) },
          }),
          pending: state.pending.map((row) => {
            if (row.id === item.id) return { ...row, status: 'failed', reviewReason };
            if (isNursingHandover && row.handoverDraftId === item.id) {
              return { ...row, handoverDraftId: undefined, status: 'failed',
                reviewReason: 'La signature n’a pas été envoyée, car le brouillon a été refusé.' };
            }
            if (isWaitingRoomTransition && row.waitingRoomStartId === item.id) {
              return { ...row, status: 'failed', waitingRoomStartId: undefined,
                reviewReason: 'La prise en charge préalable a été refusée.' };
            }
            return row;
          }),
        });
        if (isAppointmentCheckIn || isAppointmentCancellation || isAppointmentReschedule) {
          const current = read();
          const history = store.readPatientHistory(current, item.patientId);
          if (history?.appointments) {
            history.appointments.rows = history.appointments.rows.map((row) => row.id === item.appointmentId && row.revision === item.revision
              ? { ...row, canCancelOffline: false, canCheckInOffline: false } : row);
            store.writePatientHistory(current, item.patientId, history);
          }
          try {
            const [endpoint, fields] = patientHistoryEndpoints.appointments;
            const refreshed = await downloadPatientSection(item.patientId, endpoint, fields);
            if (revision !== sessionRevision) return;
            const latest = read();
            if (refreshed && readPreparedPatient(latest, item.patientId)) {
              const otherSections = store.readPatientHistory(latest, item.patientId) ?? {};
              store.writePatientHistory(latest, item.patientId, { ...otherSections, appointments: refreshed });
            }
          } catch {
            // The old revision remains read-only until a fresh copy is available.
          }
        }

      } else {
        issue = 'Envoi en attente. Doclyn réessaiera automatiquement.';
        if (result.status === 401) return;
        if (result.status === 429 || result.status >= 500) {
          if (isMessage) {
            deferredMessageThreads.add(messageThread);
            continue;
          }
          if (isPatientDocument || item.kind === 'tasks' || isTaskUpdate || isCompletion) {
            deferOtherOperations = true;
            continue;
          }
        }
        break;
      }
    }
    return true;
  }

  function synchronize(refresh, retry) {
    if (busy) return busy;
    busy = send(refresh, retry).then((accountVerified) => {
      if (!accountVerified || !online || preparingPatientHistory || now() < nextHistoryRefresh) return;
      const state = read();
      if (!state?.automaticSetup || !(now() < state.verifiedUntil) || !state.patientIndex?.rows.length) return;
      nextHistoryRefresh = now() + historyRefreshInterval;
      const revision = sessionRevision;
      void preparePatientHistories({ offset: historyOffset, limit: 40 }).then(({ incomplete, nextOffset }) => {
        if (revision !== sessionRevision || nextHistoryRefresh === 0) return;
        historyOffset = nextOffset;
        historyNeedsRetry ||= incomplete > 0;
        if (nextOffset) {
          nextHistoryRefresh = now() + 15000;
        } else if (historyNeedsRetry) {
          nextHistoryRefresh = now() + 15 * 60 * 1000;
          historyNeedsRetry = false;
        }
      }).catch(() => {
        if (revision === sessionRevision && nextHistoryRefresh !== 0) nextHistoryRefresh = now() + 15 * 60 * 1000;
      });
    }).catch((failure) => {
      if (failure.status === 403) {
        lock();
        issue = 'L’accès hors connexion doit être vérifié auprès de l’hôpital.';
      } else {
        online = false;
        issue = 'Synchronisation indisponible. Doclyn réessaiera automatiquement.';
      }
    }).finally(() => { busy = undefined; });
    return busy;
  }

  return { saveTable, readTable, readEmbeddedTables, readEmbeddedTable, readLocalStock, readLocalWaitingRoom, hasLocalWaitingRoom, rememberWaitingRoom, readWaitingRoomOrigin, clearWaitingRoomOrigin, queueWaitingRoomStart, prepareWaitingRoomCall, queuePreparedWaitingRoomCall, readPreparedWaitingRoomCall, clearPreparedWaitingRoomCall, readWaitingRoomReview, dismissWaitingRoomReview, queueStockMovement, discardStockMovement, readLocalBloodRequests, queueBloodRequest, readLocalBloodReservations, saveBloodTransfusionDraft, queueBloodTransfusionConfirmation, readBloodTransfusionDraft, clearBloodTransfusionDraft, queueBloodReservation, queueBloodReservationCancellation, readBloodCancellationOperations, dismissBloodCancellationReview, readLocalPacsSignatures, readPacsSignatureOperations, readRejectedPacsReport, openPacsSignatureReview, clearRejectedPacsReport, queuePacsSignature, withdrawPacsSignature, readPortalTable, readPortalPatient, readLocalPatientDirectory, readLocalPatient, readLocalCashier, queueCashPayment, readLocalConsultationQueue, queueConsultationStart, readLocalPatientConsultations, readLocalPatientHistory, queueExamOperation, queueAppointmentChange, queueAppointmentCheckIn, queueWalkInArrival, discardWalkInArrival, readReceptionTicket, discardAppointmentChange, discardSpecialtyOperation, queueSpecialtyDocument, queueSpecialtySchedule, queueSpecialtyStep, queueSpecialtyStatus, queueSpecialtyCreate, queuePatientAdmission, queueAdmissionDischarge, queueLabCollection, queueLabResult, queueLabValidation, queueImagingValidation, queueImagingImage, queuePatientDocument, preparePatientHistories, readImagingAttachmentStatus, retryImagingAttachment, discardRejectedImagingAttachment, readExamImage, readInvoicePdf, readDocumentAttachment, saveDraft, readDraft, removeDraft, enqueueRegistration, enqueueBooking, bookFromOfflineWorkspace, requestServiceFromOfflineWorkspace, recoverBooking, registerFromOfflineWorkspace, readRegistrationDraft, recoverRegistration, enqueue, queueTaskUpdate, queueChannel, readPendingChannels, enqueueNursing, hasLocalNursingNotes, readNursingMedicationSchedule, readNursingMedicationScan, saveNursingMedicationScan, queueNursingMedicationConfirmation, dismissNursingMedicationReview, clearNursingMedicationScan, readNursingHandovers, queueNursingHandoverSignature, dismissNursingHandoverSignature, readNursingHandoverReviews, recoverNursingHandover, queueNursingHandover, readNursingTasks, queueNursingTask, readNursingTaskReviews, dismissNursingTaskReview, enqueueMessage, readPendingMessages, discardFailedMessage, markAlertRead, completeTask, readTaskCompletions, discardTaskCompletion, lock, snapshot, synchronize, close: store.close };
}
