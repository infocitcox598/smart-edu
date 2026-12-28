/**
 * Smart Edu — Activity Logging Service
 * Records system-level events inside SmartEduDB.activityLogs.
 * Never logs sensitive student personal details or marks.
 */

import { db } from './database.js';
import { generateId } from './utilities.js';

export const ACTIVITY_TYPES = {
  INSTITUTION_CREATED: 'INSTITUTION_CREATED',
  INSTITUTION_UPDATED: 'INSTITUTION_UPDATED',
  BACKUP_EXPORTED: 'BACKUP_EXPORTED',
  BACKUP_RESTORED: 'BACKUP_RESTORED',
  SETTINGS_CHANGED: 'SETTINGS_CHANGED',
  MERIT_SETTINGS_UPDATED: 'MERIT_SETTINGS_UPDATED',
  ACADEMIC_UPDATED: 'ACADEMIC_UPDATED',
  EXAMS_UPDATED: 'EXAMS_UPDATED',
  SUBJECTS_UPDATED: 'SUBJECTS_UPDATED',
  STUDENTS_UPDATED: 'STUDENTS_UPDATED',
  MARKS_UPDATED: 'MARKS_UPDATED',
  RESULTS_UPDATED: 'RESULTS_UPDATED',
  REPORT_EXPORTED: 'REPORT_EXPORTED',
  DATABASE_MIGRATION: 'DATABASE_MIGRATION',
};

export async function logActivity(actionType, description, meta = {}) {
  try {
    const entry = {
      id: generateId('act'),
      actionType,
      description,
      timestamp: new Date().toISOString(),
      meta,
    };
    await db.add('activityLogs', entry);
    return entry;
  } catch (err) {
    console.warn('Smart Edu: Could not record activity log.', err);
    return null;
  }
}

export async function getRecentActivities(limit = 8) {
  try {
    return await db.getPaginated('activityLogs', { offset: 0, limit, direction: 'prev', indexName: 'timestamp' });
  } catch {
    const all = await db.getAll('activityLogs');
    return all
      .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
      .slice(0, limit);
  }
}
