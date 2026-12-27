/**
 * Smart Edu — Examination Management Service
 * Manages exams and examSubjects (subject & marks distribution mapping) in SmartEduDB.
 * Includes locking guards, duplicate detection, safe deletion, cloning, and Hifz flags
 * compatible with merit-rank-engine.js.
 */

import { db } from '../../core/database.js';
import { generateId } from '../../core/utilities.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';
import { STANDARD_GRADING_ID, loadGradingSystems } from '../grading/grading-service.js';

export const EXAM_TYPES = [
  { id: 'half_yearly', bn: 'অর্ধবার্ষিক পরীক্ষা', en: 'Half-Yearly Exam' },
  { id: 'annual', bn: 'বার্ষিক পরীক্ষা', en: 'Annual Exam' },
  { id: 'term', bn: 'সাময়িক পরীক্ষা', en: 'Term Exam' },
  { id: 'model', bn: 'মডেল টেস্ট', en: 'Model Test' },
  { id: 'monthly', bn: 'মাসিক পরীক্ষা', en: 'Monthly Test' },
  { id: 'other', bn: 'অন্যান্য পরীক্ষা', en: 'Other Exam' },
];

export const EXAM_STATUSES = [
  { id: 'draft', bn: 'খসড়া', en: 'Draft' },
  { id: 'scheduled', bn: 'নির্ধারিত', en: 'Scheduled' },
  { id: 'ongoing', bn: 'চলমান', en: 'Ongoing' },
  { id: 'completed', bn: 'সম্পন্ন', en: 'Completed' },
  { id: 'locked', bn: 'লককৃত', en: 'Locked' },
];

export function getExamTypeLabel(typeId, lang = 'bn') {
  const item = EXAM_TYPES.find((t) => t.id === typeId);
  return item ? (lang === 'bn' ? item.bn : item.en) : typeId;
}

export function getExamStatusLabel(statusId, lang = 'bn') {
  const item = EXAM_STATUSES.find((s) => s.id === statusId);
  return item ? (lang === 'bn' ? item.bn : item.en) : statusId;
}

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

/**
 * Loads exams, exam subject mappings, and supporting academic references in parallel.
 */
export async function loadExamsSnapshot() {
  const [exams, examSubjects, academicYears, classes, groups, subjects, marks, results, gradingSystems] = await Promise.all([
    db.getAll('exams'),
    db.getAll('examSubjects'),
    db.getAll('academicYears'),
    db.getAll('classes'),
    db.getAll('groups'),
    db.getAll('subjects'),
    db.getAll('marks'),
    db.getAll('results'),
    loadGradingSystems(),
  ]);

  const sortedExams = [...exams].sort((a, b) => {
    const da = String(b.startDate || b.updatedAt || b.createdAt || '');
    const dbStr = String(a.startDate || a.updatedAt || a.createdAt || '');
    return da.localeCompare(dbStr);
  });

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

  const sortedExamSubjects = [...examSubjects].sort((a, b) => {
    const oa = Number.isFinite(Number(a.order)) ? Number(a.order) : 9999;
    const ob = Number.isFinite(Number(b.order)) ? Number(b.order) : 9999;
    if (oa !== ob) return oa - ob;
    return String(a.subjectName || '').localeCompare(String(b.subjectName || ''), 'bn');
  });

  return {
    exams: sortedExams,
    examSubjects: sortedExamSubjects,
    academicYears: sortedYears,
    classes: sortedClasses,
    groups: sortedGroups,
    subjects,
    marks,
    results,
    gradingSystems,
  };
}

/**
 * Creates or updates an examination record with full validation.
 */
