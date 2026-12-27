/**
 * Smart Edu — Backup & Restore Engine
 * Exports complete SmartEduDB JSON snapshots with SHA-256 checksums,
 * validates & previews imported files, and creates an automatic safety backup
 * inside IndexedDB before replacing data on restore.
 */

import { db } from './database.js';
import { APP_NAME, APP_VERSION, DB_VERSION, BACKUP_FORMAT_ID, STORE_NAMES } from './db-schema.js';
import { computeSha256 } from './security.js';
import { validateBackupStructure } from './validation.js';
import { downloadJsonFile, generateId } from './utilities.js';
import { logActivity, ACTIVITY_TYPES } from './activity.js';

const SETTINGS_KEYS = {
  BACKUP_HISTORY: 'backup_history',
  LAST_BACKUP_DATE: 'last_backup_date',
  SAFETY_BACKUP_SNAPSHOT: 'safety_backup_snapshot',
};

function countPayloadRecords(dataMap) {
  const counts = {};
  let total = 0;
  for (const name of STORE_NAMES) {
    const rows = Array.isArray(dataMap[name]) ? dataMap[name] : [];
    counts[name] = rows.length;
    total += rows.length;
  }
  return { counts, total };
}

function buildBackupFilename(institutionNameEn = 'smart-edu') {
  const slug = String(institutionNameEn || 'smart-edu')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32) || 'institution';
  const datePart = new Date().toISOString().slice(0, 10);
  return `smart-edu-backup-${slug}-${datePart}.json`;
}

export async function getBackupMetadata() {
  const [historyRec, lastDateRec, safetyRec] = await Promise.all([
    db.get('settings', SETTINGS_KEYS.BACKUP_HISTORY),
    db.get('settings', SETTINGS_KEYS.LAST_BACKUP_DATE),
    db.get('settings', SETTINGS_KEYS.SAFETY_BACKUP_SNAPSHOT),
  ]);

  return {
    history: Array.isArray(historyRec?.value) ? historyRec.value : [],
    lastBackupDate: lastDateRec?.value || null,
    safetySnapshot: safetyRec?.value || null,
  };
}

async function appendHistory(entry) {
  const existing = await db.get('settings', SETTINGS_KEYS.BACKUP_HISTORY);
  const currentList = Array.isArray(existing?.value) ? existing.value : [];
  const updated = [entry, ...currentList].slice(0, 30);
  await db.put('settings', { key: SETTINGS_KEYS.BACKUP_HISTORY, value: updated });
  return updated;
}

/**
 * Generates a full portable backup archive object + serialized JSON.
 */
export async function buildBackupArchive() {
  const data = await db.exportAllStores();
  const primaryInstitution = Array.isArray(data.institutions) && data.institutions.length > 0
    ? data.institutions[0]
    : null;

  const { counts, total } = countPayloadRecords(data);
  const dataJson = JSON.stringify(data);
  const checksum = await computeSha256(dataJson);

  const archive = {
    format: BACKUP_FORMAT_ID,
    appName: APP_NAME,
    appVersion: APP_VERSION,
    schemaVersion: DB_VERSION,
    institutionId: primaryInstitution?.id || null,
    institutionNameEn: primaryInstitution?.nameEn || '',
    institutionNameBn: primaryInstitution?.nameBn || '',
    exportedAt: new Date().toISOString(),
    totalRecords: total,
    recordCounts: counts,
    checksum: checksum ? { algorithm: 'SHA-256', value: checksum } : null,
    // Reserved header for future password-protected AES-GCM encrypted backups
    encryption: {
      encrypted: false,
      algorithm: null,
      version: 1,
    },
    data,
  };

  return {
    archive,
    json: JSON.stringify(archive, null, 2),
    fileName: buildBackupFilename(primaryInstitution?.nameEn),
    totalRecords: total,
    sizeBytes: new Blob([JSON.stringify(archive, null, 2)]).size,
  };
}

/**
 * Exports full IndexedDB backup and triggers browser download.
 */
export async function exportBackup() {
  const built = await buildBackupArchive();
  downloadJsonFile(built.fileName, built.json);

  const now = new Date().toISOString();
  await db.put('settings', { key: SETTINGS_KEYS.LAST_BACKUP_DATE, value: now });
  await appendHistory({
    id: generateId('bkp'),
    type: 'export',
    timestamp: now,
    totalRecords: built.totalRecords,
    sizeBytes: built.sizeBytes,
    fileName: built.fileName,
    schemaVersion: DB_VERSION,
  });

  await logActivity(
    ACTIVITY_TYPES.BACKUP_EXPORTED,
    `Exported full JSON backup (${built.totalRecords} records).`,
    { fileName: built.fileName, totalRecords: built.totalRecords },
  );

  return built;
}

