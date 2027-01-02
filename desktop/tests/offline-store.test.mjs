import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { after } from 'node:test';
import { createOfflineStore } from '../src/offline-store.js';
import { createOfflineTasks } from '../src/offline-tasks.js';
import { receptionTicketHtml } from '../src/reception-ticket.js';
import { createHash } from 'node:crypto';

const fixtureDirectories = [];
after(() => {
  for (const directory of fixtureDirectories) {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'doclyn-sqlite-'));
  fixtureDirectories.push(directory);
  const options = {
    legacyFile: join(directory, 'offline-tasks.enc'),
    databaseFile: join(directory, 'doclyn-offline.sqlite'),
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(Buffer.from(value).toString('base64')),
      decryptString: (value) => Buffer.from(value.toString(), 'base64').toString(),
    },
  };
  return options;
}

const oldState = {
  ownerId: 'staff', organizationId: 'hospital', tasks: [{ id: 'remote', title: 'Tâche serveur' }],
  pending: [{ id: 'queued', kind: 'message', body: 'Message fictif protégé' }],
  drafts: [{ id: 'draft', fields: { firstName: 'Patient fictif' } }],
  tables: [{ key: 'patients:patients', rows: [['Copie fictive']] }],
};

test('migre les données existantes une seule fois et conserve les saisies', (t) => {
  const options = fixture();
  writeFileSync(options.legacyFile, options.safeStorage.encryptString(JSON.stringify(oldState)));
  const legacy = readFileSync(options.legacyFile);

  const store = createOfflineStore(options);
  assert.deepEqual(store.read(), oldState);
  store.write({ ...store.read(), pending: [] });
  store.close();

  const restarted = createOfflineStore(options);
  assert.deepEqual(restarted.read(), { ...oldState, pending: [] });
  restarted.close();
  assert.deepEqual(readFileSync(options.legacyFile), legacy);

  const db = new DatabaseSync(options.databaseFile, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS count FROM local_drafts').get().count, 1);
  assert.equal(db.prepare('SELECT count(*) AS count FROM local_tables').get().count, 1);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
  assert.ok(!readFileSync(options.databaseFile).includes('Patient fictif'));
});

test('migre les pièces existantes et isole une même référence entre dossiers', (t) => {
  const options = fixture();
  const file = { type: 'application/pdf', data: 'JVBERi0=' };
  const legacy = new DatabaseSync(options.databaseFile);
  legacy.exec(`CREATE TABLE local_patient_files (
    owner_id TEXT NOT NULL, organization_id TEXT NOT NULL, patient_id TEXT NOT NULL, order_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, payload BLOB NOT NULL,
    PRIMARY KEY (owner_id, organization_id, order_id)
  ) STRICT;
  PRAGMA user_version = 5;`);
  legacy.prepare('INSERT INTO local_patient_files VALUES (?,?,?,?,?,?,?)')
    .run('staff', 'hospital', 'first', 'document:shared', 2000, 1000, options.safeStorage.encryptString(JSON.stringify(file)));
  legacy.close();

  const store = createOfflineStore(options);
  try {
    assert.deepEqual(store.readPatientFile(oldState, 'first', 'document:shared', 1500), file);
    store.writePatientFile(oldState, 'second', 'document:shared', file, 1500, 2000);
    assert.deepEqual(store.readPatientFile(oldState, 'second', 'document:shared', 1500), file);
    store.removePatientFile(oldState, 'second', 'document:shared');
    assert.equal(store.readPatientFile(oldState, 'second', 'document:shared', 1500), null);
    assert.deepEqual(store.readPatientFile(oldState, 'first', 'document:shared', 1500), file);
  } finally {
    store.close();
  }
});

test('conserve plus de 64 Mo de pièces encore autorisées dans SQLite', (t) => {
  const options = fixture();
  const file = { type: 'application/pdf', data: 'A'.repeat(7_000_000) };
  const store = createOfflineStore(options);
  try {
    for (let index = 0; index < 7; index++) {
      store.writePatientFile(oldState, 'patient', `invoice:${index}`, file, 1000 + index, 2000);
    }
  } finally {
    store.close();
  }
  const restarted = createOfflineStore(options);
  try {
    assert.equal(restarted.listPatientFileKeys(oldState, 'patient', 1500).length, 7);
    assert.deepEqual(restarted.readPatientFile(oldState, 'patient', 'invoice:0', 1500), file);
    assert.deepEqual(restarted.listPatientFileKeys(oldState, 'patient', 2000), []);
  } finally {
    restarted.close();
  }
});

test('annule un import incomplet et permet une reprise ultérieure', (t) => {
  const options = fixture();
  writeFileSync(options.legacyFile, options.safeStorage.encryptString(JSON.stringify(oldState)));
  const encrypt = options.safeStorage.encryptString;
  options.safeStorage.encryptString = (value) => {
    if (value.includes('Patient fictif')) throw new Error('Erreur simulée pendant la migration');
    return encrypt(value);
  };
  const broken = createOfflineStore(options);
  assert.throws(() => broken.read(), /SQLite protégé/);
  broken.close();

  options.safeStorage.encryptString = encrypt;
  const restored = createOfflineStore(options);
  assert.deepEqual(restored.read(), oldState);
  restored.close();
});

test('protège l’état précédent lorsqu’une écriture locale échoue', (t) => {
  const options = fixture();
  const store = createOfflineStore(options);
  assert.equal(store.read(), null);
  store.write(oldState);
  const encrypt = options.safeStorage.encryptString;
  options.safeStorage.encryptString = (value) => {
    if (value.includes('échec simulé')) throw new Error('Clé indisponible');
    return encrypt(value);
  };
  assert.throws(() => store.write({ ...oldState, pending: [{ id: 'new', body: 'échec simulé' }] }), /Clé indisponible/);
  assert.deepEqual(store.read(), oldState);
  store.close();
});

test('ne crée aucune copie locale lorsque le stockage système n’est pas disponible', (t) => {
  const options = fixture();
  options.safeStorage.isEncryptionAvailable = () => false;
  const store = createOfflineStore(options);
  assert.equal(store.read(), null);
  assert.throws(() => store.write(oldState), /stockage protégé/);
  assert.throws(() => readFileSync(options.databaseFile), { code: 'ENOENT' });
  store.close();
});

test('met à niveau SQLite v1 sans perdre les opérations et sépare les lignes des répertoires', (t) => {
  const options = fixture();
  const state = { ...oldState, patientIndex: {
    rows: [{ id: 'p1', name: 'Patient fictif', medicalRecordNumber: 'DOSSIER-TEST' }],
    verifiedUntil: 1000,
  } };
  const v1 = new DatabaseSync(options.databaseFile);
  v1.exec('CREATE TABLE local_snapshots(key TEXT PRIMARY KEY,payload BLOB NOT NULL); PRAGMA user_version=1');
  for (const [key, table] of Object.entries({ pending: 'local_outbox', drafts: 'local_drafts', tables: 'local_tables' })) {
    v1.exec(`CREATE TABLE ${table}(position INTEGER PRIMARY KEY,payload BLOB NOT NULL)`);
    for (const [index, item] of state[key].entries()) {
      v1.prepare(`INSERT INTO ${table} VALUES (?,?)`).run(index, options.safeStorage.encryptString(JSON.stringify(item)));
    }
  }
  for (const key of ['ownerId', 'organizationId', 'tasks', 'patientIndex']) {
    v1.prepare('INSERT INTO local_snapshots VALUES (?,?)').run(key, options.safeStorage.encryptString(JSON.stringify(state[key])));
  }
  v1.close();

  const store = createOfflineStore(options);
  assert.deepEqual(store.read(), state);
  const v2 = new DatabaseSync(options.databaseFile, { readOnly: true });
  assert.equal(v2.prepare('PRAGMA user_version').get().user_version, 6);
  assert.equal(v2.prepare("SELECT count(*) AS count FROM local_replica_rows WHERE dataset='patientIndex'").get().count, 1);
  store.write({ ...state, patientIndex: null });
  assert.equal(v2.prepare("SELECT count(*) AS count FROM local_replica_rows WHERE dataset='patientIndex'").get().count, 0);
  assert.deepEqual(store.read().pending, state.pending);
  v2.close();
  store.close();
});

test('ne rechiffre que les lignes modifiées et charge une liste par sa clé', (t) => {
  const options = fixture();
  const state = {
    ...oldState, tablesEnabled: true, verifiedUntil: 2000,
    tables: [{ ...oldState.tables[0], savedAt: 1000 }],
    patientIndex: { rows: [{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Nora' }], verifiedUntil: 2000 },
  };
  const store = createOfflineStore(options);
  store.write(state);
  assert.deepEqual(store.readDownloadedTable('patients:patients', 1500, 800), state.tables[0]);
  assert.equal(store.readDownloadedTable('patients:patients', 1500, 400), null);
  assert.equal(store.readDownloadedTable('patients:patients', 2000, 1500), null);
  assert.equal(store.readDownloadedTable('missing', 1500, 800), null);
  const encrypted = [];
  const encrypt = options.safeStorage.encryptString;
  options.safeStorage.encryptString = (value) => { encrypted.push(value); return encrypt(value); };
  const updated = { ...state, patientIndex: {
    ...state.patientIndex, rows: [state.patientIndex.rows[0], { id: 'p2', name: 'Noémie' }],
  } };
  store.write(updated);
  assert.deepEqual(encrypted, [JSON.stringify({ id: 'p2', name: 'Noémie' })]);
  assert.deepEqual(store.read(), updated);
  store.close();
});


test('limite la lecture depuis un module au compte, aux filtres et à la durée autorisés', (t) => {
  const options = fixture();
  const key = 'patients:patients';
  const filters = ['', '', '', ''];
  const fingerprint = createHash('sha256').update(JSON.stringify([50, []])).digest('hex');
  const listKey = `${key}:${fingerprint}`;
  const table = { key: `${listKey}:1`, listKey, page: 1, savedAt: 1000, rows: [['Dossier fictif']] };
  const store = createOfflineStore(options);
  store.write({ ...oldState, tablesEnabled: true, verifiedUntil: 2000, tables: [table] });
  store.close();

  let now = 1500;
  const offline = createOfflineTasks({ ...options, file: options.legacyFile, now: () => now });
  t.after(() => offline.close());
  const request = { userId: 'staff', key, pageSize: 50, filters };
  assert.deepEqual(offline.readPortalTable(request), [table]);
  assert.equal(offline.readEmbeddedTables()[0].key, table.key);
  assert.deepEqual(offline.readEmbeddedTable(table.key), table);
  assert.deepEqual(offline.readPortalTable({ ...request, userId: 'other' }), []);
  assert.deepEqual(offline.readPortalTable({ ...request, key: 'billing:invoices' }), []);
  assert.deepEqual(offline.readPortalTable({ ...request, filters: ['filtre', '', '', ''] }), []);
  now = 2000;
  assert.deepEqual(offline.readPortalTable(request), []);
});

test('charge uniquement le dossier local du patient affecté pendant la période autorisée', (t) => {
  const options = fixture();
  const identity = { id: 'p1', name: 'Patient fictif' };
  const clinical = { id: 'p1', bloodGroup: 'A+' };
  const summary = { ...clinical, latestVitals: { recordedAt: '2026-12-29T08:00:00Z', measurements: { heartRate: '78' } } };
  const stay = { patientId: 'p1', bedCode: 'A1' };
  const scope = 'patient-consultations:p1:' + createHash('sha256').update(JSON.stringify([100, []])).digest('hex');
  const consultations = { key: `${scope}:1`, listKey: scope, savedAt: 1000, rows: [['2026-12-29', 'Dr fictif', 'OPEN']] };
  const store = createOfflineStore(options);
  const state = {
    ...oldState, verifiedUntil: 2000, tablesEnabled: true, tables: [consultations],
    patientIndexEnabled: true, patientIndex: { rows: [identity], verifiedUntil: 1900 },
    patientSummaryEnabled: true, patientSummary: { rows: [summary], verifiedUntil: 1700, vitalsIncluded: true },
    patientStaysEnabled: true, patientStays: { rows: [stay, { patientId: 'p2' }], generatedAt: '2026-12-29T08:00:00Z', verifiedUntil: 1800 },
  };
  store.write(state);
  store.close();
  let now = 1500;
  const offline = createOfflineTasks({ ...options, file: options.legacyFile, now: () => now });
  t.after(() => offline.close());
  assert.deepEqual(offline.readPortalPatient('staff', 'p1'), { identity, summary, generatedAt: undefined, stays: [stay], staysGeneratedAt: state.patientStays.generatedAt, consultations, history: {} });
  assert.equal(offline.readPortalPatient('staff', 'p2'), null);
  assert.deepEqual(offline.readLocalPatientConsultations('p1'), consultations);
  assert.deepEqual(offline.readEmbeddedTables(), []);
  assert.equal(offline.readEmbeddedTable(consultations.key), null);
  assert.equal(offline.readLocalPatientConsultations('p2'), null);
  assert.equal(offline.readPortalPatient('other', 'p1'), null);
  const updatedStore = createOfflineStore(options);
  updatedStore.write({ ...state, patientSummary: { ...state.patientSummary, vitalsIncluded: false } });
  updatedStore.close();
  assert.deepEqual(offline.readPortalPatient('staff', 'p1').summary, clinical);
  now = 1700;
  assert.equal(offline.readPortalPatient('staff', 'p1').summary, null);
  now = 1900;
  assert.equal(offline.readPortalPatient('staff', 'p1'), null);
});

test('prépare automatiquement les dossiers jamais ouverts et les relit dans SQLite après redémarrage hors connexion', async (t) => {
  const options = fixture();
  const seenPatients = new Set();
  const examId = 'e004e142-e4bc-4512-b174-fe89be636c46';
  const priorExamIds = Array.from({ length: 12 }, (_, index) =>
    `e004e142-e4bc-4512-b174-${String(index).padStart(12, '0')}`);
  const image = Buffer.from('89504e470d0a1a0a00000000', 'hex');
  const invoiceId = 'c446577e-96fb-4bbc-9f5b-195101c58dea';
  const pdf = Buffer.from('%PDF-1.7\n', 'ascii');
  const documentId = 'd26c3f51-fa07-4b0f-b7b1-4af12569f7e6';
  const documentFileId = 'e0defa76-7df3-41b9-9f2e-75ba4765fa00';
  const deliveryUrl = 'https://res.cloudinary.com/demo/raw/upload/document.pdf';
  let documentDownloads = 0;
  let documentMetadataChecks = 0;
  let patientPdfSubmission;
  let patientDicomSubmission;
  const dicomSubmissionIds = [];
  const newDicomId = 'd3e8e23f-2b1a-466c-a1ee-b5340c6a3eda';
  const newDocumentId = '119e07f8-ec65-4d95-b075-5bccc32afd89';
  let invoiceDownloads = 0;
  let imagingSubmission;
  let reportSubmission;
  let imageSubmission;
  const imageSubmissionIds = [];
  let dischargeSubmission;
  let admissionSubmission;
  const newAdmissionId = 'bf40a743-9c66-4a33-8904-3c26ff560793';
  const availableBed = '5ee8b1ac-a4fe-42b8-a083-44c6c317a9c5';
  const practitioner = '2fbc3a36-f22b-4fa7-8893-7301304b8f8f';
  const admissionId = '4093774b-27b9-491c-8656-a8c64bcdae58';
  const admissionUpdatedAt = '2026-12-30T12:00:00Z';
  const reportOrderId = 'c7354e21-7fcc-4dc9-9964-b72486f617f9';
  let labSubmission;
  let collectionSubmission;
  const collectionOrderId = '0d836d55-5643-4817-88d4-f11e3ca3edf5';
  let resultSubmission;
  let validationSubmission;
  let imagingValidationSubmission;
  const imagingValidationId = '61bbdbb9-08e5-47d7-ad46-541aaf27c80b';
  const validationId = 'ece892a7-2a91-47ac-8f31-c60850944a89';
  const resultOrderId = 'ad2a9e75-ddb1-4142-89db-50ba29a165f0';
  const labOrderId = '308bc71a-f8ec-423a-889d-a330d751ba29';
  const dicomId = 'db2dbc24-0716-4c4c-ae27-c9aaf1d5797c';
  const dicomFileId = 'dd1fbfd1-f040-4770-a65d-bd0e00404dd6';
  const dicomUrl = 'https://res.cloudinary.com/demo/raw/upload/study.dcm';
  const dicom = Buffer.alloc(132);
  dicom.write('DICM', 128);
  let now = 1500;
  let networkAvailable = true;
  let accountStatus = 200;
  let obsoleteExamRemoved = false;
  let messageUnavailable = true;
  let deliveredMessage;
  const connected = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => now,
    fetch: async (url, options) => {
      if (!networkAvailable) throw new Error('Réseau indisponible');
      if (url === deliveryUrl) {
        documentDownloads++;
        assert.equal(options.credentials, 'omit');
        return new Response(pdf, { headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (url === dicomUrl) return new Response(dicom, { headers: { 'Content-Type': 'application/octet-stream' } });
      const { pathname, searchParams } = new URL(url);
      if (pathname.endsWith('/auth/me')) {
        if (accountStatus !== 200) return new Response(null, { status: accountStatus });
        return Response.json({ id: 'staff', organizationId: 'hospital' });
      }
      if (pathname.endsWith('/auth/refresh')) return new Response(null, { status: 503 });
      if (pathname.endsWith('/contacts/offline')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', rows: [{ id: 'contact', name: 'Collègue fictif' }],
      });
      if (pathname.endsWith('/messages/offline')) {
        if (messageUnavailable) return new Response(null, { status: 503 });
        const message = JSON.parse(options.body);
        deliveredMessage = message.body;
        return Response.json({ id: message.offlineId, createdAt: new Date(now).toISOString() });
      }
      if (pathname.endsWith('/patients/offline-index')) {
        const page = Number(searchParams.get('after') ?? '1');
        const lastPage = page === 26;
        return Response.json({
          ownerId: 'staff', organizationId: 'hospital',
          patients: lastPage ? [{ id: 'second', name: 'Second' }] : [{ id: 'first', name: 'Premier' }],
          truncated: !lastPage, nextCursor: lastPage ? null : String(page + 1),
        });
      }
      if (pathname.endsWith('/admissions/offline-options')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital',
        beds: [{ id: availableBed, code: 'QA-01', facilityName: 'Site fictif' }],
        practitioners: [{ id: practitioner, name: 'Médecin fictif' }],
      });
      if (pathname.endsWith('/admissions') && options.method === 'POST') {
        admissionSubmission = JSON.parse(options.body);
        return Response.json({ id: admissionSubmission.offlineId, admissionId: newAdmissionId });
      }
      if (pathname.endsWith('/patients/offline-stays')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', generatedAt: new Date(now).toISOString(),
        stays: [{ id: admissionId, patientId: 'first', updatedAt: admissionUpdatedAt, canDischargeOffline: true }],
      });
      if (pathname.endsWith(`/admissions/${admissionId}/discharge`)) {
        assert.equal(options.method, 'PATCH');
        dischargeSubmission = JSON.parse(options.body);
        return Response.json({ id: dischargeSubmission.offlineId, dischargedAt: '2026-12-30T12:30:00Z' });
      }
      if (pathname.endsWith(`/files/${documentFileId}/download-url`)) {
        documentMetadataChecks++;
        return Response.json({
          file: { id: documentFileId, patientId: 'first', organizationId: 'hospital', contentType: 'application/pdf', size: pdf.length },
          url: deliveryUrl,
        });
      }
      if (pathname.endsWith(`/files/${dicomFileId}/download-url`)) return Response.json({
        file: { id: dicomFileId, patientId: 'first', organizationId: 'hospital', contentType: 'application/dicom', size: dicom.length },
        url: dicomUrl,
      });
      if (pathname.endsWith('/emr/documents/offline-attachment/first')) {
        assert.equal(options.method, 'POST');
        const uploaded = options.body.get('file');
        if (options.body.get('documentType') === 'IMAGING_REPORT') {
          assert.equal(uploaded.type, 'application/dicom');
          patientDicomSubmission = Buffer.from(await uploaded.arrayBuffer());
          const offlineId = options.body.get('offlineId');
          dicomSubmissionIds.push(offlineId);
          if (dicomSubmissionIds.length === 1) return new Response(null, { status: 503 });
          return Response.json({ id: offlineId, documentId: newDicomId });
        }
        assert.equal(options.body.get('documentType'), 'OTHER');
        assert.equal(options.body.get('title'), 'PDF fictif ajouté');
        patientPdfSubmission = Buffer.from(await uploaded.arrayBuffer());
        return Response.json({ id: options.body.get('offlineId'), documentId: newDocumentId });
      }
      if (pathname.endsWith('/emr/documents')) return Response.json({ canAttachOffline: searchParams.get('patientId') === 'first', data: [{
        id: documentId, patientId: searchParams.get('patientId'), title: 'Document fictif',
        content: { fileId: documentFileId, contentType: 'application/pdf', url: 'https://example.test/ignored' },
      }, {
        id: dicomId, patientId: searchParams.get('patientId'), title: 'DICOM fictif',
        content: { fileId: dicomFileId, contentType: 'application/dicom' },
      }], meta: { pages: 1 } });
      if (pathname.endsWith(`/billing/invoices/${invoiceId}/pdf`)) {
        invoiceDownloads++;
        if (invoiceDownloads === 1) return new Response(null, { status: 503 });
        return new Response(pdf, { headers: { 'Content-Type': 'application/pdf' } });
      }
      if (pathname.endsWith('/billing/invoices')) {
        if (searchParams.get('patientId') !== 'first') return new Response(null, { status: 403 });
        return Response.json({ data: [
          ...Array.from({ length: 12 }, (_, index) => ({ id: `draft-${index}`, patientId: 'first', status: 'DRAFT' })),
          { id: invoiceId, patientId: 'first', invoiceNumber: 'INV-123', status: 'PAID' },
        ], meta: { pages: 1 } });
      }
      if (pathname.endsWith(`/laboratory/results/${validationId}/validate`)) {
        assert.equal(options.method, 'PATCH');
        validationSubmission = JSON.parse(options.body);
        return Response.json({ id: validationSubmission.offlineId, validatedAt: '2026-12-30T12:15:00Z' });
      }
      if (pathname.endsWith(`/laboratory/results/offline/${resultOrderId}`)) {
        assert.equal(options.method, 'POST');
        resultSubmission = JSON.parse(options.body);
        return Response.json({ id: resultSubmission.offlineId });
      }
      if (pathname.endsWith(`/laboratory/samples/offline-collection/${collectionOrderId}`)) {
        assert.equal(options.method, 'POST');
        collectionSubmission = JSON.parse(options.body);
        return Response.json({ id: collectionSubmission.offlineId, status: 'COLLECTED', version: 4, canStartOffline: true });
      }
      if (pathname.endsWith(`/laboratory/orders/${labOrderId}/offline-start`)) {
        assert.equal(options.method, 'PATCH');
        labSubmission = JSON.parse(options.body);
        return Response.json({ id: labSubmission.offlineId });
      }
      if (pathname.endsWith(`/imaging/orders/${imagingValidationId}/validate-offline`)) {
        assert.equal(options.method, 'PATCH');
        imagingValidationSubmission = JSON.parse(options.body);
        return Response.json({ id: imagingValidationSubmission.offlineId });
      }
      if (pathname.endsWith(`/imaging/orders/${reportOrderId}/offline-image`)) {
        assert.equal(options.method, 'PATCH');
        assert.equal(options.body.get('offlineOwnerId'), 'staff');
        assert.equal(options.body.get('version'), '4');
        imageSubmission = Buffer.from(await options.body.get('image').arrayBuffer());
        const offlineId = options.body.get('offlineId');
        imageSubmissionIds.push(offlineId);
        if (imageSubmissionIds.length === 1) return new Response(null, { status: 503 });
        return Response.json({ id: offlineId, attached: true });
      }
      if (pathname.endsWith(`/imaging/orders/${reportOrderId}/offline-report`)) {
        assert.equal(options.method, 'PATCH');
        reportSubmission = JSON.parse(options.body);
        return Response.json({ id: reportSubmission.offlineId, report: reportSubmission.report });
      }
      if (pathname.endsWith(`/imaging/orders/${examId}/offline-start`)) {
        assert.equal(options.method, 'PATCH');
        imagingSubmission = JSON.parse(options.body);
        return Response.json({ id: imagingSubmission.offlineId });
      }
      if ([examId, ...priorExamIds].some((id) => pathname.endsWith(`/${id}/exam-image`))) return new Response(image, { headers: { 'Content-Type': 'image/png' } });
      const patientId = searchParams.get('patientId');
      if (!patientId) return new Response(null, { status: 403 });
      seenPatients.add(patientId);
      if (pathname.endsWith('/imaging/orders') && patientId === 'first') {
        return Response.json({ data: [
          ...priorExamIds.slice(obsoleteExamRemoved ? 1 : 0).map((id) => ({ id, patientId, hasExamImage: true })),
          { id: examId, patientId, hasExamImage: true, canStartOffline: true, status: 'ORDERED', version: 2 },
          { id: reportOrderId, patientId, canReportOffline: true, canAttachOfflineImage: true, status: 'IN_PROGRESS', version: 4 },
          { id: imagingValidationId, patientId, canValidateOffline: true, report: 'Compte rendu déjà reçu', status: 'IN_PROGRESS', version: 6 },
        ], meta: { pages: 1 } });
      }
      const page = Number(searchParams.get('page'));
      if (pathname.endsWith('/consultations')) return Response.json({
        data: [
          { id: `c${page}`, patientId, status: 'OPEN', hiddenField: 'non autorisé pour la copie' },
          { id: 'foreign', patientId: 'other', status: 'OPEN' },
        ],
        meta: { pages: 31 },
      });
      const sections = {
        '/appointments': { id: 'appointment', reason: 'Suivi' },
        '/prescriptions': { id: 'prescription', items: [{ medicationName: 'Produit fictif', dose: 'Dose fictive', instructions: 'Consigne fictive' }] },
        '/admissions': { id: admissionId, wardName: 'Service fictif' },
        '/laboratory/orders': { id: labOrderId, tests: [{ code: 'NFS', name: 'Numération sanguine' }],
          status: patientId === 'first' ? 'COLLECTED' : 'ORDERED', canStartOffline: patientId === 'first', version: 3 },
      };
      const endpoint = Object.keys(sections).find((key) => pathname.endsWith(key));
      if (endpoint === '/appointments' && patientId === 'second' && now > 1500) {
        return new Response(null, { status: 503 });
      }
      if (endpoint === '/laboratory/orders' && patientId === 'first') return Response.json({ data: [
        { ...sections[endpoint], patientId },
        { id: collectionOrderId, patientId, status: 'ORDERED', canCollectOffline: true, version: 3 },
        { id: resultOrderId, patientId, status: 'IN_PROGRESS', canEnterOfflineResult: true, version: 5,
          tests: [{ code: 'HGB', name: 'Hémoglobine' }], recordedTestCodes: [] },
      ], meta: { pages: 1 } });
      if (endpoint && patientId) return Response.json({ data: [{ ...sections[endpoint], patientId }], meta: { pages: 1 } });
      if (pathname.endsWith('/laboratory/results')) return Response.json({ data: [
        { id: 'valid', patientId, validatedAt: '2026-12-30T12:00:00Z', result: { value: '8', unit: 'g/L', attachment: 'not copied' } },
        { id: 'draft', patientId, result: { value: '9' } },
        ...(patientId === 'first' ? [{ id: validationId, patientId, version: 3, canValidateOffline: true, result: { text: 'Résultat fictif' } }] : []),
      ], meta: { pages: 1 } });
      return Response.json({ data: [], meta: { pages: 0 } });
    },
  });
  try {
    await connected.synchronize(false);
    const prepared = createOfflineStore(options);
    try {
      async function waitForCopy(isReady, message) {
        const deadline = Date.now() + 3000;
        while (!isReady()) {
          assert.ok(Date.now() < deadline, message);
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
      }
      await waitForCopy(() => prepared.readPatientHistory(oldState, 'second')?.labResults
        && prepared.readPatientFile(oldState, 'first', `document:${dicomId}:${dicomFileId}`, now),
      'La préparation automatique des deux dossiers doit aboutir');
      const readInvoice = () => prepared.readPatientFile(oldState, 'first', `invoice:${invoiceId}`, now);
      assert.equal(invoiceDownloads, 1);
      assert.equal(readInvoice(), null);
      connected.enqueueMessage({ recipientId: 'contact', body: 'Message en attente' });
      for (const status of [401, 503]) {
        accountStatus = status;
        await connected.synchronize(false);
        assert.equal(connected.snapshot().available, true);
        assert.match(connected.snapshot().issue, /Synchronisation indisponible/);
        assert.equal(connected.readLocalPatient('second').history.appointments.rows[0].reason, 'Suivi');
      }

      accountStatus = 200;
      networkAvailable = false;
      await connected.synchronize(false);
      assert.equal(invoiceDownloads, 1);

      networkAvailable = true;
      now += 5000;
      await connected.synchronize(false);
      await waitForCopy(() => readInvoice()
        && prepared.readPatientFile(oldState, 'first', `document:${dicomId}:${dicomFileId}`, now + 1)?.data
        && prepared.readPatientHistory(oldState, 'second')?.labResults?.savedAt === now
        && documentMetadataChecks >= 2,
      'La facture doit être préparée dès la reconnexion');
      assert.equal(invoiceDownloads, 2);
      assert.equal(connected.snapshot().pendingMessages.length, 1);
      messageUnavailable = false;
      await connected.synchronize(false);
      assert.deepEqual(connected.snapshot().pendingMessages, []);
      assert.equal(prepared.readPatientHistory(oldState, 'second').appointments.savedAt, 1500);
      const restarted = createOfflineTasks({
        ...options, file: options.legacyFile, origin: 'https://example.test', now: () => now,
        fetch: () => assert.fail('Le dossier préparé doit se lire sans réseau'),
      });
      try {
        assert.equal(restarted.readLocalPatient('second').history.appointments.rows[0].reason, 'Suivi');
        for (const id of [...priorExamIds, examId]) {
          assert.deepEqual(restarted.readExamImage('first', id, 'staff'), { type: 'image/png', data: image.toString('base64') });
        }
        assert.deepEqual(restarted.readInvoicePdf('first', invoiceId, 'staff'), { type: 'application/pdf', data: pdf.toString('base64') });
      } finally {
        restarted.close();
      }
      obsoleteExamRemoved = true;
      await connected.preparePatientHistories();
      assert.equal(connected.readExamImage('first', priorExamIds[0], 'staff'), null);
      assert.equal(prepared.readPatientFile(oldState, 'first', priorExamIds[0], now), null);
      assert.ok(connected.readExamImage('first', examId, 'staff'));
      assert.throws(() => connected.queueExamOperation('second', examId, 'imaging'));
      assert.equal(connected.queueExamOperation('first', examId, 'imaging'), true);
      assert.throws(() => connected.queueExamOperation('first', examId, 'imaging'));
      const pendingImaging = connected.readLocalPatient('first').history.imaging.rows.find(({ id }) => id === examId);
      assert.equal(pendingImaging.localExamStart, 'pending');
      assert.throws(() => connected.queueExamOperation('second', labOrderId, 'lab'));
      assert.equal(connected.queueExamOperation('first', labOrderId, 'lab'), true);
      assert.throws(() => connected.queueLabCollection('second', collectionOrderId, 'BLOOD', 'QA-1'));
      assert.throws(() => connected.queueLabCollection('first', collectionOrderId, 'OTHER', 'invalid code'));
      assert.equal(connected.queueLabCollection('first', collectionOrderId, 'BLOOD', 'QA-1'), true);
      assert.throws(() => connected.queueLabCollection('first', collectionOrderId, 'BLOOD', 'QA-1'));
      assert.equal(connected.readLocalPatient('first').history.lab.rows[0].localExamStart, 'pending');
      assert.throws(() => connected.queueExamOperation('first', examId, 'imaging', 'Compte rendu'));
      assert.throws(() => connected.queueExamOperation('first', reportOrderId, 'imaging', ' '));
      connected.queueExamOperation('first', reportOrderId, 'imaging', 'Compte rendu fictif');
      const pendingReport = connected.readLocalPatient('first').history.imaging.rows.find(({ id }) => id === reportOrderId);
      assert.deepEqual(pendingReport.localExamReport, { status: 'pending', text: 'Compte rendu fictif' });
      assert.throws(() => connected.queueImagingValidation('first', reportOrderId));
      assert.throws(() => connected.queueImagingValidation('second', imagingValidationId));
      assert.equal(connected.queueImagingValidation('first', imagingValidationId), true);
      assert.throws(() => connected.queueImagingValidation('first', imagingValidationId));
      assert.equal(connected.readLocalPatient('first').history.imaging.rows.find(({ id }) => id === imagingValidationId).localValidation, 'pending');
      assert.throws(() => connected.queueImagingImage('first', reportOrderId, 'aW52YWxpZA=='));
      assert.throws(() => connected.queueImagingImage('second', reportOrderId, image.toString('base64')));
      assert.throws(() => connected.queueImagingImage('first', reportOrderId, image.toString('base64'), 'other', 4));
      assert.throws(() => connected.queueImagingImage('first', reportOrderId, image.toString('base64'), 'staff', 3));
      assert.equal(connected.queueImagingImage('first', reportOrderId, image.toString('base64'), 'staff', 4), true);
      assert.throws(() => connected.queueImagingImage('first', reportOrderId, image.toString('base64')));
      assert.deepEqual(connected.readExamImage('first', reportOrderId, 'staff'), { type: 'image/png', data: image.toString('base64') });
      assert.equal(connected.readImagingAttachmentStatus('first', reportOrderId, 'staff').status, 'pending');
      assert.equal(connected.readImagingAttachmentStatus('first', reportOrderId, 'other'), null);
      assert.equal(connected.readImagingAttachmentStatus('second', reportOrderId, 'staff'), null);
      const labResult = { testCode: 'HGB', value: '8', unit: 'g/L', text: '', referenceRange: 'Intervalle fictif' };
      assert.throws(() => connected.queueLabResult('second', resultOrderId, labResult));
      assert.throws(() => connected.queueLabResult('first', resultOrderId, { ...labResult, testCode: 'OTHER' }));
      connected.queueLabResult('first', resultOrderId, labResult);
      assert.throws(() => connected.queueLabResult('first', resultOrderId, labResult));
      const pendingResultOrder = connected.readLocalPatient('first').history.lab.rows.find(({ id }) => id === resultOrderId);
      assert.equal(pendingResultOrder.localLabResults[0].result.value, '8');
      assert.throws(() => connected.queueLabValidation('second', validationId));
      assert.equal(connected.queueLabValidation('first', validationId), true);
      assert.throws(() => connected.queuePatientDocument('second', 'PDF fictif', 'OTHER', pdf.toString('base64')));
      assert.throws(() => connected.queuePatientDocument('first', 'PDF fictif', 'OTHER', 'aW52YWxpZA=='));
      assert.throws(() => connected.queuePatientDocument('first', 'PDF fictif', 'OTHER', pdf.toString('base64'), 'other'));
      const pendingPdf = connected.queuePatientDocument('first', 'PDF fictif ajouté', 'OTHER', pdf.toString('base64'), 'staff');
      assert.equal(connected.readLocalPatient('first').history.documents.rows[0].localDocumentStatus, 'pending');
      assert.deepEqual(connected.readDocumentAttachment('first', pendingPdf, 'staff'), { type: 'application/pdf', data: pdf.toString('base64') });
      assert.throws(() => connected.queuePatientDocument('first', 'DICOM fictif', 'INVALID', dicom.toString('base64')));
      const pendingDicom = connected.queuePatientDocument('first', 'DICOM fictif', 'IMAGING_REPORT', dicom.toString('base64'));
      assert.deepEqual(connected.readDocumentAttachment('first', pendingDicom, 'staff'),
        { type: 'application/dicom', data: dicom.toString('base64') });
      connected.enqueueMessage({ recipientId: 'contact', body: 'Message pendant le transfert DICOM' });
      assert.throws(() => connected.queueLabValidation('first', validationId));
      await connected.synchronize(false);
      assert.equal(imageSubmissionIds.length, 1);
      assert.equal(connected.readImagingAttachmentStatus('first', reportOrderId, 'staff').status, 'pending');
      assert.deepEqual(connected.readExamImage('first', reportOrderId, 'staff'), { type: 'image/png', data: image.toString('base64') });
      await connected.synchronize(false);
      assert.deepEqual(imageSubmissionIds, [imageSubmissionIds[0], imageSubmissionIds[0]]);
      assert.deepEqual(dicomSubmissionIds, [pendingDicom]);
      assert.deepEqual(connected.snapshot().pendingMessages, []);
      assert.equal(deliveredMessage, 'Message pendant le transfert DICOM');
      const disconnected = createOfflineTasks({
        ...options, file: options.legacyFile, origin: 'https://example.test', now: () => now,
        fetch: () => assert.fail('Les pièces jointes doivent rester accessibles sans réseau'),
      });
      try {
        assert.deepEqual(disconnected.readDocumentAttachment('first', newDocumentId, 'staff'),
          { type: 'application/pdf', data: pdf.toString('base64') });
        assert.deepEqual(disconnected.readDocumentAttachment('first', pendingDicom, 'staff'),
          { type: 'application/dicom', data: dicom.toString('base64') });
      } finally {
        disconnected.close();
      }
      await connected.synchronize(false);
      assert.deepEqual(dicomSubmissionIds, [pendingDicom, pendingDicom]);
      assert.equal(connected.readDocumentAttachment('first', pendingDicom, 'staff'), null);
      assert.deepEqual(connected.readDocumentAttachment('first', newDicomId, 'staff'),
        { type: 'application/dicom', data: dicom.toString('base64') });
      assert.equal(connected.readImagingAttachmentStatus('first', reportOrderId, 'staff'), null);
      assert.deepEqual(imageSubmission, image);
      assert.equal(reportSubmission.version, 4);
      assert.equal(reportSubmission.report, 'Compte rendu fictif');
      assert.equal(imagingSubmission.version, 2);
      assert.equal(imagingSubmission.offlineOwnerId, 'staff');
      assert.equal(labSubmission.version, 3);
      const preparedDischarge = { summary: 'Résumé fictif', diagnosis: 'Diagnostic fictif', conditionAtDischarge: 'STABLE' };
      assert.throws(() => connected.queueAdmissionDischarge('second', admissionId, preparedDischarge));
      assert.equal(connected.queueAdmissionDischarge('first', admissionId, preparedDischarge), true);
      const preparedAdmission = { bedId: availableBed, practitionerId: practitioner, reason: 'Motif fictif' };
      assert.throws(() => connected.queuePatientAdmission('first', preparedAdmission));
      assert.equal(connected.queuePatientAdmission('second', preparedAdmission), true);
      assert.equal(connected.readLocalPatient('second').pendingAdmission.status, 'pending');
      assert.throws(() => connected.queuePatientAdmission('second', preparedAdmission));
      assert.equal(connected.readLocalPatient('first').stays[0].localDischarge.status, 'pending');
      assert.throws(() => connected.queueAdmissionDischarge('first', admissionId, preparedDischarge));
      await connected.synchronize(false);
      assert.equal(dischargeSubmission.expectedUpdatedAt, admissionUpdatedAt);
      assert.equal(dischargeSubmission.summary, preparedDischarge.summary);
      assert.equal(admissionSubmission.patientId, 'second');
      assert.equal(admissionSubmission.bedId, availableBed);
      assert.equal(admissionSubmission.attendingPractitionerId, practitioner);
      assert.equal(collectionSubmission.sampleType, 'BLOOD');
      assert.equal(collectionSubmission.barcode, 'QA-1');
      assert.equal(labSubmission.offlineOwnerId, 'staff');
      assert.deepEqual(patientPdfSubmission, pdf);
      assert.deepEqual(patientDicomSubmission, dicom);
      assert.equal(validationSubmission.version, 3);
      assert.equal(imagingValidationSubmission.version, 6);
      assert.equal(resultSubmission.version, 5);
      assert.equal(resultSubmission.testCode, 'HGB');
      assert.deepEqual(resultSubmission.result, { value: '8', text: '', unit: 'g/L' });
    } finally {
      prepared.close();
    }
  } finally {
    connected.close();
  }
  let networkAttempts = 0;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => now,
    fetch: async () => { networkAttempts++; throw new Error('Poste hors connexion'); },
  });
  t.after(() => offline.close());
  assert.deepEqual([...seenPatients].sort(), ['first', 'second']);
  for (const patientId of seenPatients) {
    const history = offline.readLocalPatientHistory(patientId);
    assert.equal(history.consultations.partial, false);
    assert.deepEqual(history.consultations.rows,
      Array.from({ length: 31 }, (_, index) => ({ id: `c${index + 1}`, status: 'OPEN' })));
    assert.equal(history.appointments.rows[0].reason, 'Suivi');
    assert.deepEqual(history.prescriptions.rows[0].items, [{ medicationName: 'Produit fictif', dose: 'Dose fictive', instructions: 'Consigne fictive' }]);
    assert.equal(history.admissions.rows[0].wardName, 'Service fictif');
    assert.deepEqual(history.lab.rows[0].tests, [{ name: 'Numération sanguine', code: 'NFS' }]);
    assert.equal(history.lab.rows[0].status, patientId === 'first' ? 'IN_PROGRESS' : 'ORDERED');
    assert.equal(history.documents.rows.find(({ id }) => id === documentId).title, 'Document fictif');
    assert.deepEqual(history.labResults.rows, [
      { id: 'valid', validatedAt: '2026-12-30T12:00:00Z', result: { value: '8', unit: 'g/L' } },
      ...(patientId === 'first' ? [{ id: validationId, version: 3, canValidateOffline: false, validatedAt: '2026-12-30T12:15:00Z', result: { text: 'Résultat fictif' } }] : []),
    ]);
    assert.equal(history.billing?.rows.find(({ status }) => status === 'PAID')?.id, patientId === 'first' ? invoiceId : undefined);
  }
  const firstRecord = offline.readLocalPatient('first');
  assert.deepEqual(firstRecord.stays, []);
  assert.equal(offline.readLocalPatient('second').stays[0].id, newAdmissionId);
  assert.deepEqual(firstRecord.admissionOptions.beds, []);
  assert.equal(firstRecord.history.admissions.rows[0].status, 'DISCHARGED');
  const collectedOrder = firstRecord.history.lab.rows.find(({ id }) => id === collectionOrderId);
  assert.equal(collectedOrder.status, 'COLLECTED');
  assert.equal(collectedOrder.version, 4);
  assert.equal(collectedOrder.canStartOffline, true);
  assert.deepEqual(firstRecord.history.lab.rows.find(({ id }) => id === resultOrderId).recordedTestCodes, ['HGB']);
  const localExam = firstRecord.history.imaging.rows.find(({ id }) => id === examId);
  assert.equal(localExam.localFileStatus, 'available');
  assert.equal(localExam.status, 'IN_PROGRESS');
  assert.equal(firstRecord.history.imaging.rows.find(({ id }) => id === imagingValidationId).status, 'VALIDATED');
  const reportOrder = firstRecord.history.imaging.rows.find(({ id }) => id === reportOrderId);
  assert.equal(reportOrder.report, 'Compte rendu fictif');
  assert.equal(reportOrder.canReportOffline, false);
  assert.equal(reportOrder.status, 'IN_PROGRESS');
  assert.equal(reportOrder.localFileStatus, 'available');
  assert.equal(reportOrder.localExamImage, undefined);
  assert.equal(offline.readImagingAttachmentStatus('first', reportOrderId, 'staff'), null);
  assert.deepEqual(offline.readExamImage('first', reportOrderId, 'staff'), { type: 'image/png', data: image.toString('base64') });
  assert.equal(firstRecord.history.billing.rows.find(({ id }) => id === invoiceId).localFileStatus, 'available');
  assert.equal(firstRecord.history.documents.rows[0].localFileStatus, 'available');
  assert.equal(firstRecord.history.documents.rows[0].id, newDicomId);
  assert.equal(firstRecord.history.documents.rows[0].type, 'IMAGING_REPORT');
  assert.deepEqual(offline.readDocumentAttachment('first', newDicomId, 'staff'),
    { type: 'application/dicom', data: dicom.toString('base64') });
  assert.deepEqual(offline.readDocumentAttachment('first', newDocumentId, 'staff'), { type: 'application/pdf', data: pdf.toString('base64') });
  assert.equal(offline.readPortalPatient('staff', 'second').history.documents.rows[0].localFileStatus, 'missing');
  assert.equal(offline.readPortalPatient('other', 'first'), null);
  assert.deepEqual(offline.readExamImage('first', examId, 'staff'), { type: 'image/png', data: image.toString('base64') });
  assert.equal(offline.readExamImage('second', examId, 'staff'), null);
  assert.equal(offline.readExamImage('first', examId, 'other'), null);
  assert.deepEqual(offline.readInvoicePdf('first', invoiceId, 'staff'), { type: 'application/pdf', data: pdf.toString('base64') });
  assert.equal(offline.readInvoicePdf('second', invoiceId, 'staff'), null);
  assert.equal(offline.readInvoicePdf('first', invoiceId, 'other'), null);
  assert.equal(documentDownloads, 1);
  assert.ok(documentMetadataChecks >= 3);
  assert.deepEqual(offline.readDocumentAttachment('first', documentId, 'staff'), { type: 'application/pdf', data: pdf.toString('base64') });
  assert.equal(offline.readDocumentAttachment('second', documentId, 'staff'), null);
  assert.equal(offline.readDocumentAttachment('first', documentId, 'other'), null);
  assert.deepEqual(offline.readDocumentAttachment('first', dicomId, 'staff'), { type: 'application/dicom', data: dicom.toString('base64') });
  assert.equal(offline.readDocumentAttachment('second', dicomId, 'staff'), null);
  assert.equal(networkAttempts, 0);
  assert.equal(offline.readLocalPatient('absent'), null);
  let truncated = true;
  const patientSubmissions = [];
  let patientRestored = false;
  let directoryDenied = false;
  const sharedAccess = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => now,
    fetch: async (url, request) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/patients/offline-index')) {
        if (directoryDenied) return new Response(null, { status: 403 });
        return Response.json({
          ownerId: 'staff', organizationId: 'hospital', patients: [{ id: 'second', name: 'Second' }, ...(patientRestored ? [{ id: 'first', name: 'Premier' }] : [])], truncated,
        });
      }
      if (pathname.endsWith('/workspace/tasks')) return Response.json([]);
      if (pathname.endsWith('/offline-start')) {
        const { offlineId } = JSON.parse(request.body);
        patientSubmissions.push(offlineId);
        return Response.json({ id: offlineId });
      }
      if (patientRestored && pathname.endsWith('/appointments') && searchParams.get('patientId') === 'first') {
        return Response.json({ data: [{ id: 'restored', patientId: 'first', reason: 'Suivi rétabli' }] });
      }
      return new Response(null, { status: 503 });
    },
  });
  const localCopy = createOfflineStore(options);
  try {
    await sharedAccess.preparePatientHistories();
    assert.ok(localCopy.readPatientHistory(oldState, 'first'));
    assert.ok(localCopy.readPatientFile(oldState, 'first', examId, now));
    const queued = { id: 'pending-removed-patient', kind: 'imaging-start', patientId: 'first',
      orderId: priorExamIds[1], version: 1, status: 'pending' };
    const state = localCopy.read();
    localCopy.write({ ...state, pending: [...state.pending, queued] });
    truncated = false;
    await sharedAccess.preparePatientHistories();
    assert.equal(localCopy.readPatientHistory(oldState, 'first'), null);
    assert.equal(localCopy.readPatientFile(oldState, 'first', examId, now), null);
    assert.ok(sharedAccess.readLocalPatient('second'));
    await sharedAccess.synchronize(false);
    assert.deepEqual(patientSubmissions, []);
    assert.ok(localCopy.read().pending.some(({ id }) => id === queued.id));
    assert.match(sharedAccess.snapshot().issue, /répertoire autorisé/);
    directoryDenied = true;
    now += 120_000;
    await sharedAccess.synchronize(false);
    assert.deepEqual(patientSubmissions, []);
    assert.ok(localCopy.read().pending.some(({ id }) => id === queued.id));
    assert.equal(localCopy.readPatientHistory(oldState, 'second'), null);

    directoryDenied = false;
    patientRestored = true;
    now += 120_000;
    await sharedAccess.synchronize(false);
    assert.deepEqual(patientSubmissions, [queued.id]);
    assert.ok(!localCopy.read().pending.some(({ id }) => id === queued.id));
    const deadline = Date.now() + 1000;
    while (!localCopy.readPatientHistory(oldState, 'first')?.appointments && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(sharedAccess.readLocalPatient('first').history.appointments.rows[0].reason, 'Suivi rétabli');
  } finally {
    localCopy.close();
    sharedAccess.close();
  }
  now += 8 * 60 * 60 * 1000;
  assert.deepEqual(offline.readLocalPatientHistory('first'), {});
  assert.equal(offline.readInvoicePdf('first', invoiceId, 'staff'), null);
  offline.lock();
  const verification = createOfflineStore(options);
  assert.equal(verification.readPatientHistory(oldState, 'first'), null);
  verification.close();
});

