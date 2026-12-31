import { createHash, randomUUID } from 'node:crypto';
import { createOfflineStore } from './offline-store.js';

const draftRetention = 7 * 24 * 60 * 60 * 1000;
const lease = 8 * 60 * 60 * 1000;
const api = '/api/proxy/api/v1';
const openTaskStatuses = ['PENDING', 'IN_PROGRESS', 'IN_REVIEW'];

const patientHistoryEndpoints = {
  appointments: ['/appointments', ['scheduledAt', 'practitionerName', 'reason', 'status']],
  consultations: ['/consultations', ['createdAt', 'practitionerName', 'chiefComplaint', 'assessment', 'plan', 'status']],
  prescriptions: ['/prescriptions', ['createdAt', 'prescriberName', 'status', 'items']],
  admissions: ['/admissions', ['admittedAt', 'dischargedAt', 'wardName', 'roomNumber', 'bedCode', 'status']],
  lab: ['/laboratory/orders', ['createdAt', 'tests', 'orderedByName', 'status', 'version', 'canStartOffline', 'canCollectOffline', 'canEnterOfflineResult', 'recordedTestCodes']],
  labResults: ['/laboratory/results', ['testCode', 'result', 'referenceRange', 'validatedAt', 'version', 'canValidateOffline']],
  imaging: ['/imaging/orders', ['createdAt', 'modality', 'bodyPart', 'orderedByName', 'report', 'status', 'hasExamImage', 'version', 'canStartOffline', 'canReportOffline', 'canAttachOfflineImage', 'canValidateOffline']],
  documents: ['/emr/documents', ['issuedAt', 'title', 'type', 'status']],
  specialties: ['/specialties/offline-history/:patientId', ['specialty', 'title', 'scheduledAt', 'status', 'updatedAt', 'canRecordStep', 'canChangeStatus']],
  billing: ['/billing/invoices', ['issuedAt', 'invoiceNumber', 'total', 'balanceDue', 'currency', 'status']],
};