/**
 * Validates and inspects an uploaded backup object without modifying IndexedDB.
 */
export async function inspectBackupPayload(parsed, { sizeBytes = 0, fileName = 'backup.json' } = {}) {
  const structural = validateBackupStructure(parsed);
  if (!structural.valid) {
    return { valid: false, errors: structural.errors };
  }

  let checksumStatus = 'missing';
  if (parsed.checksum && parsed.checksum.algorithm === 'SHA-256' && parsed.checksum.value) {
    const computed = await computeSha256(JSON.stringify(parsed.data));
    if (computed === null) {
      checksumStatus = 'unavailable';
    } else {
      checksumStatus = computed === parsed.checksum.value ? 'valid' : 'mismatch';
    }
  }

  const primaryInst = Array.isArray(parsed.data.institutions) && parsed.data.institutions.length > 0
    ? parsed.data.institutions[0]
    : null;

  const { counts, total } = countPayloadRecords(parsed.data);

  return {
    valid: true,
    errors: [],
    checksumStatus,
    fileName,
    sizeBytes,
    appVersion: parsed.appVersion || 'unknown',
    schemaVersion: parsed.schemaVersion,
    exportedAt: parsed.exportedAt,
    institutionNameEn: parsed.institutionNameEn || primaryInst?.nameEn || '',
    institutionNameBn: parsed.institutionNameBn || primaryInst?.nameBn || '',
    institutionId: parsed.institutionId || primaryInst?.id || null,
    totalRecords: total,
    recordCounts: counts,
    rawPayload: parsed,
  };
}

/**
 * Saves an automatic safety backup snapshot before restoring,
 * then atomically replaces IndexedDB object stores.
 */
export async function restoreFromInspectedBackup(inspected) {
  if (!inspected || !inspected.valid || !inspected.rawPayload?.data) {
    throw new Error('Cannot restore from an invalid backup preview.');
  }

  // 1. Capture safety snapshot of existing local data (excluding previous safety snapshot to avoid unbounded growth)
  const currentArchive = await buildBackupArchive();
  if (currentArchive.archive?.data?.settings) {
    currentArchive.archive.data.settings = currentArchive.archive.data.settings.filter(
      (entry) => entry.key !== SETTINGS_KEYS.SAFETY_BACKUP_SNAPSHOT,
    );
  }
  const safetyRecord = {
    createdAt: new Date().toISOString(),
    fileName: `safety-before-restore-${new Date().toISOString().slice(0, 10)}.json`,
    totalRecords: currentArchive.totalRecords,
    archive: currentArchive.archive,
  };

  // 2. Replace stores atomically while preserving safety snapshot reference
  await db.replaceAllStores(inspected.rawPayload.data, {
    preserveSettingsKeys: [SETTINGS_KEYS.BACKUP_HISTORY],
  });

  // 3. Store the safety backup snapshot so the administrator can download or inspect it
  await db.put('settings', { key: SETTINGS_KEYS.SAFETY_BACKUP_SNAPSHOT, value: safetyRecord });

  // 4. Record restore history and activity log
  const now = new Date().toISOString();
  await appendHistory({
    id: generateId('bkp'),
    type: 'restore',
    timestamp: now,
    totalRecords: inspected.totalRecords,
    sizeBytes: inspected.sizeBytes,
    fileName: inspected.fileName,
    schemaVersion: inspected.schemaVersion,
  });

  await logActivity(
    ACTIVITY_TYPES.BACKUP_RESTORED,
    `Restored database from ${inspected.fileName} (${inspected.totalRecords} records).`,
    { fileName: inspected.fileName, totalRecords: inspected.totalRecords },
  );

  return { safetyRecord };
}

export function downloadSafetySnapshot(safetySnapshot) {
  if (!safetySnapshot || !safetySnapshot.archive) return false;
  downloadJsonFile(
    safetySnapshot.fileName || 'smart-edu-safety-backup.json',
    JSON.stringify(safetySnapshot.archive, null, 2),
  );
  return true;
}

/**
 * Returns backup reminder state: 'never' | 'overdue' | 'ok'.
 */
export function getBackupReminderState(lastBackupDate) {
  if (!lastBackupDate) return 'never';
  const lastMs = new Date(lastBackupDate).getTime();
  if (Number.isNaN(lastMs)) return 'never';
  const days = (Date.now() - lastMs) / (1000 * 60 * 60 * 24);
  return days >= 7 ? 'overdue' : 'ok';
}
