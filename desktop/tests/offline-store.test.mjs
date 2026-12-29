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
  assert.equal(v2.prepare('PRAGMA user_version').get().user_version, 2);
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
  const store = createOfflineStore(options);
  const state = {
    ...oldState, verifiedUntil: 2000,
    patientIndexEnabled: true, patientIndex: { rows: [identity], verifiedUntil: 1900 },
    patientSummaryEnabled: true, patientSummary: { rows: [summary], verifiedUntil: 1700, vitalsIncluded: true },
    patientStaysEnabled: true, patientStays: { rows: [stay, { patientId: 'p2' }], generatedAt: '2026-12-29T08:00:00Z', verifiedUntil: 1800 },
  };
  store.write(state);
  store.close();
  let now = 1500;
  const offline = createOfflineTasks({ ...options, file: options.legacyFile, now: () => now });
  t.after(() => offline.close());
  assert.deepEqual(offline.readPortalPatient('staff', 'p1'), { identity, summary, generatedAt: undefined, stays: [stay], staysGeneratedAt: state.patientStays.generatedAt });
  assert.equal(offline.readPortalPatient('staff', 'p2'), null);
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