test('prépare automatiquement un nouveau poste même si le compte ne peut pas consulter les tâches', async (t) => {
  const options = fixture();
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/patients/offline-index')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', patients: [],
      });
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());

  await offline.synchronize(false);
  const state = offline.snapshot();
  assert.equal(state.available, true);
  assert.equal(state.tasksEnabled, false);
  assert.equal(state.patientsEnabled, true);
  assert.equal(state.calendarEnabled, false);
  assert.throws(() => offline.enqueue('Tâche fictive'), /indisponibles pour ce compte/);
  const store = createOfflineStore(options);
  assert.equal(store.read().automaticTablesEnabled, true);
  store.close();
});

test('prépare la synthèse et les séjours au-delà du premier lot de patients', async (t) => {
  const options = fixture();
  const patients = Array.from({ length: 101 }, (_, index) => ({
    id: `c446577e-96fb-4bbc-9f5b-${String(index).padStart(12, '0')}`, name: `Patient ${index}`,
  }));
  const last = patients[100].id;
  const requestedSizes = { summary: [], stays: [] };
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/patients/offline-index')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', patients,
      });
      const kind = pathname.match(/\/patients\/offline-(summary|stays)$/)?.[1];
      if (!kind) return new Response(null, { status: 403 });
      const ids = searchParams.get('patientIds').split(',');
      requestedSizes[kind].push(ids.length);
      return Response.json({
        ownerId: 'staff', organizationId: 'hospital', generatedAt: '2026-12-30T12:00:00Z',
        ...(kind === 'summary' ? { vitalsIncluded: true, patients: ids.map((id) => ({ id, bloodGroup: 'A+' })) }
          : { stays: ids.includes(last) ? [{ patientId: last, bedCode: 'L-01' }, { patientId: patients[0].id, bedCode: 'Hors lot' }] : [] }),
      });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);
  assert.deepEqual(requestedSizes, { summary: [100, 1], stays: [100, 1] });
  assert.equal(offline.readPortalPatient('staff', last).summary.bloodGroup, 'A+');
  assert.equal(offline.readPortalPatient('staff', last).stays[0].bedCode, 'L-01');
  assert.deepEqual(offline.readPortalPatient('staff', patients[0].id).stays, []);
  offline.lock();
});

