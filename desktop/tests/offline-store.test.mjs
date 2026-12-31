import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createOfflineStore } from '../src/offline-store.js';
import { createOfflineTasks } from '../src/offline-tasks.js';
import { createHash } from 'node:crypto';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'doclyn-sqlite-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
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
  const options = fixture(t);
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

test('annule un import incomplet et permet une reprise ultérieure', (t) => {
  const options = fixture(t);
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
  const options = fixture(t);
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
  const options = fixture(t);
  options.safeStorage.isEncryptionAvailable = () => false;
  const store = createOfflineStore(options);
  assert.equal(store.read(), null);
  assert.throws(() => store.write(oldState), /stockage protégé/);
  assert.throws(() => readFileSync(options.databaseFile), { code: 'ENOENT' });
  store.close();
});

test('met à niveau SQLite v1 sans perdre les opérations et sépare les lignes des répertoires', (t) => {
  const options = fixture(t);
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
  assert.equal(v2.prepare('PRAGMA user_version').get().user_version, 5);
  assert.equal(v2.prepare("SELECT count(*) AS count FROM local_replica_rows WHERE dataset='patientIndex'").get().count, 1);
  store.write({ ...state, patientIndex: null });
  assert.equal(v2.prepare("SELECT count(*) AS count FROM local_replica_rows WHERE dataset='patientIndex'").get().count, 0);
  assert.deepEqual(store.read().pending, state.pending);
  v2.close();
  store.close();
});

