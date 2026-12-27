/**
 * Smart Edu — Database Schema & Version Registry
 * Defines the IndexedDB structure (SmartEduDB) and migration hooks
 * so future phases can evolve stores safely without data loss.
 */

export const APP_NAME = 'Smart Edu';
export const APP_TAGLINE = 'Smart Result Management System';
export const APP_VERSION = '1.0.0';
export const APP_BUILD_PHASE = 'Phase 01';
export const DB_NAME = 'SmartEduDB';
export const DB_VERSION = 1;
export const BACKUP_FORMAT_ID = 'smart-edu-backup';

/**
 * Exact 18 object stores required for the Smart Edu modular architecture.
 */
export const STORE_DEFINITIONS = [
  {
    name: 'institutions',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'code', keyPath: 'code', options: { unique: false } },
      { name: 'eiin', keyPath: 'eiin', options: { unique: false } },
      { name: 'isPrimary', keyPath: 'isPrimary', options: { unique: false } },
    ],
  },
  {
    name: 'academicYears',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'name', keyPath: 'name', options: { unique: false } },
      { name: 'isCurrent', keyPath: 'isCurrent', options: { unique: false } },
      { name: 'status', keyPath: 'status', options: { unique: false } },
    ],
  },
  {
    name: 'classes',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'academicYearId', keyPath: 'academicYearId', options: { unique: false } },
      { name: 'order', keyPath: 'order', options: { unique: false } },
      { name: 'code', keyPath: 'code', options: { unique: false } },
    ],
  },
  {
    name: 'sections',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'classId', keyPath: 'classId', options: { unique: false } },
      { name: 'name', keyPath: 'name', options: { unique: false } },
    ],
  },
  {
    name: 'groups',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'name', keyPath: 'name', options: { unique: false } },
      { name: 'code', keyPath: 'code', options: { unique: false } },
    ],
  },
  {
    name: 'subjects',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'code', keyPath: 'code', options: { unique: false } },
      { name: 'classId', keyPath: 'classId', options: { unique: false } },
      { name: 'groupId', keyPath: 'groupId', options: { unique: false } },
    ],
  },
  {
    name: 'students',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'studentCode', keyPath: 'studentCode', options: { unique: false } },
      { name: 'roll', keyPath: 'roll', options: { unique: false } },
      { name: 'classId', keyPath: 'classId', options: { unique: false } },
      { name: 'sectionId', keyPath: 'sectionId', options: { unique: false } },
      { name: 'academicYearId', keyPath: 'academicYearId', options: { unique: false } },
      { name: 'status', keyPath: 'status', options: { unique: false } },
    ],
  },
  {
    name: 'exams',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'academicYearId', keyPath: 'academicYearId', options: { unique: false } },
      { name: 'classId', keyPath: 'classId', options: { unique: false } },
      { name: 'examType', keyPath: 'examType', options: { unique: false } },
      { name: 'status', keyPath: 'status', options: { unique: false } },
    ],
  },
  {
    name: 'examSubjects',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'examId', keyPath: 'examId', options: { unique: false } },
      { name: 'subjectId', keyPath: 'subjectId', options: { unique: false } },
      { name: 'classId', keyPath: 'classId', options: { unique: false } },
    ],
  },
  {
    name: 'marks',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'examId', keyPath: 'examId', options: { unique: false } },
      { name: 'studentId', keyPath: 'studentId', options: { unique: false } },
      { name: 'subjectId', keyPath: 'subjectId', options: { unique: false } },
      { name: 'examStudent', keyPath: ['examId', 'studentId'], options: { unique: false } },
    ],
  },
  {
    name: 'gradingSystems',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'name', keyPath: 'name', options: { unique: false } },
      { name: 'isDefault', keyPath: 'isDefault', options: { unique: false } },
      { name: 'type', keyPath: 'type', options: { unique: false } },
    ],
  },
  {
    name: 'results',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'examId', keyPath: 'examId', options: { unique: false } },
      { name: 'studentId', keyPath: 'studentId', options: { unique: false } },
      { name: 'classId', keyPath: 'classId', options: { unique: false } },
      { name: 'status', keyPath: 'status', options: { unique: false } },
      { name: 'publishedAt', keyPath: 'publishedAt', options: { unique: false } },
    ],
  },
  {
    name: 'meritLists',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'examId', keyPath: 'examId', options: { unique: false } },
      { name: 'classId', keyPath: 'classId', options: { unique: false } },
      { name: 'sectionId', keyPath: 'sectionId', options: { unique: false } },
      { name: 'position', keyPath: 'position', options: { unique: false } },
    ],
  },
  {
    name: 'reportTemplates',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'type', keyPath: 'type', options: { unique: false } },
      { name: 'isDefault', keyPath: 'isDefault', options: { unique: false } },
    ],
  },
  {
    name: 'documents',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'type', keyPath: 'type', options: { unique: false } },
      { name: 'studentId', keyPath: 'studentId', options: { unique: false } },
      { name: 'createdAt', keyPath: 'createdAt', options: { unique: false } },
    ],
  },
  {
    name: 'settings',
    options: { keyPath: 'key' },
    indexes: [],
  },
  {
    name: 'activityLogs',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'actionType', keyPath: 'actionType', options: { unique: false } },
      { name: 'timestamp', keyPath: 'timestamp', options: { unique: false } },
    ],
  },
  {
    name: 'licenses',
    options: { keyPath: 'id' },
    indexes: [
      { name: 'status', keyPath: 'status', options: { unique: false } },
      { name: 'institutionId', keyPath: 'institutionId', options: { unique: false } },
    ],
  },
];

export const STORE_NAMES = STORE_DEFINITIONS.map((s) => s.name);

/**
 * Schema migrations keyed by target version number.
 * Each migration receives (db, transaction) inside onupgradeneeded.
 */
export const MIGRATIONS = {
  1: (db) => {
    for (const def of STORE_DEFINITIONS) {
      if (!db.objectStoreNames.contains(def.name)) {
        const store = db.createObjectStore(def.name, def.options);
        for (const idx of def.indexes) {
          if (!store.indexNames.contains(idx.name)) {
            store.createIndex(idx.name, idx.keyPath, idx.options);
          }
        }
      }
    }
  },
};
