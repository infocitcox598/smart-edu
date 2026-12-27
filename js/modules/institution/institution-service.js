/**
 * Smart Edu — Institution Profile Service
 * Handles IndexedDB persistence, duplicate initial-setup prevention,
 * and initial academic year creation.
 */

import { db } from '../../core/database.js';
import { generateId } from '../../core/utilities.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';
import {
  VALID_BASES,
  VALID_TIE_MODES,
  normalizeTiebreaks,
  validateMeritRankSettings,
} from '../results/merit-rank-engine.js';

export async function getPrimaryInstitution() {
  const all = await db.getAll('institutions');
  if (all.length === 0) return null;
  return all.find((item) => item.isPrimary) || all[0];
}

export async function getCurrentAcademicYear() {
  const years = await db.getAll('academicYears');
  if (years.length === 0) return null;
  return years.find((y) => y.isCurrent) || years[0];
}

/**
 * Creates the initial institution record during first-time setup.
 * Strictly guards against creating duplicate initial institution records.
 */
export async function createInitialInstitution(payload) {
  const existingCount = await db.count('institutions');
  if (existingCount > 0) {
    const err = new Error('DUPLICATE_SETUP');
    err.code = 'DUPLICATE_SETUP';
    throw err;
  }

  const now = new Date().toISOString();
  const institution = {
    id: generateId('inst'),
    nameBn: payload.nameBn.trim(),
    nameEn: payload.nameEn.trim(),
    type: payload.type,
    code: (payload.code || '').trim(),
    eiin: (payload.eiin || '').trim(),
    address: payload.address.trim(),
    mobile: payload.mobile.trim(),
    email: (payload.email || '').trim(),
    principalName: payload.principalName.trim(),
    logoDataUrl: payload.logoDataUrl || null,
    signatureDataUrl: payload.signatureDataUrl || null,
    isPrimary: true,
    createdAt: now,
    updatedAt: now,
  };

  await db.add('institutions', institution);

  // Create initial current academic year record if none exists
  const yearName = (payload.academicYear || String(new Date().getFullYear())).trim();
  let currentYear = await getCurrentAcademicYear();
  if (!currentYear) {
    currentYear = {
      id: generateId('ay'),
      name: yearName,
      isCurrent: true,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    await db.add('academicYears', currentYear);
  }

  await logActivity(
    ACTIVITY_TYPES.INSTITUTION_CREATED,
    `Institution "${institution.nameEn}" initialized for session ${currentYear.name}.`,
    { institutionId: institution.id, type: institution.type },
  );

  return { institution, currentYear };
}

/**
 * Updates the existing institution profile safely without creating duplicates.
 */
export async function updateInstitutionProfile(existingId, payload) {
  const existing = await db.get('institutions', existingId);
  if (!existing) {
    throw new Error('Institution profile record not found.');
  }

  const now = new Date().toISOString();
  const updated = {
    ...existing,
    nameBn: payload.nameBn.trim(),
    nameEn: payload.nameEn.trim(),
    type: payload.type,
    code: (payload.code || '').trim(),
    eiin: (payload.eiin || '').trim(),
    address: payload.address.trim(),
    mobile: payload.mobile.trim(),
    email: (payload.email || '').trim(),
    principalName: payload.principalName.trim(),
    logoDataUrl: payload.logoDataUrl !== undefined ? payload.logoDataUrl : existing.logoDataUrl,
    signatureDataUrl: payload.signatureDataUrl !== undefined ? payload.signatureDataUrl : existing.signatureDataUrl,
    updatedAt: now,
  };

  await db.put('institutions', updated);

  let currentYear = await getCurrentAcademicYear();
  if (payload.academicYear && payload.academicYear.trim()) {
    const cleanYear = payload.academicYear.trim();
    if (currentYear) {
      if (currentYear.name !== cleanYear) {
        currentYear = { ...currentYear, name: cleanYear, updatedAt: now };
        await db.put('academicYears', currentYear);
      }
    } else {
      currentYear = {
        id: generateId('ay'),
        name: cleanYear,
        isCurrent: true,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };
      await db.add('academicYears', currentYear);
    }
  }

  await logActivity(
    ACTIVITY_TYPES.INSTITUTION_UPDATED,
    `Updated institution profile (${updated.nameEn}).`,
    { institutionId: updated.id },
  );

  return { institution: updated, currentYear };
}

/**
 * Partially updates ONLY merit ranking fields on an existing institution record.
 * Never overwrites unrelated institution profile fields.
 */
export async function updateInstitutionMeritSettings(existingId, partialSettings) {
  const existing = await db.get('institutions', existingId);
  if (!existing) {
    throw new Error('প্রতিষ্ঠানের তথ্য খুঁজে পাওয়া যায়নি।');
  }

  const patch = {};

  if (Object.prototype.hasOwnProperty.call(partialSettings, 'meritRankEnabled')) {
    if (typeof partialSettings.meritRankEnabled !== 'boolean') {
      throw new Error('মেধাক্রম চালু/বন্ধের মান সঠিক নয়।');
    }
    patch.meritRankEnabled = partialSettings.meritRankEnabled;
  }

  if (Object.prototype.hasOwnProperty.call(partialSettings, 'meritRankCustomEnabled')) {
    if (typeof partialSettings.meritRankCustomEnabled !== 'boolean') {
      throw new Error('কাস্টম মেধাক্রম চালুর মান সঠিক নয়।');
    }
    patch.meritRankCustomEnabled = partialSettings.meritRankCustomEnabled;
  }

  if (Object.prototype.hasOwnProperty.call(partialSettings, 'meritRankBasis')) {
    if (!VALID_BASES.includes(partialSettings.meritRankBasis)) {
      throw new Error('মেধাক্রমের মূল ভিত্তি সঠিক নয়।');
    }
    patch.meritRankBasis = partialSettings.meritRankBasis;
  }

  if (Object.prototype.hasOwnProperty.call(partialSettings, 'meritRankTieMode')) {
    if (!VALID_TIE_MODES.includes(partialSettings.meritRankTieMode)) {
      throw new Error('সমান হলে নির্ধারণের নিয়ম সঠিক নয়।');
    }
    patch.meritRankTieMode = partialSettings.meritRankTieMode;
  }

  if (Object.prototype.hasOwnProperty.call(partialSettings, 'meritRankTiebreaks')) {
    const check = validateMeritRankSettings({
      meritRankTiebreaks: partialSettings.meritRankTiebreaks,
    });
    if (!check.valid) {
      throw new Error(check.errors[0]);
    }
    patch.meritRankTiebreaks = normalizeTiebreaks(partialSettings.meritRankTiebreaks);
  }

  const now = new Date().toISOString();
  const updated = {
    ...existing,
    ...patch,
    updatedAt: now,
  };

  await db.put('institutions', updated);

  await logActivity(
    ACTIVITY_TYPES.MERIT_SETTINGS_UPDATED,
    `Updated merit ranking settings for "${updated.nameEn || updated.nameBn || updated.id}".`,
    {
      institutionId: updated.id,
      meritRankEnabled: updated.meritRankEnabled ?? true,
      meritRankCustomEnabled: Boolean(updated.meritRankCustomEnabled),
      meritRankBasis: updated.meritRankBasis || 'gpa',
      meritRankTieMode: updated.meritRankTieMode || 'roll',
      tiebreakCount: Array.isArray(updated.meritRankTiebreaks) ? updated.meritRankTiebreaks.length : 0,
    },
  );

  return updated;
}