test('un encaissement local attend un accusé serveur et garde les conflits à vérifier', async (t) => {
  const options = fixture();
  const invoiceId = 'd26c3f51-fa07-4b0f-b7b1-4af12569f7e6';
  const secondId = 'c446577e-96fb-4bbc-9f5b-195101c58dea';
  const sessionId = 'dd1fbfd1-f040-4770-a65d-bd0e00404dd6';
  let lostResponse = true;
  let firstOperation;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/billing/cash-sessions/current')) return Response.json({ id: sessionId, status: 'OPEN', cashierId: 'staff' });
      if (pathname.endsWith('/billing/cashier-dashboard')) return Response.json({ invoices:
        [invoiceId, secondId].map((id) => ({ id, invoiceNumber: id, sourceType: 'HOPITAL', currency: 'CDF', balanceDue: '5000.00', status: 'ISSUED' })),
      });
      if (pathname.endsWith(`/${invoiceId}/close-payment`)) {
        const body = JSON.parse(request.body);
        assert.equal(body.expectedCashSessionId, sessionId);
        assert.equal(body.amount, 5000);
        firstOperation ??= body.offlineId;
        assert.equal(body.offlineId, firstOperation);
        if (lostResponse) { lostResponse = false; throw new Error('Réponse perdue'); }
        return Response.json({ id: firstOperation, balanceDue: 0, transaction: { transaction_number: 'RCPT-1' } });
      }
      if (pathname.endsWith(`/${secondId}/close-payment`)) return new Response(null, { status: 409 });
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);

  const cashier = offline.queueCashPayment(invoiceId);
  assert.equal(cashier.pending[0].status, 'pending');
  assert.deepEqual(cashier.receipts, []);
  assert.throws(() => offline.queueCashPayment(invoiceId));
  offline.queueCashPayment(secondId);

  await offline.synchronize(false);
  assert.equal(offline.readLocalCashier().pending.length, 2);
  assert.deepEqual(offline.readLocalCashier().receipts, []);
  await offline.synchronize(false);
  assert.deepEqual(offline.readLocalCashier().pending.map(({ status }) => status), ['failed']);
  assert.equal(offline.readLocalCashier().receipts[0].reference, 'RCPT-1');
  assert.throws(() => offline.queueCashPayment(invoiceId));
});

test('une consultation locale part uniquement d’une demande vérifiée et reste en attente avant confirmation', async (t) => {
  const options = fixture();
  const paid = 'd26c3f51-fa07-4b0f-b7b1-4af12569f7e6';
  const unpaid = 'c446577e-96fb-4bbc-9f5b-195101c58dea';
  let requestBody;
  let firstAttempt;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/consultations/offline-queue')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', canStart: true,
        examServices: [{ code: 'LAB:NFS', name: 'Numération sanguine' }, { code: 'IMAGING:XRAY', name: 'Radiographie' }],
        rows: [{ id: paid, patientName: 'Patient fictif', serviceName: 'Consultation générale', invoiceNumber: 'INV-01' }],
      });
      if (pathname.endsWith(`/consultations/from-service-request/${paid}`)) {
        requestBody = JSON.parse(request.body);
        if (!firstAttempt) {
          firstAttempt = requestBody;
          return new Response(null, { status: 503 });
        }
        return Response.json({ id: requestBody.offlineId, consultationId: 'confirmed' });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);
  assert.throws(() => offline.queueConsultationStart(unpaid));
  assert.throws(() => offline.queueConsultationStart(paid, { notes: 'Motif absent' }));
  const clinicalNotes = { chiefComplaint: 'Motif fictif', notes: 'Observation fictive', assessment: 'Évaluation fictive', plan: 'Suivi' };
  const exams = [
    { code: 'LAB:NFS', indication: 'Indication fictive', urgencyLevel: 'URGENT' },
    { code: 'IMAGING:XRAY', bodyPart: 'CHEST', indication: 'Indication fictive' },
  ];
  assert.throws(() => offline.queueConsultationStart(paid, clinicalNotes, [{ code: 'LAB:NFS', urgencyLevel: 'OTHER' }]));
  assert.throws(() => offline.queueConsultationStart(paid, clinicalNotes, [exams[0], { code: 'LAB:NFS' }]));
  assert.throws(() => offline.queueConsultationStart(paid, clinicalNotes, [{ code: 'LAB:ABSENT' }]));
  assert.throws(() => offline.queueConsultationStart(paid, clinicalNotes, [{ code: 'IMAGING:XRAY' }]));
  const queued = offline.queueConsultationStart(paid, clinicalNotes, exams);
  assert.equal(queued.pending[0].examCount, 2);
  assert.deepEqual(queued.pending[0].clinicalNotes, clinicalNotes);
  assert.equal(queued.pending[0].status, 'pending');
  assert.equal(requestBody, undefined);
  assert.throws(() => offline.queueConsultationStart(paid));
  await offline.synchronize(false);
  assert.equal(offline.readLocalConsultationQueue().pending[0].id, queued.pending[0].id);
  await offline.synchronize(false);
  assert.deepEqual(requestBody, firstAttempt);
  assert.deepEqual(requestBody.exams, exams);
  assert.equal(requestBody.offlineId, queued.pending[0].id);
  assert.deepEqual(requestBody.clinicalNotes, clinicalNotes);
  assert.deepEqual(offline.readLocalConsultationQueue().pending, []);
  assert.deepEqual(offline.readLocalConsultationQueue().copy.rows, []);
});

test('une demande d’examens refusée conserve la saisie et affiche le motif du refus', async (t) => {
  const options = fixture();
  const chargeId = 'd26c3f51-fa07-4b0f-b7b1-4af12569f7e6';
  let submissions = 0;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/consultations/offline-queue')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', canStart: true,
        examServices: [{ code: 'LAB:NFS', name: 'Numération sanguine' }],
        rows: [{ id: chargeId, patientName: 'Patient fictif', serviceName: 'Consultation', invoiceNumber: 'INV-02' }],
      });
      if (pathname.endsWith(`/consultations/from-service-request/${chargeId}`)) {
        submissions++;
        return Response.json({ code: 'OFFLINE_EXAMS_UNAVAILABLE' }, { status: 400 });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);
  const notes = { chiefComplaint: 'Motif fictif' };
  offline.queueConsultationStart(chargeId, notes, [{ code: 'LAB:NFS' }]);
  await offline.synchronize(false);
  await offline.synchronize(false);
  const [item] = offline.readLocalConsultationQueue().pending;
  assert.equal(submissions, 1);
  assert.equal(item.status, 'failed');
  assert.equal(item.reviewReason, 'Un examen sélectionné a été retiré du catalogue.');
  assert.deepEqual(item.clinicalNotes, notes);
  assert.equal(item.examCount, 1);
});

test('stock local : enfile un mouvement, bloque un doublon et applique la quantité confirmée', async (t) => {
  const options = fixture();
  const item = '02abce55-6152-458a-b351-722886bffb4c';
  let payload;
  let attempts = 0;
  let serverVersion = 4;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/inventory/items/offline-stock')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital',
        rows: [{ id: item, name: 'Article fictif', quantity: '2.5', version: serverVersion }],
      });
      if (pathname.endsWith('/inventory/items/movements')) {
        const current = JSON.parse(request.body);
        if (current.reference === 'Bon conflictuel') return new Response(null, { status: 409 });
        if (attempts++ === 0) {
          payload = current;
          return new Response(null, { status: 503 });
        }
        assert.deepEqual(current, payload);
        return Response.json({ id: current.offlineId, quantity: '1.25', version: 5 });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);
  const entry = { stockItemId: item, type: 'ISSUE', quantity: '1.25', reference: 'Bon fictif' };
  assert.throws(() => offline.queueStockMovement({ ...entry, quantity: '3' }));
  assert.throws(() => offline.queueStockMovement({ ...entry, quantity: '0.0001' }));
  assert.equal(offline.queueStockMovement(entry).pending[0].status, 'pending');
  assert.throws(() => offline.queueStockMovement(entry));
  assert.equal(offline.readLocalStock().copy.rows[0].quantity, '2.5');
  await offline.synchronize(false);
  assert.equal(offline.readLocalStock().pending.length, 1);
  await offline.synchronize(false);
  assert.deepEqual(offline.readLocalStock().pending, []);
  assert.equal(payload.version, 4);
  assert.equal(offline.readLocalStock().copy.rows[0].quantity, '1.25');
  const conflict = { ...entry, reference: 'Bon conflictuel' };
  const [pending] = offline.queueStockMovement(conflict).pending;
  assert.throws(() => offline.discardStockMovement(pending.id));
  await offline.synchronize(false);
  assert.equal(offline.readLocalStock().pending[0].status, 'failed');
  assert.deepEqual(offline.readLocalStock().copy.rows, []);
  offline.discardStockMovement(pending.id);
  assert.deepEqual(offline.readLocalStock().pending, []);
  assert.throws(() => offline.queueStockMovement(conflict));
  serverVersion = 6;
  await offline.synchronize(false);
  assert.equal(offline.readLocalStock().copy.rows[0].version, 6);
});

