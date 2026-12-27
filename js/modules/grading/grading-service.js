/**
 * Smart Edu — Grading System Service
 * Provides the built-in Standard GPA 5.00 Grading System (Bangladesh School/Madrasa standard)
 * plus local IndexedDB CRUD for custom exam-specific grading systems.
 */

import { db } from '../../core/database.js';
import { generateId } from '../../core/utilities.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';

export const STANDARD_GRADING_ID = 'std-gpa-5';

export const STANDARD_GRADING_SCALE = Object.freeze([
  Object.freeze({ grade: 'A+', min: 80, max: 100, gp: 5.0, remarkBn: 'অসাধারণ', remarkEn: 'Outstanding' }),
  Object.freeze({ grade: 'A', min: 70, max: 79, gp: 4.0, remarkBn: 'খুব ভালো', remarkEn: 'Very Good' }),
  Object.freeze({ grade: 'A-', min: 60, max: 69, gp: 3.5, remarkBn: 'ভালো', remarkEn: 'Good' }),
  Object.freeze({ grade: 'B', min: 50, max: 59, gp: 3.0, remarkBn: 'সন্তোষজনক', remarkEn: 'Satisfactory' }),
  Object.freeze({ grade: 'C', min: 40, max: 49, gp: 2.0, remarkBn: 'মোটামুটি', remarkEn: 'Average' }),
  Object.freeze({ grade: 'D', min: 33, max: 39, gp: 1.0, remarkBn: 'উত্তীর্ণ', remarkEn: 'Pass' }),
  Object.freeze({ grade: 'F', min: 0, max: 32, gp: 0.0, remarkBn: 'অকৃতকার্য', remarkEn: 'Fail' }),
]);

export function buildStandardGradingSystem() {
  const now = new Date().toISOString();
  return {
    id: STANDARD_GRADING_ID,
    name: 'Standard Grading System (GPA 5.00)',
    nameBn: 'স্ট্যান্ডার্ড গ্রেডিং সিস্টেম (GPA 5.00)',
    type: 'standard',
    maxGpa: 5.0,
    isDefault: true,
    isBuiltIn: true,
    scale: STANDARD_GRADING_SCALE.map((row) => ({ ...row })),
    createdAt: now,
    updatedAt: now,
  };
}

function makeErr(code, messageBn, messageEn) {
  const err = new Error(messageBn);
  err.code = code;
  err.messageBn = messageBn;
  err.messageEn = messageEn;
  return err;
}

