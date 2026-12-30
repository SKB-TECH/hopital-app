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
  let invoiceDownloads = 0;
  let imagingSubmission;
  let labSubmission;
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
      if (pathname.endsWith(`/files/${documentFileId}/download-url`)) return Response.json({
        file: { id: documentFileId, patientId: 'first', organizationId: 'hospital', contentType: 'application/pdf', size: pdf.length },
        url: deliveryUrl,
      });
      if (pathname.endsWith(`/files/${dicomFileId}/download-url`)) return Response.json({
        file: { id: dicomFileId, patientId: 'first', organizationId: 'hospital', contentType: 'application/dicom', size: dicom.length },
        url: dicomUrl,
      });
      if (pathname.endsWith('/emr/documents')) return Response.json({ data: [{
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
      if (pathname.endsWith(`/laboratory/orders/${labOrderId}/offline-start`)) {
        assert.equal(options.method, 'PATCH');
        labSubmission = JSON.parse(options.body);
        return Response.json({ id: labSubmission.offlineId });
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
        '/admissions': { id: 'admission', wardName: 'Service fictif' },
        '/laboratory/orders': { id: labOrderId, tests: [{ code: 'NFS', name: 'Numération sanguine' }],
          status: patientId === 'first' ? 'COLLECTED' : 'ORDERED', canStartOffline: patientId === 'first', version: 3 },
      };
      const endpoint = Object.keys(sections).find((key) => pathname.endsWith(key));
      if (endpoint && patientId) return Response.json({ data: [{ ...sections[endpoint], patientId }], meta: { pages: 1 } });
      if (pathname.endsWith('/laboratory/results')) return Response.json({ data: [
        { id: 'valid', patientId, validatedAt: '2026-12-30T12:00:00Z', result: { value: '8', unit: 'g/L', attachment: 'not copied' } },
        { id: 'draft', patientId, result: { value: '9' } },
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
      assert.equal(connected.readLocalPatient('first').history.lab.rows[0].localExamStart, 'pending');
      await connected.synchronize(false);
      assert.equal(imagingSubmission.version, 2);
      assert.equal(imagingSubmission.offlineOwnerId, 'staff');
      assert.equal(labSubmission.version, 3);
      assert.equal(labSubmission.offlineOwnerId, 'staff');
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
    assert.equal(history.documents.rows[0].title, 'Document fictif');
    assert.deepEqual(history.labResults.rows, [
      { id: 'valid', validatedAt: '2026-12-30T12:00:00Z', result: { value: '8', unit: 'g/L' } },
    ]);
    assert.equal(history.billing?.rows.find(({ status }) => status === 'PAID')?.id, patientId === 'first' ? invoiceId : undefined);
  }
  const firstRecord = offline.readLocalPatient('first');
  const localExam = firstRecord.history.imaging.rows.find(({ id }) => id === examId);
  assert.equal(localExam.localFileStatus, 'available');
  assert.equal(localExam.status, 'IN_PROGRESS');
  assert.equal(firstRecord.history.billing.rows.find(({ id }) => id === invoiceId).localFileStatus, 'available');
  assert.equal(firstRecord.history.documents.rows[0].localFileStatus, 'available');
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