test('masque les listes locales de pharmacie et transmet une remise déjà enregistrée', async (t) => {
  const options = fixture();
  const store = createOfflineStore(options);
  const saleId = 'e5caae9d-93d2-43a5-ac53-891e67f3c5de';
  const pharmacyKey = 'pharmacy:sales:fixture:1';
  const stockKey = 'inventory:items:fixture:1';
  store.write({
    ...oldState, automaticSetup: true, verifiedUntil: 2000, tablesEnabled: true,
    tables: [pharmacyKey, stockKey].map((key) => ({ key, listKey: key, savedAt: 1000, columns: ["Nom"], rows: [["Copie fictive"]] })),
    pending: [{ id: 'old-handover', saleId, kind: 'pharmacy-handover', status: 'pending', version: 3 }],
  });
  store.close();
  let transmitted = false;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      assert.ok(!pathname.endsWith('/pharmacy/sales/offline-handover'));
      if (pathname.endsWith(`/pharmacy/sales/${saleId}/handover`)) {
        assert.equal(request.method, 'PATCH');
        transmitted = true;
        return Response.json({ id: 'old-handover' });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  assert.deepEqual(offline.readEmbeddedTables().map(({ key }) => key), [stockKey]);
  assert.equal(offline.readEmbeddedTable(pharmacyKey), null);
  assert.equal(offline.readTable(pharmacyKey), null);
  await offline.synchronize(false);
  assert.equal(transmitted, true);
});

test('prépare un suivi spécialisé et transmet une étape sans perdre la note locale', async (t) => {
  const options = fixture();
  const patientId = '2b327195-2a5e-47d2-8479-ee41c0268935';
  const encounterId = '85bc925a-e631-4e26-afc1-bb4463955c77';
  let payload;
  const documentId = '51bb36c1-c6f5-4b2e-8f2e-22106a41c842';
  const machine = '10915d41-de7e-4b22-a4c3-f220b1f561bd';
  const backupMachine = '765310cb-8ab3-4723-9824-acdea296ecfa';
  const dialysisId = '78019a24-cb45-4e89-ae14-505a196bf0db';
  let dialysisPayload;
  const createdId = 'c87171b7-5d79-4e7f-b7d5-7a603202adc8';
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/patients/offline-index')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', patients: [{ id: patientId, name: 'Patient fictif' }],
      });
      if (pathname.endsWith('/emr/documents')) return Response.json({
        data: [{ id: documentId, patientId, title: 'Pièce fictive' }], meta: { pages: 1 },
      });
      if (pathname.endsWith(`/specialties/offline-history/${patientId}`)) return Response.json({
        creatable: ['nutrition', 'dialysis'], dialysisMachines: [{ id: machine, code: 'QA', name: 'Machine fictive' }, { id: backupMachine, code: 'QA-2', name: 'Autre machine' }], data: [{ id: encounterId, patientId, specialty: 'nutrition', canRecordStep: false, canChangeStatus: true, canLinkDocument: true, documentIds: [], updatedAt: '2026-12-30T11:55:00Z', status: 'SCHEDULED',
          title: 'Suivi fictif', scheduledAt: '2027-01-01T10:00:00Z', steps: [{ key: 'assessment', label: 'Évaluation', entry: null, repeatable: false }] }, {
          id: dialysisId, patientId, specialty: 'dialysis', title: 'Séance fictive', status: 'SCHEDULED',
          scheduledAt: '2027-01-13T10:00:00Z', updatedAt: '2026-12-30T11:55:00Z',
          canChangeStatus: true, dialysisMachineId: machine, plannedMinutes: 60,
        }], meta: { pages: 1 },
      });
      if (pathname.endsWith(`/specialties/dialysis/encounters/${dialysisId}`)) {
        const body = JSON.parse(request.body);
        assert.equal(body.dialysisMachineId, backupMachine);
        assert.equal(body.plannedMinutes, 90);
        return Response.json({ id: body.offlineId, status: 'SCHEDULED', title: body.title, scheduledAt: body.scheduledAt,
          dialysisMachineId: body.dialysisMachineId, plannedMinutes: body.plannedMinutes, updatedAt: '2026-12-30T12:10:00Z' });
      }
      if (pathname.endsWith('/specialties/dialysis/encounters')) {
        dialysisPayload = JSON.parse(request.body);
        return new Response(null, { status: 409 });
      }
      if (pathname.endsWith('/specialties/nutrition/encounters')) {
        assert.equal(request.method, 'POST');
        const body = JSON.parse(request.body);
        assert.equal(body.patientId, patientId);
        return Response.json({ id: body.offlineId, encounter: {
          id: body.previousEncounterId ? 'follow-up' : createdId, previousEncounterId: body.previousEncounterId, title: body.title, specialty: 'nutrition', status: 'SCHEDULED', steps: [], scheduledAt: body.scheduledAt,
          canChangeStatus: true, updatedAt: '2026-12-30T11:55:00Z',
        } });
      }
      if (pathname.endsWith(`/specialties/nutrition/encounters/${createdId}`)) {
        assert.equal(request.method, 'PATCH');
        const body = JSON.parse(request.body);
        if (!body.status) {
          assert.equal(body.title, 'Créneau revu');
          assert.equal(body.expectedUpdatedAt, '2026-12-30T11:55:00Z');
          return Response.json({ id: body.offlineId, status: 'SCHEDULED', title: body.title, scheduledAt: body.scheduledAt, updatedAt: '2026-12-30T12:02:00Z' });
        }
        assert.equal(body.status, 'CANCELLED');
        assert.equal(body.statusNote, 'Motif fictif');
        assert.equal(body.expectedUpdatedAt, '2026-12-30T12:02:00Z');
        return Response.json({ id: body.offlineId, status: body.status, updatedAt: '2026-12-30T12:01:00Z' });
      }
      if (pathname.endsWith(`/specialties/nutrition/encounters/${encounterId}`)) {
        assert.equal(request.method, 'PATCH');
        const body = JSON.parse(request.body);
        assert.equal(body.expectedUpdatedAt, body.status === 'IN_PROGRESS' ? '2026-12-30T11:55:00Z' : '2026-12-30T12:00:00Z');
        return Response.json({ id: body.offlineId, status: body.status, updatedAt: '2026-12-30T11:59:00Z' });
      }
      if (pathname.endsWith(`/specialties/nutrition/encounters/${encounterId}/documents/${documentId}`)) {
        assert.equal(request.method, 'PATCH');
        const body = JSON.parse(request.body);
        assert.equal(body.offlineOwnerId, 'staff');
        return Response.json({ id: body.offlineId, documentId, updatedAt: '2026-12-30T11:59:30Z' });
      }
      if (pathname.endsWith(`/specialties/nutrition/encounters/${encounterId}/steps/assessment`)) {
        assert.equal(request.method, 'PATCH');
        payload = JSON.parse(request.body);
        return Response.json({ id: payload.offlineId, updatedAt: '2026-12-30T12:00:00Z', entry: { note: payload.note, authorName: 'Professionnel fictif', recordedAt: '2026-12-30T12:00:00Z' } });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);
  const deadline = Date.now() + 3000;
  const encounter = () => offline.readLocalPatient(patientId)?.history.specialties?.rows.find(({ id }) => id === encounterId);
  while (!encounter()) {
    assert.ok(Date.now() < deadline, 'La copie du suivi spécialisé doit être prête');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const planned = { specialty: 'nutrition', title: 'Nouveau suivi fictif', scheduledAt: '2027-01-10T10:00:00Z' };
  const dialysis = { ...planned, specialty: 'dialysis' };
  assert.throws(() => offline.queueSpecialtyCreate(patientId, dialysis));
  assert.equal(offline.queueSpecialtyCreate(patientId, { ...dialysis, dialysisMachineId: machine, plannedMinutes: 90 }), true);
  assert.throws(() => offline.queueSpecialtyCreate(patientId, {
    ...dialysis, dialysisMachineId: machine, plannedMinutes: 60, scheduledAt: '2027-01-10T11:00:00Z',
  }));
  assert.equal(offline.queueSpecialtyCreate(patientId, planned), true);
  assert.throws(() => offline.queueSpecialtyCreate(patientId, planned));
  assert.equal(offline.readLocalPatient(patientId).history.specialties.pendingCreates.find(({ specialty }) => specialty === 'nutrition').title, planned.title);
  const pendingDialysis = offline.readLocalPatient(patientId).history.specialties.pendingCreates.find(({ specialty }) => specialty === 'dialysis');
  assert.throws(() => offline.discardSpecialtyOperation(patientId, pendingDialysis.id));
  assert.equal(offline.queueSpecialtyStatus(patientId, encounterId, 'IN_PROGRESS'), true);
  await offline.synchronize(false);
  assert.equal(encounter().status, 'IN_PROGRESS');
  assert.equal(dialysisPayload.dialysisMachineId, machine);
  assert.equal(dialysisPayload.plannedMinutes, 90);
  assert.equal(offline.readLocalPatient(patientId).history.specialties.pendingCreates.find(({ specialty }) => specialty === 'dialysis').status, 'failed');
  const failure = offline.readLocalPatient(patientId).history.specialties.failures[0];
  assert.equal(failure.id, pendingDialysis.id);
  assert.match(failure.reason, /créneau/);
  assert.throws(() => offline.discardSpecialtyOperation('another-patient', failure.id));
  assert.equal(offline.discardSpecialtyOperation(patientId, failure.id), true);
  assert.equal(offline.readLocalPatient(patientId).history.specialties.failures, undefined);
  assert.equal(offline.readLocalPatient(patientId).history.specialties.rows.find(({ id }) => id === createdId).title, planned.title);
  assert.throws(() => offline.queueSpecialtyStatus(patientId, encounterId, 'COMPLETED'));
  assert.throws(() => offline.queueSpecialtyDocument(patientId, encounterId, 'unknown'));
  assert.equal(offline.queueSpecialtyDocument(patientId, encounterId, documentId), true);
  assert.throws(() => offline.queueSpecialtyDocument(patientId, encounterId, documentId));
  assert.equal(encounter().pendingDocuments[0].title, 'Pièce fictive');
  await offline.synchronize(false);
  assert.deepEqual(encounter().documentIds, [documentId]);
  assert.deepEqual(encounter().pendingDocuments, []);
  assert.throws(() => offline.queueSpecialtyStep(patientId, encounterId, 'unknown', 'Observation fictive'));
  assert.equal(offline.queueSpecialtyStep(patientId, encounterId, 'assessment', 'Observation fictive'), true);
  assert.throws(() => offline.queueSpecialtyStep(patientId, encounterId, 'assessment', 'Autre observation'));
  assert.equal(encounter().pendingSteps[0].note, 'Observation fictive');
  await offline.synchronize(false);
  assert.equal(payload.offlineOwnerId, 'staff');
  assert.equal(encounter().steps[0].entry.note, 'Observation fictive');
  assert.deepEqual(encounter().pendingSteps, []);
  assert.equal(offline.queueSpecialtyStatus(patientId, encounterId, 'COMPLETED'), true);
  await offline.synchronize(false);
  assert.equal(encounter().status, 'COMPLETED');
  const next = { ...planned, title: 'Suite fictive', scheduledAt: '2027-01-14T10:00:00Z', previousEncounterId: encounterId };
  assert.throws(() => offline.queueSpecialtyCreate(patientId, { ...next, previousEncounterId: 'unknown' }));
  assert.throws(() => offline.queueSpecialtyCreate(patientId, { ...next, scheduledAt: '2026-12-31T10:00:00Z' }));
  assert.equal(offline.queueSpecialtyCreate(patientId, next), true);
  assert.throws(() => offline.queueSpecialtyCreate(patientId, { ...next, scheduledAt: '2027-01-15T10:00:00Z' }));
  await offline.synchronize(false);
  const linked = offline.readLocalPatient(patientId).history.specialties.rows.find(({ id }) => id === 'follow-up');
  assert.equal(linked.previousEncounterId, encounterId);
  assert.throws(() => offline.queueSpecialtyCreate(patientId, { ...next, scheduledAt: '2027-01-15T10:00:00Z' }));

  const schedule = { title: 'Créneau revu', scheduledAt: '2027-01-11T10:00:00.000Z' };
  assert.throws(() => offline.queueSpecialtySchedule(patientId, encounterId, schedule));
  assert.equal(offline.queueSpecialtySchedule(patientId, createdId, schedule), true);
  assert.throws(() => offline.queueSpecialtySchedule(patientId, createdId, schedule));
  await offline.synchronize(false);
  assert.equal(offline.readLocalPatient(patientId).history.specialties.rows.find(({ id }) => id === createdId).scheduledAt, schedule.scheduledAt);
  assert.throws(() => offline.queueSpecialtyStatus(patientId, createdId, 'CANCELLED', ' '));
  assert.throws(() => offline.queueSpecialtyStatus(patientId, encounterId, 'CANCELLED', 'Motif fictif'));
  assert.equal(offline.queueSpecialtyStatus(patientId, createdId, 'CANCELLED', ' Motif fictif '), true);
  const created = () => offline.readLocalPatient(patientId).history.specialties.rows.find(({ id }) => id === createdId);
  assert.equal(created().pendingStatusNote, 'Motif fictif');
  await offline.synchronize(false);
  assert.equal(created().status, 'CANCELLED');
  const revisedDialysis = { title: 'Séance replanifiée', scheduledAt: '2027-01-16T10:00:00Z', dialysisMachineId: backupMachine, plannedMinutes: 90 };
  assert.throws(() => offline.queueSpecialtySchedule(patientId, dialysisId, { ...revisedDialysis, plannedMinutes: 0 }));
  assert.throws(() => offline.queueSpecialtySchedule(patientId, dialysisId, { ...revisedDialysis, dialysisMachineId: 'unknown' }));
  assert.equal(offline.queueSpecialtySchedule(patientId, dialysisId, revisedDialysis), true);
  assert.throws(() => offline.queueSpecialtyCreate(patientId, { ...revisedDialysis, specialty: 'dialysis' }));
  await offline.synchronize(false);
  const dialyzed = offline.readLocalPatient(patientId).history.specialties.rows.find(({ id }) => id === dialysisId);
  assert.equal(dialyzed.dialysisMachineId, backupMachine);
  assert.equal(dialyzed.plannedMinutes, 90);

});

test('prépare une demande de banque de sang seulement pour une charge payée et disponible', async (t) => {
  const options = fixture();
  const paid = 'f6f60b87-87fb-487f-b7c5-020fea7ecc4d';
  const unpaid = '287ee278-d7d3-4044-8caf-cb8af52f0c43';
  let submitted;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/blood-bank/payment-requests')) {
        assert.equal(searchParams.get('paidOnly'), 'true');
        return Response.json({
          ownerId: 'staff', organizationId: 'hospital', canPrepare: true, data: [
            { id: paid, patientName: 'Patient fictif', paymentStatus: 'PAYE', serviceStatus: 'WAITING' },
            { id: unpaid, paymentStatus: 'EN_ATTENTE_PAIEMENT', serviceStatus: 'WAITING' },
          ],
        });
      }
      if (pathname.endsWith('/blood-bank/requests')) {
        submitted = JSON.parse(request.body);
        assert.equal(request.method, 'POST');
        return Response.json({ id: submitted.offlineId, requestId: 'request' });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);
  const draft = { bloodGroup: 'A+', componentType: 'Composant fictif', indication: 'Motif fictif', emergency: false };
  assert.throws(() => offline.queueBloodRequest(unpaid, draft));
  offline.queueBloodRequest(paid, draft);
  assert.throws(() => offline.queueBloodRequest(paid, draft));
  assert.equal(offline.readLocalBloodRequests().pending[0].indication, draft.indication);
  await offline.synchronize(false);
  assert.equal(submitted.paidChargeId, paid);
  assert.equal(submitted.offlineOwnerId, 'staff');
  assert.deepEqual(offline.readLocalBloodRequests().pending, []);
  assert.deepEqual(offline.readLocalBloodRequests().copy.rows, []);
});

test('conserve une réservation dans SQLite et attend la confirmation du serveur', async (t) => {
  const options = fixture();
  const bag = { id: 'bag', bagNumber: 'QA-01', expiresAt: new Date(2000).toISOString() };
  let submitted;
  let connected = true;
  const settings = {
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      if (!connected) throw new Error('Réseau coupé');
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/transfusions/offline-reservations')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital',
        confirmed: [
          { id: 'issued', status: 'ISSUED', patientName: 'Autre patient', bagNumber: 'QA-02', expiresAt: bag.expiresAt },
          ...(submitted ? [{ id: 'confirmed', status: 'ORDERED', patientName: 'Patient fictif', bagNumber: bag.bagNumber, expiresAt: bag.expiresAt }] : []),
        ], rows: submitted ? [] : [
          { id: 'request', patientName: 'Patient fictif', bags: [bag, { ...bag, id: 'expired', expiresAt: new Date(1000).toISOString() }] },
          { id: 'other', patientName: 'Autre patient fictif', bags: [bag] },
        ],
      });
      if (pathname.endsWith('/transfusions')) {
        assert.equal(request.method, 'POST');
        submitted = JSON.parse(request.body);
        return Response.json({ id: submitted.offlineId, transfusionId: 'confirmed' });
      }
      return new Response(null, { status: 403 });
    },
  };
  let offline = createOfflineTasks(settings);
  t.after(() => offline.close());
  await offline.synchronize(false);
  connected = false;
  assert.throws(() => offline.queueBloodReservation('request', 'expired'));
  offline.queueBloodReservation('request', bag.id);
  const operationId = offline.readLocalBloodReservations().pending[0].id;
  offline.close();
  offline = createOfflineTasks(settings);
  await offline.synchronize(false);
  assert.equal(offline.readLocalBloodReservations().copy.confirmed[0].status, 'ISSUED');
  assert.equal(offline.readLocalBloodReservations().pending[0].id, operationId);
  assert.equal(offline.readLocalBloodReservations().pending[0].status, 'pending');
  assert.equal(submitted, undefined);
  assert.throws(() => offline.queueBloodReservation('other', bag.id));
  connected = true;
  await offline.synchronize(false);
  assert.equal(submitted.bloodRequestId, 'request');
  assert.equal(submitted.offlineId, operationId);
  assert.equal(submitted.bloodProductId, bag.id);
  assert.equal(submitted.offlineOwnerId, 'staff');
  assert.deepEqual(offline.readLocalBloodReservations().pending, []);
  assert.deepEqual(offline.readLocalBloodReservations().copy.rows, []);
  await offline.synchronize(false);
  assert.deepEqual(offline.readLocalBloodReservations().copy.confirmed.map(({ id, status }) => [id, status]),
    [['issued', 'ISSUED'], ['confirmed', 'ORDERED']]);
});

