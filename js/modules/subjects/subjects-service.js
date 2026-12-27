/**
 * Smart Edu — Subjects Management Service
 * Manages master subject catalog in SmartEduDB.subjects with bilingual titles,
 * optional class/group scoping, Written/MCQ/Practical splits, compulsory/optional (4th)
 * classification, Hifz merit exclusion flags, reordering, presets, and safe deletion.
 */

import { db } from '../../core/database.js';
import { generateId } from '../../core/utilities.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';
import { parseMarkInput } from '../marks/marks-service.js';

export const SUBJECT_TYPES = [
  { id: 'compulsory', bn: 'আবশ্যিক', en: 'Compulsory' },
  { id: 'group', bn: 'বিভাগভিত্তিক', en: 'Group-based' },
  { id: 'optional', bn: 'ঐচ্ছিক (৪র্থ)', en: 'Optional (4th)' },
];

export function getSubjectTypeLabel(typeId, lang = 'bn') {
  const found = SUBJECT_TYPES.find((t) => t.id === typeId);
  return found ? (lang === 'bn' ? found.bn : found.en) : typeId;
}

export const SUBJECT_PRESETS = Object.freeze({
  school_general: {
    id: 'school_general',
    titleBn: 'সাধারণ স্কুল (আবশ্যিক বিষয়সমূহ)',
    titleEn: 'General School (Core Subjects)',
    items: [
      { code: '101', nameBn: 'বাংলা ১ম পত্র', nameEn: 'Bangla 1st Paper', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null, hifz: '' },
      { code: '102', nameBn: 'বাংলা ২য় পত্র', nameEn: 'Bangla 2nd Paper', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null, hifz: '' },
      { code: '107', nameBn: 'ইংরেজি ১ম পত্র', nameEn: 'English 1st Paper', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: null, mcqFull: null, practicalFull: null, hifz: '' },
      { code: '108', nameBn: 'ইংরেজি ২য় পত্র', nameEn: 'English 2nd Paper', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: null, mcqFull: null, practicalFull: null, hifz: '' },
      { code: '109', nameBn: 'গণিত', nameEn: 'Mathematics', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null, hifz: '' },
      { code: '127', nameBn: 'বিজ্ঞান', nameEn: 'Science', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null, hifz: '' },
      { code: '150', nameBn: 'বাংলাদেশ ও বিশ্বপরিচয়', nameEn: 'Bangladesh & Global Studies', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null, hifz: '' },
      { code: '111', nameBn: 'ধর্ম ও নৈতিক শিক্ষা', nameEn: 'Religion & Moral Education', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null, hifz: '' },
      { code: '154', nameBn: 'তথ্য ও যোগাযোগ প্রযুক্তি', nameEn: 'ICT', subjectType: 'compulsory', fullMarks: 50, passMarks: 17, writtenFull: null, mcqFull: 25, practicalFull: 25, hifz: '' },
    ],
  },
  madrasa_core: {
    id: 'madrasa_core',
    titleBn: 'মাদ্রাসা (কুরআন, আরবি ও সাধারণ)',
    titleEn: 'Madrasa (Quran, Arabic & General)',
    items: [
      { code: '101', nameBn: 'কুরআন মাজীদ ও তাজভীদ', nameEn: 'Quran Majid & Tajvid', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: null, mcqFull: null, practicalFull: null, hifz: '' },
      { code: '102', nameBn: 'হাদিস শরীফ', nameEn: 'Hadith Sharif', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: null, mcqFull: null, practicalFull: null, hifz: '' },
      { code: '103', nameBn: 'আকাইদ ও ফিকহ', nameEn: 'Aqaid & Fiqh', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null, hifz: '' },
      { code: '104', nameBn: 'আরবি ১ম পত্র', nameEn: 'Arabic 1st Paper', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: null, mcqFull: null, practicalFull: null, hifz: '' },
      { code: '105', nameBn: 'আরবি ২য় পত্র', nameEn: 'Arabic 2nd Paper', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: null, mcqFull: null, practicalFull: null, hifz: '' },
      { code: '106', nameBn: 'বাংলা', nameEn: 'Bangla', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null, hifz: '' },
      { code: '107', nameBn: 'ইংরেজি', nameEn: 'English', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: null, mcqFull: null, practicalFull: null, hifz: '' },
      { code: '108', nameBn: 'গণিত', nameEn: 'Mathematics', subjectType: 'compulsory', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null, hifz: '' },
      { code: '199', nameBn: 'হিফজুল কুরআন', nameEn: 'Hifzul Quran', subjectType: 'optional', fullMarks: 100, passMarks: 33, writtenFull: null, mcqFull: null, practicalFull: null, hifz: 'NO' },
    ],
  },
});