const unavailableInvoiceStatuses = ['DRAFT', 'CANCELLED', 'VOID'];
const patientFileLimit = 12;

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
    const rows = new Map();
    let after;
    let truncated = false;
    const seenCursors = new Set();
    for (let page = 0; page < 25; page++) {
      const response = await request('/patients/offline-index' + (after ? `?after=${encodeURIComponent(after)}` : ''));
      if (response.status === 403) return null;
      if (!response.ok) throw new Error('Répertoire des patients indisponible.');
      const data = await response.json();
      if (!matches(owner, { id: data.ownerId, organizationId: data.organizationId })) return null;
      if (!Array.isArray(data.patients)) throw new Error('Répertoire des patients invalide.');
      for (const { id, name, medicalRecordNumber } of data.patients.slice(0, 200)) {
        rows.set(id, { id, name, medicalRecordNumber });
      }
      truncated = data.truncated === true;
      after = data.nextCursor;
      if (!after) break;
      if (typeof after !== 'string' || seenCursors.has(after)) throw new Error('Pagination du répertoire invalide.');
      seenCursors.add(after);
      truncated = true;
    }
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
    return { patients, supportsVitals: data.supportsVitals === true, verifiedUntil: now() + lease };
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
    for (let page = 1; page <= 30; page++) {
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
      if (!items.length || (Number.isFinite(pages) ? page >= pages : items.length < 100)) break;
      if (!added || page === 30) { partial = true; break; }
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
      store.removePatientFile(owner, key);
      return;
    }
    if (metadata.status === 429 || metadata.status >= 500) throw new Error('Métadonnées du fichier temporairement indisponibles.');
    if (!metadata.ok) return;
    const { file, url } = await metadata.json();
    if (file?.id !== document.fileId || file.patientId !== patientId || file.organizationId !== owner.organizationId
      || file.contentType !== document.contentType || !documentAttachmentTypes.has(file.contentType) || Number(file.size) > 8000000 || typeof url !== 'string') {
      store.removePatientFile(owner, key);
      return;
    }
    const delivery = new URL(url);
    if (delivery.origin !== 'https://res.cloudinary.com' || delivery.username || delivery.password
      || !/^\/[^/]+\/raw\/upload\//.test(delivery.pathname) || revision !== sessionRevision) return;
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
      store.removePatientFile(owner, fileKey);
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
    if (valid && revision === sessionRevision) {
      const time = now();
      store.writePatientFile(owner, patientId, fileKey, { type, data: bytes.toString('base64') }, time, time + lease);
    }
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
      if (!index || revision !== sessionRevision) throw new Error('Le répertoire patients n’est pas accessible.');
      const current = read();
      if (!current || !matches(current, user)) throw new Error('La session Doclyn a changé.');
      write({ ...current, verifiedUntil: now() + lease, patientIndex: index });
      let patients = 0;
      let sections = 0;
      let incomplete = 0;
      const queue = index.rows.slice(offset, limit === undefined ? undefined : offset + limit);
      const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let item = queue.shift(); item && revision === sessionRevision; item = queue.shift()) {
          const history = {};
          for (const [section, [endpoint, fields]] of Object.entries(patientHistoryEndpoints)) {
            if (revision !== sessionRevision) return;
            try {
              const copy = await downloadPatientSection(item.id, endpoint, fields);
              if (copy) {
                history[section] = copy;
                sections++;
                if (copy.partial) incomplete++;
              }
            } catch {
              incomplete++;
            }
          }
          if (revision !== sessionRevision) return;
          store.writePatientHistory(state, item.id, history);
          const imaging = history.imaging?.rows ?? [];
          for (const order of imaging) {
            if (order.hasExamImage === false) store.removePatientFile(state, order.id);
          }
          const imagingWithFiles = imaging.filter(({ hasExamImage }) => hasExamImage === true);
          for (const order of imagingWithFiles.slice(0, patientFileLimit)) {
            if (revision !== sessionRevision) return;
            try { await prepareExamImage(state, item.id, order, revision); } catch { incomplete++; }
          }
          const issuedInvoices = history.billing?.rows.filter(({ status }) => !unavailableInvoiceStatuses.includes(status)) ?? [];
          for (const invoice of issuedInvoices.slice(0, patientFileLimit)) {
            if (revision !== sessionRevision) return;
            try { await prepareInvoicePdf(state, item.id, invoice, revision); } catch { incomplete++; }
          }
          for (const document of history.documents?.rows.filter(({ fileId }) => fileId).slice(0, patientFileLimit) ?? []) {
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

  function queuePatientDocument(patientId, title, documentType, data) {
    const state = read();
    const documents = readPreparedPatient(state, patientId)?.history.documents;
    if (documents?.canAttachOffline !== true || typeof title !== 'string' || !title.trim() || title.trim().length > 180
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

  function queueImagingImage(patientId, orderId, data) {
    const state = read();
    const order = readPreparedPatient(state, patientId)?.history.imaging?.rows.find(({ id }) => id === orderId);
    if (order?.canAttachOfflineImage !== true || order.hasExamImage || order.status !== 'IN_PROGRESS'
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

  function queueSpecialtyCreate(patientId, input) {
    const state = read();
    const copy = readPreparedPatient(state, patientId)?.history.specialties;
    const { specialty, title, scheduledAt, dialysisMachineId, plannedMinutes } = input ?? {};
    const dialysis = specialty === 'dialysis';
    if (dialysis && (!copy?.dialysisMachines?.some(({ id }) => id === dialysisMachineId)
      || !Number.isSafeInteger(plannedMinutes) || plannedMinutes < 1 || plannedMinutes > 1440)) {
      throw new Error('Choisissez la machine et la durée de la séance.');
    }
    if (dialysis && state?.pending.some((item) => item.kind === 'specialty-create' && item.status === 'pending'
      && item.dialysisMachineId === dialysisMachineId
      && Date.parse(item.scheduledAt) < Date.parse(scheduledAt) + plannedMinutes * 60000
      && Date.parse(scheduledAt) < Date.parse(item.scheduledAt) + item.plannedMinutes * 60000)) {
      throw new Error('Ce poste a déjà une demande sur cette machine au même créneau.');
    }
    if (!copy?.creatable?.includes(specialty) || typeof title !== 'string' || !title.trim() || title.length > 200
      || typeof scheduledAt !== 'string' || !Number.isFinite(Date.parse(scheduledAt)) || Date.parse(scheduledAt) <= now()
      || state.pending.length >= 200 || state.pending.some((item) => item.kind === 'specialty-create'
        && item.patientId === patientId && item.specialty === specialty && item.scheduledAt === scheduledAt)) {
      throw new Error('Impossible de planifier ce suivi depuis la copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'specialty-create', status: 'pending', patientId, specialty, title: title.trim(), scheduledAt, ...(dialysis && { dialysisMachineId, plannedMinutes }),
    }] });
    return true;
  }

  function queueSpecialtyStatus(patientId, encounterId, status) {
    const state = read();
    const encounter = readPreparedPatient(state, patientId)?.history.specialties?.rows.find(({ id }) => id === encounterId);
    const eligible = status === 'IN_PROGRESS' ? encounter?.status === 'SCHEDULED'
      : status === 'COMPLETED' && encounter?.status === 'IN_PROGRESS' && encounter.steps?.length && encounter.steps.every(({ entry }) => entry);
    if (!eligible || !encounter.canChangeStatus || !Number.isFinite(Date.parse(encounter.updatedAt))
      || !/^[a-f0-9-]{36}$/i.test(encounterId) || !/^[a-z0-9-]+$/.test(encounter.specialty)
      || state.pending.length >= 200 || state.pending.some((item) =>
        ['specialty-status', 'specialty-step'].includes(item.kind) && item.encounterId === encounterId)) {
      throw new Error('Impossible de modifier le statut de ce suivi depuis sa copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'specialty-status', status: 'pending', patientId, encounterId, specialty: encounter.specialty,
      nextStatus: status, expectedUpdatedAt: encounter.updatedAt,
    }] });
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
    const admissionView = {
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
      if (history.specialties) {
        const pending = state.pending.filter((item) => item.kind === 'specialty-step' && item.patientId === patientId);
        const statuses = state.pending.filter((item) => item.kind === 'specialty-status' && item.patientId === patientId);
        const pendingCreates = state.pending.filter((item) => item.kind === 'specialty-create' && item.patientId === patientId)
          .map(({ id, specialty, title, scheduledAt, status }) => ({ id, specialty, title, scheduledAt, status }));
        history.specialties = { ...history.specialties, pendingCreates, rows: history.specialties.rows.map((row) => ({
          ...row, pendingStatus: statuses.find(({ encounterId }) => encounterId === row.id)?.status, pendingSteps: pending.filter(({ encounterId }) => encounterId === row.id)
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
      .map(({ id, studyId, version, patientName, requestNumber, status, finalReport }) =>
        ({ id, studyId, version, patientName, requestNumber, status, finalReport }));
    const copy = now() < snapshot?.verifiedUntil ? {
      ...snapshot, rows: snapshot.rows.filter((row) => !pending.some((item) => item.studyId === row.id && (item.status === 'pending' || item.version === row.version))),
    } : null;
    return copy || pending.length ? { copy, pending } : null;
  }

  function queuePacsSignature(studyId, finalReport, version) {
    const state = read();
    const study = readLocalPacsSignatures()?.copy?.rows.find(({ id }) => id === studyId);
    if (!study || version !== study.version || state.pending.length >= 200
      || typeof finalReport !== 'string' || !finalReport.trim() || finalReport.length > 50000) {
      throw new Error('Le compte rendu a changé ou n’est plus disponible dans la copie locale.');
    }
    write({ ...state, pending: [...state.pending, {
      id: randomUUID(), kind: 'pacs-signature', status: 'pending', studyId, version: study.version,
      patientName: study.patientName, requestNumber: study.requestNumber, finalReport: finalReport.trim(),
    }] });
    return readLocalPacsSignatures();
  }

  async function downloadBloodReservations(owner) {
    const response = await request('/blood-bank/transfusions/offline-reservations');
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('La liste des réservations est indisponible.');
    const payload = await response.json();
    if (!matches(owner, { id: payload.ownerId, organizationId: payload.organizationId })
      || !Array.isArray(payload.rows)) return null;
    return { rows: payload.rows, truncated: payload.truncated === true, savedAt: now(), verifiedUntil: now() + lease };
  }

  function readLocalBloodReservations() {
    const state = read();
    if (!state || now() >= state.verifiedUntil) return null;
    const pending = state.pending.filter(({ kind }) => kind === 'blood-reservation')
      .map(({ id, bloodProductId, patientName, bagNumber, status }) => ({ id, bloodProductId, patientName, bagNumber, status }));
    const snapshot = state.bloodReservations;
    const copy = now() < snapshot?.verifiedUntil ? { ...snapshot, rows: snapshot.rows.map((row) => ({
      ...row, bags: row.bags.filter((bag) => Date.parse(bag.expiresAt) > now()
        && !pending.some((item) => item.bloodProductId === bag.id)),
    })).filter((row) => row.bags.length) } : null;
    return copy || pending.length ? { copy, pending } : null;
  }

  function queueBloodReservation(bloodRequestId, bloodProductId) {
    const state = read();
    const row = readLocalBloodReservations()?.copy?.rows.find(({ id }) => id === bloodRequestId);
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
      tasksEnabled: available && state.tasksEnabled !== false,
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
        truncated: calendar?.truncated === true, cached: Boolean(calendar),
      } : null,
      tasks: available ? state.tasks.map(({ id, title, scheduledAt, status, revision }) => ({
        id, title, scheduledAt, status, completion: completionStatus.get(id),
        canComplete: Boolean(revision && openTaskStatuses.includes(status) && !completionStatus.has(id)),
      })) : [],
      missingTaskCompletions: available ? completions.filter(({ taskId }) =>
        !state.tasks.some(({ id }) => id === taskId)).map(({ taskId, status }) => ({ taskId, status })) : [],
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
    if (state) write({ ...state, verifiedUntil: 0, registrationVerifiedUntil: 0, registrationReceipts: [], bookingReceipts: [], bookingOptions: null, admissionOptions: null, stockSnapshot: null, bloodRequests: null, bloodReservations: null, pacsSignatures: null, pharmacyHandovers: null, serviceCatalog: null, serviceRequestReceipts: [], tables: [], patientIndex: null, patientSummary: null, patientStays: null, cashierSnapshot: null, cashPaymentReceipts: [], consultationQueue: null, nursingIndex: null, calendarIndex: null, contactsIndex: null, channelsIndex: null, messageHistory: null, channelHistory: null, alertsIndex: null });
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
      || (input?.assigneeId && input.assigneeId !== state.ownerId)) {
      throw new Error('Vérifiez les informations. Une tâche créée hors connexion doit être attribuée à votre compte.');
    }
    if (kind !== 'calendar' && state.tasksEnabled === false) throw new Error('Les tâches hors ligne sont indisponibles pour ce compte.');
    if (kind === 'calendar' && (!state.calendarEnabled || !state.calendarIndex || now() >= state.calendarIndex.verifiedUntil)) {
      throw new Error('Reconnectez-vous à Doclyn pour réactiver le calendrier hors ligne.');
    }
    if (state.pending.length >= 200) throw new Error('Synchronisez les éléments en attente avant d’en ajouter.');
    write({ ...state, pending: [...state.pending, { id: randomUUID(), kind, title, scheduledAt, description, priority, initialStatus, status: 'pending' }] });
    return snapshot();
  }

  function completeTask(taskId, ownerId, expectedRevision) {
    const state = read();
    if (!state || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    const task = state.tasks.find(({ id }) => id === taskId);
    if (!task?.revision || !openTaskStatuses.includes(task.status)
      || (ownerId !== undefined && (ownerId !== state.ownerId || task.revision !== expectedRevision))
      || state.pending.some((item) => item.kind === 'task-completion' && item.taskId === taskId)) {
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
    return state.pending.filter(({ kind }) => kind === 'task-completion').map(({ taskId, status }) => ({
      taskId, status, title: state.tasks.find(({ id }) => id === taskId)?.title,
    }));
  }

  function discardTaskCompletion(taskId, ownerId) {
    const state = read();
    if (!state || (ownerId !== undefined && ownerId !== state.ownerId) || now() >= state.verifiedUntil) throw new Error('Reconnectez-vous à Doclyn.');
    write({ ...state, pending: state.pending.filter((item) =>
      !(item.kind === 'task-completion' && item.taskId === taskId && item.status === 'failed')) });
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
    if (!secureStorageAvailable()) return;
    const revision = sessionRevision;
    const { user, status } = await account(refresh);
    if (revision !== sessionRevision) return;
    online = status < 500;
    let initial = read();
    if (!user?.id || !user.organizationId) {
      if (initial?.verifiedUntil && (status === 403 || status === 401 && refresh)) lock();
      issue = 'Connectez-vous pour préparer les données de ce poste.';
      return;
    }
    const sameAccount = initial && matches(initial, user);
    if (initial && !sameAccount) {
      if (initial.verifiedUntil) lock();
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

    let supportsVitals = initial.nursingIndex?.supportsVitals === true;
    if (retry || now() >= nextDirectoryRefresh) {
      const serverTasks = await tasks().catch((failure) => {
        if (failure.status === 403) return null;
        throw failure;
      });
      if (revision !== sessionRevision) return;
      const verified = read();
      write({ ...verified, tasks: serverTasks ?? [], tasksEnabled: serverTasks !== null,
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
        write({ ...read(), bloodReservations });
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
          write({ ...state, patientIndex: index });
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
      const isCashPayment = item.kind === 'cash-payment';
      const isConsultationStart = item.kind === 'consultation-start';
      const isLabValidation = item.kind === 'lab-validation';
      const isPacsSignature = item.kind === 'pacs-signature';
      const isBloodReservation = item.kind === 'blood-reservation';
      const isBloodRequest = item.kind === 'blood-request';
      const isSpecialtyCreate = item.kind === 'specialty-create';
      const isSpecialtyStatus = item.kind === 'specialty-status';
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
      const withVitals = isNote && Object.keys(item.vitals ?? {}).length > 0;
      if (withVitals && !supportsVitals) {
        issue = 'Des constantes restent en attente. Doclyn réessaiera automatiquement.';
        continue;
      }
      const path = isConsultationStart ? `/consultations/from-service-request/${encodeURIComponent(item.chargeId)}`
        : isLabValidation ? `/laboratory/results/${encodeURIComponent(item.resultId)}/validate`
        : isPacsSignature ? `/diagnostics/imaging-studies/${encodeURIComponent(item.studyId)}/sign`
        : isBloodReservation ? '/blood-bank/transfusions'
        : isBloodRequest ? '/blood-bank/requests'
        : isSpecialtyCreate ? `/specialties/${encodeURIComponent(item.specialty)}/encounters`
        : isSpecialtyStatus ? `/specialties/${encodeURIComponent(item.specialty)}/encounters/${encodeURIComponent(item.encounterId)}`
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
      const result = await request(path, imageForm ?? {
        offlineId: item.id, offlineOwnerId: initial.ownerId, offlineOrganizationId: initial.organizationId,
        ...(isPacsSignature ? { finalReport: item.finalReport, version: item.version } : isBloodReservation ? { bloodRequestId: item.bloodRequestId, bloodProductId: item.bloodProductId } : isBloodRequest ? { paidChargeId: item.chargeId, bloodGroup: item.bloodGroup, componentType: item.componentType, indication: item.indication, emergency: item.emergency } : isSpecialtyCreate ? { patientId: item.patientId, title: item.title, scheduledAt: item.scheduledAt, dialysisMachineId: item.dialysisMachineId, plannedMinutes: item.plannedMinutes } : isSpecialtyStatus ? { status: item.nextStatus, expectedUpdatedAt: item.expectedUpdatedAt } : isSpecialtyStep ? { note: item.note, updateId: item.updateId } : isPharmacyHandover ? { version: item.version } : isStockMovement ? { stockItemId: item.stockItemId, type: item.type, quantity: item.quantity, reference: item.reference, version: item.version } : isPatientAdmission ? { patientId: item.patientId, bedId: item.bedId, attendingPractitionerId: item.practitionerId, admissionReason: item.reason } : isAdmissionDischarge ? { ...item.discharge, expectedUpdatedAt: item.expectedUpdatedAt } : isLabCollection ? { version: item.version, sampleType: item.sampleType, collectedAt: item.collectedAt, barcode: item.barcode } : isLabValidation ? { version: item.version } : isLabResult ? { version: item.version, testCode: item.testCode, result: item.result, referenceRange: item.referenceRange } : examSection ? { version: item.version, ...(isImagingReport && { report: item.report }) } : isConsultationStart ? { clinicalNotes: item.clinicalNotes, exams: item.exams } : isCashPayment ? item.payment : isServiceRequest ? item.serviceRequest : isBooking ? item.booking : isRegistration ? { patient: item.patient } : isAlertRead ? {} : isNote ? { patientId: item.patientId, admissionId: item.admissionId ?? null, note: item.note, recordedAt: item.recordedAt, ...(withVitals && { vitals: item.vitals }) } : isMessage ? { ...(item.recipientId && { recipientId: item.recipientId }), body: item.body } : isCompletion ? { revision: item.revision } : { title: item.title, ...(item.scheduledAt && { scheduledAt: item.scheduledAt }), description: item.description, priority: item.priority, status: item.initialStatus }),
      }, isPacsSignature || examSection || isLabValidation || isImagingImage || isAdmissionDischarge || isPharmacyHandover || isSpecialtyStep || isSpecialtyStatus ? 'PATCH' : 'POST');
      const acknowledgement = result.ok ? await result.json() : null;
      const validDocument = !isPatientDocument || (typeof acknowledgement?.documentId === 'string' && /^[a-f0-9-]{36}$/i.test(acknowledgement.documentId));
      const saved = validDocument && (!isPacsSignature || acknowledgement?.studyId === item.studyId) && acknowledgement?.id === (isAlertRead ? item.alertId : isCompletion ? item.taskId : item.id);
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
        if (isBloodReservation) {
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
              canRecordStep: acknowledgement.status === 'IN_PROGRESS', canChangeStatus: acknowledgement.status === 'IN_PROGRESS',
            });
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
        const serverRow = { id: item.id, title: item.title, status: item.initialStatus ?? 'PENDING', scheduledAt: item.scheduledAt };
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
      } else if ([400, 403, 409, 422].includes(result.status) || ((isCompletion || isMessage || isCashPayment || isConsultationStart || examSection || isBloodRequest || isBloodReservation || isPacsSignature || isSpecialtyCreate || isSpecialtyStatus || isSpecialtyStep || isPharmacyHandover || isStockMovement || isPatientAdmission || isAdmissionDischarge || isLabCollection || isLabResult || isLabValidation || isImagingImage || isPatientDocument) && result.status === 404)) {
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
        const reviewReason = isPharmacyHandover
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
        if (isPacsSignature) nextDirectoryRefresh = 0;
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
    if (busy) return busy;
    busy = send(refresh, retry).then(() => {
      if (!online || preparingPatientHistory || now() < nextHistoryRefresh) return;
      const state = read();
      if (issue || !state?.automaticSetup || !(now() < state.verifiedUntil) || !state.patientIndex?.rows.length) return;
      nextHistoryRefresh = now() + 4 * 60 * 60 * 1000;
      const revision = sessionRevision;
      void preparePatientHistories({ offset: historyOffset, limit: 40 }).then(({ incomplete, nextOffset }) => {
        if (revision !== sessionRevision) return;
        historyOffset = nextOffset;
        historyNeedsRetry ||= incomplete > 0;
        if (nextOffset) {
          nextHistoryRefresh = now() + 15000;
        } else if (historyNeedsRetry) {
          nextHistoryRefresh = now() + 15 * 60 * 1000;
          historyNeedsRetry = false;
        }
      }).catch(() => {
        if (revision === sessionRevision) nextHistoryRefresh = now() + 15 * 60 * 1000;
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

  return { saveTable, readTable, readEmbeddedTables, readEmbeddedTable, readLocalStock, queueStockMovement, readLocalBloodRequests, queueBloodRequest, readLocalBloodReservations, queueBloodReservation, readLocalPacsSignatures, queuePacsSignature, readPortalTable, readPortalPatient, readLocalPatientDirectory, readLocalPatient, readLocalCashier, queueCashPayment, readLocalConsultationQueue, queueConsultationStart, readLocalPatientConsultations, readLocalPatientHistory, queueExamOperation, queueSpecialtyStep, queueSpecialtyStatus, queueSpecialtyCreate, queuePatientAdmission, queueAdmissionDischarge, queueLabCollection, queueLabResult, queueLabValidation, queueImagingValidation, queueImagingImage, queuePatientDocument, preparePatientHistories, readExamImage, readInvoicePdf, readDocumentAttachment, saveDraft, readDraft, removeDraft, enqueueRegistration, enqueueBooking, bookFromOfflineWorkspace, requestServiceFromOfflineWorkspace, recoverBooking, registerFromOfflineWorkspace, readRegistrationDraft, recoverRegistration, enqueue, enqueueNursing, enqueueMessage, readPendingMessages, discardFailedMessage, markAlertRead, completeTask, readTaskCompletions, discardTaskCompletion, lock, snapshot, synchronize, close: store.close };
}