test('garde un compte rendu PACS à vérifier si sa version a changé', async (t) => {
  const options = fixture();
  let version = 1;
  let submitted;
  let submissions = 0;
  let connected = true;
  let signedId;
  const settings = {
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      if (!connected) throw new Error('Réseau coupé');
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/imaging-studies/offline-signatures')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital',
        rows: signedId ? [] : [{ id: 'study', version, requestNumber: 'PACS-QA', patientName: 'Patient fictif' }],
      });
      if (pathname.endsWith('/imaging-studies/study/sign')) {
        assert.equal(request.method, 'PATCH');
        submissions++;
        submitted = JSON.parse(request.body);
        if (submitted.offlineId === signedId) return Response.json({ id: signedId, studyId: 'study' });
        if (submitted.version !== version) return new Response(null, { status: 409 });
        signedId = submitted.offlineId;
        version++;
        throw new Error('Confirmation de signature perdue après enregistrement');
      }
      return new Response(null, { status: 403 });
    },
  };
  let offline = createOfflineTasks(settings);
  t.after(() => offline.close());
  await offline.synchronize(false);
  connected = false;
  assert.throws(() => offline.queuePacsSignature('study', 'Texte', 0));
  assert.throws(() => offline.queuePacsSignature('study', 'Texte', 1, 'another-account'));
  offline.queuePacsSignature('study', 'Signature retirée', 1, 'staff');
  const [withdrawn] = offline.readLocalPacsSignatures().pending;
  assert.equal(withdrawn.canWithdraw, true);
  assert.deepEqual(offline.withdrawPacsSignature(withdrawn.id).pending, []);
  offline.queuePacsSignature('study', 'Premier compte rendu fictif', 1, 'staff');
  const operationId = offline.readLocalPacsSignatures().pending[0].id;
  offline.close();
  offline = createOfflineTasks(settings);
  await offline.synchronize(false);
  assert.equal(offline.readLocalPacsSignatures().pending[0].id, operationId);
  assert.throws(() => offline.queuePacsSignature('study', 'Doublon', 1));
  assert.equal(submitted, undefined);
  connected = true;
  version = 2;
  await offline.synchronize(true);
  assert.equal(submitted.offlineOwnerId, 'staff');
  assert.equal(submitted.offlineId, operationId);
  const [failed] = offline.readLocalPacsSignatures().pending;
  assert.equal(failed.status, 'failed');
  assert.equal(failed.finalReport, 'Premier compte rendu fictif');
  const [review] = offline.readPacsSignatureOperations('staff');
  assert.equal(review.status, 'failed');
  assert.equal(review.requestNumber, 'PACS-QA');
  assert.match(review.reviewReason, /compte rendu a changé/);
  assert.equal(review.finalReport, undefined);
  assert.deepEqual(offline.readPacsSignatureOperations('another-account'), []);
  await offline.synchronize(false, true);
  assert.equal(submissions, 1);
  assert.throws(() => offline.queuePacsSignature('study', 'Copie périmée', 1));
  await offline.synchronize(false);
  assert.equal(offline.readRejectedPacsReport('study', 2, 'other'), null);
  assert.equal(offline.readRejectedPacsReport('study', 3, 'staff'), null);
  const previous = offline.readRejectedPacsReport('study', 2, 'staff');
  assert.deepEqual(previous, { id: operationId, finalReport: 'Premier compte rendu fictif' });
  offline.clearRejectedPacsReport(previous.id, 'study', 'other');
  assert.ok(offline.readRejectedPacsReport('study', 2, 'staff'));
  assert.throws(() => offline.queuePacsSignature('study', 'Compte rendu revu', 2, 'staff', 'another-report'));
  offline.queuePacsSignature('study', 'Compte rendu revu', 2, 'staff', previous.id);
  assert.equal(offline.readLocalPacsSignatures().pending.length, 1);
  assert.equal(offline.readRejectedPacsReport('study', 2, 'staff'), null);
  await offline.synchronize(false);
  assert.equal(submitted.finalReport, 'Compte rendu revu');
  assert.equal(offline.readLocalPacsSignatures().pending[0].id, signedId);
  assert.throws(() => offline.withdrawPacsSignature(signedId));
  offline.close();
  offline = createOfflineTasks(settings);
  await offline.synchronize(false);
  assert.equal(submitted.offlineId, signedId);
  assert.equal(version, 3);
  assert.equal(submissions, 3);
  assert.deepEqual(offline.readLocalPacsSignatures().pending, []);
  assert.deepEqual(offline.readLocalPacsSignatures().copy.rows, []);
});

test('une saisie depuis la messagerie ouverte utilise uniquement la copie du compte connecté', async (t) => {
  const options = fixture();
  const store = createOfflineStore(options);
  store.write({
    ownerId: 'staff', organizationId: 'hospital', verifiedUntil: 2000,
    automaticSetup: true, tasks: [], pending: [], messagesEnabled: true,
    contactsIndex: { verifiedUntil: 2000, rows: [{ id: 'contact', name: 'Collègue fictif' }, { id: 'other', name: 'Autre collègue' }] },
  });
  store.close();

  let transmitted;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/workspace/messages/offline')) {
        const message = JSON.parse(request.body);
        if (message.recipientId === 'other') return new Response(null, { status: 409 });
        transmitted = message;
        return Response.json({ id: transmitted.offlineId });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  const message = { body: 'Message fictif', recipientId: 'contact' };
  assert.throws(() => offline.enqueueMessage(message, 'other-staff'));
  assert.throws(() => offline.enqueueMessage({ ...message, recipientId: 'unknown' }, 'staff'));
  offline.enqueueMessage(message, 'staff');
  assert.equal(transmitted, undefined);
  const [pending] = offline.readPendingMessages('staff', 'contact', 'contact');
  assert.equal(pending.body, message.body);
  assert.equal(pending.status, 'pending');
  assert.throws(() => offline.discardFailedMessage(pending.id, 'staff', 'contact', 'contact'));
  assert.deepEqual(offline.readPendingMessages('other-staff', 'contact', 'contact'), []);
  assert.deepEqual(offline.readPendingMessages('staff', 'channel', 'contact'), []);
  offline.enqueueMessage({ body: 'Message à vérifier', recipientId: 'other' }, 'staff');
  assert.equal(offline.readPendingMessages('staff', 'contact', 'contact').length, 1);
  await offline.synchronize(false);
  assert.equal(transmitted.body, message.body);
  assert.equal(transmitted.recipientId, message.recipientId);
  assert.equal(transmitted.offlineOwnerId, 'staff');
  assert.deepEqual(offline.readPendingMessages('staff', 'contact', 'contact'), []);
  const [failed] = offline.readPendingMessages('staff', 'contact', 'other');
  assert.equal(failed.body, 'Message à vérifier');
  assert.equal(failed.status, 'failed');
  assert.throws(() => offline.discardFailedMessage(failed.id, 'other-staff', 'contact', 'other'));
  assert.throws(() => offline.discardFailedMessage(failed.id, 'staff', 'contact', 'contact'));
  offline.discardFailedMessage(failed.id, 'staff', 'contact', 'other');
  assert.deepEqual(offline.readPendingMessages('staff', 'contact', 'other'), []);
});

test('transmet une tâche personnelle et un événement saisis depuis les formulaires ouverts', async (t) => {
  const options = fixture();
  const date = '2026-12-31T13:30:00.000Z';
  const store = createOfflineStore(options);
  store.write({
    ownerId: 'staff', organizationId: 'hospital', verifiedUntil: 2000,
    automaticSetup: true, tasksEnabled: true, tasks: [], pending: [], calendarEnabled: true,
    calendarIndex: { verifiedUntil: 2000, rows: [] },
  });
  store.close();

  const sent = new Map();
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (request?.method === 'POST' && /\/workspace\/(tasks|calendar)$/.test(pathname)) {
        const body = JSON.parse(request.body);
        sent.set(pathname.split('/').at(-1), body);
        return Response.json({ id: body.offlineId });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  const task = { title: 'Tâche fictive', description: 'Détails fictifs', priority: 'URGENT', initialStatus: 'IN_PROGRESS', scheduledAt: date };
  assert.throws(() => offline.enqueue(task, undefined, 'other-staff'));
  assert.throws(() => offline.enqueue({ ...task, assigneeId: 'other-staff' }, undefined, 'staff'));
  assert.throws(() => offline.enqueue({ title: 'Date manquante' }, 'calendar', 'staff'));
  offline.enqueue(task, undefined, 'staff');
  offline.enqueue({ title: 'Événement fictif', scheduledAt: date }, 'calendar', 'staff');
  assert.equal(sent.size, 0);
  await offline.synchronize(false);
  const transmitted = sent.get('tasks');
  assert.equal(transmitted.description, task.description);
  assert.equal(transmitted.priority, task.priority);
  assert.equal(transmitted.status, task.initialStatus);
  assert.equal(transmitted.scheduledAt, date);
  assert.equal(sent.get('calendar').scheduledAt, date);
  assert.deepEqual(offline.snapshot().pending, []);
});

test('la clôture depuis le tableau exige la même révision et conserve le conflit serveur', async (t) => {
  const options = fixture();
  const tasks = [
    { id: 'changed', title: 'Tâche modifiée', revision: '4', status: 'IN_PROGRESS' },
    { id: 'confirmed', title: 'Tâche confirmée', revision: '5', status: 'PENDING' },
  ];
  const store = createOfflineStore(options);
  store.write({
    ownerId: 'staff', organizationId: 'hospital', verifiedUntil: 2000,
    automaticSetup: true, tasksEnabled: true, tasks, pending: [],
  });
  store.close();

  const transmitted = [];
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/workspace/tasks')) return Response.json(tasks);
      if (pathname.endsWith('/offline-completion')) {
        const id = pathname.split('/').at(-2);
        transmitted.push(JSON.parse(request.body).revision);
        return id === 'changed' ? new Response(null, { status: 409 }) : Response.json({ id });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  assert.throws(() => offline.completeTask('changed', 'staff', '3'));
  assert.throws(() => offline.completeTask('changed', 'other-staff', '4'));
  offline.completeTask('changed', 'staff', '4');
  offline.completeTask('confirmed', 'staff', '5');
  assert.throws(() => offline.completeTask('confirmed', 'staff', '5'));
  assert.deepEqual(offline.readTaskCompletions('other-staff'), []);
  offline.discardTaskCompletion('confirmed', 'staff');
  assert.equal(offline.readTaskCompletions('staff').length, 2);
  await offline.synchronize(false);
  assert.deepEqual(transmitted, ['4', '5']);
  assert.equal(offline.snapshot().tasks.find(({ id }) => id === 'changed').completion, 'failed');
  assert.equal(offline.snapshot().tasks.find(({ id }) => id === 'confirmed').status, 'DONE');
  assert.deepEqual(offline.readTaskCompletions('staff'), [{ taskId: 'changed', title: 'Tâche modifiée', status: 'failed' }]);
  assert.throws(() => offline.discardTaskCompletion('changed', 'other-staff'));
  offline.discardTaskCompletion('changed', 'staff');
  assert.deepEqual(offline.readTaskCompletions('staff'), []);
  assert.equal(offline.snapshot().tasks.find(({ id }) => id === 'changed').status, 'IN_PROGRESS');
});

test('le calendrier conserve ses dates téléchargées et indique une copie partielle après redémarrage', async (t) => {
  const options = fixture();
  const from = '2026-12-01T12:00:00.000Z';
  const to = '2027-03-31T12:00:00.000Z';
  const rows = Array.from({ length: 501 }, (_, index) => ({
    id: 'event-' + index, kind: 'calendar', title: 'Événement fictif', scheduledAt: '2027-02-01T08:00:00.000Z',
  }));
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => Date.parse('2026-12-31T12:00:00Z') };
  const connected = createOfflineTasks({
    ...settings,
    fetch: async (url) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/workspace/calendar/offline')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', from, to, rows,
      });
      return new Response(null, { status: 403 });
    },
  });
  try {
    await connected.synchronize(false);
  } finally {
    connected.close();
  }
  const restarted = createOfflineTasks({
    ...settings,
    fetch: async () => { throw new Error('Poste hors connexion'); },
  });
  t.after(() => restarted.close());
  const { calendar } = restarted.snapshot();
  assert.equal(calendar.from, from);
  assert.equal(calendar.to, to);
  assert.equal(calendar.rows.length, 500);
  assert.equal(calendar.truncated, true);
});

test('prépare les tâches actives au-delà des cent premières et signale une copie partielle', async (t) => {
  const options = fixture();
  const history = Array.from({ length: 501 }, (_, index) => ({
    id: 'finished-' + index, title: 'Tâche terminée', status: 'DONE', revision: '1',
  }));
  const lateTask = { id: 'to-do', title: 'Tâche à terminer', status: 'IN_PROGRESS', revision: '9' };
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500 };
  const prepared = createOfflineTasks({
    ...settings,
    fetch: async (url) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/workspace/tasks')) return Response.json([...history, lateTask]);
      return new Response(null, { status: 403 });
    },
  });
  try {
    await prepared.synchronize(false);
  } finally {
    prepared.close();
  }
  const offline = createOfflineTasks({ ...settings, fetch: async () => { throw new Error('Poste hors ligne'); } });
  t.after(() => offline.close());
  const snapshot = offline.snapshot();
  assert.equal(snapshot.tasks.length, 500);
  assert.equal(snapshot.tasks[0].id, lateTask.id);
  assert.equal(snapshot.tasks[0].canComplete, true);
  assert.equal(snapshot.tasksTruncated, true);
  offline.completeTask(lateTask.id, 'staff', '9');
  assert.equal(offline.snapshot().tasks[0].completion, 'pending');
});

test('conserve les conversations au-delà des cent premiers messages et les relit sans réseau', async (t) => {
  const options = fixture();
  const latest = '2026-12-31T11:00:00.000Z';
  const rows = Array.from({ length: 501 }, (_, index) => ({
    id: 'message-' + index, body: 'Message fictif', createdAt: latest,
    contactId: index === 200 ? 'other-contact' : 'busy-contact', contactName: 'Collègue fictif',
  }));
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => Date.parse('2026-12-31T12:00:00Z') };
  const connected = createOfflineTasks({
    ...settings,
    fetch: async (url) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/workspace/messages/offline-history')) {
        return Response.json({ ownerId: 'staff', organizationId: 'hospital', rows });
      }
      return new Response(null, { status: 403 });
    },
  });
  try {
    await connected.synchronize(false);
  } finally {
    connected.close();
  }
  const offline = createOfflineTasks({ ...settings, fetch: async () => { throw new Error('Poste hors connexion'); } });
  t.after(() => offline.close());
  const { messageHistory } = offline.snapshot();
  assert.equal(messageHistory.rows.length, 500);
  assert.equal(messageHistory.truncated, true);
  assert.equal(messageHistory.rows.find(({ contactId }) => contactId === 'other-contact').id, 'message-200');
});

test('un message dont la réponse a été perdue est renvoyé avec la même référence après redémarrage', async (t) => {
  const options = fixture();
  const createdAt = '2026-12-31T11:58:00.000Z';
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => Date.parse('2026-12-31T12:00:00Z') };
  const submissions = [];
  let sessionExpired = false;
  let signedInUser = 'staff';
  let refreshAttempts = 0;
  const acknowledged = new Map();
  const server = async (url, request) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/auth/me')) {
      if (sessionExpired) return new Response(null, { status: 401 });
      return Response.json({ id: signedInUser, organizationId: 'hospital' });
    }
    if (pathname.endsWith('/auth/refresh')) {
      if (++refreshAttempts === 1) return new Response(null, { status: 503 });
      sessionExpired = false;
      return Response.json({ refreshed: true });
    }
    const owner = { ownerId: signedInUser, organizationId: 'hospital' };
    if (pathname.endsWith('/contacts/offline')) return Response.json({ ...owner, rows: [{ id: 'contact', name: 'Collègue fictif' }] });
    if (pathname.endsWith('/channels/offline')) return Response.json({ ...owner, rows: [{ id: 'channel', name: 'Canal fictif' }] });
    if (pathname.endsWith('/offline-history')) return Response.json({ ...owner, rows: [] });
    if (pathname.endsWith('/messages/offline')) {
      const { offlineId, body } = JSON.parse(request.body);
      submissions.push(offlineId);
      if (!acknowledged.has(offlineId)) acknowledged.set(offlineId, body);
      assert.equal(acknowledged.get(offlineId), body);
      if (submissions.length === 1) throw new Error('Réponse perdue après enregistrement');
      return Response.json({ id: offlineId, createdAt });
    }
    return new Response(null, { status: 403 });
  };
  const connected = createOfflineTasks({ ...settings, fetch: server });
  try {
    await connected.synchronize(false);
    connected.enqueueMessage({ recipientId: 'contact', body: 'Message direct fictif' });
    connected.enqueueMessage({ channelId: 'channel', body: 'Message de canal fictif' });
    await connected.synchronize(false);
    assert.equal(connected.snapshot().pendingMessages.length, 2);
  } finally {
    connected.close();
  }
  signedInUser = 'other-staff';
  const blocked = createOfflineTasks({ ...settings, fetch: server });
  try {
    await blocked.synchronize(false);
    assert.equal(blocked.snapshot().available, false);
    assert.deepEqual(blocked.snapshot().pendingMessages, []);
    assert.equal(submissions.length, 1);
  } finally {
    blocked.close();
  }
  signedInUser = 'staff';
  sessionExpired = true;
  const reconnected = createOfflineTasks({ ...settings, fetch: server });
  try {
    await reconnected.synchronize(false);
    assert.equal(reconnected.snapshot().available, false);
    assert.equal(submissions.length, 1);
    await reconnected.synchronize(false);
    assert.equal(refreshAttempts, 2);
    assert.deepEqual(reconnected.snapshot().pendingMessages, []);
    assert.equal(submissions.length, 3);
    assert.equal(submissions[0], submissions[1]);
    assert.equal(acknowledged.size, 2);
  } finally {
    reconnected.close();
  }
  const restarted = createOfflineTasks({ ...settings, fetch: async () => { throw new Error('Poste hors connexion'); } });
  t.after(() => restarted.close());
  const { messageHistory, channelHistory } = restarted.snapshot();
  assert.equal(messageHistory.rows[0].body, 'Message direct fictif');
  assert.equal(messageHistory.rows[0].createdAt, createdAt);
  assert.equal(channelHistory.rows[0].body, 'Message de canal fictif');
  assert.equal(channelHistory.rows[0].createdAt, createdAt);
  restarted.close();
  signedInUser = 'other-staff';
  const shared = createOfflineTasks({ ...settings, fetch: server });
  try {
    await shared.synchronize(false);
    assert.equal(shared.snapshot().available, true);
    assert.equal(shared.snapshot().contacts.rows[0].name, 'Collègue fictif');
    assert.deepEqual(shared.snapshot().messageHistory.rows, []);
    assert.equal(submissions.length, 3);
  } finally {
    shared.close();
  }
});

test('une conversation temporairement indisponible ne bloque pas les autres conversations', async (t) => {
  const options = fixture();
  const time = Date.parse('2026-12-31T12:00:00Z');
  const attempts = [];
  let directAvailable = false;
  let tasksAvailable = false;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => time,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      const owner = { ownerId: 'staff', organizationId: 'hospital' };
      if (pathname.endsWith('/auth/me')) return Response.json({ id: owner.ownerId, organizationId: owner.organizationId });
      if (pathname.endsWith('/workspace/tasks')) {
        if (!request?.body) return Response.json([]);
        const task = JSON.parse(request.body);
        attempts.push(task.title);
        if (!tasksAvailable) return new Response(null, { status: 503 });
        return Response.json({ id: task.offlineId });
      }
      if (pathname.endsWith('/contacts/offline')) return Response.json({ ...owner, rows: [{ id: 'contact', name: 'Collègue fictif' }] });
      if (pathname.endsWith('/channels/offline')) return Response.json({ ...owner, rows: [{ id: 'channel', name: 'Canal fictif' }] });
      if (pathname.endsWith('/offline-history')) return Response.json({ ...owner, rows: [] });
      if (pathname.endsWith('/messages/offline')) {
        const { body, offlineId } = JSON.parse(request.body);
        attempts.push(body);
        if (pathname === '/api/proxy/api/v1/workspace/messages/offline' && !directAvailable) {
          return new Response(null, { status: 503 });
        }
        return Response.json({ id: offlineId, createdAt: new Date(time).toISOString() });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);
  offline.enqueue('Première tâche', 'tasks', 'staff');
  offline.enqueue('Deuxième tâche', 'tasks', 'staff');
  offline.enqueueMessage({ recipientId: 'contact', body: 'Premier message direct' });
  offline.enqueueMessage({ recipientId: 'contact', body: 'Deuxième message direct' });
  offline.enqueueMessage({ channelId: 'channel', body: 'Message de canal' });
  await offline.synchronize(false);
  assert.deepEqual(attempts, ['Première tâche', 'Premier message direct', 'Message de canal']);
  assert.equal(offline.snapshot().pendingMessages.length, 2);
  assert.equal(offline.snapshot().channelHistory.rows[0].body, 'Message de canal');

  directAvailable = true;
  tasksAvailable = true;
  await offline.synchronize(false);
  assert.deepEqual(attempts.slice(3), ['Première tâche', 'Deuxième tâche', 'Premier message direct', 'Deuxième message direct']);
  assert.deepEqual(offline.snapshot().pendingMessages, []);
});