test('ne rechiffre que les lignes modifiées et charge une liste par sa clé', (t) => {
  const options = fixture(t);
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
  const options = fixture(t);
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
  const options = fixture(t);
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
  const options = fixture(t);
  const seenPatients = new Set();
  const examId = 'e004e142-e4bc-4512-b174-fe89be636c46';
  const image = Buffer.from('89504e470d0a1a0a00000000', 'hex');
  const invoiceId = 'c446577e-96fb-4bbc-9f5b-195101c58dea';
  const pdf = Buffer.from('%PDF-1.7\n', 'ascii');
  const documentId = 'd26c3f51-fa07-4b0f-b7b1-4af12569f7e6';
  const documentFileId = 'e0defa76-7df3-41b9-9f2e-75ba4765fa00';
  const deliveryUrl = 'https://res.cloudinary.com/demo/raw/upload/document.pdf';
  let documentDownloads = 0;
  let patientPdfSubmission;
  let patientDicomSubmission;
  const newDicomId = 'd3e8e23f-2b1a-466c-a1ee-b5340c6a3eda';
  const newDocumentId = '119e07f8-ec65-4d95-b075-5bccc32afd89';
  let invoiceDownloads = 0;
  let imagingSubmission;
  let reportSubmission;
  let imageSubmission;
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
  const connected = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => now,
    fetch: async (url, options) => {
      if (url === deliveryUrl) {
        documentDownloads++;
        assert.equal(options.credentials, 'omit');
        return new Response(pdf, { headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (url === dicomUrl) return new Response(dicom, { headers: { 'Content-Type': 'application/octet-stream' } });
      const { pathname, searchParams } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/patients/offline-index')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital',
        patients: searchParams.get('after') ? [{ id: 'second', name: 'Second' }] : [{ id: 'first', name: 'Premier' }],
        truncated: !searchParams.get('after'), nextCursor: searchParams.get('after') ? null : 'first',
      });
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
      if (pathname.endsWith(`/files/${documentFileId}/download-url`)) return Response.json({
        file: { id: documentFileId, patientId: 'first', organizationId: 'hospital', contentType: 'application/pdf', size: pdf.length },
        url: deliveryUrl,
      });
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
          return Response.json({ id: options.body.get('offlineId'), documentId: newDicomId });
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
        return Response.json({ id: options.body.get('offlineId'), attached: true });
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
      if (pathname.endsWith(`/${examId}/exam-image`)) return new Response(image, { headers: { 'Content-Type': 'image/png' } });
      const patientId = searchParams.get('patientId');
      if (!patientId) return new Response(null, { status: 403 });
      seenPatients.add(patientId);
      if (pathname.endsWith('/imaging/orders') && patientId === 'first') {
        return Response.json({ data: [
          ...Array.from({ length: 12 }, (_, index) => ({ id: `order-${index}`, patientId, hasExamImage: false })),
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
        meta: { pages: 2 },
      });
      const sections = {
        '/appointments': { id: 'appointment', reason: 'Suivi' },
        '/prescriptions': { id: 'prescription', items: [{ medicationName: 'Produit fictif', dose: 'Dose fictive', instructions: 'Consigne fictive' }] },
        '/admissions': { id: admissionId, wardName: 'Service fictif' },
        '/laboratory/orders': { id: labOrderId, tests: [{ code: 'NFS', name: 'Numération sanguine' }],
          status: patientId === 'first' ? 'COLLECTED' : 'ORDERED', canStartOffline: patientId === 'first', version: 3 },
      };
      const endpoint = Object.keys(sections).find((key) => pathname.endsWith(key));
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
      now += 15 * 60 * 1000;
      await connected.synchronize(false);
      await waitForCopy(() => readInvoice()
        && prepared.readPatientFile(oldState, 'first', `document:${dicomId}:${dicomFileId}`, now + 1)?.data
        && prepared.readPatientHistory(oldState, 'second')?.labResults?.savedAt === now
        && documentDownloads === 2,
      'La facture doit être préparée automatiquement après une erreur temporaire');
      assert.equal(invoiceDownloads, 2);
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
      assert.equal(connected.queueImagingImage('first', reportOrderId, image.toString('base64')), true);
      assert.throws(() => connected.queueImagingImage('first', reportOrderId, image.toString('base64')));
      assert.deepEqual(connected.readExamImage('first', reportOrderId, 'staff'), { type: 'image/png', data: image.toString('base64') });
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
      const pendingPdf = connected.queuePatientDocument('first', 'PDF fictif ajouté', 'OTHER', pdf.toString('base64'));
      assert.equal(connected.readLocalPatient('first').history.documents.rows[0].localDocumentStatus, 'pending');
      assert.deepEqual(connected.readDocumentAttachment('first', pendingPdf, 'staff'), { type: 'application/pdf', data: pdf.toString('base64') });
      assert.throws(() => connected.queuePatientDocument('first', 'DICOM fictif', 'INVALID', dicom.toString('base64')));
      const pendingDicom = connected.queuePatientDocument('first', 'DICOM fictif', 'IMAGING_REPORT', dicom.toString('base64'));
      assert.deepEqual(connected.readDocumentAttachment('first', pendingDicom, 'staff'),
        { type: 'application/dicom', data: dicom.toString('base64') });
      assert.throws(() => connected.queueLabValidation('first', validationId));
      await connected.synchronize(false);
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
    assert.deepEqual(history.consultations.rows, [{ id: 'c1', status: 'OPEN' }, { id: 'c2', status: 'OPEN' }]);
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
  assert.equal(documentDownloads, 2);
  assert.deepEqual(offline.readDocumentAttachment('first', documentId, 'staff'), { type: 'application/pdf', data: pdf.toString('base64') });
  assert.equal(offline.readDocumentAttachment('second', documentId, 'staff'), null);
  assert.equal(offline.readDocumentAttachment('first', documentId, 'other'), null);
  assert.deepEqual(offline.readDocumentAttachment('first', dicomId, 'staff'), { type: 'application/dicom', data: dicom.toString('base64') });
  assert.equal(offline.readDocumentAttachment('second', dicomId, 'staff'), null);
  assert.equal(networkAttempts, 0);
  assert.equal(offline.readLocalPatient('absent'), null);
  now += 8 * 60 * 60 * 1000;
  assert.deepEqual(offline.readLocalPatientHistory('first'), {});
  assert.equal(offline.readInvoicePdf('first', invoiceId, 'staff'), null);
  offline.lock();
  const verification = createOfflineStore(options);
  assert.equal(verification.readPatientHistory(oldState, 'first'), null);
  verification.close();
});

test('prépare automatiquement un nouveau poste même si le compte ne peut pas consulter les tâches', async (t) => {
  const options = fixture(t);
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
  const options = fixture(t);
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
  const options = fixture(t);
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
  const options = fixture(t);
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
  const options = fixture(t);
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
  const options = fixture(t);
  const item = '02abce55-6152-458a-b351-722886bffb4c';
  let payload;
  let attempts = 0;
  const offline = createOfflineTasks({
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/inventory/items/offline-stock')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital',
        rows: [{ id: item, name: 'Article fictif', quantity: '2.5', version: 4 }],
      });
      if (pathname.endsWith('/inventory/items/movements')) {
        const current = JSON.parse(request.body);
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
});

test('masque les listes locales de pharmacie et transmet une remise déjà enregistrée', async (t) => {
  const options = fixture(t);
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
  const options = fixture(t);
  const patientId = '2b327195-2a5e-47d2-8479-ee41c0268935';
  const encounterId = '85bc925a-e631-4e26-afc1-bb4463955c77';
  let payload;
  const machine = '10915d41-de7e-4b22-a4c3-f220b1f561bd';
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
      if (pathname.endsWith(`/specialties/offline-history/${patientId}`)) return Response.json({
        creatable: ['nutrition', 'dialysis'], dialysisMachines: [{ id: machine, code: 'QA', name: 'Machine fictive' }], data: [{ id: encounterId, patientId, specialty: 'nutrition', canRecordStep: false, canChangeStatus: true, updatedAt: '2026-12-30T11:55:00Z', status: 'SCHEDULED',
          title: 'Suivi fictif', steps: [{ key: 'assessment', label: 'Évaluation', entry: null, repeatable: false }] }], meta: { pages: 1 },
      });
      if (pathname.endsWith('/specialties/dialysis/encounters')) {
        dialysisPayload = JSON.parse(request.body);
        return new Response(null, { status: 409 });
      }
      if (pathname.endsWith('/specialties/nutrition/encounters')) {
        assert.equal(request.method, 'POST');
        const body = JSON.parse(request.body);
        assert.equal(body.patientId, patientId);
        return Response.json({ id: body.offlineId, encounter: {
          id: createdId, title: body.title, specialty: 'nutrition', status: 'SCHEDULED', steps: [], scheduledAt: body.scheduledAt,
        } });
      }
      if (pathname.endsWith(`/specialties/nutrition/encounters/${encounterId}`)) {
        assert.equal(request.method, 'PATCH');
        const body = JSON.parse(request.body);
        assert.equal(body.expectedUpdatedAt, body.status === 'IN_PROGRESS' ? '2026-12-30T11:55:00Z' : '2026-12-30T12:00:00Z');
        return Response.json({ id: body.offlineId, status: body.status, updatedAt: '2026-12-30T11:59:00Z' });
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
  assert.equal(offline.queueSpecialtyStatus(patientId, encounterId, 'IN_PROGRESS'), true);
  await offline.synchronize(false);
  assert.equal(encounter().status, 'IN_PROGRESS');
  assert.equal(dialysisPayload.dialysisMachineId, machine);
  assert.equal(dialysisPayload.plannedMinutes, 90);
  assert.equal(offline.readLocalPatient(patientId).history.specialties.pendingCreates.find(({ specialty }) => specialty === 'dialysis').status, 'failed');
  assert.equal(offline.readLocalPatient(patientId).history.specialties.rows.find(({ id }) => id === createdId).title, planned.title);
  assert.throws(() => offline.queueSpecialtyStatus(patientId, encounterId, 'COMPLETED'));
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
});

test('prépare une demande de banque de sang seulement pour une charge payée et disponible', async (t) => {
  const options = fixture(t);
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
  const options = fixture(t);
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
        ownerId: 'staff', organizationId: 'hospital', rows: [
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
});

test('garde un compte rendu PACS à vérifier si sa version a changé', async (t) => {
  const options = fixture(t);
  let version = 1;
  let submitted;
  let connected = true;
  const settings = {
    ...options, file: options.legacyFile, origin: 'https://example.test', now: () => 1500,
    fetch: async (url, request) => {
      if (!connected) throw new Error('Réseau coupé');
      const { pathname } = new URL(url);
      if (pathname.endsWith('/auth/me')) return Response.json({ id: 'staff', organizationId: 'hospital' });
      if (pathname.endsWith('/imaging-studies/offline-signatures')) return Response.json({
        ownerId: 'staff', organizationId: 'hospital',
        rows: [{ id: 'study', version, requestNumber: 'PACS-QA', patientName: 'Patient fictif' }],
      });
      if (pathname.endsWith('/imaging-studies/study/sign')) {
        assert.equal(request.method, 'PATCH');
        submitted = JSON.parse(request.body);
        if (submitted.version !== version) return new Response(null, { status: 409 });
        return Response.json({ id: submitted.offlineId, studyId: 'study' });
      }
      return new Response(null, { status: 403 });
    },
  };
  let offline = createOfflineTasks(settings);
  t.after(() => offline.close());
  await offline.synchronize(false);
  connected = false;
  assert.throws(() => offline.queuePacsSignature('study', 'Texte', 0));
  offline.queuePacsSignature('study', 'Premier compte rendu fictif', 1);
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
  assert.throws(() => offline.queuePacsSignature('study', 'Copie périmée', 1));
  await offline.synchronize(false);
  offline.queuePacsSignature('study', 'Compte rendu revu', 2);
  await offline.synchronize(false);
  assert.equal(submitted.finalReport, 'Compte rendu revu');
  assert.deepEqual(offline.readLocalPacsSignatures().pending, []);
  assert.deepEqual(offline.readLocalPacsSignatures().copy.rows, []);
});

test('une saisie depuis la messagerie ouverte utilise uniquement la copie du compte connecté', async (t) => {
  const options = fixture(t);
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
});

test('transmet une tâche personnelle et un événement saisis depuis les formulaires ouverts', async (t) => {
  const options = fixture(t);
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
  const options = fixture(t);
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
