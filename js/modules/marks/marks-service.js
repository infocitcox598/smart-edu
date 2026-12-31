/**
 * Smart Edu — Marks Entry Service
 * Pure validation/calculation helpers plus atomic IndexedDB persistence
 * for SmartEduDB.marks (and quick real student creation in SmartEduDB.students).
 */

import { db } from '../../core/database.js';
import { generateId } from '../../core/utilities.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';
import { STANDARD_GRADING_ID, loadGradingSystems, resolveGradeFromPercentage } from '../grading/grading-service.js';
import { normalizeDigits, parseRoll, roundToTwo } from '../results/merit-rank-engine.js';

export const MARK_STATUSES = ['present', 'absent', 'exempt'];

/**
 * Parses a numeric mark typed in either English (0-9) or Bengali (০-৯) digits.
 * Returns:
 *   null  => blank / unentered
 *   NaN   => invalid non-numeric input
 *   num   => finite number
 */
export function parseMarkInput(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const cleaned = normalizeDigits(raw).replace(/,/g, '').trim();
  if (cleaned === '') return null;
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

/**
 * Sorts students by roll number numerically ascending (supports Bengali digits),
 * then alphabetically by name.
 */
export function compareStudentsByRoll(a, b) {
  const ra = parseRoll(a?.roll);
  const rb = parseRoll(b?.roll);
  if (ra !== null && rb !== null && ra !== rb) return ra - rb;
  if (ra !== null && rb === null) return -1;
  if (ra === null && rb !== null) return 1;
  const rollCmp = String(a?.roll ?? '').localeCompare(String(b?.roll ?? ''), 'bn', { numeric: true });
  if (rollCmp !== 0) return rollCmp;
  return String(a?.nameBn || a?.name || a?.nameEn || '').localeCompare(
    String(b?.nameBn || b?.name || b?.nameEn || ''),
    'bn',
  );
}

/**
 * Deterministic ID so saving marks never creates duplicate rows for the same
 * (exam, student, examSubject) tuple.
 */
export function buildMarkRecordId(examId, studentId, examSubjectKey) {
  return `mk_${examId}_${studentId}_${examSubjectKey}`;
}

/**
 * Returns true if an examSubject mapping has any positive component full marks.
 */
export function hasComponentMarks(examSubject) {
  if (!examSubject) return false;
  return (
    (Number(examSubject.writtenFull) > 0) ||
    (Number(examSubject.mcqFull) > 0) ||
    (Number(examSubject.practicalFull) > 0)
  );
}

/**
 * Returns the active component keys configured on an examSubject.
 */
export function getActiveComponents(examSubject) {
  const list = [];
  if (Number(examSubject?.writtenFull) > 0) {
    list.push({ key: 'written', fullKey: 'writtenFull', max: Number(examSubject.writtenFull), bn: 'লিখিত', en: 'Written' });
  }
  if (Number(examSubject?.mcqFull) > 0) {
    list.push({ key: 'mcq', fullKey: 'mcqFull', max: Number(examSubject.mcqFull), bn: 'MCQ', en: 'MCQ' });
  }
  if (Number(examSubject?.practicalFull) > 0) {
    list.push({ key: 'practical', fullKey: 'practicalFull', max: Number(examSubject.practicalFull), bn: 'ব্যবহারিক', en: 'Practical' });
  }
  return list;
}

/**
 * Evaluates a single marks row against examSubject full/pass marks and grading scale.
 * Pure function — safe for live UI updates, validation before save, and unit tests.
 */
export function evaluateMarkEntry({
  status = 'present',
  written = null,
  mcq = null,
  practical = null,
  directTotal = null,
  examSubject,
  gradingSystem = null,
}) {
  const safeStatus = MARK_STATUSES.includes(status) ? status : 'present';
  const fullMarks = Number(examSubject?.fullMarks) > 0 ? Number(examSubject.fullMarks) : 100;
  const passMarks = Number.isFinite(Number(examSubject?.passMarks)) && Number(examSubject?.passMarks) >= 0
    ? Number(examSubject.passMarks)
    : Math.round(fullMarks * 0.33);
  const useComponents = hasComponentMarks(examSubject);
  const components = useComponents ? getActiveComponents(examSubject) : [];

  if (safeStatus === 'absent') {
    return {
      status: 'absent',
      isEmpty: false,
      valid: true,
      errors: [],
      fieldErrors: {},
      written: null,
      mcq: null,
      practical: null,
      total: 0,
      obtainedMarks: 0,
      percentage: 0,
      grade: 'ABS',
      gp: 0,
      passed: false,
      remarkBn: 'অনুপস্থিত',
      remarkEn: 'Absent',
    };
  }

  if (safeStatus === 'exempt') {
    return {
      status: 'exempt',
      isEmpty: false,
      valid: true,
      errors: [],
      fieldErrors: {},
      written: null,
      mcq: null,
      practical: null,
      total: null,
      obtainedMarks: null,
      percentage: null,
      grade: 'EX',
      gp: null,
      passed: true,
      remarkBn: 'অব্যাহতি',
      remarkEn: 'Exempt',
    };
  }

  const errors = [];
  const fieldErrors = {};
  let parsedWritten = null;
  let parsedMcq = null;
  let parsedPractical = null;
  let total = null;

  if (useComponents) {
    let anyEntered = false;
    let sum = 0;
    const rawMap = { written, mcq, practical };
    const parsedMap = { written: null, mcq: null, practical: null };

    for (const comp of components) {
      const val = parseMarkInput(rawMap[comp.key]);
      if (val === null) continue;
      anyEntered = true;
      if (Number.isNaN(val)) {
        const msg = `${comp.bn} নম্বরটি সঠিক সংখ্যা নয়।`;
        errors.push(msg);
        fieldErrors[comp.key] = msg;
        continue;
      }
      if (val < 0) {
        const msg = `${comp.bn} নম্বর ঋণাত্মক হতে পারবে না।`;
        errors.push(msg);
        fieldErrors[comp.key] = msg;
        continue;
      }
      if (val > comp.max) {
        const msg = `${comp.bn} নম্বর সর্বোচ্চ ${comp.max}-এর বেশি হতে পারবে না।`;
        errors.push(msg);
        fieldErrors[comp.key] = msg;
        continue;
      }
      parsedMap[comp.key] = roundToTwo(val);
      sum += val;
    }

    parsedWritten = parsedMap.written;
    parsedMcq = parsedMap.mcq;
    parsedPractical = parsedMap.practical;

    if (!anyEntered && errors.length === 0) {
      return {
        status: 'present',
        isEmpty: true,
        valid: true,
        errors: [],
        fieldErrors: {},
        written: null,
        mcq: null,
        practical: null,
        total: null,
        obtainedMarks: null,
        percentage: null,
        grade: '-',
        gp: null,
        passed: false,
        remarkBn: '',
        remarkEn: '',
      };
    }

    if (errors.length === 0) {
      total = roundToTwo(sum);
    }
  } else {
    const val = parseMarkInput(directTotal);
    if (val === null) {
      return {
        status: 'present',
        isEmpty: true,
        valid: true,
        errors: [],
        fieldErrors: {},
        written: null,
        mcq: null,
        practical: null,
        total: null,
        obtainedMarks: null,
        percentage: null,
        grade: '-',
        gp: null,
        passed: false,
        remarkBn: '',
        remarkEn: '',
      };
    }
    if (Number.isNaN(val)) {
      const msg = 'প্রাপ্ত নম্বরটি সঠিক সংখ্যা নয়।';
      errors.push(msg);
      fieldErrors.directTotal = msg;
    } else if (val < 0) {
      const msg = 'প্রাপ্ত নম্বর ঋণাত্মক হতে পারবে না।';
      errors.push(msg);
      fieldErrors.directTotal = msg;
    } else if (val > fullMarks) {
      const msg = `প্রাপ্ত নম্বর পূর্ণমান ${fullMarks}-এর বেশি হতে পারবে না।`;
      errors.push(msg);
      fieldErrors.directTotal = msg;
    } else {
      total = roundToTwo(val);
    }
  }

  if (total !== null && total > fullMarks) {
    const msg = `মোট নম্বর পূর্ণমান ${fullMarks}-এর বেশি হতে পারবে না।`;
    errors.push(msg);
    fieldErrors.total = msg;
  }

  if (errors.length > 0 || total === null) {
    return {
      status: 'present',
      isEmpty: false,
      valid: false,
      errors,
      fieldErrors,
      written: parsedWritten,
      mcq: parsedMcq,
      practical: parsedPractical,
      total: null,
      obtainedMarks: null,
      percentage: null,
      grade: '!',
      gp: null,
      passed: false,
      remarkBn: 'ভুল নম্বর',
      remarkEn: 'Invalid',
    };
  }

  const percentage = roundToTwo((total / fullMarks) * 100);
  const belowPassMarks = total < passMarks;
  const resolved = resolveGradeFromPercentage(percentage, gradingSystem);
  const passed = !belowPassMarks && resolved.passed;
  const grade = belowPassMarks ? 'F' : resolved.grade;
  const gp = belowPassMarks ? 0 : resolved.gp;

  return {
    status: 'present',
    isEmpty: false,
    valid: true,
    errors: [],
    fieldErrors: {},
    written: parsedWritten,
    mcq: parsedMcq,
    practical: parsedPractical,
    total,
    obtainedMarks: total,
    percentage,
    grade,
    gp,
    passed,
    remarkBn: belowPassMarks ? 'অকৃতকার্য' : resolved.remarkBn,
    remarkEn: belowPassMarks ? 'Fail' : resolved.remarkEn,
  };
}

/**
 * Computes summary KPI statistics for a list of evaluated rows.
 */
export function computeEntryStats(evaluatedList) {
  const totalStudents = evaluatedList.length;
  let enteredCount = 0;
  let absentCount = 0;
  let exemptCount = 0;
  let passedCount = 0;
  let failedCount = 0;
  let percentSum = 0;
  let percentCount = 0;
  let invalidCount = 0;

  for (const item of evaluatedList) {
    if (!item.valid) {
      invalidCount += 1;
      continue;
    }
    if (item.status === 'absent') {
      absentCount += 1;
      enteredCount += 1;
      failedCount += 1;
      continue;
    }
    if (item.status === 'exempt') {
      exemptCount += 1;
      enteredCount += 1;
      continue;
    }
    if (item.isEmpty) continue;
    enteredCount += 1;
    if (item.passed) passedCount += 1;
    else failedCount += 1;
    if (Number.isFinite(item.percentage)) {
      percentSum += item.percentage;
      percentCount += 1;
    }
  }

  const pendingCount = Math.max(0, totalStudents - enteredCount - invalidCount);
  const averagePercent = percentCount > 0 ? roundToTwo(percentSum / percentCount) : 0;
  const gradedCount = passedCount + failedCount;
  const passRate = gradedCount > 0 ? roundToTwo((passedCount / gradedCount) * 100) : 0;

  return {
    totalStudents,
    enteredCount,
    absentCount,
    exemptCount,
    pendingCount,
    passedCount,
    failedCount,
    invalidCount,
    averagePercent,
    passRate,
  };
}

/**
 * Computes overall summary across all subjects for one student in Student-wise mode.
 * Respects Hifz "NO" exclusion rule matching merit-rank-engine.js.
 */
export function computeStudentSummary(subjectEntries) {
  let totalObtained = 0;
  let totalFull = 0;
  let gpSum = 0;
  let countedSubjects = 0;
  let anyFailed = false;
  let anyEntered = false;
  let allAbsent = true;

  for (const item of subjectEntries) {
    const hifzVal = String(item.examSubject?.hifz ?? '').trim().toUpperCase();
    if (hifzVal === 'NO') continue;
    const ev = item.evaluation;
    if (!ev || !ev.valid || ev.isEmpty || ev.status === 'exempt') continue;

    anyEntered = true;
    const full = Number(item.examSubject?.fullMarks) > 0 ? Number(item.examSubject.fullMarks) : 100;
    totalFull += full;
    countedSubjects += 1;

    if (ev.status === 'absent') {
      anyFailed = true;
      continue;
    }

    allAbsent = false;
    totalObtained += Number(ev.total) || 0;
    gpSum += Number(ev.gp) || 0;
    if (!ev.passed) anyFailed = true;
  }

  if (!anyEntered || countedSubjects === 0) {
    return {
      countedSubjects: 0,
      totalObtained: 0,
      totalFull: 0,
      percentage: 0,
      gpa: 0,
      status: 'pending',
    };
  }

  const percentage = totalFull > 0 ? roundToTwo((totalObtained / totalFull) * 100) : 0;
  const gpa = anyFailed ? 0 : roundToTwo(gpSum / countedSubjects);
  const status = allAbsent ? 'absent' : (anyFailed ? 'fail' : 'pass');

  return {
    countedSubjects,
    totalObtained: roundToTwo(totalObtained),
    totalFull: roundToTwo(totalFull),
    percentage,
    gpa,
    status,
  };
}

/**
 * Parses quick bulk-add lines like:
 *   1, রহিম উদ্দিন
 *   ২\tকরিম মিয়া
 *   3 - ফাতেমা বেগম
 *   4 সালমা আক্তার
 */
export function parseQuickStudentLines(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const parsed = [];
  const errors = [];

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return;
    const match = line.match(/^([0-9০-৯A-Za-z\-]+)\s*(?:[,|\t;:\-–—]+|\s+)\s*(.+)$/);
    if (!match) {
      errors.push(`লাইন ${idx + 1}: "${line}" (সঠিক ফরম্যাট: রোল, নাম)`);
      return;
    }
    const roll = normalizeDigits(match[1]).trim();
    const name = match[2].trim();
    if (!roll || !name) {
      errors.push(`লাইন ${idx + 1}: রোল ও নাম দুটোই লিখুন।`);
      return;
    }
    parsed.push({ roll, name });
  });

  return { parsed, errors };
}