test('les tâches attribuées, les modifications et les canaux restent en file après redémarrage', async (t) => {
  const options = fixture();
  const task = { id: 'task', title: 'Tâche fictive', status: 'PENDING', revision: '8', priority: 'NORMAL' };
  const otherTask = { ...task, id: 'changed' };
  const store = createOfflineStore(options);
  store.write({
    ownerId: 'staff', organizationId: 'hospital', verifiedUntil: 2000, automaticSetup: true,
    tasksEnabled: true, tasks: [task, otherTask], pending: [],
    contactsIndex: { verifiedUntil: 2000, rows: [{ id: 'colleague', name: 'Collègue fictif' }] },
    channelsIndex: { verifiedUntil: 2000, rows: [] },
  });
  store.close();

  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500 };
  const offline = createOfflineTasks({ ...settings, fetch: async () => { throw new Error('Poste hors ligne'); } });
  const changes = { title: 'Titre revu', description: 'Détails', assigneeId: 'colleague', status: 'IN_REVIEW', scheduledAt: null };
  try {
    assert.throws(() => offline.queueTaskUpdate(task.id, 'staff', '7', changes));
    assert.throws(() => offline.queueTaskUpdate(task.id, 'staff', '8', { assigneeId: 'unknown' }));
    offline.queueTaskUpdate(task.id, 'staff', '8', changes);
    offline.queueTaskUpdate(otherTask.id, 'staff', '8', { status: 'IN_PROGRESS' });
    assert.throws(() => offline.completeTask(task.id));
    offline.enqueue({ title: 'Tâche attribuée', assigneeId: 'colleague' }, undefined, 'staff');
    assert.throws(() => offline.queueChannel('staff', { name: 'Canal', memberIds: ['unknown'] }));
    offline.queueChannel('staff', { name: 'Canal fictif', memberIds: ['colleague', 'colleague'] });
    assert.equal(offline.snapshot().tasks[0].update, 'pending');
    assert.equal(offline.snapshot().pendingChannels.length, 1);
  } finally {
    offline.close();
  }
  const sent = new Map();
  const online = createOfflineTasks({
    ...settings,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/workspace/tasks') && !request?.body) return Response.json([task, otherTask]);
      if (pathname.endsWith('/channels/offline')) {
        return Response.json({ ownerId: 'staff', organizationId: 'hospital', rows: [] });
      }
      if (!request?.body) return new Response(null, { status: 403 });
      const body = JSON.parse(request.body);
      sent.set(pathname.split('/').at(-1), { body, method: request.method });
      if (pathname.endsWith('/changed')) return new Response(null, { status: 409 });
      return Response.json({ id: body.offlineId, taskId: 'task' });
    },
  });
  t.after(() => online.close());
  assert.equal(online.readTaskCompletions('staff').length, 2);
  assert.equal(online.readPendingChannels('staff')[0].name, 'Canal fictif');
  await online.synchronize(false);
  assert.equal(sent.get('task').method, 'PATCH');
  assert.equal(sent.get('task').body.revision, '8');
  assert.equal(sent.get('task').body.status, 'IN_REVIEW');
  assert.equal(sent.get('task').body.scheduledAt, null);
  assert.equal(sent.get('tasks').body.assigneeId, 'colleague');
  assert.deepEqual(sent.get('channels').body.memberIds, ['colleague']);
  assert.equal(online.snapshot().channels.rows[0].name, 'Canal fictif');
  assert.deepEqual(online.readPendingChannels('staff'), []);
  assert.equal(online.readTaskCompletions('staff')[0].status, 'failed');
  assert.equal(online.snapshot().tasks.find(({ id }) => id === 'changed').status, 'PENDING');
});

test('annule uniquement un rendez-vous disponible dans le dossier patient et attend le serveur', async (t) => {
  const options = fixture();
  const patientId = '2b327195-2a5e-47d2-8479-ee41c0268935';
  const appointment = { id: 'appointment', patientId, scheduledAt: '2027-01-12T10:00:00Z', status: 'CONFIRMED', canCancelOffline: true, revision: '7' };
  const toMove = { ...appointment, id: 'second-appointment' };
  const toCheckIn = { ...appointment, id: 'arrival', canCheckInOffline: true };
  let arrival;
  const newSlot = '2027-01-13T10:00:00.000Z';
  let reported;
  let reportAttempts = 0;
  const state = {
    ownerId: 'staff', organizationId: 'hospital', verifiedUntil: 2000, automaticSetup: true, tasks: [], pending: [],
    patientIndexEnabled: true, patientIndex: { rows: [{ id: patientId, name: 'Patient fictif' }], verifiedUntil: 2000 },
  };
  const store = createOfflineStore(options);
  store.write(state);
  store.writePatientHistory(state, patientId, { appointments: { rows: [appointment, toMove, toCheckIn], savedAt: 1500, partial: false } });
  store.close();
  let submitted;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/patients/offline-index')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', patients: state.patientIndex.rows,
      });
      if (pathname.endsWith('/appointments')) return Response.json({
        data: [submitted ? { ...appointment, status: 'CANCELLED', canCancelOffline: false } : appointment,
          reported ? { ...toMove, revision: '8', scheduledAt: reported.scheduledAt }
            : { ...toMove, revision: reportAttempts ? '8' : '7' },
          arrival ? { ...toCheckIn, status: 'CHECKED_IN', queueNumber: 'Q-001', checkedInAt: '2026-12-31T10:00:00Z' } : toCheckIn], meta: { pages: 1 },
      });
      if (pathname.endsWith('/offline-reschedule')) {
        assert.equal(request.method, 'PATCH');
        const input = JSON.parse(request.body);
        if (++reportAttempts === 1) return new Response(null, { status: 409 });
        reported = input;
        return Response.json({ id: reported.offlineId, appointmentId: toMove.id, scheduledAt: newSlot, status: 'CONFIRMED' });
      }
      if (pathname.endsWith('/check-in/arrival/offline')) {
        assert.equal(request.method, 'POST');
        arrival = JSON.parse(request.body);
        return Response.json({ id: arrival.offlineId, appointmentId: toCheckIn.id, status: 'CHECKED_IN', queueNumber: 'Q-001', checkedInAt: '2026-12-31T10:00:00Z' });
      }
      if (pathname.endsWith('/offline-cancellation')) {
        assert.equal(request.method, 'PATCH');
        submitted = JSON.parse(request.body);
        return Response.json({ id: submitted.offlineId, appointmentId: appointment.id, status: 'CANCELLED' });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  assert.throws(() => offline.queueAppointmentChange('other-patient', appointment.id));
  assert.equal(offline.queueAppointmentChange(patientId, appointment.id), true);
  assert.throws(() => offline.queueAppointmentChange(patientId, appointment.id));
  const row = () => offline.readLocalPatient(patientId).history.appointments.rows.find(({ id }) => id === appointment.id);
  assert.equal(row().status, 'CONFIRMED');
  assert.equal(row().localCancellation, 'pending');
  assert.throws(() => offline.queueAppointmentChange(patientId, toMove.id, 'invalid'));
  assert.equal(offline.queueAppointmentChange(patientId, toMove.id, newSlot), true);
  assert.throws(() => offline.queueAppointmentChange(patientId, toMove.id));
  const moved = () => offline.readLocalPatient(patientId).history.appointments.rows.find(({ id }) => id === toMove.id);
  assert.equal(moved().scheduledAt, toMove.scheduledAt);
  assert.deepEqual(moved().localReschedule, { status: 'pending', scheduledAt: newSlot });
  assert.throws(() => offline.discardAppointmentChange(patientId, toMove.id));
  assert.throws(() => offline.queueAppointmentCheckIn(patientId, appointment.id));
  assert.equal(offline.queueAppointmentCheckIn(patientId, toCheckIn.id), true);
  assert.throws(() => offline.queueAppointmentChange(patientId, toCheckIn.id));
  const checkedIn = () => offline.readLocalPatient(patientId).history.appointments.rows.find(({ id }) => id === toCheckIn.id);
  assert.equal(checkedIn().localCheckIn, 'pending');
  assert.equal(offline.readReceptionTicket(patientId, toCheckIn.id), null);
  await offline.synchronize(false);
  assert.equal(submitted.revision, appointment.revision);
  assert.equal(row().status, 'CANCELLED');
  assert.equal(row().localCancellation, undefined);
  assert.equal(moved().localReschedule.status, 'failed');
  assert.match(moved().localChangeReason, /créneau/);
  assert.equal(moved().revision, '8');
  assert.throws(() => offline.discardAppointmentChange('other-patient', toMove.id));
  assert.equal(offline.discardAppointmentChange(patientId, toMove.id), true);
  assert.equal(moved().localReschedule, undefined);
  assert.equal(offline.queueAppointmentChange(patientId, toMove.id, newSlot), true);
  await offline.synchronize(false);
  assert.equal(reported.revision, '8');
  assert.equal(reported.scheduledAt, newSlot);
  assert.equal(moved().scheduledAt, newSlot);
  assert.equal(moved().localReschedule, undefined);
  assert.equal(checkedIn().status, 'CHECKED_IN');
  assert.equal(checkedIn().queueNumber, 'Q-001');
  assert.equal(offline.readReceptionTicket(patientId, toCheckIn.id).queueNumber, 'Q-001');
  assert.equal(offline.readReceptionTicket('other-patient', toCheckIn.id), null);
});

test('prépare une arrivée sans rendez-vous et conserve uniquement le ticket confirmé', async (t) => {
  const options = fixture();
  const patientId = '2b327195-2a5e-47d2-8479-ee41c0268935';
  const site = 'd0f32e7a-0dd1-4665-9a69-9c78e57a671e';
  let transmitted;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      const owner = { ownerId: 'staff', organizationId: 'hospital' };
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/patients/offline-index')) return Response.json({ ...owner, patients: [{ id: patientId, name: 'Patient fictif' }] });
      if (pathname.endsWith('/reception/walk-in-ticket/offline')) {
        if (!request?.body) return Response.json({ ...owner, facilities: [{ id: site, name: 'Site fictif' }] });
        transmitted = JSON.parse(request.body);
        return Response.json({ id: transmitted.offlineId, encounterId: transmitted.offlineId, queueNumber: 'Q-014' });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);
  assert.throws(() => offline.queueWalkInArrival('other-patient', site));
  assert.throws(() => offline.queueWalkInArrival(patientId, 'another-facility'));
  assert.equal(offline.queueWalkInArrival(patientId, site), true);
  assert.throws(() => offline.queueWalkInArrival(patientId, site));
  const reception = () => offline.readLocalPatient(patientId).offlineReception;
  assert.equal(reception().pending.status, 'pending');
  assert.equal(reception().ticket, undefined);
  assert.equal(offline.readReceptionTicket(patientId), null);
  await offline.synchronize(false);
  assert.equal(transmitted.facilityId, site);
  assert.equal(transmitted.patientId, patientId);
  assert.equal(transmitted.paymentReference, undefined);
  assert.equal(reception().ticket.queueNumber, 'Q-014');
  assert.equal(offline.readReceptionTicket(patientId).queueNumber, 'Q-014');
  assert.equal(reception().pending, undefined);
});

test('le ticket imprimable rend les données locales sous forme de texte', () => {
  const html = receptionTicketHtml({
    queueNumber: 'Q-014', facilityName: '<script>alert(1)</script>',
    timestamp: Date.parse('2026-12-31T10:00:00Z'), service: 'Orientation',
  });
  assert.match(html, /Q-014/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<main>/);
});

test('la dernière file de salle d’attente est disponible hors connexion pour son compte et sa durée', async (t) => {
  const options = fixture();
  let time = 1500;
  let responseOwner = 'other-staff';
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => time };
  const connected = createOfflineTasks({
    ...settings,
    fetch: async (url) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/reception/waiting-room/offline')) {
        return Response.json({ ownerId: responseOwner, organizationId: 'hospital', scope: 'orientation',
          rows: [{ id: 'entry', queueNumber: 'Q-014', patientName: 'Patient fictif', status: 'WAITING' }] });
      }
      return new Response(null, { status: 403 });
    },
  });
  try {
    await connected.synchronize(false);
    assert.equal(connected.readLocalWaitingRoom(), null);
    responseOwner = 'staff';
    await connected.synchronize(false, true);
    assert.equal(connected.readLocalWaitingRoom().rows[0].queueNumber, 'Q-014');
    connected.rememberWaitingRoom('doctor');
  } finally {
    connected.close();
  }
  const offline = createOfflineTasks({ ...settings, fetch: async () => { throw new Error('Poste hors connexion'); } });
  t.after(() => offline.close());
  assert.equal(offline.snapshot().waitingRoom.scope, 'orientation');
  assert.equal(offline.snapshot().waitingRoom.savedAt, time);
  assert.equal(offline.readWaitingRoomOrigin(), 'doctor');
  time += 8 * 3600000;
  assert.equal(offline.readWaitingRoomOrigin(), null);
  assert.equal(offline.snapshot().waitingRoom, null);
});

test('la prise en charge locale d’un ticket appelé survit au redémarrage et se synchronise', async (t) => {
  const options = fixture();
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test' };
  let transmitted;
  let serverStatus = 'CALLED';
  const fetch = async (url, request) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
    if (pathname.endsWith('/reception/waiting-room/offline')) {
      return Response.json({ ownerId: 'staff', organizationId: 'hospital', scope: 'practitioner', canStart: true,
        rows: [...(serverStatus === 'CLOSED' ? [] : [{ id: 'called', status: serverStatus, version: serverStatus === 'CALLED' ? 2 : 3 }]),
          { id: 'waiting', status: 'WAITING', version: 1 }] });
    }
    if (pathname.endsWith('/reception/waiting-room/called/offline-in-progress')) {
      assert.equal(request.method, 'PATCH');
      transmitted = JSON.parse(request.body);
      serverStatus = 'IN_PROGRESS';
      return Response.json({ id: transmitted.offlineId, encounterId: 'called', status: serverStatus, version: 3 });
    }
    if (pathname.endsWith('/reception/waiting-room/called/offline-close')) {
      assert.equal(request.method, 'PATCH');
      transmitted = JSON.parse(request.body);
      serverStatus = 'CLOSED';
      return Response.json({ id: transmitted.offlineId, encounterId: 'called', status: serverStatus, version: 4 });
    }
    return new Response(null, { status: 403 });
  };
  const prepared = createOfflineTasks({ ...settings, fetch });
  try {
    await prepared.synchronize(false);
    assert.throws(() => prepared.queueWaitingRoomStart('waiting'));
    assert.throws(() => prepared.queueWaitingRoomStart('called', true));
    assert.equal(prepared.queueWaitingRoomStart('called').waitingRoom.rows[0].localStart, 'pending');
    assert.throws(() => prepared.queueWaitingRoomStart('called'));
  } finally {
    prepared.close();
  }
  const reopened = createOfflineTasks({ ...settings, fetch });
  t.after(() => reopened.close());
  assert.equal(reopened.readLocalWaitingRoom().rows[0].localStart, 'pending');
  await reopened.synchronize(false);
  assert.equal(transmitted.version, 2);
  assert.equal(transmitted.offlineOwnerId, 'staff');
  assert.equal(reopened.readLocalWaitingRoom().rows[0].status, 'IN_PROGRESS');
  assert.equal(reopened.readLocalWaitingRoom().rows[0].localStart, undefined);
  const pendingClosure = reopened.queueWaitingRoomStart('called', true).waitingRoom.rows[0];
  assert.equal(pendingClosure.localStart, 'pending');
  assert.equal(pendingClosure.closingLocally, true);
  await reopened.synchronize(false);
  assert.equal(transmitted.version, 3);
  assert.ok(reopened.readLocalWaitingRoom().rows.every(({ id }) => id !== 'called'));
});

test('un refus de clôture reste consultable après la disparition du ticket et le redémarrage', async (t) => {
  const options = fixture();
  let ticketVisible = true;
  let attempts = 0;
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test',
    fetch: async (url) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/reception/waiting-room/offline')) {
        return Response.json({ ownerId: 'staff', organizationId: 'hospital', scope: 'practitioner', canStart: true,
          rows: ticketVisible ? [{ id: 'started', queueNumber: 'Q-025', status: 'IN_PROGRESS', version: 3 }] : [] });
      }
      if (pathname.endsWith('/reception/waiting-room/started/offline-close')) {
        ++attempts;
        ticketVisible = false;
        return new Response(null, { status: 409 });
      }
      return new Response(null, { status: 403 });
    },
  };
  const prepared = createOfflineTasks(settings);
  try {
    await prepared.synchronize(false);
    prepared.queueWaitingRoomStart('started', true);
    await prepared.synchronize(false, true);
    await prepared.synchronize(false, true);
    assert.equal(prepared.snapshot().waitingRoom.rows.length, 0);
  } finally {
    prepared.close();
  }
  const reopened = createOfflineTasks(settings);
  t.after(() => reopened.close());
  const [review] = reopened.snapshot().waitingRoomReview;
  assert.equal(review.queueNumber, 'Q-025');
  assert.match(review.reviewReason, /quitté votre file/);
  await reopened.synchronize(true);
  assert.equal(attempts, 1);
  assert.deepEqual(reopened.readWaitingRoomReview('another-account'), []);
  reopened.dismissWaitingRoomReview(review.id, 'another-account');
  assert.deepEqual(reopened.readWaitingRoomReview('staff'), [review]);
  reopened.dismissWaitingRoomReview(review.id, 'staff');
  assert.deepEqual(reopened.readWaitingRoomReview('staff'), []);
});

for (const refuseStart of [false, true]) {
  test(refuseStart ? 'une prise en charge refusée bloque sa clôture dépendante' : 'une prise en charge et sa clôture se synchronisent dans l’ordre après redémarrage', async (t) => {
    const options = fixture();
    const sent = [];
    const settings = { ...options, file: options.legacyFile, origin: 'https://example.test',
      fetch: async (url, request) => {
        const { pathname } = new URL(url);
        if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
        if (pathname.endsWith('/reception/waiting-room/offline')) {
          return Response.json({ ownerId: 'staff', organizationId: 'hospital', scope: 'practitioner', canStart: true,
            rows: [{ id: 'called', queueNumber: 'Q-031', status: 'CALLED', version: 5 }] });
        }
        if (pathname.includes('/reception/waiting-room/called/offline-')) {
          const input = JSON.parse(request.body);
          const closing = pathname.endsWith('/offline-close');
          sent.push([closing ? 'close' : 'start', input.version]);
          if (refuseStart) return new Response(null, { status: 409 });
          return Response.json({ id: input.offlineId, encounterId: 'called',
            status: closing ? 'CLOSED' : 'IN_PROGRESS', version: input.version + 1 });
        }
        return new Response(null, { status: 403 });
      },
    };
    const offline = createOfflineTasks(settings);
    try {
      await offline.synchronize(false);
      offline.queueWaitingRoomStart('called');
      assert.equal(offline.queueWaitingRoomStart('called', true).waitingRoom.rows[0].closingLocally, true);
      assert.throws(() => offline.queueWaitingRoomStart('called', true));
    } finally {
      offline.close();
    }
    const reopened = createOfflineTasks(settings);
    t.after(() => reopened.close());
    assert.equal(reopened.readLocalWaitingRoom().rows[0].closingLocally, true);
    await reopened.synchronize(false);
    if (refuseStart) {
      assert.deepEqual(sent, [['start', 5]]);
      const reviews = reopened.snapshot().waitingRoomReview;
      assert.equal(reviews.length, 2);
      assert.match(reviews.find(({ kind }) => kind === 'waiting-room-close').reviewReason, /préalable a été refusée/);
    } else {
      assert.deepEqual(sent, [['start', 5], ['close', 6]]);
      assert.deepEqual(reopened.readLocalWaitingRoom().rows, []);
    }
  });
}

test('les soins réalisés restent dans la note SQLite jusqu’à une synchronisation compatible', async (t) => {
  const options = fixture();
  let supportsCare = true;
  const sent = [];
  const identity = { ownerId: 'nurse', organizationId: 'hospital' };
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test',
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'nurse', organizationId: 'hospital' });
      if (pathname.endsWith('/patients/offline-index')) return Response.json({ ...identity, patients: [{ id: 'patient', name: 'Patient fictif' }] });
      if (pathname.endsWith('/nursing/notes/offline')) {
        if (request?.method === 'POST') {
          const input = JSON.parse(request.body);
          sent.push(input);
          return Response.json({ id: input.offlineId });
        }
        return Response.json({ ...identity, patientIds: ['patient'], supportsVitals: true, supportsAdministeredCare: supportsCare });
      }
      return new Response(null, { status: 403 });
    },
  };
  const prepared = createOfflineTasks(settings);
  try {
    await prepared.synchronize(false);
    assert.throws(() => prepared.enqueueNursing({ patientId: 'patient', note: 'Observation fictive', administeredCare: ['x'.repeat(251)] }));
    const note = { patientId: 'patient', note: 'Observation fictive',
      vitals: { bloodPressure: '120/80', weight: 70 }, administeredCare: ['  Pansement  ', 'Mobilisation'] };
    assert.throws(() => prepared.enqueueNursing(note, 'another-account'));
    prepared.enqueueNursing(note, 'nurse');
  } finally {
    prepared.close();
  }
  const reopened = createOfflineTasks(settings);
  t.after(() => reopened.close());
  supportsCare = false;
  await reopened.synchronize(false);
  assert.deepEqual(sent, []);
  assert.deepEqual(reopened.snapshot().pendingNotes[0].administeredCare, ['Pansement', 'Mobilisation']);
  supportsCare = true;
  await reopened.synchronize(false);
  assert.deepEqual(sent.map(({ administeredCare }) => administeredCare), [['Pansement', 'Mobilisation']]);
  assert.deepEqual(sent[0].vitals, { bloodPressure: '120/80', weight: 70 });
  assert.deepEqual(reopened.snapshot().pendingNotes, []);
});