export async function saveExam(payload) {
  const id = payload.id || null;
  const nameBn = String(payload.nameBn ?? '').trim();
  const nameEn = String(payload.nameEn ?? '').trim();
  const examType = EXAM_TYPES.some((t) => t.id === payload.examType) ? payload.examType : 'half_yearly';
  const academicYearId = String(payload.academicYearId ?? '').trim();
  const classId = String(payload.classId ?? '').trim(); // Optional — exams do not require a class
  const groupId = String(payload.groupId ?? '').trim();
  const gradingSystemId = String(payload.gradingSystemId ?? '').trim() || STANDARD_GRADING_ID;
  const startDate = String(payload.startDate ?? '').trim();
  const endDate = String(payload.endDate ?? '').trim();
  const status = EXAM_STATUSES.some((s) => s.id === payload.status) ? payload.status : 'draft';
  const notes = String(payload.notes ?? '').trim();

  const weightRaw = String(payload.weightPercent ?? '').trim();
  const weightPercent = weightRaw === '' ? 100 : Number(weightRaw);
  const passRaw = String(payload.passPercent ?? '').trim();
  const passPercent = passRaw === '' ? 33 : Number(passRaw);

  if (!nameBn && !nameEn) {
    throw makeErr('REQUIRED', 'পরীক্ষার বাংলা অথবা ইংরেজি নাম লিখুন।', 'Enter exam name in Bengali or English.');
  }
  if (!academicYearId) {
    throw makeErr('REQUIRED', 'একটি শিক্ষাবর্ষ নির্বাচন করুন।', 'Select an academic year.');
  }
  if (startDate && endDate && endDate < startDate) {
    throw makeErr('INVALID_DATE', 'শেষের তারিখ শুরুর তারিখের আগে হতে পারবে না।', 'End date cannot be earlier than start date.');
  }
  if (!Number.isFinite(weightPercent) || weightPercent < 0 || weightPercent > 100) {
    throw makeErr('INVALID_WEIGHT', 'ফলাফলের ওজন ০ থেকে ১০০%-এর মধ্যে হতে হবে।', 'Result weight must be between 0 and 100%.');
  }
  if (!Number.isFinite(passPercent) || passPercent < 0 || passPercent > 100) {
    throw makeErr('INVALID_PASS', 'পাশের শতকরা হার ০ থেকে ১০০%-এর মধ্যে হতে হবে।', 'Pass percentage must be between 0 and 100%.');
  }

  const all = await db.getAll('exams');
  const existing = id ? all.find((e) => e.id === id) : null;
  if (id && !existing) {
    throw makeErr('NOT_FOUND', 'পরীক্ষাটি খুঁজে পাওয়া যায়নি।', 'Exam not found.');
  }
  if (existing && existing.status === 'locked') {
    throw makeErr('LOCKED', 'লক করা পরীক্ষা সম্পাদনা করা যাবে না। আগে আনলক করুন।', 'Locked exam cannot be edited. Unlock it first.');
  }

  const duplicate = all.find((e) => {
    if (e.id === id) return false;
    if (e.academicYearId !== academicYearId || String(e.classId || '') !== classId || String(e.groupId || '') !== groupId) return false;
    return (nameBn && norm(e.nameBn || e.name) === norm(nameBn)) || (nameEn && norm(e.nameEn || e.name) === norm(nameEn));
  });
  if (duplicate) {
    throw makeErr(
      'DUPLICATE',
      'একই শিক্ষাবর্ষে এই নামের পরীক্ষা ইতিমধ্যে রয়েছে।',
      'An exam with this name already exists for the selected academic year.',
    );
  }

  const now = new Date().toISOString();
  const saved = id
    ? {
        ...existing,
        name: nameBn || nameEn,
        nameBn,
        nameEn,
        examType,
        academicYearId,
        classId,
        groupId,
        gradingSystemId,
        startDate,
        endDate,
        status,
        weightPercent,
        passPercent,
        notes,
        updatedAt: now,
      }
    : {
        id: generateId('exm'),
        name: nameBn || nameEn,
        nameBn,
        nameEn,
        examType,
        academicYearId,
        classId,
        groupId,
        gradingSystemId,
        startDate,
        endDate,
        status,
        weightPercent,
        passPercent,
        notes,
        createdAt: now,
        updatedAt: now,
      };

  if (id) {
    await db.put('exams', saved);
  } else {
    await db.add('exams', saved);
  }

  await logActivity(
    ACTIVITY_TYPES.EXAMS_UPDATED,
    `${id ? 'Updated' : 'Created'} exam "${saved.nameEn || saved.nameBn}".`,
    { entity: 'exam', id: saved.id, status: saved.status },
  );

  return saved;
}