function norm(value) {
  return String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Ensures the built-in Standard GPA 5.00 Grading System exists in SmartEduDB.gradingSystems.
 * Never overwrites custom scales or existing edits.
 */
export async function ensureStandardGradingSystem() {
  const existing = await db.get('gradingSystems', STANDARD_GRADING_ID);
  if (existing) return existing;
  const standard = buildStandardGradingSystem();
  await db.put('gradingSystems', standard);
  return standard;
}

/**
 * Loads all grading systems (guaranteeing the built-in Standard scale is always present).
 */
export async function loadGradingSystems() {
  await ensureStandardGradingSystem();
  const all = await db.getAll('gradingSystems');
  return [...all].sort((a, b) => {
    if (Boolean(a.isBuiltIn) !== Boolean(b.isBuiltIn)) return a.isBuiltIn ? -1 : 1;
    if (Boolean(a.isDefault) !== Boolean(b.isDefault)) return a.isDefault ? -1 : 1;
    return String(a.nameBn || a.name || '').localeCompare(String(b.nameBn || b.name || ''), 'bn');
  });
}

/**
 * Validates and sanitizes a grading scale array.
 */
export function validateGradingScale(rawScale) {
  if (!Array.isArray(rawScale) || rawScale.length === 0) {
    throw makeErr('INVALID_SCALE', 'কমপক্ষে একটি গ্রেড ধাপ থাকতে হবে।', 'At least one grade range is required.');
  }

  const cleaned = rawScale.map((row, idx) => {
    const grade = String(row?.grade ?? '').trim();
    const min = Number(row?.min);
    const max = Number(row?.max);
    const gp = Number(row?.gp);
    if (!grade) {
      throw makeErr('INVALID_SCALE', `${idx + 1} নম্বর সারিতে গ্রেড অক্ষর লিখুন।`, `Grade label missing in row ${idx + 1}.`);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max > 100 || min > max) {
      throw makeErr(
        'INVALID_SCALE',
        `“${grade}” গ্রেডের নম্বরের সীমা ০–১০০ এর মধ্যে সঠিক হতে হবে।`,
        `Invalid mark range for grade "${grade}".`,
      );
    }
    if (!Number.isFinite(gp) || gp < 0) {
      throw makeErr('INVALID_SCALE', `“${grade}” গ্রেডের পয়েন্ট সঠিক হতে হবে।`, `Invalid grade point for "${grade}".`);
    }
    return {
      grade,
      min,
      max,
      gp: Math.round(gp * 100) / 100,
      remarkBn: String(row?.remarkBn ?? '').trim(),
      remarkEn: String(row?.remarkEn ?? '').trim(),
    };
  });

  cleaned.sort((a, b) => b.min - a.min);
  const maxGpa = cleaned.reduce((m, r) => Math.max(m, r.gp), 0);
  return { scale: cleaned, maxGpa };
}

/**
 * Creates or updates a custom grading system inside SmartEduDB.gradingSystems.
 */
export async function saveGradingSystem({ id = null, nameBn = '', name = '', scale = [], isDefault = false }) {
  const cleanBn = String(nameBn ?? '').trim();
  const cleanEn = String(name ?? '').trim();
  if (!cleanBn && !cleanEn) {
    throw makeErr('REQUIRED', 'গ্রেডিং সিস্টেমের নাম লিখুন।', 'Enter a name for the grading system.');
  }
  if (id === STANDARD_GRADING_ID) {
    throw makeErr('BUILTIN', 'স্ট্যান্ডার্ড গ্রেডিং সিস্টেম সরাসরি পরিবর্তন করা যাবে না। নতুন কাস্টম গ্রেডিং তৈরি করুন।', 'Built-in standard scale cannot be modified. Create a custom grading system instead.');
  }

  const { scale: cleanScale, maxGpa } = validateGradingScale(scale);
  const all = await db.getAll('gradingSystems');
  const duplicate = all.find((g) => {
    if (g.id === id) return false;
    return (cleanBn && norm(g.nameBn || g.name) === norm(cleanBn)) || (cleanEn && norm(g.name || g.nameBn) === norm(cleanEn));
  });
  if (duplicate) {
    throw makeErr('DUPLICATE', 'এই নামের গ্রেডিং সিস্টেম ইতিমধ্যে রয়েছে।', 'A grading system with this name already exists.');
  }

  const now = new Date().toISOString();
  let saved = null;

  await db.runTransaction('gradingSystems', 'readwrite', async (tx) => {
    const store = tx.objectStore('gradingSystems');
    if (isDefault) {
      for (const item of all) {
        if (item.id !== id && item.isDefault) {
          store.put({ ...item, isDefault: false, updatedAt: now });
        }
      }
    }

    if (id) {
      const existing = all.find((g) => g.id === id);
      if (!existing) {
        throw makeErr('NOT_FOUND', 'গ্রেডিং সিস্টেমটি খুঁজে পাওয়া যায়নি।', 'Grading system not found.');
      }
      saved = {
        ...existing,
        name: cleanEn || cleanBn,
        nameBn: cleanBn || cleanEn,
        scale: cleanScale,
        maxGpa,
        isDefault: Boolean(isDefault),
        updatedAt: now,
      };
      store.put(saved);
    } else {
      saved = {
        id: generateId('grd'),
        name: cleanEn || cleanBn,
        nameBn: cleanBn || cleanEn,
        type: 'custom',
        isBuiltIn: false,
        isDefault: Boolean(isDefault),
        maxGpa,
        scale: cleanScale,
        createdAt: now,
        updatedAt: now,
      };
      store.add(saved);
    }
  });

  await logActivity(
    ACTIVITY_TYPES.EXAMS_UPDATED,
    `${id ? 'Updated' : 'Created'} grading system "${saved.name || saved.nameBn}".`,
    { entity: 'gradingSystem', id: saved.id },
  );

  return saved;
}

/**
 * Deletes a custom grading system (protects built-in standard and linked exams).
 */
export async function deleteGradingSystem(id) {
  if (id === STANDARD_GRADING_ID) {
    throw makeErr('BUILTIN', 'স্ট্যান্ডার্ড গ্রেডিং সিস্টেম মুছে ফেলা যাবে না।', 'Built-in standard grading system cannot be deleted.');
  }
  const [existing, exams] = await Promise.all([
    db.get('gradingSystems', id),
    db.getAll('exams'),
  ]);
  if (!existing) return;

  if (exams.some((e) => e.gradingSystemId === id)) {
    throw makeErr(
      'HAS_LINKS',
      'এই গ্রেডিং সিস্টেমটি একটি বা একাধিক পরীক্ষায় ব্যবহৃত হচ্ছে। আগে সেগুলো পরিবর্তন করুন।',
      'This grading system is linked to one or more exams. Change them first.',
    );
  }

  await db.delete('gradingSystems', id);
  await logActivity(
    ACTIVITY_TYPES.EXAMS_UPDATED,
    `Deleted grading system "${existing.name || existing.nameBn}".`,
    { entity: 'gradingSystem', id },
  );
}

/**
 * Pure helper: resolves letter grade & GPA point from a percentage (0–100)
 * using the selected grading system (or Standard GPA 5.00 fallback).
 * Uses descending `min` checks so fractional values (e.g. 79.6) never hit a range gap.
 */
export function resolveGradeFromPercentage(percent, gradingSystem = null) {
  const value = Number(percent);
  const scaleSource = Array.isArray(gradingSystem?.scale) && gradingSystem.scale.length > 0
    ? gradingSystem.scale
    : STANDARD_GRADING_SCALE;

  if (!Number.isFinite(value)) {
    return { grade: '-', gp: 0, passed: false, remarkBn: '', remarkEn: '' };
  }

  const clamped = Math.max(0, Math.min(100, value));
  const sorted = [...scaleSource].sort((a, b) => Number(b.min) - Number(a.min));
  const matched = sorted.find((row) => clamped >= Number(row.min)) || sorted[sorted.length - 1];

  return {
    grade: matched.grade,
    gp: Number(matched.gp) || 0,
    passed: String(matched.grade || '').trim().toUpperCase() !== 'F',
    remarkBn: matched.remarkBn || '',
    remarkEn: matched.remarkEn || '',
  };
}
