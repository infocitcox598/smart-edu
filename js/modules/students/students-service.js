/**
 * Smart Edu — Students Management Service
 * Manages student directory records in SmartEduDB.students with Bengali/English fields,
 * duplicate roll/code guards, promotion workflows, UTF-8 CSV export, and safe deletion.
 */

import { db } from '../../core/database.js';
import { generateId } from '../../core/utilities.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';
import { normalizeDigits } from '../results/merit-rank-engine.js';
import { compareStudentsByRoll, parseQuickStudentLines } from '../marks/marks-service.js';

export const STUDENT_STATUSES = [
  { id: 'active', bn: 'সক্রিয়', en: 'Active' },
  { id: 'inactive', bn: 'নিষ্ক্রিয়', en: 'Inactive' },
  { id: 'archived', bn: 'প্রাক্তন / আর্কাইভ', en: 'Archived' },
];

export const STUDENT_GENDERS = [
  { id: '', bn: '— নির্ধারিত নয় —', en: '— Not specified —' },
  { id: 'male', bn: 'ছাত্র', en: 'Male' },
  { id: 'female', bn: 'ছাত্রী', en: 'Female' },
  { id: 'other', bn: 'অন্যান্য', en: 'Other' },
];

export { parseQuickStudentLines, compareStudentsByRoll };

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

export function getStudentStatusLabel(statusId, lang = 'bn') {
  const found = STUDENT_STATUSES.find((s) => s.id === statusId);
  return found ? (lang === 'bn' ? found.bn : found.en) : statusId;
}

export function getGenderLabel(genderId, lang = 'bn') {
  const found = STUDENT_GENDERS.find((g) => g.id === genderId);
  return found ? (lang === 'bn' ? found.bn : found.en) : '—';
}

/**
 * Pure validator & sanitizer for student profile payloads.
 */
export function validateStudentPayload(payload) {
  const roll = normalizeDigits(payload?.roll ?? '').trim();
  const nameBn = String(payload?.nameBn ?? '').trim();
  const nameEn = String(payload?.nameEn ?? '').trim();
  const studentCode = normalizeDigits(payload?.studentCode ?? '').trim().toUpperCase();
  const academicYearId = String(payload?.academicYearId ?? '').trim();
  const classId = String(payload?.classId ?? '').trim();
  const sectionId = String(payload?.sectionId ?? '').trim();
  const groupId = String(payload?.groupId ?? '').trim();
  const status = STUDENT_STATUSES.some((s) => s.id === payload?.status) ? payload.status : 'active';
  const gender = STUDENT_GENDERS.some((g) => g.id === payload?.gender) ? payload.gender : '';

  if (!roll) {
    throw makeErr('REQUIRED', 'শিক্ষার্থীর রোল নম্বর লিখুন।', 'Enter student roll number.');
  }
  if (!nameBn && !nameEn) {
    throw makeErr('REQUIRED', 'শিক্ষার্থীর বাংলা অথবা ইংরেজি নাম লিখুন।', 'Enter student name in Bengali or English.');
  }

  return {
    roll,
    name: nameBn || nameEn,
    nameBn: nameBn || nameEn,
    nameEn,
    studentCode,
    academicYearId,
    classId,
    sectionId,
    groupId,
    status,
    gender,
    fatherName: String(payload?.fatherName ?? '').trim(),
    motherName: String(payload?.motherName ?? '').trim(),
    mobile: normalizeDigits(payload?.mobile ?? '').trim(),
    dob: String(payload?.dob ?? '').trim(),
    bloodGroup: String(payload?.bloodGroup ?? '').trim().toUpperCase(),
    admissionDate: String(payload?.admissionDate ?? '').trim(),
    address: String(payload?.address ?? '').trim(),
    notes: String(payload?.notes ?? '').trim(),
  };
}

/**
 * Pure duplicate roll check inside (academicYearId, classId, sectionId) scope.
 */
export function findDuplicateStudentRoll(allStudents, candidate, excludeId = null) {
  const cYear = String(candidate?.academicYearId || '');
  const cClass = String(candidate?.classId || '');
  const cSec = String(candidate?.sectionId || '');
  const cRoll = normalizeDigits(candidate?.roll ?? '').trim();
  if (!cRoll) return null;

  return allStudents.find((s) => {
    if (s.id === excludeId) return false;
    return (
      String(s.academicYearId || '') === cYear &&
      String(s.classId || '') === cClass &&
      String(s.sectionId || '') === cSec &&
      normalizeDigits(s.roll ?? '').trim() === cRoll
    );
  }) || null;
}

