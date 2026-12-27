/**
 * Smart Edu — Form & Backup Schema Validation Rules
 */

import { DB_VERSION, BACKUP_FORMAT_ID, STORE_NAMES } from './db-schema.js';
import { t } from './i18n.js';

export function validateInstitutionData(data, lang = 'en') {
  const errors = {};
  const required = t('valRequired', lang);

  if (!data.nameBn || !data.nameBn.trim()) errors.nameBn = required;
  if (!data.nameEn || !data.nameEn.trim()) errors.nameEn = required;
  if (!['school', 'madrasa', 'other'].includes(data.type)) errors.type = required;
  if (!data.address || !data.address.trim()) errors.address = required;
  if (!data.principalName || !data.principalName.trim()) errors.principalName = required;

  const mobileClean = (data.mobile || '').trim();
  if (!mobileClean) {
    errors.mobile = required;
  } else {
    const digitsOnly = mobileClean.replace(/[\s\-+()]/g, '');
    if (!/^\d{7,15}$/.test(digitsOnly)) {
      errors.mobile = t('valInvalidMobile', lang);
    }
  }

  const emailClean = (data.email || '').trim();
  if (emailClean && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailClean)) {
    errors.email = t('valInvalidEmail', lang);
  }

  const eiinClean = (data.eiin || '').trim();
  if (eiinClean && !/^\d{4,10}$/.test(eiinClean)) {
    errors.eiin = t('valInvalidEiin', lang);
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Validates structure and schema compatibility of an imported backup payload.
 */
export function validateBackupStructure(payload) {
  const errors = [];

  if (!payload || typeof payload !== 'object') {
    return { valid: false, errors: ['Backup content must be a JSON object.'] };
  }

  if (payload.format && payload.format !== BACKUP_FORMAT_ID) {
    errors.push('This file is not a valid Smart Edu backup archive.');
  }

  if (!payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) {
    errors.push('Backup is missing the database "data" section.');
  }

  if (typeof payload.schemaVersion !== 'number' || !Number.isInteger(payload.schemaVersion) || payload.schemaVersion < 1) {
    errors.push('Backup schema version is missing or invalid.');
  } else if (payload.schemaVersion > DB_VERSION) {
    errors.push(`Backup requires database schema v${payload.schemaVersion}, but this app uses v${DB_VERSION}. Please update Smart Edu first.`);
  }

  if (!payload.exportedAt || Number.isNaN(new Date(payload.exportedAt).getTime())) {
    errors.push('Backup export timestamp is missing or invalid.');
  }

  if (payload.data && typeof payload.data === 'object') {
    const presentStores = Object.keys(payload.data).filter((key) => STORE_NAMES.includes(key));
    if (presentStores.length === 0) {
      errors.push('No recognized SmartEduDB object stores were found in this backup.');
    }
    for (const storeName of presentStores) {
      if (!Array.isArray(payload.data[storeName])) {
        errors.push(`Invalid array format for store "${storeName}".`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