for (const [refused, status] of [[false, 'DONE'], [true, 'DONE'], [false, 'MISSED'], [false, 'CANCELLED'], [false, 'IN_PROGRESS'], [false, 'POSTPONED']]) {
  test(refused ? 'le refus d’une clôture infirmière reste visible et limité à son compte'
    : `la mise à jour infirmière ${status} survit au redémarrage et conserve l’heure de saisie`, async (t) => {
    const options = fixture();
    const recordedAt = Date.parse('2026-12-31T10:00:00Z');
    let sent;
    let complete = false;
    const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => recordedAt,
      fetch: async (url, request) => {
        const { pathname } = new URL(url);
        if (pathname.endsWith('/auth/me')) return Response.json({ id: 'nurse', organizationId: 'hospital' });
        if (pathname.endsWith('/nursing/tasks/offline')) return Response.json({ ownerId: 'nurse', organizationId: 'hospital', supportsNotes: true, completionStatuses: ['DONE', 'MISSED', 'CANCELLED', 'IN_PROGRESS', 'POSTPONED'],
          rows: complete ? [] : [{ id: 'assigned-task', version: 2, status: 'PENDING', description: 'Soin fictif', patientName: 'Patient fictif' }] });
        if (pathname.endsWith(`/nursing/tasks/assigned-task/offline-${status === 'DONE' ? 'complete' : 'disposition'}`)) {
          assert.equal(request.method, 'PATCH');
          sent = JSON.parse(request.body);
          complete = true;
          if (refused) return new Response(null, { status: 409 });
          return Response.json({ id: sent.offlineId, taskId: 'assigned-task', status, version: 3 });
        }
        return new Response(null, { status: 403 });
      },
    };
    const prepared = createOfflineTasks(settings);
    try {
      await prepared.synchronize(false);
      assert.throws(() => prepared.queueNursingTask('other-task'));
      const details = { version: 2, status, notes: 'Transmission fictive', executedAt: new Date(recordedAt - 60000).toISOString() };
      assert.throws(() => prepared.queueNursingTask('assigned-task', { ...details, version: 1 }, 'nurse'));
      assert.throws(() => prepared.queueNursingTask('assigned-task', { ...details, status: 'PENDING' }, 'nurse'));
      assert.throws(() => prepared.queueNursingTask('assigned-task', details, 'other'));
      assert.equal(prepared.queueNursingTask('assigned-task', details, 'nurse').nursingTasks.rows[0].pending, true);
      assert.throws(() => prepared.queueNursingTask('assigned-task'));
    } finally {
      prepared.close();
    }
    const reopened = createOfflineTasks(settings);
    t.after(() => reopened.close());
    assert.equal(reopened.readNursingTasks().rows[0].pending, true);
    await reopened.synchronize(false);
    assert.equal(sent.offlineOwnerId, 'nurse');
    assert.equal(sent.version, 2);
    assert.equal(sent.executedAt, new Date(recordedAt - 60000).toISOString());
    assert.equal(sent.notes, 'Transmission fictive');
    assert.equal(sent.status, status);
    if (refused) {
      await reopened.synchronize(false, true);
      assert.deepEqual(reopened.readNursingTasks().rows, []);
      assert.deepEqual(reopened.readNursingTaskReviews('another-account'), []);
      const [review] = reopened.readNursingTaskReviews('nurse');
      assert.equal(review.executedAt, sent.executedAt);
      assert.match(review.reviewReason, /séjour a changé/);
      reopened.dismissNursingTaskReview(review.id, 'another-account');
      assert.deepEqual(reopened.readNursingTaskReviews('nurse'), [review]);
      reopened.dismissNursingTaskReview(review.id, 'nurse');
      assert.deepEqual(reopened.readNursingTaskReviews('nurse'), []);
    } else if (['IN_PROGRESS', 'POSTPONED'].includes(status)) {
      assert.deepEqual(reopened.readNursingTasks().rows.map(({ version, status: current, pending }) => [version, current, pending]),
        [[3, status, false]]);
      assert.throws(() => reopened.queueNursingTask('assigned-task', { version: 3, status }, 'nurse'));
      assert.equal(reopened.queueNursingTask('assigned-task', { version: 3, status: 'DONE' }, 'nurse').nursingTasks.rows[0].pending, true);
    } else {
      assert.deepEqual(reopened.readNursingTasks().rows, []);
    }
  });
}

test('un brouillon de transmission de garde reste dans SQLite et se synchronise après redémarrage', async (t) => {
  const options = fixture();
  let sent;
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test',
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'nurse', organizationId: 'hospital' });
      if (pathname.endsWith('/nursing/handovers/offline-options')) return Response.json({ ownerId: 'nurse', organizationId: 'hospital',
        recipients: [{ id: 'incoming', name: 'Soignant fictif' }], facilities: [{ id: 'site', name: 'Site fictif' }], patients: [{ id: 'assigned', name: 'Patient affecté' }], supportsAlerts: true });
      if (pathname.endsWith('/nursing/handovers/offline-draft')) {
        sent = JSON.parse(request.body);
        return Response.json({ id: sent.offlineId, accepted: true });
      }
      return new Response(null, { status: 403 });
    },
  };
  const handover = { toNurseId: 'incoming', facilityId: 'site', shift: 'NIGHT', shiftDate: '2026-12-31', summary: 'Transmission fictive', patients: ['assigned'], alerts: ['Point à vérifier'] };
  const prepared = createOfflineTasks(settings);
  try {
    await prepared.synchronize(false);
    assert.throws(() => prepared.queueNursingHandover({ ...handover, toNurseId: 'unknown' }));
    assert.throws(() => prepared.queueNursingHandover({ ...handover, shiftDate: '2026-02-30' }));
    assert.throws(() => prepared.queueNursingHandover(handover, 'another-account'));
    assert.throws(() => prepared.queueNursingHandover({ ...handover, fromNurseId: 'another-account' }, 'nurse'));
    assert.throws(() => prepared.queueNursingHandover({ ...handover, status: 'SIGNED' }, 'nurse'));
    assert.throws(() => prepared.queueNursingHandover({ ...handover, patients: ['patient'] }, 'nurse'));
    assert.throws(() => prepared.queueNursingHandover({ ...handover, alerts: ['a'.repeat(251)] }, 'nurse'));
    assert.equal(prepared.queueNursingHandover({ ...handover, status: 'DRAFT' }, 'nurse')
      .nursingHandovers.pending[0].summary, handover.summary);
  } finally {
    prepared.close();
  }
  const reopened = createOfflineTasks(settings);
  t.after(() => reopened.close());
  assert.equal(reopened.readNursingHandovers().pending[0].summary, handover.summary);
  assert.deepEqual(reopened.readNursingHandovers().pending[0].patientNames, ['Patient affecté']);
  assert.deepEqual(reopened.readNursingHandovers().pending[0].alerts, ['Point à vérifier']);
  await reopened.synchronize(false);
  assert.deepEqual(sent, { ...handover, offlineId: sent.offlineId, offlineOwnerId: 'nurse', offlineOrganizationId: 'hospital' });
  assert.deepEqual(reopened.readNursingHandovers().pending, []);
});

test('un brouillon de garde refusé peut être corrigé sans créer un deuxième brouillon local', async (t) => {
  const options = fixture();
  const transmitted = [];
  let available = 'initial';
  const offline = createOfflineTasks({ ...options, file: options.legacyFile, origin: 'https://example.test',
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'nurse', organizationId: 'hospital' });
      if (pathname.endsWith('/nursing/handovers/offline-options')) return Response.json({ ownerId: 'nurse', organizationId: 'hospital',
        recipients: [{ id: available, name: 'Soignant fictif' }], facilities: [] });
      if (pathname.endsWith('/nursing/handovers/offline-draft')) {
        const body = JSON.parse(request.body);
        transmitted.push(body);
        if (body.toNurseId === 'initial') return new Response(null, { status: 409 });
        return Response.json({ id: body.offlineId, accepted: true });
      }
      return new Response(null, { status: 403 });
    },
  });
  t.after(() => offline.close());
  await offline.synchronize(false);
  offline.queueNursingHandover({ toNurseId: 'initial', shift: 'DAY', shiftDate: '2026-12-31', summary: 'Résumé fictif' });
  available = 'replacement';
  await offline.synchronize(false, true);
  const [review] = offline.readNursingHandoverReviews('nurse');
  assert.ok(review.reviewReason);
  assert.deepEqual(offline.readNursingHandoverReviews('other'), []);
  assert.equal(offline.recoverNursingHandover(review.id, 'other'), null);
  const corrected = offline.recoverNursingHandover(review.id, 'nurse');
  assert.equal(corrected.toNurseId, '');
  assert.equal(corrected.summary, 'Résumé fictif');
  assert.throws(() => offline.queueNursingHandover(corrected, 'nurse', review.id));
  assert.equal(offline.readNursingHandoverReviews('nurse').length, 1);
  offline.queueNursingHandover({ ...corrected, toNurseId: 'replacement' }, 'nurse', review.id);
  assert.throws(() => offline.queueNursingHandover({ ...corrected, toNurseId: 'replacement' }, 'nurse', review.id));
  assert.equal(offline.readNursingHandovers().pending.length, 1);
  await offline.synchronize(false);
  assert.equal(offline.readNursingHandovers().pending.length, 0);
  assert.deepEqual(transmitted.map(({ toNurseId }) => toNurseId), ['initial', 'replacement']);
  assert.notEqual(transmitted[0].offlineId, transmitted[1].offlineId);
});

for (const stale of [false, true]) {
  test(stale ? 'une signature de garde sur une version périmée reste à vérifier'
    : 'la signature de garde attend la confirmation du serveur après redémarrage', async (t) => {
    const options = fixture();
    let input;
    let draftVisible = true;
    const settings = { ...options, file: options.legacyFile, origin: 'https://example.test',
      fetch: async (url, request) => {
        const { pathname } = new URL(url);
        if (pathname.endsWith('/auth/me')) return Response.json({ id: 'nurse', organizationId: 'hospital' });
        if (pathname.endsWith('/nursing/handovers/offline-options')) return Response.json({ ownerId: 'nurse',
          organizationId: 'hospital', recipients: [], facilities: [], signable: draftVisible ? [{ id: 'draft', version: 2,
            shift: 'DAY', shiftDate: '2026-12-31', summary: 'Résumé fictif', patientNames: ['Patient fictif'], alerts: ['Alerte de test'] }] : [] });
        if (pathname.endsWith('/nursing/handovers/draft/offline-sign')) {
          assert.equal(request.method, 'PATCH');
          input = JSON.parse(request.body);
          return stale ? new Response(null, { status: 409 })
            : Response.json({ id: input.offlineId, handoverId: 'draft', status: 'SIGNED', version: 3 });
        }
        return new Response(null, { status: 403 });
      },
    };
    const prepared = createOfflineTasks(settings);
    try {
      await prepared.synchronize(false);
      assert.throws(() => prepared.queueNursingHandoverSignature('draft', 1));
      prepared.queueNursingHandoverSignature('draft', 2);
      assert.throws(() => prepared.queueNursingHandoverSignature('draft', 2));
    } finally {
      prepared.close();
    }
    const reopened = createOfflineTasks(settings);
    t.after(() => reopened.close());
    assert.equal(reopened.readNursingHandovers().signable[0].signatureStatus, 'pending');
    assert.equal(reopened.readNursingHandovers().signable[0].status, 'DRAFT');
    assert.deepEqual(reopened.readNursingHandovers().signable[0].patientNames, ['Patient fictif']);
    assert.deepEqual(reopened.readNursingHandovers().signable[0].alerts, ['Alerte de test']);
    await reopened.synchronize(false);
    assert.equal(input.version, 2);
    assert.equal(input.offlineOwnerId, 'nurse');
    if (stale) {
      assert.throws(() => reopened.queueNursingHandoverSignature('draft', 2));
      draftVisible = false;
      await reopened.synchronize(false, true);
      assert.deepEqual(reopened.readNursingHandovers().signable, []);
      assert.deepEqual(reopened.readNursingHandoverReviews('other'), []);
      const [failure] = reopened.readNursingHandoverReviews('nurse');
      assert.equal(failure.kind, 'signature');
      assert.equal(failure.shiftDate, '2026-12-31');
      assert.match(failure.reviewReason, /transmission, son destinataire ou son site a changé/);
      reopened.dismissNursingHandoverSignature(failure.id, 'other');
      assert.deepEqual(reopened.readNursingHandoverReviews('nurse'), [failure]);
      reopened.dismissNursingHandoverSignature(failure.id, 'nurse');
      assert.deepEqual(reopened.readNursingHandoverReviews('nurse'), []);
    } else {
      assert.equal(reopened.readNursingHandovers().signable[0].status, 'SIGNED');
      assert.equal(reopened.readNursingHandovers().signable[0].version, 3);
    }
  });
}

test('le planning des administrations est relu dans SQLite uniquement pour le compte et la durée autorisés', async (t) => {
  const options = fixture();
  let time = 2000;
  let owner = 'unrelated';
  let postCount = 0;
  const schedule = { id: 'planned', version: 2, patientName: 'Patient fictif', medicine: 'Médicament fictif',
    dose: 'Dose enregistrée', scheduledAt: '2026-12-31T10:00:00Z', internalField: 'non nécessaire' };
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => time,
    fetch: async (url, request) => {
      if (request?.method) postCount++;
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'nurse', organizationId: 'hospital' });
      if (pathname.endsWith('/nursing/medications/offline-schedule')) {
        return Response.json({ ownerId: owner, organizationId: 'hospital', rows: [schedule] });
      }
      return new Response(null, { status: 403 });
    },
  };
  const prepared = createOfflineTasks(settings);
  try {
    await prepared.synchronize(false);
    assert.equal(prepared.readNursingMedicationSchedule(), null);
    owner = 'nurse';
    await prepared.synchronize(false, true);
    assert.equal(prepared.readNursingMedicationSchedule().rows[0].internalField, undefined);
    assert.throws(() => prepared.saveNursingMedicationScan('planned', 1, { scannedBarcode: 'QA-LOT' }, 'nurse'));
    assert.throws(() => prepared.saveNursingMedicationScan('planned', 2, { scannedBarcode: 'QA-LOT' }, 'other'));
    prepared.saveNursingMedicationScan('planned', 2, { scannedBarcode: 'QA-LOT', notes: 'Note fictive', administeredAt: '2026-12-31T10:05' }, 'nurse');
    await prepared.synchronize(false);
    assert.equal(postCount, 0);
  } finally {
    prepared.close();
  }
  const reopened = createOfflineTasks({ ...settings, fetch: async () => { throw new Error('Poste hors connexion'); } });
  t.after(() => reopened.close());
  assert.equal(reopened.snapshot().nursingMedicationSchedule.rows[0].medicine, schedule.medicine);
  assert.equal(reopened.snapshot().nursingMedicationSchedule.rows[0].hasScan, true);
  assert.equal(reopened.readNursingMedicationScan('planned', 2, 'other'), null);
  assert.equal(reopened.readNursingMedicationScan('planned', 3, 'nurse'), null);
  assert.deepEqual(reopened.readNursingMedicationScan('planned', 2, 'nurse'),
    { scannedBarcode: 'QA-LOT', notes: 'Note fictive', administeredAt: '2026-12-31T10:05' });
  reopened.clearNursingMedicationScan('planned', 2, 'other');
  assert.ok(reopened.readNursingMedicationScan('planned', 2, 'nurse'));
  reopened.saveNursingMedicationScan('planned', 2, {
    scannedBarcode: 'QA-LOT-CORRIGE', notes: 'Note corrigée', administeredAt: '2026-12-31T10:06',
  });
  assert.deepEqual(reopened.readNursingMedicationScan('planned', 2), {
    scannedBarcode: 'QA-LOT-CORRIGE', notes: 'Note corrigée', administeredAt: '2026-12-31T10:06',
  });
  reopened.clearNursingMedicationScan('planned', 1);
  assert.ok(reopened.readNursingMedicationScan('planned', 2));
  reopened.clearNursingMedicationScan('planned', 2);
  assert.equal(reopened.readNursingMedicationScan('planned', 2), null);
  assert.equal(reopened.readNursingMedicationSchedule().rows[0].hasScan, false);
  reopened.saveNursingMedicationScan('planned', 2, { scannedBarcode: 'QA-LOT-CORRIGE' });
  schedule.version = 3;
  const refreshed = createOfflineTasks(settings);
  try {
    await refreshed.synchronize(false, true);
    assert.equal(refreshed.readNursingMedicationSchedule().rows[0].version, 3);
    assert.equal(refreshed.readNursingMedicationScan('planned', 3, 'nurse'), null);
    const stored = createOfflineStore(options);
    try {
      assert.deepEqual(stored.read().nursingMedicationScans, []);
    } finally {
      stored.close();
    }
    assert.equal(postCount, 0);
  } finally {
    refreshed.close();
  }
  time += 8 * 3600000;
  assert.equal(reopened.snapshot().nursingMedicationSchedule, null);
});

for (const refused of [false, true]) {
  test(refused ? 'une annulation de réservation refusée reste visible au compte concerné'
    : 'la demande d’annulation réserve la poche jusqu’à confirmation du serveur', async (t) => {
    const options = fixture();
    let sent;
    let reservedVisible = true;
    const settings = { ...options, file: options.legacyFile, origin: 'https://example.test',
      fetch: async (url, request) => {
        const { pathname } = new URL(url);
        if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
        if (pathname.endsWith('/transfusions/offline-reservations')) return Response.json({
          ownerId: 'staff', organizationId: 'hospital', canCancel: true, rows: [],
          confirmed: [...(reservedVisible ? [{ id: 'reserved', version: 2, status: 'ORDERED', bagNumber: 'QA-01' }] : []),
            { id: 'issued', version: 1, status: 'ISSUED', bagNumber: 'QA-02' }],
        });
        if (pathname.endsWith('/transfusions/reserved/offline-cancellation')) {
          assert.equal(request.method, 'PATCH');
          sent = JSON.parse(request.body);
          reservedVisible = false;
          if (refused) return new Response(null, { status: 409 });
          return Response.json({ id: sent.offlineId, transfusionId: 'reserved', status: 'CANCELLED', version: 3 });
        }
        return new Response(null, { status: 403 });
      },
    };
    const prepared = createOfflineTasks(settings);
    try {
      await prepared.synchronize(false);
      assert.throws(() => prepared.queueBloodReservationCancellation('issued', 1, 'Motif fictif'));
      assert.throws(() => prepared.queueBloodReservationCancellation('reserved', 2, ' '));
      assert.throws(() => prepared.queueBloodReservationCancellation('reserved', 1, 'Motif fictif'));
      assert.throws(() => prepared.queueBloodReservationCancellation('reserved', 2, 'Motif fictif', 'other'));
      prepared.queueBloodReservationCancellation('reserved', 2, ' Motif fictif ', 'staff');
      assert.throws(() => prepared.queueBloodReservationCancellation('reserved', 2, 'Motif fictif'));
    } finally {
      prepared.close();
    }
    const reopened = createOfflineTasks(settings);
    t.after(() => reopened.close());
    const [pending] = reopened.readLocalBloodReservations().copy.confirmed;
    assert.equal(pending.status, 'ORDERED');
    assert.equal(pending.cancellationStatus, 'pending');
    const [operation] = reopened.readBloodCancellationOperations('staff');
    assert.equal(operation.status, 'pending');
    assert.equal(operation.bagNumber, 'QA-01');
    assert.deepEqual(reopened.readBloodCancellationOperations('other'), []);
    reopened.dismissBloodCancellationReview(operation.id, 'staff');
    assert.equal(reopened.readBloodCancellationOperations('staff').length, 1);
    await reopened.synchronize(false);
    assert.equal(sent.reason, 'Motif fictif');
    assert.equal(sent.version, 2);
    if (refused) {
      await reopened.synchronize(false, true);
      assert.deepEqual(reopened.readLocalBloodReservations().copy.confirmed.map(({ id }) => id), ['issued']);
      const [review] = reopened.readBloodCancellationOperations('staff');
      assert.equal(review.status, 'failed');
      assert.match(review.reviewReason, /situation de caisse/);
      reopened.dismissBloodCancellationReview(review.id, 'other');
      assert.deepEqual(reopened.readBloodCancellationOperations('staff'), [review]);
      reopened.dismissBloodCancellationReview(review.id, 'staff');
    }
    assert.deepEqual(reopened.readBloodCancellationOperations('staff'), []);
    assert.deepEqual(reopened.readLocalBloodReservations().copy.confirmed.map(({ id }) => id), ['issued']);
  });
}