function norm(value) {
  return String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function makeErr(code, messageBn, messageEn) {
  const err = new Error(messageBn);
  err.code = code;
  err.messageBn = messageBn;
  err.messageEn = messageEn;
  return err;
}

function parseOptionalPositiveOrZero(raw) {
  const parsed = parseMarkInput(raw);
  if (parsed === null) return null;
  return parsed;
}

/**
 * Pure validator & sanitizer for a subject payload.
 * Handles Bengali & English digits cleanly.
 */
export function validateSubjectPayload(payload) {
  const nameBn = String(payload?.nameBn ?? '').trim();
  const nameEn = String(payload?.nameEn ?? '').trim();
  const code = String(payload?.code ?? '').trim().toUpperCase();
  const classId = String(payload?.classId ?? '').trim();
  const groupId = String(payload?.groupId ?? '').trim();
  const subjectType = SUBJECT_TYPES.some((t) => t.id === payload?.subjectType) ? payload.subjectType : 'compulsory';
  const hifzRaw = String(payload?.hifz ?? '').trim().toUpperCase();
  const hifz = hifzRaw === 'YES' || hifzRaw === 'NO' ? hifzRaw : '';
  const status = payload?.status === 'inactive' ? 'inactive' : 'active';

  if (!nameBn && !nameEn) {
    throw makeErr('REQUIRED', 'বিষয়ের বাংলা অথবা ইংরেজি নাম লিখুন।', 'Enter subject name in Bengali or English.');
  }

  const fullMarks = parseMarkInput(payload?.fullMarks);
  const passMarks = parseMarkInput(payload?.passMarks);
  const writtenFull = parseOptionalPositiveOrZero(payload?.writtenFull);
  const mcqFull = parseOptionalPositiveOrZero(payload?.mcqFull);
  const practicalFull = parseOptionalPositiveOrZero(payload?.practicalFull);

  if (fullMarks === null || Number.isNaN(fullMarks) || fullMarks <= 0) {
    throw makeErr('INVALID_MARKS', 'পূর্ণমান অবশ্যই ০-এর বেশি হতে হবে।', 'Full marks must be greater than 0.');
  }
  if (passMarks === null || Number.isNaN(passMarks) || passMarks < 0 || passMarks > fullMarks) {
    throw makeErr('INVALID_MARKS', 'পাস নম্বর ০ থেকে পূর্ণমানের মধ্যে হতে হবে।', 'Pass marks must be between 0 and full marks.');
  }

  for (const [label, val] of [['লিখিত', writtenFull], ['MCQ', mcqFull], ['ব্যবহারিক', practicalFull]]) {
    if (val !== null && (Number.isNaN(val) || val < 0)) {
      throw makeErr('INVALID_MARKS', `${label} নম্বর সঠিক অঋণাত্মক সংখ্যা হতে হবে।`, `${label} marks must be a non-negative number.`);
    }
  }

  const componentSum = (writtenFull || 0) + (mcqFull || 0) + (practicalFull || 0);
  if (componentSum > fullMarks) {
    throw makeErr(
      'INVALID_SUM',
      `লিখিত, MCQ ও ব্যবহারিকের যোগফল (${componentSum}) পূর্ণমানের (${fullMarks}) বেশি হতে পারবে না।`,
      `Component sum (${componentSum}) cannot exceed full marks (${fullMarks}).`,
    );
  }

  return {
    name: nameBn || nameEn,
    nameBn: nameBn || nameEn,
    nameEn,
    code,
    classId,
    groupId,
    subjectType,
    fullMarks,
    passMarks,
    writtenFull,
    mcqFull,
    practicalFull,
    hifz,
    status,
  };
}

/**
 * Pure duplicate check inside the same (classId, groupId) scope.
 */
export function findDuplicateSubject(allSubjects, candidate, excludeId = null) {
  const cClass = String(candidate?.classId || '');
  const cGroup = String(candidate?.groupId || '');
  const cBn = norm(candidate?.nameBn || candidate?.name);
  const cEn = norm(candidate?.nameEn);
  const cCode = norm(candidate?.code);

  return allSubjects.find((s) => {
    if (s.id === excludeId) return false;
    if (String(s.classId || '') !== cClass || String(s.groupId || '') !== cGroup) return false;
    const nameMatch =
      (cBn && norm(s.nameBn || s.name) === cBn) ||
      (cEn && norm(s.nameEn || s.name) === cEn);
    const codeMatch = Boolean(cCode) && norm(s.code) === cCode;
    return nameMatch || codeMatch;
  }) || null;
}

/**
 * Pure KPI summary calculator.
 */
export function computeSubjectStats(subjects) {
  let compulsory = 0;
  let groupCount = 0;
  let optionalCount = 0;
  let hifzExcluded = 0;

  for (const s of subjects) {
    if (s.subjectType === 'optional') optionalCount += 1;
    else if (s.subjectType === 'group') groupCount += 1;
    else compulsory += 1;

    if (String(s.hifz || '').toUpperCase() === 'NO') hifzExcluded += 1;
  }

  return {
    total: subjects.length,
    compulsory,
    groupCount,
    optionalCount,
    hifzExcluded,
  };
}

/* ==========================================
   INDEXEDDB WORKSPACE & CRUD
   ========================================== */

export async function loadSubjectsWorkspace() {
  const [subjects, classes, groups, examSubjects, marks] = await Promise.all([
    db.getAll('subjects'),
    db.getAll('classes'),
    db.getAll('groups'),
    db.getAll('examSubjects'),
    db.getAll('marks'),
  ]);

  const sortedSubjects = [...subjects].sort((a, b) => {
    const oa = Number.isFinite(Number(a.order)) ? Number(a.order) : 9999;
    const ob = Number.isFinite(Number(b.order)) ? Number(b.order) : 9999;
    if (oa !== ob) return oa - ob;
    return String(a.nameBn || a.name || a.nameEn || '').localeCompare(
      String(b.nameBn || b.name || b.nameEn || ''),
      'bn',
    );
  });

  const sortedClasses = [...classes].sort((a, b) => {
    const oa = Number.isFinite(Number(a.order)) ? Number(a.order) : 9999;
    const ob = Number.isFinite(Number(b.order)) ? Number(b.order) : 9999;
    if (oa !== ob) return oa - ob;
    return String(a.nameBn || a.nameEn || a.name || '').localeCompare(String(b.nameBn || b.nameEn || b.name || ''), 'bn');
  });

  const sortedGroups = [...groups].sort((a, b) =>
    String(a.nameBn || a.nameEn || a.name || '').localeCompare(String(b.nameBn || b.nameEn || b.name || ''), 'bn'),
  );

  return {
    subjects: sortedSubjects,
    classes: sortedClasses,
    groups: sortedGroups,
    examSubjects,
    marks,
  };
}

export async function saveSubject(payload) {
  const id = payload?.id || null;
  const clean = validateSubjectPayload(payload);
  const all = await db.getAll('subjects');

  const existing = id ? all.find((s) => s.id === id) : null;
  if (id && !existing) {
    throw makeErr('NOT_FOUND', 'বিষয়টি খুঁজে পাওয়া যায়নি।', 'Subject not found.');
  }

  const dup = findDuplicateSubject(all, clean, id);
  if (dup) {
    throw makeErr(
      'DUPLICATE',
      'একই শ্রেণি ও বিভাগে এই নাম বা কোডের বিষয় ইতিমধ্যে রয়েছে।',
      'A subject with this name or code already exists in the selected class/group.',
    );
  }

  const now = new Date().toISOString();
  const maxOrder = all.reduce((max, s) => Math.max(max, Number(s.order) || 0), 0);

  const saved = id
    ? {
        ...existing,
        ...clean,
        order: Number.isFinite(Number(payload.order)) && Number(payload.order) > 0
          ? Math.floor(Number(payload.order))
          : (existing.order || maxOrder + 1),
        updatedAt: now,
      }
    : {
        id: generateId('sub'),
        ...clean,
        order: maxOrder + 1,
        createdAt: now,
        updatedAt: now,
      };

  if (id) await db.put('subjects', saved);
  else await db.add('subjects', saved);

  await logActivity(
    ACTIVITY_TYPES.SUBJECTS_UPDATED,
    `${id ? 'Updated' : 'Created'} subject "${saved.nameEn || saved.nameBn}".`,
    { entity: 'subject', id: saved.id },
  );

  return saved;
}

export async function duplicateSubject(subjectId) {
  const all = await db.getAll('subjects');
  const source = all.find((s) => s.id === subjectId);
  if (!source) {
    throw makeErr('NOT_FOUND', 'বিষয়টি খুঁজে পাওয়া যায়নি।', 'Subject not found.');
  }
  const now = new Date().toISOString();
  const maxOrder = all.reduce((max, s) => Math.max(max, Number(s.order) || 0), 0);

  const copy = {
    ...source,
    id: generateId('sub'),
    name: `${source.nameBn || source.name} (কপি)`,
    nameBn: `${source.nameBn || source.name} (কপি)`,
    nameEn: source.nameEn ? `${source.nameEn} (Copy)` : '',
    code: '',
    order: maxOrder + 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.add('subjects', copy);
  await logActivity(
    ACTIVITY_TYPES.SUBJECTS_UPDATED,
    `Duplicated subject "${source.nameEn || source.nameBn}".`,
    { entity: 'subject', id: copy.id, copiedFrom: subjectId },
  );
  return copy;
}

export async function reorderSubject(subjectId, direction) {
  const all = await db.getAll('subjects');
  const sorted = [...all].sort((a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999));
  const idx = sorted.findIndex((s) => s.id === subjectId);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || swapIdx < 0 || swapIdx >= sorted.length) return;

  const reordered = [...sorted];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(swapIdx, 0, moved);
  const now = new Date().toISOString();

  await db.runTransaction('subjects', 'readwrite', async (tx) => {
    const store = tx.objectStore('subjects');
    reordered.forEach((item, i) => {
      store.put({ ...item, order: i + 1, updatedAt: now });
    });
  });
}

export async function applySubjectPreset(presetId, { classId = '', groupId = '' } = {}) {
  const preset = SUBJECT_PRESETS[presetId];
  if (!preset) {
    throw makeErr('INVALID', 'টেমপ্লেটটি পাওয়া যায়নি।', 'Preset template not found.');
  }

  const all = await db.getAll('subjects');
  const working = [...all];
  const toInsert = [];
  let skipped = 0;
  let nextOrder = all.reduce((max, s) => Math.max(max, Number(s.order) || 0), 0);
  const now = new Date().toISOString();

  for (const raw of preset.items) {
    const candidate = { ...raw, classId: String(classId || ''), groupId: String(groupId || '') };
    if (findDuplicateSubject(working, candidate)) {
      skipped += 1;
      continue;
    }
    nextOrder += 1;
    const record = {
      id: generateId('sub'),
      name: raw.nameBn,
      nameBn: raw.nameBn,
      nameEn: raw.nameEn,
      code: raw.code,
      classId: String(classId || ''),
      groupId: String(groupId || ''),
      subjectType: raw.subjectType,
      fullMarks: raw.fullMarks,
      passMarks: raw.passMarks,
      writtenFull: raw.writtenFull,
      mcqFull: raw.mcqFull,
      practicalFull: raw.practicalFull,
      hifz: raw.hifz || '',
      status: 'active',
      order: nextOrder,
      createdAt: now,
      updatedAt: now,
    };
    working.push(record);
    toInsert.push(record);
  }

  if (toInsert.length === 0) {
    throw makeErr('DUPLICATE', 'এই টেমপ্লেটের সব বিষয় ইতিমধ্যে যোগ করা আছে।', 'All subjects in this template already exist.');
  }

  await db.runTransaction('subjects', 'readwrite', async (tx) => {
    const store = tx.objectStore('subjects');
    for (const rec of toInsert) store.add(rec);
  });

  await logActivity(
    ACTIVITY_TYPES.SUBJECTS_UPDATED,
    `Applied subject preset "${preset.titleEn}" (${toInsert.length} added).`,
    { entity: 'subject', presetId, added: toInsert.length, skipped },
  );

  return { added: toInsert.length, skipped };
}

export async function deleteSubject(subjectId) {
  const [existing, examSubjects, marks] = await Promise.all([
    db.get('subjects', subjectId),
    db.getAll('examSubjects'),
    db.getAll('marks'),
  ]);
  if (!existing) return;

  if (examSubjects.some((m) => m.subjectId === subjectId) || marks.some((m) => m.subjectId === subjectId)) {
    throw makeErr(
      'HAS_LINKS',
      'এই বিষয়টি এক বা একাধিক পরীক্ষায় অথবা নম্বর এন্ট্রিতে ব্যবহৃত হচ্ছে। তাই এটি মুছে ফেলা যাবে না।',
      'This subject is linked to exams or recorded marks and cannot be deleted.',
    );
  }

  await db.delete('subjects', subjectId);
  await logActivity(
    ACTIVITY_TYPES.SUBJECTS_UPDATED,
    `Deleted subject "${existing.nameEn || existing.nameBn}".`,
    { entity: 'subject', id: subjectId },
  );
}
