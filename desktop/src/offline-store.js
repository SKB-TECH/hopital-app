import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const schemaVersion = 6;
const collections = {
  pending: { table: 'local_outbox', key: 'id' },
  drafts: { table: 'local_drafts', key: 'id' },
  tables: { table: 'local_tables', key: 'key' },
};
const replicas = new Set([
  'patientIndex', 'patientSummary', 'patientStays', 'contactsIndex', 'channelsIndex',
  'messageHistory', 'channelHistory', 'alertsIndex', 'calendarIndex',
]);

export function createOfflineStore({ legacyFile, databaseFile = join(dirname(legacyFile), 'doclyn-offline.sqlite'), safeStorage }) {
  let database;
  let closed = false;

  function available() {
    return !closed && safeStorage.isEncryptionAvailable()
      && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend?.() !== 'basic_text');
  }

  function encrypt(value) {
    return safeStorage.encryptString(JSON.stringify(value));
  }

  function decrypt(payload) {
    return JSON.parse(safeStorage.decryptString(Buffer.from(payload)));
  }

  function unchanged(payload, next) {
    return payload && JSON.stringify(decrypt(payload)) === JSON.stringify(next);
  }

  function transaction(db, action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      action();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function putCollection(db, definition, items = []) {
    const { table, key } = definition;
    const current = new Map(db.prepare(`SELECT item_key,position,payload FROM ${table}`).all()
      .map((row) => [row.item_key, row]));
    const insert = db.prepare(`INSERT INTO ${table}(item_key,position,payload) VALUES (?,?,?)
      ON CONFLICT(item_key) DO UPDATE SET position=excluded.position,payload=excluded.payload`);
    const move = db.prepare(`UPDATE ${table} SET position=? WHERE item_key=?`);
    const remove = db.prepare(`DELETE FROM ${table} WHERE item_key=?`);
    for (const [position, item] of items.entries()) {
      const id = item[key];
      const previous = current.get(id);
      if (!unchanged(previous?.payload, item)) insert.run(id, position, encrypt(item));
      else if (previous.position !== position) move.run(position, id);
      current.delete(id);
    }
    for (const id of current.keys()) remove.run(id);
  }

  function putReplica(db, dataset, rows) {
    const current = db.prepare('SELECT position,payload FROM local_replica_rows WHERE dataset=? ORDER BY position').all(dataset);
    const insert = db.prepare(`INSERT INTO local_replica_rows(dataset,position,payload) VALUES (?,?,?)
      ON CONFLICT(dataset,position) DO UPDATE SET payload=excluded.payload`);
    for (const [position, row] of rows.entries()) {
      if (!unchanged(current[position]?.payload, row)) insert.run(dataset, position, encrypt(row));
    }
    if (current.length > rows.length) {
      db.prepare('DELETE FROM local_replica_rows WHERE dataset=? AND position>=?').run(dataset, rows.length);
    }
  }

  function put(db, state) {
    const current = new Map(db.prepare('SELECT key,payload FROM local_snapshots').all().map(({ key, payload }) => [key, payload]));
    const insert = db.prepare(`INSERT INTO local_snapshots(key,payload) VALUES (?,?)
      ON CONFLICT(key) DO UPDATE SET payload=excluded.payload`);
    const remove = db.prepare('DELETE FROM local_snapshots WHERE key=?');
    for (const [key, value] of Object.entries(state)) {
      if (Object.hasOwn(collections, key) || value === undefined) continue;
      const rows = replicas.has(key) && Array.isArray(value?.rows) ? value.rows : null;
      const snapshot = rows ? { ...value, rows: [] } : value;
      if (!unchanged(current.get(key), snapshot)) insert.run(key, encrypt(snapshot));
      if (replicas.has(key)) putReplica(db, key, rows ?? []);
      current.delete(key);
    }
    for (const key of current.keys()) remove.run(key);
    for (const [key, definition] of Object.entries(collections)) putCollection(db, definition, state[key]);
  }

  function readVersionOne(db) {
    const state = Object.fromEntries(db.prepare('SELECT key,payload FROM local_snapshots').all()
      .map(({ key, payload }) => [key, decrypt(payload)]));
    for (const [key, { table }] of Object.entries(collections)) {
      state[key] = db.prepare(`SELECT payload FROM ${table} ORDER BY position`).all().map(({ payload }) => decrypt(payload));
    }
    return Object.keys(state).some((key) => !Object.hasOwn(collections, key)) ? state : null;
  }

  function readLegacyFile() {
    let payload;
    try {
      payload = readFileSync(legacyFile);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    const state = decrypt(payload);
    if (!state?.ownerId || !state.organizationId || !Array.isArray(state.pending) || !Array.isArray(state.tasks)) {
      throw new Error('L’ancien stockage hors ligne est illisible.');
    }
    return state;
  }

  function migrate(db) {
    transaction(db, () => {
      const { user_version: version } = db.prepare('PRAGMA user_version').get();
      if (version > schemaVersion) throw new Error('La base locale nécessite une version plus récente de Doclyn.');
      if (version === schemaVersion) return;
      db.exec(`CREATE TABLE IF NOT EXISTS local_patient_history (
        owner_id TEXT NOT NULL, organization_id TEXT NOT NULL, patient_id TEXT NOT NULL,
        payload BLOB NOT NULL, PRIMARY KEY (owner_id, organization_id, patient_id)
      ) STRICT`);
      if (version === 4) {
        db.exec('ALTER TABLE local_exam_images RENAME TO old_patient_files');
      }
      if (version === 5) {
        db.exec('ALTER TABLE local_patient_files RENAME TO old_patient_files');
      }
      db.exec(`CREATE TABLE IF NOT EXISTS local_patient_files (
        owner_id TEXT NOT NULL, organization_id TEXT NOT NULL, patient_id TEXT NOT NULL, order_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, payload BLOB NOT NULL,
        PRIMARY KEY (owner_id, organization_id, patient_id, order_id)
      ) STRICT`);
      if (version === 4 || version === 5) {
        db.exec(`INSERT INTO local_patient_files
          (owner_id, organization_id, patient_id, order_id, expires_at, updated_at, payload)
          SELECT owner_id, organization_id, patient_id, order_id, expires_at, updated_at, payload
          FROM old_patient_files;
          DROP TABLE old_patient_files;`);
      }
      db.exec('CREATE INDEX IF NOT EXISTS local_patient_files_expiry ON local_patient_files (expires_at)');
      if (version >= 2) {
        db.exec(`PRAGMA user_version = ${schemaVersion}`);
        return;
      }
      const previous = version === 1 ? readVersionOne(db) : readLegacyFile();
      if (version === 1) {
        for (const { table } of Object.values(collections)) db.exec(`DROP TABLE ${table}`);
        db.exec('DELETE FROM local_snapshots');
      } else {
        db.exec('CREATE TABLE local_snapshots (key TEXT PRIMARY KEY, payload BLOB NOT NULL) STRICT');
      }

      for (const { table } of Object.values(collections)) {
        db.exec(`CREATE TABLE ${table} (
          item_key TEXT PRIMARY KEY, position INTEGER NOT NULL, payload BLOB NOT NULL
        ) STRICT`);
      }
      db.exec(`
        CREATE TABLE local_replica_rows (
          dataset TEXT NOT NULL REFERENCES local_snapshots(key) ON DELETE CASCADE,
          position INTEGER NOT NULL,
          payload BLOB NOT NULL,
          PRIMARY KEY (dataset, position)
        ) STRICT;
      `);
      if (previous) put(db, previous);
      db.exec(`PRAGMA user_version = ${schemaVersion}`);
    });
  }

  function open() {
    if (database) return database;
    mkdirSync(dirname(databaseFile), { recursive: true, mode: 0o700 });
    closeSync(openSync(databaseFile, 'a', 0o600));
    const db = new DatabaseSync(databaseFile);
    try {
      db.exec('PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON');
      migrate(db);
      database = db;
      return database;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  function read() {
    if (!available()) return null;
    try {
      const db = open();
      const entries = db.prepare('SELECT key,payload FROM local_snapshots').all();
      if (!entries.length) return null;
      const state = Object.fromEntries(entries.map(({ key, payload }) => [key, decrypt(payload)]));
      for (const { dataset, payload } of db.prepare('SELECT dataset,payload FROM local_replica_rows ORDER BY dataset,position').all()) {
        state[dataset].rows.push(decrypt(payload));
      }
      for (const [key, { table }] of Object.entries(collections)) {
        state[key] = db.prepare(`SELECT payload FROM ${table} ORDER BY position`).all().map(({ payload }) => decrypt(payload));
      }
      return state;
    } catch {
      throw new Error('Le stockage SQLite protégé est inaccessible sur ce compte système.');
    }
  }

  function readDownloadedTable(key, now, lease) {
    if (!available() || typeof key !== 'string') return null;
    const db = open();
    const snapshots = Object.fromEntries(db.prepare(
      "SELECT key,payload FROM local_snapshots WHERE key IN ('tablesEnabled','verifiedUntil')",
    ).all().map((row) => [row.key, decrypt(row.payload)]));
    if (!snapshots.tablesEnabled || !(now < snapshots.verifiedUntil)) return null;
    const row = db.prepare('SELECT payload FROM local_tables WHERE item_key=?').get(key);
    const table = row && decrypt(row.payload);
    return table && table.savedAt <= now && now - table.savedAt < lease ? table : null;
  }

  function readPatientHistory(owner, patientId) {
    if (!available()) return null;
    const row = open().prepare(`SELECT payload FROM local_patient_history
      WHERE owner_id=? AND organization_id=? AND patient_id=?`).get(owner.ownerId, owner.organizationId, patientId);
    return row ? decrypt(row.payload) : null;
  }

  function writePatientHistory(owner, patientId, history) {
    if (!available()) throw new Error('Le stockage protégé du système est inaccessible.');
    open().prepare(`INSERT INTO local_patient_history (owner_id, organization_id, patient_id, payload)
      VALUES (?,?,?,?) ON CONFLICT(owner_id, organization_id, patient_id) DO UPDATE SET payload=excluded.payload`)
      .run(owner.ownerId, owner.organizationId, patientId, encrypt(history));
  }

  function readPatientFile(owner, patientId, fileKey, time) {
    if (!available()) return null;
    const row = open().prepare(`SELECT payload FROM local_patient_files WHERE owner_id=? AND organization_id=?
      AND patient_id=? AND order_id=? AND expires_at>?`).get(owner.ownerId, owner.organizationId, patientId, fileKey, time);
    return row ? decrypt(row.payload) : null;
  }

  function listPatientFileKeys(owner, patientId, time) {
    if (!available()) return [];
    return open().prepare(`SELECT order_id FROM local_patient_files
      WHERE owner_id=? AND organization_id=? AND patient_id=? AND expires_at>?`)
      .all(owner.ownerId, owner.organizationId, patientId, time).map(({ order_id }) => order_id);
  }

  function writePatientFile(owner, patientId, fileKey, image, time, expiresAt) {
    const db = open();
    transaction(db, () => {
      db.prepare('DELETE FROM local_patient_files WHERE expires_at<=?').run(time);
      db.prepare(`INSERT INTO local_patient_files VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(owner_id, organization_id, patient_id, order_id) DO UPDATE SET
        expires_at=excluded.expires_at,
        updated_at=excluded.updated_at, payload=excluded.payload`)
        .run(owner.ownerId, owner.organizationId, patientId, fileKey, expiresAt, time, encrypt(image));
    });
  }

  function removePatientFile(owner, patientId, fileKey) {
    open().prepare('DELETE FROM local_patient_files WHERE owner_id=? AND organization_id=? AND patient_id=? AND order_id=?')
      .run(owner.ownerId, owner.organizationId, patientId, fileKey);
  }

  function clearPatientHistory() {
    if (available()) open().exec('DELETE FROM local_patient_history; DELETE FROM local_patient_files');
  }

  function write(state, { prunePatientHistory = false } = {}) {
    if (!available()) throw new Error('Le stockage protégé du système est inaccessible.');
    const db = open();
    transaction(db, () => {
      put(db, state);
      if (!prunePatientHistory || state.patientIndex?.truncated) return;
      const ids = JSON.stringify(state.patientIndex?.rows.map(({ id }) => id) ?? []);
      for (const table of ['local_patient_history', 'local_patient_files']) {
        db.prepare(`DELETE FROM ${table} WHERE owner_id=? AND organization_id=?
          AND patient_id NOT IN (SELECT value FROM json_each(?) WHERE type='text')`)
          .run(state.ownerId, state.organizationId, ids);
      }
    });
  }

  function close() {
    closed = true;
    database?.close();
    database = undefined;
  }

  return { available, read, readDownloadedTable, readPatientHistory, writePatientHistory, clearPatientHistory, readPatientFile, listPatientFileKeys, writePatientFile, removePatientFile, write, close };
}
