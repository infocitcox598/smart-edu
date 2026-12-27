/**
 * Smart Edu — Promise-based IndexedDB Database Engine
 * Database Name: SmartEduDB | Initial Version: 1
 * Keeps all academic records strictly inside the user's browser device.
 */

import { DB_NAME, DB_VERSION, MIGRATIONS, STORE_NAMES } from './db-schema.js';

let dbInstance = null;
let openPromise = null;
let lastMigrationInfo = null;

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

/**
 * Initializes and opens SmartEduDB with schema creation and safe migrations.
 */
export function initDatabase() {
  if (dbInstance) return Promise.resolve(dbInstance);
  if (openPromise) return openPromise;

  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is not supported in this browser.'));
  }

  openPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      const tx = event.target.transaction;
      const oldVersion = event.oldVersion || 0;
      const newVersion = event.newVersion || DB_VERSION;

      for (let v = oldVersion + 1; v <= newVersion; v += 1) {
        if (typeof MIGRATIONS[v] === 'function') {
          MIGRATIONS[v](db, tx);
        }
      }

      if (oldVersion > 0 && newVersion > oldVersion) {
        lastMigrationInfo = { from: oldVersion, to: newVersion, timestamp: new Date().toISOString() };
      }
    };

    request.onsuccess = (event) => {
      const db = event.target.result;
      db.onversionchange = () => {
        db.close();
        dbInstance = null;
        openPromise = null;
      };
      db.onclose = () => {
        dbInstance = null;
        openPromise = null;
      };
      dbInstance = db;
      resolve(db);
    };

    request.onerror = () => {
      openPromise = null;
      reject(request.error || new Error('Could not open SmartEduDB.'));
    };

    request.onblocked = () => {
      openPromise = null;
      reject(new Error('Database upgrade is blocked by another open Smart Edu tab. Please close other tabs and reload.'));
    };
  });

  return openPromise;
}

export function consumeLastMigrationInfo() {
  const info = lastMigrationInfo;
  lastMigrationInfo = null;
  return info;
}

export function closeDatabase() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    openPromise = null;
  }
}

function assertStore(storeName) {
  if (!STORE_NAMES.includes(storeName)) {
    throw new Error(`Unknown object store: ${storeName}`);
  }
}

export async function runTransaction(storeNames, mode, callback) {
  const db = await initDatabase();
  const names = Array.isArray(storeNames) ? storeNames : [storeNames];
  names.forEach(assertStore);
  const tx = db.transaction(names, mode);
  const result = await callback(tx);
  await transactionDone(tx);
  return result;
}

export async function add(storeName, record) {
  assertStore(storeName);
  const db = await initDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  const key = await requestToPromise(tx.objectStore(storeName).add(record));
  await transactionDone(tx);
  return key;
}

export async function put(storeName, record) {
  assertStore(storeName);
  const db = await initDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  const key = await requestToPromise(tx.objectStore(storeName).put(record));
  await transactionDone(tx);
  return key;
}

export async function get(storeName, key) {
  assertStore(storeName);
  const db = await initDatabase();
  const tx = db.transaction(storeName, 'readonly');
  const result = await requestToPromise(tx.objectStore(storeName).get(key));
  return result ?? null;
}

export async function getAll(storeName) {
  assertStore(storeName);
  const db = await initDatabase();
  const tx = db.transaction(storeName, 'readonly');
  return requestToPromise(tx.objectStore(storeName).getAll());
}

export async function getByIndex(storeName, indexName, query) {
  assertStore(storeName);
  const db = await initDatabase();
  const tx = db.transaction(storeName, 'readonly');
  const index = tx.objectStore(storeName).index(indexName);
  return requestToPromise(index.getAll(query));
}

export async function count(storeName) {
  assertStore(storeName);
  const db = await initDatabase();
  const tx = db.transaction(storeName, 'readonly');
  return requestToPromise(tx.objectStore(storeName).count());
}

export async function remove(storeName, key) {
  assertStore(storeName);
  const db = await initDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  await requestToPromise(tx.objectStore(storeName).delete(key));
  await transactionDone(tx);
}

export async function clear(storeName) {
  assertStore(storeName);
  const db = await initDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  await requestToPromise(tx.objectStore(storeName).clear());
  await transactionDone(tx);
}

export async function bulkPut(storeName, records) {
  assertStore(storeName);
  if (!Array.isArray(records) || records.length === 0) return 0;
  const db = await initDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  for (const item of records) {
    store.put(item);
  }
  await transactionDone(tx);
  return records.length;
}

/**
 * Efficient cursor-based pagination (designed for 5,000+ student records on low-memory Android devices).
 */
export async function getPaginated(storeName, { offset = 0, limit = 50, direction = 'prev', indexName = null } = {}) {
  assertStore(storeName);
  const db = await initDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const source = indexName ? store.index(indexName) : store;
    const items = [];
    let skipped = false;

    const req = source.openCursor(null, direction);
    req.onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) {
        resolve(items);
        return;
      }
      if (!skipped && offset > 0) {
        skipped = true;
        cursor.advance(offset);
        return;
      }
      items.push(cursor.value);
      if (items.length >= limit) {
        resolve(items);
        return;
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error || new Error('Pagination cursor failed.'));
  });
}

/**
 * Counts records across all 18 object stores in a single read-only transaction.
 */
export async function getStoreCounts() {
  const db = await initDatabase();
  const tx = db.transaction(STORE_NAMES, 'readonly');
  const counts = {};
  await Promise.all(
    STORE_NAMES.map(async (name) => {
      counts[name] = await requestToPromise(tx.objectStore(name).count());
    }),
  );
  return counts;
}

/**
 * Exports every object store snapshot inside one consistent read-only transaction.
 */
export async function exportAllStores() {
  const db = await initDatabase();
  const tx = db.transaction(STORE_NAMES, 'readonly');
  const data = {};
  await Promise.all(
    STORE_NAMES.map(async (name) => {
      data[name] = await requestToPromise(tx.objectStore(name).getAll());
    }),
  );
  return data;
}

/**
 * Replaces object store contents atomically in a single readwrite transaction.
 * If any record fails, IndexedDB rolls back the entire transaction automatically.
 */
export async function replaceAllStores(storeDataMap, { preserveSettingsKeys = [] } = {}) {
  const db = await initDatabase();
  const tx = db.transaction(STORE_NAMES, 'readwrite');
  const preservedSettings = [];

  if (preserveSettingsKeys.length > 0) {
    const settingsStore = tx.objectStore('settings');
    for (const key of preserveSettingsKeys) {
      const existing = await requestToPromise(settingsStore.get(key));
      if (existing) preservedSettings.push(existing);
    }
  }

  for (const name of STORE_NAMES) {
    const store = tx.objectStore(name);
    store.clear();
    const rows = Array.isArray(storeDataMap[name]) ? storeDataMap[name] : [];
    for (const row of rows) {
      if (row && typeof row === 'object') {
        store.put(row);
      }
    }
  }

  if (preservedSettings.length > 0) {
    const settingsStore = tx.objectStore('settings');
    for (const item of preservedSettings) {
      settingsStore.put(item);
    }
  }

  await transactionDone(tx);
}

/**
 * Database object export for clean module imports.
 */
export const db = {
  init: initDatabase,
  close: closeDatabase,
  add,
  put,
  get,
  getAll,
  getByIndex,
  count,
  delete: remove,
  clear,
  bulkPut,
  getPaginated,
  getStoreCounts,
  exportAllStores,
  replaceAllStores,
  runTransaction,
  consumeLastMigrationInfo,
};