/**
 * Pure duplicate student ID/code check across all records.
 */
export function findDuplicateStudentCode(allStudents, code, excludeId = null) {
  const cleanCode = norm(code);
  if (!cleanCode) return null;
  return allStudents.find((s) => s.id !== excludeId && norm(s.studentCode) === cleanCode) || null;
}

/**
 * Pure KPI summary calculator for student list.
 */
export function computeStudentStats(students) {
  let active = 0;
  let inactive = 0;
  let archived = 0;
  let male = 0;
  let female = 0;

  for (const s of students) {
    if (s.status === 'inactive') inactive += 1;
    else if (s.status === 'archived') archived += 1;
    else active += 1;

    if (s.gender === 'male') male += 1;
    else if (s.gender === 'female') female += 1;
  }

  return {
    total: students.length,
    active,
    inactive,
    archived,
    male,
    female,
  };
}

/**
 * Builds a UTF-8 CSV string (with BOM) safe for Microsoft Excel & Bengali text.
 */
function csvCell(val) {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildStudentsCsv(students, { yearMap, classMap, sectionMap, groupMap }) {
  const header = [
    'Roll',
    'Student ID',
    'Name (Bengali)',
    'Name (English)',
    'Academic Year',
    'Class',
    'Section',
    'Group',
    'Gender',
    'Father Name',
    'Mother Name',
    'Mobile',
    'DOB',
    'Status',
  ];
  const rows = students.map((s) => [
    s.roll || '',
    s.studentCode || '',
    s.nameBn || s.name || '',
    s.nameEn || '',
    yearMap?.get(s.academicYearId) || '',
    classMap?.get(s.classId) || '',
    sectionMap?.get(s.sectionId) || '',
    groupMap?.get(s.groupId) || '',
    s.gender || '',
    s.fatherName || '',
    s.motherName || '',
    s.mobile || '',
    s.dob || '',
    s.status || 'active',
  ]);
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}`;
}

/* ==========================================
   INDEXEDDB WORKSPACE & CRUD
   ========================================== */

export async function loadStudentsWorkspace() {
  const [students, academicYears, classes, sections, groups, marks, results] = await Promise.all([
    db.getAll('students'),
    db.getAll('academicYears'),
    db.getAll('classes'),
    db.getAll('sections'),
    db.getAll('groups'),
    db.getAll('marks'),
    db.getAll('results'),
  ]);

  const sortedStudents = [...students].sort(compareStudentsByRoll);
  const sortedYears = [...academicYears].sort((a, b) => {
    if (Boolean(a.isCurrent) !== Boolean(b.isCurrent)) return a.isCurrent ? -1 : 1;
    return String(b.name || '').localeCompare(String(a.name || ''), 'en');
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
    students: sortedStudents,
    academicYears: sortedYears,
    classes: sortedClasses,
    sections,
    groups: sortedGroups,
    marks,
    results,
  };
}

export async function saveStudent(payload) {
  const id = payload?.id || null;
  const clean = validateStudentPayload(payload);
  const all = await db.getAll('students');

  const existing = id ? all.find((s) => s.id === id) : null;
  if (id && !existing) {
    throw makeErr('NOT_FOUND', 'শিক্ষার্থীর তথ্য খুঁজে পাওয়া যায়নি।', 'Student not found.');
  }

  const dupRoll = findDuplicateStudentRoll(all, clean, id);
  if (dupRoll) {
    throw makeErr(
      'DUPLICATE_ROLL',
      `রোল ${clean.roll} এই শিক্ষাবর্ষ, শ্রেণি ও শাখায় ইতিমধ্যে আছে।`,
      `Roll ${clean.roll} already exists in this academic year, class, and section.`,
    );
  }

  const dupCode = findDuplicateStudentCode(all, clean.studentCode, id);
  if (dupCode) {
    throw makeErr(
      'DUPLICATE_CODE',
      `শিক্ষার্থী আইডি “${clean.studentCode}” ইতিমধ্যে ব্যবহৃত হয়েছে।`,
      `Student ID "${clean.studentCode}" is already in use.`,
    );
  }

  const now = new Date().toISOString();
  const saved = id
    ? { ...existing, ...clean, updatedAt: now }
    : { id: generateId('stu'), ...clean, createdAt: now, updatedAt: now };

  if (id) await db.put('students', saved);
  else await db.add('students', saved);

  await logActivity(
    ACTIVITY_TYPES.STUDENTS_UPDATED,
    `${id ? 'Updated' : 'Added'} student profile (Roll ${saved.roll}).`,
    { entity: 'student', id: saved.id },
  );

  return saved;
}

export async function bulkImportStudents(entries, { academicYearId = '', classId = '', sectionId = '', groupId = '' } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw makeErr('REQUIRED', 'কমপক্ষে একজন শিক্ষার্থীর রোল ও নাম দিন।', 'Provide at least one student roll and name.');
  }

  const all = await db.getAll('students');
  const working = [...all];
  const toInsert = [];
  let skipped = 0;
  const now = new Date().toISOString();

  for (const raw of entries) {
    const cleanRoll = normalizeDigits(raw?.roll ?? '').trim();
    const cleanName = String(raw?.name ?? '').trim();
    if (!cleanRoll || !cleanName) {
      skipped += 1;
      continue;
    }
    const candidate = {
      roll: cleanRoll,
      academicYearId: String(academicYearId || ''),
      classId: String(classId || ''),
      sectionId: String(sectionId || ''),
    };
    if (findDuplicateStudentRoll(working, candidate)) {
      skipped += 1;
      continue;
    }
    const stu = {
      id: generateId('stu'),
      studentCode: '',
      roll: cleanRoll,
      name: cleanName,
      nameBn: cleanName,
      nameEn: '',
      academicYearId: String(academicYearId || ''),
      classId: String(classId || ''),
      sectionId: String(sectionId || ''),
      groupId: String(groupId || ''),
      status: 'active',
      gender: '',
      fatherName: '',
      motherName: '',
      mobile: '',
      dob: '',
      bloodGroup: '',
      admissionDate: '',
      address: '',
      notes: '',
      createdAt: now,
      updatedAt: now,
    };
    working.push(stu);
    toInsert.push(stu);
  }

  if (toInsert.length === 0) {
    throw makeErr('DUPLICATE', 'সবগুলো রোল ইতিমধ্যে বিদ্যমান রয়েছে।', 'All provided rolls already exist.');
  }

  await db.runTransaction('students', 'readwrite', async (tx) => {
    const store = tx.objectStore('students');
    for (const rec of toInsert) store.add(rec);
  });

  await logActivity(
    ACTIVITY_TYPES.STUDENTS_UPDATED,
    `Bulk imported ${toInsert.length} students.`,
    { entity: 'student', added: toInsert.length, skipped },
  );

  return { added: toInsert.length, skipped };
}

/**
 * Atomically imports full validated student profiles (e.g. from Excel/CSV upload).
 * Skips invalid entries, duplicate (year, class, section, roll), and duplicate studentCode.
 */
export async function bulkImportStudentProfiles(profiles, defaultScope = {}) {
  if (!Array.isArray(profiles) || profiles.length === 0) {
    throw makeErr('REQUIRED', 'আপলোড করার মতো কোনো সঠিক শিক্ষার্থী নেই।', 'No valid student profiles to import.');
  }

  const all = await db.getAll('students');
  const working = [...all];
  const toInsert = [];
  let skipped = 0;
  const now = new Date().toISOString();

  for (const raw of profiles) {
    let clean;
    try {
      clean = validateStudentPayload({
        ...raw,
        academicYearId: raw?.academicYearId ?? defaultScope.academicYearId ?? '',
        classId: raw?.classId ?? defaultScope.classId ?? '',
        sectionId: raw?.sectionId ?? defaultScope.sectionId ?? '',
        groupId: raw?.groupId ?? defaultScope.groupId ?? '',
      });
    } catch {
      skipped += 1;
      continue;
    }

    if (findDuplicateStudentRoll(working, clean)) {
      skipped += 1;
      continue;
    }
    if (clean.studentCode && findDuplicateStudentCode(working, clean.studentCode)) {
      skipped += 1;
      continue;
    }

    const stu = {
      id: generateId('stu'),
      ...clean,
      createdAt: now,
      updatedAt: now,
    };
    working.push(stu);
    toInsert.push(stu);
  }

  if (toInsert.length === 0) {
    throw makeErr(
      'DUPLICATE',
      'সবগুলো শিক্ষার্থীর রোল বা আইডি ইতিমধ্যে বিদ্যমান রয়েছে।',
      'All provided student rolls or IDs already exist.',
    );
  }

  await db.runTransaction('students', 'readwrite', async (tx) => {
    const store = tx.objectStore('students');
    for (const rec of toInsert) store.add(rec);
  });

  await logActivity(
    ACTIVITY_TYPES.STUDENTS_UPDATED,
    `Excel imported ${toInsert.length} student profile(s).`,
    { entity: 'student', added: toInsert.length, skipped },
  );

  return { added: toInsert.length, skipped };
}

/**
 * Promotes selected students atomically to a target year, class, section, and group.
 * Refuses colliding rolls in target scope and preserves all historical marks/result links.
 */
export async function promoteStudents({ studentIds, targetYearId = '', targetClassId = '', targetSectionId = '', targetGroupId = '' }) {
  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    throw makeErr('REQUIRED', 'প্রমোশনের জন্য অন্তত একজন শিক্ষার্থী নির্বাচন করুন।', 'Select at least one student to promote.');
  }

  const all = await db.getAll('students');
  const selectedSet = new Set(studentIds);
  const targets = all.filter((s) => selectedSet.has(s.id));
  if (targets.length === 0) {
    throw makeErr('NOT_FOUND', 'নির্বাচিত শিক্ষার্থী পাওয়া যায়নি।', 'Selected students not found.');
  }

  const nonSelected = all.filter((s) => !selectedSet.has(s.id));
  const checkPool = [...nonSelected];
  const collisions = [];
  const now = new Date().toISOString();
  const toUpdate = [];

  for (const stu of targets) {
    const nextRec = {
      ...stu,
      academicYearId: String(targetYearId || stu.academicYearId || ''),
      classId: String(targetClassId || ''),
      sectionId: String(targetSectionId || ''),
      groupId: String(targetGroupId || ''),
      updatedAt: now,
    };
    const dup = findDuplicateStudentRoll(checkPool, nextRec, stu.id);
    if (dup) {
      collisions.push(nextRec.roll);
      continue;
    }
    checkPool.push(nextRec);
    toUpdate.push(nextRec);
  }

  if (collisions.length > 0) {
    throw makeErr(
      'DUPLICATE_ROLL',
      `গন্তব্য শ্রেণি/শাখায় রোল ${collisions.slice(0, 6).join(', ')} ইতিমধ্যে রয়েছে। আগে রোল সমন্বয় করুন।`,
      `Roll collision in target class/section: ${collisions.slice(0, 6).join(', ')}.`,
    );
  }

  await db.runTransaction('students', 'readwrite', async (tx) => {
    const store = tx.objectStore('students');
    for (const rec of toUpdate) store.put(rec);
  });

  await logActivity(
    ACTIVITY_TYPES.STUDENTS_UPDATED,
    `Promoted ${toUpdate.length} student(s) to updated class/session.`,
    { entity: 'student', promoted: toUpdate.length },
  );

  return { promoted: toUpdate.length };
}

export async function deleteStudent(studentId) {
  const [existing, marks, results] = await Promise.all([
    db.get('students', studentId),
    db.getAll('marks'),
    db.getAll('results'),
  ]);
  if (!existing) return;

  if (marks.some((m) => m.studentId === studentId) || results.some((r) => r.studentId === studentId)) {
    throw makeErr(
      'HAS_LINKS',
      'এই শিক্ষার্থীর নম্বর বা ফলাফল সংরক্ষিত রয়েছে। তাই মুছে ফেলা যাবে না — পরিবর্তে অবস্থা “প্রাক্তন / আর্কাইভ” করুন।',
      'This student has recorded marks or results and cannot be deleted. Set status to Archived instead.',
    );
  }

  await db.delete('students', studentId);
  await logActivity(
    ACTIVITY_TYPES.STUDENTS_UPDATED,
    `Deleted student profile (Roll ${existing.roll}).`,
    { entity: 'student', id: studentId },
  );
}