/* ==========================================
   INDEXEDDB WORKSPACE & PERSISTENCE
   ========================================== */

function makeErr(code, messageBn, messageEn) {
  const err = new Error(messageBn);
  err.code = code;
  err.messageBn = messageBn;
  err.messageEn = messageEn;
  return err;
}

export async function loadMarksWorkspace() {
  const [exams, examSubjects, academicYears, classes, sections, groups, students, marks, gradingSystems] = await Promise.all([
    db.getAll('exams'),
    db.getAll('examSubjects'),
    db.getAll('academicYears'),
    db.getAll('classes'),
    db.getAll('sections'),
    db.getAll('groups'),
    db.getAll('students'),
    db.getAll('marks'),
    loadGradingSystems(),
  ]);

  const sortedExams = [...exams].sort((a, b) =>
    String(b.startDate || b.updatedAt || b.createdAt || '').localeCompare(
      String(a.startDate || a.updatedAt || a.createdAt || ''),
    ),
  );

  const sortedExamSubjects = [...examSubjects].sort((a, b) => {
    const oa = Number.isFinite(Number(a.order)) ? Number(a.order) : 9999;
    const ob = Number.isFinite(Number(b.order)) ? Number(b.order) : 9999;
    if (oa !== ob) return oa - ob;
    return String(a.subjectName || '').localeCompare(String(b.subjectName || ''), 'bn');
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

  const sortedStudents = [...students].sort(compareStudentsByRoll);

  return {
    exams: sortedExams,
    examSubjects: sortedExamSubjects,
    academicYears: sortedYears,
    classes: sortedClasses,
    sections,
    groups,
    students: sortedStudents,
    marks,
    gradingSystems,
  };
}

/**
 * Adds a real student record directly to SmartEduDB.students.
 */
export async function addQuickStudent({ roll, nameBn, nameEn = '', academicYearId = '', classId = '', sectionId = '', groupId = '' }) {
  const cleanRoll = normalizeDigits(roll).trim();
  const cleanBn = String(nameBn ?? '').trim();
  const cleanEn = String(nameEn ?? '').trim();
  if (!cleanRoll) {
    throw makeErr('REQUIRED', 'শিক্ষার্থীর রোল নম্বর লিখুন।', 'Enter student roll number.');
  }
  if (!cleanBn && !cleanEn) {
    throw makeErr('REQUIRED', 'শিক্ষার্থীর নাম লিখুন।', 'Enter student name.');
  }

  const all = await db.getAll('students');
  const dup = all.find(
    (s) =>
      String(s.academicYearId || '') === String(academicYearId || '') &&
      String(s.classId || '') === String(classId || '') &&
      String(s.sectionId || '') === String(sectionId || '') &&
      normalizeDigits(s.roll).trim() === cleanRoll,
  );
  if (dup) {
    throw makeErr('DUPLICATE', `রোল ${cleanRoll} এই শ্রেণি/শাখায় ইতিমধ্যে আছে।`, `Roll ${cleanRoll} already exists in this class/section.`);
  }

  const now = new Date().toISOString();
  const student = {
    id: generateId('stu'),
    studentCode: '',
    roll: cleanRoll,
    name: cleanBn || cleanEn,
    nameBn: cleanBn || cleanEn,
    nameEn: cleanEn,
    academicYearId,
    classId,
    sectionId,
    groupId,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
  await db.add('students', student);
  await logActivity(ACTIVITY_TYPES.MARKS_UPDATED, `Added student roll ${cleanRoll} for marks entry.`, { entity: 'student', id: student.id });
  return student;
}

/**
 * Bulk-adds multiple real student records inside a single transaction.
 * Skips duplicate rolls within the same scope and returns counts.
 */
export async function addBulkQuickStudents(entries, { academicYearId = '', classId = '', sectionId = '', groupId = '' }) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw makeErr('REQUIRED', 'কমপক্ষে একজন শিক্ষার্থীর রোল ও নাম দিন।', 'Provide at least one roll and name.');
  }

  const existing = await db.getAll('students');
  const usedRolls = new Set(
    existing
      .filter(
        (s) =>
          String(s.academicYearId || '') === String(academicYearId || '') &&
          String(s.classId || '') === String(classId || '') &&
          String(s.sectionId || '') === String(sectionId || ''),
      )
      .map((s) => normalizeDigits(s.roll).trim()),
  );

  const now = new Date().toISOString();
  const toInsert = [];
  let skipped = 0;

  for (const item of entries) {
    const cleanRoll = normalizeDigits(item.roll).trim();
    const cleanName = String(item.name ?? '').trim();
    if (!cleanRoll || !cleanName || usedRolls.has(cleanRoll)) {
      skipped += 1;
      continue;
    }
    usedRolls.add(cleanRoll);
    toInsert.push({
      id: generateId('stu'),
      studentCode: '',
      roll: cleanRoll,
      name: cleanName,
      nameBn: cleanName,
      nameEn: '',
      academicYearId,
      classId,
      sectionId,
      groupId,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
  }

  if (toInsert.length === 0) {
    throw makeErr('DUPLICATE', 'সবগুলো রোল ইতিমধ্যে বিদ্যমান রয়েছে।', 'All provided rolls already exist.');
  }

  await db.runTransaction('students', 'readwrite', async (tx) => {
    const store = tx.objectStore('students');
    for (const stu of toInsert) store.add(stu);
  });

  await logActivity(ACTIVITY_TYPES.MARKS_UPDATED, `Bulk-added ${toInsert.length} students for marks entry.`, {
    entity: 'student',
    added: toInsert.length,
    skipped,
  });

  return { added: toInsert.length, skipped };
}

function buildRecordObject({ existingRecord, exam, examSubject, student, evaluation, gradingSystemId, now }) {
  const examSubjectKey = examSubject.id;
  return {
    id: existingRecord?.id || buildMarkRecordId(exam.id, student.id, examSubjectKey),
    examId: exam.id,
    examSubjectId: examSubject.id,
    subjectId: examSubject.subjectId || examSubject.id,
    subjectName: examSubject.subjectName || '',
    subjectCode: examSubject.subjectCode || '',
    studentId: student.id,
    studentRoll: student.roll || '',
    studentName: student.nameBn || student.name || student.nameEn || '',
    classId: student.classId || exam.classId || '',
    sectionId: student.sectionId || '',
    groupId: student.groupId || exam.groupId || '',
    academicYearId: exam.academicYearId || student.academicYearId || '',
    gradingSystemId: gradingSystemId || exam.gradingSystemId || STANDARD_GRADING_ID,
    hifz: examSubject.hifz || '',
    status: evaluation.status,
    written: evaluation.written,
    mcq: evaluation.mcq,
    practical: evaluation.practical,
    total: evaluation.total,
    obtainedMarks: evaluation.obtainedMarks,
    fullMarks: Number(examSubject.fullMarks) || 100,
    passMarks: Number.isFinite(Number(examSubject.passMarks)) ? Number(examSubject.passMarks) : 33,
    percentage: evaluation.percentage,
    grade: evaluation.grade,
    gp: evaluation.gp,
    passed: evaluation.passed,
    remarkBn: evaluation.remarkBn || '',
    remarkEn: evaluation.remarkEn || '',
    createdAt: existingRecord?.createdAt || now,
    updatedAt: now,
  };
}

/**
 * Saves a batch of subject-wise marks inside a single atomic IndexedDB transaction.
 * Blank rows delete an existing mark record if one was previously saved.
 */
export async function saveSubjectMarksBatch({ exam, examSubject, rows, existingMarkMap, gradingSystem }) {
  if (!exam || !examSubject) {
    throw makeErr('REQUIRED', 'পরীক্ষা ও বিষয় নির্বাচন করুন।', 'Select an exam and subject.');
  }
  if (exam.status === 'locked') {
    throw makeErr('LOCKED', 'লক করা পরীক্ষায় নম্বর পরিবর্তন করা যাবে না।', 'Cannot modify marks for a locked exam.');
  }

  const toPut = [];
  const toDelete = [];
  const invalidRolls = [];
  const now = new Date().toISOString();

  for (const row of rows) {
    const evalResult = evaluateMarkEntry({
      status: row.status,
      written: row.written,
      mcq: row.mcq,
      practical: row.practical,
      directTotal: row.directTotal,
      examSubject,
      gradingSystem,
    });
    if (!evalResult.valid) {
      invalidRolls.push(row.student?.roll || '?');
      continue;
    }

    const existingRecord = existingMarkMap.get(row.student.id) || null;
    if (evalResult.isEmpty) {
      if (existingRecord) toDelete.push(existingRecord.id);
      continue;
    }

    toPut.push(
      buildRecordObject({
        existingRecord,
        exam,
        examSubject,
        student: row.student,
        evaluation: evalResult,
        gradingSystemId: gradingSystem?.id || exam.gradingSystemId || STANDARD_GRADING_ID,
        now,
      }),
    );
  }

  if (invalidRolls.length > 0) {
    throw makeErr(
      'INVALID_MARKS',
      `রোল ${invalidRolls.join(', ')}-এর নম্বর সঠিক সীমার মধ্যে নয়। আগে সংশোধন করুন।`,
      `Invalid marks found for roll(s): ${invalidRolls.join(', ')}. Fix them before saving.`,
    );
  }

  if (toPut.length === 0 && toDelete.length === 0) {
    return { saved: 0, deleted: 0 };
  }

  await db.runTransaction('marks', 'readwrite', async (tx) => {
    const store = tx.objectStore('marks');
    for (const rec of toPut) store.put(rec);
    for (const delId of toDelete) store.delete(delId);
  });

  await logActivity(
    ACTIVITY_TYPES.MARKS_UPDATED,
    `Saved ${toPut.length} marks${toDelete.length ? ` (cleared ${toDelete.length})` : ''} for "${examSubject.subjectName}" in "${exam.nameEn || exam.nameBn}".`,
    { entity: 'marks', examId: exam.id, examSubjectId: examSubject.id, saved: toPut.length, deleted: toDelete.length },
  );

  return { saved: toPut.length, deleted: toDelete.length };
}

/**
 * Saves all subjects for a single student inside one atomic transaction.
 */
export async function saveStudentMarksBatch({ exam, student, items, gradingSystem }) {
  if (!exam || !student) {
    throw makeErr('REQUIRED', 'পরীক্ষা ও শিক্ষার্থী নির্বাচন করুন।', 'Select an exam and student.');
  }
  if (exam.status === 'locked') {
    throw makeErr('LOCKED', 'লক করা পরীক্ষায় নম্বর পরিবর্তন করা যাবে না।', 'Cannot modify marks for a locked exam.');
  }

  const toPut = [];
  const toDelete = [];
  const invalidSubjects = [];
  const now = new Date().toISOString();

  for (const item of items) {
    const evalResult = evaluateMarkEntry({
      status: item.status,
      written: item.written,
      mcq: item.mcq,
      practical: item.practical,
      directTotal: item.directTotal,
      examSubject: item.examSubject,
      gradingSystem,
    });
    if (!evalResult.valid) {
      invalidSubjects.push(item.examSubject?.subjectName || '?');
      continue;
    }

    if (evalResult.isEmpty) {
      if (item.existingRecord) toDelete.push(item.existingRecord.id);
      continue;
    }

    toPut.push(
      buildRecordObject({
        existingRecord: item.existingRecord || null,
        exam,
        examSubject: item.examSubject,
        student,
        evaluation: evalResult,
        gradingSystemId: gradingSystem?.id || exam.gradingSystemId || STANDARD_GRADING_ID,
        now,
      }),
    );
  }

  if (invalidSubjects.length > 0) {
    throw makeErr(
      'INVALID_MARKS',
      `এই বিষয়গুলোতে ভুল নম্বর আছে: ${invalidSubjects.join(', ')}।`,
      `Invalid marks found in: ${invalidSubjects.join(', ')}.`,
    );
  }

  if (toPut.length === 0 && toDelete.length === 0) {
    return { saved: 0, deleted: 0 };
  }

  await db.runTransaction('marks', 'readwrite', async (tx) => {
    const store = tx.objectStore('marks');
    for (const rec of toPut) store.put(rec);
    for (const delId of toDelete) store.delete(delId);
  });

  await logActivity(
    ACTIVITY_TYPES.MARKS_UPDATED,
    `Updated marks across ${toPut.length} subjects for roll ${student.roll} in "${exam.nameEn || exam.nameBn}".`,
    { entity: 'marks', examId: exam.id, studentId: student.id, saved: toPut.length, deleted: toDelete.length },
  );

  return { saved: toPut.length, deleted: toDelete.length };
}

/**
 * Parses a single compact matrix cell string entered in Student-wise class matrix mode.
 * Supports:
 *   "" / whitespace                       => empty (clears existing mark on save)
 *   "Ab" / "A" / "abs" / "অনু" / "অনু."   => absent (displayed as অনু.)
 *   "No" / "নাই" / "না" / "E" / "অব্যা"   => exempt (excluded from result, custom label from Settings)
 *   Bengali/English numbers               => present numeric mark
 */
export function parseMatrixCellInput(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { status: 'present', directTotal: '', token: 'empty' };
  const lower = text.toLowerCase();
  if (
    lower === 'a'
    || lower === 'ab'
    || lower === 'ab.'
    || lower === 'abs'
    || lower === 'absent'
    || lower === 'অনু'
    || lower === 'অনু.'
    || lower === 'অনুপস্থিত'
  ) {
    return { status: 'absent', directTotal: '', token: 'absent' };
  }
  if (
    lower === 'no'
    || lower === 'n/a'
    || lower === 'na'
    || lower === 'নাই'
    || lower === 'না'
    || lower === 'e'
    || lower === 'ex'
    || lower === 'exempt'
    || lower === 'অব্যা'
    || lower === 'অব্যাহতি'
  ) {
    return { status: 'exempt', directTotal: '', token: 'exempt' };
  }
  return { status: 'present', directTotal: text, token: 'mark' };
}

/**
 * Formats an existing IndexedDB mark record into the compact matrix cell value.
 */
export function formatMatrixCellValue(record) {
  if (!record) return '';
  if (record.status === 'absent') return 'Ab';
  if (record.status === 'exempt') return 'No';
  if (record.total !== null && record.total !== undefined) return String(record.total);
  return '';
}

/**
 * Evaluates a single compact cell value for the class-wide matrix table.
 * Evaluates directly against fullMarks/passMarks even if the examSubject has component splits,
 * so teachers can type one total score per cell without range errors.
 */
export function evaluateMatrixCell({ rawValue, examSubject, gradingSystem = null }) {
  const parsed = parseMatrixCellInput(rawValue);
  const flatSubject = examSubject
    ? { ...examSubject, writtenFull: null, mcqFull: null, practicalFull: null }
    : examSubject;
  const evaluation = evaluateMarkEntry({
    status: parsed.status,
    directTotal: parsed.directTotal,
    examSubject: flatSubject,
    gradingSystem,
  });
  return { parsed, evaluation };
}

/**
 * Atomically saves only the modified cells of a class-wide student × subject matrix.
 * Leaving untouched cells alone preserves any existing Written/MCQ/Practical breakdowns.
 */
export async function saveClassMatrixMarksBatch({ exam, cells, gradingSystem }) {
  if (!exam) {
    throw makeErr('REQUIRED', 'পরীক্ষা নির্বাচন করুন।', 'Select an exam.');
  }
  if (exam.status === 'locked') {
    throw makeErr('LOCKED', 'লক করা পরীক্ষায় নম্বর পরিবর্তন করা যাবে না।', 'Cannot modify marks for a locked exam.');
  }

  const toPut = [];
  const toDelete = [];
  const invalidLabels = [];
  const now = new Date().toISOString();

  for (const cell of cells) {
    if (!cell || !cell.dirty) continue;
    const { student, examSubject, existingRecord, rawValue } = cell;
    const { evaluation } = evaluateMatrixCell({ rawValue, examSubject, gradingSystem });

    if (!evaluation.valid) {
      invalidLabels.push(`${student?.roll || '?'} (${examSubject?.subjectName || '?'})`);
      continue;
    }

    if (evaluation.isEmpty) {
      if (existingRecord) toDelete.push(existingRecord.id);
      continue;
    }

    toPut.push(
      buildRecordObject({
        existingRecord: existingRecord || null,
        exam,
        examSubject,
        student,
        evaluation,
        gradingSystemId: gradingSystem?.id || exam.gradingSystemId || STANDARD_GRADING_ID,
        now,
      }),
    );
  }

  if (invalidLabels.length > 0) {
    const sample = invalidLabels.slice(0, 5).join(', ');
    const suffix = invalidLabels.length > 5 ? '...' : '';
    throw makeErr(
      'INVALID_MARKS',
      `ভুল নম্বর পাওয়া গেছে: ${sample}${suffix}। আগে সংশোধন করুন।`,
      `Invalid marks found in: ${sample}${suffix}. Fix them before saving.`,
    );
  }

  if (toPut.length === 0 && toDelete.length === 0) {
    return { saved: 0, deleted: 0 };
  }

  await db.runTransaction('marks', 'readwrite', async (tx) => {
    const store = tx.objectStore('marks');
    for (const rec of toPut) store.put(rec);
    for (const delId of toDelete) store.delete(delId);
  });

  await logActivity(
    ACTIVITY_TYPES.MARKS_UPDATED,
    `Saved ${toPut.length} matrix mark(s)${toDelete.length ? ` (cleared ${toDelete.length})` : ''} in "${exam.nameEn || exam.nameBn}".`,
    { entity: 'marks', examId: exam.id, mode: 'matrix', saved: toPut.length, deleted: toDelete.length },
  );

  return { saved: toPut.length, deleted: toDelete.length };
}