test('une délivrance préparée reste un brouillon lié à la version et au numéro de la poche', async (t) => {
  const options = fixture();
  let writeRequests = 0;
  const confirmations = [];
  let issuedBagNumber = 'QA-02';
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      if (request?.method) writeRequests++;
      const { pathname } = new URL(url);
      if (pathname.endsWith('/offline-confirmation')) {
        const body = JSON.parse(request.body);
        confirmations.push(body);
        if (confirmations.length === 1) throw new Error('Réponse perdue');
        return Response.json({ id: body.offlineId, transfusionId: 'issued', status: body.status, version: body.version + 1 });
      }
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/transfusions/offline-reservations')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', rows: [], canCancel: true, confirmed: [
          { id: 'reserved', version: 2, status: 'ORDERED', bagNumber: 'QA-01', expiresAt: new Date(2500).toISOString() },
          { id: 'issued', version: 3, status: 'ISSUED', bagNumber: issuedBagNumber, expiresAt: new Date(2500).toISOString() },
          { id: 'expired', version: 3, status: 'ISSUED', bagNumber: 'QA-03', expiresAt: new Date(1000).toISOString() },
        ],
      });
      return new Response(null, { status: 403 });
    },
  };
  const prepared = createOfflineTasks(settings);
  try {
    await prepared.synchronize(false);
    assert.throws(() => prepared.saveBloodTransfusionDraft('reserved', 2, 'autre-poche', 'staff'));
    assert.throws(() => prepared.saveBloodTransfusionDraft('reserved', 1, 'QA-01', 'staff'));
    assert.throws(() => prepared.saveBloodTransfusionDraft('reserved', 2, 'QA-01', 'other'));
    assert.equal(prepared.saveBloodTransfusionDraft('reserved', 2, 'QA-01', 'staff').copy.confirmed[0].transfusionPrepared, true);
    assert.throws(() => prepared.saveBloodTransfusionDraft('expired', 3, 'QA-03', 'staff'));
    prepared.saveBloodTransfusionDraft('issued', 3, 'QA-02', 'staff', new Date(1400).toISOString());
  } finally {
    prepared.close();
  }
  const reopened = createOfflineTasks(settings);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.readBloodTransfusionDraft('reserved', 2, 'staff'), { bagNumber: 'QA-01', savedAt: 1500, nextStatus: 'ISSUED' });
  assert.deepEqual(reopened.readBloodTransfusionDraft('issued', 3, 'staff'),
    { bagNumber: 'QA-02', savedAt: 1500, nextStatus: 'ADMINISTERED', administeredAt: new Date(1400).toISOString() });
  assert.equal(reopened.readBloodTransfusionDraft('reserved', 3, 'staff'), null);
  assert.equal(reopened.readBloodTransfusionDraft('reserved', 2, 'other'), null);
  await reopened.synchronize(false);
  assert.equal(writeRequests, 0);
  reopened.clearBloodTransfusionDraft('issued', 2);
  reopened.clearBloodTransfusionDraft('issued', 3, 'other');
  assert.ok(reopened.readBloodTransfusionDraft('issued', 3, 'staff'));
  reopened.clearBloodTransfusionDraft('issued', 3);
  assert.equal(reopened.readBloodTransfusionDraft('issued', 3, 'staff'), null);
  assert.ok(reopened.readBloodTransfusionDraft('reserved', 2, 'staff'));
  reopened.saveBloodTransfusionDraft('issued', 3, 'QA-02', 'staff');

  issuedBagNumber = 'QA-04';
  await reopened.synchronize(false, true);
  assert.equal(reopened.readBloodTransfusionDraft('issued', 3, 'staff'), null);
  assert.ok(reopened.readBloodTransfusionDraft('reserved', 2, 'staff'));

  issuedBagNumber = 'QA-02';
  await reopened.synchronize(false, true);
  assert.equal(reopened.readBloodTransfusionDraft('issued', 3, 'staff'), null);
  assert.equal(writeRequests, 0);
  reopened.queueBloodReservationCancellation('reserved', 2, 'Motif fictif', 'staff');
  assert.equal(reopened.readBloodTransfusionDraft('reserved', 2, 'staff'), null);
  reopened.saveBloodTransfusionDraft('issued', 3, 'QA-02', 'staff', new Date(1400).toISOString());
  reopened.queueBloodTransfusionConfirmation('issued', 3);
  assert.throws(() => reopened.queueBloodTransfusionConfirmation('issued', 3));
  await reopened.synchronize(false);
  assert.equal(reopened.readLocalBloodReservations().confirmations[0].status, 'pending');
  await reopened.synchronize(false);
  assert.deepEqual(confirmations, [confirmations[0], confirmations[0]]);
  assert.equal(confirmations[0].administeredAt, new Date(1400).toISOString());
  assert.deepEqual(reopened.readLocalBloodReservations().confirmations, []);
});

test('la comparaison PACS ouvre le refus sélectionné et utilise la version actuelle du serveur', async (t) => {
  const options = fixture();
  const store = createOfflineStore(options);
  store.write({
    ownerId: 'staff', organizationId: 'hospital', verifiedUntil: 2000, tasks: [],
    pacsSignatures: { verifiedUntil: 2000, rows: [{ id: 'study', version: 2 }] },
    pending: [
      { id: 'first', kind: 'pacs-signature', studyId: 'study', version: 1, status: 'failed', finalReport: 'Première saisie' },
      { id: 'second', kind: 'pacs-signature', studyId: 'study', version: 2, status: 'failed', finalReport: 'Deuxième saisie' },
    ],
  });
  store.close();

  let requestCount = 0;
  let connectedOwner = 'staff';
  let allowed = true;
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url) => {
      assert.match(new URL(url).pathname, /\/imaging-studies\/study\/signature-review$/);
      requestCount++;
      return allowed ? Response.json({ id: 'study', version: 3, finalReport: 'Version du serveur', ownerId: connectedOwner,
        organizationId: 'hospital' }) : new Response(null, { status: 403 });
    },
  };
  let offline = createOfflineTasks(settings);
  t.after(() => offline.close());
  assert.equal(offline.readRejectedPacsReport('study', 3, 'staff'), null);
  assert.equal(await offline.openPacsSignatureReview('study', 'first', 'other'), null);
  assert.equal(requestCount, 0);
  const first = await offline.openPacsSignatureReview('study', 'first', 'staff');
  assert.equal(first.study.version, 3);
  assert.equal(first.study.finalReport, 'Version du serveur');
  assert.deepEqual(first.draft, { id: 'first', finalReport: 'Première saisie' });
  const second = await offline.openPacsSignatureReview('study', 'second', 'staff');
  assert.deepEqual(second.draft, { id: 'second', finalReport: 'Deuxième saisie' });
  connectedOwner = 'other';
  assert.equal(await offline.openPacsSignatureReview('study', 'first', 'staff'), null);
  connectedOwner = 'staff';
  allowed = false;
  assert.equal(await offline.openPacsSignatureReview('study', 'first', 'staff'), null);
  assert.equal(offline.readRejectedPacsReport('study', 3, 'staff'), null);
  allowed = true;
  await offline.openPacsSignatureReview('study', 'first', 'staff');
  offline.close();
  offline = createOfflineTasks({ ...settings, fetch: async () => { throw new Error('Réseau coupé'); } });
  assert.equal(offline.readLocalPacsSignatures().copy.verifiedUntil, 2000);
  assert.equal(offline.readRejectedPacsReport('study', 3, 'staff', 'first').finalReport, 'Première saisie');
  offline.queuePacsSignature('study', 'Correction pendant une coupure', 3, 'staff', 'first');
  const pending = offline.readLocalPacsSignatures().pending;
  assert.equal(pending.find(({ status }) => status === 'pending').finalReport, 'Correction pendant une coupure');
  assert.equal(pending.find(({ status }) => status === 'failed').id, 'second');
});

test('une image refusée peut être reprise uniquement sur la nouvelle version d’un examen admissible', (t) => {
  const options = fixture();
  const orderId = 'c7354e21-7fcc-4dc9-9964-b72486f617f9';
  const attachedOrderId = '129d0f1e-c8fa-4f3e-95a0-6582ace6da0d';
  const image = { type: 'image/png', data: 'iVBORw0KGgo=' };
  const state = {
    ownerId: 'staff', organizationId: 'hospital', verifiedUntil: 2000, tasks: [],
    patientIndexEnabled: true, patientIndex: { verifiedUntil: 2000, rows: [{ id: 'patient' }] },
    pending: [
      { id: 'failed', kind: 'imaging-image', patientId: 'patient', orderId, version: 1, status: 'failed', ...image },
      { id: 'obsolete', kind: 'imaging-image', patientId: 'patient', orderId: attachedOrderId, version: 1, status: 'failed', ...image },
    ],
  };
  const store = createOfflineStore(options);
  store.write(state);
  store.writePatientHistory(state, 'patient', { imaging: {
    rows: [{ id: orderId, version: 2, status: 'IN_PROGRESS', canAttachOfflineImage: true },
      { id: attachedOrderId, version: 2, status: 'IN_PROGRESS', hasExamImage: true }],
    savedAt: 1500, partial: false,
  } });
  const confirmedImage = { type: 'image/jpeg', data: '/9j/' };
  store.writePatientFile(state, 'patient', attachedOrderId, confirmedImage, 1500, 2000);
  store.close();
  const offline = createOfflineTasks({ ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500 });
  t.after(() => offline.close());
  assert.throws(() => offline.retryImagingAttachment('patient', orderId, 'staff', 1));
  assert.throws(() => offline.retryImagingAttachment('patient', orderId, 'other', 2));
  assert.equal(offline.readImagingAttachmentStatus('patient', orderId, 'staff', 2).canRetry, true);
  assert.equal(offline.retryImagingAttachment('patient', orderId, 'staff', 2).status, 'pending');
  assert.deepEqual(offline.readExamImage('patient', orderId, 'staff'), image);
  assert.throws(() => offline.retryImagingAttachment('patient', orderId, 'staff', 2));
  assert.equal(offline.discardRejectedImagingAttachment('patient', orderId, 'staff'), false);
  assert.equal(offline.discardRejectedImagingAttachment('patient', attachedOrderId, 'other'), false);
  assert.deepEqual(offline.readExamImage('patient', attachedOrderId, 'staff'), image);
  assert.equal(offline.discardRejectedImagingAttachment('patient', attachedOrderId, 'staff'), true);
  assert.deepEqual(offline.readExamImage('patient', attachedOrderId, 'staff'), confirmedImage);
});

for (const refuseDraft of [false, true]) {
  test(refuseDraft ? 'le refus du brouillon bloque l’envoi de la signature de garde'
    : 'le brouillon et la signature de garde sont transmis dans l’ordre après redémarrage', async (t) => {
    const options = fixture();
    const sent = [];
    const settings = { ...options, file: options.legacyFile, origin: 'https://example.test',
      fetch: async (url, request) => {
        const { pathname } = new URL(url);
        if (pathname.endsWith('/auth/me')) return Response.json({ id: 'nurse', organizationId: 'hospital' });
        if (pathname.endsWith('/nursing/handovers/offline-options')) return Response.json({
          ownerId: 'nurse', organizationId: 'hospital', canSignDraft: true, supportsAlerts: true,
          recipients: [{ id: 'incoming', name: 'Soignant fictif' }], facilities: [],
        });
        if (pathname.endsWith('/nursing/handovers/offline-draft')) {
          const body = JSON.parse(request.body);
          sent.push({ action: 'draft', id: body.offlineId, alerts: body.alerts });
          return refuseDraft ? new Response(null, { status: 409 })
            : Response.json({ id: body.offlineId, accepted: true, draftVersion: 1 });
        }
        if (pathname.endsWith('/offline-sign')) {
          const body = JSON.parse(request.body);
          const handoverId = pathname.split('/').at(-2);
          sent.push({ action: 'sign', id: handoverId, version: body.version });
          return Response.json({ id: body.offlineId, handoverId, status: 'SIGNED', version: 2 });
        }
        return new Response(null, { status: 403 });
      },
    };
    const prepared = createOfflineTasks(settings);
    let draftId;
    try {
      await prepared.synchronize(false);
      const [draft] = prepared.queueNursingHandover({
        toNurseId: 'incoming', shift: 'DAY', shiftDate: '2026-12-31', summary: 'Transmission fictive', alerts: ['Alerte de test'],
      }).nursingHandovers.pending;
      draftId = draft.id;
      assert.equal(draft.canSignDraft, true);
      prepared.queueNursingHandoverSignature(draftId);
      assert.throws(() => prepared.queueNursingHandoverSignature(draftId));
    } finally {
      prepared.close();
    }
    const reopened = createOfflineTasks(settings);
    t.after(() => reopened.close());
    assert.equal(reopened.readNursingHandovers().pending[0].signaturePrepared, true);
    await reopened.synchronize(false);
    const first = { action: 'draft', id: draftId, alerts: ['Alerte de test'] };
    if (refuseDraft) {
      assert.deepEqual(sent, [first]);
      assert.match(reopened.readNursingHandovers().signatureReviews[0].reviewReason, /brouillon a été refusé/);
      assert.equal(reopened.readNursingHandovers().pending[0].status, 'failed');
    } else {
      assert.deepEqual(sent, [first, { action: 'sign', id: draftId, version: 1 }]);
      assert.deepEqual(reopened.readNursingHandovers().pendingSignatures, []);
    }
  });
}

test('un appel préparé est conservé sans changer le ticket ni le transmettre automatiquement', async (t) => {
  const options = fixture();
  let writes = 0;
  let candidateId = 'first';
  const calls = [];
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test',
    fetch: async (url, request) => {
      if (request?.method) writes++;
      const { pathname } = new URL(url);
      if (pathname.endsWith('/reception/call-next')) {
        const body = JSON.parse(request.body);
        calls.push(body);
        if (calls.length === 1) throw new Error('Réponse perdue');
        return Response.json({ id: body.offlineId, encounterId: body.expectedEncounterId, status: 'CALLED' });
      }
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/reception/waiting-room/offline')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital', scope: 'practitioner', callCandidateId: candidateId,
        rows: [{ id: 'first', version: 2, status: 'WAITING', queueNumber: 'Q-010' },
          { id: 'second', version: 1, status: 'WAITING', queueNumber: 'Q-011' }],
      });
      return new Response(null, { status: 403 });
    },
  };
  const prepared = createOfflineTasks(settings);
  try {
    await prepared.synchronize(false);
    assert.throws(() => prepared.prepareWaitingRoomCall('second', 1));
    assert.throws(() => prepared.prepareWaitingRoomCall('first', 1));
    prepared.prepareWaitingRoomCall('first', 2);
  } finally {
    prepared.close();
  }
  const reopened = createOfflineTasks(settings);
  t.after(() => reopened.close());
  const call = reopened.readPreparedWaitingRoomCall('staff');
  assert.equal(call.expectedEncounterId, 'first');
  assert.equal(call.expectedVersion, 2);
  assert.equal(reopened.readPreparedWaitingRoomCall('other'), null);
  await reopened.synchronize(false);
  assert.equal(writes, 0);
  assert.equal(reopened.readLocalWaitingRoom().rows[0].status, 'WAITING');
  reopened.clearPreparedWaitingRoomCall(call.id, 'other');
  assert.ok(reopened.readPreparedWaitingRoomCall('staff'));
  reopened.clearPreparedWaitingRoomCall(call.id);
  assert.equal(reopened.readPreparedWaitingRoomCall('staff'), null);
  reopened.prepareWaitingRoomCall('first', 2);
  reopened.clearPreparedWaitingRoomCall(call.id);
  assert.ok(reopened.readPreparedWaitingRoomCall('staff'));
  candidateId = 'second';
  await reopened.synchronize(false, true);
  assert.equal(reopened.readPreparedWaitingRoomCall('staff'), null);
  candidateId = 'first';
  await reopened.synchronize(false, true);
  assert.equal(reopened.readPreparedWaitingRoomCall('staff'), null);
  assert.equal(writes, 0);
  reopened.prepareWaitingRoomCall('first', 2);
  const queued = reopened.readPreparedWaitingRoomCall('staff');
  reopened.queuePreparedWaitingRoomCall(queued.id);
  assert.equal(reopened.readPreparedWaitingRoomCall('staff'), null);
  assert.equal(reopened.readLocalWaitingRoom().rows[0].status, 'WAITING');
  await reopened.synchronize(false);
  assert.equal(reopened.snapshot().waitingRoomCalls[0].status, 'pending');
  await reopened.synchronize(false);
  assert.deepEqual(calls, [calls[0], calls[0]]);
  assert.equal(calls[0].expectedEncounterId, 'first');
  assert.equal(calls[0].expectedVersion, 2);
  assert.equal(reopened.readLocalWaitingRoom().rows[0].status, 'CALLED');
  assert.deepEqual(reopened.snapshot().waitingRoomCalls, []);
});

test('transmet une confirmation infirmière conservée dans SQLite après redémarrage', async (t) => {
  const options = fixture();
  const now = () => new Date(2026, 11, 31, 11).getTime();
  const time = '2026-12-31T10:05';
  const submissions = [];
  let scheduled = true;
  let refuse = false;
  const settings = { ...options, file: options.legacyFile, origin: 'https://example.test', now,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'nurse', organizationId: 'hospital' });
      if (pathname.endsWith('/nursing/medications/offline-schedule')) return Response.json({
        ownerId: 'nurse', organizationId: 'hospital', rows: scheduled ? [{ id: 'planned', version: 2, medicine: 'Fictif' }] : [],
      });
      if (pathname.endsWith('/planned/administer')) {
        assert.equal(request.method, 'PATCH');
        const body = JSON.parse(request.body);
        submissions.push(body);
        if (refuse) return new Response(null, { status: 409 });
        if (submissions.length === 1) throw new Error('Réponse perdue');
        return Response.json({ id: body.offlineId, administrationId: 'planned', status: 'ADMINISTERED' });
      }
      return new Response(null, { status: 403 });
    },
  };
  let desktop = createOfflineTasks(settings);
  t.after(() => desktop.close());
  await desktop.synchronize(false);
  desktop.saveNursingMedicationScan('planned', 2, { scannedBarcode: 'QA-LOT', administeredAt: time }, 'nurse');
  assert.equal(desktop.queueNursingMedicationConfirmation('planned', 2).nursingMedicationSchedule.rows[0].confirmationStatus, 'pending');
  assert.throws(() => desktop.queueNursingMedicationConfirmation('planned', 2));
  await desktop.synchronize(false);
  assert.equal(desktop.readNursingMedicationSchedule().rows[0].confirmationStatus, 'pending');
  desktop.close();
  desktop = createOfflineTasks(settings);
  await desktop.synchronize(false);
  assert.equal(submissions.length, 2);
  assert.deepEqual(submissions[0], submissions[1]);
  assert.equal(submissions[1].administeredAt, new Date(time).toISOString());
  assert.deepEqual(desktop.readNursingMedicationSchedule().rows, []);

  await desktop.synchronize(false, true);
  desktop.saveNursingMedicationScan('planned', 2, { scannedBarcode: 'QA-LOT', administeredAt: time }, 'nurse');
  desktop.queueNursingMedicationConfirmation('planned', 2);
  scheduled = false;
  refuse = true;
  await desktop.synchronize(false, true);
  assert.deepEqual(desktop.readNursingMedicationSchedule().rows, []);
  const [review] = desktop.snapshot().nursingMedicationReviews;
  assert.equal(review.medicine, 'Fictif');
  desktop.close();
  desktop = createOfflineTasks(settings);
  assert.equal(desktop.snapshot().nursingMedicationReviews[0].id, review.id);
  assert.deepEqual(desktop.dismissNursingMedicationReview(review.id).nursingMedicationReviews, []);
});