/**
 * Transitions exam status (including lock / unlock).
 */
export async function setExamStatus(examId, nextStatus) {
  if (!EXAM_STATUSES.some((s) => s.id === nextStatus)) {
    throw makeErr('INVALID', 'পরীক্ষার অবস্থা সঠিক নয়।', 'Invalid exam status.');
  }
  const existing = await db.get('exams', examId);
  if (!existing) {
    throw makeErr('NOT_FOUND', 'পরীক্ষাটি খুঁজে পাওয়া যায়নি।', 'Exam not found.');
  }

  const now = new Date().toISOString();
  const updated = {
    ...existing,
    status: nextStatus,
    lockedAt: nextStatus === 'locked' ? now : (existing.lockedAt || null),
    updatedAt: now,
  };
  await db.put('exams', updated);

  await logActivity(
    ACTIVITY_TYPES.EXAMS_UPDATED,
    `Changed exam "${updated.nameEn || updated.nameBn}" status to ${nextStatus}.`,
    { entity: 'exam', id: updated.id, status: nextStatus },
  );

  return updated;
}

/**
 * Duplicates an exam and all its subject mark mappings as a fresh Draft.
 */
export async function duplicateExam(examId) {
  const [source, allMappings] = await Promise.all([
    db.get('exams', examId),
    db.getAll('examSubjects'),
  ]);
  if (!source) {
    throw makeErr('NOT_FOUND', 'পরীক্ষাটি খুঁজে পাওয়া যায়নি।', 'Exam not found.');
  }

  const now = new Date().toISOString();
  const newExamId = generateId('exm');
  const copyBn = source.nameBn ? `${source.nameBn} (কপি)` : '';
  const copyEn = source.nameEn ? `${source.nameEn} (Copy)` : '';

  const newExam = {
    ...source,
    id: newExamId,
    name: copyBn || copyEn,
    nameBn: copyBn,
    nameEn: copyEn,
    status: 'draft',
    lockedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  const relatedMappings = allMappings.filter((m) => m.examId === examId);

  await db.runTransaction(['exams', 'examSubjects'], 'readwrite', async (tx) => {
    tx.objectStore('exams').add(newExam);
    const mapStore = tx.objectStore('examSubjects');
    for (const m of relatedMappings) {
      mapStore.add({
        ...m,
        id: generateId('esub'),
        examId: newExamId,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  await logActivity(
    ACTIVITY_TYPES.EXAMS_UPDATED,
    `Duplicated exam "${source.nameEn || source.nameBn}" with ${relatedMappings.length} subjects.`,
    { entity: 'exam', id: newExamId, copiedFrom: examId },
  );

  return newExam;
}

/**
 * Deletes an exam and its subject mappings inside one atomic transaction.
 * Refuses deletion when marks or results are already recorded.
 */
export async function deleteExam(examId) {
  const [existing, marks, results, mappings] = await Promise.all([
    db.get('exams', examId),
    db.getAll('marks'),
    db.getAll('results'),
    db.getAll('examSubjects'),
  ]);
  if (!existing) return;

  if (existing.status === 'locked') {
    throw makeErr('LOCKED', 'লক করা পরীক্ষা মুছে ফেলা যাবে না। আগে আনলক করুন।', 'Locked exam cannot be deleted. Unlock it first.');
  }
  if (marks.some((m) => m.examId === examId) || results.some((r) => r.examId === examId)) {
    throw makeErr(
      'HAS_LINKS',
      'এই পরীক্ষায় নম্বর বা ফলাফল সংরক্ষিত রয়েছে। তাই এটি মুছে ফেলা যাবে না।',
      'This exam has recorded marks or results and cannot be deleted.',
    );
  }

  const relatedIds = mappings.filter((m) => m.examId === examId).map((m) => m.id);
  await db.runTransaction(['exams', 'examSubjects'], 'readwrite', async (tx) => {
    tx.objectStore('exams').delete(examId);
    const mapStore = tx.objectStore('examSubjects');
    for (const mid of relatedIds) {
      mapStore.delete(mid);
    }
  });

  await logActivity(
    ACTIVITY_TYPES.EXAMS_UPDATED,
    `Deleted exam "${existing.nameEn || existing.nameBn}".`,
    { entity: 'exam', id: examId },
  );
}

/* ==========================================
   EXAM SUBJECT & MARKS DISTRIBUTION MAPPING
   ========================================== */

function parseOptionalMark(val) {
  const str = String(val ?? '').trim();
  if (str === '') return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : NaN;
}

export async function saveExamSubject(payload) {
  const id = payload.id || null;
  const examId = String(payload.examId ?? '').trim();
  const subjectId = String(payload.subjectId ?? '').trim();
  const subjectName = String(payload.subjectName ?? '').trim();
  const subjectCode = String(payload.subjectCode ?? '').trim().toUpperCase();
  const examDate = String(payload.examDate ?? '').trim();
  const hifzRaw = String(payload.hifz ?? '').trim().toUpperCase();
  const hifz = hifzRaw === 'YES' || hifzRaw === 'NO' ? hifzRaw : '';

  const fullMarks = Number(payload.fullMarks);
  const passMarks = Number(payload.passMarks);
  const writtenFull = parseOptionalMark(payload.writtenFull);
  const mcqFull = parseOptionalMark(payload.mcqFull);
  const practicalFull = parseOptionalMark(payload.practicalFull);

  if (!examId) {
    throw makeErr('REQUIRED', 'পরীক্ষা নির্বাচন করা হয়নি।', 'Exam reference is missing.');
  }
  const exam = await db.get('exams', examId);
  if (!exam) {
    throw makeErr('NOT_FOUND', 'পরীক্ষাটি খুঁজে পাওয়া যায়নি।', 'Exam not found.');
  }
  if (exam.status === 'locked') {
    throw makeErr('LOCKED', 'লক করা পরীক্ষায় বিষয় পরিবর্তন করা যাবে না। আগে আনলক করুন।', 'Cannot modify subjects on a locked exam.');
  }
  if (!subjectName) {
    throw makeErr('REQUIRED', 'বিষয়ের নাম লিখুন বা তালিকা থেকে নির্বাচন করুন।', 'Enter or select a subject name.');
  }
  if (!Number.isFinite(fullMarks) || fullMarks <= 0) {
    throw makeErr('INVALID', 'পূর্ণমান অবশ্যই ০-এর বেশি হতে হবে।', 'Full marks must be greater than 0.');
  }
  if (!Number.isFinite(passMarks) || passMarks < 0 || passMarks > fullMarks) {
    throw makeErr('INVALID', 'পাস নম্বর ০ থেকে পূর্ণমানের মধ্যে হতে হবে।', 'Pass marks must be between 0 and full marks.');
  }

  for (const part of [writtenFull, mcqFull, practicalFull]) {
    if (part !== null && (!Number.isFinite(part) || part < 0)) {
      throw makeErr('INVALID', 'লিখিত, MCQ বা ব্যবহারিক নম্বর ঋণাত্মক হতে পারবে না।', 'Component marks cannot be negative.');
    }
  }
  const componentSum = (writtenFull || 0) + (mcqFull || 0) + (practicalFull || 0);
  if (componentSum > fullMarks) {
    throw makeErr(
      'INVALID_SUM',
      `লিখিত, MCQ ও ব্যবহারিকের যোগফল (${componentSum}) পূর্ণমানের (${fullMarks}) বেশি হতে পারবে না।`,
      `Sum of written, MCQ, and practical marks (${componentSum}) cannot exceed full marks (${fullMarks}).`,
    );
  }

  const all = await db.getAll('examSubjects');
  const inExam = all.filter((m) => m.examId === examId);
  const duplicate = inExam.find(
    (m) => m.id !== id && norm(m.subjectName) === norm(subjectName),
  );
  if (duplicate) {
    throw makeErr('DUPLICATE', `“${subjectName}” বিষয়টি এই পরীক্ষায় ইতিমধ্যে যুক্ত আছে।`, `Subject "${subjectName}" is already mapped to this exam.`);
  }

  const now = new Date().toISOString();
  const maxOrder = inExam.reduce((max, item) => Math.max(max, Number(item.order) || 0), 0);
  const parsedOrder = Number(payload.order);
  const finalOrder = Number.isFinite(parsedOrder) && parsedOrder > 0 ? Math.floor(parsedOrder) : maxOrder + 1;

  let saved;
  if (id) {
    const existing = inExam.find((m) => m.id === id);
    if (!existing) {
      throw makeErr('NOT_FOUND', 'বিষয় ম্যাপিং খুঁজে পাওয়া যায়নি।', 'Subject mapping not found.');
    }
    saved = {
      ...existing,
      subjectId,
      subjectName,
      subjectCode,
      classId: exam.classId,
      fullMarks,
      passMarks,
      writtenFull,
      mcqFull,
      practicalFull,
      examDate,
      hifz,
      order: finalOrder,
      updatedAt: now,
    };
    await db.put('examSubjects', saved);
  } else {
    saved = {
      id: generateId('esub'),
      examId,
      subjectId,
      subjectName,
      subjectCode,
      classId: exam.classId,
      fullMarks,
      passMarks,
      writtenFull,
      mcqFull,
      practicalFull,
      examDate,
      hifz,
      order: finalOrder,
      createdAt: now,
      updatedAt: now,
    };
    await db.add('examSubjects', saved);
  }

  await logActivity(
    ACTIVITY_TYPES.EXAMS_UPDATED,
    `${id ? 'Updated' : 'Added'} subject "${saved.subjectName}" in exam "${exam.nameEn || exam.nameBn}".`,
    { entity: 'examSubject', id: saved.id, examId },
  );

  return saved;
}

export async function reorderExamSubject(mappingId, direction) {
  const target = await db.get('examSubjects', mappingId);
  if (!target) return;

  const exam = await db.get('exams', target.examId);
  if (exam && exam.status === 'locked') {
    throw makeErr('LOCKED', 'লক করা পরীক্ষায় ক্রম পরিবর্তন করা যাবে না।', 'Cannot reorder subjects on a locked exam.');
  }

  const all = await db.getAll('examSubjects');
  const inExam = all
    .filter((m) => m.examId === target.examId)
    .sort((a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999));

  const idx = inExam.findIndex((m) => m.id === mappingId);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || swapIdx < 0 || swapIdx >= inExam.length) return;

  const reordered = [...inExam];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(swapIdx, 0, moved);
  const now = new Date().toISOString();

  await db.runTransaction('examSubjects', 'readwrite', async (tx) => {
    const store = tx.objectStore('examSubjects');
    reordered.forEach((item, i) => {
      store.put({ ...item, order: i + 1, updatedAt: now });
    });
  });
}

export async function deleteExamSubject(mappingId) {
  const [existing, marks] = await Promise.all([
    db.get('examSubjects', mappingId),
    db.getAll('marks'),
  ]);
  if (!existing) return;

  const exam = await db.get('exams', existing.examId);
  if (exam && exam.status === 'locked') {
    throw makeErr('LOCKED', 'লক করা পরীক্ষা থেকে বিষয় সরানো যাবে না।', 'Cannot remove subjects from a locked exam.');
  }

  const hasMarks = marks.some(
    (m) => m.examId === existing.examId && existing.subjectId && m.subjectId === existing.subjectId,
  );
  if (hasMarks) {
    throw makeErr(
      'HAS_LINKS',
      'এই বিষয়ে ইতিমধ্যে নম্বর এন্ট্রি রয়েছে, তাই এটি মুছে ফেলা যাবে না।',
      'Marks are already recorded for this subject and it cannot be removed.',
    );
  }

  await db.delete('examSubjects', mappingId);
  await logActivity(
    ACTIVITY_TYPES.EXAMS_UPDATED,
    `Removed subject "${existing.subjectName}" from exam.`,
    { entity: 'examSubject', id: mappingId, examId: existing.examId },
  );
}
